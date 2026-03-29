// frontend/src/pages/client/WorkflowBuilder.jsx
// ================================================
// Visual workflow DAG builder. Create / edit / delete workflow definitions.
// Saves DAG JSON files to the server via PUT /api/v1/config/dag/{name}.
//
// Each workflow is a list of ordered nodes (agents) with:
//   - id (snake_case)  - agent type  - display name  - tools[]  - prompt_file
// Edges are auto-generated in chain order with optional condition overrides.

import { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext'
import {
  Card, Button, Input, Textarea, Select, Alert, Spinner,
  EmptyState, Modal, TabGroup, Toggle, Badge
} from '../../components/ui'
import { AGENT_ICONS, AGENT_LABELS } from '../../utils/helpers'

// ── Constants ─────────────────────────────────────────────────────────────────

const AGENT_TYPES = [
  'research_agent', 'reasoning_agent', 'drafting_agent',
  'verification_agent', 'execution_agent', 'memory_agent',
]

const INDUSTRIES = ['saas', 'retail', 'healthcare', 'finance', 'logistics', 'general']

const TRIGGER_TYPES = ['manual', 'scheduled', 'webhook']

const EDGE_CONDITIONS = [
  { value: 'null',                   label: 'Always run (no condition)' },
  { value: 'not output.escalate',    label: 'Only if NOT escalated' },
  { value: 'output.escalate',        label: 'Only if escalated' },
  { value: 'output.passed',          label: 'Only if verification passed' },
  { value: 'not output.passed',      label: 'Only if verification failed' },
  { value: 'output.success',         label: 'Only if previous succeeded' },
]

// Default node template
const defaultNode = (idx) => ({
  id: `node_${idx}`,
  agent: 'research_agent',
  name: 'New Node',
  description: '',
  prompt_file: '',
  tools: [],
  depends_on: [],
  timeout_seconds: 90,
  retry_on_failure: false,
  max_retries: 1,
})

// Default DAG template
const blankDAG = (name, industry) => ({
  _meta: {
    workflow_id: name,
    name: name.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()),
    industry,
    version: '1.0.0',
    description: '',
    trigger_types: ['manual'],
    schedule_cron: '',
    estimated_duration_minutes: 5,
  },
  nodes: [
    { id: 'research',     agent: 'research_agent',     name: 'Pull Data',       description: 'Gather all relevant data', prompt_file: '', tools: [], timeout_seconds: 90 },
    { id: 'reasoning',    agent: 'reasoning_agent',    name: 'Analyse & Score', description: 'Apply business rules',      prompt_file: '', tools: [], timeout_seconds: 90, depends_on: ['research'] },
    { id: 'drafting',     agent: 'drafting_agent',     name: 'Draft Comms',     description: 'Write communications',      prompt_file: '', tools: ['get_communication_history'], timeout_seconds: 120, depends_on: ['reasoning'] },
    { id: 'verification', agent: 'verification_agent', name: 'Verify Drafts',   description: 'Quality check',             prompt_file: '', tools: ['get_communication_history'], timeout_seconds: 60,  depends_on: ['research', 'reasoning', 'drafting'] },
    { id: 'execution',    agent: 'execution_agent',    name: 'Execute Actions', description: 'Fire approved actions',      prompt_file: '', tools: ['db_write_outcome'], timeout_seconds: 60, depends_on: ['verification'] },
    { id: 'memory',       agent: 'memory_agent',       name: 'Update Memory',   description: 'Store patterns',            prompt_file: '', tools: ['db_update_pattern'], timeout_seconds: 30, depends_on: ['execution'] },
  ],
  edges: [
    { from: 'research',     to: 'reasoning',    condition: null },
    { from: 'reasoning',    to: 'drafting',     condition: 'not output.escalate' },
    { from: 'drafting',     to: 'verification', condition: null },
    { from: 'verification', to: 'execution',    condition: 'output.passed' },
    { from: 'execution',    to: 'memory',       condition: null },
  ],
  escalation_config: { sla_hours: 4, resume_after_decision: true },
})

