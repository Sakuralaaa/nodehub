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

export async function api<T = unknown>(
  path: string,
  opts: { method?: string; body?: unknown; query?: Record<string, unknown>; signal?: AbortSignal } = {},
): Promise<T> {
  const method = opts.method ?? 'GET'
  let url = path.startsWith('/') ? path : `/api/v1/${path}`
  if (opts.query) {
    const q = new URLSearchParams()
    Object.entries(opts.query).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') q.set(k, String(v))
    })
    const s = q.toString()
    if (s) url += `?${s}`
  }
  const headers: Record<string, string> = {}
  if (opts.body !== undefined) headers['content-type'] = 'application/json'
  if (method !== 'GET') headers['x-csrf-token'] = csrf()
  const res = await fetch(url, {
    method,
    headers,
    credentials: 'same-origin',
    signal: opts.signal,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  })
  // Let Guard handle auth/me cleanly via React Router state; only hard-redirect on mid-session 401.
  const isAuthEndpoint = path.includes('auth/login') || path.includes('auth/me')
  if (res.status === 401 && !isAuthEndpoint && !location.pathname.startsWith('/login') && !location.pathname.startsWith('/s/')) {
    const next = encodeURIComponent(location.pathname + location.search)
    location.href = `/login?next=${next}`
    throw new ApiError(401, 'Session expired')
  }
  const text = await res.text()
  let data: any = text
  try { data = text ? JSON.parse(text) : null } catch { /* plain text */ }
  if (!res.ok) {
    const d = data?.detail
    const msg = typeof d === 'string'
      ? d
      : Array.isArray(d)
        ? d.map((e: any) => `${(e.loc || []).slice(1).join('.')}: ${e.msg}`).join('; ')
        : d?.message ?? res.statusText
    throw new ApiError(res.status, msg)
  }
  return data as T
}

export const get = <T = unknown>(p: string, query?: Record<string, unknown>, signal?: AbortSignal) =>
  api<T>(p, { query, signal })
export const post = <T = unknown>(p: string, body?: unknown) => api<T>(p, { method: 'POST', body: body ?? {} })
export const patch = <T = unknown>(p: string, body: unknown) => api<T>(p, { method: 'PATCH', body })
export const put = <T = unknown>(p: string, body: unknown) => api<T>(p, { method: 'PUT', body })
export const del = <T = unknown>(p: string) => api<T>(p, { method: 'DELETE' })

// ---- types
export interface AuthMe {
  actor: string
  scope: string
  via: string
}

export interface Endpoint {
  id: number; server_id: number; name: string; protocol: string; transport: string; security: string; port: number
  host: string; sni: string; path: string; ws_host: string; service_name: string; alpn: string; fingerprint: string
  flow: string; reality_pbk: string; reality_sid: string; reality_spx: string; allow_insecure: boolean; obfs: string
  hop_ports: string; up_mbps: number; down_mbps: number; ss_method: string; managed: boolean; xray_tag: string
  enabled: boolean; sort_order: number; dialer_proxy_endpoint_id: number | null; dialer_proxy_name?: string
  label: string; server_name: string; has_static_secret: boolean; group_ids: number[]
}

export interface ServerSystem {
  load?: number[]
  uptime?: number
  os?: string
  arch?: string
  hostname?: string
  xray_running?: boolean
  hy2_running?: boolean
}

export interface ServerGeo {
  google_region: string
  google_cn: boolean
  google_override: boolean | null
  meta_region: string
  meta_cn: boolean
  meta_override: boolean | null
  checked_at: string | null
  check_requested: boolean
}

export interface Server {
  id: number; name: string; kind: 'agent' | 'static'; address: string; region: string; flag: string; region_name: string
  provider: string; note: string; enabled: boolean; online: boolean; last_seen: string | null; agent_version: string
  xray_version: string; hy2_version: string; system: ServerSystem; geo?: ServerGeo; total_up: number; total_down: number
  quota_bytes: number; used_up: number; used_down: number; used_bytes: number; limited: boolean
  reset_strategy: string; reset_day: number; next_reset: string | null; last_reset_at: string | null
  endpoints: Endpoint[]; agent_secret_hint: string; agent_secret?: string; install?: string
}

