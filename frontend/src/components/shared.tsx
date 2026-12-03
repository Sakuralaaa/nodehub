import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { Series } from '@/lib/api'
import { bytes, cn, GROUP_COLORS } from '@/lib/format'
import { getLang, useT } from '@/lib/i18n'
import { Badge } from './ui'

export const SERIES_COLORS = ['var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)', 'var(--c5)']

const PROTO_STYLE: Record<string, string> = {
  vless: 'text-violet-600 bg-violet-500/10 ring-violet-500/20 dark:text-violet-300',
  vmess: 'text-sky-600 bg-sky-500/10 ring-sky-500/20 dark:text-sky-300',
  trojan: 'text-rose-600 bg-rose-500/10 ring-rose-500/20 dark:text-rose-300',
  hysteria2: 'text-amber-600 bg-amber-500/10 ring-amber-500/25 dark:text-amber-300',
  ss: 'text-emerald-600 bg-emerald-500/10 ring-emerald-500/20 dark:text-emerald-300',
}
const PROTO_LABEL: Record<string, string> = { vless: 'VLESS', vmess: 'VMess', trojan: 'Trojan', hysteria2: 'Hy2', ss: 'SS' }

export function ProtoBadge({ protocol, className }: { protocol: string; className?: string }) {
  return <span className={cn('inline-flex h-[20px] items-center rounded-md px-1.5 font-mono text-[11px] font-semibold ring-1 ring-inset', PROTO_STYLE[protocol] ?? 'bg-elev text-muted ring-line', className)}>{PROTO_LABEL[protocol] ?? protocol}</span>
}

export function transportLabel(e: { protocol: string; transport: string; security: string }) {
  if (e.protocol === 'hysteria2') return 'QUIC'
  const tr = e.transport === 'tcp' ? 'TCP' : e.transport.toUpperCase()
  const sec = e.security === 'reality' ? 'Reality' : e.security === 'tls' ? 'TLS' : ''
  return [tr, sec].filter(Boolean).join(' · ')
}

export function GroupChip({ name, color }: { name: string; color: string }) {
  return (
    <span className="inline-flex h-[22px] items-center gap-1.5 rounded-md bg-elev px-2 text-[11.5px] font-medium text-fg/80 ring-1 ring-inset ring-line">
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: GROUP_COLORS[color] ?? color }} />{name}
    </span>
  )
}

export function UserStatus({ status }: { status: string }) {
  const { t } = useT()
  const m: Record<string, [string, 'ok' | 'bad' | 'warn' | 'neutral']> = {
    active: [t('正常', 'Active'), 'ok'], limited: [t('超额', 'Over quota'), 'bad'], expired: [t('已过期', 'Expired'), 'warn'], disabled: [t('已停用', 'Disabled'), 'neutral'],
  }
  const [l, tone] = m[status] ?? [status, 'neutral']
  return <Badge tone={tone} dot>{l}</Badge>
}

function fmtTick(s: string, step: string) {
  const d = new Date(s)
  const zh = getLang() === 'zh'
  if (step === 'hour') return `${String(d.getHours()).padStart(2, '0')}:00`
  return zh ? `${d.getMonth() + 1}/${d.getDate()}` : d.toLocaleDateString('en', { month: 'short', day: 'numeric' })
}

function ChartTip({ active, payload, label, step, names }: any) {
  if (!active || !payload?.length) return null
  const d = new Date(label)
  const zh = getLang() === 'zh'
  const title = step === 'hour' ? d.toLocaleString(zh ? 'zh-CN' : 'en', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : d.toLocaleDateString(zh ? 'zh-CN' : 'en', { month: 'short', day: 'numeric', weekday: 'short' })
  const total = payload.reduce((a: number, p: any) => a + (p.value || 0), 0)
  return (
    <div className="min-w-[160px] rounded-lg border border-line bg-panel px-3 py-2 text-[12px] shadow-pop">
      <div className="mb-1.5 font-medium text-muted">{title}</div>
      {payload.map((p: any) => (
        <div key={p.dataKey} className="flex items-center justify-between gap-4 py-0.5">
          <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm" style={{ background: p.color }} />{names?.[p.dataKey] ?? p.dataKey}</span>
          <span className="tabular font-medium">{bytes(p.value)}</span>
        </div>
      ))}
      {payload.length > 1 && <div className="mt-1 flex justify-between border-t border-line pt-1 font-medium"><span>{zh ? '合计' : 'Total'}</span><span className="tabular">{bytes(total)}</span></div>}
    </div>
  )
}

// "Nice" byte ticks (1/2/2.5/5 × 1024^k) so the axis reads 0 · 500 MB · 1 GB instead of 954 MB.
export function byteTicks(max: number, count = 4): number[] {
  if (!max || max <= 0) return [0]
  const raw = max / count
  const k = Math.max(0, Math.floor(Math.log(raw) / Math.log(1024)))
  const unit = 1024 ** k
  const mag = 10 ** Math.floor(Math.log10(raw / unit))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag * unit).find((st) => st >= raw) ?? 10 * mag * unit
  const ticks: number[] = []
  for (let v = 0; v <= max + step * 0.999; v += step) ticks.push(v)
  return ticks
}

