// frontend/src/pages/client/EmailQueuePage.jsx
// ================================================
// Email Draft Review Portal.
// Business owners see all AI-generated email drafts here,
// can edit subject/body inline, then approve or reject.

import { useState, useEffect, useCallback } from 'react'
import { useAuth } from '../../contexts/AuthContext'
import { useWebSocket } from '../../contexts/WSContext'
import {
  Card, Button, Modal, Alert, Spinner, EmptyState, TabGroup, Badge
} from '../../components/ui'
import { timeAgo, truncate } from '../../utils/helpers'

const STATUS_TABS = [
  { value: 'pending',  label: '⏳ Pending',  badge: 0 },
  { value: 'approved', label: '✅ Approved',  badge: 0 },
  { value: 'rejected', label: '✗ Rejected',  badge: 0 },
  { value: 'all',      label: '📋 All',       badge: 0 },
]

const EMAIL_TYPE_COLORS = {
  critical: 'text-red-300 bg-red-900/20 border-red-700/40',
  at_risk:  'text-yellow-300 bg-yellow-900/20 border-yellow-700/40',
  default:  'text-blue-300 bg-blue-900/20 border-blue-700/40',
}

// ── Edit + Review Modal ──────────────────────────────────────────────────────
function DraftModal({ item, api, onClose, onDone }) {
  const [subject,    setSubject]    = useState(item?.subject    || '')
  const [body,       setBody]       = useState(item?.body       || '')
  const [decidedBy,  setDecidedBy]  = useState('')
  const [rejReason,  setRejReason]  = useState('')
  const [showReject, setShowReject] = useState(false)
  const [loading,    setLoading]    = useState(false)
  const [error,      setError]      = useState('')
  const [saved,      setSaved]      = useState(false)

  if (!item) return null

  const isDirty = subject !== item.subject || body !== item.body

  const saveEdits = async () => {
    if (!isDirty) return
    setLoading(true)
    try {
      await api.put(`/email-queue/${item.id}`, { subject, body })
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
    } catch (e) { setError(e.message) }
    finally { setLoading(false) }
  }

  const approve = async () => {
    if (!decidedBy.trim()) { setError('Please enter your name'); return }
    if (isDirty) await saveEdits()
    setLoading(true); setError('')
    try {
      await api.post(`/email-queue/${item.id}/approve`, { decided_by: decidedBy })
      onDone()
    } catch (e) { setError(e.message) }
    finally { setLoading(false) }
  }

  const reject = async () => {
    if (!decidedBy.trim()) { setError('Please enter your name'); return }
    setLoading(true); setError('')
    try {
      await api.post(`/email-queue/${item.id}/reject`, {
        decided_by: decidedBy,
        rejection_reason: rejReason,
      })
      onDone()
    } catch (e) { setError(e.message) }
    finally { setLoading(false) }
  }

  const typeColor = EMAIL_TYPE_COLORS[item.email_type] || EMAIL_TYPE_COLORS.default
  const fieldCls = 'w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:ring-1 focus:ring-blue-500'

  return (
    <Modal open onClose={onClose} title="📧 Review Email Draft" width="max-w-2xl">
      <div className="space-y-4">
        {/* Header meta */}
        <div className="flex flex-wrap items-center gap-2">
          <span className={`text-xs px-2 py-0.5 rounded border font-mono ${typeColor}`}>
            {item.email_type || 'outreach'}
          </span>
          {item.workflow_name && (
            <span className="text-xs text-gray-500">{item.workflow_name}</span>
          )}
          <span className="text-xs text-gray-600 ml-auto">{timeAgo(item.created_at)}</span>
        </div>

        {/* Recipient */}
        <div className="bg-gray-800/40 border border-gray-700/40 rounded-lg px-4 py-3">
          <div className="flex items-center gap-3">
            <span className="text-xl">👤</span>
            <div>
              <div className="text-white text-sm font-semibold">{item.recipient_name}</div>
              <div className="text-gray-400 text-xs">{item.recipient_email}</div>
            </div>
            {item.csm_name && (
              <div className="ml-auto text-xs text-gray-500">
                From: <span className="text-gray-300">{item.csm_name}</span>
              </div>
            )}
          </div>
        </div>

        {/* Editable Subject */}
        <div>
          <label className="block text-xs text-gray-400 mb-1">Subject</label>
          <input
            value={subject}
            onChange={e => setSubject(e.target.value)}
            className={fieldCls}
          />
        </div>

        {/* Editable Body */}
        <div>
          <label className="block text-xs text-gray-400 mb-1">
            Email Body
            <span className="text-gray-600 ml-2">(edit before approving)</span>
          </label>
          <textarea
            value={body}
            onChange={e => setBody(e.target.value)}
            rows={10}
            className={`${fieldCls} resize-y font-mono leading-relaxed`}
          />
        </div>

        {/* Save edits button */}
        {isDirty && (
          <div className="flex items-center gap-2">
            <Button size="sm" variant="ghost" loading={loading} onClick={saveEdits}>
              💾 Save Edits
            </Button>
            {saved && <span className="text-xs text-green-400">Saved ✓</span>}
          </div>
        )}

        {/* Approval section */}
        <div className="border-t border-gray-800 pt-4 space-y-3">
          <div>
            <label className="block text-xs text-gray-400 mb-1">
              Your name <span className="text-red-400">*</span>
            </label>
            <input
              value={decidedBy}
              onChange={e => setDecidedBy(e.target.value)}
              className={fieldCls}
              placeholder="Jane Smith"
            />
          </div>

          {showReject && (
            <div>
              <label className="block text-xs text-gray-400 mb-1">Reason for rejection</label>
              <textarea
                value={rejReason}
                onChange={e => setRejReason(e.target.value)}
                rows={2}
                className={`${fieldCls} resize-none`}
                placeholder="e.g. Tone is too aggressive, rewrite needed"
              />
            </div>
          )}

          {error && <Alert type="error" onClose={() => setError('')}>{error}</Alert>}

          <div className="flex gap-2">
            <Button
              variant="success"
              loading={loading}
              onClick={approve}
              disabled={!decidedBy.trim()}
              className="flex-1"
            >
              ✓ Approve Draft
            </Button>
            {!showReject ? (
              <Button variant="danger" onClick={() => setShowReject(true)} className="flex-1">
                ✗ Reject
              </Button>
            ) : (
              <Button
                variant="danger"
                loading={loading}
                onClick={reject}
                disabled={!decidedBy.trim()}
                className="flex-1"
              >
                ✗ Confirm Rejection
              </Button>
            )}
          </div>
        </div>
      </div>
    </Modal>
  )
}

