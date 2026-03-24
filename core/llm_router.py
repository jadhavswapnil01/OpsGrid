"""
core/llm_router.py
==================
Multi-LLM router using LiteLLM. Routes agent calls to the correct model
based on task tier (heavy/fast/mini/balanced) with automatic fallback,
cost tracking, and EPI recording.

CONSTANT — do not modify for business customization.
Modify config/templates/llm_config.json instead.
"""

from __future__ import annotations

import json
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any, Optional

import litellm
import structlog
from litellm import completion, acompletion

log = structlog.get_logger()


@dataclass
class LLMCall:
    """Record of a single LLM API call with full cost accounting."""
    call_id: str
    agent_name: str
    model: str
    tier: str
    tokens_in: int
    tokens_out: int
    cost_usd: float
    duration_ms: int
    success: bool
    timestamp: datetime = field(default_factory=datetime.utcnow)
    error: Optional[str] = None


@dataclass
class LLMMessage:
    """Structured message for LLM calls."""
    role: str   # system | user | assistant | tool
    content: str


class LLMRouter:
    """
    Routes LLM calls to the correct model tier with:
    - Automatic model selection per agent
    - Fallback chain on failure
    - Real-time token + cost tracking
    - Per-call and cumulative reporting
    """

    def __init__(self, config_path: str = "config/templates/llm_config.json"):
        self._config = self._load_config(config_path)
        self._cost_rates: dict[str, dict] = self._config["cost_rates"]
        self._task_models: dict[str, dict] = self._config["task_models"]
        self._agent_defaults: dict[str, dict] = self._config["agent_defaults"]
        self._fallback_chain: dict[str, list] = self._config["fallback_chain"]

        # Live tracking
        self._calls: list[LLMCall] = []
        self._agent_totals: dict[str, dict] = {}   # per-agent accumulator

        # Configure LiteLLM
        litellm.set_verbose = False
        litellm.drop_params = True   # ignore unsupported params per model

        log.info("LLMRouter initialized", models=list(self._task_models.keys()))

    # ─────────────────────────────────────────────────────────────────────────
    # Public API
    # ─────────────────────────────────────────────────────────────────────────

    async def call(
        self,
        agent_name: str,
        messages: list[LLMMessage],
        tools: Optional[list[dict]] = None,
        tier_override: Optional[str] = None,
        model_override: Optional[str] = None,
        client_overrides: Optional[dict] = None,
    ) -> tuple[str, LLMCall]:
        """
        Make an async LLM call. Returns (response_text, call_record).

        Args:
            agent_name:      e.g. "research_agent" — used for model selection and tracking
            messages:        List of LLMMessage objects
            tools:           Optional tool definitions (OpenAI format)
            tier_override:   Force a specific tier ("heavy"/"fast"/"mini"/"balanced")
            model_override:  Force a specific litellm model string
            client_overrides: Per-client model overrides from client config

        Returns:
            (response_text, LLMCall record)
        """
        # Determine model
        model = self._resolve_model(agent_name, tier_override, model_override, client_overrides)
        tier = tier_override or self._agent_defaults.get(agent_name, {}).get("tier", "balanced")

        # Build litellm message format
        lm_messages = [{"role": m.role, "content": m.content} for m in messages]

        model_config = self._task_models.get(tier, self._task_models["balanced"])

        for attempt, attempt_model in enumerate(self._get_fallback_chain(model, tier)):
            start_ms = int(time.time() * 1000)
            call_id = str(uuid.uuid4())[:8]

            try:
                log.debug("LLM call", agent=agent_name, model=attempt_model, attempt=attempt + 1)

                kwargs: dict[str, Any] = {
                    "model": attempt_model,
                    "messages": lm_messages,
                    "max_tokens": model_config.get("max_tokens", 2048),
                    "temperature": model_config.get("temperature", 0.2),
                    "timeout": model_config.get("timeout_seconds", 60),
                }
                if tools:
                    kwargs["tools"] = tools
                    kwargs["tool_choice"] = "auto"

                response = await acompletion(**kwargs)

                # Extract usage
                usage = response.usage
                tokens_in = usage.prompt_tokens if usage else 0
                tokens_out = usage.completion_tokens if usage else 0
                cost = self._calculate_cost(attempt_model, tokens_in, tokens_out)
                duration_ms = int(time.time() * 1000) - start_ms

                call = LLMCall(
                    call_id=call_id,
                    agent_name=agent_name,
                    model=attempt_model,
                    tier=tier,
                    tokens_in=tokens_in,
                    tokens_out=tokens_out,
                    cost_usd=cost,
                    duration_ms=duration_ms,
                    success=True,
                )
                self._record_call(call)

                # Extract text response
                text = response.choices[0].message.content or ""
                return text, call

            except Exception as e:
                duration_ms = int(time.time() * 1000) - start_ms
                log.warning(
                    "LLM call failed",
                    agent=agent_name,
                    model=attempt_model,
                    error=str(e),
                    attempt=attempt + 1,
                )
                call = LLMCall(
                    call_id=call_id,
                    agent_name=agent_name,
                    model=attempt_model,
                    tier=tier,
                    tokens_in=0,
                    tokens_out=0,
                    cost_usd=0.0,
                    duration_ms=duration_ms,
                    success=False,
                    error=str(e),
                )
                self._record_call(call)

                if attempt == len(self._get_fallback_chain(model, tier)) - 1:
                    raise RuntimeError(
                        f"All models failed for agent {agent_name}. Last error: {e}"
                    ) from e
                continue

        raise RuntimeError(f"Exhausted all fallback models for {agent_name}")

    def get_live_stats(self) -> dict:
        """Return current token/cost stats for the dashboard."""
        total_in = sum(c.tokens_in for c in self._calls)
        total_out = sum(c.tokens_out for c in self._calls)
        total_cost = sum(c.cost_usd for c in self._calls)

        return {
            "total_tokens_in": total_in,
            "total_tokens_out": total_out,
            "total_cost_usd": total_cost,
            "total_calls": len(self._calls),
            "by_agent": dict(self._agent_totals),
            "recent_calls": [
                {
                    "call_id": c.call_id,
                    "agent": c.agent_name,
                    "model": c.model,
                    "tokens_in": c.tokens_in,
                    "tokens_out": c.tokens_out,
                    "cost": f"${c.cost_usd:.5f}",
                    "ms": c.duration_ms,
                    "ok": c.success,
                }
                for c in self._calls[-10:]
            ],
        }

    def get_cost_table_rows(self) -> list[dict]:
        """Return per-agent rows for the Rich dashboard table."""
        rows = []
        for agent_name, totals in self._agent_totals.items():
            rows.append({
                "agent": agent_name,
                "model": totals.get("last_model", "—"),
                "calls": totals.get("calls", 0),
                "tokens_in": f"{totals.get('tokens_in', 0):,}",
                "tokens_out": f"{totals.get('tokens_out', 0):,}",
                "cost": f"${totals.get('cost_usd', 0.0):.4f}",
            })
        return rows

    def reset_session(self) -> None:
        """Reset call history (call between workflow runs to get per-run costs)."""
        self._calls.clear()
        self._agent_totals.clear()

    # ─────────────────────────────────────────────────────────────────────────
    # Private helpers
    # ─────────────────────────────────────────────────────────────────────────

    def _resolve_model(
        self,
        agent_name: str,
        tier_override: Optional[str],
        model_override: Optional[str],
        client_overrides: Optional[dict],
    ) -> str:
        """Determine the model string to use, respecting override hierarchy."""
        # 1. Explicit model override (highest priority)
        if model_override:
            return model_override

        # 2. Client-level override from config
        if client_overrides and agent_name in client_overrides:
            override = client_overrides[agent_name]
            if override:
                return override

        # 3. Tier override
        if tier_override:
            return self._task_models[tier_override]["model"]

        # 4. Default per-agent config
        tier = self._agent_defaults.get(agent_name, {}).get("tier", "balanced")
        return self._task_models[tier]["model"]

    def _get_fallback_chain(self, primary_model: str, tier: str) -> list[str]:
        """Build the full ordered list of models to try."""
        fallbacks = self._fallback_chain.get(tier, [])
        chain = [primary_model] + [m for m in fallbacks if m != primary_model]
        return chain

    def _calculate_cost(self, model: str, tokens_in: int, tokens_out: int) -> float:
        """Calculate cost in USD based on config rates."""
        rates = self._cost_rates.get(model, {"input": 0.0, "output": 0.0})
        cost = (tokens_in * rates["input"] + tokens_out * rates["output"]) / 1_000_000
        return round(cost, 6)

    def _record_call(self, call: LLMCall) -> None:
        """Append call and update agent totals."""
        self._calls.append(call)

        agent = call.agent_name
        if agent not in self._agent_totals:
            self._agent_totals[agent] = {
                "calls": 0, "tokens_in": 0, "tokens_out": 0,
                "cost_usd": 0.0, "last_model": ""
            }

        t = self._agent_totals[agent]
        t["calls"] += 1
        t["tokens_in"] += call.tokens_in
        t["tokens_out"] += call.tokens_out
        t["cost_usd"] += call.cost_usd
        t["last_model"] = call.model

    def _load_config(self, config_path: str) -> dict:
        path = Path(config_path)
        if not path.exists():
            raise FileNotFoundError(f"LLM config not found: {config_path}")
        with open(path) as f:
            return json.load(f)
