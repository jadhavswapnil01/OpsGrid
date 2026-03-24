"""
agents/base_agent.py
====================
Abstract base class for all OpsGrid agents.
Every agent: receives input → calls LLM → uses tools → returns structured output.
Agents never call each other directly — all routing through the orchestrator.

CONSTANT — do not modify for business customization.
"""

from __future__ import annotations

import json
import re
import time
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any, Optional

import structlog

from core.llm_router import LLMCall, LLMMessage, LLMRouter
from core.state_manager import AgentStatus, StateManager

log = structlog.get_logger()

MAX_TOOL_ITERATIONS = 10   # Prevent infinite tool loops


# ─────────────────────────────────────────────────────────────────────────────
# Data Contracts (shared by all agents)
# ─────────────────────────────────────────────────────────────────────────────

@dataclass
class AgentInput:
    """Standardized input passed to every agent."""
    workflow_instance_id: str
    tenant_id: str
    tenant_config: dict                 # Full client config JSON
    accumulated_context: dict           # Everything collected so far in this run
    node_specific_data: dict            # Data specific to this agent's current task
    llm_overrides: Optional[dict] = None  # Per-client model overrides


@dataclass
class AgentOutput:
    """Standardized output from every agent."""
    success: bool
    confidence: float                   # 0.0 to 1.0
    output_data: dict                   # Structured output for next agent
    reasoning_chain: str                # Claude's thinking — stored for audit
    escalate: bool = False              # True = send to human queue
    escalation_reason: str = ""
    # Cost fields (populated automatically by base class)
    tokens_in: int = 0
    tokens_out: int = 0
    cost_usd: float = 0.0
    model_used: str = ""
    duration_ms: int = 0
    error: Optional[str] = None


# ─────────────────────────────────────────────────────────────────────────────
# Tool Registry
# ─────────────────────────────────────────────────────────────────────────────

@dataclass
class ToolResult:
    tool_name: str
    success: bool
    data: Any
    error: Optional[str] = None


class ToolRegistry:
    """Holds all available tools for a given workflow context."""

    def __init__(self):
        self._tools: dict[str, callable] = {}

    def register(self, name: str, fn: callable, schema: dict) -> None:
        self._tools[name] = {"fn": fn, "schema": schema}

    def get_schemas(self, tool_names: list[str]) -> list[dict]:
        """Return OpenAI-format tool schemas for specified tools."""
        schemas = []
        for name in tool_names:
            if name in self._tools:
                schemas.append(self._tools[name]["schema"])
        return schemas

    async def execute(self, tool_name: str, args: dict) -> ToolResult:
        """Execute a tool by name."""
        if tool_name not in self._tools:
            return ToolResult(tool_name=tool_name, success=False, data=None,
                              error=f"Tool '{tool_name}' not registered")
        try:
            fn = self._tools[tool_name]["fn"]
            result = await fn(**args)
            return ToolResult(tool_name=tool_name, success=True, data=result)
        except Exception as e:
            log.error("Tool execution failed", tool=tool_name, error=str(e))
            return ToolResult(tool_name=tool_name, success=False, data=None, error=str(e))


# ─────────────────────────────────────────────────────────────────────────────
# Base Agent
# ─────────────────────────────────────────────────────────────────────────────

