import { ArrowRight, Lock, User } from 'lucide-react'
import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Logo, ThemeLangControls } from '@/components/Layout'
import { Button, Input } from '@/components/ui'
import { post } from '@/lib/api'
import { useT } from '@/lib/i18n'

export default function Login() {
  const { t } = useT()
  const nav = useNavigate()
  const loc = useLocation() as { state?: { from?: string } }
  const [u, setU] = useState('admin')
  const [p, setP] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setErr('')
    try {
      await post('auth/login', { username: u, password: p })
      nav(loc.state?.from ?? '/', { replace: true })
    } catch (e: any) {
      setErr(e.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="relative grid min-h-screen place-items-center overflow-hidden px-4">
      <div className="pointer-events-none absolute inset-0 [background:radial-gradient(800px_400px_at_50%_-10%,rgb(var(--accent)/0.16),transparent),radial-gradient(500px_300px_at_90%_110%,rgba(6,182,212,0.10),transparent)]" />
      <div className="pointer-events-none absolute inset-0 opacity-[0.35] [background-image:linear-gradient(rgb(var(--line))_1px,transparent_1px),linear-gradient(90deg,rgb(var(--line))_1px,transparent_1px)] [background-size:44px_44px] [mask-image:radial-gradient(ellipse_at_center,black,transparent_70%)]" />
      <div className="absolute right-4 top-4"><ThemeLangControls /></div>
      <div className="relative w-full max-w-[380px] animate-slide-up">
        <Logo className="mb-8 justify-center" />
        <form onSubmit={submit} className="card p-6 shadow-pop">
          <h1 className="text-[18px] font-semibold tracking-[-0.02em]">{t('登录管理面板', 'Sign in to NodeHub')}</h1>
          <p className="mt-1 text-[13px] text-muted">{t('管理节点、用户与订阅', 'Manage nodes, users and subscriptions')}</p>
          <div className="mt-6 space-y-3">
            <div className="relative">
              <User className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle" />
              <Input autoComplete="username" className="h-10 pl-9" value={u} onChange={(e) => setU(e.target.value)} placeholder={t('用户名', 'Username')} />
            </div>
            <div className="relative">
              <Lock className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle" />
              <Input autoFocus type="password" autoComplete="current-password" className="h-10 pl-9" value={p} onChange={(e) => setP(e.target.value)} placeholder={t('密码', 'Password')} />
            </div>
            {err && <div className="rounded-lg bg-bad/10 px-3 py-2 text-[12.5px] text-bad">{err}</div>}
            <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy}>{t('登录', 'Sign in')}<ArrowRight className="h-4 w-4" /></Button>
          </div>
        </form>
        <p className="mt-6 text-center text-[12px] text-subtle">{t('密码由环境变量 NODEHUB_ADMIN_PASSWORD 设置', 'Password is set via NODEHUB_ADMIN_PASSWORD')}</p>
      </div>
    </div>
  )
}
