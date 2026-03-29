// frontend/src/components/workflow/NodePipeline.jsx
// ==================================================
// FULL REPLACEMENT — adds:
//   1. streamingTexts prop for live token display
//   2. "recently completed" logic so live panel stays 12s after completion
//   3. Detail modal on card click
//   4. llm_token accumulation in LiveOutputPanel
//   5. Better streaming cursor animation

import { useRef, useEffect, useState, useCallback } from 'react'
import { Spinner, Modal, Badge } from '../ui'
import { fmtCost, fmtTokens, AGENT_ICONS, AGENT_LABELS, AGENT_DESCRIPTIONS } from '../../utils/helpers'

// ── Individual live output line ───────────────────────────────────────────────
function LiveLine({ entry, isLatest }) {
  if (typeof entry === 'string') {
    const isTool = entry.startsWith('🔧') || entry.startsWith('✓')
    return (
      <div className={`flex items-start gap-1.5 text-[10px] font-mono leading-relaxed ${
        isTool ? 'text-cyan-400/80' : 'text-gray-300/80'
      }`}>
        <span className="shrink-0 mt-px">{isTool ? '✓' : '↳'}</span>
        <span className="min-w-0 break-all">{entry.replace(/^[🔧💭]\s*/, '')}</span>
      </div>
    )
  }

  const { type, tool, preview } = entry

  if (type === 'tool_calling') {
    return (
      <div className="flex items-center gap-1.5 text-[10px] font-mono">
        <span
          className={`shrink-0 ${isLatest ? 'text-yellow-400 animate-spin' : 'text-yellow-700'}`}
          style={{ display: 'inline-block', animationDuration: '1s' }}
        >
          ⟳
        </span>
        <span className={isLatest ? 'text-yellow-300' : 'text-yellow-700/60'}>Calling</span>
        <code className={`px-1.5 py-px rounded text-[9px] ${
          isLatest
            ? 'text-yellow-200 bg-yellow-900/40 border border-yellow-700/40'
            : 'text-yellow-700/60 bg-yellow-900/20'
        }`}>
          {tool}
        </code>
      </div>
    )
  }

  if (type === 'tool') {
    const shortPreview = (preview || '')
      .replace(/^Tool:\s*\S+\s*\n?Result:\s*/i, '')
      .replace(/^\{.*?"data":\s*/s, '')
      .slice(0, 100)
    return (
      <div className="flex items-start gap-1.5 text-[10px] font-mono">
        <span className="shrink-0 mt-px text-cyan-400">✓</span>
        <div className="min-w-0 flex flex-wrap items-baseline gap-x-1">
          <code className="text-cyan-300 bg-cyan-900/20 border border-cyan-800/30 px-1 rounded text-[9px] shrink-0">
            {tool}
          </code>
          <span className="text-gray-500">→</span>
          <span className="text-gray-400/70 break-all">{shortPreview}</span>
        </div>
      </div>
    )
  }

  if (type === 'llm_thinking') {
    return (
      <div className="flex items-center gap-1.5 text-[10px] font-mono">
        <span className={`text-purple-400/80 ${isLatest ? 'animate-pulse' : 'opacity-40'}`}>●●●</span>
        <span className={`italic ${isLatest ? 'text-purple-300/70' : 'text-purple-700/40'}`}>
          Model generating…
        </span>
      </div>
    )
  }

  // llm or generic text
  const text = (preview || '').slice(0, 180)
  return (
    <div className="flex items-start gap-1.5 text-[10px] font-mono">
      <span className={`shrink-0 mt-px ${isLatest ? 'text-blue-400' : 'text-gray-600'}`}>↳</span>
      <span className={`leading-relaxed break-all ${isLatest ? 'text-gray-200/90' : 'text-gray-500/70'}`}>
        {text}
        {isLatest && (
          <span
            className="inline-block w-[5px] h-[11px] bg-blue-400/70 ml-0.5 align-text-bottom rounded-sm animate-pulse"
            style={{ animationDuration: '0.8s' }}
          />
        )}
      </span>
    </div>
  )
}

// ── Live output panel with streaming text ─────────────────────────────────────
function LiveOutputPanel({ entries, streamingText }) {
  const ref = useRef(null)

  useEffect(() => {
    if (ref.current) {
      ref.current.scrollTop = ref.current.scrollHeight
    }
  }, [entries.length, streamingText])

  const isEmpty = (!entries || entries.length === 0) && !streamingText

  return (
    <div className="mt-2.5">
      <div className="flex items-center gap-1.5 mb-1">
        <span className="relative flex h-1.5 w-1.5">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75" />
          <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-green-400" />
        </span>
        <span className="text-[9px] text-green-400 uppercase tracking-widest font-bold">Live Output</span>
      </div>

      <div
        ref={ref}
        className="bg-gray-950/95 border border-green-500/15 rounded-lg p-2.5 max-h-44 overflow-y-auto"
        style={{ scrollbarWidth: 'thin' }}
      >
        {isEmpty ? (
          <div className="flex items-center gap-1.5 py-1">
            <span className="text-gray-600 text-[10px] font-mono italic">Waiting for first event…</span>
            <span
              className="inline-block w-[5px] h-[10px] bg-gray-600/60 rounded-sm animate-pulse"
              style={{ animationDuration: '1s' }}
            />
          </div>
        ) : (
          <div className="space-y-1.5">
            {(entries || []).map((entry, i) => (
              <LiveLine
                key={typeof entry === 'string' ? i : entry.ts ?? i}
                entry={entry}
                isLatest={i === (entries.length - 1) && !streamingText}
              />
            ))}

            {/* ── Streaming token accumulation ─────────────────── */}
            {streamingText && (
              <div className="flex items-start gap-1.5 text-[10px] font-mono border-t border-blue-900/30 pt-1.5 mt-1">
                <span className="shrink-0 mt-px text-blue-400">▶</span>
                <span className="leading-relaxed break-all text-gray-200/95 flex-1">
                  {streamingText.slice(-320)}
                  <span
                    className="inline-block w-[5px] h-[11px] bg-blue-400 ml-0.5 align-text-bottom rounded-sm"
                    style={{ animation: 'blink 0.7s step-end infinite' }}
                  />
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Blink keyframe via inline style tag */}
      <style>{`
        @keyframes blink { 0%,100%{opacity:1} 50%{opacity:0} }
      `}</style>
    </div>
  )
}

// ── Agent Detail Modal ────────────────────────────────────────────────────────
function AgentDetailModal({ open, onClose, nodeId, agentType, data, liveOutput, streamingText }) {
  if (!open) return null
  const icon  = AGENT_ICONS[agentType]  || '🤖'
  const label = AGENT_LABELS[agentType] || agentType
  const desc  = AGENT_DESCRIPTIONS[agentType] || ''
  const status = data?.status || 'pending'

  return (
    <Modal open onClose={onClose} title={`${icon} ${label} — ${nodeId}`} width="max-w-2xl">
      <div className="space-y-4 overflow-y-auto max-h-[75vh]">
        {/* Agent info */}
        <div className="bg-gray-800/50 rounded-xl p-3">
          <div className="text-xs text-gray-400 mb-1">{desc}</div>
          <div className="flex flex-wrap gap-3 text-xs">
            <span>Status: <Badge status={status} /></span>
            {data?.model_used && (
              <span className="text-purple-300 font-mono">
                {data.model_used.split('/').pop()}
              </span>
            )}
            {data?.cost_usd > 0 && <span className="text-yellow-400">{fmtCost(data.cost_usd)}</span>}
            {data?.confidence != null && (
              <span className={data.confidence >= 0.75 ? 'text-green-400' : data.confidence >= 0.5 ? 'text-yellow-400' : 'text-red-400'}>
                {Math.round(data.confidence * 100)}% conf
              </span>
            )}
            {(data?.tokens_in > 0 || data?.tokens_out > 0) && (
              <span className="text-gray-400">
                In: <span className="text-blue-400">{fmtTokens(data.tokens_in)}</span>
                {' / '}
                Out: <span className="text-purple-400">{fmtTokens(data.tokens_out)}</span>
              </span>
            )}
            {data?.duration_ms && (
              <span className="text-gray-500">
                {data.duration_ms < 1000 ? `${data.duration_ms}ms` : `${(data.duration_ms / 1000).toFixed(1)}s`}
              </span>
            )}
          </div>
        </div>

        {/* Tools used */}
        {data?.tools_used?.length > 0 && (
          <div>
            <div className="text-[10px] text-gray-500 uppercase tracking-wider mb-1 font-semibold">Tools Used</div>
            <div className="flex flex-wrap gap-1">
              {data.tools_used.map(t => (
                <span key={t} className="text-[10px] bg-blue-900/30 border border-blue-800/40 text-blue-300 rounded px-1.5 py-0.5">
                  {t}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Verification judge pattern */}
        {(data?._prosecutor_issues != null || data?._judge_verdict) && (
          <div className="bg-orange-900/10 border border-orange-800/30 rounded-xl p-3">
            <div className="text-[10px] text-orange-400 uppercase tracking-wider mb-1.5 font-semibold">⚖ Verification Audit</div>
            <div className="flex items-center gap-4 text-xs mb-2">
              {data._prosecutor_issues != null && (
                <span className="text-orange-300">{data._prosecutor_issues} fault{data._prosecutor_issues !== 1 ? 's' : ''} reviewed</span>
              )}
              {data._judge_verdict && (
                <span className={data._judge_verdict === 'PASS' ? 'text-green-400 font-bold' : 'text-red-400 font-bold'}>
                  Judge: {data._judge_verdict}
                </span>
              )}
            </div>
            {data._prosecutor_faults?.length > 0 && (
              <div className="space-y-1 max-h-32 overflow-y-auto">
                {data._prosecutor_faults.map((f, i) => (
                  <div key={i} className="text-[10px] text-orange-300/80 leading-relaxed">{f}</div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Delta analysis */}
        {data?.delta_analysis && (
          <div className="bg-purple-900/10 border border-purple-800/20 rounded-xl p-3">
            <div className="text-[10px] text-purple-400 uppercase tracking-wider mb-1 font-semibold">Learning Delta</div>
            <p className="text-xs text-gray-300">{data.delta_analysis.summary}</p>
            <div className="flex gap-3 mt-1 text-[10px]">
              <span className={data.delta_vs_history === 'better' ? 'text-green-400' : data.delta_vs_history === 'worse' ? 'text-red-400' : 'text-gray-500'}>
                vs history: {data.delta_vs_history || 'n/a'}
              </span>
              {data.delta_trend && <span className="text-gray-600">trend: {data.delta_trend}</span>}
            </div>
          </div>
        )}

        {/* Error */}
        {data?.error && (
          <div className="bg-red-900/20 border border-red-800/40 rounded-xl p-3">
            <div className="text-[10px] text-red-400 uppercase tracking-wider mb-1 font-semibold">Error</div>
            <pre className="text-xs text-red-300 font-mono whitespace-pre-wrap leading-relaxed">{data.error.slice(0, 600)}</pre>
          </div>
        )}

        {/* Full live output log */}
        {((liveOutput && liveOutput.length > 0) || streamingText) && (
          <div>
            <div className="text-[10px] text-gray-500 uppercase tracking-wider mb-1.5 font-semibold">
              Full Execution Log
            </div>
            <div className="bg-gray-950 border border-gray-800 rounded-xl p-3 max-h-64 overflow-y-auto space-y-1.5">
              {(liveOutput || []).map((entry, i) => (
                <LiveLine key={i} entry={entry} isLatest={false} />
              ))}
              {streamingText && (
                <div className="text-[10px] font-mono text-gray-200/80 border-t border-blue-900/30 pt-1.5 mt-1 leading-relaxed whitespace-pre-wrap">
                  {streamingText}
                  <span className="inline-block w-[5px] h-[10px] bg-blue-400 ml-0.5 align-text-bottom rounded-sm animate-pulse" />
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}

// ── Agent card ────────────────────────────────────────────────────────────────
function AgentCard({ nodeId, agentType, data, isCurrent, liveOutput, streamingText }) {
  const icon   = AGENT_ICONS[agentType] || '🤖'
  const label  = AGENT_LABELS[agentType] || agentType
  const status = data?.status || 'pending'

  // Keep the live panel visible for 12s after the agent completes
  const [showAfterComplete, setShowAfterComplete] = useState(false)
  const [showDetail, setShowDetail] = useState(false)

  useEffect(() => {
    if (status === 'success' || status === 'failed') {
      setShowAfterComplete(true)
      const t = setTimeout(() => setShowAfterComplete(false), 12_000)
      return () => clearTimeout(t)
    }
  }, [status])

  const borderMap = {
    pending: 'border-gray-700/50 bg-gray-800/20',
    running: 'border-blue-500  bg-blue-900/20',
    success: 'border-green-500 bg-green-900/10',
    failed:  'border-red-500   bg-red-900/10',
    skipped: 'border-dashed border-gray-600/60 bg-gray-800/10 opacity-50',
  }

  const isRunning   = isCurrent && status === 'running'
  const hasLive     = isRunning || showAfterComplete
  const hasLiveData = (liveOutput && liveOutput.length > 0) || !!streamingText
  const isClickable = status !== 'pending'

  return (
    <>
      <div
        className={`relative border-2 rounded-xl p-4 transition-all duration-300
          ${borderMap[status] ?? borderMap.pending}
          ${isCurrent ? 'ring-2 ring-blue-400/40 shadow-lg shadow-blue-500/10' : ''}
          ${isClickable ? 'cursor-pointer hover:border-opacity-80' : ''}`}
        onClick={isClickable ? () => setShowDetail(true) : undefined}
        title={isClickable ? 'Click for details' : undefined}
      >
        {/* Running pulse dot */}
        {isRunning && (
          <span className="absolute -top-1 -right-1 flex h-3 w-3">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-3 w-3 bg-blue-400" />
          </span>
        )}

        {/* Recently completed: subtle "click for details" badge */}
        {showAfterComplete && !isRunning && (
          <span className="absolute -top-1 -right-1 text-[9px] bg-gray-700 text-gray-400 rounded px-1 py-0.5 border border-gray-600">
            details
          </span>
        )}

        {/* Header */}
        <div className="flex items-start gap-2 mb-2">
          <span className="text-xl flex-shrink-0">{icon}</span>
          <div className="flex-1 min-w-0">
            <div className="text-xs font-semibold text-white leading-tight">{label}</div>
            <div className="text-[10px] text-gray-600 font-mono">{nodeId}</div>
          </div>
          <div className="flex-shrink-0 mt-0.5 flex items-center gap-1">
            {isClickable && (
              <span className="text-[9px] text-gray-600 opacity-0 group-hover:opacity-100">↗</span>
            )}
            {status === 'running' && <Spinner size="sm" />}
            {status === 'success' && <span className="text-green-400 text-sm">✓</span>}
            {status === 'failed'  && <span className="text-red-400   text-sm">✗</span>}
            {status === 'pending' && <span className="text-gray-700  text-sm">○</span>}
            {status === 'skipped' && (
              <span className="text-gray-500 text-sm" title="Skipped — edge condition not met">⊘</span>
            )}
          </div>
        </div>

        {/* Pre-flight estimate (only while running, before first token) */}
        {isRunning && data?.tokens_in_estimate > 0 && !streamingText && (
          <div className="mb-2 text-[10px] text-gray-500 leading-relaxed">
            <span className="text-gray-600">Model: </span>
            <span className="text-purple-300">{(data.model_estimate || '').split('/').pop()}</span>
            <span className="text-gray-600 ml-2">
              ~{(data.tokens_in_estimate || 0).toLocaleString()} tkn in
            </span>
            <span className="text-yellow-500 ml-2">
              est. ${(data.input_cost_estimate || 0).toFixed(5)}
            </span>
          </div>
        )}

        {/* Metrics row (after non-pending) */}
        {data && status !== 'pending' && (
          <div className="space-y-0.5 mt-1">
            {data.model_used && (
              <div className="text-[10px] text-gray-500 truncate">
                {data.model_used.split('/').pop()}
              </div>
            )}
            {data.cost_usd > 0 && (
              <div className="text-[10px] text-yellow-500">{fmtCost(data.cost_usd)}</div>
            )}
            {data.confidence != null && (
              <div className={`text-[10px] font-semibold ${
                data.confidence >= 0.75 ? 'text-green-400'
                  : data.confidence >= 0.5 ? 'text-yellow-400'
                  : 'text-red-400'
              }`}>
                {(data.confidence * 100).toFixed(0)}% conf.
              </div>
            )}
            {(data.tokens_in > 0 || data.tokens_out > 0) && (
              <div className="text-[10px] text-gray-600">
                <span className="text-blue-400">{fmtTokens(data.tokens_in)}</span>
                {' / '}
                <span className="text-purple-400">{fmtTokens(data.tokens_out)}</span>
              </div>
            )}
            {data._prosecutor_issues != null && (
              <div className="text-[10px] text-orange-400">
                ⚖ {data._prosecutor_issues} fault{data._prosecutor_issues !== 1 ? 's' : ''} reviewed
              </div>
            )}
            {data._judge_verdict && (
              <div className={`text-[10px] font-semibold ${
                data._judge_verdict === 'PASS' ? 'text-green-400' : 'text-red-400'
              }`}>
                Judge: {data._judge_verdict}
              </div>
            )}
            {data.delta_vs_history && data.delta_vs_history !== 'no_history' && (
              <div className={`text-[10px] ${
                data.delta_vs_history === 'better' ? 'text-green-400'
                  : data.delta_vs_history === 'worse' ? 'text-red-400'
                  : 'text-gray-400'
              }`}>
                Δ {data.delta_vs_history}
              </div>
            )}
            {data.consensus !== undefined && (
              <div className={`text-[10px] font-semibold ${
                data.consensus ? 'text-green-400' : 'text-yellow-400'
              }`}>
                {data.consensus ? '🤝 Consensus' : '⚠️ Diverged'}
                {data.agreement_score != null && ` (${(data.agreement_score * 100).toFixed(0)}%)`}
              </div>
            )}
            {/* Skipped reason label */}
        {status === 'skipped' && (
          <div className="mt-1 text-[9px] text-gray-600 italic text-center">
            skipped — condition not met
          </div>
        )}
          </div>
        )}

        {/* Live output panel */}
        {hasLive && hasLiveData && (
          <div onClick={e => e.stopPropagation()}>
            <LiveOutputPanel entries={liveOutput || []} streamingText={streamingText} />
          </div>
        )}

        {/* Streaming indicator when running but no live data yet */}
        {isRunning && !hasLiveData && (
          <div className="mt-2 flex items-center gap-1.5 text-[10px] text-gray-600">
            <span className="animate-pulse">⬤</span>
            <span className="italic">Awaiting first event…</span>
          </div>
        )}
      </div>

      {/* Detail modal */}
      <AgentDetailModal
        open={showDetail}
        onClose={() => setShowDetail(false)}
        nodeId={nodeId}
        agentType={agentType}
        data={data}
        liveOutput={liveOutput}
        streamingText={streamingText}
      />
    </>
  )
}

// ── NodePipeline ──────────────────────────────────────────────────────────────
export default function NodePipeline({
  nodes,
  agents,
  agentRuns = [],
  currentNode,
  isRunning,
  liveOutputs = {},
  streamingTexts = {},   // ← NEW: nodeId → accumulated streaming string
}) {
  const agentRunsMap = {}
  ;(agentRuns || []).forEach(r => {
    if (r?.node_id) agentRunsMap[r.node_id] = r
  })

  const colClass =
    nodes.length <= 3 ? 'grid-cols-3'
    : nodes.length <= 4 ? 'grid-cols-4'
    : nodes.length <= 6 ? 'grid-cols-2 lg:grid-cols-3 xl:grid-cols-6'
    : 'grid-cols-2 lg:grid-cols-4'

  return (
    <div>
      <div className={`grid gap-3 ${colClass}`}>
        {nodes.map(({ id, agent }) => {
          const data = agents[id] || agentRunsMap[id] || null
          return (
            <AgentCard
              key={id}
              nodeId={id}
              agentType={agent}
              data={data}
              isCurrent={currentNode === id && isRunning}
              liveOutput={liveOutputs[id] || []}
              streamingText={streamingTexts[id] || ''}
            />
          )
        })}
      </div>

      {isRunning && currentNode && (
        <div className="mt-3 text-center text-xs text-blue-400 animate-pulse">
          ● Running:{' '}
          {AGENT_LABELS[nodes.find(n => n.id === currentNode)?.agent] || currentNode}
        </div>
      )}
    </div>
  )
}