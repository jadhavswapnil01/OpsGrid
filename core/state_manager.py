"""
core/state_manager.py
=====================
Manages all workflow instance state in PostgreSQL.
Provides atomic state transitions and full history.

CONSTANT — do not modify for business customization.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from enum import Enum
from typing import Any, Optional

import structlog
from sqlalchemy import (Column, DateTime, Float, Integer, String, Text,
                         Boolean, select, update)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy.orm import DeclarativeBase, mapped_column

log = structlog.get_logger()


class WorkflowStatus(str, Enum):
    PENDING    = "pending"
    RUNNING    = "running"
    PAUSED     = "paused"      # Admin paused
    ESCALATED  = "escalated"   # Waiting for human decision
    COMPLETED  = "completed"
    FAILED     = "failed"
    STOPPED    = "stopped"     # Admin force-stopped


class AgentStatus(str, Enum):
    PENDING   = "pending"
    RUNNING   = "running"
    SUCCESS   = "success"
    ESCALATED = "escalated"
    FAILED    = "failed"
    SKIPPED   = "skipped"


# ─────────────────────────────────────────────────────────────────────────────
# SQLAlchemy ORM Models
# ─────────────────────────────────────────────────────────────────────────────

class Base(DeclarativeBase):
    pass


class Tenant(Base):
    __tablename__ = "tenants"

    id          = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    name        = Column(String(255), nullable=False)
    industry    = Column(String(100), nullable=False)
    config      = Column(JSONB, nullable=False)
    active      = Column(Boolean, default=True)
    created_at  = Column(DateTime, default=datetime.utcnow)
    updated_at  = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class WorkflowDefinition(Base):
    __tablename__ = "workflow_definitions"

    id             = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    name           = Column(String(255), nullable=False)
    industry       = Column(String(100), nullable=False)
    version        = Column(String(20), nullable=False, default="1.0.0")
    dag_definition = Column(JSONB, nullable=False)
    prompt_refs    = Column(JSONB)
    active         = Column(Boolean, default=True)
    created_at     = Column(DateTime, default=datetime.utcnow)


class WorkflowInstance(Base):
    __tablename__ = "workflow_instances"

    id              = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id       = Column(UUID(as_uuid=True), nullable=False)
    definition_id   = Column(UUID(as_uuid=True), nullable=False)
    workflow_name   = Column(String(255), nullable=False)
    status          = Column(String(50), nullable=False, default=WorkflowStatus.PENDING)
    trigger_signal  = Column(JSONB, nullable=False)
    current_node    = Column(String(100))
    context         = Column(JSONB, default={})          # Accumulated data across nodes
    started_at      = Column(DateTime, default=datetime.utcnow)
    completed_at    = Column(DateTime)
    outcome         = Column(JSONB)
    error_log       = Column(Text)
    # Cost tracking
    total_tokens_in  = Column(Integer, default=0)
    total_tokens_out = Column(Integer, default=0)
    total_cost_usd   = Column(Float, default=0.0)
    epi_artifact_path = Column(String(500))


class AgentRun(Base):
    __tablename__ = "agent_runs"

    id              = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    instance_id     = Column(UUID(as_uuid=True), nullable=False)
    agent_type      = Column(String(100), nullable=False)
    node_id         = Column(String(100), nullable=False)
    input_data      = Column(JSONB, nullable=False)
    output_data     = Column(JSONB)
    confidence      = Column(Float)
    reasoning_chain = Column(Text)
    tokens_in       = Column(Integer, default=0)
    tokens_out      = Column(Integer, default=0)
    cost_usd        = Column(Float, default=0.0)
    model_used      = Column(String(200))
    duration_ms     = Column(Integer)
    status          = Column(String(50), default=AgentStatus.PENDING)
    created_at      = Column(DateTime, default=datetime.utcnow)
    completed_at    = Column(DateTime)


class Escalation(Base):
    __tablename__ = "escalations"

    id                  = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    instance_id         = Column(UUID(as_uuid=True), nullable=False)
    tenant_id           = Column(UUID(as_uuid=True), nullable=False)
    node_id             = Column(String(100), nullable=False)
    reason              = Column(Text, nullable=False)
    context_brief       = Column(Text, nullable=False)
    recommended_action  = Column(Text)
    options             = Column(JSONB)
    status              = Column(String(50), default="pending")
    decision            = Column(JSONB)
    decided_by          = Column(String(255))
    decided_at          = Column(DateTime)
    created_at          = Column(DateTime, default=datetime.utcnow)


class PatternMemory(Base):
    __tablename__ = "pattern_memory"

    id           = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id    = Column(UUID(as_uuid=True), nullable=False)
    pattern_key  = Column(String(255), nullable=False)
    pattern_data = Column(JSONB, nullable=False)
    success_rate = Column(Float)
    sample_size  = Column(Integer, default=1)
    last_updated = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class Outcome(Base):
    __tablename__ = "outcomes"

    id            = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    instance_id   = Column(UUID(as_uuid=True), nullable=False)
    tenant_id     = Column(UUID(as_uuid=True), nullable=False)
    action_taken  = Column(String(255), nullable=False)
    action_detail = Column(JSONB)
    metric_name   = Column(String(255))
    metric_value  = Column(Float)
    measured_at   = Column(DateTime)
    created_at    = Column(DateTime, default=datetime.utcnow)


class IntegrationCredential(Base):
    __tablename__ = "integration_credentials"

    id          = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id   = Column(UUID(as_uuid=True), nullable=False)
    tool_name   = Column(String(100), nullable=False)
    credentials = Column(JSONB, nullable=False)    # Store encrypted
    expires_at  = Column(DateTime)
    created_at  = Column(DateTime, default=datetime.utcnow)


# ─────────────────────────────────────────────────────────────────────────────
# State Manager
# ─────────────────────────────────────────────────────────────────────────────

class StateManager:
    """
    All workflow state operations. Atomic transitions with full history.
    Admin controls: pause, stop, resume all go through here.
    """

    def __init__(self, session: AsyncSession):
        self._db = session
        self._admin_stop_flags: set[str] = set()  # instance_ids flagged for stop
        self._admin_pause_flags: set[str] = set() # instance_ids flagged for pause

    # ── Workflow Instance CRUD ─────────────────────────────────────────────

    async def create_instance(
        self,
        tenant_id: str,
        definition_id: str,
        workflow_name: str,
        trigger_signal: dict,
    ) -> WorkflowInstance:
        """Create a new workflow instance in PENDING state."""
        instance = WorkflowInstance(
            id=uuid.uuid4(),
            tenant_id=tenant_id,
            definition_id=definition_id,
            workflow_name=workflow_name,
            trigger_signal=trigger_signal,
            status=WorkflowStatus.PENDING,
            context={},
        )
        self._db.add(instance)
        await self._db.commit()
        await self._db.refresh(instance)
        log.info("Workflow instance created", instance_id=str(instance.id), workflow=workflow_name)
        return instance

    async def transition(
        self,
        instance_id: str,
        new_status: WorkflowStatus,
        current_node: Optional[str] = None,
        outcome: Optional[dict] = None,
        error: Optional[str] = None,
    ) -> None:
        """Atomically transition workflow status."""
        values: dict[str, Any] = {"status": new_status}
        if current_node is not None:
            values["current_node"] = current_node
        if outcome is not None:
            values["outcome"] = outcome
        if error is not None:
            values["error_log"] = error
        if new_status in (WorkflowStatus.COMPLETED, WorkflowStatus.FAILED, WorkflowStatus.STOPPED):
            values["completed_at"] = datetime.utcnow()

        await self._db.execute(
            update(WorkflowInstance)
            .where(WorkflowInstance.id == instance_id)
            .values(**values)
        )
        await self._db.commit()
        log.info("Workflow transitioned", instance_id=instance_id, status=new_status)

    async def update_context(self, instance_id: str, new_data: dict) -> None:
        """Merge new data into the workflow's accumulated context."""
        result = await self._db.execute(
            select(WorkflowInstance).where(WorkflowInstance.id == instance_id)
        )
        instance = result.scalar_one_or_none()
        if not instance:
            raise ValueError(f"Instance {instance_id} not found")

        merged = {**(instance.context or {}), **new_data}
        await self._db.execute(
            update(WorkflowInstance)
            .where(WorkflowInstance.id == instance_id)
            .values(context=merged)
        )
        await self._db.commit()

    async def update_cost(
        self, instance_id: str, tokens_in: int, tokens_out: int, cost_usd: float
    ) -> None:
        """Accumulate cost tracking on instance."""
        result = await self._db.execute(
            select(WorkflowInstance).where(WorkflowInstance.id == instance_id)
        )
        inst = result.scalar_one_or_none()
        if inst:
            await self._db.execute(
                update(WorkflowInstance)
                .where(WorkflowInstance.id == instance_id)
                .values(
                    total_tokens_in=inst.total_tokens_in + tokens_in,
                    total_tokens_out=inst.total_tokens_out + tokens_out,
                    total_cost_usd=inst.total_cost_usd + cost_usd,
                )
            )
            await self._db.commit()

    async def get_instance(self, instance_id: str) -> Optional[WorkflowInstance]:
        result = await self._db.execute(
            select(WorkflowInstance).where(WorkflowInstance.id == instance_id)
        )
        return result.scalar_one_or_none()

    async def get_active_instances(self, tenant_id: Optional[str] = None) -> list[WorkflowInstance]:
        q = select(WorkflowInstance).where(
            WorkflowInstance.status.in_([
                WorkflowStatus.RUNNING,
                WorkflowStatus.PAUSED,
                WorkflowStatus.ESCALATED,
            ])
        )
        if tenant_id:
            q = q.where(WorkflowInstance.tenant_id == tenant_id)
        result = await self._db.execute(q)
        return list(result.scalars().all())

    # ── Agent Run CRUD ─────────────────────────────────────────────────────

    async def create_agent_run(
        self, instance_id: str, agent_type: str, node_id: str, input_data: dict
    ) -> AgentRun:
        run = AgentRun(
            id=uuid.uuid4(),
            instance_id=instance_id,
            agent_type=agent_type,
            node_id=node_id,
            input_data=input_data,
            status=AgentStatus.RUNNING,
        )
        self._db.add(run)
        await self._db.commit()
        await self._db.refresh(run)
        return run

    async def complete_agent_run(
        self,
        run_id: str,
        output_data: dict,
        status: AgentStatus,
        confidence: Optional[float] = None,
        reasoning_chain: Optional[str] = None,
        tokens_in: int = 0,
        tokens_out: int = 0,
        cost_usd: float = 0.0,
        model_used: str = "",
        duration_ms: int = 0,
    ) -> None:
        await self._db.execute(
            update(AgentRun)
            .where(AgentRun.id == run_id)
            .values(
                output_data=output_data,
                status=status,
                confidence=confidence,
                reasoning_chain=reasoning_chain,
                tokens_in=tokens_in,
                tokens_out=tokens_out,
                cost_usd=cost_usd,
                model_used=model_used,
                duration_ms=duration_ms,
                completed_at=datetime.utcnow(),
            )
        )
        await self._db.commit()

    # ── Escalation CRUD ────────────────────────────────────────────────────

    async def create_escalation(
        self,
        instance_id: str,
        tenant_id: str,
        node_id: str,
        reason: str,
        context_brief: str,
        recommended_action: Optional[str] = None,
        options: Optional[list] = None,
    ) -> Escalation:
        esc = Escalation(
            id=uuid.uuid4(),
            instance_id=instance_id,
            tenant_id=tenant_id,
            node_id=node_id,
            reason=reason,
            context_brief=context_brief,
            recommended_action=recommended_action,
            options=options or [],
        )
        self._db.add(esc)
        await self._db.commit()
        await self._db.refresh(esc)
        return esc

    async def resolve_escalation(
        self, escalation_id: str, decision: dict, decided_by: str
    ) -> None:
        await self._db.execute(
            update(Escalation)
            .where(Escalation.id == escalation_id)
            .values(
                status="resolved",
                decision=decision,
                decided_by=decided_by,
                decided_at=datetime.utcnow(),
            )
        )
        await self._db.commit()

    async def get_pending_escalations(
        self, tenant_id: Optional[str] = None
    ) -> list[Escalation]:
        q = select(Escalation).where(Escalation.status == "pending")
        if tenant_id:
            q = q.where(Escalation.tenant_id == tenant_id)
        result = await self._db.execute(q)
        return list(result.scalars().all())

    # ── Admin Controls ─────────────────────────────────────────────────────

    def signal_stop(self, instance_id: str) -> None:
        """Admin: request graceful stop of a running workflow."""
        self._admin_stop_flags.add(instance_id)
        log.warning("ADMIN: Stop signal sent", instance_id=instance_id)

    def signal_pause(self, instance_id: str) -> None:
        """Admin: pause workflow at next node boundary."""
        self._admin_pause_flags.add(instance_id)
        log.warning("ADMIN: Pause signal sent", instance_id=instance_id)

    def signal_resume(self, instance_id: str) -> None:
        """Admin: resume a paused workflow."""
        self._admin_pause_flags.discard(instance_id)
        log.info("ADMIN: Resume signal sent", instance_id=instance_id)

    def should_stop(self, instance_id: str) -> bool:
        """Check if admin has requested stop for this instance."""
        return instance_id in self._admin_stop_flags

    def should_pause(self, instance_id: str) -> bool:
        """Check if admin has requested pause for this instance."""
        return instance_id in self._admin_pause_flags

    # ── Pattern Memory ─────────────────────────────────────────────────────

    async def get_patterns(self, tenant_id: str, pattern_key: str) -> list[PatternMemory]:
        result = await self._db.execute(
            select(PatternMemory)
            .where(PatternMemory.tenant_id == tenant_id)
            .where(PatternMemory.pattern_key.like(f"{pattern_key}%"))
            .order_by(PatternMemory.last_updated.desc())
            .limit(10)
        )
        return list(result.scalars().all())

    async def upsert_pattern(
        self,
        tenant_id: str,
        pattern_key: str,
        pattern_data: dict,
        success: bool,
    ) -> None:
        result = await self._db.execute(
            select(PatternMemory)
            .where(PatternMemory.tenant_id == tenant_id)
            .where(PatternMemory.pattern_key == pattern_key)
        )
        existing = result.scalar_one_or_none()

        if existing:
            old_rate = existing.success_rate or 0.5
            n = existing.sample_size or 1
            new_rate = (old_rate * n + (1.0 if success else 0.0)) / (n + 1)
            await self._db.execute(
                update(PatternMemory)
                .where(PatternMemory.id == existing.id)
                .values(
                    pattern_data=pattern_data,
                    success_rate=new_rate,
                    sample_size=n + 1,
                    last_updated=datetime.utcnow(),
                )
            )
        else:
            pm = PatternMemory(
                id=uuid.uuid4(),
                tenant_id=tenant_id,
                pattern_key=pattern_key,
                pattern_data=pattern_data,
                success_rate=1.0 if success else 0.0,
                sample_size=1,
            )
            self._db.add(pm)

        await self._db.commit()