export interface SubUrls { page: string; auto: string; clash: string; v2ray: string; singbox: string }

export interface Group {
  id: number; name: string; description: string; color: string; endpoint_ids: number[]; server_ids: number[]
  user_count: number; user_ids: number[]; shared: User | null; shared_urls?: SubUrls
}

export interface User {
  id: number; username: string; note: string; enabled: boolean; status: 'active' | 'disabled' | 'expired' | 'limited'
  token: string; group_ids: number[]; groups: { id: number; name: string; color: string }[]; quota_bytes: number
  used_up: number; used_down: number; used_bytes: number; lifetime_used: number; reset_strategy: string; reset_day: number
  next_reset: string | null; last_reset_at: string | null; expire_at: string | null; last_sub_at: string | null
  last_sub_ua: string; created_at: string; urls?: SubUrls; uuid?: string; password?: string; email: string
}

export interface UserLink {
  name: string
  type: string
  dialer_proxy?: string
  link: string
}

export interface Token {
  id: number; name: string; prefix: string; scope: 'read' | 'write' | 'admin'; created_at: string
  last_used_at: string | null; expires_at: string | null; revoked: boolean; token?: string
}

export interface Series {
  range: string; step: string; points: Record<string, any>[]; series: string[]; total_up: number; total_down: number
}

export interface DashboardSummary {
  servers: { total: number; agent: number; online: number; limited?: number; static: number }
  endpoints: number
  groups: number
  users: { total: number; active?: number; limited?: number; expired?: number; disabled?: number }
  traffic_24h: { up: number; down: number }
  traffic_prev_24h: { up: number; down: number }
  traffic_30d: { up: number; down: number }
  near_quota: { id: number; username: string; used_bytes: number; quota_bytes: number }[]
  expiring_soon: { id: number; username: string; expire_at: string }[]
  servers_near_quota?: { id: number; name: string; used_bytes: number; quota_bytes: number; limited: boolean }[]
}

export interface TopUserItem {
  user_id: number; username: string; up: number; down: number; total: number; quota_bytes: number; used_bytes: number
}

export interface ServerTrafficItem {
  server_id: number; name: string; region: string; up: number; down: number
}

export interface AuditLogItem {
  id: number; ts: string; actor: string; action: string; target: string; detail: Record<string, unknown>; ip: string
}

export interface PanelSettings {
  site_title: string
  public_url: string
  sub_update_hours: string | number | null
  support_url: string
  announcement: string
  timezone?: string
}

export interface SubInfo {
  username: string
  status: 'active' | 'disabled' | 'expired' | 'limited'
  used_up: number
  used_down: number
  quota_bytes: number
  expire_at: string | null
  reset_strategy: string
  next_reset: string | null
  groups: string[]
  nodes: { name: string; type: string; region: string; dialer_proxy?: string; link: string }[]
  urls: SubUrls
  site_title: string
  announcement: string
  support_url: string
}

export interface ImportPreview {
  nodes: { type: string; name?: string; server: string; port: number; region?: string }[]
  errors: string[]
}

export interface RotateSecretResult {
  agent_secret: string
  install: string
}

export interface AgentConfigPreview {
  revision: string
  report_interval: number
  xray?: { inbounds?: { tag: string; protocol: string; clients?: Record<string, string>[] }[] }
  hysteria2?: { users?: Record<string, string> }
}

export interface ClashConfig {
  rules_text: string
  base_yaml: string
  custom_rules: boolean
  custom_base: boolean
  default_rules_text: string
  default_base_yaml: string
  available_targets: string[]
}

export interface ClashPreview {
  yaml: string
  rule_count: number
}