export function TrafficChart({ data, height = 240, mode = 'updown' }: { data: Series | undefined; height?: number; mode?: 'updown' | 'servers' }) {
  const { t } = useT()
  if (!data) return <div style={{ height }} className="animate-pulse2 rounded-lg bg-elev/50" />
  const keys = mode === 'servers' ? data.series : ['down', 'up']
  const names: Record<string, string> = mode === 'servers' ? {} : { down: t('下行', 'Download'), up: t('上行', 'Upload') }
  const colors = mode === 'servers' ? SERIES_COLORS : ['var(--c1)', 'var(--c2)']
  const interval = data.step === 'hour' ? 3 : data.points.length > 14 ? 4 : 0
  const max = Math.max(0, ...data.points.map((p) => (mode === 'servers' ? keys.reduce((a, k) => a + (p[k] || 0), 0) : Math.max(p.up || 0, p.down || 0))))
  const ticks = byteTicks(max)
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data.points} margin={{ top: 8, right: 18, left: 0, bottom: 0 }}>
        <defs>
          {keys.map((k, i) => (
            <linearGradient key={k} id={`g-${mode}-${i}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={colors[i % colors.length]} stopOpacity={0.28} />
              <stop offset="100%" stopColor={colors[i % colors.length]} stopOpacity={0} />
            </linearGradient>
          ))}
        </defs>
        <CartesianGrid vertical={false} strokeDasharray="3 3" />
        <XAxis dataKey="t" tickFormatter={(v) => fmtTick(v, data.step)} tickLine={false} axisLine={false} interval={interval} minTickGap={12} dy={6} />
        <YAxis tickFormatter={(v) => bytes(v)} ticks={ticks} domain={[0, ticks[ticks.length - 1] || 1]} tickLine={false} axisLine={false} width={62} />
        <Tooltip content={<ChartTip step={data.step} names={names} />} cursor={{ stroke: 'rgb(var(--line))', strokeWidth: 1 }} />
        {keys.map((k, i) => (
          <Area key={k} type="monotone" dataKey={k} stackId={mode === 'servers' ? 's' : undefined} stroke={colors[i % colors.length]} strokeWidth={1.75}
            fill={`url(#g-${mode}-${i})`} animationDuration={600} dot={false} activeDot={{ r: 3, strokeWidth: 0 }} />
        ))}
      </AreaChart>
    </ResponsiveContainer>
  )
}

export function MiniBars({ data, height = 44 }: { data: Series | undefined; height?: number }) {
  if (!data) return <div style={{ height }} />
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data.points.map((p) => ({ ...p, total: p.up + p.down }))} margin={{ top: 2, right: 0, left: 0, bottom: 0 }}>
        <Bar dataKey="total" fill="var(--c1)" radius={[2, 2, 0, 0]} opacity={0.85} animationDuration={500} />
      </BarChart>
    </ResponsiveContainer>
  )
}

export function Legend({ items }: { items: { label: string; color: string; value?: string }[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      {items.map((i) => (
        <span key={i.label} className="flex items-center gap-1.5 text-[12px] text-muted">
          <span className="h-2 w-2 rounded-sm" style={{ background: i.color }} />{i.label}
          {i.value && <span className="tabular font-medium text-fg">{i.value}</span>}
        </span>
      ))}
    </div>
  )
}

const REGION_HUE: Record<string, string> = {
  US: 'from-blue-500/25 to-red-500/20 text-blue-700 dark:text-blue-200', HK: 'from-red-500/25 to-rose-500/15 text-red-700 dark:text-red-200',
  SG: 'from-rose-500/25 to-red-500/10 text-rose-700 dark:text-rose-200', JP: 'from-red-500/15 to-white/5 text-red-700 dark:text-red-200',
  TW: 'from-blue-500/20 to-red-500/20 text-blue-700 dark:text-blue-200', KR: 'from-sky-500/20 to-red-500/15 text-sky-700 dark:text-sky-200',
  GB: 'from-indigo-500/25 to-red-500/15 text-indigo-700 dark:text-indigo-200', DE: 'from-amber-500/25 to-red-500/15 text-amber-700 dark:text-amber-200',
}

export function Flag({ code, size = 'md' }: { code: string; size?: 'sm' | 'md' | 'lg' }) {
  const c = (code || '').toUpperCase() || '··'
  const dims = size === 'lg' ? 'h-11 w-11 rounded-xl text-[13px]' : size === 'sm' ? 'h-5 w-7 rounded-[5px] text-[10px]' : 'h-8 w-8 rounded-lg text-[11.5px]'
  return (
    <span className={cn('grid shrink-0 place-items-center border border-line bg-gradient-to-br font-mono font-semibold tracking-wide', dims, REGION_HUE[c] ?? 'from-elev to-elev text-muted')}>{c}</span>
  )
}
