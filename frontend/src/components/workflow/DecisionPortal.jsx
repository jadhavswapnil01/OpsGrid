// frontend/src/components/workflow/DecisionPortal.jsx
// ======================================================
// Decision Portal: combined A2A permission modal + Escalation decision modal.
// Extracted from WorkflowDetail.jsx and unified into a single component.
//
// Props:
//   pendingA2A   — a2a request object | null
//   pendingEsc   — escalation object  | null
//   api          — bound api client
//   onA2ADone    — callback when A2A decision is recorded
//   onEscDone    — callback when escalation decision is recorded
//   onEscDismiss — callback when user closes escalation modal without deciding

import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Modal, Button, Alert, cn } from '../ui'
import { fmtCost, AGENT_ICONS, AGENT_LABELS } from '../../utils/helpers'

// ── A2A Permission Modal ──────────────────────────────────────────────────────
function A2AModal({ req, api, onDone }) {
  const [loading, setLoading] = useState(false)
  const [error,   setError]   = useState('')

  const decide = async (approved) => {
    setLoading(true); setError('')
    try {
      await api.post(`/a2a/${req.a2a_id}/decide`, { approved })
      onDone()
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <Modal open title="🤖 Agent-to-Agent Request">
      <div className="space-y-4">
        {/* Header chips */}
        <div className="flex items-center gap-2">
          <span className="px-2 py-0.5 bg-blue-900/40 border border-blue-600/40 text-blue-300 text-xs rounded-full animate-pulse">
            Needs Your Permission
          </span>
          <span className="text-xs text-gray-500">
            Est. {fmtCost(req.estimated_cost_usd || 0.001)}
          </span>
        </div>

        {/* Flow diagram */}
        <div className="bg-gray-800/60 rounded-xl p-4 flex items-center gap-4">
          <div className="text-center">
            <div className="text-2xl">{AGENT_ICONS[req.requesting_agent] || '🤖'}</div>
            <div className="text-xs text-gray-400 mt-1">
              {AGENT_LABELS[req.requesting_agent] || req.requesting_agent}
            </div>
          </div>
          <div className="flex-1 text-center text-blue-400 text-xs">↩ requests re-run</div>
          <div className="text-center">
            <div className="text-2xl">{AGENT_ICONS[req.target_agent] || '🤖'}</div>
            <div className="text-xs text-gray-400 mt-1">
              {AGENT_LABELS[req.target_agent] || req.target_agent}
            </div>
          </div>
        </div>

        {/* Reason */}
        <div>
          <p className="text-xs text-gray-500 mb-1 uppercase tracking-wide">Reason</p>
          <p className="text-sm text-gray-300 bg-gray-800/50 rounded-lg p-3">{req.reason}</p>
        </div>

        {/* Refinement note */}
        {req.refinement_note && (
          <div>
            <p className="text-xs text-gray-500 mb-1 uppercase tracking-wide">What to look for</p>
            <p className="text-xs text-blue-300 bg-blue-900/20 border border-blue-800/40 rounded-lg p-3 font-mono leading-relaxed">
              {req.refinement_note}
            </p>
          </div>
        )}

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
 
        <p className="text-xs text-yellow-400">
          ⚠️ This will re-run the{' '}
          {AGENT_LABELS[req.target_agent] || req.target_agent}{' '}
          agent, adding ~{fmtCost(req.estimated_cost_usd || 0.001)} to session cost.
        </p>

        {error && <Alert type="error">{error}</Alert>}

        <div className="flex gap-3">
          <Button variant="success" loading={loading} onClick={() => decide(true)}  className="flex-1">
            ✓ Allow Re-run
          </Button>
          <Button variant="danger"  loading={loading} onClick={() => decide(false)} className="flex-1">
            ✗ Reject
          </Button>
        </div>
      </div>
    </Modal>
  )
}

// ── Escalation Decision Modal ─────────────────────────────────────────────────
function EscModal({ esc, api, onDone, onDismiss }) {
  const navigate = useNavigate()
  const [action,    setAction]    = useState(esc?.recommended_action || '')
  const [decidedBy, setDecidedBy] = useState('')
  const [notes,     setNotes]     = useState('')
  const [loading,   setLoading]   = useState(false)
  const [error,     setError]     = useState('')

  const fieldCls =
    'w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-white text-sm'

  const submit = async () => {
    if (!action || !decidedBy) { setError('Action and name are required'); return }
    const escId = esc?.id || esc?.escalation_id
    if (!escId) {
      setError('Escalation ID missing — decide from the Escalations page')
      return
    }
    setLoading(true); setError('')
    try {
      await api.post(`/escalations/${escId}/decide`, {
        decision:      { notes },
        action_chosen: action,
        decided_by:    decidedBy,
      })
      onDone()
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <Modal open onClose={onDismiss} title="⚠️ Human Decision Required">
      <div className="space-y-4">
        {/* Context brief */}
        <div className="bg-yellow-900/20 border border-yellow-700/40 rounded-lg p-3">
          <p className="text-sm font-semibold text-yellow-300 mb-1">
            Escalation at: {esc.node_id}
          </p>
          <p className="text-sm text-gray-300">{esc.reason}</p>
        </div>

        {esc.context_brief && (
          <pre className="text-xs text-gray-400 bg-gray-800 rounded p-3 overflow-auto max-h-28 whitespace-pre-wrap border border-gray-700">
            {esc.context_brief}
          </pre>
        )}

        {esc.recommended_action && (
          <p className="text-xs text-green-400">
            🤖 Agent recommends: <strong>{esc.recommended_action}</strong>
          </p>
        )}

        {/* ── Prosecutor's Findings (from VerificationAgent judge pattern) ─ */}
        {(() => {
          const faults = esc.options?.[0]?.prosecutor_faults || []
          if (!faults.length) return null
          return (
            <div>
              <div className="text-xs text-gray-500 mb-1 uppercase tracking-wide flex items-center gap-1">
                <span>⚖️</span>
                <span>Prosecutor's Findings</span>
                <span className="px-1.5 py-0.5 bg-orange-900/30 border border-orange-700/40 text-orange-300 rounded text-[10px]">
                  {faults.length} issue{faults.length !== 1 ? 's' : ''}
                </span>
              </div>
              <div className="bg-orange-900/10 border border-orange-700/30 rounded-lg p-2.5 max-h-28 overflow-y-auto space-y-1">
                {faults.map((fault, i) => (
                  <div
                    key={i}
                    className="text-xs text-orange-300 pb-0.5 border-b border-orange-900/20 last:border-0 leading-relaxed"
                  >
                    {fault}
                  </div>
                ))}
              </div>
              <p className="text-[10px] text-gray-600 mt-1">
                These are the Prosecutor's raw findings before the Judge's final verdict.
              </p>
            </div>
          )
        })()}

        {/* Multi-sig progress */}
        {esc.required_signatures > 1 && (
          <div className="text-xs text-blue-300 bg-blue-900/20 border border-blue-800/40 rounded-lg px-3 py-2">
            📝 Multi-step approval: {esc.signatures?.length ?? 0} / {esc.required_signatures} signatures
          </div>
        )}

        <div>
          <label className="text-xs text-gray-400 mb-1 block">
            Action to take <span className="text-red-400">*</span>
          </label>
          <input
            value={action}
            onChange={e => setAction(e.target.value)}
            className={fieldCls}
            placeholder="e.g. send_csm_outreach_email"
          />
        </div>
        <div>
          <label className="text-xs text-gray-400 mb-1 block">
            Your Name <span className="text-red-400">*</span>
          </label>
          <input
            value={decidedBy}
            onChange={e => setDecidedBy(e.target.value)}
            className={fieldCls}
            placeholder="Jane Smith"
          />
        </div>
        <div>
          <label className="text-xs text-gray-400 mb-1 block">Notes (optional)</label>
          <textarea
            value={notes}
            onChange={e => setNotes(e.target.value)}
            rows={2}
            className={`${fieldCls} resize-none`}
          />
        </div>

        {error && <p className="text-xs text-red-400">{error}</p>}

        <Button
          variant="success"
          loading={loading}
          onClick={submit}
          disabled={!action || !decidedBy}
          className="w-full"
        >
          Submit Decision
        </Button>

        <button
          onClick={() => navigate('/escalations')}
          className="w-full mt-1 text-xs text-gray-500 hover:text-gray-300 py-1 text-center"
        >
          Decide later from Escalations page →
        </button>
      </div>
    </Modal>
  )
}

// ── Decision Portal — renders whichever modal is active ───────────────────────
export default function DecisionPortal({
  pendingA2A,
  pendingEsc,
  api,
  onA2ADone,
  onEscDone,
  onEscDismiss,
}) {
  if (!pendingA2A && !pendingEsc) return null

  return (
    <>
      {pendingA2A && (
        <A2AModal req={pendingA2A} api={api} onDone={onA2ADone} />
      )}
      {pendingEsc && !pendingA2A && (
        <EscModal
          esc={pendingEsc}
          api={api}
          onDone={onEscDone}
          onDismiss={onEscDismiss}
        />
      )}
    </>
  )
}