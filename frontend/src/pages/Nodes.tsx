import { Copy, Cpu, Download, FileInput, Globe, KeyRound, Link2, MoreHorizontal, Pencil, Plus, RefreshCcw, RotateCcw, Server as ServerIcon, Terminal, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Flag, ProtoBadge, transportLabel } from '@/components/shared'
import { Badge, Button, Card, CodeBlock, Confirm, Dialog, Empty, ErrorState, Field, Input, Menu, MenuContent, MenuItem, MenuSep, MenuTrigger, PageHeader, Progress, Select, Skeleton, StatusDot, Switch, Textarea, Tip } from '@/components/ui'
import { del, get, patch, post, type AgentConfigPreview, type Endpoint, type Group, type ImportPreview, type RotateSecretResult, type Server } from '@/lib/api'
import { ago, bytes, cn, date, duration, pct } from '@/lib/format'
import { usePageTitle, useQuery } from '@/lib/hooks'
import { useT } from '@/lib/i18n'

const GB = 1024 ** 3
const WD_ZH = ['一', '二', '三', '四', '五', '六', '日']
const WD_EN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const REGIONS = ['US', 'HK', 'SG', 'JP', 'TW', 'KR', 'GB', 'DE', 'NL', 'CA', 'AU']
const SS_METHODS = [
  '2022-blake3-aes-128-gcm',
  '2022-blake3-aes-256-gcm',
  '2022-blake3-chacha20-poly1305',
  'aes-256-gcm',
  'aes-128-gcm',
  'chacha20-ietf-poly1305',
]

