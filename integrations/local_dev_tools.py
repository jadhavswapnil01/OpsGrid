"""
integrations/local_dev_tools.py
================================
Local development tools that read directly from seed data files.
No external API calls, no credentials needed — reads from db/seed/data/.

These tools are ALWAYS registered (they gracefully return empty if seed data
doesn't exist). During development they replace HubSpot, Stripe, etc.

Tools registered per industry:
  SaaS:       product_api_usage, product_api_nps, product_api_deals
  Retail:     retail_get_inventory, retail_get_sales
  Healthcare: health_get_patients, health_get_appointments
  Finance:    finance_get_expenses, finance_get_employees

Universal: get_communication_history, get_activity_log
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Optional

import structlog

log = structlog.get_logger()

SEED_DIR = Path("db/seed/data")


def _load_seed(filename: str) -> list:
    """Load a JSON seed data file. Returns [] if missing."""
    path = SEED_DIR / filename
    if path.exists():
        try:
            data = json.loads(path.read_text())
            return data if isinstance(data, list) else []
        except Exception as e:
            log.warning("Seed data load failed", file=filename, error=str(e))
    return []


# ─────────────────────────────────────────────────────────────────────────────
# SaaS Tools
# ─────────────────────────────────────────────────────────────────────────────

async def product_api_usage(
    limit: int = 30,
    health_filter: Optional[str] = None,
    account_id: Optional[str] = None,
    include_healthy: bool = True,
) -> dict:
    """
    Get SaaS customer accounts with usage metrics and churn signals.
    Returns a focused sample prioritizing critical/at-risk accounts.

    Args:
        limit: Max accounts to return (keep ≤30 to avoid flooding context)
        health_filter: "critical" | "at_risk" | "healthy"
        account_id: Get one specific account by ID
        include_healthy: Include healthy accounts in mixed results
    """
    accounts = _load_seed("saas_accounts.json")
    if not accounts:
        return {"accounts": [], "summary": {"note": "No seed data. Run: python db/seed/saas_seed.py"}, "data_source": "local_dev_seed"}

    if account_id:
        filtered = [a for a in accounts if a.get("id") == account_id]
        return {"accounts": filtered, "total_accounts": len(accounts), "data_source": "local_dev_seed"}

    if health_filter:
        filtered = [a for a in accounts if a.get("_health_label") == health_filter]
        return {
            "accounts": filtered[:limit],
            "total_accounts": len(accounts),
            "filtered_count": len(filtered),
            "health_filter_applied": health_filter,
            "data_source": "local_dev_seed",
        }

    # Smart sample: prioritize risk, include some healthy for context
    critical = [a for a in accounts if a.get("_health_label") == "critical"]
    at_risk  = [a for a in accounts if a.get("_health_label") == "at_risk"]
    healthy  = [a for a in accounts if a.get("_health_label") == "healthy"]

    sample = critical[:8] + at_risk[:12]
    if include_healthy:
        sample += healthy[:5]
    sample = sample[:limit]

    return {
        "accounts": sample,
        "summary": {
            "total_accounts": len(accounts),
            "critical_count": len(critical),
            "at_risk_count": len(at_risk),
            "healthy_count": len(healthy),
            "sample_returned": len(sample),
        },
        "data_source": "local_dev_seed",
    }


async def product_api_nps(
    account_ids: Optional[list] = None,
    score_below: Optional[int] = None,
    limit: int = 50,
) -> dict:
    """
    Get NPS scores and verbatim feedback.

    Args:
        account_ids: Filter to specific account IDs
        score_below: Only return accounts with NPS < this value
        limit: Max results
    """
    accounts = _load_seed("saas_accounts.json")
    if not accounts:
        return {"nps_data": [], "summary": {}, "data_source": "local_dev_seed"}

    nps_data = []
    for a in accounts:
        nps = a.get("nps", {})
        if not nps:
            continue
        score = nps.get("score", 7)
        if account_ids and a.get("id") not in account_ids:
            continue
        if score_below is not None and score >= score_below:
            continue
        nps_data.append({
            "account_id": a.get("id"),
            "company_name": a.get("company_name"),
            "nps_score": score,
            "verbatim": nps.get("verbatim", ""),
            "date": nps.get("date", ""),
            "category": "promoter" if score >= 9 else ("passive" if score >= 7 else "detractor"),
        })

    nps_data = nps_data[:limit]
    avg = round(sum(d["nps_score"] for d in nps_data) / max(len(nps_data), 1), 1)

    return {
        "nps_data": nps_data,
        "summary": {
            "records_returned": len(nps_data),
            "average_nps": avg,
            "detractor_count": len([d for d in nps_data if d["nps_score"] < 7]),
            "promoter_count": len([d for d in nps_data if d["nps_score"] >= 9]),
        },
        "data_source": "local_dev_seed",
    }


async def product_api_deals(
    stalled_only: bool = False,
    stage: Optional[str] = None,
    limit: int = 30,
) -> dict:
    """Get sales pipeline deals."""
    deals = _load_seed("saas_deals.json")
    if stalled_only:
        deals = [d for d in deals if d.get("_stalled")]
    if stage:
        deals = [d for d in deals if d.get("stage") == stage]

    stalled = [d for d in deals if d.get("_stalled")]
    return {
        "deals": deals[:limit],
        "summary": {
            "total": len(deals),
            "stalled_count": len(stalled),
        },
        "data_source": "local_dev_seed",
    }


# ─────────────────────────────────────────────────────────────────────────────
# Communication / CRM Mock Tools (universal — used by all workflows)
# ─────────────────────────────────────────────────────────────────────────────

async def get_communication_history(
    account_id: Optional[str] = None,
    contact_id: Optional[str] = None,
    days_back: int = 30,
) -> dict:
    """
    Get recent email/communication history for an account.
    Returns empty history in dev mode — all accounts safe to email.
    """
    return {
        "emails_sent": [],
        "last_email_days_ago": None,
        "total_in_period": 0,
        "safe_to_email": True,
        "account_id": account_id,
        "contact_id": contact_id,
        "period_days": days_back,
        "data_source": "local_dev_mock",
        "note": "Dev mode — no communication history. All accounts are safe to contact.",
    }


async def get_activity_log(
    contact_id: Optional[str] = None,
    account_id: Optional[str] = None,
    days_back: int = 30,
) -> dict:
    """Get CRM activity log (mock in dev)."""
    return {
        "activities": [],
        "last_activity_days_ago": None,
        "total_activities": 0,
        "safe_to_contact": True,
        "data_source": "local_dev_mock",
    }


# ─────────────────────────────────────────────────────────────────────────────
# Retail Tools
# ─────────────────────────────────────────────────────────────────────────────

async def retail_get_inventory(
    risk_filter: Optional[str] = None,
    category: Optional[str] = None,
    limit: int = 40,
) -> dict:
    """Get product inventory with stockout/overstock risk indicators."""
    products = _load_seed("retail_products.json")
    if risk_filter:
        products = [p for p in products if p.get("_risk_label") == risk_filter]
    if category:
        products = [p for p in products if p.get("category") == category]

    stockouts = [p for p in products if p.get("_risk_label") == "stockout"]
    overstock = [p for p in products if p.get("_risk_label") == "overstock"]

    # Prioritize at-risk SKUs
    risky = [p for p in products if p.get("_risk_label") in ("stockout", "overstock")]
    healthy = [p for p in products if p.get("_risk_label") == "healthy"]
    sample = (risky + healthy[:5])[:limit]

    return {
        "products": sample,
        "summary": {
            "total_skus": len(products),
            "stockout_risk_count": len(stockouts),
            "overstock_count": len(overstock),
        },
        "data_source": "local_dev_seed",
    }


async def retail_get_sales(
    product_id: Optional[str] = None,
    category: Optional[str] = None,
    limit: int = 30,
) -> dict:
    """Get product sales velocity data."""
    products = _load_seed("retail_products.json")
    if product_id:
        products = [p for p in products if p.get("id") == product_id]
    if category:
        products = [p for p in products if p.get("category") == category]

    return {
        "sales_data": [
            {
                "product_id": p.get("id"),
                "sku": p.get("sku"),
                "name": p.get("name"),
                "units_sold_30d": p.get("sales_30d", 0),
                "units_sold_7d": p.get("sales_7d", 0),
                "sell_through_rate": p.get("sell_through_rate", 0),
                "days_of_supply": p.get("days_of_supply", 0),
                "reorder_point": p.get("reorder_point", 0),
                "current_stock": p.get("current_stock", 0),
            }
            for p in products[:limit]
        ],
        "data_source": "local_dev_seed",
    }


# ─────────────────────────────────────────────────────────────────────────────
# Healthcare Tools
# ─────────────────────────────────────────────────────────────────────────────

async def health_get_patients(
    risk_filter: Optional[str] = None,
    condition: Optional[str] = None,
    limit: int = 30,
) -> dict:
    """Get patient records with health risk indicators."""
    patients = _load_seed("healthcare_patients.json")
    if risk_filter:
        patients = [p for p in patients if p.get("_risk_label") == risk_filter]
    if condition:
        patients = [p for p in patients if condition.lower() in p.get("primary_condition", "").lower()]

    high_risk = [p for p in patients if p.get("_risk_label") == "high_risk"]
    moderate = [p for p in patients if p.get("_risk_label") == "moderate_risk"]
    sample = (high_risk[:10] + moderate[:10])[:limit]

    return {
        "patients": sample,
        "summary": {
            "total_patients": len(patients),
            "high_risk_count": len(high_risk),
            "moderate_risk_count": len(moderate),
        },
        "data_source": "local_dev_seed",
    }


async def health_get_appointments(
    patient_id: Optional[str] = None,
    status: Optional[str] = None,
    days_ahead: int = 14,
    limit: int = 50,
) -> dict:
    """Get appointment data — upcoming, no-shows, cancellations."""
    appointments = _load_seed("healthcare_appointments.json")
    if patient_id:
        appointments = [a for a in appointments if a.get("patient_id") == patient_id]
    if status:
        appointments = [a for a in appointments if a.get("status") == status]

    no_shows = [a for a in appointments if a.get("status") == "no_show"]
    scheduled = [a for a in appointments if a.get("status") == "scheduled"]

    return {
        "appointments": appointments[:limit],
        "summary": {
            "total": len(appointments),
            "no_show_count": len(no_shows),
            "upcoming_count": len(scheduled),
        },
        "data_source": "local_dev_seed",
    }


# ─────────────────────────────────────────────────────────────────────────────
# Finance Tools
# ─────────────────────────────────────────────────────────────────────────────

async def finance_get_expenses(
    department: Optional[str] = None,
    anomaly_only: bool = False,
    amount_above: Optional[float] = None,
    limit: int = 40,
) -> dict:
    """Get corporate expense transactions with anomaly flags."""
    transactions = _load_seed("finance_expenses.json")
    if department:
        transactions = [t for t in transactions if t.get("department") == department]
    if anomaly_only:
        transactions = [t for t in transactions if t.get("_is_anomaly")]
    if amount_above is not None:
        transactions = [t for t in transactions if t.get("amount", 0) >= amount_above]

    anomalies = [t for t in transactions if t.get("_is_anomaly")]
    # Prioritize anomalies
    sample = [t for t in transactions if t.get("_is_anomaly")]
    sample += [t for t in transactions if not t.get("_is_anomaly")]
    sample = sample[:limit]

    return {
        "transactions": sample,
        "summary": {
            "total_transactions": len(transactions),
            "anomaly_count": len(anomalies),
            "total_amount": round(sum(t.get("amount", 0) for t in sample), 2),
            "anomaly_amount": round(sum(t.get("amount", 0) for t in anomalies), 2),
        },
        "data_source": "local_dev_seed",
    }


async def finance_get_employees(
    department: Optional[str] = None,
    limit: int = 50,
) -> list:
    """Get employee records for expense attribution."""
    transactions = _load_seed("finance_expenses.json")
    seen: set = set()
    employees = []
    for t in transactions:
        emp_id = t.get("employee_id")
        if emp_id and emp_id not in seen:
            seen.add(emp_id)
            employees.append({
                "id": emp_id,
                "name": t.get("employee_name"),
                "department": t.get("department"),
                "manager": t.get("manager"),
                "email": t.get("employee_email", ""),
            })
    if department:
        employees = [e for e in employees if e.get("department") == department]
    return employees[:limit]


# ─────────────────────────────────────────────────────────────────────────────
# Schema + Function Registry
# ─────────────────────────────────────────────────────────────────────────────

LOCAL_TOOL_FUNCTIONS: dict[str, Any] = {
    "product_api_usage": product_api_usage,
    "product_api_nps": product_api_nps,
    "product_api_deals": product_api_deals,
    "get_communication_history": get_communication_history,
    "get_activity_log": get_activity_log,
    "retail_get_inventory": retail_get_inventory,
    "retail_get_sales": retail_get_sales,
    "health_get_patients": health_get_patients,
    "health_get_appointments": health_get_appointments,
    "finance_get_expenses": finance_get_expenses,
    "finance_get_employees": finance_get_employees,
}

LOCAL_TOOL_SCHEMAS: dict[str, dict] = {
    "product_api_usage": {
        "type": "function",
        "function": {
            "name": "product_api_usage",
            "description": "Get SaaS customer accounts with usage metrics, DAU trends, support tickets, renewal dates, and churn risk indicators. Returns a focused sample prioritizing critical/at-risk accounts.",
            "parameters": {
                "type": "object",
                "properties": {
                    "limit": {"type": "integer", "description": "Max accounts to return (default 30)", "default": 30},
                    "health_filter": {
                        "type": "string",
                        "enum": ["critical", "at_risk", "healthy"],
                        "description": "Filter by account health label",
                    },
                    "account_id": {"type": "string", "description": "Get one specific account by ID"},
                    "include_healthy": {"type": "boolean", "description": "Include healthy accounts for context", "default": True},
                },
            },
        },
    },
    "product_api_nps": {
        "type": "function",
        "function": {
            "name": "product_api_nps",
            "description": "Get NPS scores and customer feedback verbatim. Useful for identifying detractors and at-risk signals.",
            "parameters": {
                "type": "object",
                "properties": {
                    "account_ids": {"type": "array", "items": {"type": "string"}, "description": "Filter by specific account IDs"},
                    "score_below": {"type": "integer", "description": "Only return accounts with NPS below this value"},
                    "limit": {"type": "integer", "default": 50},
                },
            },
        },
    },
    "product_api_deals": {
        "type": "function",
        "function": {
            "name": "product_api_deals",
            "description": "Get sales pipeline deals with stage, days-in-stage, and stall indicators.",
            "parameters": {
                "type": "object",
                "properties": {
                    "stalled_only": {"type": "boolean", "description": "Only return stalled deals"},
                    "stage": {"type": "string", "enum": ["discovery", "demo", "proposal", "negotiation", "closing"]},
                    "limit": {"type": "integer", "default": 30},
                },
            },
        },
    },
    "get_communication_history": {
        "type": "function",
        "function": {
            "name": "get_communication_history",
            "description": "Check recent email/communication history for an account. Used to prevent duplicate outreach within 7 days.",
            "parameters": {
                "type": "object",
                "properties": {
                    "account_id": {"type": "string", "description": "Account ID to check"},
                    "contact_id": {"type": "string", "description": "Contact/email ID to check"},
                    "days_back": {"type": "integer", "description": "Days of history to retrieve", "default": 30},
                },
            },
        },
    },
    "get_activity_log": {
        "type": "function",
        "function": {
            "name": "get_activity_log",
            "description": "Get CRM activity log for a contact or account.",
            "parameters": {
                "type": "object",
                "properties": {
                    "contact_id": {"type": "string"},
                    "account_id": {"type": "string"},
                    "days_back": {"type": "integer", "default": 30},
                },
            },
        },
    },
    "retail_get_inventory": {
        "type": "function",
        "function": {
            "name": "retail_get_inventory",
            "description": "Get retail product inventory levels with stockout and overstock risk indicators.",
            "parameters": {
                "type": "object",
                "properties": {
                    "risk_filter": {"type": "string", "enum": ["stockout", "overstock", "healthy"]},
                    "category": {"type": "string", "description": "Product category"},
                    "limit": {"type": "integer", "default": 40},
                },
            },
        },
    },
    "retail_get_sales": {
        "type": "function",
        "function": {
            "name": "retail_get_sales",
            "description": "Get product sales velocity: units sold, sell-through rate, days of supply.",
            "parameters": {
                "type": "object",
                "properties": {
                    "product_id": {"type": "string"},
                    "category": {"type": "string"},
                    "limit": {"type": "integer", "default": 30},
                },
            },
        },
    },
    "health_get_patients": {
        "type": "function",
        "function": {
            "name": "health_get_patients",
            "description": "Get patient records with health risk levels, adherence scores, and engagement status.",
            "parameters": {
                "type": "object",
                "properties": {
                    "risk_filter": {"type": "string", "enum": ["high_risk", "moderate_risk", "stable"]},
                    "condition": {"type": "string", "description": "Primary condition filter (e.g. diabetes, hypertension)"},
                    "limit": {"type": "integer", "default": 30},
                },
            },
        },
    },
    "health_get_appointments": {
        "type": "function",
        "function": {
            "name": "health_get_appointments",
            "description": "Get appointment data: upcoming, no-shows, cancellations. Used to identify disengaged patients.",
            "parameters": {
                "type": "object",
                "properties": {
                    "patient_id": {"type": "string"},
                    "status": {"type": "string", "enum": ["scheduled", "no_show", "cancelled", "completed"]},
                    "days_ahead": {"type": "integer", "default": 14},
                    "limit": {"type": "integer", "default": 50},
                },
            },
        },
    },
    "finance_get_expenses": {
        "type": "function",
        "function": {
            "name": "finance_get_expenses",
            "description": "Get corporate expense transactions with anomaly flags, policy violation indicators, and department breakdowns.",
            "parameters": {
                "type": "object",
                "properties": {
                    "department": {"type": "string", "description": "Filter by department name"},
                    "anomaly_only": {"type": "boolean", "description": "Only return flagged anomalies", "default": False},
                    "amount_above": {"type": "number", "description": "Filter transactions above this USD amount"},
                    "limit": {"type": "integer", "default": 40},
                },
            },
        },
    },
    "finance_get_employees": {
        "type": "function",
        "function": {
            "name": "finance_get_employees",
            "description": "Get employee records for expense attribution and manager lookup.",
            "parameters": {
                "type": "object",
                "properties": {
                    "department": {"type": "string"},
                    "limit": {"type": "integer", "default": 50},
                },
            },
        },
    },
}