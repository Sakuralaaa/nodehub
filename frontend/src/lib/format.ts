import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'
import { getLang } from './i18n'

export const cn = (...c: ClassValue[]) => twMerge(clsx(c))

export function bytes(n: number | null | undefined, digits = 1): string {
  if (!n || n <= 0) return '0 B'
  const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), u.length - 1)
  const v = n / 1024 ** i
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(digits)} ${u[i]}`
}

export function bytesParts(n: number): [string, string] {
  const [v, u] = bytes(n).split(' ')
  return [v, u]
}

export function pct(used: number, total: number): number {
  if (!total || total <= 0) return 0
  return Math.max(0, Math.min(100, (used / total) * 100))
}

export function parseDate(s: string | null | undefined): Date | null {
  if (!s) return null
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? null : d
}

export function toLocalDateInput(s: string | null | undefined): string {
  const d = parseDate(s)
  if (!d) return ''
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function localDateOffset(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return toLocalDateInput(d.toISOString())
}

export function ago(s: string | null | undefined): string {
  const d = parseDate(s)
  if (!d) return '—'
  const zh = getLang() === 'zh'
  const sec = Math.round((Date.now() - d.getTime()) / 1000)
  const fut = sec < 0
  const a = Math.abs(sec)
  const f = (n: number, zu: string, eu: string) => (zh ? `${n} ${zu}${fut ? '后' : '前'}` : fut ? `in ${n}${eu}` : `${n}${eu} ago`)
  if (a < 45) return zh ? (fut ? '马上' : '刚刚') : fut ? 'soon' : 'just now'
  if (a < 3600) return f(Math.round(a / 60), '分钟', 'm')
  if (a < 86400) return f(Math.round(a / 3600), '小时', 'h')
  return f(Math.round(a / 86400), '天', 'd')
}

export function date(s: string | null | undefined, withTime = false): string {
  const d = parseDate(s)
  if (!d) return '—'
  const opts: Intl.DateTimeFormatOptions = { year: 'numeric', month: '2-digit', day: '2-digit' }
  if (withTime) Object.assign(opts, { hour: '2-digit', minute: '2-digit', hour12: false })
  return d.toLocaleString(getLang() === 'zh' ? 'zh-CN' : 'en-CA', opts)
}

export function daysLeft(s: string | null | undefined): number | null {
  const d = parseDate(s)
  return d ? Math.ceil((d.getTime() - Date.now()) / 86400000) : null
}

export function duration(sec: number): string {
  const zh = getLang() === 'zh'
  const safe = Math.max(0, Math.floor(sec || 0))
  const d = Math.floor(safe / 86400)
  const h = Math.floor((safe % 86400) / 3600)
  return zh ? `${d} 天 ${h} 小时` : `${d}d ${h}h`
}

export async function copy(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch { /* fallback below */ }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.readOnly = true
    ta.style.position = 'fixed'
    ta.style.top = '-9999px'
    ta.style.left = '-9999px'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    return ok
  } catch {
    return false
  }
}

export const GROUP_COLORS: Record<string, string> = {
  violet: '#6366f1',
  emerald: '#15803d',
  amber: '#d97706',
  sky: '#2563eb',
  rose: '#e11d48',
  slate: '#64748b',
  cyan: '#0d9488',
  lime: '#65a30d',
}
