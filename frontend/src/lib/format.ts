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
  if (!total) return 0
  return Math.min(100, (used / total) * 100)
}

export function parseDate(s: string | null | undefined): Date | null {
  return s ? new Date(s) : null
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
  const d = Math.floor(sec / 86400)
  const h = Math.floor((sec % 86400) / 3600)
  return zh ? `${d} 天 ${h} 小时` : `${d}d ${h}h`
}

export async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    document.body.appendChild(ta)
    ta.select()
    document.execCommand('copy')
    ta.remove()
  }
}

export const GROUP_COLORS: Record<string, string> = {
  violet: '#8b5cf6', emerald: '#10b981', amber: '#f59e0b', sky: '#0ea5e9', rose: '#f43f5e', slate: '#64748b', cyan: '#06b6d4', lime: '#84cc16',
}
