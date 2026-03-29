// frontend/src/pages/admin/GodView.jsx
import { useState, useEffect, useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth }      from '../../contexts/AuthContext'
import { useWebSocket } from '../../contexts/WSContext'
import { Card, StatCard, Badge, Button, Spinner, Alert, EmptyState, LiveDot, Modal, Input, Textarea, Select } from '../../components/ui'
import { fmtCost, fmtTokens, timeAgo, truncate, AGENT_ICONS, AGENT_LABELS } from '../../utils/helpers'

const POLL_MS = 6000

// ── Trigger Workflow Modal ────────────────────────────────────────────────────
function TriggerModal({ open, onClose, tenants, onDone, api }) {
  const [tenantId, setTenantId] = useState('')
  const [workflow, setWorkflow] = useState('')
  const [workflows, setWorkflows] = useState([])
  const [signal, setSignal] = useState('{"type":"manual","source":"admin"}')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    api.get('/config/workflows').then(setWorkflows).catch(() => {})
    if (tenants.length > 0 && !tenantId) setTenantId(tenants[0].id)
  }, [open, tenants, api, tenantId])

  const submit = async () => {
    if (!tenantId || !workflow) { setError('Select a tenant and workflow'); return }
    let signalData
    try { signalData = JSON.parse(signal) } catch { setError('Invalid signal JSON'); return }
    setLoading(true); setError('')
    try {
      await api.post('/workflows/trigger', { tenant_id: tenantId, workflow_name: workflow, signal_data: signalData })
      onDone(); onClose()
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="⚡ Trigger Workflow">
      <div className="space-y-4">
        <Select
          label="Tenant"
          value={tenantId}
          onChange={e => setTenantId(e.target.value)}
          options={tenants.map(t => ({ value: t.id, label: t.name }))}
        />
        <Select
          label="Workflow"
          value={workflow}
          onChange={e => setWorkflow(e.target.value)}
          options={[{ value: '', label: '— select —' }, ...workflows.map(w => ({ value: w.name, label: w.display_name || w.name }))]}
        />
        <Textarea label="Trigger Signal (JSON)" value={signal} onChange={e => setSignal(e.target.value)} rows={3}
          hint="JSON object passed to all agents as context" />
        {error && <Alert type="error">{error}</Alert>}
        <div className="flex gap-2">
          <Button variant="success" className="flex-1" loading={loading} onClick={submit}>🚀 Start Workflow</Button>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
        </div>
      </div>
    </Modal>
  )
}

