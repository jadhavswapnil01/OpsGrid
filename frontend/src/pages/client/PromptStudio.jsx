// frontend/src/pages/client/PromptStudio.jsx
// ============================================
// Edit, preview, and manage all workflow prompt files from the browser.
// Reads/writes workflows/prompts/**/*.txt via the API.
// Shows available {placeholders} and highlights them for context.

import { useState, useEffect, useCallback, useRef } from 'react'
import { useAuth } from '../../contexts/AuthContext'
import {
  Card, Button, Alert, Spinner, EmptyState, Modal, Badge
} from '../../components/ui'
import { AGENT_ICONS, AGENT_LABELS } from '../../utils/helpers'

// Standard placeholders injected by agents
const KNOWN_PLACEHOLDERS = [
  { key: 'tenant_name',          desc: 'Company name from config' },
  { key: 'industry',             desc: 'Industry vertical' },
  { key: 'company_profile',      desc: 'Full company profile JSON' },
  { key: 'business_rules',       desc: 'Business rules JSON' },
  { key: 'tone_profile',         desc: 'Tone profile object (dot-notation)' },
  { key: 'tone_profile_json',    desc: 'Tone profile as JSON string' },
  { key: 'action_library',       desc: 'Available action IDs JSON' },
  { key: 'confidence_threshold', desc: 'Minimum confidence (0–1)' },
  { key: 'integration_config',   desc: 'Enabled integrations JSON' },
  { key: 'current_datetime',     desc: 'UTC timestamp of this run' },
  { key: 'reasoning_output',     desc: 'Previous reasoning agent output (drafting agent)' },
  { key: 'integrations_json',    desc: 'Full integrations config JSON (execution agent)' },
  { key: 'relevant_patterns',    desc: 'Historical patterns from memory store' },
  { key: 'rag_historical_context','desc': 'RAG semantic context from past runs' },
  { key: 'churn_risk',           desc: 'Churn risk config (dot-notation in saas)' },
  { key: 'pipeline',             desc: 'Pipeline config (dot-notation in saas)' },
  { key: 'operating_hours',      desc: 'Operating hours JSON' },
  { key: 'business_rules_json',  desc: 'Business rules as JSON string' },
]

// Detect agent from filename
function guessAgent(filename) {
  const f = filename.toLowerCase()
  if (f.startsWith('research'))     return 'research_agent'
  if (f.startsWith('reasoning'))    return 'reasoning_agent'
  if (f.startsWith('drafting'))     return 'drafting_agent'
  if (f.startsWith('verification')) return 'verification_agent'
  if (f.startsWith('execution'))    return 'execution_agent'
  if (f.startsWith('memory'))       return 'memory_agent'
  return null
}

// Extract {placeholders} from prompt text
function extractPlaceholders(text) {
  const matches = text.match(/\{([^{}]+)\}/g) || []
  return [...new Set(matches.map(m => m.slice(1, -1).split('.')[0]))]
}

// Syntax-highlight placeholders in text (simple version)
function highlightPlaceholders(text) {
  return text.replace(/\{([^{}]+)\}/g, (match) => (
    `<mark class="bg-blue-900/40 text-blue-300 rounded px-0.5">${match}</mark>`
  ))
}