// ── Node Editor Modal ──────────────────────────────────────────────────────────
function NodeEditorModal({ node, allTools, promptFiles, open, onClose, onSave }) {
  const [form, setForm] = useState({ ...node })
  const set = (k, v) => setForm(p => ({ ...p, [k]: v }))

  const toggleTool = (toolName) => {
    const cur = form.tools || []
    set('tools', cur.includes(toolName) ? cur.filter(t => t !== toolName) : [...cur, toolName])
  }

  if (!open) return null

  const groupedTools = {
    'Local Dev': allTools.filter(t => t.type === 'local_dev'),
    'Utility':   allTools.filter(t => t.type === 'utility'),
    'Custom':    allTools.filter(t => t.type === 'custom_rest'),
  }

  return (
    <Modal open onClose={onClose} title={`Configure Node: ${form.id}`} width="max-w-2xl">
      <div className="space-y-4 overflow-y-auto max-h-[70vh]">
        {/* Basic info */}
        <div className="grid grid-cols-2 gap-3">
          <Input label="Node ID (snake_case)" value={form.id} onChange={e => set('id', e.target.value.replace(/\s/g, '_').toLowerCase())} />
          <Select
            label="Agent Type"
            value={form.agent}
            onChange={e => set('agent', e.target.value)}
            options={AGENT_TYPES.map(a => ({ value: a, label: `${AGENT_ICONS[a] || '🤖'} ${AGENT_LABELS[a] || a}` }))}
          />
        </div>
        <Input label="Display Name" value={form.name} onChange={e => set('name', e.target.value)} />
        <Textarea label="Description" value={form.description || ''} onChange={e => set('description', e.target.value)} rows={2} />

        {/* Prompt file */}
        <div>
          <label className="block text-xs text-gray-400 mb-1">Prompt File</label>
          {promptFiles.length > 0 ? (
            <select
              value={form.prompt_file || ''}
              onChange={e => set('prompt_file', e.target.value)}
              className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:ring-1 focus:ring-blue-500"
            >
              <option value="">— no prompt file (use default) —</option>
              {promptFiles.map(f => (
                <option key={f.path} value={f.path}>{f.path}</option>
              ))}
            </select>
          ) : (
            <Input
              value={form.prompt_file || ''}
              onChange={e => set('prompt_file', e.target.value)}
              placeholder="e.g. saas/research_churn.txt"
              hint="Relative to workflows/prompts/"
            />
          )}
        </div>

        {/* Tools */}
        <div>
          <label className="block text-xs text-gray-400 mb-2">Tools Assigned to this Agent</label>
          {Object.entries(groupedTools).map(([group, tools]) =>
            tools.length === 0 ? null : (
              <div key={group} className="mb-3">
                <div className="text-[10px] text-gray-600 uppercase tracking-wider mb-1">{group}</div>
                <div className="flex flex-wrap gap-2">
                  {tools.map(t => {
                    const on = (form.tools || []).includes(t.name)
                    return (
                      <button
                        key={t.name}
                        onClick={() => toggleTool(t.name)}
                        title={t.description}
                        className={`px-2.5 py-1 rounded-lg text-xs border transition-colors ${
                          on
                            ? 'bg-blue-600 border-blue-500 text-white'
                            : 'bg-gray-800 border-gray-700 text-gray-400 hover:border-gray-600 hover:text-white'
                        }`}
                      >
                        {t.name}
                      </button>
                    )
                  })}
                </div>
              </div>
            )
          )}
          {allTools.length === 0 && (
            <p className="text-xs text-gray-600">No tools loaded — check /api/v1/tools/available</p>
          )}
        </div>

        {/* Advanced */}
        <div className="grid grid-cols-2 gap-3">
          <Input
            label="Timeout (seconds)"
            type="number"
            value={form.timeout_seconds || 90}
            onChange={e => set('timeout_seconds', parseInt(e.target.value))}
          />
          <div className="flex items-end pb-1">
            <Toggle
              checked={!!form.retry_on_failure}
              onChange={v => set('retry_on_failure', v)}
              label="Retry on failure"
            />
          </div>
        </div>

        <div className="flex gap-2 pt-2">
          <Button variant="success" className="flex-1" onClick={() => { onSave(form); onClose() }}>
            ✓ Save Node
          </Button>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
        </div>
      </div>
    </Modal>
  )
}

