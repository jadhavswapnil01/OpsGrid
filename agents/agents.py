"""
agents/
=======
All 6 specialized OpsGrid agents. Each extends BaseAgent with specific
responsibilities. Prompts are loaded from workflow/prompts/ at runtime.
"""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Optional

import structlog

from agents.base_agent import AgentInput, AgentOutput, BaseAgent, LLMMessage

log = structlog.get_logger()


def _load_prompt(prompt_file: str) -> str:
    """Load a prompt template from the prompts directory."""
    path = Path("workflows/prompts") / prompt_file
    if path.exists():
        return path.read_text()
    return ""   # Fallback — agent will use inline template


# ─────────────────────────────────────────────────────────────────────────────
# 1. RESEARCH AGENT
# Pulls all relevant data from connected sources. Tool-heavy. Fast model.
# ─────────────────────────────────────────────────────────────────────────────

class ResearchAgent(BaseAgent):
    """
    Gathers all data needed for the workflow. Uses many tool calls.
    Assigned fast model tier (Groq/Haiku) — speed and low cost matter here.
    """

    agent_type = "research_agent"

    async def receive(self, input: AgentInput) -> AgentOutput:
        start = time.time()
        node_data = input.node_specific_data
        prompt_file = node_data.get("prompt_file", "")
        available_tools = node_data.get("tools", [])

        # Load prompt template
        prompt_template = _load_prompt(prompt_file) if prompt_file else self._default_research_prompt()

        system = prompt_template.format(
            tenant_name=input.tenant_config.get("client_name", "the company"),
            industry=input.tenant_config.get("industry", "business"),
            integration_config=json.dumps(
                {k: {"enabled": v.get("enabled")} for k, v in
                 input.tenant_config.get("integrations", {}).items()},
                indent=2
            ),
            current_datetime=__import__("datetime").datetime.utcnow().isoformat(),
        )

        user = (
            f"Signal that triggered this workflow: "
            f"{json.dumps(input.node_specific_data.get('trigger_signal', {}), indent=2)}\n\n"
            f"Gather all relevant data using the available tools."
        )

        messages = [
            LLMMessage(role="system", content=system),
            LLMMessage(role="user", content=user),
        ]

        try:
            text, calls = await self._call_with_tools(messages, available_tools, input)
            output_data = self._parse_json_output(text)
            costs = self._aggregate_costs(calls)

            return AgentOutput(
                success=True,
                confidence=0.95,   # Research is mostly factual — high confidence
                output_data=output_data,
                reasoning_chain=f"Research completed via {len(calls)} LLM calls. "
                                f"Tools used: {available_tools}",
                **costs,
                duration_ms=int((time.time() - start) * 1000),
            )
        except Exception as e:
            log.error("Research agent failed", error=str(e))
            return AgentOutput(
                success=False,
                confidence=0.0,
                output_data={},
                reasoning_chain="",
                error=str(e),
                duration_ms=int((time.time() - start) * 1000),
            )

    def _default_research_prompt(self) -> str:
        return (
            "You are a data gathering agent for {tenant_name}, a {industry} company.\n"
            "Your only job: collect all relevant data using the available tools.\n"
            "Do NOT analyze — just gather and return structured JSON.\n"
            "Current datetime: {current_datetime}\n"
            "Integrations configured: {integration_config}"
        )


# ─────────────────────────────────────────────────────────────────────────────
# 2. REASONING AGENT
# Core analysis. Scores, ranks, recommends. Heavy model.
# ─────────────────────────────────────────────────────────────────────────────

