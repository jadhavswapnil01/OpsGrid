// frontend/src/utils/helpers.js

export const fmtCost = (n) => `$${(n || 0).toFixed(5)}`
export const fmtTokens = (n) => (n || 0).toLocaleString()
export const fmtPct = (n) => `${((n || 0) * 100).toFixed(1)}%`
export const truncate = (str, max = 80) => (!str ? '' : str.length > max ? str.slice(0, max) + '…' : str)

export function timeAgo(iso) {
  if (!iso) return '—'
  const d = (Date.now() - new Date(iso)) / 1000
  if (d < 5) return 'just now'
  if (d < 60) return `${Math.floor(d)}s ago`
  if (d < 3600) return `${Math.floor(d / 60)}m ago`
  if (d < 86400) return `${Math.floor(d / 3600)}h ago`
  return `${Math.floor(d / 86400)}d ago`
}

export function fmtDuration(ms) {
  if (!ms) return '—'
  if (ms < 1000) return `${ms}ms`
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`
  return `${Math.floor(ms / 60000)}m ${Math.floor((ms % 60000) / 1000)}s`
}

export function safeJson(str, fallback = null) {
  try { return JSON.parse(str) }
  catch { return fallback }
}

export function classNames(...classes) {
  return classes.filter(Boolean).join(' ')
}

// ── Status styling ────────────────────────────────────────────────────────────
export const STATUS_COLORS = {
  running:   'bg-green-500/20  text-green-300  border-green-500/40',
  completed: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
  escalated: 'bg-yellow-500/20 text-yellow-300 border-yellow-500/40',
  paused:    'bg-yellow-500/20 text-yellow-300 border-yellow-500/40',
  failed:    'bg-red-500/20    text-red-300    border-red-500/40',
  stopped:   'bg-red-500/20    text-red-300    border-red-500/40',
  pending:   'bg-gray-500/20   text-gray-400   border-gray-500/40',
  success:   'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
  skipped:   'bg-gray-600/20   text-gray-500   border-gray-600/30',
}

// ── Agent metadata ─────────────────────────────────────────────────────────────
export const AGENT_ICONS = {
  research_agent:     '🔍',
  reasoning_agent:    '🧠',
  drafting_agent:     '✍️',
  verification_agent: '✅',
  execution_agent:    '⚡',
  memory_agent:       '💾',
  discovery_agent:    '🔭',  // Auto-discovers relevant tools from the full registry
  consensus_agent:    '🤝',  // Meta-debate between two opposing sub-agents
}

export const AGENT_LABELS = {
  research_agent:     'Research',
  reasoning_agent:    'Reasoning',
  drafting_agent:     'Drafting',
  verification_agent: 'Verification',
  execution_agent:    'Execution',
  memory_agent:       'Memory',
  discovery_agent:    'Discovery',
  consensus_agent:    'Consensus',
}

export const AGENT_DESCRIPTIONS = {
  research_agent:     'Gathers data from all connected tools',
  reasoning_agent:    'Analyzes data and recommends actions',
  drafting_agent:     'Writes personalized communications',
  verification_agent: 'Checks drafts against business rules',
  execution_agent:    'Executes approved actions',
  memory_agent:       'Updates pattern store for future runs',
  discovery_agent:    'Automatically selects relevant tools via semantic search',
  consensus_agent:    'Two sub-agents debate from opposing perspectives',
}

// ── Model tier display ────────────────────────────────────────────────────────
export const TIER_COLORS = {
  heavy:    'text-purple-300 bg-purple-900/30 border-purple-700/40',
  fast:     'text-green-300  bg-green-900/30  border-green-700/40',
  mini:     'text-blue-300   bg-blue-900/30   border-blue-700/40',
  balanced: 'text-yellow-300 bg-yellow-900/30 border-yellow-700/40',
}

export const TIER_LABELS = {
  heavy:    '🔥 Heavy',
  fast:     '⚡ Fast',
  mini:     '🪶 Mini',
  balanced: '⚖️ Balanced',
}

export const TIER_DESCRIPTIONS = {
  heavy:    'High-quality reasoning. Best for complex analysis and writing.',
  fast:     'Fast inference. Best for data gathering and tool-heavy tasks.',
  mini:     'Lightweight & cheap. Best for verification and execution.',
  balanced: 'Good quality at moderate cost. Good general purpose.',
}

// ── Budget levels ─────────────────────────────────────────────────────────────
export const BUDGET_LEVELS = [
  {
    n: 0,
    name: 'Max Accuracy',
    color: 'text-green-400',
    savings: '0%',
    accuracy: 'None',
    desc: 'Default models. No optimization. Full reasoning chains.',
  },
  {
    n: 1,
    name: 'Balanced',
    color: 'text-blue-400',
    savings: '~25%',
    accuracy: 'Negligible',
    desc: 'Research & Verification on mini. Redis caching enabled.',
  },
  {
    n: 2,
    name: 'Aggressive',
    color: 'text-yellow-400',
    savings: '~55%',
    accuracy: 'Low/Moderate',
    desc: 'Reasoning & Drafting downgraded. Context summarized at 500 chars.',
  },
  {
    n: 3,
    name: 'Budget First',
    color: 'text-red-400',
    savings: '~80%',
    accuracy: 'Moderate',
    desc: 'All agents on mini. Context summarized before passing.',
  },
]

// ── Provider colors ───────────────────────────────────────────────────────────
export const PROVIDER_COLORS = {
  anthropic: 'text-orange-300',
  openai:    'text-green-300',
  google:    'text-blue-300',
  groq:      'text-purple-300',
}

export const PROVIDER_LABELS = {
  anthropic: '🟠 Anthropic',
  openai:    '🟢 OpenAI',
  google:    '🔵 Google',
  groq:      '🟣 Groq',
}