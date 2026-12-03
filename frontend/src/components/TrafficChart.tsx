import { useId } from 'react'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { Series } from '@/lib/api'
import { bytes, parseDate } from '@/lib/format'
import { getLang, useT } from '@/lib/i18n'

export const SERIES_COLORS = ['var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)', 'var(--c5)']

function fmtTick(s: string, step: string) {
  const d = parseDate(s)
  if (!d) return ''
  const zh = getLang() === 'zh'
  if (step === 'hour') return `${String(d.getHours()).padStart(2, '0')}:00`
  return zh ? `${d.getMonth() + 1}/${d.getDate()}` : d.toLocaleDateString('en', { month: 'short', day: 'numeric' })
}

function ChartTip({ active, payload, label, step, names }: any) {
  if (!active || !payload?.length) return null
  const d = parseDate(label)
  const zh = getLang() === 'zh'
  const title = d
    ? (step === 'hour'
      ? d.toLocaleString(zh ? 'zh-CN' : 'en', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
      : d.toLocaleDateString(zh ? 'zh-CN' : 'en', { month: 'short', day: 'numeric', weekday: 'short' }))
    : String(label ?? '')
  const total = payload.reduce((a: number, p: any) => a + (p.value || 0), 0)
  return (
    <div className="min-w-[164px] rounded-lg border border-line bg-panel px-3 py-2 text-[12px] shadow-pop">
      <div className="mb-1.5 font-medium text-muted">{title}</div>
      {payload.map((p: any) => (
        <div key={p.dataKey} className="flex items-center justify-between gap-4 py-0.5">
          <span className="flex items-center gap-1.5 text-fg/90"><span className="h-2 w-2 rounded-[2px]" style={{ background: p.color }} />{names?.[p.dataKey] ?? p.dataKey}</span>
          <span className="tabular font-medium text-fg">{bytes(p.value)}</span>
        </div>
      ))}
      {payload.length > 1 && <div className="mt-1 flex justify-between border-t border-line pt-1 font-medium text-fg"><span>{zh ? '合计' : 'Total'}</span><span className="tabular">{bytes(total)}</span></div>}
    </div>
  )
}

// "Nice" byte ticks (1/2/2.5/5 × 1024^k) so the axis reads cleanly.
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
  const uid = useId().replace(/:/g, '')
  if (!data) return <div style={{ height }} className="animate-pulse2 rounded-lg bg-elev/50" />
  if (!data.points.length) {
    return <div style={{ height }} className="grid place-items-center text-[12.5px] text-subtle">{t('暂无流量数据', 'No traffic data yet')}</div>
  }
  const keys = mode === 'servers' ? data.series : ['down', 'up']
  const names: Record<string, string> = mode === 'servers' ? {} : { down: t('下行', 'Download'), up: t('上行', 'Upload') }
  const colors = mode === 'servers' ? SERIES_COLORS : ['var(--c1)', 'var(--c2)']
  const interval = data.step === 'hour' ? 3 : data.points.length > 14 ? 4 : 0
  const max = Math.max(0, ...data.points.map((p) => (mode === 'servers' ? keys.reduce((a, k) => a + (p[k] || 0), 0) : Math.max(p.up || 0, p.down || 0))))
  const ticks = byteTicks(max)
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data.points} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
        <defs>
          {keys.map((k, i) => (
            <linearGradient key={k} id={`g-${uid}-${i}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={colors[i % colors.length]} stopOpacity={0.2} />
              <stop offset="100%" stopColor={colors[i % colors.length]} stopOpacity={0.01} />
            </linearGradient>
          ))}
        </defs>
        <CartesianGrid vertical={false} strokeDasharray="3 3" />
        <XAxis dataKey="t" tickFormatter={(v) => fmtTick(v, data.step)} tickLine={false} axisLine={false} interval={interval} minTickGap={12} dy={6} />
        <YAxis tickFormatter={(v) => bytes(v)} ticks={ticks} domain={[0, ticks[ticks.length - 1] || 1]} tickLine={false} axisLine={false} width={62} />
        <Tooltip content={<ChartTip step={data.step} names={names} />} cursor={{ stroke: 'rgb(var(--line))', strokeWidth: 1 }} />
        {keys.map((k, i) => (
          <Area key={k} type="monotone" dataKey={k} stackId={mode === 'servers' ? 's' : undefined} stroke={colors[i % colors.length]} strokeWidth={1.75}
            fill={`url(#g-${uid}-${i})`} animationDuration={450} dot={false} activeDot={{ r: 3, strokeWidth: 0 }} />
        ))}
      </AreaChart>
    </ResponsiveContainer>
  )
}

export function Legend({ items }: { items: { label: string; color: string; value?: string }[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      {items.map((i) => (
        <span key={i.label} className="flex items-center gap-1.5 text-[12px] text-muted">
          <span className="h-2 w-2 rounded-[2px]" style={{ background: i.color }} />{i.label}
          {i.value && <span className="tabular font-medium text-fg">{i.value}</span>}
        </span>
      ))}
    </div>
  )
}
