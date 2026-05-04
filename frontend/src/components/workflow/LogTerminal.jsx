// frontend/src/components/workflow/LogTerminal.jsx
import { useEffect, useRef } from 'react'
import { motion } from 'framer-motion'
import { Terminal } from 'lucide-react'
import { fmtCost, AGENT_LABELS } from '../../utils/helpers'
import { cn } from '../ui'

function eventColor(type = '') {
  if (type.includes('fail'))    return 'text-danger'
  if (type.includes('complet')) return 'text-success'
  if (type.includes('escalat')) return 'text-warning'
  if (type.includes('a2a'))     return 'text-primary-400'
  if (type.includes('start'))   return 'text-accent'
  if (type.includes('pause'))   return 'text-warning'
  if (type.includes('stop'))    return 'text-danger'
  return 'text-[rgb(var(--text-muted))]'
}

function getEventIcon(type = '') {
  if (type.includes('fail'))    return '✗'
  if (type.includes('complet')) return '✓'
  if (type.includes('escalat')) return '⚠'
  if (type.includes('a2a'))     return '↩'
  if (type.includes('start'))   return '▶'
  if (type.includes('pause'))   return '⏸'
  return '·'
}

function LogLine({ ev, index }) {
  const parts = []
  if (ev.node_id)    parts.push(ev.node_id)
  if (ev.agent_type) parts.push(AGENT_LABELS[ev.agent_type] || ev.agent_type)
  if (ev.model_used) parts.push(ev.model_used.split('/').pop())
  if (ev.cost_usd > 0) parts.push(fmtCost(ev.cost_usd))
  if (ev.confidence != null) parts.push(`${(ev.confidence * 100).toFixed(0)}%`)
  if (ev.reason)     parts.push(ev.reason.slice(0, 50))
  if (ev.error)      parts.push(ev.error.slice(0, 60))

  return (
    <motion.div
      initial={{ opacity: 0, x: -6 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.15, delay: index < 5 ? 0 : 0 }}
      className={cn('flex gap-2 py-0.5 border-b border-[rgb(var(--border-subtle))]/30 font-mono text-[11px] items-center', eventColor(ev.type))}
    >
      <span className="text-[rgb(var(--text-muted))]/50 flex-shrink-0 tabular-nums w-16">
        {(ev.ts || '').slice(11, 19)}
      </span>
      <span className="text-[10px] flex-shrink-0 w-4 text-center">{getEventIcon(ev.type)}</span>
      <span className="text-[rgb(var(--text-muted))]/60 flex-shrink-0 text-[10px] max-w-[120px] truncate">
        [{ev.type || 'event'}]
      </span>
      <span className="truncate flex-1">
        {parts.join(' · ')}
      </span>
    </motion.div>
  )
}

export default function LogTerminal({ events = [] }) {
  const logRef = useRef(null)

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
  }, [events.length])

  return (
    <div className="bg-[rgb(var(--bg-base))] rounded-xl border border-[rgb(var(--border))] overflow-hidden">
      {/* Terminal header */}
      <div className="flex items-center gap-2 px-4 py-2.5 border-b border-[rgb(var(--border))] bg-[rgb(var(--bg-elevated))]">
        <div className="flex gap-1.5">
          <div className="w-3 h-3 rounded-full bg-danger/60" />
          <div className="w-3 h-3 rounded-full bg-warning/60" />
          <div className="w-3 h-3 rounded-full bg-success/60" />
        </div>
        <div className="flex items-center gap-1.5 ml-2">
          <Terminal className="w-3.5 h-3.5 text-[rgb(var(--text-muted))]" />
          <span className="text-[11px] font-mono text-[rgb(var(--text-muted))]">execution.log</span>
        </div>
        <span className="ml-auto text-[10px] text-[rgb(var(--text-muted))]">{events.length} events</span>
      </div>

      <div ref={logRef} className="h-52 overflow-y-auto px-4 py-2 space-y-0">
        {events.length === 0 ? (
          <div className="h-full flex items-center justify-center">
            <div className="flex items-center gap-2 text-[rgb(var(--text-muted))] text-xs font-mono">
              <span className="animate-typingCursor text-success">█</span>
              <span>Waiting for events…</span>
            </div>
          </div>
        ) : (
          events.map((ev, i) => <LogLine key={i} ev={ev} index={i} />)
        )}
      </div>
    </div>
  )
}