"""
core/orchestrator.py
====================
Workflow DAG executor. Reads the DAG JSON, spawns the right agent per node,
passes accumulated context between nodes, handles escalations and admin controls.

CONSTANT — do not modify for business customization.
Modify workflow DAG JSON files instead.
"""

from __future__ import annotations

import asyncio
import json
import time
import uuid
from datetime import datetime
from pathlib import Path
from typing import Optional

import structlog

from agents.agents import (DraftingAgent, ExecutionAgent, MemoryAgent,
                            ReasoningAgent, ResearchAgent, VerificationAgent)
from agents.base_agent import AgentInput, AgentOutput, BaseAgent, ToolRegistry
from core.llm_router import LLMRouter
from core.state_manager import AgentStatus, StateManager, WorkflowStatus
from epi.epi_manager import EPIManager

log = structlog.get_logger()

AGENT_MAP: dict[str, type[BaseAgent]] = {
    "research_agent":      ResearchAgent,
    "reasoning_agent":     ReasoningAgent,
    "drafting_agent":      DraftingAgent,
    "verification_agent":  VerificationAgent,
    "execution_agent":     ExecutionAgent,
    "memory_agent":        MemoryAgent,
}


class WorkflowOrchestrator:
    """
    Executes workflow DAG definitions end-to-end.
    - Reads DAG from JSON
    - Spawns agents per node
    - Passes accumulated context
    - Handles escalation routing
    - Respects admin pause/stop signals
    - Records all activity with EPI
    """

    def __init__(
        self,
        state_manager: StateManager,
        llm_router: LLMRouter,
        tool_registry: ToolRegistry,
        epi_manager: EPIManager,
    ):
        self._state = state_manager
        self._llm = llm_router
        self._tools = tool_registry
        self._epi = epi_manager

    async def run_workflow(
        self,
        tenant_config: dict,
        workflow_name: str,
        trigger_signal: dict,
        instance_id: Optional[str] = None,
    ) -> dict:
        """
        Main entry point. Run a complete workflow from signal to memory.

        Returns: outcome dict with full execution summary
        """
        tenant_id = tenant_config.get("client_id", str(uuid.uuid4()))
        run_id = instance_id or str(uuid.uuid4())

        log.info("Workflow starting", workflow=workflow_name, tenant=tenant_id, run_id=run_id)

        # Load DAG definition
        dag = self._load_dag(workflow_name)
        if not dag:
            raise ValueError(f"Workflow DAG not found: {workflow_name}")

        # Create instance record
        # (In dev mode without DB, we use in-memory tracking)
        accumulated_context: dict = {
            "trigger_signal": trigger_signal,
            "tenant_id": tenant_id,
            "workflow_name": workflow_name,
            "started_at": datetime.utcnow().isoformat(),
            "patterns": [],
        }

        # Reset LLM cost tracking for this run
        self._llm.reset_session()

        outcome: dict = {}
        workflow_status = WorkflowStatus.RUNNING
        escalation_created = False

        # Start EPI recording
        async with self._epi.record_workflow(workflow_name, tenant_id) as epi_ctx:
            try:
                # Execute nodes in DAG order
                nodes = dag.get("nodes", [])
                edges = {e["from"]: e for e in dag.get("edges", [])}

                for node in nodes:
                    node_id = node["id"]
                    agent_type = node["agent"]

                    # ── Admin control checks ─────────────────────────────
                    if self._state.should_stop(run_id):
                        log.warning("Workflow stopped by admin", run_id=run_id, at_node=node_id)
                        workflow_status = WorkflowStatus.STOPPED
                        outcome = {"stopped_by": "admin", "at_node": node_id}
                        break

                    if self._state.should_pause(run_id):
                        log.info("Workflow paused by admin", run_id=run_id, at_node=node_id)
                        workflow_status = WorkflowStatus.PAUSED
                        # Wait for resume signal
                        while self._state.should_pause(run_id):
                            await asyncio.sleep(2)
                        log.info("Workflow resumed", run_id=run_id)
                        workflow_status = WorkflowStatus.RUNNING

                    # ── Check edge condition ─────────────────────────────
                    if not self._should_run_node(node_id, edges, accumulated_context):
                        log.debug("Node skipped by edge condition", node=node_id)
                        accumulated_context[node_id] = {"skipped": True}
                        continue

                    log.info("Executing node", node=node_id, agent=agent_type)

                    # ── Build agent input ────────────────────────────────
                    agent_input = AgentInput(
                        workflow_instance_id=run_id,
                        tenant_id=tenant_id,
                        tenant_config=tenant_config,
                        accumulated_context=dict(accumulated_context),
                        node_specific_data={
                            **node,
                            "trigger_signal": trigger_signal,
                        },
                        llm_overrides=tenant_config.get("llm_overrides", {}),
                    )

                    # ── Spawn and run agent ──────────────────────────────
                    agent = self._spawn_agent(agent_type)
                    node_start = time.time()

                    try:
                        output: AgentOutput = await agent.receive(agent_input)
                    except Exception as e:
                        log.error("Agent raised exception", node=node_id, error=str(e))
                        output = AgentOutput(
                            success=False, confidence=0.0,
                            output_data={}, reasoning_chain="",
                            error=str(e),
                        )

                    node_duration_ms = int((time.time() - node_start) * 1000)

                    # ── Record to EPI ────────────────────────────────────
                    await epi_ctx.log_agent_run(
                        node_id=node_id,
                        agent_type=agent_type,
                        input_summary={"context_keys": list(accumulated_context.keys())},
                        output_summary=output.output_data,
                        confidence=output.confidence,
                        reasoning=output.reasoning_chain,
                        tokens_in=output.tokens_in,
                        tokens_out=output.tokens_out,
                        cost_usd=output.cost_usd,
                        model=output.model_used,
                    )

                    # ── Store output in accumulated context ──────────────
                    accumulated_context[node_id] = output.output_data

                    # ── Handle escalation ────────────────────────────────
                    if output.escalate:
                        log.warning(
                            "Escalation triggered",
                            node=node_id,
                            reason=output.escalation_reason,
                        )
                        escalation_id = await self._create_escalation(
                            run_id=run_id,
                            tenant_id=tenant_id,
                            node_id=node_id,
                            output=output,
                            accumulated_context=accumulated_context,
                            dag=dag,
                        )
                        workflow_status = WorkflowStatus.ESCALATED
                        outcome = {
                            "status": "escalated",
                            "escalation_id": escalation_id,
                            "at_node": node_id,
                            "reason": output.escalation_reason,
                        }
                        escalation_created = True
                        break

                    # ── Handle agent failure ─────────────────────────────
                    if not output.success:
                        log.error("Node failed", node=node_id, error=output.error)
                        if node.get("retry_on_failure") and node.get("max_retries", 0) > 0:
                            # Simple retry
                            log.info("Retrying node", node=node_id)
                            output = await agent.receive(agent_input)
                            if not output.success:
                                workflow_status = WorkflowStatus.FAILED
                                outcome = {"error": output.error, "failed_node": node_id}
                                break
                        else:
                            workflow_status = WorkflowStatus.FAILED
                            outcome = {"error": output.error, "failed_node": node_id}
                            break

                # ── Workflow completed ───────────────────────────────────
                if workflow_status == WorkflowStatus.RUNNING:
                    workflow_status = WorkflowStatus.COMPLETED
                    live_stats = self._llm.get_live_stats()
                    outcome = {
                        "status": "completed",
                        "nodes_completed": len([n for n in nodes if n["id"] in accumulated_context]),
                        "total_tokens_in": live_stats["total_tokens_in"],
                        "total_tokens_out": live_stats["total_tokens_out"],
                        "total_cost_usd": round(live_stats["total_cost_usd"], 6),
                        "by_agent": live_stats["by_agent"],
                        "completed_at": datetime.utcnow().isoformat(),
                    }
                    log.info(
                        "Workflow completed",
                        workflow=workflow_name,
                        cost=f"${outcome['total_cost_usd']:.4f}",
                        tokens_in=outcome["total_tokens_in"],
                        tokens_out=outcome["total_tokens_out"],
                    )

            except Exception as e:
                log.error("Workflow engine error", error=str(e), workflow=workflow_name)
                workflow_status = WorkflowStatus.FAILED
                outcome = {"error": str(e), "status": "engine_error"}

        return {
            "run_id": run_id,
            "workflow": workflow_name,
            "tenant_id": tenant_id,
            "status": workflow_status,
            "outcome": outcome,
            "llm_stats": self._llm.get_live_stats(),
        }

    # ─────────────────────────────────────────────────────────────────────
    # Private helpers
    # ─────────────────────────────────────────────────────────────────────

    def _spawn_agent(self, agent_type: str) -> BaseAgent:
        """Instantiate the correct agent class."""
        cls = AGENT_MAP.get(agent_type)
        if not cls:
            raise ValueError(f"Unknown agent type: {agent_type}")
        return cls(self._llm, self._state, self._tools)

    def _load_dag(self, workflow_name: str) -> Optional[dict]:
        """Load workflow DAG definition from JSON file."""
        path = Path("workflows/dags") / f"{workflow_name}.json"
        if not path.exists():
            log.error("DAG not found", path=str(path))
            return None
        with open(path) as f:
            return json.load(f)

    def _should_run_node(
        self, node_id: str, edges: dict, accumulated_context: dict
    ) -> bool:
        """Evaluate edge condition to decide if this node should run."""
        edge = edges.get(node_id)
        if not edge:
            return True   # No edge condition — always run
        condition = edge.get("condition")
        if not condition:
            return True

        # Simple condition evaluation
        # "not output.escalate" → check previous node's escalate flag
        if "not output.escalate" in condition:
            # Find the upstream node's escalate status
            for ctx_key, ctx_val in accumulated_context.items():
                if isinstance(ctx_val, dict) and ctx_val.get("escalated"):
                    return False
            return True

        if "output.passed" in condition:
            # Check verification passed
            verification = accumulated_context.get("verification", {})
            return bool(verification.get("passed", False))

        return True   # Default: run the node

    async def _create_escalation(
        self,
        run_id: str,
        tenant_id: str,
        node_id: str,
        output: AgentOutput,
        accumulated_context: dict,
        dag: dict,
    ) -> str:
        """Create escalation record and notify contacts."""
        esc_id = str(uuid.uuid4())

        # Build a human-readable brief
        brief = self._build_escalation_brief(node_id, output, accumulated_context)

        log.info(
            "Escalation created",
            escalation_id=esc_id,
            reason=output.escalation_reason,
        )

        # In full implementation: notify via Slack + email here
        return esc_id

    def _build_escalation_brief(
        self, node_id: str, output: AgentOutput, context: dict
    ) -> str:
        """Build a concise human-readable escalation brief."""
        reasoning = context.get("reasoning", {})
        return (
            f"ESCALATION at node: {node_id}\n\n"
            f"Reason: {output.escalation_reason}\n\n"
            f"Situation: {reasoning.get('situation_summary', 'See full context')}\n\n"
            f"Recommended action: {reasoning.get('recommended_actions', [{}])[0].get('action_id', 'None')}\n\n"
            f"Agent confidence: {output.confidence:.0%}"
        )
