// frontend/src/components/workflow/LogTerminal.jsx
// ==================================================
// Execution event log — extracted from WorkflowDetail.jsx.
// Auto-scrolls, color-codes event types.

import { useEffect, useRef } from 'react'
import { fmtCost, fmtTokens, AGENT_LABELS } from '../../utils/helpers'

// ── Color map by event type prefix ───────────────────────────────────────────
function eventColor(type = '') {
  if (type.includes('fail'))    return 'text-red-400'
  if (type.includes('complet')) return 'text-green-400'
  if (type.includes('escalat')) return 'text-yellow-400'
  if (type.includes('a2a'))     return 'text-blue-400'
  if (type.includes('start'))   return 'text-cyan-400'
  if (type.includes('pause'))   return 'text-yellow-300'
  if (type.includes('stop'))    return 'text-red-300'
  return 'text-gray-500'
}

// ── Single log line ───────────────────────────────────────────────────────────
function LogLine({ ev }) {
  const parts = []
  if (ev.node_id)    parts.push(ev.node_id)
  if (ev.agent_type) parts.push(AGENT_LABELS[ev.agent_type] || ev.agent_type)
  if (ev.model_used) parts.push(ev.model_used.split('/').pop())
  if (ev.cost_usd > 0) parts.push(fmtCost(ev.cost_usd))
  if (ev.confidence != null) parts.push(`${(ev.confidence * 100).toFixed(0)}% conf`)
  if (ev.reason)     parts.push(ev.reason.slice(0, 60))
  if (ev.error)      parts.push(ev.error.slice(0, 80))

  return (
    <div className={`flex gap-2 py-0.5 border-b border-gray-800/20 ${eventColor(ev.type)}`}>
      <span className="text-gray-700 flex-shrink-0 font-mono">
        {(ev.ts || '').slice(11, 19)}
      </span>
      <span className="flex-shrink-0 text-gray-600">[{ev.type || 'event'}]</span>
      <span className="truncate">
        {parts.join(' · ')}
        {ev.error && <span className="text-red-400"> {ev.error.slice(0, 80)}</span>}
      </span>
    </div>
  )
}

// ── Main component ────────────────────────────────────────────────────────────
export default function LogTerminal({ events = [] }) {
  const logRef = useRef(null)

  // Auto-scroll on new events
  useEffect(() => {
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight
    }
  }, [events.length])

  return (
    <div
      ref={logRef}
      className="h-52 overflow-y-auto font-mono text-xs space-y-0"
    >
      {events.length === 0 ? (
        <div className="text-gray-600 py-4 text-center">Waiting for events…</div>
      ) : (
        events.map((ev, i) => <LogLine key={i} ev={ev} />)
      )}
    </div>
  )
}