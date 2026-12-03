import { cn, GROUP_COLORS } from '@/lib/format'
import { useT } from '@/lib/i18n'
import { Badge } from './ui'

const PROTO_STYLE: Record<string, string> = {
  vless: 'text-blue-700 bg-blue-500/10 ring-blue-500/20 dark:text-blue-300',
  vmess: 'text-teal-700 bg-teal-500/10 ring-teal-500/20 dark:text-teal-300',
  trojan: 'text-rose-700 bg-rose-500/10 ring-rose-500/20 dark:text-rose-300',
  hysteria2: 'text-amber-700 bg-amber-500/10 ring-amber-500/25 dark:text-amber-300',
  ss: 'text-emerald-700 bg-emerald-500/10 ring-emerald-500/20 dark:text-emerald-300',
}
const PROTO_LABEL: Record<string, string> = { vless: 'VLESS', vmess: 'VMess', trojan: 'Trojan', hysteria2: 'Hy2', ss: 'SS' }

export function ProtoBadge({ protocol, className }: { protocol: string; className?: string }) {
  return (
    <span className={cn('inline-flex h-[20px] items-center rounded-[5px] px-1.5 font-mono text-[11px] font-semibold ring-1 ring-inset', PROTO_STYLE[protocol] ?? 'bg-elev text-muted ring-line', className)}>
      {PROTO_LABEL[protocol] ?? protocol}
    </span>
  )
}

export function transportLabel(e: { protocol: string; transport: string; security: string }) {
  if (e.protocol === 'hysteria2') return 'QUIC'
  if (e.protocol === 'ss') return 'TCP / UDP'
  const tr = e.transport === 'tcp' ? 'TCP' : (e.transport || 'tcp').toUpperCase()
  const sec = e.security === 'reality' ? 'Reality' : e.security === 'tls' ? 'TLS' : ''
  return [tr, sec].filter(Boolean).join(' · ')
}

export function GroupChip({ name, color }: { name: string; color: string }) {
  return (
    <span className="inline-flex h-[21px] items-center gap-1.5 rounded-[5px] bg-elev px-2 text-[11.5px] font-medium text-fg/85 ring-1 ring-inset ring-line">
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: GROUP_COLORS[color] ?? color }} />{name}
    </span>
  )
}

export function UserStatus({ status }: { status: string }) {
  const { t } = useT()
  const m: Record<string, [string, 'ok' | 'bad' | 'warn' | 'neutral']> = {
    active: [t('正常', 'Active'), 'ok'],
    limited: [t('超额', 'Over quota'), 'bad'],
    expired: [t('已过期', 'Expired'), 'warn'],
    disabled: [t('已停用', 'Disabled'), 'neutral'],
  }
  const [l, tone] = m[status] ?? [status, 'neutral']
  return <Badge tone={tone} dot>{l}</Badge>
}

export function Flag({ code, size = 'md' }: { code: string; size?: 'sm' | 'md' | 'lg' }) {
  const c = (code || '').toUpperCase() || '··'
  const dims = size === 'lg' ? 'h-10 w-10 rounded-lg text-[12.5px]' : size === 'sm' ? 'h-5 w-7 rounded-[4px] text-[10px]' : 'h-8 w-8 rounded-lg text-[11px]'
  return (
    <span className={cn('grid shrink-0 place-items-center border border-line bg-elev font-mono font-semibold tracking-wider text-fg/80', dims)}>
      {c}
    </span>
  )
}
