// frontend/src/components/ui/index.jsx
import { useState, useEffect, useRef } from 'react'
import { STATUS_COLORS } from '../../utils/helpers'

// ── Badge ─────────────────────────────────────────────────────────────────────
export function Badge({ status, className = '' }) {
  const cls = STATUS_COLORS[status?.toLowerCase()] || STATUS_COLORS.pending
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-xs font-mono uppercase tracking-wide ${cls} ${className}`}>
      <span className="text-[8px]">●</span>{status}
    </span>
  )
}

// ── Button ────────────────────────────────────────────────────────────────────
const BTN_VARIANTS = {
  primary: 'bg-blue-600 hover:bg-blue-500 text-white border-transparent',
  success: 'bg-green-700 hover:bg-green-600 text-white border-transparent',
  danger:  'bg-red-900/50 hover:bg-red-800/60 text-red-300 border-red-700/50',
  warning: 'bg-yellow-900/50 hover:bg-yellow-800/60 text-yellow-300 border-yellow-700/50',
  ghost:   'bg-gray-800 hover:bg-gray-700 text-white border-gray-700',
  outline: 'bg-transparent hover:bg-gray-800 text-gray-300 border-gray-600',
}
const BTN_SIZES = {
  xs: 'px-2 py-0.5 text-xs',
  sm: 'px-2.5 py-1 text-xs',
  md: 'px-4 py-2 text-sm',
  lg: 'px-6 py-3 text-base',
}

export function Button({ children, variant = 'primary', size = 'md', loading = false, className = '', ...props }) {
  return (
    <button
      {...props}
      disabled={props.disabled || loading}
      className={`inline-flex items-center justify-center gap-1.5 rounded-lg border font-semibold transition-all disabled:opacity-50 disabled:cursor-not-allowed ${BTN_VARIANTS[variant]} ${BTN_SIZES[size]} ${className}`}
    >
      {loading && <Spinner size="sm" />}
      {children}
    </button>
  )
}

// ── Card ──────────────────────────────────────────────────────────────────────
export function Card({ children, className = '', title, action, noPad = false }) {
  return (
    <div className={`bg-gray-900 border border-gray-800 rounded-xl ${noPad ? '' : 'p-5'} ${className}`}>
      {(title || action) && (
        <div className={`flex items-center justify-between mb-4 pb-2 border-b border-gray-800 ${noPad ? 'px-5 pt-4' : ''}`}>
          {title && <h3 className="text-sm font-semibold text-white">{title}</h3>}
          {action}
        </div>
      )}
      {children}
    </div>
  )
}

// ── StatCard ──────────────────────────────────────────────────────────────────
export function StatCard({ icon, label, value, color = 'text-white', sub, className = '' }) {
  return (
    <Card className={className}>
      <div className="text-2xl mb-1">{icon}</div>
      <div className={`text-2xl font-bold ${color}`}>{value}</div>
      <div className="text-xs text-gray-500 mt-0.5">{label}</div>
      {sub && <div className="text-xs text-gray-600 mt-1">{sub}</div>}
    </Card>
  )
}

// ── Input ─────────────────────────────────────────────────────────────────────
export function Input({ label, hint, error, className = '', required, ...props }) {
  return (
    <div className={className}>
      {label && (
        <label className="block text-xs text-gray-400 mb-1">
          {label}{required && <span className="text-red-400 ml-1">*</span>}
        </label>
      )}
      <input
        {...props}
        className={`w-full bg-gray-800 border rounded-lg px-3 py-2 text-white text-sm placeholder-gray-600 focus:outline-none focus:ring-1 focus:ring-blue-500 ${error ? 'border-red-500' : 'border-gray-700'}`}
      />
      {hint && !error && <p className="text-xs text-gray-600 mt-1">{hint}</p>}
      {error && <p className="text-xs text-red-400 mt-1">{error}</p>}
    </div>
  )
}

// ── Textarea ──────────────────────────────────────────────────────────────────
export function Textarea({ label, hint, error, rows = 4, className = '', ...props }) {
  return (
    <div className={className}>
      {label && <label className="block text-xs text-gray-400 mb-1">{label}</label>}
      <textarea
        rows={rows}
        {...props}
        className={`w-full bg-gray-800 border rounded-lg px-3 py-2 text-white text-sm placeholder-gray-600 focus:outline-none focus:ring-1 focus:ring-blue-500 resize-none ${error ? 'border-red-500' : 'border-gray-700'}`}
      />
      {hint && <p className="text-xs text-gray-600 mt-1">{hint}</p>}
      {error && <p className="text-xs text-red-400 mt-1">{error}</p>}
    </div>
  )
}

// ── Select ────────────────────────────────────────────────────────────────────
export function Select({ label, options = [], className = '', ...props }) {
  return (
    <div className={className}>
      {label && <label className="block text-xs text-gray-400 mb-1">{label}</label>}
      <select
        {...props}
        className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:ring-1 focus:ring-blue-500"
      >
        {options.map(opt =>
          typeof opt === 'string'
            ? <option key={opt} value={opt}>{opt}</option>
            : <option key={opt.value} value={opt.value}>{opt.label}</option>
        )}
      </select>
    </div>
  )
}

// ── Toggle ────────────────────────────────────────────────────────────────────
export function Toggle({ checked, onChange, label, description, disabled = false }) {
  return (
    <label className={`flex items-center justify-between ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}>
      <div>
        {label && <div className="text-sm text-white">{label}</div>}
        {description && <div className="text-xs text-gray-500 mt-0.5">{description}</div>}
      </div>
      <div
        role="switch"
        aria-checked={checked}
        onClick={() => !disabled && onChange(!checked)}
        className={`relative w-11 h-6 rounded-full transition-colors ${checked ? 'bg-blue-600' : 'bg-gray-600'}`}
      >
        <div className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${checked ? 'translate-x-5' : 'translate-x-0'}`} />
      </div>
    </label>
  )
}

// ── Spinner ───────────────────────────────────────────────────────────────────
export function Spinner({ size = 'md', className = '' }) {
  const sizes = { sm: 'w-3 h-3', md: 'w-5 h-5', lg: 'w-8 h-8' }
  return (
    <svg className={`animate-spin text-blue-400 ${sizes[size]} ${className}`} fill="none" viewBox="0 0 24 24">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
    </svg>
  )
}

// ── Modal ─────────────────────────────────────────────────────────────────────
export function Modal({ open, onClose, title, children, width = 'max-w-lg' }) {
  useEffect(() => {
    if (!open) return
    const handler = (e) => { if (e.key === 'Escape' && onClose) onClose() }
    document.addEventListener('keydown', handler)
    return () => document.removeEventListener('keydown', handler)
  }, [open, onClose])

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} />
      <div className={`relative bg-gray-900 border border-gray-700 rounded-2xl shadow-2xl w-full ${width} max-h-[90vh] flex flex-col`}>
        {title && (
          <div className="flex items-center justify-between p-5 border-b border-gray-800 flex-shrink-0">
            <h2 className="text-base font-bold text-white">{title}</h2>
            {onClose && (
              <button onClick={onClose} className="text-gray-400 hover:text-white text-xl leading-none">×</button>
            )}
          </div>
        )}
        <div className="p-5 overflow-y-auto flex-1">{children}</div>
      </div>
    </div>
  )
}

// ── Alert ─────────────────────────────────────────────────────────────────────
export function Alert({ type = 'info', children, onClose, className = '' }) {
  const styles = {
    info:    'bg-blue-900/30 border-blue-700/50 text-blue-300',
    success: 'bg-green-900/30 border-green-700/50 text-green-300',
    warning: 'bg-yellow-900/30 border-yellow-700/50 text-yellow-300',
    error:   'bg-red-900/30 border-red-700/50 text-red-300',
  }
  return (
    <div className={`flex items-start gap-3 p-4 border rounded-xl ${styles[type]} ${className}`}>
      <div className="flex-1 text-sm">{children}</div>
      {onClose && (
        <button onClick={onClose} className="opacity-60 hover:opacity-100 text-lg leading-none flex-shrink-0">×</button>
      )}
    </div>
  )
}

// ── EmptyState ────────────────────────────────────────────────────────────────
export function EmptyState({ icon = '📭', title, description, action }) {
  return (
    <div className="flex flex-col items-center justify-center py-16 text-center">
      <div className="text-5xl mb-4">{icon}</div>
      {title && <div className="text-white font-semibold mb-1">{title}</div>}
      {description && <div className="text-gray-500 text-sm mb-4">{description}</div>}
      {action}
    </div>
  )
}

// ── CodeBlock ─────────────────────────────────────────────────────────────────
export function CodeBlock({ children, lang = 'json' }) {
  const [copied, setCopied] = useState(false)
  const copy = () => {
    navigator.clipboard?.writeText(String(children))
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }
  return (
    <div className="relative group">
      <pre className="bg-gray-950 border border-gray-800 rounded-lg px-4 py-3 text-xs text-green-400 font-mono overflow-x-auto whitespace-pre-wrap">
        {children}
      </pre>
      <button
        onClick={copy}
        className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 text-xs text-gray-400 hover:text-white transition-opacity px-2 py-0.5 bg-gray-800 rounded"
      >
        {copied ? '✓ Copied' : 'Copy'}
      </button>
    </div>
  )
}

// ── TabGroup ──────────────────────────────────────────────────────────────────
export function TabGroup({ tabs, value, onChange }) {
  return (
    <div className="flex bg-gray-800 rounded-lg p-1 gap-1">
      {tabs.map(tab => (
        <button
          key={tab.value}
          onClick={() => onChange(tab.value)}
          className={`flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-md transition-colors font-medium ${
            value === tab.value ? 'bg-gray-700 text-white' : 'text-gray-400 hover:text-white'
          }`}
        >
          {tab.icon && <span>{tab.icon}</span>}
          {tab.label}
          {tab.badge > 0 && (
            <span className="px-1.5 py-0.5 bg-red-500 text-white text-[10px] rounded-full leading-none">{tab.badge}</span>
          )}
        </button>
      ))}
    </div>
  )
}

// ── LiveDot ───────────────────────────────────────────────────────────────────
export function LiveDot({ color = 'green', pulse = true }) {
  const colors = { green: 'bg-green-400', red: 'bg-red-400', yellow: 'bg-yellow-400', gray: 'bg-gray-500' }
  return (
    <span className="relative flex h-2.5 w-2.5">
      {pulse && <span className={`animate-ping absolute inline-flex h-full w-full rounded-full ${colors[color]} opacity-75`} />}
      <span className={`relative inline-flex rounded-full h-2.5 w-2.5 ${colors[color]}`} />
    </span>
  )
}