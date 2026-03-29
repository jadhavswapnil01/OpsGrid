// frontend/src/pages/client/WorkflowDetail.jsx
// =============================================
// DB-FIRST STATE MANAGEMENT — WebSocket events only trigger refetch,
// never replace DB state for terminal workflows.
//
// KEY FIXES IN THIS VERSION:
//  1. Seeding effect depends on [workflow?.run_id, workflow?.status, seededFromDB]
//     so it re-runs on back-navigation (seededFromDB resets → effect re-fires)
//  2. Terminal workflows: setAgents(map) — full replace from DB, no merge
//  3. Running workflows: DB provides base, WS provides live updates on top
//  4. NodePipeline receives agentRuns fallback for when agents state is empty
//  5. liveStats: for terminal, always use DB totals (authoritative)
//  6. Events: deduplicated by node_id, DB-seeded on navigation
//  7. WS handlers: skip state mutations for terminal workflows (no double-counting)

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useAuth }      from '../../contexts/AuthContext'
import { useWebSocket } from '../../contexts/WSContext'
import { Card, Badge, Button, Spinner, Alert, Modal } from '../../components/ui'
import { timeAgo, fmtCost, fmtTokens } from '../../utils/helpers'

import NodePipeline   from '../../components/workflow/NodePipeline'
import LogTerminal    from '../../components/workflow/LogTerminal'
import CostRibbon     from '../../components/workflow/CostRibbon'
import DecisionPortal from '../../components/workflow/DecisionPortal'
import TrendIndicator  from '../../components/workflow/TrendIndicator'
import WorkflowSummary from '../../components/workflow/WorkflowSummary'

const DEFAULT_NODES = [
  { id: 'research',     agent: 'research_agent'     },
  { id: 'reasoning',    agent: 'reasoning_agent'     },
  { id: 'drafting',     agent: 'drafting_agent'      },
  { id: 'verification', agent: 'verification_agent'  },
  { id: 'execution',    agent: 'execution_agent'     },
  { id: 'memory',       agent: 'memory_agent'        },
]

const TERMINAL_STATUSES = new Set([
  'completed', 'failed', 'stopped', 'escalated', 'pending_a2a',
])

function resolveAgentStatus(d) {
  if (d.success !== undefined) return d.success ? 'success' : 'failed'
  if (['success', 'failed', 'running', 'skipped'].includes(d.status)) return d.status
  return 'failed'
}

/** Build agent map from agent_runs array (DB source of truth) */
function buildAgentMapFromRuns(agentRuns) {
  const map = {}
  if (!Array.isArray(agentRuns)) return map
  agentRuns.forEach(r => {
    if (!r?.node_id) return
    map[r.node_id] = {
      ...r,
      status:
        r.status === 'success' ? 'success'
        : r.status === 'failed'  ? 'failed'
        : r.status === 'running' ? 'running'
        : 'skipped',
    }
  })
  return map
}

/** Build synthetic events from agent_runs for the log terminal */
function buildEventsFromRuns(agentRuns) {
  const seen = new Set()
  return (agentRuns || [])
    .filter(r => {
      if (!r?.node_id || seen.has(r.node_id)) return false
      seen.add(r.node_id)
      return true
    })
    .map(r => ({
      type:       r.status === 'success' ? 'agent_completed' : 'agent_failed',
      node_id:    r.node_id,
      agent_type: r.agent_type,
      model_used: r.model_used || '',
      success:    r.status === 'success',
      cost_usd:   r.cost_usd   || 0,
      tokens_in:  r.tokens_in  || 0,
      tokens_out: r.tokens_out || 0,
      confidence: r.confidence,
      ts:         r.completed_at || new Date().toISOString(),
      _fromDB:    true,
    }))
}