// ── Edge Editor Modal ──────────────────────────────────────────────────────────
function EdgeEditorModal({ edge, nodeIds, open, onClose, onSave }) {
  const [condition, setCondition] = useState(
    edge?.condition === null ? 'null' : edge?.condition || 'null'
  )
  if (!open || !edge) return null
  return (
    <Modal open onClose={onClose} title={`Edge: ${edge.from} → ${edge.to}`} width="max-w-sm">
      <div className="space-y-4">
        <Select
          label="Run Condition"
          value={condition}
          onChange={e => setCondition(e.target.value)}
          options={EDGE_CONDITIONS.map(c => ({ value: c.value, label: c.label }))}
        />
        <p className="text-xs text-gray-500">
          The <strong className="text-gray-300">{edge.to}</strong> node will run when this condition is true.
          Use simpleeval syntax for custom conditions.
        </p>
        <div className="flex gap-2">
          <Button variant="success" className="flex-1" onClick={() => {
            onSave({ ...edge, condition: condition === 'null' ? null : condition })
            onClose()
          }}>Save</Button>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
        </div>
      </div>
    </Modal>
  )
}

// ── Node Card (in the DAG view) ────────────────────────────────────────────────
function NodeCard({ node, index, total, onEdit, onDelete, onMoveUp, onMoveDown }) {
  const icon  = AGENT_ICONS[node.agent]  || '🤖'
  const label = AGENT_LABELS[node.agent] || node.agent
  return (
    <div className="relative flex items-start gap-3 bg-gray-800/50 border border-gray-700/60 rounded-xl p-4 group">
      {/* Connector line */}
      {index < total - 1 && (
        <div className="absolute left-1/2 -bottom-5 w-px h-5 bg-gray-600 z-10" />
      )}
      <div className="text-2xl flex-shrink-0 mt-0.5">{icon}</div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 mb-1">
          <span className="text-white text-sm font-semibold">{node.name}</span>
          <span className="text-gray-500 font-mono text-[10px] bg-gray-900 border border-gray-700 rounded px-1.5 py-0.5">{node.id}</span>
        </div>
        <div className="text-xs text-gray-500 mb-1">{label}</div>
        {node.description && <div className="text-xs text-gray-600">{node.description}</div>}
        {node.tools && node.tools.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {node.tools.map(t => (
              <span key={t} className="text-[10px] bg-blue-900/30 border border-blue-800/40 text-blue-300 rounded px-1.5 py-0.5">
                {t}
              </span>
            ))}
          </div>
        )}
        {node.prompt_file && (
          <div className="mt-1 text-[10px] text-purple-400 truncate">📄 {node.prompt_file}</div>
        )}
      </div>
      {/* Controls */}
      <div className="flex flex-col gap-1 opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0">
        <Button size="xs" variant="ghost" onClick={() => onEdit(node)}>✏️</Button>
        {index > 0 && <Button size="xs" variant="ghost" onClick={() => onMoveUp(index)}>↑</Button>}
        {index < total - 1 && <Button size="xs" variant="ghost" onClick={() => onMoveDown(index)}>↓</Button>}
        <Button size="xs" variant="danger" onClick={() => onDelete(index)}>✕</Button>
      </div>
    </div>
  )
}

