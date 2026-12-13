import * as DialogP from '@radix-ui/react-dialog'
import { BookOpen, Boxes, ChevronsUpDown, KeyRound, Languages, LayoutDashboard, ListFilter, LogOut, Menu as MenuIcon, Monitor, Moon, ScrollText, Server, Settings, Sun, Users, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { post } from '@/lib/api'
import { cn } from '@/lib/format'
import { useT, useTheme, type Theme } from '@/lib/i18n'
import { Menu, MenuContent, MenuItem, MenuSep, MenuTrigger } from './ui'

export function Logo({ className, title = 'NodeHub' }: { className?: string; title?: string }) {
  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-[7px] bg-cta text-cta-fg shadow-card">
        <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden="true">
          <path d="M6.5 8 12 16.5 17.5 8" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" fill="none" opacity="0.65" />
          <circle cx="6.5" cy="8" r="2.2" fill="currentColor" />
          <circle cx="17.5" cy="8" r="2.2" fill="currentColor" />
          <circle cx="12" cy="16.5" r="2.6" fill="rgb(var(--accent))" />
        </svg>
      </span>
      <span className="text-[14.5px] font-semibold tracking-[-0.02em] text-fg">{title}</span>
    </div>
  )
}

export function ThemeLangControls({ compact }: { compact?: boolean }) {
  const [theme, setTheme] = useTheme()
  const { lang, setLang, t } = useT()
  const opts: { k: Theme; icon: ReactNode; label: string }[] = [
    { k: 'light', icon: <Sun className="h-3.5 w-3.5" />, label: t('浅色模式', 'Light theme') },
    { k: 'dark', icon: <Moon className="h-3.5 w-3.5" />, label: t('深色模式', 'Dark theme') },
    { k: 'system', icon: <Monitor className="h-3.5 w-3.5" />, label: t('跟随系统', 'System theme') },
  ]
  return (
    <div className={cn('flex items-center gap-1', compact && 'gap-0.5')}>
      <div className="inline-flex rounded-lg border border-line bg-elev/80 p-0.5">
        {opts.map((o) => (
          <button key={o.k} type="button" title={o.label} aria-label={o.label} onClick={() => setTheme(o.k)}
            className={cn('grid h-6 w-7 place-items-center rounded-[5px] transition-colors', theme === o.k ? 'bg-panel text-fg shadow-card' : 'text-subtle hover:text-fg')}>
            {o.icon}
          </button>
        ))}
      </div>
      <button type="button" onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')} title={t('切换语言', 'Switch language')}
        className="inline-flex h-7 items-center gap-1 rounded-lg border border-transparent px-2 text-[12px] font-medium text-muted transition-colors hover:border-line hover:bg-elev hover:text-fg">
        <Languages className="h-3.5 w-3.5" />{lang === 'zh' ? 'EN' : '中'}
      </button>
    </div>
  )
}

