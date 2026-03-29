// frontend/src/pages/client/Dashboard.jsx
import { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth }      from '../../contexts/AuthContext'
import { useWebSocket } from '../../contexts/WSContext'
import { Card, StatCard, Badge, Button, Spinner, Alert, EmptyState, Modal, Select, Textarea } from '../../components/ui'
import { fmtCost, timeAgo, truncate, AGENT_ICONS, AGENT_LABELS } from '../../utils/helpers'

const POLL_MS = 5000

// ── Trigger Workflow Modal ────────────────────────────────────────────────────
function TriggerModal({ open, onClose, tenantId, api, onDone }) {
  const [workflow,  setWorkflow]  = useState('')
  const [workflows, setWorkflows] = useState([])
  const [signal,    setSignal]    = useState('{"type":"manual","source":"dashboard"}')
  const [loading,   setLoading]   = useState(false)
  const [error,     setError]     = useState('')
  const [costEstimate, setCostEstimate] = useState(null)
  const [loadingEstimate, setLoadingEstimate] = useState(false)

  useEffect(() => {
    if (!open) return
    api.get('/config/workflows').then(setWorkflows).catch(() => {})
  }, [open, api])

  const submit = async () => {
    if (!workflow) { setError('Select a workflow'); return }
    let signalData
    try { signalData = JSON.parse(signal) } catch { setError('Invalid JSON in signal'); return }
    setLoading(true); setError('')
    try {
      const res = await api.post('/workflows/trigger', { tenant_id: tenantId, workflow_name: workflow, signal_data: signalData })
      onDone(res)
      onClose()
    } catch (err) {
      setError(err.message)
    } finally { setLoading(false) }
  }

  return (
    <Modal open={open} onClose={onClose} title="⚡ Trigger Workflow">
      <div className="space-y-4">
        <Select
          label="Workflow"
          value={workflow}
          onChange={async e => {
            setWorkflow(e.target.value)
            if (!e.target.value || !tenantId) return
            setLoadingEstimate(true)
            try {
              const est = await api.get(
                `/workflows/estimate-cost?tenant_id=${tenantId}&workflow_name=${e.target.value}`
              )
              setCostEstimate(est)
            } catch (_) { setCostEstimate(null) }
            finally { setLoadingEstimate(false) }
          }}
          options={[
            { value: '', label: '— select workflow —' },
            ...workflows.map(w => ({ value: w.name, label: w.display_name || w.name })),
          ]}
        />
        <div>
          <label className="block text-xs text-gray-400 mb-1">Signal JSON</label>
          <Textarea value={signal} onChange={e => setSignal(e.target.value)} rows={3}
            hint="Context data passed to all agents" />
        </div>
        {loadingEstimate && (
          <div className="text-xs text-gray-500 animate-pulse">Calculating cost estimate…</div>
        )}
        {costEstimate && !loadingEstimate && (
          <div className="bg-gray-800/50 border border-gray-700/50 rounded-lg px-3 py-2 text-xs space-y-0.5">
            <div className="text-gray-400 font-semibold mb-1">Cost Estimate (based on last run)</div>
            <div className="flex justify-between">
              <span className="text-gray-500">Estimated cost</span>
              <span className="text-yellow-400 font-mono">
                {costEstimate.estimated_cost_usd != null
                  ? `$${costEstimate.estimated_cost_usd.toFixed(5)}`
                  : '—'}
              </span>
            </div>
            {costEstimate.estimated_savings_pct > 0 && (
              <div className="flex justify-between">
                <span className="text-gray-500">Savings at current level</span>
                <span className="text-green-400">{costEstimate.estimated_savings_pct.toFixed(0)}%</span>
              </div>
            )}
            {costEstimate.confidence === 'low' && (
              <div className="text-gray-600 italic mt-1">{costEstimate.message || 'Low confidence — trigger once to calibrate.'}</div>
            )}
          </div>
        )}
        {error && <div className="text-xs text-red-400">{error}</div>}
        <div className="flex gap-2">
          <Button variant="success" className="flex-1" loading={loading} onClick={submit}>🚀 Start Workflow</Button>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
        </div>
      </div>
    </Modal>
  )
}