class ReasoningAgent(BaseAgent):
    """
    The brain. Analyzes research data, applies business rules, recommends actions.
    Assigned heavy model tier (Claude Sonnet) — quality is critical.
    """

    agent_type = "reasoning_agent"

    async def receive(self, input: AgentInput) -> AgentOutput:
        start = time.time()
        node_data = input.node_specific_data
        prompt_file = node_data.get("prompt_file", "")

        prompt_template = _load_prompt(prompt_file) if prompt_file else self._default_reasoning_prompt()

        # Build rich system context from tenant config
        cfg = input.tenant_config
        br = cfg.get("business_rules", {})

        system = prompt_template.format(
            tenant_name=cfg.get("client_name", "the company"),
            industry=cfg.get("industry", "business"),
            company_profile=json.dumps(cfg.get("company_profile", {}), indent=2),
            business_rules=json.dumps(br, indent=2),
            tone_profile=json.dumps(cfg.get("tone_profile", {}), indent=2),
            action_library=json.dumps(cfg.get("action_library", {}), indent=2),
            confidence_threshold=br.get("confidence_threshold", 0.75),
            churn_risk=json.dumps(br.get("churn_risk", {}), indent=2),
            pipeline=json.dumps(br.get("pipeline", {}), indent=2),
            relevant_patterns=self._get_relevant_patterns(input, "saas_churn"),
        )

        research_output = input.accumulated_context.get("research", {})
        user = (
            f"Research data gathered:\n{json.dumps(research_output, indent=2, default=str)}\n\n"
            f"Signal that triggered this workflow: "
            f"{json.dumps(node_data.get('trigger_signal', {}))}\n\n"
            f"Current date/time: {__import__('datetime').datetime.utcnow().isoformat()}\n\n"
            f"Recommend the best actions. Return ONLY valid JSON."
        )

        try:
            text, call = await self._simple_call(system, user, input)
            output_data = self._parse_json_output(text)
            confidence = float(output_data.get("reasoning_confidence", 0.8))
            should_escalate = output_data.get("escalate", False)
            escalation_reason = output_data.get("escalation_reason", "")

            # Check if below confidence threshold
            threshold = cfg.get("business_rules", {}).get("confidence_threshold", 0.75)
            if confidence < threshold:
                should_escalate = True
                escalation_reason = (
                    f"Confidence {confidence:.0%} below threshold {threshold:.0%}. "
                    f"Original reason: {escalation_reason}"
                )

            return AgentOutput(
                success=True,
                confidence=confidence,
                output_data=output_data,
                reasoning_chain=text,
                escalate=should_escalate,
                escalation_reason=escalation_reason,
                tokens_in=call.tokens_in,
                tokens_out=call.tokens_out,
                cost_usd=call.cost_usd,
                model_used=call.model,
                duration_ms=int((time.time() - start) * 1000),
            )
        except Exception as e:
            log.error("Reasoning agent failed", error=str(e))
            return AgentOutput(
                success=False, confidence=0.0, output_data={}, reasoning_chain="",
                error=str(e), duration_ms=int((time.time() - start) * 1000),
            )

    def _default_reasoning_prompt(self) -> str:
        return (
            "You are an autonomous business reasoning agent for {tenant_name}, a {industry} company.\n"
            "Company context: {company_profile}\n"
            "Business rules: {business_rules}\n"
            "Historical patterns: {relevant_patterns}\n"
            "Available actions: {action_library}\n"
            "Confidence threshold: {confidence_threshold}\n\n"
            "Analyze the data, identify the most important situations, "
            "and recommend the best actions.\n"
            "Return ONLY valid JSON with: situation_summary, urgency, reasoning_confidence, "
            "recommended_actions (list with action_id, confidence, reasoning, expected_outcome), "
            "escalate (bool), escalation_reason."
        )


# ─────────────────────────────────────────────────────────────────────────────
# 3. DRAFTING AGENT
# Writes all communications. Heavy model. Brand voice critical.
# ─────────────────────────────────────────────────────────────────────────────

class DraftingAgent(BaseAgent):
    """
    Writes personalized emails, briefs, and documents.
    Assigned heavy model tier — writing quality is the product.
    """

    agent_type = "drafting_agent"

    async def receive(self, input: AgentInput) -> AgentOutput:
        start = time.time()
        node_data = input.node_specific_data
        prompt_file = node_data.get("prompt_file", "")
        prompt_template = _load_prompt(prompt_file) if prompt_file else self._default_drafting_prompt()

        cfg = input.tenant_config
        tone = cfg.get("tone_profile", {})
        available_tools = node_data.get("tools", [])

        system = prompt_template.format(
            tenant_name=cfg.get("client_name", "the company"),
            industry=cfg.get("industry", "business"),
            tone_profile=json.dumps(tone, indent=2),
            **{f"tone_profile.{k}": v for k, v in tone.items()},
        )

        reasoning_output = input.accumulated_context.get("reasoning", {})
        user = (
            f"Reasoning output:\n{json.dumps(reasoning_output, indent=2, default=str)}\n\n"
            f"Communication history will be fetched via tools.\n\n"
            f"Draft all required communications. Return ONLY valid JSON."
        )

        messages = [
            LLMMessage(role="system", content=system),
            LLMMessage(role="user", content=user),
        ]

        try:
            text, calls = await self._call_with_tools(messages, available_tools, input)
            output_data = self._parse_json_output(text)
            costs = self._aggregate_costs(calls)

            return AgentOutput(
                success=True,
                confidence=0.85,
                output_data=output_data,
                reasoning_chain=f"Drafted {len(output_data.get('drafts', []))} emails, "
                                f"{len(output_data.get('exec_briefs', []))} briefs",
                **costs,
                duration_ms=int((time.time() - start) * 1000),
            )
        except Exception as e:
            log.error("Drafting agent failed", error=str(e))
            return AgentOutput(
                success=False, confidence=0.0, output_data={}, reasoning_chain="",
                error=str(e), duration_ms=int((time.time() - start) * 1000),
            )

    def _default_drafting_prompt(self) -> str:
        return (
            "You are a professional business writer for {tenant_name}.\n"
            "Tone profile: {tone_profile}\n"
            "Write all communications based on the reasoning output.\n"
            "NEVER use placeholder text. Use actual names from the data.\n"
            "Return JSON: {{ 'drafts': [...], 'exec_briefs': [...] }}"
        )