export default function Layout({ children, actor }: { children: ReactNode; actor?: string }) {
  const { t } = useT()
  const nav = useNavigate()
  const loc = useLocation()
  const [mobile, setMobile] = useState(false)
  const displayName = (actor || 'admin').replace(/^admin:/, '')
  const initial = (displayName[0] || 'A').toUpperCase()

  const items = [
    { to: '/', icon: LayoutDashboard, label: t('仪表盘', 'Dashboard'), end: true },
    { to: '/nodes', icon: Server, label: t('节点', 'Nodes') },
    { to: '/groups', icon: Boxes, label: t('分组', 'Groups') },
    { to: '/users', icon: Users, label: t('用户', 'Users') },
    { to: '/rules', icon: ListFilter, label: t('分流规则', 'Rules') },
  ]
  const items2 = [
    { to: '/tokens', icon: KeyRound, label: t('API 与 MCP', 'API & MCP') },
    { to: '/audit', icon: ScrollText, label: t('审计日志', 'Audit log') },
    { to: '/settings', icon: Settings, label: t('设置', 'Settings') },
  ]

  const signOut = async () => {
    try {
      await post('auth/logout')
      nav('/login', { replace: true })
    } catch (e: any) {
      toast.error(e?.message || t('退出失败', 'Sign out failed'))
    }
  }

  const link = (it: (typeof items)[number]) => (
    <NavLink key={it.to} to={it.to} end={it.end} onClick={() => setMobile(false)}
      className={({ isActive }) => cn('group relative flex h-8 items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors',
        isActive ? 'bg-elev text-fg' : 'text-muted hover:bg-elev/60 hover:text-fg')}>
      {({ isActive }) => (
        <>
          {isActive && <span className="absolute left-0 top-1.5 bottom-1.5 w-[2.5px] rounded-full bg-accent" />}
          <it.icon className={cn('h-4 w-4', isActive ? 'text-fg' : 'text-subtle group-hover:text-muted')} />
          {it.label}
        </>
      )}
    </NavLink>
  )

  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center px-4"><Logo /></div>
      <nav className="flex-1 space-y-0.5 px-2.5 pt-1">
        <div className="section-kicker px-2.5 pb-1.5 pt-1">{t('控制台', 'Console')}</div>
        {items.map(link)}
        <div className="section-kicker px-2.5 pb-1.5 pt-5">{t('系统与集成', 'System')}</div>
        {items2.map(link)}
        <a href="/api/docs" target="_blank" rel="noreferrer" className="flex h-8 items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium text-muted transition-colors hover:bg-elev/60 hover:text-fg">
          <BookOpen className="h-4 w-4 text-subtle" />{t('API 文档', 'API docs')}
        </a>
      </nav>
      <div className="space-y-2 border-t border-line p-2.5">
        <ThemeLangControls />
        <Menu>
          <MenuTrigger asChild>
            <button type="button" className="flex w-full items-center gap-2.5 rounded-lg p-1.5 text-left transition-colors hover:bg-elev">
              <div className="grid h-7 w-7 shrink-0 place-items-center rounded-md border border-line bg-elev font-mono text-[11.5px] font-semibold text-fg">{initial}</div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium text-fg">{displayName}</div>
                <div className="truncate text-[11px] text-subtle">{t('管理员', 'Administrator')}</div>
              </div>
              <ChevronsUpDown className="h-3.5 w-3.5 text-subtle" />
            </button>
          </MenuTrigger>
          <MenuContent align="start">
            <MenuItem icon={<Settings />} onSelect={() => { setMobile(false); nav('/settings') }}>{t('设置', 'Settings')}</MenuItem>
            <MenuSep />
            <MenuItem icon={<LogOut />} danger onSelect={signOut}>{t('退出登录', 'Sign out')}</MenuItem>
          </MenuContent>
        </Menu>
      </div>
    </div>
  )

  return (
    <div className="flex min-h-screen bg-bg">
      <aside className="hidden w-[228px] shrink-0 border-r border-line bg-panel lg:block">
        <div className="sticky top-0 h-screen">{sidebar}</div>
      </aside>
      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 flex h-12 items-center justify-between border-b border-line bg-panel/90 px-3 backdrop-blur lg:hidden">
          <button type="button" aria-label={t('打开菜单', 'Open menu')} onClick={() => setMobile(true)}
            className="grid h-8 w-8 place-items-center rounded-lg hover:bg-elev"><MenuIcon className="h-4 w-4" /></button>
          <Logo />
          <div className="w-8" />
        </header>

        <DialogP.Root open={mobile} onOpenChange={setMobile}>
          <DialogP.Portal>
            <DialogP.Overlay className="fixed inset-0 z-40 bg-black/45 data-[state=open]:animate-fade-in lg:hidden" />
            <DialogP.Content className="fixed inset-y-0 left-0 z-50 w-[256px] border-r border-line bg-panel shadow-pop data-[state=open]:animate-slide-in-left focus:outline-none lg:hidden">
              <DialogP.Title className="sr-only">{t('导航菜单', 'Navigation menu')}</DialogP.Title>
              <DialogP.Description className="sr-only">{t('站点导航', 'Site navigation')}</DialogP.Description>
              <DialogP.Close asChild>
                <button type="button" aria-label={t('关闭菜单', 'Close menu')}
                  className="absolute right-2.5 top-3 grid h-8 w-8 place-items-center rounded-lg text-muted hover:bg-elev hover:text-fg">
                  <X className="h-4 w-4" />
                </button>
              </DialogP.Close>
              {sidebar}
            </DialogP.Content>
          </DialogP.Portal>
        </DialogP.Root>

        <main>
          <div key={loc.pathname} className="mx-auto max-w-[1260px] animate-slide-up px-4 py-6 sm:px-6 lg:px-8 lg:py-7">
            {children}
          </div>
        </main>
      </div>
    </div>
  )
}
