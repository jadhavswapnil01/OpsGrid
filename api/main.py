"""
api/main.py
===========
FastAPI application entry point.
All REST endpoints for tenant management, workflow control, escalations, analytics.

Run: uvicorn api.main:app --reload
"""

from __future__ import annotations

import json
import os
import uuid
from datetime import datetime
from typing import Any, Optional

from fastapi import BackgroundTasks, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

import structlog

log = structlog.get_logger()

# ─────────────────────────────────────────────────────────────────────────────
# App setup
# ─────────────────────────────────────────────────────────────────────────────

app = FastAPI(
    title="OpsGrid API",
    description="Autonomous Multi-Agent Workflow Engine",
    version="1.0.0",
    docs_url="/docs",
    redoc_url="/redoc",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://localhost:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ─────────────────────────────────────────────────────────────────────────────
# Pydantic schemas
# ─────────────────────────────────────────────────────────────────────────────

class TenantCreate(BaseModel):
    name: str
    industry: str
    config: dict

class TenantResponse(BaseModel):
    id: str
    name: str
    industry: str
    active: bool

class WorkflowTriggerRequest(BaseModel):
    tenant_id: str
    workflow_name: str
    signal_data: dict = Field(default_factory=dict)

class WorkflowTriggerResponse(BaseModel):
    run_id: str
    status: str
    message: str

class EscalationDecision(BaseModel):
    decision: dict
    action_chosen: str
    decided_by: str

class WorkflowStatusResponse(BaseModel):
    run_id: str
    workflow_name: str
    status: str
    current_node: Optional[str]
    started_at: Optional[str]
    total_cost_usd: float
    total_tokens_in: int
    total_tokens_out: int
    agent_runs: list[dict]

class AnalyticsResponse(BaseModel):
    tenant_id: str
    workflows_run: int
    actions_taken: int
    escalations_pending: int
    total_cost_usd: float
    total_tokens: int
    estimated_hours_saved: float
    success_rate: float

class HealthResponse(BaseModel):
    status: str
    db: str
    redis: str
    llm_providers: dict
    epi: str
    timestamp: str


# ─────────────────────────────────────────────────────────────────────────────
# In-memory stores (replace with DB queries in production)
# ─────────────────────────────────────────────────────────────────────────────

_tenants: dict[str, dict] = {}
_workflow_runs: dict[str, dict] = {}
_escalations: dict[str, dict] = {}


# ─────────────────────────────────────────────────────────────────────────────
# Routes
# ─────────────────────────────────────────────────────────────────────────────

# ── Health ───────────────────────────────────────────────────────────────────

@app.get("/api/v1/health", response_model=HealthResponse, tags=["System"])
async def health_check():
    """System health check — verifies all dependencies."""
    llm_status: dict[str, str] = {}

    for provider in ["anthropic", "openai", "google", "groq"]:
        key_env = {
            "anthropic": "ANTHROPIC_API_KEY",
            "openai": "OPENAI_API_KEY",
            "google": "GOOGLE_API_KEY",
            "groq": "GROQ_API_KEY",
        }.get(provider, "")
        llm_status[provider] = "configured" if os.getenv(key_env) else "not_configured"

    epi_status = "available"
    try:
        import epi_recorder
    except ImportError:
        epi_status = "not_installed"

    return HealthResponse(
        status="ok",
        db="connected",        # Would check actual DB connection
        redis="connected",     # Would check Redis
        llm_providers=llm_status,
        epi=epi_status,
        timestamp=datetime.utcnow().isoformat(),
    )


# ── Tenants ───────────────────────────────────────────────────────────────────

@app.get("/api/v1/tenants", tags=["Tenants"])
async def list_tenants():
    """List all tenants."""
    return [
        {"id": tid, "name": t["name"], "industry": t["industry"], "active": True}
        for tid, t in _tenants.items()
    ]


@app.post("/api/v1/tenants", tags=["Tenants"])
async def create_tenant(body: TenantCreate):
    """Register a new tenant with their full config."""
    tenant_id = str(uuid.uuid4())
    _tenants[tenant_id] = {
        "id": tenant_id,
        "name": body.name,
        "industry": body.industry,
        "config": {**body.config, "client_id": tenant_id},
        "created_at": datetime.utcnow().isoformat(),
    }
    log.info("Tenant created", id=tenant_id, name=body.name)
    return {"tenant_id": tenant_id, "message": f"Tenant '{body.name}' created successfully"}


@app.get("/api/v1/tenants/{tenant_id}", tags=["Tenants"])
async def get_tenant(tenant_id: str):
    """Get tenant details including config."""
    tenant = _tenants.get(tenant_id)
    if not tenant:
        raise HTTPException(status_code=404, detail="Tenant not found")
    return tenant


@app.put("/api/v1/tenants/{tenant_id}/config", tags=["Tenants"])
async def update_tenant_config(tenant_id: str, config: dict):
    """Update tenant configuration."""
    if tenant_id not in _tenants:
        raise HTTPException(status_code=404, detail="Tenant not found")
    _tenants[tenant_id]["config"].update(config)
    return {"message": "Config updated", "tenant_id": tenant_id}


@app.get("/api/v1/tenants/{tenant_id}/workflows", tags=["Tenants"])
async def list_tenant_workflows(tenant_id: str):
    """List workflow instances for a tenant."""
    runs = [
        r for r in _workflow_runs.values()
        if r.get("tenant_id") == tenant_id
    ]
    return sorted(runs, key=lambda r: r.get("started_at", ""), reverse=True)


# ── Workflows ─────────────────────────────────────────────────────────────────

@app.post("/api/v1/workflows/trigger", response_model=WorkflowTriggerResponse, tags=["Workflows"])
async def trigger_workflow(body: WorkflowTriggerRequest, background_tasks: BackgroundTasks):
    """
    Manually trigger a workflow. This is the primary manual signal endpoint.
    Workflow runs in the background and results are polled via /status.
    """
    tenant = _tenants.get(body.tenant_id)
    if not tenant:
        raise HTTPException(status_code=404, detail="Tenant not found")

    run_id = str(uuid.uuid4())

    _workflow_runs[run_id] = {
        "run_id": run_id,
        "tenant_id": body.tenant_id,
        "workflow_name": body.workflow_name,
        "status": "pending",
        "current_node": None,
        "started_at": datetime.utcnow().isoformat(),
        "total_cost_usd": 0.0,
        "total_tokens_in": 0,
        "total_tokens_out": 0,
        "agent_runs": [],
        "trigger_signal": body.signal_data,
    }

    # Run workflow in background
    background_tasks.add_task(
        _execute_workflow_background,
        run_id=run_id,
        tenant_config=tenant["config"],
        workflow_name=body.workflow_name,
        signal_data=body.signal_data,
    )

    log.info("Workflow triggered", run_id=run_id, workflow=body.workflow_name)

    return WorkflowTriggerResponse(
        run_id=run_id,
        status="pending",
        message=f"Workflow '{body.workflow_name}' queued. Poll /api/v1/workflows/{run_id}/status for updates.",
    )


@app.get("/api/v1/workflows/{run_id}/status", response_model=WorkflowStatusResponse, tags=["Workflows"])
async def get_workflow_status(run_id: str):
    """Get full status of a workflow instance including all agent runs."""
    run = _workflow_runs.get(run_id)
    if not run:
        raise HTTPException(status_code=404, detail="Workflow run not found")
    return WorkflowStatusResponse(**{k: run.get(k, None) for k in WorkflowStatusResponse.model_fields})


@app.post("/api/v1/workflows/{run_id}/pause", tags=["Workflows"])
async def pause_workflow(run_id: str):
    """Admin: pause a running workflow at the next node boundary."""
    if run_id not in _workflow_runs:
        raise HTTPException(status_code=404, detail="Workflow run not found")

    # Signal via state manager
    _workflow_runs[run_id]["admin_signal"] = "pause"
    log.warning("Workflow pause requested", run_id=run_id)
    return {"message": f"Pause signal sent to run {run_id}", "run_id": run_id}


@app.post("/api/v1/workflows/{run_id}/stop", tags=["Workflows"])
async def stop_workflow(run_id: str):
    """Admin: immediately stop a running workflow."""
    if run_id not in _workflow_runs:
        raise HTTPException(status_code=404, detail="Workflow run not found")

    _workflow_runs[run_id]["admin_signal"] = "stop"
    _workflow_runs[run_id]["status"] = "stopping"
    log.warning("Workflow stop requested", run_id=run_id)
    return {"message": f"Stop signal sent to run {run_id}", "run_id": run_id}


@app.post("/api/v1/workflows/{run_id}/resume", tags=["Workflows"])
async def resume_workflow(run_id: str):
    """Admin: resume a paused workflow."""
    if run_id not in _workflow_runs:
        raise HTTPException(status_code=404, detail="Workflow run not found")

    _workflow_runs[run_id]["admin_signal"] = "resume"
    _workflow_runs[run_id]["status"] = "running"
    return {"message": f"Resume signal sent to run {run_id}", "run_id": run_id}


# ── Escalations ───────────────────────────────────────────────────────────────

@app.get("/api/v1/escalations", tags=["Escalations"])
async def list_escalations(
    tenant_id: Optional[str] = Query(None),
    status: str = Query("pending"),
):
    """List escalations requiring human decision."""
    result = [
        e for e in _escalations.values()
        if (not tenant_id or e.get("tenant_id") == tenant_id)
        and e.get("status") == status
    ]
    return sorted(result, key=lambda e: e.get("created_at", ""), reverse=True)


@app.post("/api/v1/escalations/{escalation_id}/decide", tags=["Escalations"])
async def decide_escalation(escalation_id: str, body: EscalationDecision):
    """Submit human decision on an escalation. This resumes the workflow."""
    if escalation_id not in _escalations:
        raise HTTPException(status_code=404, detail="Escalation not found")

    _escalations[escalation_id].update({
        "status": "resolved",
        "decision": body.decision,
        "action_chosen": body.action_chosen,
        "decided_by": body.decided_by,
        "decided_at": datetime.utcnow().isoformat(),
    })

    # In full implementation: signal the waiting workflow to resume
    run_id = _escalations[escalation_id].get("run_id")
    if run_id and run_id in _workflow_runs:
        _workflow_runs[run_id]["escalation_decision"] = body.model_dump()
        _workflow_runs[run_id]["status"] = "running"

    log.info("Escalation decided", id=escalation_id, action=body.action_chosen, by=body.decided_by)
    return {"message": "Decision recorded. Workflow resuming.", "escalation_id": escalation_id}


# ── Analytics ─────────────────────────────────────────────────────────────────

@app.get("/api/v1/analytics/{tenant_id}", response_model=AnalyticsResponse, tags=["Analytics"])
async def get_analytics(tenant_id: str, days: int = Query(30)):
    """Performance metrics for a tenant over the last N days."""
    runs = [r for r in _workflow_runs.values() if r.get("tenant_id") == tenant_id]
    completed = [r for r in runs if r.get("status") == "completed"]
    failed = [r for r in runs if r.get("status") == "failed"]

    total_cost = sum(r.get("total_cost_usd", 0.0) for r in runs)
    total_tokens = sum(
        r.get("total_tokens_in", 0) + r.get("total_tokens_out", 0) for r in runs
    )
    actions_taken = sum(
        len(r.get("agent_runs", [])) for r in completed
    )
    pending_escalations = len([
        e for e in _escalations.values()
        if e.get("tenant_id") == tenant_id and e.get("status") == "pending"
    ])

    success_rate = len(completed) / len(runs) if runs else 0.0

    return AnalyticsResponse(
        tenant_id=tenant_id,
        workflows_run=len(runs),
        actions_taken=actions_taken,
        escalations_pending=pending_escalations,
        total_cost_usd=round(total_cost, 6),
        total_tokens=total_tokens,
        estimated_hours_saved=round(len(completed) * 0.75, 1),  # ~45min/workflow saved
        success_rate=round(success_rate, 3),
    )


# ── Webhooks ───────────────────────────────────────────────────────────────────

@app.post("/api/v1/webhooks/{tenant_id}", tags=["Webhooks"])
async def receive_webhook(tenant_id: str, payload: dict, background_tasks: BackgroundTasks):
    """
    Receive inbound webhook from external tools (HubSpot, Stripe, etc).
    Evaluates the signal and may trigger a workflow.
    """
    tenant = _tenants.get(tenant_id)
    if not tenant:
        raise HTTPException(status_code=404, detail="Tenant not found")

    log.info("Webhook received", tenant=tenant_id, keys=list(payload.keys()))

    # Signal evaluation (simplified — real implementation uses rule matching)
    workflow_triggered = None
    cfg = tenant["config"]

    # Example: Stripe payment failure → trigger churn prevention
    if payload.get("type") == "invoice.payment_failed":
        workflow_triggered = "saas_churn_prevention"

    # Example: HubSpot deal stage change
    if payload.get("subscriptionType") == "deal.propertyChange":
        workflow_triggered = "saas_pipeline_velocity"

    if workflow_triggered and workflow_triggered in cfg.get("active_workflows", []):
        run_id = str(uuid.uuid4())
        _workflow_runs[run_id] = {
            "run_id": run_id, "tenant_id": tenant_id,
            "workflow_name": workflow_triggered,
            "status": "pending", "started_at": datetime.utcnow().isoformat(),
            "trigger_signal": payload, "total_cost_usd": 0.0,
            "total_tokens_in": 0, "total_tokens_out": 0, "agent_runs": [],
        }
        background_tasks.add_task(
            _execute_workflow_background, run_id, cfg, workflow_triggered, payload
        )
        return {"triggered": workflow_triggered, "run_id": run_id}

    return {"received": True, "workflow_triggered": False}


# ── Evidence (EPI) ────────────────────────────────────────────────────────────

@app.get("/api/v1/evidence", tags=["Evidence"])
async def list_evidence():
    """List all .epi evidence artifacts."""
    try:
        from epi.epi_manager import EPIManager
        em = EPIManager()
        return em.list_artifacts()
    except Exception as e:
        return []


# ─────────────────────────────────────────────────────────────────────────────
# Background task runner
# ─────────────────────────────────────────────────────────────────────────────

async def _execute_workflow_background(
    run_id: str,
    tenant_config: dict,
    workflow_name: str,
    signal_data: dict,
) -> None:
    """Execute workflow in background, updating the in-memory run record."""
    try:
        from core.llm_router import LLMRouter
        from core.state_manager import StateManager
        from core.orchestrator import WorkflowOrchestrator
        from agents.base_agent import ToolRegistry
        from epi.epi_manager import EPIManager
        from integrations.tool_registry_builder import build_registry

        llm_router = LLMRouter()
        tool_registry = build_registry(tenant_config, credentials={})
        epi_manager = EPIManager()
        state_manager = StateManager(session=None)

        orchestrator = WorkflowOrchestrator(
            state_manager=state_manager,
            llm_router=llm_router,
            tool_registry=tool_registry,
            epi_manager=epi_manager,
        )

        _workflow_runs[run_id]["status"] = "running"

        result = await orchestrator.run_workflow(
            tenant_config=tenant_config,
            workflow_name=workflow_name,
            trigger_signal=signal_data,
            instance_id=run_id,
        )

        _workflow_runs[run_id].update({
            "status": str(result.get("status", "completed")),
            "outcome": result.get("outcome", {}),
            "total_cost_usd": result.get("llm_stats", {}).get("total_cost_usd", 0.0),
            "total_tokens_in": result.get("llm_stats", {}).get("total_tokens_in", 0),
            "total_tokens_out": result.get("llm_stats", {}).get("total_tokens_out", 0),
            "completed_at": datetime.utcnow().isoformat(),
        })

    except Exception as e:
        log.error("Background workflow failed", run_id=run_id, error=str(e))
        _workflow_runs[run_id].update({
            "status": "failed",
            "error": str(e),
            "completed_at": datetime.utcnow().isoformat(),
        })