// ── Create Workflow Modal ──────────────────────────────────────────────────────
function CreateWorkflowModal({ open, onClose, onCreated }) {
  const [name, setName]           = useState('')
  const [industry, setIndustry]   = useState('saas')
  const [template, setTemplate]   = useState('standard_6agent')

  const templates = [
    { value: 'standard_6agent', label: '6-Agent Standard (Research→Memory)' },
    { value: 'minimal_3agent',  label: '3-Agent Minimal (Research→Reasoning→Execution)' },
    { value: 'blank',           label: 'Blank (start from scratch)' },
  ]

  const create = () => {
    if (!name.trim()) return
    const safe = name.trim().replace(/\s+/g, '_').replace(/[^a-z0-9_]/gi, '').toLowerCase()
    let dag
    if (template === 'blank') {
      dag = { _meta: { workflow_id: safe, name: safe, industry, version: '1.0.0', description: '', trigger_types: ['manual'] }, nodes: [], edges: [] }
    } else if (template === 'minimal_3agent') {
      const d = blankDAG(safe, industry)
      d.nodes = d.nodes.slice(0, 1).concat(d.nodes.slice(1, 2)).concat(d.nodes.slice(4, 5))
      d.edges = [
        { from: 'research',  to: 'reasoning',  condition: null },
        { from: 'reasoning', to: 'execution',  condition: 'not output.escalate' },
      ]
      dag = d
    } else {
      dag = blankDAG(safe, industry)
    }
    onCreated(safe, dag)
    onClose()
  }

  return (
    <Modal open={open} onClose={onClose} title="➕ Create Workflow" width="max-w-md">
      <div className="space-y-4">
        <Input
          label="Workflow Name (snake_case)"
          value={name}
          onChange={e => setName(e.target.value.replace(/\s+/g, '_').toLowerCase())}
          placeholder="e.g. saas_churn_prevention"
          hint="This becomes the filename and workflow identifier"
        />
        <Select
          label="Industry"
          value={industry}
          onChange={e => setIndustry(e.target.value)}
          options={INDUSTRIES.map(i => ({ value: i, label: i.toUpperCase() }))}
        />
        <Select
          label="Starting Template"
          value={template}
          onChange={e => setTemplate(e.target.value)}
          options={templates}
        />
        <div className="flex gap-2 pt-2">
          <Button variant="success" className="flex-1" onClick={create} disabled={!name.trim()}>
            Create Workflow
          </Button>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
        </div>
      </div>
    </Modal>
  )
}

