// Thin fetch wrapper: cookie session + double-submit CSRF token.
export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

function csrf(): string {
  const m = document.cookie.match(/(?:^|; )nh_csrf=([^;]+)/)
  return m ? decodeURIComponent(m[1]) : ''
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; query?: Record<string, any> } = {}): Promise<T> {
  const method = opts.method ?? 'GET'
  let url = path.startsWith('/') ? path : `/api/v1/${path}`
  if (opts.query) {
    const q = new URLSearchParams()
    Object.entries(opts.query).forEach(([k, v]) => v !== undefined && v !== null && v !== '' && q.set(k, String(v)))
    const s = q.toString()
    if (s) url += `?${s}`
  }
  const headers: Record<string, string> = {}
  if (opts.body !== undefined) headers['content-type'] = 'application/json'
  if (method !== 'GET') headers['x-csrf-token'] = csrf()
  const res = await fetch(url, { method, headers, credentials: 'same-origin', body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined })
  if (res.status === 401 && !path.includes('auth/login') && !location.pathname.startsWith('/login') && !location.pathname.startsWith('/s/')) {
    location.href = '/login'
  }
  const text = await res.text()
  let data: any = text
  try { data = text ? JSON.parse(text) : null } catch { /* plain */ }
  if (!res.ok) {
    const d = data?.detail
    const msg = typeof d === 'string' ? d : Array.isArray(d) ? d.map((e: any) => `${(e.loc || []).slice(1).join('.')}: ${e.msg}`).join('; ') : d?.message ?? res.statusText
    throw new ApiError(res.status, msg)
  }
  return data as T
}

export const get = <T = any>(p: string, query?: Record<string, any>) => api<T>(p, { query })
export const post = <T = any>(p: string, body?: unknown) => api<T>(p, { method: 'POST', body: body ?? {} })
export const patch = <T = any>(p: string, body: unknown) => api<T>(p, { method: 'PATCH', body })
export const put = <T = any>(p: string, body: unknown) => api<T>(p, { method: 'PUT', body })
export const del = <T = any>(p: string) => api<T>(p, { method: 'DELETE' })

// ---- types
export interface Endpoint {
  id: number; server_id: number; name: string; protocol: string; transport: string; security: string; port: number
  host: string; sni: string; path: string; ws_host: string; service_name: string; alpn: string; fingerprint: string
  flow: string; reality_pbk: string; reality_sid: string; reality_spx: string; allow_insecure: boolean; obfs: string
  hop_ports: string; up_mbps: number; down_mbps: number; ss_method: string; managed: boolean; xray_tag: string
  enabled: boolean; sort_order: number; label: string; server_name: string; has_static_secret: boolean; group_ids: number[]
}
export interface Server {
  id: number; name: string; kind: 'agent' | 'static'; address: string; region: string; flag: string; region_name: string
  provider: string; note: string; enabled: boolean; online: boolean; last_seen: string | null; agent_version: string
  xray_version: string; hy2_version: string; system: Record<string, any>; total_up: number; total_down: number
  endpoints: Endpoint[]; agent_secret_hint: string; agent_secret?: string; install?: string
}
export interface Group {
  id: number; name: string; description: string; color: string; endpoint_ids: number[]; server_ids: number[]
  user_count: number; user_ids: number[]; shared: User | null; shared_urls?: SubUrls
}
export interface SubUrls { page: string; auto: string; clash: string; v2ray: string; singbox: string }
export interface User {
  id: number; username: string; note: string; enabled: boolean; status: 'active' | 'disabled' | 'expired' | 'limited'
  token: string; group_ids: number[]; groups: { id: number; name: string; color: string }[]; quota_bytes: number
  used_up: number; used_down: number; used_bytes: number; lifetime_used: number; reset_strategy: string; reset_day: number
  next_reset: string | null; last_reset_at: string | null; expire_at: string | null; last_sub_at: string | null
  last_sub_ua: string; created_at: string; urls?: SubUrls; uuid?: string; password?: string; email: string
}
export interface Token { id: number; name: string; prefix: string; scope: string; created_at: string; last_used_at: string | null; expires_at: string | null; revoked: boolean; token?: string }
export interface Series { range: string; step: string; points: Record<string, any>[]; series: string[]; total_up: number; total_down: number }