function ServerDialog({ open, onOpenChange, server, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; server?: Server | null; onDone: () => void }) {
  const { t } = useT()
  const [f, setF] = useState<Record<string, any>>({})
  const [created, setCreated] = useState<Server | null>(null)
  const [busy, setBusy] = useState(false)
  const base = server
    ? {
      name: server.name,
      kind: server.kind,
      address: server.address,
      region: server.region,
      provider: server.provider,
      note: server.note,
      quota_gb: server.quota_bytes ? +(server.quota_bytes / GB).toFixed(2) : 0,
      reset_strategy: server.reset_strategy || 'none',
      reset_day: server.reset_strategy === 'weekly' ? Math.min(Math.max(server.reset_day || 1, 1), 7) : (server.reset_day || 1),
      google_cn: server.geo?.google_override ?? null,
      meta_cn: server.geo?.meta_override ?? null,
    }
    : { name: '', kind: 'agent', address: '', region: '', provider: '', note: '', quota_gb: 0, reset_strategy: 'monthly', reset_day: 1, google_cn: null, meta_cn: null }
  const v = { ...base, ...f }
  const set = (k: string, val: any) => setF((p) => ({ ...p, [k]: val }))
  const onStrategyChange = (strategy: string) => {
    setF((p) => {
      const curDay = Number(p.reset_day ?? base.reset_day) || 1
      const nextDay = strategy === 'weekly' ? Math.min(Math.max(curDay, 1), 7) : Math.min(Math.max(curDay, 1), 31)
      return { ...p, reset_strategy: strategy, reset_day: nextDay }
    })
  }
  const close = (o: boolean) => { if (!o) { setF({}); setCreated(null) } onOpenChange(o) }
  const save = async () => {
    setBusy(true)
    try {
      const rawDay = Number(v.reset_day) || 1
      const resetDay = v.reset_strategy === 'weekly' ? Math.min(Math.max(rawDay, 1), 7) : Math.min(Math.max(rawDay, 1), 31)
      const quotaGb = Math.max(0, Number(v.quota_gb) || 0)
      if (server) {
        const body: Record<string, any> = { ...f }
        if (body.quota_gb !== undefined) body.quota_gb = quotaGb
        if (body.reset_day !== undefined || body.reset_strategy !== undefined) {
          body.reset_strategy = v.reset_strategy
          body.reset_day = resetDay
        }
        if (Object.keys(body).length > 0) await patch(`servers/${server.id}`, body)
        toast.success(t('已保存', 'Saved'))
        close(false)
      } else {
        const s = await post<Server>('servers', {
          name: v.name.trim(),
          kind: v.kind,
          address: v.address.trim(),
          region: v.region,
          provider: v.provider.trim(),
          note: v.note.trim(),
          ...(v.kind === 'agent' ? { quota_gb: quotaGb, reset_strategy: v.reset_strategy, reset_day: resetDay } : {}),
        })
        if (s.agent_secret) setCreated(s)
        else {
          toast.success(t('已创建', 'Created'))
          close(false)
        }
      }
      onDone()
    } catch (e: any) { toast.error(e?.message || t('保存失败', 'Save failed')) } finally { setBusy(false) }
  }
  if (created) {
    return (
      <Dialog open={open} onOpenChange={close} wide title={t('服务器已创建 — 安装 Agent', 'Server created — install the agent')}
        desc={t('Agent 密钥只显示这一次，请立即保存。', 'The agent secret is shown only once — save it now.')}
        footer={<Button variant="primary" onClick={() => close(false)}>{t('完成', 'Done')}</Button>}>
        <div className="space-y-4">
          <div>
            <div className="label mb-1.5">{t('1. 在 VPS 上以 root 运行（安装 + 生成迁移预览，不改动现有配置）', '1. Run on the VPS as root (installs + dry-run migration, changes nothing yet)')}</div>
            <CodeBlock>{created.install!}</CodeBlock>
          </div>
          <div>
            <div className="label mb-1.5">{t('2. 检查预览无误后应用迁移并启动', '2. Review the proposal, then apply and start')}</div>
            <CodeBlock>{`nodehub-agent migrate -c /etc/nodehub-agent/config.json --apply
systemctl enable --now nodehub-agent
systemctl restart hysteria-server
nodehub-agent check -c /etc/nodehub-agent/config.json`}</CodeBlock>
          </div>
          <div className="rounded-lg border border-warn/30 bg-warn/5 px-3 py-2.5 text-[12.5px] text-muted">
            <span className="font-medium text-warn">{t('Agent 密钥', 'Agent secret')}: </span><code className="break-all font-mono text-fg">{created.agent_secret}</code>
          </div>
        </div>
      </Dialog>
    )
  }
  return (
    <Dialog open={open} onOpenChange={close} title={server ? t('编辑服务器', 'Edit server') : t('添加服务器', 'Add server')}
      desc={t('一台 VPS 对应一个服务器，Agent 负责同步用户和上报流量', 'One server per VPS — its agent syncs users and reports traffic')}
      footer={<><Button variant="ghost" onClick={() => close(false)}>{t('取消', 'Cancel')}</Button><Button variant="primary" loading={busy} onClick={save} disabled={!v.name.trim()}>{server ? t('保存', 'Save') : t('创建', 'Create')}</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('名称', 'Name')} className="col-span-2"><Input value={v.name} onChange={(e) => set('name', e.target.value)} placeholder="VMISS 洛杉矶" /></Field>
        <Field label={t('公网地址', 'Public address')} hint={t('分享链接里的域名/IP，可被端点覆盖', 'Domain/IP used in links; endpoints may override')} className="col-span-2"><Input value={v.address} onChange={(e) => set('address', e.target.value)} placeholder="la.example.com" /></Field>
        <Field label={t('地区', 'Region')} hint={t('留空自动识别', 'Auto-detected if empty')}>
          <Select value={v.region} onChange={(e) => set('region', e.target.value)}><option value="">—</option>{REGIONS.map((r) => <option key={r}>{r}</option>)}</Select>
        </Field>
        <Field label={t('服务商', 'Provider')}><Input value={v.provider} onChange={(e) => set('provider', e.target.value)} placeholder="VMISS" /></Field>
        {!server && (
          <Field label={t('类型', 'Kind')} className="col-span-2">
            <Select value={v.kind} onChange={(e) => set('kind', e.target.value)}>
              <option value="agent">{t('Agent 托管（用户管理 + 流量统计）', 'Agent managed (users + traffic stats)')}</option>
              <option value="static">{t('静态（仅分享链接，无统计）', 'Static (links only, no stats)')}</option>
            </Select>
          </Field>
        )}
        {v.kind === 'agent' && (
          <>
            <Field label={t('单机流量限额 (GB)', 'Server quota (GB)')} hint={t('0 不限；超额仅断开本机，不影响其他节点', '0 = unlimited; cuts off only this server')}>
              <Input type="number" min={0} step="any" value={v.quota_gb} onChange={(e) => set('quota_gb', e.target.value)} placeholder="0" />
            </Field>
            <Field as="div" label={t('限额重置周期', 'Quota reset cycle')}>
              <div className="flex gap-2">
                <Select value={v.reset_strategy} onChange={(e) => onStrategyChange(e.target.value)} className="min-w-[100px] flex-1">
                  <option value="none">{t('不重置', 'Never')}</option>
                  <option value="daily">{t('每日', 'Daily')}</option>
                  <option value="weekly">{t('每周', 'Weekly')}</option>
                  <option value="monthly">{t('每月', 'Monthly')}</option>
                </Select>
                {v.reset_strategy === 'weekly' && (
                  <Select value={String(v.reset_day)} onChange={(e) => set('reset_day', Number(e.target.value))} className="w-24">
                    {WD_ZH.map((w, i) => <option key={i} value={i + 1}>{t(`周${w}`, WD_EN[i])}</option>)}
                  </Select>
                )}
                {v.reset_strategy === 'monthly' && (
                  <Input type="number" min={1} max={31} value={v.reset_day} onChange={(e) => set('reset_day', e.target.value)} className="w-16" title="1–31" />
                )}
              </div>
            </Field>
          </>
        )}
        <Field label={t('备注', 'Note')} className="col-span-2"><Input value={v.note} onChange={(e) => set('note', e.target.value)} /></Field>
        {server && (
          <>
            <Field label={t('Google 送中过滤', 'Google CN filter')} hint={server.geo?.google_region ? `${t('自动检测', 'Detected')}: ${server.geo.google_region}` : t('自动检测跟随 Agent 上报', 'Auto follows agent probe')}>
              <Select
                value={v.google_cn === null || v.google_cn === undefined ? 'auto' : String(v.google_cn)}
                onChange={(e) => set('google_cn', e.target.value === 'auto' ? null : e.target.value === 'true')}
              >
                <option value="auto">{t('自动检测（默认）', 'Auto (default)')}</option>
                <option value="true">{t('标记送中（从 Google 分组剔除）', 'Mark CN (exclude from Google)')}</option>
                <option value="false">{t('强制正常（保留在 Google 分组）', 'Force OK (keep in Google)')}</option>
              </Select>
            </Field>
            <Field label={t('Meta 送中过滤', 'Meta CN filter')} hint={server.geo?.meta_region ? `${t('自动检测', 'Detected')}: ${server.geo.meta_region}` : t('自动检测跟随 Agent 上报', 'Auto follows agent probe')}>
              <Select
                value={v.meta_cn === null || v.meta_cn === undefined ? 'auto' : String(v.meta_cn)}
                onChange={(e) => set('meta_cn', e.target.value === 'auto' ? null : e.target.value === 'true')}
              >
                <option value="auto">{t('自动检测（默认）', 'Auto (default)')}</option>
                <option value="true">{t('标记送中（从 Meta 分组剔除）', 'Mark CN (exclude from Meta)')}</option>
                <option value="false">{t('强制正常（保留在 Meta 分组）', 'Force OK (keep in Meta)')}</option>
              </Select>
            </Field>
          </>
        )}
      </div>
    </Dialog>
  )
}

const EP_DEFAULT = {
  protocol: 'vless',
  transport: 'ws',
  security: 'tls',
  port: 443,
  host: '',
  sni: '',
  path: '',
  ws_host: '',
  service_name: '',
  alpn: '',
  fingerprint: 'chrome',
  flow: '',
  reality_pbk: '',
  reality_sid: '',
  reality_spx: '',
  allow_insecure: false,
  obfs: '',
  obfs_password: '',
  hop_ports: '',
  up_mbps: 0,
  down_mbps: 0,
  ss_method: 'aes-256-gcm',
  xray_tag: '',
  static_secret: '',
  name: '',
  enabled: true,
  dialer_proxy_endpoint_id: null as number | null,
}