// ── Main WorkflowBuilder ───────────────────────────────────────────────────────
export default function WorkflowBuilder() {
  const navigate          = useNavigate()
  const { api }           = useAuth()
  const [workflows, setWorkflows] = useState([])
  const [selected, setSelected]   = useState(null)      // workflow name
  const [dag, setDag]             = useState(null)       // current DAG being edited
  const [allTools, setAllTools]   = useState([])
  const [promptFiles, setPromptFiles] = useState([])
  const [loading, setLoading]     = useState(true)
  const [saving, setSaving]       = useState(false)
  const [error, setError]         = useState('')
  const [success, setSuccess]     = useState('')
  const [tab, setTab]             = useState('nodes')    // nodes | edges | meta | json
  const [editingNode, setEditingNode] = useState(null)
  const [editingEdge, setEditingEdge] = useState(null)
  const [showCreate, setShowCreate]   = useState(false)
  const [rawJson, setRawJson]     = useState('')
  const [jsonErr, setJsonErr]     = useState('')

  const load = useCallback(async () => {
    try {
      const [wfs, tools, ptree] = await Promise.all([
        api.get('/config/workflows'),
        api.get('/tools/available').catch(() => ({ local_dev: [], utility: [], custom_rest: [] })),
        api.get('/config/prompt-tree').catch(() => ({ files: [] })),
      ])
      setWorkflows(Array.isArray(wfs) ? wfs : [])
      setAllTools([
        ...(tools.local_dev || []),
        ...(tools.utility || []),
        ...(tools.custom_rest || []),
      ])
      setPromptFiles(ptree.files || [])
      setError('')
    } catch (e) { setError(e.message) }
    finally { setLoading(false) }
  }, [api])

  useEffect(() => { load() }, [load])

  const selectWorkflow = async (name) => {
    try {
      const d = await api.get(`/config/dag/${name}`)
      setSelected(name)
      setDag(d)
      setRawJson(JSON.stringify(d, null, 2))
      setJsonErr('')
    } catch (e) { setError(e.message) }
  }

  const saveDAG = async () => {
    let finalDag = dag
    if (tab === 'json') {
      try { finalDag = JSON.parse(rawJson); setJsonErr('') }
      catch { setJsonErr('Invalid JSON — fix errors before saving'); return }
    }
    setSaving(true); setError(''); setSuccess('')
    try {
      await api.put(`/config/dag/${selected}`, { name: selected, dag: finalDag })
      setDag(finalDag)
      setSuccess('Workflow saved!')
      await load()
      setTimeout(() => setSuccess(''), 3000)
    } catch (e) { setError(e.message) }
    finally { setSaving(false) }
  }

  const createWorkflow = async (name, templateDag) => {
    try {
      await api.post('/config/dag', { name, dag: templateDag })
      await load()
      await selectWorkflow(name)
    } catch (e) { setError(e.message) }
  }

  const deleteWorkflow = async (name) => {
    if (!window.confirm(`Delete workflow "${name}"? This cannot be undone.`)) return
    try {
      await api.delete(`/config/dag/${name}`)
      if (selected === name) { setSelected(null); setDag(null) }
      await load()
    } catch (e) { setError(e.message) }
  }

  // Node operations
  const updateNode = (updated) => {
    setDag(d => ({ ...d, nodes: d.nodes.map(n => n.id === updated.id ? updated : n) }))
  }
  const addNode = () => {
    const idx = (dag?.nodes?.length || 0) + 1
    const n = defaultNode(idx)
    setDag(d => ({ ...d, nodes: [...(d.nodes || []), n] }))
    setEditingNode(n)
  }
  const deleteNode = (idx) => {
    setDag(d => {
      const nodes = [...d.nodes]
      const removed = nodes.splice(idx, 1)[0]
      // Remove edges referencing this node
      const edges = (d.edges || []).filter(e => e.from !== removed.id && e.to !== removed.id)
      return { ...d, nodes, edges }
    })
  }
  const moveNode = (idx, dir) => {
    setDag(d => {
      const nodes = [...d.nodes]
      const swap = idx + dir
      if (swap < 0 || swap >= nodes.length) return d
      ;[nodes[idx], nodes[swap]] = [nodes[swap], nodes[idx]]
      return { ...d, nodes }
    })
  }

  // Auto-generate edges from node order
  const autoEdges = () => {
    if (!dag?.nodes?.length) return
    const nodes = dag.nodes
    const edges = nodes.slice(0, -1).map((n, i) => {
      const next = nodes[i + 1]
      const existingEdge = (dag.edges || []).find(e => e.from === n.id && e.to === next.id)
      return existingEdge || { from: n.id, to: next.id, condition: null }
    })
    setDag(d => ({ ...d, edges }))
  }

  const updateEdge = (updated) => {
    setDag(d => ({
      ...d,
      edges: (d.edges || []).map(e =>
        e.from === updated.from && e.to === updated.to ? updated : e
      ),
    }))
  }

  const updateMeta = (key, val) => {
    setDag(d => ({ ...d, _meta: { ...(d._meta || {}), [key]: val } }))
  }

  const syncJson = () => setRawJson(JSON.stringify(dag, null, 2))

  if (loading) return <div className="flex items-center justify-center h-64"><Spinner size="lg" /></div>

  return (
    <div className="flex h-[calc(100vh-5rem)] gap-4">
      {/* Left sidebar — workflow list */}
      <div className="w-64 flex-shrink-0 flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-white">Workflows</h2>
          <Button size="xs" variant="success" onClick={() => setShowCreate(true)}>+ New</Button>
        </div>
        <div className="flex-1 overflow-y-auto space-y-1">
          {workflows.length === 0 && (
            <EmptyState icon="📋" title="No workflows" description="Create your first workflow" />
          )}
          {workflows.map(w => (
            <div
              key={w.name}
              onClick={() => selectWorkflow(w.name)}
              className={`flex items-center justify-between px-3 py-2 rounded-lg cursor-pointer transition-colors group ${
                selected === w.name
                  ? 'bg-blue-600 text-white'
                  : 'text-gray-400 hover:bg-gray-800 hover:text-white'
              }`}
            >
              <div className="min-w-0">
                <div className="text-xs font-medium truncate">{w.display_name || w.name}</div>
                <div className={`text-[10px] ${selected === w.name ? 'text-blue-200' : 'text-gray-600'}`}>
                  {w.industry}
                </div>
              </div>
              <button
                onClick={e => { e.stopPropagation(); deleteWorkflow(w.name) }}
                className={`opacity-0 group-hover:opacity-100 text-xs ml-1 flex-shrink-0 hover:text-red-400 transition-all ${
                  selected === w.name ? 'text-blue-200' : ''
                }`}
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Main editor area */}
      <div className="flex-1 min-w-0 flex flex-col gap-4 overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between flex-shrink-0">
          <div>
            <h1 className="text-xl font-bold text-white">
              {dag ? (dag._meta?.name || selected) : '⚡ Workflow Builder'}
            </h1>
            {dag && (
              <p className="text-gray-400 text-xs mt-0.5">
                {dag.nodes?.length || 0} nodes · {dag.edges?.length || 0} edges ·
                {' '}industry: {dag._meta?.industry || '—'}
              </p>
            )}
          </div>
          {dag && (
            <div className="flex items-center gap-2">
              <Button size="sm" variant="ghost" onClick={syncJson}>Sync JSON</Button>
              <Button size="sm" variant="success" loading={saving} onClick={saveDAG}>💾 Save</Button>
            </div>
          )}
        </div>

        {error   && <Alert type="error"   onClose={() => setError('')}>{error}</Alert>}
        {success && <Alert type="success" onClose={() => setSuccess('')}>{success}</Alert>}
        {jsonErr && <Alert type="error">{jsonErr}</Alert>}

        {!dag ? (
          <div className="flex-1 flex items-center justify-center">
            <EmptyState
              icon="📋"
              title="Select or create a workflow"
              description="Choose a workflow from the left sidebar to edit it, or create a new one."
              action={<Button variant="success" onClick={() => setShowCreate(true)}>+ Create First Workflow</Button>}
            />
          </div>
        ) : (
          <>
            {/* Tabs */}
            <div className="flex-shrink-0">
              <TabGroup
                tabs={[
                  { value: 'nodes',  label: '🔧 Nodes', icon: null },
                  { value: 'edges',  label: '↔ Edges',  icon: null },
                  { value: 'meta',   label: '📋 Meta',   icon: null },
                  { value: 'json',   label: '{ } JSON', icon: null },
                ]}
                value={tab}
                onChange={(v) => { setTab(v); if (v === 'json') syncJson() }}
              />
            </div>

            <div className="flex-1 overflow-y-auto">
              {/* NODES TAB */}
              {tab === 'nodes' && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <p className="text-xs text-gray-500">
                      Nodes execute top-to-bottom. Drag to reorder, hover to edit.
                    </p>
                    <Button size="sm" variant="ghost" onClick={addNode}>+ Add Node</Button>
                  </div>
                  {dag.nodes?.length === 0 ? (
                    <EmptyState icon="🔧" title="No nodes yet" description="Add your first agent node"
                      action={<Button size="sm" variant="success" onClick={addNode}>+ Add Node</Button>} />
                  ) : (
                    <div className="space-y-6 max-w-lg">
                      {dag.nodes.map((node, idx) => (
                        <NodeCard
                          key={node.id}
                          node={node}
                          index={idx}
                          total={dag.nodes.length}
                          onEdit={setEditingNode}
                          onDelete={deleteNode}
                          onMoveUp={(i)  => moveNode(i, -1)}
                          onMoveDown={(i) => moveNode(i, +1)}
                        />
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* EDGES TAB */}
              {tab === 'edges' && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <p className="text-xs text-gray-500">
                      Edges define execution conditions between nodes.
                    </p>
                    <Button size="sm" variant="ghost" onClick={autoEdges}>⚙ Auto-generate edges</Button>
                  </div>
                  {(dag.edges || []).length === 0 ? (
                    <EmptyState icon="↔" title="No edges" description="Click Auto-generate to create edges from node order"
                      action={<Button size="sm" variant="success" onClick={autoEdges}>Auto-generate</Button>} />
                  ) : (
                    <div className="space-y-2 max-w-lg">
                      {(dag.edges || []).map((edge, i) => (
                        <div key={i} className="flex items-center gap-3 bg-gray-800/50 border border-gray-700/50 rounded-xl px-4 py-3">
                          <span className="text-sm font-mono text-blue-300 flex-shrink-0">{edge.from}</span>
                          <span className="text-gray-500">→</span>
                          <span className="text-sm font-mono text-green-300 flex-shrink-0">{edge.to}</span>
                          <div className="flex-1 text-xs text-gray-500 truncate">
                            {edge.condition ? `if: ${edge.condition}` : 'always'}
                          </div>
                          <Button size="xs" variant="ghost" onClick={() => setEditingEdge(edge)}>✏️</Button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* META TAB */}
              {tab === 'meta' && (
                <div className="space-y-4 max-w-lg">
                  <Input
                    label="Display Name"
                    value={dag._meta?.name || ''}
                    onChange={e => updateMeta('name', e.target.value)}
                  />
                  <Textarea
                    label="Description"
                    value={dag._meta?.description || ''}
                    onChange={e => updateMeta('description', e.target.value)}
                    rows={2}
                  />
                  <Select
                    label="Industry"
                    value={dag._meta?.industry || 'general'}
                    onChange={e => updateMeta('industry', e.target.value)}
                    options={INDUSTRIES.map(i => ({ value: i, label: i.toUpperCase() }))}
                  />
                  <div>
                    <label className="block text-xs text-gray-400 mb-2">Trigger Types</label>
                    <div className="flex gap-2">
                      {TRIGGER_TYPES.map(tt => {
                        const on = (dag._meta?.trigger_types || []).includes(tt)
                        return (
                          <button key={tt} onClick={() => {
                            const cur = dag._meta?.trigger_types || []
                            updateMeta('trigger_types', on ? cur.filter(t => t !== tt) : [...cur, tt])
                          }}
                            className={`px-3 py-1 rounded-full text-xs border transition-colors ${on ? 'bg-blue-600 border-blue-500 text-white' : 'bg-gray-800 border-gray-700 text-gray-400 hover:border-gray-600'}`}
                          >
                            {tt}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                  <Input
                    label="Schedule (cron)"
                    value={dag._meta?.schedule_cron || ''}
                    onChange={e => updateMeta('schedule_cron', e.target.value)}
                    placeholder="0 8 * * 1-5"
                    hint="Only used with scheduled trigger type"
                  />
                  <Input
                    label="Estimated Duration (minutes)"
                    type="number"
                    value={dag._meta?.estimated_duration_minutes || 5}
                    onChange={e => updateMeta('estimated_duration_minutes', parseInt(e.target.value))}
                  />
                  <div>
                    <label className="block text-xs text-gray-400 mb-1">Escalation SLA (hours)</label>
                    <input
                      type="number"
                      value={dag.escalation_config?.sla_hours || 4}
                      onChange={e => setDag(d => ({
                        ...d, escalation_config: { ...(d.escalation_config || {}), sla_hours: parseInt(e.target.value) }
                      }))}
                      className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-white text-sm focus:outline-none"
                    />
                  </div>
                </div>
              )}

              {/* JSON TAB */}
              {tab === 'json' && (
                <div>
                  <p className="text-xs text-gray-500 mb-2">
                    Edit raw DAG JSON. Click Save to write to file.
                  </p>
                  <textarea
                    value={rawJson}
                    onChange={e => {
                      setRawJson(e.target.value)
                      try { setDag(JSON.parse(e.target.value)); setJsonErr('') }
                      catch { setJsonErr('Invalid JSON') }
                    }}
                    rows={28}
                    spellCheck={false}
                    className={`w-full bg-gray-950 border rounded-lg px-4 py-3 text-green-400 font-mono text-xs focus:outline-none focus:ring-1 resize-y ${jsonErr ? 'border-red-500' : 'border-gray-700 focus:ring-blue-500'}`}
                  />
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* Modals */}
      {editingNode && (
        <NodeEditorModal
          node={editingNode}
          allTools={allTools}
          promptFiles={promptFiles}
          open
          onClose={() => setEditingNode(null)}
          onSave={updateNode}
        />
      )}
      {editingEdge && (
        <EdgeEditorModal
          edge={editingEdge}
          nodeIds={dag?.nodes?.map(n => n.id) || []}
          open
          onClose={() => setEditingEdge(null)}
          onSave={updateEdge}
        />
      )}
      <CreateWorkflowModal
        open={showCreate}
        onClose={() => setShowCreate(false)}
        onCreated={createWorkflow}
      />
    </div>
  )
}