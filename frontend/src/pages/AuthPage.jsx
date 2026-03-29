// frontend/src/pages/AuthPage.jsx
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { apiCall } from '../api/client'
import { Alert, Spinner } from '../components/ui'

export default function AuthPage() {
  const navigate = useNavigate()
  const { login } = useAuth()
  const [mode, setMode] = useState('login')

  // Login fields
  const [email,    setEmail]    = useState('admin@opsgrid.io')
  const [password, setPassword] = useState('admin123')

  // Signup extras
  const [fullName,    setFullName]    = useState('')
  const [tenantName,  setTenantName]  = useState('')
  const [industry,    setIndustry]    = useState('saas')

  const [error,   setError]   = useState('')
  const [loading, setLoading] = useState(false)

  // Simple validation
const validate = () => {
    if (!email.trim())        { setError('Email is required'); return false }
    if (!email.includes('@')) { setError('Enter a valid email'); return false }
    if (mode === 'signup') {
      if (password.length < 6) { setError('Password must be at least 6 characters'); return false }
      if (!fullName.trim())    { setError('Full name is required'); return false }
    }
    return true
  }

  const handleSubmit = async (e) => {
    e?.preventDefault()
    setError('')
    if (!validate()) return
    setLoading(true)

    try {
      let data
      if (mode === 'login') {
        data = await apiCall('/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email: email.trim(), password }),
        })
      } else {
        data = await apiCall('/auth/signup', {
          method: 'POST',
          body: JSON.stringify({
            email:       email.trim(),
            password,
            full_name:   fullName.trim(),
            tenant_name: tenantName.trim() || undefined,
            industry,
          }),
        })
      }
      login(data.access_token, data.user)
      navigate(data.user.role === 'super_admin' ? '/admin' : '/dashboard', { replace: true })
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  const fieldCls = 'w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2.5 text-white text-sm placeholder-gray-600 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500'

  return (
    <div className="min-h-screen bg-gray-950 flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        {/* Header */}
        <div className="text-center mb-8">
          <div className="text-5xl mb-3">⚡</div>
          <h1 className="text-2xl font-bold text-white">OpsGrid</h1>
          <p className="text-gray-400 text-sm mt-1">Autonomous Multi-Agent Workflow Engine</p>
        </div>

        {/* Card */}
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6">
          {/* Mode switcher */}
          <div className="flex mb-6 bg-gray-800 rounded-lg p-1">
            {[
              { id: 'login',  label: 'Sign In' },
              { id: 'signup', label: 'Create Account' },
            ].map(m => (
              <button
                key={m.id}
                onClick={() => { setMode(m.id); setError('') }}
                className={`flex-1 py-1.5 text-sm rounded-md transition-colors font-medium ${
                  mode === m.id ? 'bg-gray-700 text-white' : 'text-gray-400 hover:text-white'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs text-gray-400 mb-1">Email</label>
              <input
                type="email" autoFocus value={email}
                onChange={e => setEmail(e.target.value)}
                className={fieldCls} placeholder="you@company.com"
              />
            </div>

            <div>
              <label className="block text-xs text-gray-400 mb-1">Password</label>
              <input
                type="password" value={password}
                onChange={e => setPassword(e.target.value)}
                className={fieldCls} placeholder="••••••••"
              />
            </div>

            {mode === 'signup' && (
              <>
                <div>
                  <label className="block text-xs text-gray-400 mb-1">Full Name <span className="text-red-400">*</span></label>
                  <input
                    value={fullName} onChange={e => setFullName(e.target.value)}
                    className={fieldCls} placeholder="Jane Smith"
                  />
                </div>
                <div>
                  <label className="block text-xs text-gray-400 mb-1">Company Name</label>
                  <input
                    value={tenantName} onChange={e => setTenantName(e.target.value)}
                    className={fieldCls} placeholder="Acme Corp (optional)"
                  />
                </div>
                <div>
                  <label className="block text-xs text-gray-400 mb-1">Industry</label>
                  <select
                    value={industry} onChange={e => setIndustry(e.target.value)}
                    className={fieldCls}
                  >
                    {['saas', 'cpg', 'finance', 'healthcare', 'retail', 'logistics'].map(i =>
                      <option key={i} value={i}>{i.toUpperCase()}</option>
                    )}
                  </select>
                </div>
              </>
            )}

            {error && (
              <Alert type="error" onClose={() => setError('')}>{error}</Alert>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-semibold py-2.5 rounded-lg text-sm transition-colors flex items-center justify-center gap-2"
            >
              {loading && <Spinner size="sm" />}
              {loading ? 'Please wait…' : mode === 'login' ? 'Sign In' : 'Create Account'}
            </button>
          </form>

          {mode === 'login' && (
            <p className="text-xs text-gray-600 text-center mt-4">
              Default admin: admin@opsgrid.io / admin123
            </p>
          )}
        </div>
      </div>
    </div>
  )
}