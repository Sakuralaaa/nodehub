import { BookOpen, ChevronsUpDown, KeyRound, Languages, LayoutDashboard, LogOut, Monitor, Moon, ScrollText, Server, Settings, Sun, Users, Boxes, Menu as MenuIcon, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { post } from '@/lib/api'
import { cn } from '@/lib/format'
import { useT, useTheme, type Theme } from '@/lib/i18n'
import { Menu, MenuContent, MenuItem, MenuSep, MenuTrigger } from './ui'

export function Logo({ className }: { className?: string }) {
  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <svg viewBox="0 0 32 32" className="h-7 w-7 shrink-0">
        <defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#8b5cf6" /><stop offset="1" stopColor="#06b6d4" /></linearGradient></defs>
        <rect width="32" height="32" rx="8" fill="url(#lg)" />
        <path d="M10 11 16 22 22 11" stroke="#fff" strokeWidth="1.6" fill="none" opacity=".7" />
        <circle cx="10" cy="11" r="3" fill="#fff" /><circle cx="22" cy="11" r="3" fill="#fff" opacity=".85" /><circle cx="16" cy="22" r="3.4" fill="#fff" />
      </svg>
      <span className="text-[15px] font-semibold tracking-[-0.02em]">NodeHub</span>
    </div>
  )
}

export function ThemeLangControls({ compact }: { compact?: boolean }) {
  const [theme, setTheme] = useTheme()
  const { lang, setLang, t } = useT()
  const icons: Record<Theme, ReactNode> = { light: <Sun className="h-3.5 w-3.5" />, dark: <Moon className="h-3.5 w-3.5" />, system: <Monitor className="h-3.5 w-3.5" /> }
  return (
    <div className={cn('flex items-center gap-1', compact && 'gap-0.5')}>
      <div className="inline-flex rounded-lg bg-elev p-0.5">
        {(['light', 'dark', 'system'] as Theme[]).map((k) => (
          <button key={k} title={k} onClick={() => setTheme(k)} className={cn('grid h-6 w-7 place-items-center rounded-md transition-all', theme === k ? 'bg-panel text-fg shadow-card' : 'text-subtle hover:text-fg')}>{icons[k]}</button>
        ))}
      </div>
      <button onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')} title={t('切换语言', 'Switch language')}
        className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[12px] font-medium text-muted hover:bg-elev hover:text-fg">
        <Languages className="h-3.5 w-3.5" />{lang === 'zh' ? 'EN' : '中'}
      </button>
    </div>
  )
}

export default function Layout({ children }: { children: ReactNode }) {
  const { t } = useT()
  const nav = useNavigate()
  const loc = useLocation()
  const [mobile, setMobile] = useState(false)
  const items = [
    { to: '/', icon: LayoutDashboard, label: t('仪表盘', 'Dashboard'), end: true },
    { to: '/nodes', icon: Server, label: t('节点', 'Nodes') },
    { to: '/groups', icon: Boxes, label: t('分组', 'Groups') },
    { to: '/users', icon: Users, label: t('用户', 'Users') },
  ]
  const items2 = [
    { to: '/tokens', icon: KeyRound, label: t('API 与 MCP', 'API & MCP') },
    { to: '/audit', icon: ScrollText, label: t('审计日志', 'Audit log') },
    { to: '/settings', icon: Settings, label: t('设置', 'Settings') },
  ]
  const link = (it: (typeof items)[number]) => (
    <NavLink key={it.to} to={it.to} end={it.end} onClick={() => setMobile(false)}
      className={({ isActive }) => cn('group flex h-8 items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors',
        isActive ? 'bg-elev text-fg' : 'text-muted hover:bg-elev/60 hover:text-fg')}>
      {({ isActive }) => <><it.icon className={cn('h-4 w-4', isActive ? 'text-accent' : 'text-subtle group-hover:text-muted')} />{it.label}</>}
    </NavLink>
  )
  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center px-4"><Logo /></div>
      <nav className="flex-1 space-y-0.5 px-2.5 pt-1">
        {items.map(link)}
        <div className="px-2.5 pb-1.5 pt-5 text-[11px] font-medium uppercase tracking-wider text-subtle">{t('自动化', 'Automation')}</div>
        {items2.map(link)}
        <a href="/api/docs" target="_blank" rel="noreferrer" className="flex h-8 items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium text-muted hover:bg-elev/60 hover:text-fg">
          <BookOpen className="h-4 w-4 text-subtle" />{t('API 文档', 'API docs')}
        </a>
      </nav>
      <div className="space-y-2 border-t border-line p-2.5">
        <ThemeLangControls />
        <Menu>
          <MenuTrigger asChild>
            <button className="flex w-full items-center gap-2.5 rounded-lg p-1.5 text-left hover:bg-elev">
              <div className="grid h-7 w-7 place-items-center rounded-full bg-gradient-to-br from-violet-500 to-cyan-500 text-[12px] font-semibold text-white">A</div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium">admin</div>
                <div className="truncate text-[11.5px] text-subtle">{t('管理员', 'Administrator')}</div>
              </div>
              <ChevronsUpDown className="h-3.5 w-3.5 text-subtle" />
            </button>
          </MenuTrigger>
          <MenuContent align="start">
            <MenuItem icon={<Settings />} onSelect={() => nav('/settings')}>{t('设置', 'Settings')}</MenuItem>
            <MenuSep />
            <MenuItem icon={<LogOut />} danger onSelect={async () => { await post('auth/logout'); nav('/login') }}>{t('退出登录', 'Sign out')}</MenuItem>
          </MenuContent>
        </Menu>
      </div>
    </div>
  )
  return (
    <div className="flex min-h-screen">
      <aside className="hidden w-[232px] shrink-0 border-r border-line bg-panel/60 lg:block"><div className="sticky top-0 h-screen">{sidebar}</div></aside>
      <div className="min-w-0 flex-1">
      <div className="sticky top-0 z-30 flex h-12 items-center justify-between border-b border-line bg-panel/80 px-3 backdrop-blur lg:hidden">
        <button onClick={() => setMobile(true)} className="grid h-8 w-8 place-items-center rounded-lg hover:bg-elev"><MenuIcon className="h-4 w-4" /></button>
        <Logo />
        <div className="w-8" />
      </div>
      {mobile && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/40 animate-fade-in" onClick={() => setMobile(false)} />
          <aside className="absolute inset-y-0 left-0 w-[260px] border-r border-line bg-panel animate-slide-up">
            <button onClick={() => setMobile(false)} className="absolute right-2 top-3 grid h-8 w-8 place-items-center rounded-lg hover:bg-elev"><X className="h-4 w-4" /></button>
            {sidebar}
          </aside>
        </div>
      )}
      <main>
        <div key={loc.pathname} className="mx-auto max-w-[1280px] animate-slide-up px-4 py-6 sm:px-6 lg:px-8 lg:py-8">{children}</div>
      </main>
      </div>
    </div>
  )
}