// ── Draft card ────────────────────────────────────────────────────────────────
function DraftCard({ item, onReview }) {
  const typeColor = EMAIL_TYPE_COLORS[item.email_type] || EMAIL_TYPE_COLORS.default
  const statusColors = {
    pending:  'bg-yellow-900/20 border-yellow-700/30 text-yellow-300',
    approved: 'bg-green-900/20  border-green-700/30  text-green-300',
    rejected: 'bg-red-900/20    border-red-700/30    text-red-300',
    sent:     'bg-blue-900/20   border-blue-700/30   text-blue-300',
  }
  const statusCls = statusColors[item.status] || statusColors.pending

  return (
    <div className={`border rounded-xl p-4 ${item.status === 'pending' ? 'border-yellow-700/30 bg-yellow-900/5' : 'border-gray-700/40 bg-gray-800/20'}`}>
      <div className="flex items-start gap-3">
        <div className="text-2xl flex-shrink-0">📧</div>
        <div className="flex-1 min-w-0">
          {/* Header row */}
          <div className="flex items-center gap-2 flex-wrap mb-1">
            <span className={`text-[10px] px-2 py-0.5 border rounded font-mono ${typeColor}`}>
              {item.email_type || 'outreach'}
            </span>
            <span className={`text-[10px] px-2 py-0.5 border rounded font-mono ${statusCls}`}>
              {item.status}
            </span>
            <span className="text-xs text-gray-500 ml-auto">{timeAgo(item.created_at)}</span>
          </div>

          {/* Subject */}
          <div className="text-sm text-white font-medium mb-1 truncate">{item.subject}</div>

          {/* Recipient */}
          <div className="text-xs text-gray-400">
            To: <span className="text-gray-300">{item.recipient_name}</span>
            <span className="text-gray-600 ml-1">&lt;{item.recipient_email}&gt;</span>
          </div>

          {/* Body preview */}
          <div className="text-xs text-gray-500 mt-1 leading-relaxed">
            {truncate(item.body?.replace(/\n/g, ' '), 120)}
          </div>

          {/* Review info */}
          {item.reviewed_by && (
            <div className="text-[10px] text-gray-600 mt-1">
              {item.status === 'approved' ? '✓ Approved' : '✗ Rejected'} by {item.reviewed_by}
              {item.rejection_reason && ` — ${item.rejection_reason}`}
            </div>
          )}
        </div>

        {/* Action */}
        <div className="flex-shrink-0">
          {item.status === 'pending' ? (
            <Button size="sm" variant="warning" onClick={() => onReview(item)}>
              Review →
            </Button>
          ) : (
            <Button size="sm" variant="ghost" onClick={() => onReview(item)}>
              View →
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}

// ── Main page ─────────────────────────────────────────────────────────────────
export default function EmailQueuePage() {
  const { user, api }  = useAuth()
  const { subscribe }  = useWebSocket()
  const tenantId       = user?.tenant_id

  const [tab,      setTab]       = useState('pending')
  const [items,    setItems]      = useState([])
  const [loading,  setLoading]   = useState(true)
  const [error,    setError]     = useState('')
  const [reviewing, setReviewing] = useState(null)

  const load = useCallback(async () => {
    if (!tenantId) { setLoading(false); return }
    try {
      const data = await api.get(`/tenants/${tenantId}/email-queue?status=${tab}`)
      setItems(Array.isArray(data) ? data : [])
      setError('')
    } catch (err) { setError(err.message) }
    finally { setLoading(false) }
  }, [api, tenantId, tab])

  useEffect(() => { load() }, [load])

  // Live updates
  useEffect(() => {
    const unsub = subscribe('email_draft_approved', load)
    return unsub
  }, [subscribe, load])

  const counts = {
    pending:  items.filter(i => i.status === 'pending').length,
    approved: items.filter(i => i.status === 'approved').length,
    rejected: items.filter(i => i.status === 'rejected').length,
  }

  if (!tenantId) return (
    <div className="flex items-center justify-center h-64 text-gray-500">No tenant assigned.</div>
  )

  if (loading) return <div className="flex items-center justify-center h-64"><Spinner size="lg" /></div>

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-xl font-bold text-white">📬 Email Queue</h1>
          <p className="text-gray-400 text-xs mt-0.5">
            Review and approve AI-generated email drafts before they reach customers
          </p>
        </div>
        <Button size="sm" variant="ghost" onClick={load}>↻ Refresh</Button>
      </div>

      {/* Info banner */}
      <div className="bg-blue-900/10 border border-blue-800/30 rounded-xl p-4 text-xs text-blue-300">
        <span className="font-semibold">ℹ️ How it works:</span>
        {' '}OpsGrid's Verification Agent approves drafts for quality. They land here for YOUR final review.
        You can edit subject/body before approving. Rejected drafts are logged but not sent.
      </div>

      {error && <Alert type="error" onClose={() => setError('')}>{error}</Alert>}

      {/* Tabs */}
      <TabGroup
        tabs={[
          { value: 'pending',  label: '⏳ Pending',  badge: counts.pending  },
          { value: 'approved', label: '✅ Approved',  badge: 0               },
          { value: 'rejected', label: '✗ Rejected',  badge: 0               },
          { value: 'all',      label: '📋 All',       badge: 0               },
        ]}
        value={tab}
        onChange={setTab}
      />

      {/* Draft list */}
      <Card
        title={`${tab.charAt(0).toUpperCase() + tab.slice(1)} Drafts`}
        action={<span className="text-xs text-gray-500">{items.length} items</span>}
      >
        {items.length === 0 ? (
          <EmptyState
            icon="📬"
            title={tab === 'pending' ? 'No drafts waiting' : `No ${tab} drafts`}
            description={
              tab === 'pending'
                ? 'Email drafts from your workflows will appear here for approval'
                : `Drafts you've ${tab} will show here`
            }
          />
        ) : (
          <div className="space-y-3">
            {items.map(item => (
              <DraftCard key={item.id} item={item} onReview={setReviewing} />
            ))}
          </div>
        )}
      </Card>

      {/* Review modal */}
      {reviewing && (
        <DraftModal
          item={reviewing}
          api={api}
          onClose={() => setReviewing(null)}
          onDone={() => { setReviewing(null); load() }}
        />
      )}
    </div>
  )
}