// ── File Tree Sidebar ──────────────────────────────────────────────────────────
function FileTree({ tree, onSelect, selectedPath }) {
  const renderNode = (node, prefix = '') => {
    return Object.entries(node).map(([key, val]) => {
      if (typeof val === 'object' && !val.includes?.('/')) {
        // It's a sub-directory
        return (
          <div key={prefix + key}>
            <div className="text-[10px] text-gray-600 uppercase tracking-widest px-2 pt-3 pb-1">{key}</div>
            <div className="pl-2">{renderNode(val, prefix + key + '/')}</div>
          </div>
        )
      }
      // It's a file
      const path = typeof val === 'string' ? val : prefix + key
      const agentType = guessAgent(key)
      const icon = agentType ? (AGENT_ICONS[agentType] || '📄') : '📄'
      return (
        <button
          key={path}
          onClick={() => onSelect(path)}
          className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-left text-xs transition-colors ${
            selectedPath === path
              ? 'bg-blue-600 text-white'
              : 'text-gray-400 hover:text-white hover:bg-gray-800/50'
          }`}
        >
          <span className="text-sm flex-shrink-0">{icon}</span>
          <span className="truncate">{key.replace('.txt', '')}</span>
        </button>
      )
    })
  }
  return <div>{renderNode(tree)}</div>
}

// ── Placeholder Reference Panel ────────────────────────────────────────────────
function PlaceholderPanel({ used }) {
  return (
    <div className="space-y-1">
      {KNOWN_PLACEHOLDERS.filter(p => used.includes(p.key)).map(p => (
        <div key={p.key} className="flex items-start gap-2 py-1 border-b border-gray-800/30">
          <code className="text-xs text-blue-300 bg-blue-900/20 rounded px-1.5 py-0.5 flex-shrink-0">
            {'{' + p.key + '}'}
          </code>
          <span className="text-xs text-gray-500 leading-tight">{p.desc}</span>
        </div>
      ))}
      {used.filter(u => !KNOWN_PLACEHOLDERS.find(p => p.key === u)).map(u => (
        <div key={u} className="flex items-start gap-2 py-1 border-b border-gray-800/30">
          <code className="text-xs text-yellow-300 bg-yellow-900/20 rounded px-1.5 py-0.5 flex-shrink-0">
            {'{' + u + '}'}
          </code>
          <span className="text-xs text-gray-500">Custom placeholder</span>
        </div>
      ))}
      {used.length === 0 && (
        <p className="text-xs text-gray-600">No {'{placeholders}'} found in this prompt.</p>
      )}
    </div>
  )
}

// ── New Prompt Modal ───────────────────────────────────────────────────────────
function NewPromptModal({ open, onClose, onSave, promptFiles }) {
  const STARTER = {
    research_agent: `You are a data gathering agent for {tenant_name}, a {industry} company.\nYour ONLY job: collect data using the available tools. DO NOT analyze.\n\nCurrent datetime: {current_datetime}\nTenant: {tenant_name}\nIntegration config: {integration_config}\n\nReturn ONLY valid JSON.`,
    reasoning_agent: `You are an autonomous reasoning agent for {tenant_name}, a {industry} company.\n\nCOMPANY CONTEXT:\n{company_profile}\n\nBUSINESS RULES:\n{business_rules}\n\nCONFIDENCE THRESHOLD: {confidence_threshold}\nHISTORICAL CONTEXT:\n{rag_historical_context}\n\nReturn ONLY valid JSON with: situation_summary, urgency, reasoning_confidence, recommended_actions, escalate (bool), escalation_reason.`,
    drafting_agent: `You are a professional writer for {tenant_name}, a {industry} company.\n\nTONE PROFILE:\n{tone_profile_json}\n\nReasoning output: {reasoning_output}\n\nReturn ONLY valid JSON.`,
    verification_agent: `You are a quality verification agent for {tenant_name}.\n\nVERIFICATION RULES:\n1. Real recipients — no placeholders\n2. Data accuracy\n3. Tone compliance: {tone_profile_json}\n4. No duplicate outreach\n\nReturn ONLY valid JSON: {{ "passed": bool, "approved_drafts": [...], "rejected_drafts": [...], "issues": [...] }}`,
    execution_agent: `You are an execution agent for {tenant_name}.\n\nExecute all approved actions using available tools.\nIn DEV MODE: local dev tools return mock confirmations — log as success.\n\nIntegrations: {integrations_json}\n\nReturn ONLY valid JSON: {{ "actions_taken": [...], "errors": [] }}`,
    memory_agent: `You are a memory extraction agent for {tenant_name}, a {industry} company.\n\nExtract learnable patterns from this completed workflow run.\n\nReturn ONLY valid JSON: {{ "patterns_to_store": [...], "outcomes_to_log": [...], "summary": "..." }}`,
  }

  const [folder, setFolder] = useState('saas')
  const [agent, setAgent] = useState('research_agent')
  const [suffix, setSuffix] = useState('my_workflow')
  const [content, setContent] = useState('')

  useEffect(() => {
    setContent(STARTER[agent] || '')
  }, [agent])

  const path = `${folder}/${agent.replace('_agent', '')}_${suffix}.txt`
  const alreadyExists = promptFiles.some(f => f.path === path)

  return (
    <Modal open={open} onClose={onClose} title="➕ Create New Prompt" width="max-w-2xl">
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-3">
          <div>
            <label className="block text-xs text-gray-400 mb-1">Folder</label>
            <input
              value={folder}
              onChange={e => setFolder(e.target.value.replace(/\s/g, '_').toLowerCase())}
              className="w-full bg-gray-800 border border-gray-700 rounded px-2 py-1.5 text-white text-xs"
              placeholder="e.g. saas"
            />
          </div>
          <div>
            <label className="block text-xs text-gray-400 mb-1">Agent</label>
            <select
              value={agent}
              onChange={e => setAgent(e.target.value)}
              className="w-full bg-gray-800 border border-gray-700 rounded px-2 py-1.5 text-white text-xs"
            >
              {['research_agent','reasoning_agent','drafting_agent','verification_agent','execution_agent','memory_agent'].map(a => (
                <option key={a} value={a}>{AGENT_ICONS[a]} {AGENT_LABELS[a]}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-gray-400 mb-1">Suffix</label>
            <input
              value={suffix}
              onChange={e => setSuffix(e.target.value.replace(/\s/g, '_').toLowerCase())}
              className="w-full bg-gray-800 border border-gray-700 rounded px-2 py-1.5 text-white text-xs"
              placeholder="my_workflow"
            />
          </div>
        </div>
        <div className="text-xs">
          <span className="text-gray-500">Full path: </span>
          <code className={`${alreadyExists ? 'text-red-400' : 'text-green-400'}`}>{path}</code>
          {alreadyExists && <span className="text-red-400 ml-2">(already exists)</span>}
        </div>
        <textarea
          value={content}
          onChange={e => setContent(e.target.value)}
          rows={12}
          className="w-full bg-gray-950 border border-gray-700 rounded px-3 py-2 text-green-400 font-mono text-xs resize-y focus:outline-none focus:ring-1 focus:ring-blue-500"
        />
        <div className="flex gap-2">
          <Button
            variant="success"
            className="flex-1"
            disabled={alreadyExists || !content.trim()}
            onClick={() => { onSave(path, content); onClose() }}
          >
            Create Prompt
          </Button>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
        </div>
      </div>
    </Modal>
  )
}

// ── Main PromptStudio ──────────────────────────────────────────────────────────
export default function PromptStudio() {
  const { api }         = useAuth()
  const editorRef       = useRef(null)
  const [tree, setTree] = useState({})
  const [files, setFiles] = useState([])
  const [selected, setSelected] = useState(null)    // path string
  const [content, setContent]   = useState('')
  const [dirty, setDirty]       = useState(false)
  const [loading, setLoading]   = useState(true)
  const [saving, setSaving]     = useState(false)
  const [error, setError]       = useState('')
  const [success, setSuccess]   = useState('')
  const [view, setView]         = useState('edit')  // edit | preview | placeholders
  const [showNew, setShowNew]   = useState(false)
  // Auto-Eval state
  const [autoEvalLoading,     setAutoEvalLoading]     = useState(false)
  const [autoEvalSuggestions, setAutoEvalSuggestions] = useState([])
  const [showAutoEval,        setShowAutoEval]        = useState(false)
  const [autoEvalError,       setAutoEvalError]       = useState('')
  const { user } = useAuth()
  const isAdmin = user?.role === 'super_admin'
  const loadTree = useCallback(async () => {
    try {
      const data = await api.get('/config/prompt-tree')
      setTree(data.tree || {})
      setFiles(data.files || [])
      setError('')
    } catch (e) { setError(e.message) }
    finally { setLoading(false) }
  }, [api])

  useEffect(() => { loadTree() }, [loadTree])

  const selectFile = async (path) => {
    if (dirty && !window.confirm('Discard unsaved changes?')) return
    try {
      const data = await api.get(`/config/prompts/${path}`)
      setSelected(path)
      setContent(data.content)
      setDirty(false)
      setView('edit')
    } catch (e) { setError(e.message) }
  }

  const save = async () => {
    if (!selected) return
    setSaving(true); setError(''); setSuccess('')
    try {
      await api.put(`/config/prompts/${selected}`, { content })
      setDirty(false)
      setSuccess('Prompt saved!')
      setTimeout(() => setSuccess(''), 3000)
    } catch (e) { setError(e.message) }
    finally { setSaving(false) }
  }

  const createPrompt = async (path, promptContent) => {
    try {
      await api.post(`/config/prompts/${path}`, { content: promptContent })
      await loadTree()
      await selectFile(path)
    } catch (e) { setError(e.message) }
  }

  const runAutoEval = async () => {
    if (!selected) { setAutoEvalError('Select a prompt file first to determine the workflow'); return }
    // Infer workflow name from the file path (first directory segment)
    const parts = selected.split('/')
    const workflowPrefix = parts[0]  // e.g. "saas" from "saas/reasoning_churn.txt"
    // Map prefix to full workflow name heuristic
    const workflowMap = {
      saas: 'saas_churn_prevention',
      retail: 'retail_inventory_health',
      healthcare: 'healthcare_patient_engagement',
      finance: 'finance_expense_monitoring',
    }
    const workflowName = workflowMap[workflowPrefix] || workflowPrefix

    setAutoEvalLoading(true); setAutoEvalError('')
    try {
      const result = await api.post('/admin/auto-eval/run', {
        tenant_id: user?.tenant_id || 'global',
        workflow_name: workflowName,
      })
      setAutoEvalSuggestions(result.suggestions || [])
      setShowAutoEval(true)
      if ((result.suggestions || []).length === 0) {
        setAutoEvalError('No suggestions generated — not enough human corrections yet for this workflow. Resolve some escalations first.')
      }
    } catch (err) {
      setAutoEvalError(err.message)
    } finally {
      setAutoEvalLoading(false)
    }
  }

  const applyAutoEvalSuggestion = async (suggestionId) => {
    try {
      await api.post(`/admin/auto-eval/suggestions/${suggestionId}/apply`, {
        admin_email: user?.email || 'admin',
      })
      // Refresh the list and the current file
      setAutoEvalSuggestions(prev => prev.map(s =>
        s.id === suggestionId ? { ...s, status: 'applied' } : s
      ))
      if (selected) await selectFile(selected)  // reload to see appended suggestion
    } catch (err) {
      setAutoEvalError(err.message)
    }
  }

  const dismissAutoEvalSuggestion = async (suggestionId) => {
    try {
      await api.post(`/admin/auto-eval/suggestions/${suggestionId}/dismiss`, {})
      setAutoEvalSuggestions(prev => prev.map(s =>
        s.id === suggestionId ? { ...s, status: 'dismissed' } : s
      ))
    } catch (err) {
      setAutoEvalError(err.message)
    }
  }

  const agentType = selected ? guessAgent(selected.split('/').pop()) : null
  const usedPlaceholders = extractPlaceholders(content)

  if (loading) return <div className="flex items-center justify-center h-64"><Spinner size="lg" /></div>

  return (
    <div className="flex h-[calc(100vh-5rem)] gap-4">
      {/* Sidebar */}
      <div className="w-56 flex-shrink-0 flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-white">Prompts</h2>
          <Button size="xs" variant="success" onClick={() => setShowNew(true)}>+ New</Button>
        </div>
        <div className="flex-1 overflow-y-auto">
          <FileTree tree={tree} onSelect={selectFile} selectedPath={selected} />
          {Object.keys(tree).length === 0 && (
            <EmptyState icon="📄" title="No prompts found" description="Create your first prompt" />
          )}
        </div>
        <div className="text-xs text-gray-600 pb-2">{files.length} files</div>
      </div>

      {/* Editor */}
      <div className="flex-1 min-w-0 flex flex-col gap-3 overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between flex-shrink-0">
          <div className="min-w-0">
            {selected ? (
              <>
                <div className="flex items-center gap-2">
                  {agentType && <span className="text-xl">{AGENT_ICONS[agentType]}</span>}
                  <h1 className="text-lg font-bold text-white truncate">{selected.split('/').pop()}</h1>
                  {dirty && <span className="text-[10px] text-yellow-400 bg-yellow-900/20 border border-yellow-700/40 rounded px-1.5">unsaved</span>}
                </div>
                <p className="text-gray-500 text-xs font-mono">{selected}</p>
              </>
            ) : (
              <h1 className="text-xl font-bold text-white">📄 Prompt Studio</h1>
            )}
          </div>
          {selected && (
            <div className="flex items-center gap-2">
                <div className="flex bg-gray-800 rounded-lg p-0.5 text-xs gap-0.5">
                  {['edit', 'preview', 'placeholders'].map(v => (
                    <button
                      key={v}
                      onClick={() => { setView(v); if (v === 'json') syncJson() }}
                      className={`px-2.5 py-1 rounded-md transition-colors capitalize ${view === v ? 'bg-gray-700 text-white' : 'text-gray-400 hover:text-white'}`}
                    >
                      {v}
                    </button>
                  ))}
                </div>
                {isAdmin && (
                  <Button
                    size="sm"
                    variant="outline"
                    loading={autoEvalLoading}
                    onClick={runAutoEval}
                    title="Analyze human escalation corrections and suggest prompt improvements"
                  >
                    🔬 Auto-Eval
                  </Button>
                )}
                <Button size="sm" variant="success" loading={saving} onClick={save} disabled={!dirty}>
                  💾 Save
                </Button>
              </div>
          )}
        </div>

        {error   && <Alert type="error"   className="flex-shrink-0" onClose={() => setError('')}>{error}</Alert>}
        {success && <Alert type="success" className="flex-shrink-0" onClose={() => setSuccess('')}>{success}</Alert>}

        {!selected ? (
          <div className="flex-1 flex items-center justify-center">
            <EmptyState
              icon="📄"
              title="Select a prompt to edit"
              description="Choose a prompt file from the sidebar"
              action={<Button variant="success" onClick={() => setShowNew(true)}>+ Create New Prompt</Button>}
            />
          </div>
        ) : (
          <div className="flex-1 overflow-hidden">
            {/* EDIT VIEW */}
            {view === 'edit' && (
              <div className="h-full flex flex-col gap-2">
                <div className="text-xs text-gray-600 flex items-center gap-3">
                  <span>{content.split('\n').length} lines</span>
                  <span>{content.length} chars</span>
                  <span>{usedPlaceholders.length} placeholders</span>
                </div>
                <textarea
                  ref={editorRef}
                  value={content}
                  onChange={e => { setContent(e.target.value); setDirty(true) }}
                  spellCheck={false}
                  className="flex-1 w-full bg-gray-950 border border-gray-700 rounded-lg px-4 py-3 text-gray-200 font-mono text-xs focus:outline-none focus:ring-1 focus:ring-blue-500 resize-none"
                  style={{ minHeight: '400px' }}
                />
                <p className="text-xs text-gray-700">
                  Use <code className="text-blue-400">{'{'}</code><code className="text-blue-400">placeholder_name{'}'}</code> for runtime values. Use <code className="text-yellow-400">{'{{'}literal braces{'}}'}</code> for literal JSON in instructions.
                </p>
              </div>
            )}

            {/* PREVIEW VIEW */}
            {view === 'preview' && (
              <div className="flex-1 overflow-y-auto">
                <div className="bg-gray-950 border border-gray-800 rounded-xl p-4 text-sm text-gray-300 font-mono whitespace-pre-wrap leading-relaxed"
                  dangerouslySetInnerHTML={{ __html: highlightPlaceholders(content) }}
                />
              </div>
            )}

            {/* PLACEHOLDERS VIEW */}
            {view === 'placeholders' && (
              <div className="flex-1 overflow-y-auto">
                <Card title="Detected Placeholders in this Prompt">
                  <PlaceholderPanel used={usedPlaceholders} />
                </Card>
                <Card title="All Available Placeholders" className="mt-4">
                  <div className="space-y-1">
                    {KNOWN_PLACEHOLDERS.map(p => (
                      <div key={p.key} className="flex items-center gap-2 py-1 border-b border-gray-800/30">
                        <button
                          onClick={() => {
                            const el = editorRef.current
                            if (!el) return
                            const start = el.selectionStart
                            const val = el.value
                            const newContent = val.slice(0, start) + '{' + p.key + '}' + val.slice(el.selectionEnd)
                            setContent(newContent)
                            setDirty(true)
                            setView('edit')
                            setTimeout(() => {
                              el.selectionStart = el.selectionEnd = start + p.key.length + 2
                              el.focus()
                            }, 50)
                          }}
                          className="text-[10px] text-blue-300 bg-blue-900/20 rounded px-1.5 py-0.5 hover:bg-blue-900/40 flex-shrink-0"
                        >
                          {'{' + p.key + '}'}
                        </button>
                        <span className="text-xs text-gray-500">{p.desc}</span>
                      </div>
                    ))}
                  </div>
                </Card>
              </div>
            )}
          </div>
        )}
      </div>

      <NewPromptModal
        open={showNew}
        onClose={() => setShowNew(false)}
        onSave={createPrompt}
        promptFiles={files}
      />

      {/* Auto-Eval Suggestions Modal */}
      {showAutoEval && (
        <Modal
          open
          onClose={() => { setShowAutoEval(false); setAutoEvalError('') }}
          title="🔬 Prompt Improvement Suggestions"
          width="max-w-2xl"
        >
          <div className="space-y-4 overflow-y-auto max-h-[70vh]">
            <div className="bg-yellow-900/20 border border-yellow-700/30 rounded-xl p-3 text-xs text-yellow-300">
              <span className="font-semibold">⚠️ Admin review required.</span>
              {' '}These suggestions are generated from human escalation corrections.
              They append a clearly-marked comment block to the prompt file.
              Review each suggestion carefully before applying.
              <strong className="block mt-1">Prompts are NEVER auto-modified.</strong>
            </div>

            {autoEvalError && (
              <Alert type="error" onClose={() => setAutoEvalError('')}>{autoEvalError}</Alert>
            )}

            {autoEvalSuggestions.length === 0 && !autoEvalError && (
              <div className="text-center py-8 text-gray-500 text-sm">
                No suggestions available yet.
              </div>
            )}

            {autoEvalSuggestions.map(s => (
              <div
                key={s.id}
                className={`border rounded-xl p-4 space-y-2 ${
                  s.status === 'applied'   ? 'border-green-700/40 bg-green-900/10 opacity-60' :
                  s.status === 'dismissed' ? 'border-gray-700/30 bg-gray-800/20 opacity-40' :
                                            'border-blue-800/30 bg-blue-900/10'
                }`}
              >
                {/* Header */}
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-2">
                    <code className="text-[10px] text-purple-300 bg-purple-900/20 border border-purple-800/30 rounded px-1.5 py-0.5">
                      {s.prompt_file}
                    </code>
                    <span className={`text-[10px] px-1.5 py-0.5 rounded font-mono uppercase ${
                      s.status === 'pending'   ? 'text-blue-300 bg-blue-900/30' :
                      s.status === 'applied'   ? 'text-green-300 bg-green-900/30' :
                                                 'text-gray-400 bg-gray-800'
                    }`}>{s.status}</span>
                    <span className="text-[10px] text-gray-500">
                      {Math.round((s.confidence || 0) * 100)}% confidence ·
                      {s.corrections_analyzed} corrections analyzed
                    </span>
                  </div>
                  {s.status === 'pending' && (
                    <div className="flex gap-1.5">
                      <Button size="xs" variant="success" onClick={() => applyAutoEvalSuggestion(s.id)}>
                        ✓ Apply
                      </Button>
                      <Button size="xs" variant="ghost" onClick={() => dismissAutoEvalSuggestion(s.id)}>
                        ✗ Dismiss
                      </Button>
                    </div>
                  )}
                </div>

                {/* Target section */}
                {s.target_section && (
                  <p className="text-[10px] text-gray-500">
                    Section: <span className="text-gray-400">{s.target_section}</span>
                  </p>
                )}

                {/* Problem */}
                <div>
                  <div className="text-[10px] text-orange-400 uppercase tracking-wider mb-0.5 font-semibold">
                    Current behavior problem
                  </div>
                  <p className="text-xs text-gray-300 leading-relaxed">{s.current_behavior_problem}</p>
                </div>

                {/* Suggestion */}
                <div>
                  <div className="text-[10px] text-green-400 uppercase tracking-wider mb-0.5 font-semibold">
                    Suggested addition
                  </div>
                  <pre className="text-xs text-green-300 bg-gray-950 border border-gray-800 rounded p-2 whitespace-pre-wrap leading-relaxed">
                    {s.suggested_addition}
                  </pre>
                </div>

                {/* Rationale */}
                <div>
                  <div className="text-[10px] text-gray-500 uppercase tracking-wider mb-0.5 font-semibold">
                    Rationale
                  </div>
                  <p className="text-xs text-gray-400 leading-relaxed">{s.rationale}</p>
                </div>
              </div>
            ))}
          </div>
        </Modal>
      )}
    </div>
  )
}