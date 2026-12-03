import { ArrowRight, Lock, User } from 'lucide-react'
import { useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { Logo, ThemeLangControls } from '@/components/Layout'
import { Button, Input } from '@/components/ui'
import { post } from '@/lib/api'
import { usePageTitle } from '@/lib/hooks'
import { useT } from '@/lib/i18n'

function safeNext(raw?: string | null): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/login')) return '/'
  return raw
}

export default function Login() {
  const { t } = useT()
  usePageTitle(t('登录', 'Sign in'))
  const nav = useNavigate()
  const loc = useLocation() as { state?: { from?: string } }
  const [params] = useSearchParams()
  const [u, setU] = useState('admin')
  const [p, setP] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setErr('')
    try {
      await post('auth/login', { username: u.trim(), password: p })
      const target = safeNext(loc.state?.from ?? params.get('next'))
      nav(target, { replace: true })
    } catch (e: any) {
      setErr(e?.message || t('登录失败', 'Sign in failed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="relative flex min-h-screen flex-col justify-between bg-bg px-4 py-5">
      <div className="mx-auto flex w-full max-w-5xl items-center justify-between">
        <Logo />
        <ThemeLangControls />
      </div>

      <div className="mx-auto w-full max-w-[360px] animate-slide-up py-10">
        <form onSubmit={submit} className="card p-6">
          <h1 className="text-[17px] font-semibold tracking-[-0.02em] text-fg">{t('登录管理面板', 'Sign in to NodeHub')}</h1>
          <p className="mt-1 text-[12.5px] text-muted">{t('输入管理员凭据以管理节点、分组与订阅', 'Enter admin credentials to manage nodes, groups and subscriptions')}</p>
          <div className="mt-5 space-y-3">
            <div className="relative">
              <User className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle" />
              <Input autoComplete="username" className="h-10 pl-9" value={u} onChange={(e) => setU(e.target.value)} placeholder={t('用户名', 'Username')} />
            </div>
            <div className="relative">
              <Lock className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle" />
              <Input autoFocus type="password" autoComplete="current-password" className="h-10 pl-9" value={p} onChange={(e) => setP(e.target.value)} placeholder={t('密码', 'Password')} />
            </div>
            {err && <div className="rounded-lg border border-bad/25 bg-bad/10 px-3 py-2 text-[12.5px] text-bad">{err}</div>}
            <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy} disabled={!u.trim() || !p}>
              {t('登录', 'Sign in')}<ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </form>
        <p className="mt-5 text-center font-mono text-[11.5px] text-subtle">
          {t('密码由环境变量 NODEHUB_ADMIN_PASSWORD 配置', 'Password configured via NODEHUB_ADMIN_PASSWORD')}
        </p>
      </div>

      <div className="h-6" />
    </div>
  )
}