// ── A2A Alert Banner ──────────────────────────────────────────────────────────
function A2ABanner({ req, api, onDone }) {
  const navigate = useNavigate()
  const [loading, setLoading] = useState(false)
  const decide = async (approved) => {
    setLoading(true)
    try { await api.post(`/a2a/${req.a2a_id}/decide`, { approved }); onDone() }
    finally { setLoading(false) }
  }
  return (
    <div className="bg-blue-900/20 border border-blue-700/40 rounded-xl p-4">
      <div className="flex items-center gap-2 mb-2">
        <span className="text-xl">🤖</span>
        <span className="text-white font-semibold text-sm">Agent-to-Agent Request</span>
        <span className="px-2 py-0.5 bg-blue-900/40 border border-blue-600/40 text-blue-300 text-xs rounded-full animate-pulse">Action Needed</span>
      </div>

      {/* Feature 1: show extra tools the agent is requesting */}
        {req.new_tools && req.new_tools.length > 0 && (
          <div>
            <p className="text-xs text-gray-500 mb-1 uppercase tracking-wide">
              Extra Tools Requested
            </p>
            <div className="flex flex-wrap gap-1 mb-1">
              {req.new_tools.map(t => (
                <code
                  key={t}
                  className="text-[10px] text-green-300 bg-green-900/20 border border-green-800/40 rounded px-1.5 py-0.5"
                >
                  {t}
                </code>
              ))}
            </div>
            <p className="text-[10px] text-gray-600">
              These tools will be added to the agent's toolset for this re-run only.
              They were NOT in the original workflow definition.
            </p>
          </div>
        )}
      <p className="text-sm text-gray-300 mb-1">
        <span className="text-blue-300 font-medium">{AGENT_LABELS[req.requesting_agent] || req.requesting_agent}</span>
        {' wants to re-run '}
        <span className="text-blue-300 font-medium">{AGENT_LABELS[req.target_agent] || req.target_agent}</span>
      </p>
      <p className="text-sm text-gray-400 mb-2">{truncate(req.reason, 100)}</p>
      <p className="text-xs text-yellow-400 mb-3">Est. cost: {fmtCost(req.estimated_cost_usd || 0.001)}</p>
      <div className="flex gap-2">
        <Button size="sm" variant="success" loading={loading} onClick={() => decide(true)}>✓ Allow</Button>
        <Button size="sm" variant="danger"  loading={loading} onClick={() => decide(false)}>✗ Reject</Button>
        <Button size="sm" variant="ghost" onClick={() => navigate(`/workflows/${req.run_id}`)}>View Run →</Button>
      </div>
    </div>
  )
}

