// frontend/src/contexts/AuthContext.jsx
import { createContext, useContext, useState, useCallback, useMemo } from 'react'
import { createApiClient } from '../api/client'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    try { return JSON.parse(localStorage.getItem('opsgrid_user') || 'null') }
    catch { return null }
  })
  const [token, setToken] = useState(() => localStorage.getItem('opsgrid_token') || null)

  const login = useCallback((newToken, newUser) => {
    localStorage.setItem('opsgrid_token', newToken)
    localStorage.setItem('opsgrid_user', JSON.stringify(newUser))
    setToken(newToken)
    setUser(newUser)
  }, [])

  const logout = useCallback(() => {
    localStorage.removeItem('opsgrid_token')
    localStorage.removeItem('opsgrid_user')
    setToken(null)
    setUser(null)
  }, [])

  // Bound API client — re-created only when token changes
  const api = useMemo(() => createApiClient(token), [token])

  const isAdmin = user?.role === 'super_admin'

  const value = useMemo(
    () => ({ user, token, isAdmin, login, logout, api }),
    [user, token, isAdmin, login, logout, api]
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>')
  return ctx
}