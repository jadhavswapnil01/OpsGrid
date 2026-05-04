// frontend/src/components/workflow/NodePipeline.jsx
import { useEffect, useState, useCallback, useRef } from 'react'
import {
  ReactFlow, Background, Controls, useNodesState, useEdgesState,
  Handle, Position, MarkerType, Panel, BackgroundVariant,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { motion, AnimatePresence } from 'framer-motion'
import { Spinner, Modal, Badge, cn } from '../ui'
import { fmtCost, fmtTokens, AGENT_ICONS, AGENT_LABELS, AGENT_DESCRIPTIONS } from '../../utils/helpers'
import { useTheme } from '../../contexts/ThemeContext'

// ── Status config ──────────────────────────────────────────────────────────────
const STATUS_CFG = {
  pending: { border: '#1E2A3A', bg: 'rgba(30,42,58,0.4)',  text: '#64748B', icon: '○' },
  running: { border: '#10E580', bg: 'rgba(16,229,128,0.08)', text: '#10E580', icon: '●' },
  success: { border: '#10E580', bg: 'rgba(16,229,128,0.06)', text: '#10E580', icon: '✓' },
  failed:  { border: '#FF4757', bg: 'rgba(255,71,87,0.08)',  text: '#FF4757', icon: '✗' },
  skipped: { border: '#334155', bg: 'rgba(51,65,85,0.3)',    text: '#475569', icon: '⊘' },
}

// ── Live output mini-panel ─────────────────────────────────────────────────────
function LiveOutputMini({ nodeId, liveOutputs, streamingTexts }) {
  const entries = liveOutputs[nodeId] || []
  const streaming = streamingTexts[nodeId] || ''
  const ref = useRef(null)

  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight
  }, [entries.length, streaming])

  if (!entries.length && !streaming) return null

  return (
    <div className="mt-2 pt-2 border-t border-[rgba(255,255,255,0.06)]">
      <div className="flex items-center gap-1 mb-1">
        <span className="relative flex h-1.5 w-1.5">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-success opacity-75" />
          <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-success" />
        </span>
        <span className="text-[9px] text-success uppercase tracking-widest font-bold">Live</span>
      </div>
      <div ref={ref} className="max-h-28 overflow-y-auto space-y-0.5 text-[9px] font-mono leading-relaxed">
        {entries.slice(-6).map((entry, i) => {
          const text = typeof entry === 'string' ? entry : (entry.preview || '')
          const isTool = typeof entry === 'object' && (entry.type === 'tool' || entry.type === 'tool_calling')
          return (
            <div key={i} className={cn('truncate', isTool ? 'text-accent' : 'text-[rgb(var(--text-muted))]')}>
              {isTool ? `⟳ ${entry.tool}` : text.slice(0, 60)}
            </div>
          )
        })}
        {streaming && (
          <div className="text-success/80 break-all">
            {streaming.slice(-80)}
            <span className="animate-typingCursor">█</span>
          </div>
        )}
      </div>
    </div>
  )
}