// ── Time-Travel Fork Modal ────────────────────────────────────────────────────
function ForkModal({ nodeId, runId, api, onClose }) {
  const navigate = useNavigate()
  const [contextPatch, setContextPatch] = useState('{}')
  const [jsonErr,      setJsonErr]      = useState('')
  const [loading,      setLoading]      = useState(false)
  const [error,        setError]        = useState('')

  const handlePatchChange = (val) => {
    setContextPatch(val)
    try { JSON.parse(val); setJsonErr('') }
    catch { setJsonErr('Invalid JSON') }
  }

  const submit = async () => {
    let patch = null
    const trimmed = contextPatch.trim()
    if (trimmed && trimmed !== '{}') {
      try { patch = JSON.parse(trimmed) }
      catch { setJsonErr('Fix JSON before forking'); return }
    }
    setLoading(true); setError('')
    try {
      const result = await api.post(`/workflows/${runId}/fork`, {
        from_node_id: nodeId,
        context_patch: patch,
      })
      onClose()
      navigate(`/workflows/${result.run_id}`)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <Modal open onClose={onClose} title="⏪ Time-Travel Fork" width="max-w-lg">
      <div className="space-y-4">
        {/* Info panel */}
        <div className="bg-blue-900/20 border border-blue-800/30 rounded-xl p-4">
          <div className="text-sm font-semibold text-blue-300 mb-1 flex items-center gap-2">
            <span>Forking from node:</span>
            <code className="text-blue-100 bg-blue-900/40 px-2 py-0.5 rounded text-xs">
              {nodeId}
            </code>
          </div>
          <p className="text-xs text-gray-400 leading-relaxed">
            A new run will be created that replays from this node forward, reusing the
            accumulated context from the original run. Earlier agents (Research, etc.) are
            NOT re-run — only this node and everything after it.
          </p>
        </div>

        {/* Context patch editor */}
        <div>
          <label className="block text-xs text-gray-400 mb-1">
            Context Patch — <span className="text-gray-600">optional JSON to override specific inputs</span>
          </label>
          <textarea
            value={contextPatch}
            onChange={e => handlePatchChange(e.target.value)}
            rows={7}
            spellCheck={false}
            className={`w-full bg-gray-950 border rounded-lg px-3 py-2.5 text-green-400
              font-mono text-xs focus:outline-none resize-none leading-relaxed ${
              jsonErr ? 'border-red-500 focus:ring-1 focus:ring-red-500' :
                        'border-gray-700 focus:ring-1 focus:ring-blue-500'
            }`}
            placeholder={'{\n  "reasoning": { "situation_summary": "override..." }\n}'}
          />
          {jsonErr && <p className="text-xs text-red-400 mt-1">{jsonErr}</p>}
          <p className="text-xs text-gray-600 mt-1">
            Leave as <code className="text-gray-500">{'{}'}</code> to replay with the
            original context unchanged. Top-level keys correspond to agent node IDs.
          </p>
        </div>

        {error && <Alert type="error" onClose={() => setError('')}>{error}</Alert>}

        <div className="flex gap-2 pt-1 border-t border-gray-800">
          <Button
            variant="success"
            loading={loading}
            onClick={submit}
            disabled={!!jsonErr}
            className="flex-1"
          >
            ⏪ Create Fork Run
          </Button>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
        </div>
      </div>
    </Modal>
  )
}

export default function WorkflowDetail() {
  const { runId }     = useParams()
  const navigate      = useNavigate()
  const { api, user } = useAuth()  // destructure user (api already there) 
  const { subscribe } = useWebSocket()
  const queryClient   = useQueryClient()

  // ── Local state ─────────────────────────────────────────────────────
  const [agents,      setAgents]      = useState({})
  const [liveStats,   setLiveStats]   = useState({ cost_usd: 0, tokens_in: 0, tokens_out: 0 })
  const [events,      setEvents]      = useState([])
  const [pendingA2A,  setPendingA2A]  = useState(null)
  const [pendingEsc,  setPendingEsc]  = useState(null)
  const [seededFromDB, setSeededFromDB] = useState(false)
  const [agentLiveOutputs, setAgentLiveOutputs] = useState({})  // nodeId -> string[]
  // Live cost/token estimate while an agent is actively executing
  const [activeEstimate, setActiveEstimate] = useState({
    input_cost: 0, tokens_out: 0, output_cost_per_token: 0,
  })
  const [forkNode, setForkNode] = useState(null)   // node_id to fork from, or null
    // Streaming token accumulation — ref avoids React re-renders on every token
  const streamingRefs = useRef({})          // nodeId → accumulated string (no re-render)
  const streamingFlushTimer = useRef(null)   // debounce timer
  const [streamingTexts, setStreamingTexts] = useState({}) // nodeId → string (for display)
                  
  const isAdmin = user?.role === 'super_admin'
  // ── TanStack Query: workflow status ──────────────────────────────────
  const {
    data:    workflow,
    isLoading,
    error:   wfError,
  } = useQuery({
    queryKey: ['workflow', runId],
    queryFn:  () => api.get(`/workflows/${runId}/status`),
    enabled:  !!runId,
    refetchInterval: (query) => {
      const status = query.state.data?.status
      return status && TERMINAL_STATUSES.has(status) ? false : 2000
    },
    staleTime: 0,
  })

  // ── TanStack Query: DAG definition ───────────────────────────────────
  const { data: dag } = useQuery({
    queryKey: ['dag', workflow?.workflow_name],
    queryFn:  () => api.get(`/config/dag/${workflow?.workflow_name}`),
    enabled:  !!workflow?.workflow_name,
    staleTime: Infinity,
  })

  // ── Escalation for this run ──────────────────────────────────────────
  const { data: escsData } = useQuery({
    queryKey: ['escalations-for-run', runId],
    queryFn:  async () => {
      const all = await api.get('/escalations?status=pending')
      return (all || []).find(e => e.instance_id === runId) || null
    },
    enabled: !!runId && workflow?.status === 'escalated',
    refetchInterval: 5000,
  })

  // ── A2A for this run ─────────────────────────────────────────────────
  const { data: a2aData } = useQuery({
    queryKey: ['a2a-for-run', runId],
    queryFn:  async () => {
      const all = await api.get('/a2a/requests')
      return (all || []).find(a => a.run_id === runId) || null
    },
    enabled: !!runId && workflow?.status === 'pending_a2a',
    refetchInterval: 5000,
  })

  // ── Invalidation helper ──────────────────────────────────────────────
  const invalidate = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ['workflow', runId] }),
    [queryClient, runId]
  )

  // ── Mutations ────────────────────────────────────────────────────────
  const { mutate: pauseWf,  isPending: isPausing  } = useMutation({ mutationFn: () => api.post(`/workflows/${runId}/pause`,  {}), onSuccess: invalidate })
  const { mutate: stopWf,   isPending: isStopping  } = useMutation({ mutationFn: () => api.post(`/workflows/${runId}/stop`,   {}), onSuccess: invalidate })
  const { mutate: resumeWf, isPending: isResuming  } = useMutation({ mutationFn: () => api.post(`/workflows/${runId}/resume`, {}), onSuccess: invalidate })

  // ── RESET when run changes ───────────────────────────────────────────
  // This runs first, resetting everything. Then the seeding effect fires
  // because seededFromDB changed from true→false.
  useEffect(() => {
    setSeededFromDB(false)
    setEvents([])
    setAgents({})
    setLiveStats({ cost_usd: 0, tokens_in: 0, tokens_out: 0 })
    setPendingA2A(null)
    setPendingEsc(null)
    setAgentLiveOutputs({})
    streamingRefs.current = {}
    setStreamingTexts({})
    if (streamingFlushTimer.current) clearTimeout(streamingFlushTimer.current)
    setActiveEstimate({ input_cost: 0, tokens_out: 0, output_cost_per_token: 0 })
  }, [runId])

  // ── SEED FROM DB ─────────────────────────────────────────────────────
  useEffect(() => {
    if (!workflow) return

    const isTerminal = TERMINAL_STATUSES.has(workflow.status)
    const hasRuns    = Array.isArray(workflow.agent_runs) && workflow.agent_runs.length > 0

    // ── Seed agent cards from DB ──
    if (hasRuns || (!isTerminal && workflow?.current_node)) {
      const map = hasRuns ? buildAgentMapFromRuns(workflow.agent_runs) : {}

      if (!isTerminal && workflow?.current_node) {
        const cur = workflow.current_node
        if (!map[cur] || map[cur].status !== 'success') {
          map[cur] = {
            ...(map[cur] || {}),
            status: 'running',
          }
        }
      }

      if (isTerminal) {
        setAgents(map)
      } else {
        setAgents(prev => {
          const merged = { ...map }
          Object.entries(prev).forEach(([key, val]) => {
            if (val?.status === 'running') {
              merged[key] = { ...(map[key] || {}), ...val }
            }
          })
          return merged
        })
      }
    }

    // ── Seed live stats from DB ──
    const dbCost    = workflow.total_cost_usd   || 0
    const dbTokenIn = workflow.total_tokens_in  || 0
    const dbTokenOut = workflow.total_tokens_out || 0

    if (isTerminal) {
      setLiveStats({
        cost_usd:   dbCost,
        tokens_in:  dbTokenIn,
        tokens_out: dbTokenOut,
      })
    } else if (dbCost > 0 || dbTokenIn > 0) {
      setLiveStats(prev => ({
        cost_usd:   Math.max(prev.cost_usd,   dbCost),
        tokens_in:  Math.max(prev.tokens_in,  dbTokenIn),
        tokens_out: Math.max(prev.tokens_out, dbTokenOut),
      }))
    }

    // ── Seed events log ──
    if (!seededFromDB && hasRuns) {
      const dbEvents = buildEventsFromRuns(workflow.agent_runs)
      if (dbEvents.length > 0) {
        setEvents(prev => {
          const liveEvents = prev.filter(e => !e._fromDB)
          return liveEvents.length > 0 ? prev : dbEvents
        })
        setSeededFromDB(true)
      }
    } else if (!seededFromDB && isTerminal) {
      setSeededFromDB(true)
    }

  }, [workflow?.run_id, workflow?.status, workflow?.current_node, workflow?.agent_runs?.length, seededFromDB])

  // ── Purge cache on navigation ─────────────────────────────────────────
  useEffect(() => {
    return () => {
      queryClient.removeQueries({ queryKey: ['workflow', runId] })
    }
  }, [runId, queryClient])

  // ── Sync query-based pending items into local state ──────────────────
  useEffect(() => { if (escsData) setPendingEsc(escsData) }, [escsData])
  useEffect(() => { if (a2aData)  setPendingA2A(a2aData)  }, [a2aData])

  // ── WebSocket: real-time agent events ────────────────────────────────
  useEffect(() => {
    if (!runId) return
    const match = ev => ev.data?.run_id === runId

    const addEvent = (type, data) => {
      setEvents(prev => {
        // Replace DB-synthetic event for this node if present
        const withoutSynthetic = data.node_id
          ? prev.filter(e => !(e._fromDB && e.node_id === data.node_id))
          : prev
        return [...withoutSynthetic, { type, ...data, ts: new Date().toISOString() }].slice(-500)
      })
    }

    const unsubs = [
      subscribe('agent_started', ev => {
        if (!match(ev)) return
        const d = ev.data                         
        setActiveEstimate({
          input_cost:            d.input_cost_estimate  || 0,
          tokens_out:            0,
          output_cost_per_token: d.output_cost_per_token || 0,
        })
 
        // Clear streaming buffer for this node
        streamingRefs.current[d.node_id] = ''
        setStreamingTexts(prev => ({ ...prev, [d.node_id]: '' }))
        if (streamingFlushTimer.current) clearTimeout(streamingFlushTimer.current)
 
        // Clear stale live output for this node
        setAgentLiveOutputs(prev => ({ ...prev, [d.node_id]: [] }))
 
        setAgents(prev => ({
          ...prev,
          [d.node_id]: {
            ...(prev[d.node_id] || {}),
            status:               'running',
            agent_type:           d.agent_type,
            tokens_in_estimate:   d.tokens_in_estimate,
            input_cost_estimate:  d.input_cost_estimate,
            model_estimate:       d.model_estimate,
          },
        }))
        queryClient.setQueryData(['workflow', runId], old =>
          old ? { ...old, status: 'running', current_node: d.node_id } : old
        )
        addEvent('agent_started', d)
      }),

      subscribe('agent_completed', ev => {
        if (!match(ev)) return
        setActiveEstimate({ input_cost: 0, tokens_out: 0, output_cost_per_token: 0 })
        const d = ev.data
 
        // ── Flush any remaining streaming buffer for this node ────────────
        if (streamingRefs.current[d.node_id]) {
          const completedText = streamingRefs.current[d.node_id]
          streamingRefs.current[d.node_id] = ''
          setStreamingTexts(prev => ({ ...prev, [d.node_id]: '' }))
 
          setAgentLiveOutputs(prev => {
            const existing = prev[d.node_id] || []
            return {
              ...prev,
              [d.node_id]: [...existing.slice(-8), {
                type:    'llm',
                tool:    '',
                preview: completedText.slice(0, 320),
                ts:      Date.now(),
              }],
            }
          })
        }
 
        // ── EXISTING code below (keep everything from this point unchanged) ──
        const wf = queryClient.getQueryData(['workflow', runId])
        const isTerminalNow = wf && TERMINAL_STATUSES.has(wf.status)
 
        if (!isTerminalNow) {
          setLiveStats(prev => ({
            cost_usd:   prev.cost_usd   + (d.cost_usd   || 0),
            tokens_in:  prev.tokens_in  + (d.tokens_in  || 0),
            tokens_out: prev.tokens_out + (d.tokens_out || 0),
          }))
        }
 
        setAgents(prev => {
          const updated = {
            ...prev,
            [d.node_id]: {
              ...(prev[d.node_id] || {}),
              status:             resolveAgentStatus(d),
              tokens_in:          d.tokens_in   || 0,
              tokens_out:         d.tokens_out  || 0,
              cost_usd:           d.cost_usd    || 0,
              model_used:         d.model_used  || '',
              confidence:         d.confidence,
              agent_type:         d.agent_type  || prev[d.node_id]?.agent_type,
              tools_used:         d.tools_used  || [],
              _prosecutor_issues: d._prosecutor_issues,
              _judge_verdict:     d._judge_verdict,
              delta_analysis:     d.delta_analysis,
              delta_vs_history:   d.delta_vs_history,
              delta_trend:        d.delta_trend,
            },
          }
          Object.keys(updated).forEach(key => {
            if (key !== d.node_id && updated[key]?.status === 'running') {
              const currentNode = queryClient.getQueryData(['workflow', runId])?.current_node
              if (key !== currentNode) {
                updated[key] = { ...updated[key], status: 'pending' }
              }
            }
          })
          return updated
        })
        addEvent('agent_completed', d)
        setSeededFromDB(true)
      }),

      subscribe('agent_live_output', ev => {
        if (!match(ev)) return
        const { node_id, type, preview, tool, token } = ev.data
 
        if (type === 'llm_token') {
          // ── Accumulate tokens in ref (zero re-renders per token) ──────
          streamingRefs.current[node_id] =
            (streamingRefs.current[node_id] || '') + (token || '')

          // Live token/cost estimate — update every 20 chars to avoid excessive renders
          const textLen = streamingRefs.current[node_id].length
          if (textLen % 20 === 0 || textLen < 5) {
            const estTokensOut = Math.floor(textLen / 4)
            setActiveEstimate(prev => ({
              ...prev,
              tokens_out: estTokensOut,
              // input_cost stays fixed; add output cost from accumulated tokens
            }))
          }

          // Throttle React state flush to ~50ms to keep rendering smooth
          if (streamingFlushTimer.current) clearTimeout(streamingFlushTimer.current)
          streamingFlushTimer.current = setTimeout(() => {
            const snap = {}
            Object.entries(streamingRefs.current).forEach(([nid, txt]) => {
              if (txt) snap[nid] = txt
            })
            setStreamingTexts(snap)
          }, 50)
          return // don't add to liveOutputs for token events
        }
 
        // ── Non-token event — flush streaming buffer for this node ───────
        if (streamingRefs.current[node_id]) {
          const completedText = streamingRefs.current[node_id]
          streamingRefs.current[node_id] = ''
          setStreamingTexts(prev => ({ ...prev, [node_id]: '' }))
 
          // Promote streamed text to a completed liveOutput entry
          setAgentLiveOutputs(prev => {
            const existing = prev[node_id] || []
            return {
              ...prev,
              [node_id]: [...existing.slice(-8), {
                type:    'llm',
                tool:    '',
                preview: completedText.slice(0, 320),
                ts:      Date.now(),
              }],
            }
          })
        }
 
        // ── Add the incoming entry (llm_thinking, tool_calling, tool, llm) ──
        setAgentLiveOutputs(prev => {
          const existing = prev[node_id] || []
          const entry = {
            type:    type    || 'llm',
            tool:    tool    || '',
            preview: preview || '',
            ts:      Date.now(),
          }
          // Dedupe consecutive tool_calling for same tool
          const last = existing[existing.length - 1]
          if (
            last &&
            last.type === 'tool_calling' &&
            entry.type === 'tool_calling' &&
            last.tool === entry.tool
          ) {
            return prev
          }
          return { ...prev, [node_id]: [...existing.slice(-9), entry] }
        })
      }),

      subscribe('a2a_permission_requested', ev => {
        if (!match(ev)) return
        setPendingA2A(ev.data)
        addEvent('a2a_permission_requested', ev.data)
        queryClient.invalidateQueries({ queryKey: ['a2a-for-run', runId] })
      }),

      subscribe('escalation_created', ev => {
        if (!match(ev)) return
        setPendingEsc({ ...ev.data, id: ev.data.id || ev.data.escalation_id })
        queryClient.setQueryData(['workflow', runId], old =>
          old ? { ...old, status: 'escalated' } : old
        )
        addEvent('escalation_created', ev.data)
        queryClient.invalidateQueries({ queryKey: ['escalations-for-run', runId] })
      }),

      subscribe('workflow_completed', ev => {
        if (!match(ev)) return
        // Refetch from DB (authoritative final state)
        queryClient.invalidateQueries({ queryKey: ['workflow', runId] })
        addEvent('workflow_completed', ev.data)
      }),

      subscribe('workflow_failed', ev => {
        if (!match(ev)) return
        queryClient.invalidateQueries({ queryKey: ['workflow', runId] })
        addEvent('workflow_failed', ev.data)
      }),

      subscribe('workflow_paused',  ev => { if (match(ev)) { addEvent('workflow_paused',  ev.data); queryClient.invalidateQueries({ queryKey: ['workflow', runId] }) } }),
      subscribe('workflow_stopped', ev => { if (match(ev)) { addEvent('workflow_stopped', ev.data); queryClient.invalidateQueries({ queryKey: ['workflow', runId] }) } }),
      subscribe('workflow_resumed', ev => { if (match(ev)) { addEvent('workflow_resumed', ev.data); queryClient.invalidateQueries({ queryKey: ['workflow', runId] }) } }),
    ]
    return () => {
      unsubs.forEach(fn => fn())
      // Cancel any pending debounced streaming flush to prevent setState on unmounted component
      if (streamingFlushTimer.current) {
        clearTimeout(streamingFlushTimer.current)
        streamingFlushTimer.current = null
      }
    }
  }, [runId, subscribe, queryClient]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Delta analysis extraction ────────────────────────────────────────
  const deltaAnalysis = useMemo(() => {
    // 1. From live WS-updated agents state
    for (const [nodeId, data] of Object.entries(agents)) {
      if ((nodeId.includes('memory') || data.agent_type === 'memory_agent') && data.delta_analysis) {
        return data.delta_analysis
      }
    }
    // 2. From DB agent_runs
    if (Array.isArray(workflow?.agent_runs)) {
      const memRun = workflow.agent_runs.find(
        r => r.agent_type === 'memory_agent' || (r.node_id || '').includes('memory')
      )
      if (memRun?.delta_analysis) return memRun.delta_analysis
    }
    // 3. From outcome
    return workflow?.outcome?.delta_analysis || null
  }, [agents, workflow?.agent_runs, workflow?.outcome])

  const handleFork = useCallback((nodeId) => {
    setForkNode(nodeId)
  }, [])

  // ── Derived values ───────────────────────────────────────────────────
  const dagNodes  = (dag?.nodes || []).map(n => ({ id: n.id, agent: n.agent }))
  const nodes     = dagNodes.length > 0 ? dagNodes : DEFAULT_NODES
  const isRunning = workflow?.status === 'running'
  const isTerminal = TERMINAL_STATUSES.has(workflow?.status || '')
  // Live cost estimate: input estimate + estimated output cost
  const activeTotalCost = activeEstimate.input_cost +
    activeEstimate.tokens_out * activeEstimate.output_cost_per_token
  const status    = workflow?.status || 'pending'
  const activeNode = Object.keys(agents).find(k => agents[k]?.status === 'running') || workflow?.current_node;
  // ── Loading / error guards ───────────────────────────────────────────
  if (isLoading) return <div className="flex items-center justify-center h-64"><Spinner size="lg" /></div>
  if (wfError)   return <Alert type="error">{wfError.message}</Alert>

  // ── Show summary for terminal workflows ──────────────────────────────
  const showSummary = isTerminal && (
    (workflow?.agent_runs?.length > 0) || workflow?.outcome?.situation_summary
  )

  return (
    <div className="space-y-6">

      {/* ── Action-needed banner ─────────────────────────────────────── */}
      {(pendingA2A || pendingEsc) && (
        <div className={`rounded-xl border p-4 flex items-center gap-3
          ${pendingA2A ? 'bg-blue-900/20 border-blue-700/40' : 'bg-yellow-900/20 border-yellow-700/40'}`}>
          <div className="text-2xl">{pendingA2A ? '🤖' : '⚠️'}</div>
          <div className="flex-1">
            <div className={`text-sm font-semibold ${pendingA2A ? 'text-blue-300' : 'text-yellow-300'}`}>
              {pendingA2A ? 'Agent-to-Agent request waiting for your approval' : 'Escalation requires your decision'}
            </div>
            <div className="text-xs text-gray-400 mt-0.5">
              {pendingA2A ? pendingA2A.reason : pendingEsc?.reason}
            </div>
          </div>
          <span className="px-2 py-0.5 text-xs bg-red-500 text-white rounded animate-pulse">Action needed</span>
        </div>
      )}

      {/* ── Header ──────────────────────────────────────────────────── */}
      <div className="flex items-center gap-4 flex-wrap">
        <button onClick={() => navigate(-1)} className="text-gray-400 hover:text-white text-xl leading-none">←</button>
        <div>
          <h1 className="text-xl font-bold text-white">{workflow?.workflow_name}</h1>
          <p className="text-gray-400 text-xs">
            Run: <span className="font-mono">{runId?.slice(0, 8)}</span>
            {' · '}Started {timeAgo(workflow?.started_at)}
          </p>
        </div>
        <div className="ml-auto flex items-center gap-2 flex-wrap justify-end">
          {deltaAnalysis && <TrendIndicator deltaAnalysis={deltaAnalysis} compact />}
          <Badge status={status} />
          {status === 'running' && (
            <>
              <Button size="sm" variant="warning" loading={isPausing} onClick={() => pauseWf()}>⏸ Pause</Button>
              <Button size="sm" variant="danger"  loading={isStopping} onClick={() => stopWf()}>⏹ Stop</Button>
            </>
          )}
          {status === 'paused' && (
            <Button size="sm" variant="success" loading={isResuming} onClick={() => resumeWf()}>▶ Resume</Button>
          )}
        </div>
      </div>

      {/* ── Cost Ribbon ──────────────────────────────────────────────── */}
      <CostRibbon
        liveStats={liveStats}
        isRunning={isRunning}
        activeCost={isRunning ? activeTotalCost : 0}
        activeTokensOut={isRunning ? activeEstimate.tokens_out : 0}
      />

      {/* ── Node Pipeline ────────────────────────────────────────────── */}
      <Card title="Agent Pipeline">
        <NodePipeline
            nodes={nodes}
            agents={agents}
            agentRuns={workflow?.agent_runs || []}
            currentNode={activeNode} // <-- Update this prop from workflow?.current_node
            isRunning={isRunning}
            liveOutputs={agentLiveOutputs}
            streamingTexts={streamingTexts}
          />
      </Card>

      {/* ── Execution Log ────────────────────────────────────────────── */}
      <Card
        title="Execution Log"
        action={<span className="text-xs text-gray-600">{events.length} events</span>}
      >
        <LogTerminal events={events} />
      </Card>

      {/* ── Terminal status cards ─────────────────────────────────────── */}
      {status === 'completed' && (
        <Card className="border-green-800/40 bg-green-900/10">
          <div className="flex items-center gap-3">
            <span className="text-3xl">✅</span>
            <div>
              <div className="text-green-300 font-semibold">Workflow Completed</div>
              <div className="text-xs text-gray-400">
                Final cost: {fmtCost(liveStats.cost_usd)} ·
                Tokens in: {fmtTokens(liveStats.tokens_in)} ·
                Tokens out: {fmtTokens(liveStats.tokens_out)}
              </div>
            </div>
          </div>
        </Card>
      )}

      {status === 'escalated' && (
        <Card className="border-yellow-800/40 bg-yellow-900/10">
          <div className="flex items-start gap-3">
            <span className="text-3xl flex-shrink-0">⚠️</span>
            <div className="flex-1">
              <div className="text-yellow-300 font-semibold mb-1">Workflow Escalated — Human Decision Required</div>
              <div className="text-xs text-gray-400 mb-2">
                Cost so far: {fmtCost(liveStats.cost_usd)} · Tokens: {fmtTokens(liveStats.tokens_in)}
              </div>
              {(workflow?.outcome?.reason || workflow?.outcome?.at_node) && (
                <div className="text-sm text-yellow-200 bg-yellow-900/20 rounded-lg p-3 mt-2">
                  {workflow.outcome.reason}
                  {workflow.outcome.at_node && (
                    <div className="text-xs text-yellow-400 mt-1">At node: {workflow.outcome.at_node}</div>
                  )}
                </div>
              )}
            </div>
            <Button size="sm" variant="warning" onClick={() => navigate('/escalations')}>
              Go to Escalations →
            </Button>
          </div>
        </Card>
      )}

      {status === 'pending_a2a' && (
        <Card className="border-blue-800/40 bg-blue-900/10">
          <div className="flex items-center gap-3">
            <span className="text-3xl">🤖</span>
            <div>
              <div className="text-blue-300 font-semibold">Workflow Suspended — A2A Permission Pending</div>
              <div className="text-xs text-gray-400">An agent is requesting permission to re-run a previous agent.</div>
            </div>
          </div>
        </Card>
      )}

      {status === 'stopped' && (
        <Card className="border-red-800/40 bg-red-900/10">
          <div className="flex items-center gap-3">
            <span className="text-3xl">⏹</span>
            <div>
              <div className="text-red-300 font-semibold">Workflow Stopped</div>
              <div className="text-xs text-gray-400">
                Stopped at: {workflow?.current_node || 'unknown'} · Cost: {fmtCost(liveStats.cost_usd)}
              </div>
            </div>
          </div>
        </Card>
      )}

      {status === 'failed' && (
        <Card className="border-red-800/40 bg-red-900/10">
          <div className="flex items-center gap-3">
            <span className="text-3xl">❌</span>
            <div>
              <div className="text-red-300 font-semibold">Workflow Failed</div>
              <div className="text-xs text-gray-400">
                {workflow?.error || workflow?.outcome?.error || 'An error occurred'}
              </div>
            </div>
          </div>
        </Card>
      )}

      {/* ── Running status indicator ─────────────────────────────────── */}
      {status === 'running' && workflow?.current_node && (
        <div className="flex items-center gap-2 text-sm text-blue-400">
          <span className="animate-pulse">●</span>
          <span>Running agent: <strong>{workflow.current_node}</strong></span>
        </div>
      )}

      {/* ── Workflow Summary / Analysis ───────────────────────────────── */}
      {showSummary && (
        <WorkflowSummary
          workflow={workflow}
          dag={dag}
          agents={agents}
          isAdmin={isAdmin}
          onFork={handleFork}
        />
      )}

      {/* ── Decision Portal ───────────────────────────────────────────── */}
      <DecisionPortal
        pendingA2A={pendingA2A}
        pendingEsc={pendingEsc}
        api={api}
        onA2ADone={() => {
          setPendingA2A(null)
          queryClient.invalidateQueries({ queryKey: ['a2a-for-run', runId] })
          invalidate()
        }}
        onEscDone={() => {
          setPendingEsc(null)
          queryClient.invalidateQueries({ queryKey: ['escalations-for-run', runId] })
          invalidate()
        }}
        onEscDismiss={() => setPendingEsc(null)}
      />

      {/* Time-Travel Fork Modal */}
      {forkNode && (
        <ForkModal
          nodeId={forkNode}
          runId={runId}
          api={api}
          onClose={() => setForkNode(null)}
        />
      )}
    </div>
  )
}