// ── Decide Escalation Modal ────────────────────────────────────────────────────
function EscDecideModal({ esc, onClose, api, onDone }) {
  const [action, setAction]     = useState(esc?.recommended_action || '')
  const [by, setBy]             = useState('Admin')
  const [loading, setLoading]   = useState(false)
  const [error, setError]       = useState('')

  if (!esc) return null

  const submit = async () => {
    if (!action) { setError('Action is required'); return }
    setLoading(true); setError('')
    try {
      const escId = esc?.id || esc?.escalation_id
      if (!escId) { setError('Escalation ID not found — try refreshing the page'); return }
      await api.post(`/escalations/${escId}/decide`, { decision: { by }, action_chosen: action, decided_by: by })
      onDone(); onClose()
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <Modal open onClose={onClose} title="⚠️ Decide Escalation">
      <div className="space-y-3">
        <div className="bg-yellow-900/20 border border-yellow-700/40 rounded-lg p-3 text-sm text-gray-300">
          {esc.reason}
        </div>
        {esc.context_brief && (
          <pre className="text-xs text-gray-400 bg-gray-800 rounded p-2 overflow-auto max-h-24 whitespace-pre-wrap">{esc.context_brief}</pre>
        )}
        {esc.recommended_action && (
          <p className="text-xs text-green-400">🤖 Agent recommends: <strong>{esc.recommended_action}</strong></p>
        )}
        <Input label="Action *" value={action} onChange={e => setAction(e.target.value)} placeholder="action_id" />
        <Input label="Decided By" value={by} onChange={e => setBy(e.target.value)} />
        {error && <Alert type="error">{error}</Alert>}
        <Button variant="success" loading={loading} onClick={submit} className="w-full">Submit & Resume Workflow</Button>
      </div>
    </Modal>
  )
}

// ── A2A Decide Modal ──────────────────────────────────────────────────────────
function A2ADecideModal({ req, onClose, api, onDone }) {
  const [loading, setLoading] = useState(false)
  if (!req) return null
  const decide = async (approved) => {
    setLoading(true)
    try {
      await api.post(`/a2a/${req.a2a_id}/decide`, { approved })
      onDone(); onClose()
    } finally { setLoading(false) }
  }
  return (
    <Modal open onClose={onClose} title="🤖 A2A Permission Request">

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
      <div className="space-y-4">
        <div className="bg-blue-900/20 border border-blue-800/40 rounded-xl p-4 flex items-center gap-4">
          <div className="text-center"><div className="text-2xl">{AGENT_ICONS[req.requesting_agent] || '🤖'}</div><div className="text-xs text-gray-400">{AGENT_LABELS[req.requesting_agent] || req.requesting_agent}</div></div>
          <div className="flex-1 text-center text-blue-400 text-xs">↩ re-run</div>
          <div className="text-center"><div className="text-2xl">{AGENT_ICONS[req.target_agent] || '🤖'}</div><div className="text-xs text-gray-400">{AGENT_LABELS[req.target_agent] || req.target_agent}</div></div>
        </div>
        <div className="text-sm text-gray-300 bg-gray-800/50 rounded-lg p-3">{req.reason}</div>
        {req.refinement_note && <div className="text-xs text-blue-300 bg-blue-900/20 border border-blue-800/40 rounded-lg p-3 font-mono">{req.refinement_note}</div>}
        <p className="text-xs text-yellow-400">Est. cost: {fmtCost(req.estimated_cost_usd || 0.001)}</p>
        <div className="flex gap-2">
          <Button variant="success" loading={loading} onClick={() => decide(true)} className="flex-1">✓ Allow</Button>
          <Button variant="danger"  loading={loading} onClick={() => decide(false)} className="flex-1">✗ Reject</Button>
        </div>
      </div>
    </Modal>
  )
}

// ── Main GodView ──────────────────────────────────────────────────────────────
export default function GodView() {
  const { api }              = useAuth()
  const { events, status, subscribe } = useWebSocket()
  const navigate             = useNavigate()

  const [data, setData]       = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError]     = useState('')
  const [controlling, setControlling] = useState({})
  const [showTrigger, setShowTrigger] = useState(false)
  const [escDecide, setEscDecide]     = useState(null)
  const [a2aDecide, setA2ADecide]     = useState(null)
  const eventRef = useRef(null)

  const load = useCallback(async () => {
    try {
      const d = await api.get('/admin/god-view')
      setData(d)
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

  // Auto-scroll event log
  useEffect(() => {
    if (eventRef.current) eventRef.current.scrollTop = eventRef.current.scrollHeight
  }, [events])

  const control = async (runId, action) => {
    setControlling(p => ({ ...p, [runId]: action }))
    try {
      await api.post(`/workflows/${runId}/${action}`, {})
      await load()
    } catch (err) {
      setError(err.message)
    } finally {
      setControlling(p => { const n = { ...p }; delete n[runId]; return n })
    }
  }

  if (loading) return <div className="flex items-center justify-center h-64"><Spinner size="lg" /></div>

  const { fleet_stats = {}, active_workflows = [], all_workflows = [], tenants = [], pending_escalations = [], pending_a2a = [] } = data || {}
  const liveEvents = [...events].reverse().slice(0, 80)

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-xl font-bold text-white">🌐 Admin God View</h1>
          <p className="text-gray-400 text-xs mt-0.5">Full system visibility — all tenants, all workflows</p>
        </div>
        <div className="flex items-center gap-3">
          <span className="px-2 py-1 bg-purple-900/40 border border-purple-700/40 text-purple-300 text-xs rounded">SUPER ADMIN</span>
          <div className={`flex items-center gap-1.5 text-xs ${status === 'connected' ? 'text-green-400' : 'text-gray-500'}`}>
            <LiveDot color={status === 'connected' ? 'green' : 'gray'} pulse={status === 'connected'} />
            {status}
          </div>
          <Button size="sm" variant="success" onClick={() => setShowTrigger(true)}>⚡ Trigger</Button>
        </div>
      </div>

      {error && <Alert type="error" onClose={() => setError('')}>{error}</Alert>}

      {/* Fleet Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard icon="⚡" label="Active Workflows"     value={active_workflows.length}           color="text-green-400" />
        <StatCard icon="💰" label="Fleet Cost (Total)"   value={fmtCost(fleet_stats.total_cost_usd)} color="text-yellow-400" />
        <StatCard icon="🔔" label="Pending Escalations"  value={pending_escalations.length}          color="text-orange-400" />
        <StatCard icon="🔌" label="WS Clients"           value={fleet_stats.ws_clients || 0}         color="text-blue-400" />
      </div>

      {/* Two-column: event stream + active runs */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Live Event Stream */}
        <Card title="🔴 Live Event Stream">
          <div ref={eventRef} className="h-52 overflow-y-auto space-y-0 font-mono text-xs">
            {liveEvents.length === 0 && <div className="text-gray-600 py-2">Waiting for events…</div>}
            {liveEvents.map((ev, i) => (
              <div key={i} className={`flex gap-2 py-0.5 border-b border-gray-800/30 ${
                ev.type?.includes('fail')    ? 'text-red-400'    :
                ev.type?.includes('complet') ? 'text-green-400'  :
                ev.type?.includes('escalat') ? 'text-yellow-400' :
                ev.type?.includes('a2a')     ? 'text-blue-400'   : 'text-gray-500'
              }`}>
                <span className="text-gray-700 flex-shrink-0">{ev._receivedAt?.slice(11, 19)}</span>
                <span className="flex-shrink-0">[{ev.type}]</span>
                <span className="truncate text-gray-400">
                  {ev.data?.run_id?.slice(0, 8) || ''}
                  {ev.data?.workflow && ` · ${ev.data.workflow}`}
                  {ev.data?.cost_usd != null && ` · ${fmtCost(ev.data.cost_usd)}`}
                  {ev.data?.tenant_id && ` · ${tenants.find(t => t.id === ev.data?.tenant_id)?.name || ev.data?.tenant_id?.slice(0, 8)}`}
                </span>
              </div>
            ))}
          </div>
        </Card>

        {/* Active Runs */}
        <Card title="⚡ Active Runs">
          <div className="space-y-2">
            {active_workflows.length === 0 && <EmptyState icon="💤" title="No active workflows" />}
            {active_workflows.slice(0, 6).map(w => {
              const tenant = tenants.find(t => t.id === w.tenant_id)
              return (
                <div key={w.run_id} className="flex items-center justify-between bg-gray-800/50 rounded-lg p-3 cursor-pointer hover:bg-gray-800"
                  onClick={() => navigate(`/workflows/${w.run_id}`)}>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Badge status={w.status} />
                      <span className="text-sm text-white truncate">{w.workflow_name}</span>
                    </div>
                    <div className="text-xs text-gray-500 mt-0.5">{tenant?.name || w.tenant_id?.slice(0, 8)} · {timeAgo(w.started_at)}</div>
                  </div>
                  <div className="flex items-center gap-1.5 ml-3 flex-shrink-0" onClick={e => e.stopPropagation()}>
                    <span className="text-yellow-400 font-mono text-xs">{fmtCost(w.total_cost_usd)}</span>
                    {w.status === 'running' && <>
                      <Button size="xs" variant="warning" loading={controlling[w.run_id] === 'pause'} onClick={() => control(w.run_id, 'pause')}>⏸</Button>
                      <Button size="xs" variant="danger"  loading={controlling[w.run_id] === 'stop'}  onClick={() => control(w.run_id, 'stop')}>⏹</Button>
                    </>}
                    {w.status === 'paused' && <Button size="xs" variant="success" loading={controlling[w.run_id] === 'resume'} onClick={() => control(w.run_id, 'resume')}>▶</Button>}
                  </div>
                </div>
              )
            })}
          </div>
        </Card>
      </div>

      {/* Pending Escalations */}
      {pending_escalations.length > 0 && (
        <Card title={`⚠️ Pending Escalations (${pending_escalations.length})`}>
          <div className="space-y-2">
            {pending_escalations.map(e => {
              const tenant = tenants.find(t => t.id === e.tenant_id)
              return (
                <div key={e.id} className="flex items-center justify-between bg-yellow-900/10 border border-yellow-700/30 rounded-lg p-3">
                  <div>
                    <div className="text-sm text-yellow-300 font-medium">{e.node_id}</div>
                    <div className="text-xs text-gray-400">{truncate(e.reason, 80)}</div>
                    <div className="text-xs text-gray-600 mt-0.5">{tenant?.name || e.tenant_id?.slice(0, 8)} · {timeAgo(e.created_at)}</div>
                  </div>
                  <Button size="sm" variant="warning" onClick={() => setEscDecide(e)}>Decide</Button>
                </div>
              )
            })}
          </div>
        </Card>
      )}

      {/* Pending A2A */}
      {pending_a2a.length > 0 && (
        <Card title={`🤖 Pending A2A Requests (${pending_a2a.length})`}>
          <div className="space-y-2">
            {pending_a2a.map(a => {
              const tenant = tenants.find(t => t.id === a.tenant_id)
              return (
                <div key={a.a2a_id} className="flex items-center justify-between bg-blue-900/10 border border-blue-700/30 rounded-lg p-3">
                  <div>
                    <div className="text-sm text-blue-300">
                      {AGENT_LABELS[a.requesting_agent] || a.requesting_agent} → {AGENT_LABELS[a.target_agent] || a.target_agent}
                    </div>
                    <div className="text-xs text-gray-400">{truncate(a.reason, 80)}</div>
                    <div className="text-xs text-gray-600 mt-0.5">{tenant?.name || a.tenant_id?.slice(0, 8)} · Est. {fmtCost(a.estimated_cost_usd)}</div>
                  </div>
                  <Button size="sm" variant="ghost" onClick={() => setA2ADecide(a)}>Decide</Button>
                </div>
              )
            })}
          </div>
        </Card>
      )}

      {/* All Workflows Table */}
      <Card title="All Workflow Runs (System-Wide)" action={
        <span className="text-xs text-gray-500">{all_workflows.length} total</span>
      }>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-gray-500 border-b border-gray-800">
                {['Run ID', 'Workflow', 'Tenant', 'Status', 'Cost', 'Tokens In', 'Started', 'Controls']
                  .map(h => <th key={h} className={`pb-2 font-medium ${['Cost','Tokens In','Controls'].includes(h) ? 'text-right' : 'text-left'}`}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {all_workflows.slice(0, 30).map(w => {
                const tenant = tenants.find(t => t.id === w.tenant_id)
                return (
                  <tr key={w.run_id} className="border-b border-gray-800/50 hover:bg-gray-800/20 cursor-pointer" onClick={() => navigate(`/workflows/${w.run_id}`)}>
                    <td className="py-2 font-mono text-xs text-gray-500">{w.run_id?.slice(0, 8)}</td>
                    <td className="py-2 text-white text-xs max-w-[140px] truncate">{w.workflow_name}</td>
                    <td className="py-2 text-gray-400 text-xs">{tenant?.name || w.tenant_id?.slice(0, 8)}</td>
                    <td className="py-2"><Badge status={w.status} /></td>
                    <td className="py-2 text-right text-yellow-400 font-mono text-xs">{fmtCost(w.total_cost_usd)}</td>
                    <td className="py-2 text-right text-gray-400 text-xs">{fmtTokens(w.total_tokens_in)}</td>
                    <td className="py-2 text-right text-gray-500 text-xs">{timeAgo(w.started_at)}</td>
                    <td className="py-2 text-right" onClick={e => e.stopPropagation()}>
                      <div className="flex gap-1 justify-end">
                        {w.status === 'running' && <>
                          <Button size="xs" variant="warning" loading={controlling[w.run_id] === 'pause'} onClick={() => control(w.run_id, 'pause')}>⏸</Button>
                          <Button size="xs" variant="danger"  loading={controlling[w.run_id] === 'stop'}  onClick={() => control(w.run_id, 'stop')}>⏹</Button>
                        </>}
                        {w.status === 'paused' && <Button size="xs" variant="success" loading={controlling[w.run_id] === 'resume'} onClick={() => control(w.run_id, 'resume')}>▶</Button>}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {!all_workflows.length && <EmptyState icon="📋" title="No workflow runs yet" description="Trigger a workflow to get started" action={<Button size="sm" variant="success" onClick={() => setShowTrigger(true)}>⚡ Trigger First Workflow</Button>} />}
        </div>
      </Card>

      {/* Tenants */}
      <Card title="All Tenants">
        <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-3">
          {tenants.map(t => {
            const runs = all_workflows.filter(w => w.tenant_id === t.id)
            const cost = runs.reduce((s, r) => s + (r.total_cost_usd || 0), 0)
            const active = runs.filter(r => r.status === 'running').length
            return (
              <div key={t.id} className="bg-gray-800/50 rounded-xl p-4 flex items-center justify-between">
                <div>
                  <div className="text-white text-sm font-medium">{t.name}</div>
                  <div className="text-gray-500 text-xs">{t.industry} · {runs.length} runs{active > 0 && <span className="text-green-400 ml-2">● {active} active</span>}</div>
                </div>
                <div className="text-right">
                  <div className="text-yellow-400 font-mono text-sm">{fmtCost(cost)}</div>
                  <div className={`text-xs ${t.active ? 'text-green-400' : 'text-gray-600'}`}>{t.active ? '● active' : '○ inactive'}</div>
                </div>
              </div>
            )
          })}
          {!tenants.length && <div className="text-gray-600 text-sm col-span-full text-center py-4">No tenants yet</div>}
        </div>
      </Card>

      {/* Modals */}
      <TriggerModal open={showTrigger} onClose={() => setShowTrigger(false)} tenants={tenants} api={api} onDone={load} />
      {escDecide && <EscDecideModal esc={escDecide} onClose={() => setEscDecide(null)} api={api} onDone={load} />}
      {a2aDecide && <A2ADecideModal req={a2aDecide} onClose={() => setA2ADecide(null)} api={api} onDone={load} />}
    </div>
  )
}