// ── Pipeline Agent Node ────────────────────────────────────────────────────────
function PipelineNode({ data }) {
  const { status, agentType, nodeId, agentData, isActive, liveOutputs, streamingTexts } = data
  const cfg = STATUS_CFG[status] || STATUS_CFG.pending
  const [showDetail, setShowDetail] = useState(false)
  const hasLive = (liveOutputs[nodeId]?.length > 0 || !!streamingTexts[nodeId]) && (isActive || status === 'success')
  const isClickable = status !== 'pending'

  return (
    <>
      <div
        className={cn('relative rounded-2xl transition-all duration-300 min-w-[160px] max-w-[200px]', isClickable && 'cursor-pointer hover:-translate-y-0.5')}
        style={{
          border: `2px solid ${cfg.border}`,
          background: cfg.bg,
          boxShadow: isActive ? `0 0 20px ${cfg.border}40, 0 0 40px ${cfg.border}15` : undefined,
        }}
        onClick={isClickable ? () => setShowDetail(true) : undefined}
      >
        {/* Handles */}
        <Handle type="target" position={Position.Left}
          className="!w-2 !h-2 !-left-1 !border !border-[rgb(var(--bg-card))]"
          style={{ background: cfg.border }} />
        <Handle type="source" position={Position.Right}
          className="!w-2 !h-2 !-right-1 !border !border-[rgb(var(--bg-card))]"
          style={{ background: cfg.border }} />

        {/* Running pulse border */}
        {isActive && (
          <div className="absolute -inset-0.5 rounded-2xl animate-pulse pointer-events-none"
            style={{ background: `linear-gradient(90deg, ${cfg.border}00, ${cfg.border}40, ${cfg.border}00)` }} />
        )}

        {/* Header bar */}
        <div className="h-1.5 rounded-t-2xl" style={{ background: cfg.border, opacity: isActive ? 1 : 0.5 }} />

        <div className="p-3">
          <div className="flex items-start gap-2 mb-1.5">
            <span className="text-base flex-shrink-0">{AGENT_ICONS[agentType] || '🤖'}</span>
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-bold text-[rgb(var(--text-primary))] leading-tight truncate">
                {AGENT_LABELS[agentType] || agentType}
              </p>
              <p className="text-[9px] text-[rgb(var(--text-muted))] font-mono">{nodeId}</p>
            </div>
            <div className="flex-shrink-0">
              {status === 'running' ? (
                <Spinner size="sm" color="text-success" />
              ) : (
                <span className="text-xs font-bold" style={{ color: cfg.text }}>{cfg.icon}</span>
              )}
            </div>
          </div>

          {/* Metrics */}
          {agentData && status !== 'pending' && (
            <div className="space-y-0.5">
              {agentData.model_used && (
                <p className="text-[9px] text-[rgb(var(--text-muted))] font-mono truncate">
                  {agentData.model_used.split('/').pop()}
                </p>
              )}
              {agentData.cost_usd > 0 && (
                <p className="text-[9px] text-warning font-mono">{fmtCost(agentData.cost_usd)}</p>
              )}
              {agentData.confidence != null && (
                <p className={cn('text-[9px] font-bold', agentData.confidence >= 0.75 ? 'text-success' : agentData.confidence >= 0.5 ? 'text-warning' : 'text-danger')}>
                  {Math.round(agentData.confidence * 100)}% conf
                </p>
              )}
            </div>
          )}

          {/* Live output */}
          {hasLive && (
            <LiveOutputMini nodeId={nodeId} liveOutputs={liveOutputs} streamingTexts={streamingTexts} />
          )}
        </div>
      </div>

      {/* Detail modal */}
      <AgentDetailModal
        open={showDetail}
        onClose={() => setShowDetail(false)}
        nodeId={nodeId}
        agentType={agentType}
        data={agentData}
        status={status}
      />
    </>
  )
}

// ── Agent Detail Modal ────────────────────────────────────────────────────────
function AgentDetailModal({ open, onClose, nodeId, agentType, data, status }) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`${AGENT_ICONS[agentType] || '🤖'} ${AGENT_LABELS[agentType] || agentType}`}
      subtitle={nodeId}
      width="max-w-lg"
    >
      {data ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 text-xs">
            {[
              ['Status', <Badge status={status} />],
              ['Model', data.model_used ? <span className="font-mono text-primary-400">{data.model_used.split('/').pop()}</span> : '—'],
              ['Cost', data.cost_usd > 0 ? <span className="text-warning font-mono">{fmtCost(data.cost_usd)}</span> : '—'],
              ['Confidence', data.confidence != null ? <span className={data.confidence >= 0.75 ? 'text-success font-bold' : 'text-warning font-bold'}>{Math.round(data.confidence * 100)}%</span> : '—'],
              ['Tokens In', data.tokens_in > 0 ? <span className="text-accent font-mono">{fmtTokens(data.tokens_in)}</span> : '—'],
              ['Tokens Out', data.tokens_out > 0 ? <span className="text-primary-400 font-mono">{fmtTokens(data.tokens_out)}</span> : '—'],
              ['Duration', data.duration_ms ? <span>{data.duration_ms < 1000 ? `${data.duration_ms}ms` : `${(data.duration_ms/1000).toFixed(1)}s`}</span> : '—'],
              ['Judge', data._judge_verdict ? <span className={data._judge_verdict === 'PASS' ? 'text-success font-bold' : 'text-danger font-bold'}>{data._judge_verdict}</span> : '—'],
            ].map(([label, val]) => (
              <div key={label} className="surface-card rounded-xl p-3">
                <p className="text-[rgb(var(--text-muted))] mb-1">{label}</p>
                <div>{val}</div>
              </div>
            ))}
          </div>

          {data.tools_used?.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-[rgb(var(--text-secondary))] mb-2">Tools Used</p>
              <div className="flex flex-wrap gap-1.5">
                {data.tools_used.map(t => (
                  <span key={t} className="px-2.5 py-1 bg-primary-500/10 text-primary-400 border border-primary-500/20 rounded-lg text-[11px] font-mono">{t}</span>
                ))}
              </div>
            </div>
          )}

          {data.error && (
            <div className="p-3 bg-danger/8 border border-danger/25 rounded-xl">
              <p className="text-xs font-semibold text-danger mb-1">Error</p>
              <p className="text-xs text-[rgb(var(--text-secondary))] font-mono leading-relaxed">{data.error.slice(0,400)}</p>
            </div>
          )}

          {data._prosecutor_faults?.length > 0 && (
            <div className="p-3 bg-warning/8 border border-warning/25 rounded-xl">
              <p className="text-xs font-semibold text-warning mb-1.5">⚖ Prosecutor Findings ({data._prosecutor_faults.length})</p>
              <div className="space-y-1 max-h-32 overflow-y-auto">
                {data._prosecutor_faults.map((f, i) => <p key={i} className="text-[11px] text-[rgb(var(--text-secondary))] leading-relaxed">{f}</p>)}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="text-center py-8 text-sm text-[rgb(var(--text-muted))]">No data available</div>
      )}
    </Modal>
  )
}