function EndpointDialog({ open, onOpenChange, server, ep, seed, allServers, onDone }: {
  open: boolean
  onOpenChange: (o: boolean) => void
  server: Server | null
  ep: Endpoint | null
  seed?: Partial<Endpoint> | null
  allServers: Server[]
  onDone: () => void
}) {
  const { t } = useT()
  const [f, setF] = useState<Record<string, any>>({})
  const [busy, setBusy] = useState(false)
  const isStaticServer = server?.kind === 'static'
  const v: Record<string, any> = {
    ...EP_DEFAULT,
    managed: !isStaticServer,
    ...(seed || {}),
    ...ep,
    ...f,
  }
  const set = (k: string, val: any) => setF((p) => ({ ...p, [k]: val }))
  const close = (o: boolean) => { if (!o) setF({}); onOpenChange(o) }
  const hy = v.protocol === 'hysteria2'
  const ss = v.protocol === 'ss'
  const xrayProto = !hy && !ss
  const portNum = Number(v.port)
  const portValid = Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535
  const dialerGroups = allServers
    .map((srv) => ({
      srv,
      eps: srv.endpoints.filter((cand) => cand.id !== ep?.id),
    }))
    .filter((g) => g.eps.length > 0)

  const save = async () => {
    if (!portValid) {
      toast.error(t('端口必须在 1–65535 之间', 'Port must be between 1 and 65535'))
      return
    }
    setBusy(true)
    try {
      if (ep) {
        const body: Record<string, any> = { ...f }
        if (body.port !== undefined) body.port = portNum
        if (body.up_mbps !== undefined) body.up_mbps = Math.max(0, Number(body.up_mbps) || 0)
        if (body.down_mbps !== undefined) body.down_mbps = Math.max(0, Number(body.down_mbps) || 0)
        if (body.dialer_proxy_endpoint_id !== undefined) {
          body.dialer_proxy_endpoint_id = body.dialer_proxy_endpoint_id ? Number(body.dialer_proxy_endpoint_id) : null
        }
        if (isStaticServer) body.managed = false
        if (body.static_secret === '') delete body.static_secret
        if (body.obfs_password === '') delete body.obfs_password
        if (Object.keys(body).length > 0) await patch(`endpoints/${ep.id}`, body)
      } else {
        const body: Record<string, any> = {
          server_id: server!.id,
          name: v.name || '',
          protocol: v.protocol,
          port: portNum,
          host: v.host || '',
          managed: isStaticServer ? false : Boolean(v.managed),
          enabled: Boolean(v.enabled),
          dialer_proxy_endpoint_id: v.dialer_proxy_endpoint_id ? Number(v.dialer_proxy_endpoint_id) : null,
        }
        if (isStaticServer || !body.managed) {
          body.static_secret = v.static_secret || ''
        }
        if (ss) {
          body.transport = 'tcp'
          body.security = 'none'
          body.ss_method = v.ss_method || 'aes-256-gcm'
          if (!isStaticServer && v.xray_tag) body.xray_tag = v.xray_tag
        } else if (hy) {
          body.transport = 'tcp'
          body.security = 'tls'
          body.sni = v.sni || ''
          body.hop_ports = v.hop_ports || ''
          body.obfs = v.obfs || ''
          if (v.obfs && v.obfs_password) body.obfs_password = v.obfs_password
          body.up_mbps = Math.max(0, Number(v.up_mbps) || 0)
          body.down_mbps = Math.max(0, Number(v.down_mbps) || 0)
          body.allow_insecure = Boolean(v.allow_insecure)
        } else {
          body.transport = v.transport || 'tcp'
          body.security = v.security || 'tls'
          body.sni = v.sni || ''
          body.fingerprint = v.fingerprint || 'chrome'
          body.alpn = v.alpn || ''
          body.allow_insecure = Boolean(v.allow_insecure)
          if (['ws', 'httpupgrade', 'xhttp'].includes(body.transport)) {
            body.path = v.path || ''
            body.ws_host = v.ws_host || ''
          }
          if (body.transport === 'grpc') body.service_name = v.service_name || ''
          if (body.security === 'reality') {
            body.reality_pbk = v.reality_pbk || ''
            body.reality_sid = v.reality_sid || ''
            if (v.protocol === 'vless') body.flow = v.flow || ''
          }
          if (!isStaticServer && v.xray_tag) body.xray_tag = v.xray_tag
        }
        await post('endpoints', body)
      }
      toast.success(t('已保存', 'Saved'))
      close(false)
      onDone()
    } catch (e: any) { toast.error(e?.message || t('保存失败', 'Save failed')) } finally { setBusy(false) }
  }

  return (
    <Dialog open={open} onOpenChange={close} wide title={ep ? t('编辑端点', 'Edit endpoint') : t('添加端点', 'Add endpoint')} desc={server?.name}
      footer={<><Button variant="ghost" onClick={() => close(false)}>{t('取消', 'Cancel')}</Button><Button variant="primary" loading={busy} onClick={save} disabled={!portValid}>{t('保存', 'Save')}</Button></>}>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Field label={t('协议', 'Protocol')}>
          <Select value={v.protocol} disabled={!!ep} onChange={(e) => {
            const p = e.target.value
            setF((prev) => ({
              ...prev,
              protocol: p,
              ...(p === 'ss' ? { transport: 'tcp', security: 'none', ss_method: prev.ss_method || 'aes-256-gcm' } : {}),
            }))
          }}>
            <option value="vless">VLESS</option>
            <option value="vmess">VMess</option>
            <option value="trojan">Trojan</option>
            <option value="hysteria2">Hysteria2</option>
            <option value="ss">Shadowsocks</option>
          </Select>
        </Field>
        {xrayProto && (
          <Field label={t('传输', 'Transport')}>
            <Select value={v.transport} onChange={(e) => set('transport', e.target.value)}>
              <option value="tcp">TCP</option><option value="ws">WebSocket</option><option value="grpc">gRPC</option><option value="httpupgrade">HTTPUpgrade</option><option value="xhttp">XHTTP</option>
            </Select>
          </Field>
        )}
        {xrayProto && (
          <Field label={t('安全', 'Security')}>
            <Select value={v.security} onChange={(e) => set('security', e.target.value)}>
              <option value="tls">TLS</option><option value="reality">Reality</option><option value="none">None</option>
            </Select>
          </Field>
        )}
        {ss && (
          <Field label={t('加密方式', 'Cipher')} className="col-span-2">
            <Select value={v.ss_method || 'aes-256-gcm'} onChange={(e) => set('ss_method', e.target.value)}>
              {SS_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
            </Select>
          </Field>
        )}
        <Field label={t('端口', 'Port')}><Input type="number" min={1} max={65535} value={v.port ?? ''} onChange={(e) => set('port', e.target.value)} /></Field>
        {!ss && <Field label="SNI" className="col-span-2"><Input value={v.sni ?? ''} onChange={(e) => set('sni', e.target.value)} placeholder={v.security === 'reality' ? 'www.microsoft.com' : 'hk.example.com'} /></Field>}
        <Field label={t('连接地址（可选）', 'Host override')} className="col-span-2"><Input value={v.host ?? ''} onChange={(e) => set('host', e.target.value)} placeholder={server?.address || ''} /></Field>
        {xrayProto && ['ws', 'httpupgrade', 'xhttp'].includes(v.transport) && (
          <>
            <Field label="Path" className="col-span-2"><Input value={v.path ?? ''} onChange={(e) => set('path', e.target.value)} placeholder="/vl" /></Field>
            <Field label="Host header" className="col-span-2"><Input value={v.ws_host ?? ''} onChange={(e) => set('ws_host', e.target.value)} /></Field>
          </>
        )}
        {xrayProto && v.transport === 'grpc' && <Field label="serviceName" className="col-span-2"><Input value={v.service_name ?? ''} onChange={(e) => set('service_name', e.target.value)} /></Field>}
        {xrayProto && v.security === 'reality' && (
          <>
            <Field label={t('Reality 公钥', 'Reality public key')} className="col-span-2"><Input className="font-mono" value={v.reality_pbk ?? ''} onChange={(e) => set('reality_pbk', e.target.value)} /></Field>
            <Field label="Short ID"><Input className="font-mono" value={v.reality_sid ?? ''} onChange={(e) => set('reality_sid', e.target.value)} /></Field>
            {v.protocol === 'vless' && (
              <Field label="Flow"><Select value={v.flow ?? ''} onChange={(e) => set('flow', e.target.value)}><option value="">—</option><option value="xtls-rprx-vision">xtls-rprx-vision</option></Select></Field>
            )}
          </>
        )}
        {hy && (
          <>
            <Field label={t('端口跳跃', 'Port hopping')}><Input value={v.hop_ports ?? ''} onChange={(e) => set('hop_ports', e.target.value)} placeholder="20000-30000" /></Field>
            <Field label="Obfs"><Select value={v.obfs ?? ''} onChange={(e) => set('obfs', e.target.value)}><option value="">—</option><option value="salamander">salamander</option></Select></Field>
            {v.obfs && <Field label={t('混淆密码', 'Obfs password')} className="col-span-2"><Input value={v.obfs_password ?? ''} onChange={(e) => set('obfs_password', e.target.value)} placeholder={ep ? t('留空保持不变', 'Leave blank to keep') : ''} /></Field>}
            <Field label={t('上行 Mbps', 'Up Mbps')}><Input type="number" min={0} value={v.up_mbps ?? 0} onChange={(e) => set('up_mbps', e.target.value)} /></Field>
            <Field label={t('下行 Mbps', 'Down Mbps')}><Input type="number" min={0} value={v.down_mbps ?? 0} onChange={(e) => set('down_mbps', e.target.value)} /></Field>
          </>
        )}
        {xrayProto && v.security !== 'none' && (
          <>
            <Field label="Fingerprint"><Select value={v.fingerprint || 'chrome'} onChange={(e) => set('fingerprint', e.target.value)}>{['chrome', 'firefox', 'safari', 'edge', 'ios', 'random'].map((x) => <option key={x}>{x}</option>)}</Select></Field>
            <Field label="ALPN"><Input value={v.alpn ?? ''} onChange={(e) => set('alpn', e.target.value)} placeholder="h2,http/1.1" /></Field>
          </>
        )}
        <Field label={t('显示名称（可选）', 'Display name')} className="col-span-2"><Input value={v.name ?? ''} onChange={(e) => set('name', e.target.value)} placeholder={t('自动生成', 'auto')} /></Field>
        {server?.kind === 'agent' ? (
          !hy && <Field label={t('Xray 入站 tag', 'Xray inbound tag')} hint={t('必须与 Xray 配置中的 inbound tag 一致', 'Must match the inbound tag in the Xray config')} className="col-span-2"><Input className="font-mono" value={v.xray_tag ?? ''} onChange={(e) => set('xray_tag', e.target.value)} /></Field>
        ) : (
          <Field label={t('共享 UUID / 密码', 'Shared UUID / password')} className="col-span-2">
            <Input className="font-mono" value={v.static_secret ?? ''} placeholder={ep?.has_static_secret ? t('已设置，留空保持不变', 'Set — leave blank to keep') : ''} onChange={(e) => set('static_secret', e.target.value)} />
          </Field>
        )}
        {(!ss && (hy || v.security === 'tls')) && (
          <label className="col-span-2 flex cursor-pointer items-center gap-2.5 pt-2 text-[13px] sm:col-span-4">
            <Switch checked={!!v.allow_insecure} onChange={(x) => set('allow_insecure', x)} />
            {t('允许不安全证书 (skip-cert-verify)', 'Allow insecure certificate')}
          </label>
        )}
        <Field
          label={t('前置代理 / 链式入口（可选）', 'Dialer proxy / Relay entry (optional)')}
          hint={t('设置后，Clash (dialer-proxy) 与 sing-box (detour) 会先经该入口再转发到此落地端点；入口节点会自动放行对应用户', 'Clash (dialer-proxy) & sing-box (detour) dial this landing endpoint via the chosen entry; entry agents auto-authorize users')}
          className="col-span-2 sm:col-span-4"
        >
          <Select
            value={v.dialer_proxy_endpoint_id ? String(v.dialer_proxy_endpoint_id) : ''}
            onChange={(e) => set('dialer_proxy_endpoint_id', e.target.value ? Number(e.target.value) : null)}
          >
            <option value="">{t('— 直连（不中转）', '— Direct (no relay)')}</option>
            {dialerGroups.map(({ srv, eps }) => (
              <optgroup key={srv.id} label={`${srv.flag ? `${srv.flag} ` : ''}${srv.name}`}>
                {eps.map((cand) => (
                  <option key={cand.id} value={String(cand.id)}>
                    {cand.label} · {cand.protocol.toUpperCase()} :{cand.port}{cand.dialer_proxy_endpoint_id ? ` (${t('链式', 'chained')})` : ''}
                  </option>
                ))}
              </optgroup>
            ))}
          </Select>
        </Field>
      </div>
    </Dialog>
  )
}

function ImportDialog({ open, onOpenChange, groups, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; groups: Group[]; onDone: () => void }) {
  const { t } = useT()
  const [text, setText] = useState('')
  const [name, setName] = useState('')
  const [gids, setGids] = useState<number[]>([])
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [busy, setBusy] = useState(false)
  const run = async (commit: boolean) => {
    setBusy(true)
    try {
      if (!commit) setPreview(await post<ImportPreview>('import/preview', { text }))
      else {
        const r = await post<{ created: number }>('import', { text, server_name: name || t('导入节点', 'Imported'), group_ids: gids })
        toast.success(t(`已导入 ${r.created} 个节点`, `Imported ${r.created} nodes`))
        setText(''); setName(''); setGids([]); setPreview(null); onOpenChange(false); onDone()
      }
    } catch (e: any) { toast.error(e?.message || t('导入失败', 'Import failed')) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange} wide title={t('静态导入节点', 'Import static nodes')}
      desc={t('粘贴分享链接（vless/vmess/trojan/hysteria2/hy2/ss）、Base64 订阅或 Clash YAML。静态节点无流量统计。', 'Paste share links, a base64 subscription or a Clash YAML. Static nodes have no traffic stats.')}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>{t('取消', 'Cancel')}</Button>
        <Button variant="outline" loading={busy && !preview} onClick={() => run(false)} disabled={!text.trim()}>{t('解析预览', 'Preview')}</Button>
        <Button variant="primary" loading={busy && !!preview} onClick={() => run(true)} disabled={!preview?.nodes?.length}>{t('导入', 'Import')} {preview?.nodes?.length ? `(${preview.nodes.length})` : ''}</Button></>}>
      <div className="space-y-3">
        <Textarea rows={7} className="font-mono text-[12px]" value={text} onChange={(e) => { setText(e.target.value); setPreview(null) }} placeholder={'vless://uuid@host:443?type=ws&security=tls&path=%2Fvl#HK\nhy2://password@host:443?sni=host#HK-Hy2\n\n# 或者 Clash YAML:\nproxies:\n  - {name: SG, type: trojan, server: sg.example.com, port: 443, password: xxx}'} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('归入服务器名称', 'Static server name')}><Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('导入节点', 'Imported')} /></Field>
          <Field as="div" label={t('加入分组', 'Add to groups')}>
            <div className="flex min-h-9 flex-wrap gap-1.5 rounded-lg border border-line p-1.5">
              {groups.map((g) => (
                <button key={g.id} type="button" onClick={() => setGids((p) => p.includes(g.id) ? p.filter((x) => x !== g.id) : [...p, g.id])}
                  className={cn('h-6 rounded-[5px] px-2 text-[12px] font-medium transition-colors', gids.includes(g.id) ? 'bg-cta text-cta-fg' : 'bg-elev text-muted hover:text-fg')}>{g.name}</button>
              ))}
              {!groups.length && <span className="px-1 text-[12px] text-subtle">{t('暂无分组', 'No groups')}</span>}
            </div>
          </Field>
        </div>
        {preview && (
          <div className="overflow-hidden rounded-lg border border-line">
            {preview.nodes.map((n, i) => (
              <div key={i} className="flex items-center gap-3 border-b border-line px-3 py-2 last:border-0">
                <ProtoBadge protocol={n.type} />
                <span className="min-w-0 flex-1 truncate font-medium">{n.name || '—'}</span>
                <span className="truncate font-mono text-[12px] text-muted">{n.server}:{n.port}</span>
                {n.region && <Badge>{n.region}</Badge>}
              </div>
            ))}
            {preview.errors.map((e, i) => <div key={`e${i}`} className="bg-bad/5 px-3 py-1.5 font-mono text-[11.5px] text-bad">{e}</div>)}
          </div>
        )}
      </div>
    </Dialog>
  )
}