// ── Main Dashboard ────────────────────────────────────────────────────────────
export default function Dashboard() {
  const navigate           = useNavigate()
  const { user, api }      = useAuth()
  const { subscribe }      = useWebSocket()
  const [workflows, setWorkflows] = useState([])
  const [escalations, setEscalations] = useState([])
  const [a2aRequests, setA2aRequests] = useState([])
  const [loading,  setLoading]  = useState(true)
  const [error,    setError]    = useState('')
  const [trigger,  setTrigger]  = useState(false)

  const load = useCallback(async () => {
    try {
      const [wfs, escs, a2as] = await Promise.all([
        api.get('/workflows'),
        api.get('/escalations?status=pending').catch(() => []),
        api.get('/a2a/requests').catch(() => []),
      ])
      setWorkflows(Array.isArray(wfs)  ? wfs  : [])
      setEscalations(Array.isArray(escs) ? escs : [])
      setA2aRequests(Array.isArray(a2as) ? a2as : [])
      setError('')
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [api])

  useEffect(() => {
    load()
    const t = setInterval(load, POLL_MS)
    return () => clearInterval(t)
  }, [load])

  // Live updates from WebSocket
  useEffect(() => {
    const unsubs = [
      subscribe('escalation_created', load),
      subscribe('a2a_permission_requested', load),
      subscribe('a2a_decided', load),
      // Optimistic update + re-fetch to get authoritative DB state
      subscribe('workflow_completed', (ev) => {
        setWorkflows(p => p.map(w =>
          w.run_id === ev.data?.run_id ? { ...w, status: 'completed' } : w
        ))
        // Re-fetch from DB after a short delay to get correct status
        setTimeout(load, 500)
      }),
      subscribe('workflow_failed', (ev) => {
        setWorkflows(p => p.map(w =>
          w.run_id === ev.data?.run_id ? { ...w, status: 'failed' } : w
        ))
        setTimeout(load, 500)
      }),
      subscribe('workflow_escalated', (ev) => {
        setWorkflows(p => p.map(w =>
          w.run_id === ev.data?.run_id ? { ...w, status: 'escalated' } : w
        ))
      }),
      subscribe('workflow_stopped', (ev) => {
        setWorkflows(p => p.map(w =>
          w.run_id === ev.data?.run_id ? { ...w, status: 'stopped' } : w
        ))
        setTimeout(load, 500)
      }),
    ]
    return () => unsubs.forEach(fn => fn())
  }, [subscribe, load])

  const myRuns = workflows.filter(w => !user?.tenant_id || w.tenant_id === user.tenant_id)
  const totalCost = myRuns.reduce((s, w) => s + (w.total_cost_usd || 0), 0)
  const pendingActions = escalations.length + a2aRequests.length

  if (loading) return <div className="flex items-center justify-center h-64"><Spinner size="lg" /></div>

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-white">My Workflows</h1>
          <p className="text-gray-400 text-xs mt-0.5">Monitor and manage your autonomous workflows</p>
        </div>
        <Button variant="success" onClick={() => setTrigger(true)}>⚡ Trigger Workflow</Button>
      </div>

      {error && <Alert type="error" onClose={() => setError('')}>{error}</Alert>}

      {/* Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard icon="⚡" label="Active"   value={myRuns.filter(w => w.status === 'running').length} color="text-green-400" />
        <StatCard icon="✓"  label="Completed"
    value={myRuns.filter(w => w.status === 'completed' || w.status === 'WorkflowStatus.COMPLETED').length}
    color="text-emerald-400" />
        <StatCard icon="🔔" label="Need Action" value={pendingActions} color={pendingActions > 0 ? 'text-red-400' : 'text-gray-400'} />
        <StatCard icon="💰" label="Total Cost" value={fmtCost(totalCost)} color="text-yellow-400" />
      </div>

      {/* A2A Alerts */}
      {a2aRequests.map(req => (
        <A2ABanner key={req.a2a_id} req={req} api={api} onDone={load} />
      ))}

      {/* Escalation Alerts */}
      {escalations.slice(0, 2).map(esc => (
        <div key={esc.id} className="bg-yellow-900/20 border border-yellow-700/40 rounded-xl p-4 flex items-center justify-between">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="text-yellow-300">⚠️</span>
              <span className="text-white font-semibold text-sm">Escalation at: {esc.node_id}</span>
              <span className="px-2 py-0.5 bg-yellow-900/40 border border-yellow-600/40 text-yellow-300 text-xs rounded-full animate-pulse">Decision needed</span>
            </div>
            <p className="text-sm text-gray-400">{truncate(esc.reason, 100)}</p>
          </div>
          <Button size="sm" variant="warning" onClick={() => navigate(`/escalations`)}>Decide</Button>
        </div>
      ))}

      {/* Workflow Runs */}
      <Card
        title="Workflow Runs"
        action={<span className="text-xs text-gray-500">{myRuns.length} total</span>}
      >
        {myRuns.length === 0 ? (
          <EmptyState
            icon="⚡"
            title="No workflows yet"
            description="Trigger your first workflow to get started"
            action={<Button variant="success" onClick={() => setTrigger(true)}>⚡ Trigger Workflow</Button>}
          />
        ) : (
          <div className="space-y-2">
            {myRuns.slice(0, 20).map(w => (
              <div
                key={w.run_id}
                className="flex items-center justify-between py-2.5 px-3 border border-gray-800 rounded-lg hover:bg-gray-800/30 cursor-pointer transition-colors"
                onClick={() => navigate(`/workflows/${w.run_id}`)}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Badge status={w.status} />
                  <div className="min-w-0">
                    <div className="text-sm text-white truncate">{w.workflow_name}</div>
                    <div className="text-xs text-gray-500">{timeAgo(w.started_at)}</div>
                  </div>
                </div>
                <div className="flex items-center gap-3 flex-shrink-0 ml-3">
                  <span className="text-yellow-400 font-mono text-xs">{fmtCost(w.total_cost_usd)}</span>
                  {w.status === 'running' && (
                    <div className="flex gap-1" onClick={e => e.stopPropagation()}>
                      <Button size="xs" variant="warning" onClick={async () => { await api.post(`/workflows/${w.run_id}/pause`, {}); load() }}>⏸</Button>
                      <Button size="xs" variant="danger"  onClick={async () => { await api.post(`/workflows/${w.run_id}/stop`,  {}); load() }}>⏹</Button>
                    </div>
                  )}
                  {w.status === 'paused' && (
                    <Button size="xs" variant="success" onClick={async (e) => { e.stopPropagation(); await api.post(`/workflows/${w.run_id}/resume`, {}); load() }}>▶</Button>
                  )}
                  <span className="text-gray-600 text-xs">→</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <TriggerModal
        open={trigger}
        onClose={() => setTrigger(false)}
        tenantId={user?.tenant_id}
        api={api}
        onDone={(res) => {
          if (res?.run_id) {
            navigate(`/workflows/${res.run_id}`)
          } else {
            load()
          }
        }}
      />
    </div>
  )
}