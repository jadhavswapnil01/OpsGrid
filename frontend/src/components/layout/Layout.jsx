// frontend/src/components/layout/Layout.jsx
import { useState, useEffect, useCallback } from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import { useAuth }       from '../../contexts/AuthContext'
import { useWebSocket }  from '../../contexts/WSContext'
import { LiveDot }       from '../ui'

const ADMIN_NAV = [
  { to: '/admin',        icon: '🌐', label: 'God View' },
  { to: '/admin/fleet',  icon: '💰', label: 'Fleet Cost' },
  { to: '/admin/users',  icon: '👤', label: 'Users' },
  { to: '/escalations',  icon: '🔔', label: 'Escalations', badge: 'esc' },
  { to: '/evidence',     icon: '🔒', label: 'Evidence' },
]

const CLIENT_NAV = [
  { to: '/dashboard',         icon: '⚡', label: 'Dashboard' },
  { to: '/config',            icon: '⚙️', label: 'Config Studio' },
  { to: '/models',            icon: '🤖', label: 'Model Settings' },
  { to: '/budget',            icon: '💡', label: 'Budget' },
  { to: '/tools',             icon: '🔧', label: 'Tools & Keys' },
  { to: '/workflows/builder', icon: '📋', label: 'Workflow Builder' },
  { to: '/prompts',           icon: '📝', label: 'Prompt Studio' },
  { to: '/email-queue',       icon: '📬', label: 'Email Queue',  badge: 'email' },  // ← NEW
  { to: '/patterns',          icon: '🧠', label: 'Patterns',     badge: 'pattern' }, // ← NEW
  { to: '/escalations',       icon: '🔔', label: 'Escalations', badge: 'esc' },
  { to: '/evidence',          icon: '🔒', label: 'Evidence' },
]

export default function Layout({ children }) {
  const { user, isAdmin, logout, api } = useAuth()
  const { status, subscribe }          = useWebSocket()
  const navigate                       = useNavigate()
  const [collapsed, setCollapsed]      = useState(false)
  const [pendingEsc, setPendingEsc]    = useState(0)
  const [pendingA2A, setPendingA2A]    = useState(0)
  const [pendingEmail,    setPendingEmail]    = useState(0)
  const [pendingPatterns, setPendingPatterns] = useState(0)

  const loadCounts = useCallback(async () => {
    try {
      const tid = user?.tenant_id
      const [escs, a2as, emails, patterns] = await Promise.all([
        api.get('/escalations?status=pending').catch(() => []),
        api.get('/a2a/requests').catch(() => []),
        tid ? api.get(`/tenants/${tid}/email-queue?status=pending`).catch(() => []) : Promise.resolve([]),
        tid ? api.get(`/tenants/${tid}/patterns?status=pending_review`).catch(() => []) : Promise.resolve([]),
      ])
      setPendingEsc(Array.isArray(escs) ? escs.length : 0)
      setPendingA2A(Array.isArray(a2as) ? a2as.length : 0)
      setPendingEmail(Array.isArray(emails) ? emails.length : 0)
      setPendingPatterns(Array.isArray(patterns) ? patterns.length : 0)
    } catch (_) {}
  }, [api, user?.tenant_id])

  useEffect(() => {
    loadCounts()
    const unsubs = [
      subscribe('escalation_created',       () => { setPendingEsc(p => p + 1); loadCounts() }),
      subscribe('escalation_resolved',      () => { setPendingEsc(p => Math.max(0, p - 1)); loadCounts() }),
      subscribe('a2a_permission_requested', () => { setPendingA2A(p => p + 1); loadCounts() }),
      subscribe('a2a_decided',              () => { setPendingA2A(p => Math.max(0, p - 1)); loadCounts() }),
      // Reload counts when workflow completes (may have created escalations)
      subscribe('workflow_completed', loadCounts),
      subscribe('workflow_failed', loadCounts),
    ]
    return () => unsubs.forEach(fn => fn())
  }, [loadCounts, subscribe])

  const handleLogout = () => {
    logout()
    navigate('/auth', { replace: true })
  }

  const nav = isAdmin ? ADMIN_NAV : CLIENT_NAV
  const totalBadge = pendingEsc + pendingA2A

  const getBadgeCount = (badgeKey) => {
    if (badgeKey === 'esc')     return pendingEsc + pendingA2A
    if (badgeKey === 'email')   return pendingEmail
    if (badgeKey === 'pattern') return pendingPatterns
    return 0
  }

  return (
    <div className="min-h-screen bg-gray-950 text-white flex">
      {/* Sidebar */}
      <nav className={`${collapsed ? 'w-14' : 'w-56'} flex-shrink-0 bg-gray-900 border-r border-gray-800 flex flex-col transition-all duration-200`}>
        {/* Logo */}
        <div className="p-4 flex items-center gap-2 border-b border-gray-800 flex-shrink-0">
          <span className="text-xl flex-shrink-0">⚡</span>
          {!collapsed && (
            <div className="flex-1 min-w-0">
              <div className="font-bold text-white text-sm leading-tight">OpsGrid</div>
              <div className={`text-xs truncate ${isAdmin ? 'text-purple-400' : 'text-gray-500'}`}>
                {isAdmin ? 'Super Admin' : (user?.tenant_name || user?.email || 'Client')}
              </div>
            </div>
          )}
          <button
            onClick={() => setCollapsed(p => !p)}
            className="text-gray-500 hover:text-white text-xs flex-shrink-0 w-5 flex items-center justify-center"
          >
            {collapsed ? '›' : '‹'}
          </button>
        </div>

        {/* Nav links */}
        <div className="flex-1 py-3 space-y-0.5 px-2 overflow-y-auto">
          {nav.map(({ to, icon, label, badge }) => {
            const count = badge ? getBadgeCount(badge) : 0
            return (
              <NavLink
                key={to}
                to={to}
                end={to === '/admin' || to === '/dashboard'}
                className={({ isActive }) =>
                  `flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm transition-colors font-medium ${
                    isActive
                      ? 'bg-gray-800 text-white'
                      : 'text-gray-400 hover:text-white hover:bg-gray-800/50'
                  }`
                }
              >
                <span className="text-base flex-shrink-0">{icon}</span>
                {!collapsed && (
                  <>
                    <span className="truncate flex-1">{label}</span>
                    {count > 0 && (
                      <span className="px-1.5 py-0.5 bg-red-500 text-white text-[10px] rounded-full leading-none flex-shrink-0">
                        {count}
                      </span>
                    )}
                  </>
                )}
              </NavLink>
            )
          })}
        </div>

        {/* Footer */}
        <div className="p-3 border-t border-gray-800 space-y-2 flex-shrink-0">
          {!collapsed && (
            <div className="flex items-center gap-1.5 text-xs text-gray-600">
              <LiveDot
                color={status === 'connected' ? 'green' : status === 'error' ? 'red' : 'gray'}
                pulse={status === 'connected'}
              />
              <span>WS {status}</span>
            </div>
          )}
          {!collapsed && (
            <div className="text-xs text-gray-600 truncate">{user?.email}</div>
          )}
          <button
            onClick={handleLogout}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-gray-400 hover:text-white hover:bg-gray-800/50 transition-colors text-left"
          >
            <span className="flex-shrink-0">↩</span>
            {!collapsed && 'Sign Out'}
          </button>
        </div>
      </nav>

      {/* Main content */}
      <main className="flex-1 min-w-0 overflow-auto">
        <div className="p-6 max-w-screen-2xl mx-auto">
          {children}
        </div>
      </main>
    </div>
  )
}