function redactAgentConfig(cfg: AgentConfigPreview) {
  const mask = (s: string) => (s.length > 4 ? `${s.slice(0, 4)}…` : '****')
  return {
    ...cfg,
    xray: cfg.xray
      ? {
        ...cfg.xray,
        inbounds: (cfg.xray.inbounds ?? []).map((ib) => ({
          ...ib,
          clients: (ib.clients ?? []).map((c) => ({
            ...c,
            ...(c.id ? { id: mask(c.id) } : {}),
            ...(c.password ? { password: mask(c.password) } : {}),
          })),
        })),
      }
      : undefined,
    hysteria2: cfg.hysteria2
      ? { users: Object.fromEntries(Object.entries(cfg.hysteria2.users ?? {}).map(([k, val]) => [mask(k), val])) }
      : undefined,
  }
}

function ServerCard({ s, groups, onEdit, onReload, onAddEp, onEditEp, onCloneEp }: { s: Server; groups: Group[]; onEdit: () => void; onReload: () => void; onAddEp: () => void; onEditEp: (e: Endpoint) => void; onCloneEp: (e: Endpoint) => void }) {
  const { t } = useT()
  const [confirm, setConfirm] = useState<null | 'server' | 'rotate' | 'reset' | Endpoint>(null)
  const [secret, setSecret] = useState<RotateSecretResult | null>(null)
  const [preview, setPreview] = useState<AgentConfigPreview | null>(null)
  const [togglingEp, setTogglingEp] = useState<number | null>(null)
  const sys = s.system || {}
  const groupName = (id: number) => groups.find((g) => g.id === id)?.name
  const quotaPct = s.quota_bytes ? pct(s.used_bytes, s.quota_bytes) : 0

  const loadPreview = async () => {
    try {
      setPreview(await get<AgentConfigPreview>(`servers/${s.id}/agent-config`))
    } catch (e: any) {
      toast.error(e?.message || t('获取配置预览失败', 'Failed to load agent config'))
    }
  }

  const triggerGeoCheck = async () => {
    try {
      await post(`servers/${s.id}/check-geo`)
      toast.success(t('已下发 Google / Meta 送中检测，下次心跳将更新', 'Geo probe queued for next agent heartbeat'))
      onReload()
    } catch (e: any) {
      toast.error(e?.message || t('下发检测失败', 'Failed to queue geo probe'))
    }
  }

  const toggleServer = async () => {
    try {
      await patch(`servers/${s.id}`, { enabled: !s.enabled })
      toast.success(s.enabled ? t('已停用服务器', 'Server disabled') : t('已启用服务器', 'Server enabled'))
      onReload()
    } catch (e: any) {
      toast.error(e?.message || t('操作失败', 'Action failed'))
    }
  }

  const toggleEndpoint = async (e: Endpoint, next: boolean) => {
    setTogglingEp(e.id)
    try {
      await patch(`endpoints/${e.id}`, { enabled: next })
      onReload()
    } catch (err: any) {
      toast.error(err?.message || t('更新端点状态失败', 'Failed to update endpoint'))
    } finally {
      setTogglingEp(null)
    }
  }

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-4 px-5 py-4">
        <Flag code={s.region} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[15px] font-semibold tracking-[-0.01em]">{s.name}</span>
            {s.kind === 'agent' ? (
              <Badge tone={s.online ? 'ok' : 'bad'}><StatusDot on={s.online} />{s.online ? t('在线', 'Online') : t('离线', 'Offline')}</Badge>
            ) : <Badge tone="info">{t('静态导入', 'Static')}</Badge>}
            {s.limited && <Badge tone="bad" dot>{t('超额熔断', 'Over quota')}</Badge>}
            {s.geo?.google_cn && (
              <Tip content={t('Google 识别为中国，已自动从 Google 分组剔除', 'Detected as CN by Google; auto-excluded from Google group')}>
                <span><Badge tone="bad" dot>{t('Google 送中', 'Google CN')}</Badge></span>
              </Tip>
            )}
            {s.geo?.meta_cn && (
              <Tip content={t('Meta 识别为中国，已自动从 Meta 分组剔除', 'Detected as CN by Meta; auto-excluded from Meta group')}>
                <span><Badge tone="bad" dot>{t('Meta 送中', 'Meta CN')}</Badge></span>
              </Tip>
            )}
            {!s.enabled && <Badge>{t('已停用', 'Disabled')}</Badge>}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12px] text-subtle">
            {s.provider && <span>{s.provider}</span>}
            {s.address && <span className="font-mono">{s.address}</span>}
            {s.kind === 'agent' && <span>{t('心跳', 'Heartbeat')} {ago(s.last_seen)}</span>}
            {s.note && <span className="truncate">{s.note}</span>}
          </div>
        </div>
        {s.kind === 'agent' && (
          <div className="hidden items-center gap-5 md:flex">
            {[['Xray', s.xray_version], ['Hysteria', s.hy2_version], ['Agent', s.agent_version]].map(([k, val]) => (
              <div key={k} className="text-right"><div className="text-[11px] text-subtle">{k}</div><div className="font-mono text-[12.5px]">{val || '—'}</div></div>
            ))}
            <div className="h-7 w-px bg-line" />
            <div className="text-right"><div className="text-[11px] text-subtle">{t('总流量', 'Total')}</div><div className="tabular text-[13px] font-medium">{bytes(s.total_up + s.total_down)}</div></div>
          </div>
        )}
        <div className="flex items-center gap-1">
          <Button size="sm" variant="outline" onClick={onAddEp}><Plus className="h-3.5 w-3.5" />{t('端点', 'Endpoint')}</Button>
          <Menu>
            <MenuTrigger asChild><Button size="icon-sm" variant="ghost" aria-label={t('更多操作', 'More actions')}><MoreHorizontal className="h-4 w-4" /></Button></MenuTrigger>
            <MenuContent>
              <MenuItem icon={<Pencil />} onSelect={onEdit}>{t('编辑', 'Edit')}</MenuItem>
              {s.kind === 'agent' && (
                <>
                  <MenuItem icon={<Globe />} onSelect={triggerGeoCheck}>{t('检测送中 (Google / Meta)', 'Check Google / Meta geo')}</MenuItem>
                  <MenuItem icon={<Terminal />} onSelect={loadPreview}>{t('预览 Agent 配置', 'Preview agent config')}</MenuItem>
                  <MenuItem icon={<RotateCcw />} onSelect={() => setConfirm('reset')}>{t('重置本周期流量', 'Reset cycle traffic')}</MenuItem>
                  <MenuItem icon={<KeyRound />} onSelect={() => setConfirm('rotate')}>{t('重置密钥 / 安装命令', 'Rotate secret / install cmd')}</MenuItem>
                </>
              )}
              <MenuItem icon={<RefreshCcw />} onSelect={toggleServer}>{s.enabled ? t('停用', 'Disable') : t('启用', 'Enable')}</MenuItem>
              <MenuSep />
              <MenuItem icon={<Trash2 />} danger onSelect={() => setConfirm('server')}>{t('删除服务器', 'Delete server')}</MenuItem>
            </MenuContent>
          </Menu>
        </div>
      </div>
      {s.kind === 'agent' && s.quota_bytes > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-line bg-elev/25 px-5 py-2.5 text-[12px]">
          <span className="font-medium text-muted">{t('单机限额', 'Server quota')}</span>
          <div className="min-w-[140px] flex-1 max-w-xs">
            <Progress value={quotaPct} />
          </div>
          <span className="tabular text-muted">
            <span className={cn('font-medium', quotaPct >= 100 ? 'text-bad' : quotaPct >= 80 ? 'text-warn' : 'text-fg')}>{bytes(s.used_bytes)}</span>
            {' / '}{bytes(s.quota_bytes, 0)}
            <span className="ml-1.5 text-subtle">({quotaPct.toFixed(0)}%)</span>
          </span>
          {s.next_reset && (
            <span className="text-subtle">{t('下次重置', 'Resets')} {date(s.next_reset)}</span>
          )}
          {s.limited && (
            <span className="text-bad">{t('已自动断开本机并从订阅隐藏', 'Cut off & hidden from subscriptions')}</span>
          )}
        </div>
      )}
      {s.kind === 'agent' && Array.isArray(sys.load) && sys.load.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-line bg-elev/35 px-5 py-2 text-[12px] text-muted">
          <span className="flex items-center gap-1.5"><Cpu className="h-3.5 w-3.5 text-subtle" />{t('负载', 'Load')} <span className="tabular font-mono text-fg">{sys.load.map((x) => Number(x).toFixed(2)).join(' · ')}</span></span>
          {sys.uptime != null && <span>{t('运行', 'Uptime')} <span className="text-fg">{duration(sys.uptime)}</span></span>}
          {sys.os && <span>{sys.os} · {sys.arch}</span>}
          <span>xray.service <span className={!s.online ? 'text-subtle' : sys.xray_running ? 'text-ok' : 'text-bad'}>●</span></span>
          <span>hysteria-server <span className={!s.online ? 'text-subtle' : sys.hy2_running ? 'text-ok' : 'text-bad'}>●</span></span>
          {(s.geo?.google_region || s.geo?.meta_region || s.geo?.google_override !== null || s.geo?.meta_override !== null || s.geo?.check_requested) && (
            <span className="flex items-center gap-2 border-l border-line pl-3">
              <span>Google <span className={cn('font-mono font-medium', s.geo?.google_cn ? 'text-bad' : 'text-ok')}>{s.geo?.google_region || (s.geo?.google_cn ? 'CN' : '—')}</span></span>
              <span>Meta <span className={cn('font-mono font-medium', s.geo?.meta_cn ? 'text-bad' : 'text-ok')}>{s.geo?.meta_region || (s.geo?.meta_cn ? 'CN' : '—')}</span></span>
              {s.geo?.check_requested && <span className="text-[11px] text-accent">({t('等待复测', 'probing…')})</span>}
            </span>
          )}
          {!s.online && <span className="text-[11px] text-subtle">({t('上次心跳缓存', 'last heartbeat')})</span>}
        </div>
      )}
      <div className="overflow-x-auto border-t border-line">
        <table className="w-full min-w-[760px] table-fixed text-[13px]">
          <colgroup><col className="w-[19%]" /><col className="w-[15%]" /><col className="w-[11%]" /><col className="w-[22%]" /><col className="w-[15%]" /><col className="w-[8%]" /><col className="w-[10%]" /></colgroup>
          <thead><tr className="text-left text-[11px] font-medium uppercase tracking-[0.04em] text-subtle">
            <th className="px-5 py-2 font-medium">{t('协议', 'Protocol')}</th><th className="px-3 py-2 font-medium">{t('传输', 'Transport')}</th>
            <th className="px-3 py-2 font-medium">{t('端口', 'Port')}</th><th className="px-3 py-2 font-medium">SNI / Path</th>
            <th className="px-3 py-2 font-medium">{t('分组', 'Groups')}</th><th className="px-3 py-2 font-medium">{t('模式', 'Mode')}</th>
            <th className="px-3 py-2 text-right font-medium">{t('启用', 'On')}</th></tr></thead>
          <tbody>
            {s.endpoints.map((e) => (
              <tr key={e.id} className="group border-t border-line/70 transition-colors hover:bg-elev/40">
                <td className="px-5 py-2.5">
                  <div className="flex items-center gap-2"><ProtoBadge protocol={e.protocol} /><span className="truncate text-muted">{e.name || ''}</span></div>
                  {e.dialer_proxy_endpoint_id && (
                    <div className="mt-0.5 flex items-center gap-1 truncate text-[11px] text-accent" title={e.dialer_proxy_name || `#${e.dialer_proxy_endpoint_id}`}>
                      <Link2 className="h-3 w-3 shrink-0" />
                      <span className="truncate">{t('经', 'via')} {e.dialer_proxy_name || `#${e.dialer_proxy_endpoint_id}`}</span>
                    </div>
                  )}
                </td>
                <td className="px-3 py-2.5 text-muted">{transportLabel(e)}{e.flow && <span className="ml-1 text-[11px] text-subtle">vision</span>}</td>
                <td className="tabular px-3 py-2.5 font-mono text-[12.5px]">{e.port}{e.hop_ports && <span className="text-subtle">, {e.hop_ports}</span>}</td>
                <td className="max-w-[240px] truncate px-3 py-2.5 font-mono text-[12px] text-muted">{e.sni || e.host || '—'}{e.path && <span className="text-subtle"> {e.path}</span>}</td>
                <td className="px-3 py-2.5"><div className="flex gap-1 overflow-hidden">{e.group_ids.slice(0, 2).map((g) => <Badge key={g}>{groupName(g)}</Badge>)}{e.group_ids.length > 2 && <Tip content={e.group_ids.slice(2).map(groupName).join(' · ')}><span><Badge>+{e.group_ids.length - 2}</Badge></span></Tip>}{!e.group_ids.length && <span className="text-subtle">—</span>}</div></td>
                <td className="px-3 py-2.5">{e.managed ? <Tip content={t('每个用户独立凭据，由 Agent 同步', 'Per-user credentials synced by the agent')}><span><Badge tone="accent">{t('托管', 'Managed')}</Badge></span></Tip> : <Badge tone="info">{t('静态', 'Static')}</Badge>}</td>
                <td className="px-3 py-2.5">
                  <div className="flex items-center justify-end gap-1">
                    <span className="flex gap-0.5 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
                      <Button size="icon-sm" variant="ghost" title={t('复制为新端点（可用于建链式落地）', 'Duplicate endpoint (e.g. for chained relay)')} aria-label={t('复制端点', 'Duplicate endpoint')} onClick={() => onCloneEp(e)}><Copy className="h-3.5 w-3.5" /></Button>
                      <Button size="icon-sm" variant="ghost" aria-label={t('编辑端点', 'Edit endpoint')} onClick={() => onEditEp(e)}><Pencil className="h-3.5 w-3.5" /></Button>
                      <Button size="icon-sm" variant="ghost" aria-label={t('删除端点', 'Delete endpoint')} onClick={() => setConfirm(e)}><Trash2 className="h-3.5 w-3.5" /></Button>
                    </span>
                    <Switch checked={e.enabled} disabled={togglingEp === e.id} aria-label={t('切换端点状态', 'Toggle endpoint')} onChange={(x) => toggleEndpoint(e, x)} />
                  </div>
                </td>
              </tr>
            ))}
            {!s.endpoints.length && <tr><td colSpan={7} className="px-5 py-6 text-center text-[12.5px] text-subtle">{t('暂无端点 — 运行 agent migrate --apply 会自动发现，或手动添加', 'No endpoints — `agent migrate --apply` discovers them, or add one manually')}</td></tr>}
          </tbody>
        </table>
      </div>
      <Confirm
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        danger={confirm !== 'reset'}
        title={
          confirm === 'server'
            ? t(`删除服务器「${s.name}」？`, `Delete server “${s.name}”?`)
            : confirm === 'rotate'
              ? t(`重置「${s.name}」的 Agent 密钥？`, `Rotate agent secret for “${s.name}”?`)
              : confirm === 'reset'
                ? t(`重置「${s.name}」本周期流量？`, `Reset cycle traffic for “${s.name}”?`)
                : t('删除此端点？', 'Delete this endpoint?')
        }
        message={
          confirm === 'rotate'
            ? t('旧密钥将立即失效，VPS 上的 Agent 在更新密钥或重新运行安装命令前会停止上报与同步。', 'The current secret will stop working immediately until updated on the VPS.')
            : confirm === 'reset'
              ? t('将清零该服务器当前周期的流量计数；若此前因超额熔断，将自动恢复节点与订阅。', 'Zeroes current-cycle usage on this server; restores service immediately if over quota.')
              : undefined
        }
        confirmText={confirm === 'rotate' ? t('重置密钥', 'Rotate secret') : confirm === 'reset' ? t('重置流量', 'Reset traffic') : undefined}
        onConfirm={async () => {
          if (confirm === 'server') {
            await del(`servers/${s.id}`)
            toast.success(t('已删除', 'Deleted'))
            onReload()
          } else if (confirm === 'rotate') {
            const res = await post<RotateSecretResult>(`servers/${s.id}/rotate-secret`)
            setSecret(res)
            toast.success(t('已生成新密钥', 'New secret issued'))
          } else if (confirm === 'reset') {
            await post(`servers/${s.id}/reset-traffic`)
            toast.success(t('已重置服务器流量', 'Server traffic reset'))
            onReload()
          } else if (confirm) {
            await del(`endpoints/${confirm.id}`)
            toast.success(t('已删除', 'Deleted'))
            onReload()
          }
        }}
      />
      <Dialog open={!!secret} onOpenChange={(o) => !o && setSecret(null)} wide title={t('新的 Agent 密钥', 'New agent secret')} desc={t('旧密钥已失效。重新运行安装命令，或更新 /etc/nodehub-agent/config.json 中的 secret。', 'Old secret revoked. Re-run the installer or update `secret` in /etc/nodehub-agent/config.json.')}>
        {secret && <div className="space-y-3"><CodeBlock>{secret.install}</CodeBlock><CodeBlock>{secret.agent_secret}</CodeBlock></div>}
      </Dialog>
      <Dialog open={!!preview} onOpenChange={(o) => !o && setPreview(null)} wide title={t('Agent 将应用的配置（凭据已脱敏）', 'Config the agent will apply (credentials redacted)')} desc={`revision ${preview?.revision ?? ''}`}>
        {preview && <CodeBlock>{JSON.stringify(redactAgentConfig(preview), null, 2)}</CodeBlock>}
      </Dialog>
    </Card>
  )
}