# ─────────────────────────────────────────────────────────────────────────────
# 4. VERIFICATION AGENT
# Rule checker. Fast/mini model. Deterministic checks.
# ─────────────────────────────────────────────────────────────────────────────

class VerificationAgent(BaseAgent):
    """
    Checks drafts against business rules. Fast model — deterministic checking.
    Catches: wrong recipients, duplicate emails, tone violations, factual errors.
    """

    agent_type = "verification_agent"

    async def receive(self, input: AgentInput) -> AgentOutput:
        start = time.time()
        cfg = input.tenant_config
        br = cfg.get("business_rules", {})
        node_data = input.node_specific_data
        available_tools = node_data.get("tools", [])

        system = (
            f"You are a quality verification agent for {cfg.get('client_name', 'the company')}.\n\n"
            f"VERIFICATION RULES:\n"
            f"1. Each email recipient must match the account from research data\n"
            f"2. No email if we sent one to this account in the past 7 days\n"
            f"3. Tone must match: {json.dumps(cfg.get('tone_profile', {}), indent=2)}\n"
            f"4. Dollar amounts and metrics must match research data\n"
            f"5. No placeholder text like [Name] or [Company]\n"
            f"6. Operating hours: {json.dumps(br.get('operating_hours', {}))}\n\n"
            f"Return JSON: {{ 'passed': bool, 'approved_drafts': [...], "
            f"'rejected_drafts': [{{...draft, 'rejection_reason'}}], 'issues': [...] }}"
        )

        drafts = input.accumulated_context.get("drafting", {})
        research = input.accumulated_context.get("research", {})

        user = (
            f"Drafts to verify:\n{json.dumps(drafts, indent=2, default=str)}\n\n"
            f"Research data (ground truth):\n{json.dumps(research, indent=2, default=str)}\n\n"
            f"Check each draft against the rules. Use tools to check communication history."
        )

        messages = [
            LLMMessage(role="system", content=system),
            LLMMessage(role="user", content=user),
        ]

        try:
            text, calls = await self._call_with_tools(messages, available_tools, input)
            output_data = self._parse_json_output(text)
            passed = output_data.get("passed", False)
            issues = output_data.get("issues", [])
            costs = self._aggregate_costs(calls)

            escalate = not passed and len(output_data.get("approved_drafts", [])) == 0

            return AgentOutput(
                success=True,
                confidence=0.95,
                output_data=output_data,
                reasoning_chain=f"Verification {'PASSED' if passed else 'FAILED'}. Issues: {issues}",
                escalate=escalate,
                escalation_reason=f"All drafts rejected: {'; '.join(issues)}" if escalate else "",
                **costs,
                duration_ms=int((time.time() - start) * 1000),
            )
        except Exception as e:
            log.error("Verification agent failed", error=str(e))
            return AgentOutput(
                success=False, confidence=0.0, output_data={"passed": False}, reasoning_chain="",
                error=str(e), duration_ms=int((time.time() - start) * 1000),
            )


# ─────────────────────────────────────────────────────────────────────────────
# 5. EXECUTION AGENT
# Fires actions. Deterministic. Fast/mini model.
# ─────────────────────────────────────────────────────────────────────────────

