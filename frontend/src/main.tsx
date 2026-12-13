import * as TooltipP from '@radix-ui/react-tooltip'
import { lazy, StrictMode, Suspense, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { Toaster } from 'sonner'
import Layout from './components/Layout'
import './index.css'
import { get, type AuthMe } from './lib/api'
import { LangProvider, ThemeProvider, useTheme } from './lib/i18n'

const Login = lazy(() => import('./pages/Login'))
const SubPage = lazy(() => import('./pages/SubPage'))
const Dashboard = lazy(() => import('./pages/Dashboard'))
const Nodes = lazy(() => import('./pages/Nodes'))
const Groups = lazy(() => import('./pages/Groups'))
const Users = lazy(() => import('./pages/Users'))
const Rules = lazy(() => import('./pages/Rules'))
const Tokens = lazy(() => import('./pages/Tokens'))
const Audit = lazy(() => import('./pages/Audit'))
const SettingsPage = lazy(() => import('./pages/Settings'))

function RouteFallback() {
  return (
    <div className="grid min-h-[240px] place-items-center">
      <div className="h-5 w-5 animate-spin rounded-full border-2 border-line border-t-fg" />
    </div>
  )
}

function Guard() {
  const [me, setMe] = useState<AuthMe | null | undefined>(undefined)
  const loc = useLocation()
  useEffect(() => {
    const ac = new AbortController()
    get<AuthMe>('auth/me', undefined, ac.signal)
      .then(setMe)
      .catch((e: any) => {
        if (e?.name !== 'AbortError') setMe(null)
      })
    return () => ac.abort()
  }, [])

  if (me === undefined) {
    return (
      <div className="grid min-h-screen place-items-center bg-bg">
        <div className="h-5 w-5 animate-spin rounded-full border-2 border-line border-t-fg" />
      </div>
    )
  }
  if (!me) return <Navigate to="/login" state={{ from: loc.pathname + loc.search }} replace />
  return (
    <Layout actor={me.actor}>
      <Suspense fallback={<RouteFallback />}>
        <Outlet />
      </Suspense>
    </Layout>
  )
}

function ThemedToaster() {
  const [, , resolved] = useTheme()
  return (
    <Toaster
      theme={resolved}
      position="bottom-right"
      toastOptions={{ className: '!rounded-xl !border-line !bg-panel !text-fg !shadow-pop !text-[13px]' }}
    />
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <LangProvider>
        <TooltipP.Provider>
          <BrowserRouter>
            <Suspense fallback={<div className="grid min-h-screen place-items-center bg-bg"><div className="h-5 w-5 animate-spin rounded-full border-2 border-line border-t-fg" /></div>}>
              <Routes>
                <Route path="/login" element={<Login />} />
                <Route path="/s/:token" element={<SubPage />} />
                <Route element={<Guard />}>
                  <Route path="/" element={<Dashboard />} />
                  <Route path="/nodes" element={<Nodes />} />
                  <Route path="/groups" element={<Groups />} />
                  <Route path="/users" element={<Users />} />
                  <Route path="/rules" element={<Rules />} />
                  <Route path="/tokens" element={<Tokens />} />
                  <Route path="/audit" element={<Audit />} />
                  <Route path="/settings" element={<SettingsPage />} />
                </Route>
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </BrowserRouter>
          <ThemedToaster />
        </TooltipP.Provider>
      </LangProvider>
    </ThemeProvider>
  </StrictMode>,
)