export default function Nodes() {
  const { t } = useT()
  usePageTitle(t('节点', 'Nodes'))
  const servers = useQuery((sig) => get<Server[]>('servers', undefined, sig), [], { interval: 30000 })
  const groups = useQuery((sig) => get<Group[]>('groups', undefined, sig), [])
  const [srvDlg, setSrvDlg] = useState<{ open: boolean; server?: Server | null }>({ open: false })
  const [epDlg, setEpDlg] = useState<{ open: boolean; server: Server | null; ep: Endpoint | null; seed?: Partial<Endpoint> | null }>({ open: false, server: null, ep: null, seed: null })
  const [imp, setImp] = useState(false)
  const reload = () => { servers.reload(); groups.reload() }
  const cloneEndpoint = (s: Server, ep: Endpoint) => {
    const { id: _id, group_ids: _g, server_name: _sn, label, has_static_secret: _hs, dialer_proxy_name: _dpn, ...rest } = ep
    setEpDlg({
      open: true,
      server: s,
      ep: null,
      seed: { ...rest, name: `${label} · ${t('链式', 'Relay')}`, dialer_proxy_endpoint_id: null },
    })
  }
  return (
    <>
      <PageHeader title={t('节点', 'Nodes')} desc={t('服务器（VPS）与其入站端点。Agent 托管的端点为每个用户生成独立凭据。', 'Servers and their inbound endpoints. Agent-managed endpoints get per-user credentials.')}
        actions={<>
          <Button variant="outline" onClick={() => setImp(true)}><FileInput className="h-4 w-4" />{t('导入节点', 'Import')}</Button>
          <Button variant="outline" onClick={() => window.open('/agent/install.sh', '_blank', 'noopener,noreferrer')}><Download className="h-4 w-4" />install.sh</Button>
          <Button variant="primary" onClick={() => setSrvDlg({ open: true })}><Plus className="h-4 w-4" />{t('添加服务器', 'Add server')}</Button>
        </>} />
      <div className="space-y-3">
        {servers.error && !servers.data && <Card><ErrorState error={servers.error} onRetry={reload} /></Card>}
        {servers.data?.map((s) => (
          <ServerCard key={s.id} s={s} groups={groups.data ?? []} onReload={reload} onEdit={() => setSrvDlg({ open: true, server: s })}
            onAddEp={() => setEpDlg({ open: true, server: s, ep: null, seed: null })}
            onEditEp={(ep) => setEpDlg({ open: true, server: s, ep, seed: null })}
            onCloneEp={(ep) => cloneEndpoint(s, ep)} />
        ))}
        {servers.loading && !servers.data && [0, 1].map((i) => <Skeleton key={i} className="h-48 rounded-xl" />)}
        {servers.data?.length === 0 && <Card><Empty icon={<ServerIcon />} title={t('还没有服务器', 'No servers yet')} desc={t('添加一台 VPS 并安装 Agent，或直接导入分享链接。', 'Add a VPS and install the agent, or import share links.')} action={<Button variant="primary" onClick={() => setSrvDlg({ open: true })}><Plus className="h-4 w-4" />{t('添加服务器', 'Add server')}</Button>} /></Card>}
      </div>
      <ServerDialog open={srvDlg.open} server={srvDlg.server} onOpenChange={(o) => setSrvDlg({ open: o, server: o ? srvDlg.server : null })} onDone={reload} />
      <EndpointDialog open={epDlg.open} server={epDlg.server} ep={epDlg.ep} seed={epDlg.seed} allServers={servers.data ?? []} onOpenChange={(o) => setEpDlg((p) => ({ ...p, open: o }))} onDone={reload} />
      <ImportDialog open={imp} onOpenChange={setImp} groups={groups.data ?? []} onDone={reload} />
    </>
  )
}