class ExecutionAgent(BaseAgent):
    """
    Executes approved actions: sends emails, creates CRM tasks, posts Slack.
    Deterministic — just calls tools. Mini model.
    """

    agent_type = "execution_agent"

    async def receive(self, input: AgentInput) -> AgentOutput:
        start = time.time()
        cfg = input.tenant_config
        node_data = input.node_specific_data
        available_tools = node_data.get("tools", [])

        verification_output = input.accumulated_context.get("verification", {})
        approved_drafts = verification_output.get("approved_drafts", [])
        reasoning_output = input.accumulated_context.get("reasoning", {})

        system = (
            f"You are an execution agent for {cfg.get('client_name', 'the company')}.\n"
            f"Execute ALL approved actions using the available tools.\n"
            f"For each action: call the appropriate tool, confirm success, log the result.\n"
            f"Track: emails_queued, tasks_created, slack_alerts_sent.\n"
            f"If queue_for_approval is true for emails, queue them — do not send directly.\n"
            f"Integration config: {json.dumps(cfg.get('integrations', {}), indent=2)}\n\n"
            f"Return JSON: {{ 'actions_taken': [...], 'emails_queued': int, "
            f"'tasks_created': int, 'slack_alerts_sent': int, 'errors': [...] }}"
        )

        user = (
            f"Approved drafts to execute:\n{json.dumps(approved_drafts, indent=2, default=str)}\n\n"
            f"Reasoning output (for context on recommended actions):\n"
            f"{json.dumps(reasoning_output, indent=2, default=str)}\n\n"
            f"Execute all approved actions now."
        )

        messages = [
            LLMMessage(role="system", content=system),
            LLMMessage(role="user", content=user),
        ]

        try:
            text, calls = await self._call_with_tools(messages, available_tools, input)
            output_data = self._parse_json_output(text)
            costs = self._aggregate_costs(calls)

            actions = output_data.get("actions_taken", [])
            return AgentOutput(
                success=True,
                confidence=1.0,   # Execution is binary — it either worked or failed
                output_data=output_data,
                reasoning_chain=f"Executed {len(actions)} actions. "
                                f"Emails: {output_data.get('emails_queued', 0)}, "
                                f"Tasks: {output_data.get('tasks_created', 0)}, "
                                f"Slack: {output_data.get('slack_alerts_sent', 0)}",
                **costs,
                duration_ms=int((time.time() - start) * 1000),
            )
        except Exception as e:
            log.error("Execution agent failed", error=str(e))
            return AgentOutput(
                success=False, confidence=0.0, output_data={}, reasoning_chain="",
                error=str(e), duration_ms=int((time.time() - start) * 1000),
            )


# ─────────────────────────────────────────────────────────────────────────────
# 6. MEMORY AGENT
# Logs outcomes and updates pattern store. Mini model.
# ─────────────────────────────────────────────────────────────────────────────

class MemoryAgent(BaseAgent):
    """
    Extracts patterns from completed workflow, updates the pattern store.
    This is what makes OpsGrid learn from every run.
    """

    agent_type = "memory_agent"

    async def receive(self, input: AgentInput) -> AgentOutput:
        start = time.time()
        cfg = input.tenant_config
        industry = cfg.get("industry", "generic")

        full_context = input.accumulated_context
        execution_output = full_context.get("execution", {})
        reasoning_output = full_context.get("reasoning", {})

        system = (
            f"You are a memory extraction agent for {cfg.get('client_name', 'the company')}.\n"
            f"Extract patterns from this completed workflow run for future learning.\n\n"
            f"Pattern format: {{ 'key': 'descriptive_pattern_key', 'description': str, "
            f"'outcome_indicator': str, 'value': any }}\n\n"
            f"Focus on: account risk patterns, effective intervention types, timing patterns.\n"
            f"Return JSON: {{ 'patterns_to_store': [...], 'outcomes_to_log': [...], "
            f"'summary': str }}"
        )

        user = (
            f"Completed workflow context:\n"
            f"Industry: {industry}\n"
            f"Tenant: {cfg.get('client_name')}\n"
            f"Actions taken: {json.dumps(execution_output, indent=2, default=str)}\n"
            f"Reasoning output: {json.dumps(reasoning_output, indent=2, default=str)}\n\n"
            f"Extract all learnable patterns."
        )

        try:
            text, call = await self._simple_call(system, user, input)
            output_data = self._parse_json_output(text)

            # Persist patterns to state manager
            patterns = output_data.get("patterns_to_store", [])
            for pattern in patterns:
                pattern_key = f"{industry}_{pattern.get('key', 'unknown')}"
                await self._state.upsert_pattern(
                    tenant_id=input.tenant_id,
                    pattern_key=pattern_key,
                    pattern_data=pattern,
                    success=True,
                )

            return AgentOutput(
                success=True,
                confidence=1.0,
                output_data={
                    "patterns_updated": len(patterns),
                    "outcomes_logged": len(output_data.get("outcomes_to_log", [])),
                    "summary": output_data.get("summary", ""),
                },
                reasoning_chain=f"Stored {len(patterns)} patterns for future runs",
                tokens_in=call.tokens_in,
                tokens_out=call.tokens_out,
                cost_usd=call.cost_usd,
                model_used=call.model,
                duration_ms=int((time.time() - start) * 1000),
            )
        except Exception as e:
            log.error("Memory agent failed", error=str(e))
            return AgentOutput(
                success=False, confidence=0.0, output_data={}, reasoning_chain="",
                error=str(e), duration_ms=int((time.time() - start) * 1000),
            )