const nodeTypes = { pipelineNode: PipelineNode }

// ── NodePipeline ──────────────────────────────────────────────────────────────
export default function NodePipeline({
  nodes: dagNodes,
  agents,
  agentRuns = [],
  currentNode,
  isRunning,
  liveOutputs = {},
  streamingTexts = {},
}) {
  const { isDark } = useTheme()
  const [rfNodes, setRfNodes, onNodesChange] = useNodesState([])
  const [rfEdges, setRfEdges, onEdgesChange] = useEdgesState([])

  const buildAgentMap = useCallback(() => {
    const map = {}
    ;(agentRuns || []).forEach(r => { if (r?.node_id) map[r.node_id] = r })
    return map
  }, [agentRuns])

  useEffect(() => {
    if (!dagNodes?.length) return
    const agentRunsMap = buildAgentMap()
    const spacing = 240
    const perRow = Math.min(dagNodes.length, 4)

    const newNodes = dagNodes.map((n, i) => {
      const data = agents[n.id] || agentRunsMap[n.id] || null
      const status = data?.status === 'success' ? 'success'
        : data?.status === 'failed'  ? 'failed'
        : data?.status === 'running' ? 'running'
        : data?.status === 'skipped' ? 'skipped'
        : 'pending'

      const isActive = isRunning && (currentNode === n.id || status === 'running')
      const col = i % perRow
      const row = Math.floor(i / perRow)

      return {
        id: n.id,
        type: 'pipelineNode',
        position: { x: col * spacing, y: row * 220 },
        data: {
          status, agentType: n.agent, nodeId: n.id,
          agentData: data, isActive, liveOutputs, streamingTexts,
        },
        draggable: false,
      }
    })

    // Build linear edges (node i → node i+1)
    const newEdges = dagNodes.slice(0, -1).map((n, i) => {
      const next = dagNodes[i + 1]
      const isFlow = isRunning && (currentNode === next.id || agents[next.id]?.status === 'running')
      const fromStatus = agents[n.id]?.status || 'pending'
      const color = fromStatus === 'success' ? '#10E580'
        : fromStatus === 'failed' ? '#FF4757'
        : isFlow ? '#6C63FF' : '#1E2A3A'
      return {
        id: `e-${n.id}-${next.id}`,
        source: n.id, target: next.id,
        animated: isFlow,
        markerEnd: { type: MarkerType.ArrowClosed, width: 12, height: 12, color },
        style: { stroke: color, strokeWidth: isFlow ? 2.5 : 1.5, opacity: fromStatus === 'pending' ? 0.35 : 1 },
      }
    })

    setRfNodes(newNodes)
    setRfEdges(newEdges)
  }, [dagNodes, agents, agentRuns, currentNode, isRunning, liveOutputs, streamingTexts, buildAgentMap])

  if (!dagNodes?.length) return null

  return (
    <div style={{ height: Math.ceil(dagNodes.length / 4) * 220 + 60 }} className="w-full rounded-2xl overflow-hidden border border-[rgb(var(--border))]">
      <ReactFlow
        nodes={rfNodes}
        edges={rfEdges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        nodeTypes={nodeTypes}
        fitView
        fitViewOptions={{ padding: 0.15 }}
        nodesDraggable={false}
        nodesConnectable={false}
        panOnDrag={false}
        zoomOnScroll={false}
        zoomOnDoubleClick={false}
        elementsSelectable={false}
        proOptions={{ hideAttribution: true }}
      >
        <Background
          variant={BackgroundVariant.Dots}
          gap={20}
          size={1}
          color={isDark ? 'rgba(108,99,255,0.1)' : 'rgba(108,99,255,0.15)'}
        />
      </ReactFlow>

      {isRunning && currentNode && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 px-4 py-1.5 glass rounded-full text-xs font-medium text-[rgb(var(--text-secondary))] flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-success animate-pulse" />
          Running: {AGENT_LABELS[dagNodes.find(n => n.id === currentNode)?.agent] || currentNode}
        </div>
      )}
    </div>
  )
}