import * as TooltipP from '@radix-ui/react-tooltip'
import { StrictMode, useEffect, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { Toaster } from 'sonner'
import Layout from './components/Layout'
import './index.css'
import { get } from './lib/api'
import { LangProvider, useTheme } from './lib/i18n'
import Audit from './pages/Audit'
import Dashboard from './pages/Dashboard'
import Groups from './pages/Groups'
import Login from './pages/Login'
import Nodes from './pages/Nodes'
import SettingsPage from './pages/Settings'
import SubPage from './pages/SubPage'
import Tokens from './pages/Tokens'
import Users from './pages/Users'

function Guard({ children }: { children: ReactNode }) {
  const [ok, setOk] = useState<boolean | null>(null)
  const loc = useLocation()
  useEffect(() => {
    get('auth/me').then(() => setOk(true)).catch(() => setOk(false))
  }, [])
  if (ok === null) return <div className="min-h-screen" />
  if (!ok) return <Navigate to="/login" state={{ from: loc.pathname }} replace />
  return <Layout>{children}</Layout>
}

function ThemedToaster() {
  const [theme] = useTheme()
  return <Toaster theme={theme} position="bottom-right" toastOptions={{ className: '!rounded-xl !border-line !bg-panel !text-fg !shadow-pop !text-[13px]' }} />
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LangProvider>
      <TooltipP.Provider>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/s/:token" element={<SubPage />} />
            <Route path="/" element={<Guard><Dashboard /></Guard>} />
            <Route path="/nodes" element={<Guard><Nodes /></Guard>} />
            <Route path="/groups" element={<Guard><Groups /></Guard>} />
            <Route path="/users" element={<Guard><Users /></Guard>} />
            <Route path="/tokens" element={<Guard><Tokens /></Guard>} />
            <Route path="/audit" element={<Guard><Audit /></Guard>} />
            <Route path="/settings" element={<Guard><SettingsPage /></Guard>} />
            <Route path="*" element={<Navigate to="/" />} />
          </Routes>
        </BrowserRouter>
        <ThemedToaster />
      </TooltipP.Provider>
    </LangProvider>
  </StrictMode>,
)
