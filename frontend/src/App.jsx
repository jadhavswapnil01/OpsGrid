import { useState, useEffect, useCallback, useRef } from "react";

// ═══════════════════════════════════════════════════════════════════════════════
// OpsGrid Frontend Dashboard
// React + Tailwind — all pages in one component for portability
// Pages: Dashboard, Workflows, Escalations, Token/Cost Monitor, Config, Evidence
// ═══════════════════════════════════════════════════════════════════════════════

const API_BASE = "http://localhost:8000/api/v1";
const POLL_MS = 3000;

// ── Utilities ─────────────────────────────────────────────────────────────────

const api = async (path, opts = {}) => {
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      headers: { "Content-Type": "application/json" },
      ...opts,
    });
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
    return await res.json();
  } catch (e) {
    console.error("API error", path, e.message);
    return null;
  }
};

const formatCost = (n) => `$${(n || 0).toFixed(5)}`;
const formatNum = (n) => (n || 0).toLocaleString();
const timeAgo = (iso) => {
  if (!iso) return "—";
  const diff = (Date.now() - new Date(iso)) / 1000;
  if (diff < 60) return `${Math.floor(diff)}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  return `${Math.floor(diff / 3600)}h ago`;
};

const STATUS_COLORS = {
  running: "bg-green-500/20 text-green-300 border-green-500/40",
  completed: "bg-emerald-500/20 text-emerald-300 border-emerald-500/40",
  escalated: "bg-yellow-500/20 text-yellow-300 border-yellow-500/40",
  paused: "bg-yellow-500/20 text-yellow-300 border-yellow-500/40",
  failed: "bg-red-500/20 text-red-300 border-red-500/40",
  stopped: "bg-red-500/20 text-red-300 border-red-500/40",
  pending: "bg-gray-500/20 text-gray-400 border-gray-500/40",
};

const Badge = ({ status }) => (
  <span className={`px-2 py-0.5 rounded border text-xs font-mono uppercase tracking-wide ${STATUS_COLORS[status] || STATUS_COLORS.pending}`}>
    {status}
  </span>
);

// ── Trigger Modal ─────────────────────────────────────────────────────────────

const TriggerModal = ({ onClose, onTrigger, tenants }) => {
  const [tenantId, setTenantId] = useState(tenants[0]?.id || "");
  const [workflow, setWorkflow] = useState("saas_churn_prevention");
  const [signal, setSignal] = useState('{"type":"manual","source":"dashboard"}');
  const [loading, setLoading] = useState(false);

  const WORKFLOWS = [
    "saas_churn_prevention", "saas_pipeline_velocity",
    "cpg_distributor_health", "cpg_trade_promo_roi",
  ];

  const handleSubmit = async () => {
    setLoading(true);
    try {
      const signalData = JSON.parse(signal);
      await onTrigger(tenantId, workflow, signalData);
      onClose();
    } catch (e) {
      alert("Invalid signal JSON: " + e.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50">
      <div className="bg-gray-900 border border-gray-700 rounded-xl p-6 w-full max-w-md shadow-2xl">
        <h2 className="text-lg font-bold text-white mb-4">⚡ Trigger Workflow</h2>
        <p className="text-xs text-gray-400 mb-4">Manual signal — work starts immediately on submit.</p>

        <div className="space-y-3">
          <div>
            <label className="text-xs text-gray-400 mb-1 block">Tenant</label>
            <select
              value={tenantId}
              onChange={e => setTenantId(e.target.value)}
              className="w-full bg-gray-800 border border-gray-700 rounded px-3 py-2 text-white text-sm"
            >
              {tenants.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
              {!tenants.length && <option value="demo">Demo Tenant</option>}
            </select>
          </div>
          <div>
            <label className="text-xs text-gray-400 mb-1 block">Workflow</label>
            <select
              value={workflow}
              onChange={e => setWorkflow(e.target.value)}
              className="w-full bg-gray-800 border border-gray-700 rounded px-3 py-2 text-white text-sm"
            >
              {WORKFLOWS.map(w => <option key={w} value={w}>{w}</option>)}
            </select>
          </div>
          <div>
            <label className="text-xs text-gray-400 mb-1 block">Signal JSON</label>
            <textarea
              value={signal}
              onChange={e => setSignal(e.target.value)}
              rows={3}
              className="w-full bg-gray-800 border border-gray-700 rounded px-3 py-2 text-white text-sm font-mono"
            />
          </div>
        </div>

        <div className="flex gap-2 mt-5">
          <button
            onClick={handleSubmit}
            disabled={loading}
            className="flex-1 bg-green-600 hover:bg-green-500 disabled:opacity-50 text-white rounded py-2 text-sm font-semibold"
          >
            {loading ? "Starting…" : "🚀 Start Workflow"}
          </button>
          <button onClick={onClose} className="px-4 bg-gray-700 hover:bg-gray-600 text-white rounded text-sm">
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
};

// ── Pages ─────────────────────────────────────────────────────────────────────

const DashboardHome = ({ workflows, escalations, health, onTrigger, tenants }) => {
  const active = workflows.filter(w => w.status === "running").length;
  const pending_esc = escalations.filter(e => e.status === "pending").length;
  const total_cost = workflows.reduce((s, w) => s + (w.total_cost_usd || 0), 0);
  const completed = workflows.filter(w => w.status === "completed").length;

  const stats = [
    { label: "Active Workflows", value: active, icon: "⚡", color: "text-green-400" },
    { label: "Escalations Pending", value: pending_esc, icon: "🔔", color: "text-yellow-400" },
    { label: "Completed Today", value: completed, icon: "✓", color: "text-emerald-400" },
    { label: "Total Session Cost", value: formatCost(total_cost), icon: "💰", color: "text-blue-400" },
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-white">OpsGrid</h1>
          <p className="text-gray-400 text-sm">Autonomous Multi-Agent Workflow Engine</p>
        </div>
        <div className="flex items-center gap-2">
          <span className={`w-2 h-2 rounded-full ${health?.status === "ok" ? "bg-green-400" : "bg-red-400"} animate-pulse`} />
          <span className="text-gray-400 text-xs">{health?.status === "ok" ? "All systems operational" : "Degraded"}</span>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {stats.map(s => (
          <div key={s.label} className="bg-gray-900 border border-gray-800 rounded-xl p-4">
            <div className="text-2xl mb-1">{s.icon}</div>
            <div className={`text-2xl font-bold ${s.color}`}>{s.value}</div>
            <div className="text-xs text-gray-500 mt-1">{s.label}</div>
          </div>
        ))}
      </div>

      <div className="bg-gray-900 border border-gray-800 rounded-xl p-5">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-sm font-semibold text-gray-300">Recent Workflows</h2>
          <button
            onClick={onTrigger}
            className="px-3 py-1.5 bg-green-700 hover:bg-green-600 text-white text-xs font-semibold rounded-lg"
          >
            ⚡ Trigger Workflow
          </button>
        </div>
        <div className="space-y-2">
          {workflows.slice(0, 8).map(w => (
            <div key={w.run_id} className="flex items-center justify-between py-2 border-b border-gray-800 last:border-0">
              <div className="flex items-center gap-3">
                <Badge status={w.status} />
                <span className="text-sm text-white font-mono">{w.workflow_name}</span>
                <span className="text-xs text-gray-500">{w.tenant_id?.slice(0, 8)}</span>
              </div>
              <div className="flex items-center gap-4 text-xs text-gray-500">
                <span>{formatCost(w.total_cost_usd)}</span>
                <span>{timeAgo(w.started_at)}</span>
              </div>
            </div>
          ))}
          {!workflows.length && (
            <p className="text-gray-500 text-sm text-center py-4">No workflows yet. Click "Trigger Workflow" to start.</p>
          )}
        </div>
      </div>

      {health && (
        <div className="bg-gray-900 border border-gray-800 rounded-xl p-4">
          <h3 className="text-xs font-semibold text-gray-400 mb-3">System Status</h3>
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            {Object.entries(health.llm_providers || {}).map(([name, status]) => (
              <div key={name} className="flex items-center gap-2">
                <span className={`w-1.5 h-1.5 rounded-full ${status === "configured" ? "bg-green-400" : "bg-gray-600"}`} />
                <span className="text-xs text-gray-400 capitalize">{name}</span>
                <span className={`text-xs ${status === "configured" ? "text-green-400" : "text-gray-600"}`}>{status}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

const WorkflowsPage = ({ workflows, onStop, onPause, onResume }) => (
  <div className="space-y-4">
    <h2 className="text-lg font-bold text-white">Workflow Feed</h2>
    {workflows.map(w => (
      <div key={w.run_id} className="bg-gray-900 border border-gray-800 rounded-xl p-4">
        <div className="flex items-start justify-between">
          <div>
            <div className="flex items-center gap-3 mb-1">
              <Badge status={w.status} />
              <span className="text-white font-semibold">{w.workflow_name}</span>
            </div>
            <div className="text-xs text-gray-500 space-x-4">
              <span>Run: <span className="font-mono text-gray-400">{w.run_id?.slice(0, 12)}</span></span>
              <span>Node: <span className="text-gray-400">{w.current_node || "—"}</span></span>
              <span>Started: {timeAgo(w.started_at)}</span>
            </div>
          </div>
          <div className="text-right">
            <div className="text-yellow-400 font-mono text-sm">{formatCost(w.total_cost_usd)}</div>
            <div className="text-gray-500 text-xs mt-1">
              ↑{formatNum(w.total_tokens_in)} ↓{formatNum(w.total_tokens_out)}
            </div>
          </div>
        </div>
        {w.status === "running" && (
          <div className="flex gap-2 mt-3">
            <button onClick={() => onPause(w.run_id)} className="px-2 py-1 bg-yellow-900/40 border border-yellow-700/40 text-yellow-300 text-xs rounded hover:bg-yellow-900/60">⏸ Pause</button>
            <button onClick={() => onStop(w.run_id)} className="px-2 py-1 bg-red-900/40 border border-red-700/40 text-red-300 text-xs rounded hover:bg-red-900/60">⏹ Stop</button>
          </div>
        )}
        {w.status === "paused" && (
          <button onClick={() => onResume(w.run_id)} className="mt-3 px-2 py-1 bg-green-900/40 border border-green-700/40 text-green-300 text-xs rounded hover:bg-green-900/60">▶ Resume</button>
        )}
      </div>
    ))}
    {!workflows.length && <p className="text-gray-500 text-center py-8">No workflow runs yet.</p>}
  </div>
);

const EscalationsPage = ({ escalations, onDecide }) => {
  const [deciding, setDeciding] = useState(null);
  const [decision, setDecision] = useState("");
  const [action, setAction] = useState("");
  const [by, setBy] = useState("admin");

  const handleDecide = async (id) => {
    if (!action) return alert("Select an action");
    await onDecide(id, { notes: decision }, action, by);
    setDeciding(null);
    setDecision("");
    setAction("");
  };

  return (
    <div className="space-y-4">
      <h2 className="text-lg font-bold text-white">Escalation Queue</h2>
      <p className="text-sm text-gray-400">Items requiring human decision before workflow resumes.</p>
      {escalations.filter(e => e.status === "pending").map(e => (
        <div key={e.id} className="bg-gray-900 border border-yellow-700/30 rounded-xl p-5">
          <div className="flex items-center gap-3 mb-2">
            <span className="text-yellow-400">🔔</span>
            <span className="text-white font-semibold">Escalation — {e.node_id || "unknown node"}</span>
            <Badge status="escalated" />
          </div>
          <p className="text-sm text-gray-300 mb-3">{e.reason}</p>
          {e.context_brief && (
            <div className="bg-gray-800 rounded p-3 text-xs text-gray-400 font-mono mb-3 whitespace-pre-wrap">
              {e.context_brief}
            </div>
          )}
          {e.recommended_action && (
            <p className="text-xs text-green-400 mb-3">
              🤖 Agent recommends: <strong>{e.recommended_action}</strong>
            </p>
          )}
          {deciding === e.id ? (
            <div className="space-y-2">
              <input
                placeholder="Action to take (e.g. send_csm_outreach_email)"
                value={action}
                onChange={ev => setAction(ev.target.value)}
                className="w-full bg-gray-800 border border-gray-700 rounded px-3 py-2 text-white text-sm"
              />
              <textarea
                placeholder="Decision notes..."
                value={decision}
                onChange={ev => setDecision(ev.target.value)}
                rows={2}
                className="w-full bg-gray-800 border border-gray-700 rounded px-3 py-2 text-white text-sm"
              />
              <input
                placeholder="Decided by (your name)"
                value={by}
                onChange={ev => setBy(ev.target.value)}
                className="w-full bg-gray-800 border border-gray-700 rounded px-3 py-2 text-white text-sm"
              />
              <div className="flex gap-2">
                <button onClick={() => handleDecide(e.id)} className="px-4 py-1.5 bg-green-700 hover:bg-green-600 text-white text-xs rounded font-semibold">✓ Submit Decision</button>
                <button onClick={() => setDeciding(null)} className="px-3 py-1.5 bg-gray-700 text-white text-xs rounded">Cancel</button>
              </div>
            </div>
          ) : (
            <button onClick={() => setDeciding(e.id)} className="px-3 py-1.5 bg-yellow-800/60 border border-yellow-600/40 text-yellow-200 text-xs rounded hover:bg-yellow-700/60">
              📋 Make Decision
            </button>
          )}
        </div>
      ))}
      {!escalations.filter(e => e.status === "pending").length && (
        <div className="text-center py-12 text-gray-500">
          <div className="text-4xl mb-2">✓</div>
          <p>No pending escalations</p>
        </div>
      )}
    </div>
  );
};

const TokenMonitorPage = ({ workflows }) => {
  const agentTotals = {};
  workflows.forEach(w => {
    const key = w.workflow_name;
    if (!agentTotals[key]) agentTotals[key] = { in: 0, out: 0, cost: 0, runs: 0 };
    agentTotals[key].in += w.total_tokens_in || 0;
    agentTotals[key].out += w.total_tokens_out || 0;
    agentTotals[key].cost += w.total_cost_usd || 0;
    agentTotals[key].runs += 1;
  });

  const totalIn = workflows.reduce((s, w) => s + (w.total_tokens_in || 0), 0);
  const totalOut = workflows.reduce((s, w) => s + (w.total_tokens_out || 0), 0);
  const totalCost = workflows.reduce((s, w) => s + (w.total_cost_usd || 0), 0);

  return (
    <div className="space-y-6">
      <h2 className="text-lg font-bold text-white">Token Usage & Cost Monitor</h2>

      <div className="grid grid-cols-3 gap-4">
        <div className="bg-gray-900 border border-gray-800 rounded-xl p-4">
          <div className="text-xs text-gray-500 mb-1">Total Tokens In</div>
          <div className="text-2xl font-bold text-green-400">{formatNum(totalIn)}</div>
        </div>
        <div className="bg-gray-900 border border-gray-800 rounded-xl p-4">
          <div className="text-xs text-gray-500 mb-1">Total Tokens Out</div>
          <div className="text-2xl font-bold text-blue-400">{formatNum(totalOut)}</div>
        </div>
        <div className="bg-gray-900 border border-gray-800 rounded-xl p-4">
          <div className="text-xs text-gray-500 mb-1">Total Cost (USD)</div>
          <div className="text-2xl font-bold text-yellow-400">{formatCost(totalCost)}</div>
        </div>
      </div>

      <div className="bg-gray-900 border border-gray-800 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-gray-800">
          <h3 className="text-sm font-semibold text-gray-300">Breakdown by Workflow</h3>
        </div>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-800 text-xs text-gray-500">
              <th className="text-left px-4 py-2">Workflow</th>
              <th className="text-right px-4 py-2">Runs</th>
              <th className="text-right px-4 py-2">Tokens In</th>
              <th className="text-right px-4 py-2">Tokens Out</th>
              <th className="text-right px-4 py-2">Cost (USD)</th>
              <th className="text-right px-4 py-2">Cost/Run</th>
            </tr>
          </thead>
          <tbody>
            {Object.entries(agentTotals).map(([wf, t]) => (
              <tr key={wf} className="border-b border-gray-800/50 hover:bg-gray-800/30">
                <td className="px-4 py-2 text-white font-mono text-xs">{wf}</td>
                <td className="px-4 py-2 text-right text-gray-400">{t.runs}</td>
                <td className="px-4 py-2 text-right text-green-400 font-mono">{formatNum(t.in)}</td>
                <td className="px-4 py-2 text-right text-blue-400 font-mono">{formatNum(t.out)}</td>
                <td className="px-4 py-2 text-right text-yellow-400 font-mono">{formatCost(t.cost)}</td>
                <td className="px-4 py-2 text-right text-gray-400 font-mono">{formatCost(t.cost / t.runs)}</td>
              </tr>
            ))}
            {!Object.keys(agentTotals).length && (
              <tr><td colSpan={6} className="px-4 py-6 text-center text-gray-500">No workflow data yet</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="bg-gray-900 border border-gray-800 rounded-xl p-4">
        <h3 className="text-xs font-semibold text-gray-400 mb-3">Cost Reference (per 1M tokens)</h3>
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-3 text-xs">
          {[
            { model: "claude-sonnet-4", in: "$3.00", out: "$15.00", tier: "heavy" },
            { model: "claude-haiku-4-5", in: "$0.80", out: "$4.00", tier: "mini" },
            { model: "gemini-2.0-flash", in: "$0.075", out: "$0.30", tier: "balanced" },
            { model: "groq llama-3.1-70b", in: "$0.59", out: "$0.79", tier: "fast" },
            { model: "gpt-4o", in: "$5.00", out: "$15.00", tier: "heavy-alt" },
            { model: "gpt-4o-mini", in: "$0.15", out: "$0.60", tier: "mini-alt" },
          ].map(m => (
            <div key={m.model} className="bg-gray-800 rounded p-2">
              <div className="text-white font-mono">{m.model}</div>
              <div className="text-gray-400">In: {m.in} / Out: {m.out}</div>
              <div className="text-gray-600">tier: {m.tier}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

const EvidencePage = ({ evidence }) => (
  <div className="space-y-4">
    <div className="flex items-center justify-between">
      <h2 className="text-lg font-bold text-white">Evidence Artifacts</h2>
      <span className="text-xs text-gray-400">Tamper-evident .epi files via EPI Recorder</span>
    </div>
    <div className="space-y-2">
      {evidence.map((a, i) => (
        <div key={i} className="bg-gray-900 border border-gray-800 rounded-xl p-4 flex items-center justify-between">
          <div>
            <div className="text-sm font-mono text-green-400">🔒 {a.filename}</div>
            <div className="text-xs text-gray-500 mt-1">{a.created?.slice(0, 16)} · {a.size_kb} KB</div>
          </div>
          <div className="flex gap-2">
            <span className="text-xs text-green-400 border border-green-800 rounded px-2 py-0.5">SIGNED</span>
          </div>
        </div>
      ))}
      {!evidence.length && (
        <div className="text-center py-12 text-gray-500">
          <div className="text-3xl mb-2">📋</div>
          <p>No evidence artifacts yet. Run a workflow to create one.</p>
          <p className="text-xs mt-1">Install epi-recorder: <code className="bg-gray-800 px-1 rounded">pip install epi-recorder</code></p>
        </div>
      )}
    </div>
  </div>
);

// ── Main App ──────────────────────────────────────────────────────────────────

export default function App() {
  const [page, setPage] = useState("home");
  const [workflows, setWorkflows] = useState([]);
  const [escalations, setEscalations] = useState([]);
  const [health, setHealth] = useState(null);
  const [tenants, setTenants] = useState([]);
  const [evidence, setEvidence] = useState([]);
  const [showTrigger, setShowTrigger] = useState(false);
  const [lastRefresh, setLastRefresh] = useState(null);

  const loadData = useCallback(async () => {
    const [h, e, ev, t] = await Promise.all([
      api("/health"),
      api("/escalations"),
      api("/evidence"),
      api("/tenants"),
    ]);
    if (h) setHealth(h);
    if (e) setEscalations(e);
    if (ev) setEvidence(ev);
    if (t) setTenants(t);
    setLastRefresh(new Date().toLocaleTimeString());
  }, []);

  useEffect(() => {
    loadData();
    const timer = setInterval(loadData, POLL_MS);
    return () => clearInterval(timer);
  }, [loadData]);

  const handleTrigger = async (tenantId, workflowName, signalData) => {
    const result = await api("/workflows/trigger", {
      method: "POST",
      body: JSON.stringify({ tenant_id: tenantId, workflow_name: workflowName, signal_data: signalData }),
    });
    if (result) {
      setWorkflows(prev => [{ ...result, started_at: new Date().toISOString(), status: "pending", total_cost_usd: 0, total_tokens_in: 0, total_tokens_out: 0 }, ...prev]);
    }
  };

  const handleStop = async (runId) => {
    await api(`/workflows/${runId}/stop`, { method: "POST" });
    setWorkflows(prev => prev.map(w => w.run_id === runId ? { ...w, status: "stopped" } : w));
  };

  const handlePause = async (runId) => {
    await api(`/workflows/${runId}/pause`, { method: "POST" });
    setWorkflows(prev => prev.map(w => w.run_id === runId ? { ...w, status: "paused" } : w));
  };

  const handleResume = async (runId) => {
    await api(`/workflows/${runId}/resume`, { method: "POST" });
    setWorkflows(prev => prev.map(w => w.run_id === runId ? { ...w, status: "running" } : w));
  };

  const handleDecide = async (id, decision, action, by) => {
    await api(`/escalations/${id}/decide`, {
      method: "POST",
      body: JSON.stringify({ decision, action_chosen: action, decided_by: by }),
    });
    setEscalations(prev => prev.map(e => e.id === id ? { ...e, status: "resolved" } : e));
  };

  const pendingEsc = escalations.filter(e => e.status === "pending").length;

  const NAV = [
    { id: "home", label: "Dashboard", icon: "⚡" },
    { id: "workflows", label: "Workflows", icon: "⟳" },
    { id: "escalations", label: `Escalations${pendingEsc > 0 ? ` (${pendingEsc})` : ""}`, icon: "🔔" },
    { id: "tokens", label: "Tokens & Cost", icon: "💰" },
    { id: "evidence", label: "Evidence", icon: "🔒" },
  ];

  return (
    <div className="min-h-screen bg-gray-950 text-white flex">
      {/* Sidebar */}
      <nav className="w-56 bg-gray-900 border-r border-gray-800 flex flex-col p-4 flex-shrink-0">
        <div className="mb-6">
          <div className="text-lg font-bold text-white">⚡ OpsGrid</div>
          <div className="text-xs text-gray-500">Multi-Agent Engine</div>
        </div>
        <div className="space-y-1 flex-1">
          {NAV.map(n => (
            <button
              key={n.id}
              onClick={() => setPage(n.id)}
              className={`w-full text-left px-3 py-2 rounded-lg text-sm transition-colors flex items-center gap-2
                ${page === n.id ? "bg-gray-800 text-white" : "text-gray-400 hover:text-white hover:bg-gray-800/50"}`}
            >
              <span>{n.icon}</span>
              <span>{n.label}</span>
            </button>
          ))}
        </div>
        <div className="text-xs text-gray-600 mt-4">
          <div>Last sync: {lastRefresh || "—"}</div>
          <div className="mt-1">
            {health?.status === "ok" ? (
              <span className="text-green-500">● API connected</span>
            ) : (
              <span className="text-red-500">● API unreachable</span>
            )}
          </div>
        </div>
      </nav>

      {/* Main content */}
      <main className="flex-1 overflow-auto p-6">
        {page === "home" && (
          <DashboardHome
            workflows={workflows}
            escalations={escalations}
            health={health}
            tenants={tenants}
            onTrigger={() => setShowTrigger(true)}
          />
        )}
        {page === "workflows" && (
          <WorkflowsPage
            workflows={workflows}
            onStop={handleStop}
            onPause={handlePause}
            onResume={handleResume}
          />
        )}
        {page === "escalations" && (
          <EscalationsPage escalations={escalations} onDecide={handleDecide} />
        )}
        {page === "tokens" && <TokenMonitorPage workflows={workflows} />}
        {page === "evidence" && <EvidencePage evidence={evidence} />}
      </main>

      {showTrigger && (
        <TriggerModal
          onClose={() => setShowTrigger(false)}
          onTrigger={handleTrigger}
          tenants={tenants}
        />
      )}
    </div>
  );
}