class BaseAgent(ABC):
    """
    Abstract base for all OpsGrid agents.

    Subclasses must implement:
        - agent_type: str  (e.g. "research_agent")
        - system_prompt_template: str  (can contain {placeholders})
        - receive(input: AgentInput) -> AgentOutput
    """

    agent_type: str = "base_agent"
    system_prompt_template: str = ""

    def __init__(
        self,
        llm_router: LLMRouter,
        state_manager: StateManager,
        tool_registry: ToolRegistry,
    ):
        self._llm = llm_router
        self._state = state_manager
        self._tools = tool_registry
        self._log = log.bind(agent=self.agent_type)

    @abstractmethod
    async def receive(self, input: AgentInput) -> AgentOutput:
        """Main entry point. Must be implemented by every agent."""
        ...

    # ─────────────────────────────────────────────────────────────────────
    # Protected helpers — use these in subclass implementations
    # ─────────────────────────────────────────────────────────────────────

    async def _call_with_tools(
        self,
        messages: list[LLMMessage],
        available_tools: list[str],
        input: AgentInput,
    ) -> tuple[str, list[LLMCall]]:
        """
        Agentic tool-calling loop. Calls LLM, executes tools, loops until
        LLM returns a final text response (no more tool calls).

        Returns (final_text, all_llm_calls)
        """
        tool_schemas = self._tools.get_schemas(available_tools)
        all_calls: list[LLMCall] = []
        conversation = list(messages)  # mutable copy
        iterations = 0

        while iterations < MAX_TOOL_ITERATIONS:
            iterations += 1

            text, call = await self._llm.call(
                agent_name=self.agent_type,
                messages=conversation,
                tools=tool_schemas if tool_schemas else None,
                client_overrides=input.llm_overrides,
            )
            all_calls.append(call)

            # Check if LLM wants to call a tool
            if call.success and self._has_tool_call(text):
                tool_calls = self._extract_tool_calls(text)
                tool_results = []

                for tc in tool_calls:
                    self._log.debug("Executing tool", tool=tc["name"], args=tc["args"])
                    result = await self._tools.execute(tc["name"], tc["args"])
                    tool_results.append(
                        f"Tool: {tc['name']}\nResult: {json.dumps(result.data, default=str)}"
                        if result.success
                        else f"Tool: {tc['name']}\nERROR: {result.error}"
                    )

                # Add tool results back to conversation
                conversation.append(LLMMessage(role="assistant", content=text))
                conversation.append(LLMMessage(
                    role="user",
                    content="Tool results:\n" + "\n\n".join(tool_results)
                ))
            else:
                # Final response — no more tool calls
                return text, all_calls

        raise RuntimeError(f"Agent {self.agent_type} exceeded {MAX_TOOL_ITERATIONS} tool iterations")

    async def _simple_call(
        self,
        system: str,
        user: str,
        input: AgentInput,
        tier_override: Optional[str] = None,
    ) -> tuple[str, LLMCall]:
        """Simple single-turn LLM call (no tools)."""
        messages = [
            LLMMessage(role="system", content=system),
            LLMMessage(role="user", content=user),
        ]
        return await self._llm.call(
            agent_name=self.agent_type,
            messages=messages,
            client_overrides=input.llm_overrides,
            tier_override=tier_override,
        )

    def _build_system_prompt(self, input: AgentInput, **extra_vars) -> str:
        """Render the system prompt template with tenant config values."""
        cfg = input.tenant_config
        vars = {
            "tenant_name": cfg.get("client_name", "the company"),
            "industry": cfg.get("industry", "business"),
            "company_profile": json.dumps(cfg.get("company_profile", {}), indent=2),
            "business_rules": json.dumps(cfg.get("business_rules", {}), indent=2),
            "tone_profile": json.dumps(cfg.get("tone_profile", {}), indent=2),
            "action_library": json.dumps(cfg.get("action_library", {}), indent=2),
            "confidence_threshold": cfg.get("business_rules", {}).get("confidence_threshold", 0.75),
            **extra_vars,
        }
        try:
            return self.system_prompt_template.format_map(vars)
        except KeyError as e:
            self._log.warning("Prompt template key missing", key=str(e))
            return self.system_prompt_template

    def _parse_json_output(self, text: str) -> dict:
        """Safely parse JSON from LLM output, handling markdown fences."""
        # Strip markdown code fences
        cleaned = re.sub(r"```(?:json)?\n?(.*?)```", r"\1", text, flags=re.DOTALL).strip()
        try:
            return json.loads(cleaned)
        except json.JSONDecodeError:
            # Try extracting first JSON block
            match = re.search(r'\{.*\}', cleaned, re.DOTALL)
            if match:
                try:
                    return json.loads(match.group())
                except json.JSONDecodeError:
                    pass
            self._log.error("Failed to parse JSON output", text_preview=text[:200])
            return {"raw_output": text, "parse_error": True}

    def _aggregate_costs(self, calls: list[LLMCall]) -> dict:
        """Sum up token and cost data from multiple LLM calls."""
        return {
            "tokens_in": sum(c.tokens_in for c in calls),
            "tokens_out": sum(c.tokens_out for c in calls),
            "cost_usd": sum(c.cost_usd for c in calls),
            "model_used": calls[-1].model if calls else "",
        }

    def _has_tool_call(self, text: str) -> bool:
        """Detect if LLM response contains a tool call request."""
        # LiteLLM surfaces tool calls differently; check for markers
        return "<tool_call>" in text or '"tool_calls"' in text or "TOOL_CALL:" in text

    def _extract_tool_calls(self, text: str) -> list[dict]:
        """Parse tool call requests from LLM output."""
        calls = []
        # Handle simple TOOL_CALL: format we use in prompts
        for match in re.finditer(r"TOOL_CALL:\s*(\w+)\s*\{(.*?)\}", text, re.DOTALL):
            try:
                calls.append({
                    "name": match.group(1),
                    "args": json.loads("{" + match.group(2) + "}"),
                })
            except json.JSONDecodeError:
                pass
        return calls

    def _get_relevant_patterns(self, input: AgentInput, pattern_key_prefix: str) -> str:
        """Format historical patterns for injection into prompts."""
        patterns = input.accumulated_context.get("patterns", [])
        if not patterns:
            return "No historical patterns available yet."
        relevant = [p for p in patterns if p.get("key", "").startswith(pattern_key_prefix)]
        if not relevant:
            return "No patterns for this workflow type yet."
        return json.dumps(relevant[:5], indent=2, default=str)
