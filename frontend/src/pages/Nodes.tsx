import { Cpu, Download, FileInput, KeyRound, MoreHorizontal, Pencil, Plus, RefreshCcw, Server as ServerIcon, Terminal, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Flag, ProtoBadge, transportLabel } from '@/components/shared'
import { Badge, Button, Card, CodeBlock, Confirm, Dialog, Empty, Field, Input, Menu, MenuContent, MenuItem, MenuSep, MenuTrigger, PageHeader, Select, Skeleton, StatusDot, Switch, Textarea, Tip } from '@/components/ui'
import { del, get, patch, post, type Endpoint, type Group, type Server } from '@/lib/api'
import { ago, bytes, cn, duration } from '@/lib/format'
import { useQuery } from '@/lib/hooks'
import { useT } from '@/lib/i18n'

const REGIONS = ['US', 'HK', 'SG', 'JP', 'TW', 'KR', 'GB', 'DE', 'NL', 'CA', 'AU']

function ServerDialog({ open, onOpenChange, server, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; server?: Server | null; onDone: () => void }) {
  const { t } = useT()
  const [f, setF] = useState<any>({})
  const [created, setCreated] = useState<Server | null>(null)
  const [busy, setBusy] = useState(false)
  const v = { name: '', kind: 'agent', address: '', region: '', provider: '', note: '', ...server, ...f }
  const set = (k: string, val: any) => setF((p: any) => ({ ...p, [k]: val }))
  const close = (o: boolean) => { if (!o) { setF({}); setCreated(null) } onOpenChange(o) }
  const save = async () => {
    setBusy(true)
    try {
      if (server) {
        await patch(`servers/${server.id}`, f)
        toast.success(t('已保存', 'Saved'))
        close(false)
      } else {
        const s = await post<Server>('servers', v)
        if (s.agent_secret) setCreated(s)
        else close(false)
      }
      onDone()
    } catch (e: any) { toast.error(e.message) } finally { setBusy(false) }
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
      footer={<><Button variant="ghost" onClick={() => close(false)}>{t('取消', 'Cancel')}</Button><Button variant="primary" loading={busy} onClick={save} disabled={!v.name}>{server ? t('保存', 'Save') : t('创建', 'Create')}</Button></>}>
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
        <Field label={t('备注', 'Note')} className="col-span-2"><Input value={v.note} onChange={(e) => set('note', e.target.value)} /></Field>
      </div>
    </Dialog>
  )
}

const EP_DEFAULT: Partial<Endpoint> = { protocol: 'vless', transport: 'ws', security: 'tls', port: 443, fingerprint: 'chrome', managed: true, enabled: true }

function EndpointDialog({ open, onOpenChange, server, ep, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; server: Server | null; ep: Endpoint | null; onDone: () => void }) {
  const { t } = useT()
  const [f, setF] = useState<any>({})
  const [busy, setBusy] = useState(false)
  const v: any = { ...EP_DEFAULT, ...ep, ...f }
  const set = (k: string, val: any) => setF((p: any) => ({ ...p, [k]: val }))
  const close = (o: boolean) => { if (!o) setF({}); onOpenChange(o) }
  const hy = v.protocol === 'hysteria2'
  const save = async () => {
    setBusy(true)
    try {
      if (ep) await patch(`endpoints/${ep.id}`, f)
      else await post('endpoints', { ...v, server_id: server!.id })
      toast.success(t('已保存', 'Saved'))
      close(false)
      onDone()
    } catch (e: any) { toast.error(e.message) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onOpenChange={close} wide title={ep ? t('编辑端点', 'Edit endpoint') : t('添加端点', 'Add endpoint')} desc={server?.name}
      footer={<><Button variant="ghost" onClick={() => close(false)}>{t('取消', 'Cancel')}</Button><Button variant="primary" loading={busy} onClick={save}>{t('保存', 'Save')}</Button></>}>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Field label={t('协议', 'Protocol')}>
          <Select value={v.protocol} disabled={!!ep} onChange={(e) => set('protocol', e.target.value)}>
            <option value="vless">VLESS</option><option value="vmess">VMess</option><option value="trojan">Trojan</option><option value="hysteria2">Hysteria2</option><option value="ss">Shadowsocks</option>
          </Select>
        </Field>
        {!hy && <Field label={t('传输', 'Transport')}><Select value={v.transport} onChange={(e) => set('transport', e.target.value)}><option value="tcp">TCP</option><option value="ws">WebSocket</option><option value="grpc">gRPC</option><option value="httpupgrade">HTTPUpgrade</option><option value="xhttp">XHTTP</option></Select></Field>}
        {!hy && <Field label={t('安全', 'Security')}><Select value={v.security} onChange={(e) => set('security', e.target.value)}><option value="tls">TLS</option><option value="reality">Reality</option><option value="none">None</option></Select></Field>}
        <Field label={t('端口', 'Port')}><Input type="number" value={v.port} onChange={(e) => set('port', Number(e.target.value))} /></Field>
        <Field label="SNI" className="col-span-2"><Input value={v.sni} onChange={(e) => set('sni', e.target.value)} placeholder={v.security === 'reality' ? 'www.microsoft.com' : 'hk.example.com'} /></Field>
        <Field label={t('连接地址（可选）', 'Host override')} className="col-span-2"><Input value={v.host} onChange={(e) => set('host', e.target.value)} placeholder={server?.address || ''} /></Field>
        {['ws', 'httpupgrade', 'xhttp'].includes(v.transport) && !hy && <>
          <Field label="Path" className="col-span-2"><Input value={v.path} onChange={(e) => set('path', e.target.value)} placeholder="/vl" /></Field>
          <Field label="Host header" className="col-span-2"><Input value={v.ws_host} onChange={(e) => set('ws_host', e.target.value)} /></Field>
        </>}
        {v.transport === 'grpc' && !hy && <Field label="serviceName" className="col-span-2"><Input value={v.service_name} onChange={(e) => set('service_name', e.target.value)} /></Field>}
        {v.security === 'reality' && !hy && <>
          <Field label={t('Reality 公钥', 'Reality public key')} className="col-span-2"><Input className="font-mono" value={v.reality_pbk} onChange={(e) => set('reality_pbk', e.target.value)} /></Field>
          <Field label="Short ID"><Input className="font-mono" value={v.reality_sid} onChange={(e) => set('reality_sid', e.target.value)} /></Field>
          <Field label="Flow"><Select value={v.flow} onChange={(e) => set('flow', e.target.value)}><option value="">—</option><option value="xtls-rprx-vision">xtls-rprx-vision</option></Select></Field>
        </>}
        {hy && <>
          <Field label={t('端口跳跃', 'Port hopping')}><Input value={v.hop_ports} onChange={(e) => set('hop_ports', e.target.value)} placeholder="20000-30000" /></Field>
          <Field label="Obfs"><Select value={v.obfs} onChange={(e) => set('obfs', e.target.value)}><option value="">—</option><option value="salamander">salamander</option></Select></Field>
          {v.obfs && <Field label={t('混淆密码', 'Obfs password')} className="col-span-2"><Input value={v.obfs_password ?? ''} onChange={(e) => set('obfs_password', e.target.value)} /></Field>}
          <Field label={t('上行 Mbps', 'Up Mbps')}><Input type="number" value={v.up_mbps} onChange={(e) => set('up_mbps', Number(e.target.value))} /></Field>
          <Field label={t('下行 Mbps', 'Down Mbps')}><Input type="number" value={v.down_mbps} onChange={(e) => set('down_mbps', Number(e.target.value))} /></Field>
        </>}
        <Field label="Fingerprint"><Select value={v.fingerprint} onChange={(e) => set('fingerprint', e.target.value)}>{['chrome', 'firefox', 'safari', 'edge', 'ios', 'random'].map((x) => <option key={x}>{x}</option>)}</Select></Field>
        <Field label="ALPN"><Input value={v.alpn} onChange={(e) => set('alpn', e.target.value)} placeholder="h2,http/1.1" /></Field>
        <Field label={t('显示名称（可选）', 'Display name')} className="col-span-2"><Input value={v.name} onChange={(e) => set('name', e.target.value)} placeholder={t('自动生成', 'auto')} /></Field>
        {server?.kind === 'agent' ? (
          !hy && <Field label={t('Xray 入站 tag', 'Xray inbound tag')} hint={t('必须与 Xray 配置中的 inbound tag 一致', 'Must match the inbound tag in the Xray config')} className="col-span-2"><Input className="font-mono" value={v.xray_tag} onChange={(e) => set('xray_tag', e.target.value)} /></Field>
        ) : (
          <Field label={t('共享 UUID / 密码', 'Shared UUID / password')} className="col-span-2"><Input className="font-mono" value={v.static_secret ?? ''} onChange={(e) => { set('static_secret', e.target.value); set('managed', false) }} /></Field>
        )}
        <label className="col-span-2 flex items-center gap-2.5 pt-5 text-[13px] sm:col-span-4"><Switch checked={!!v.allow_insecure} onChange={(x) => set('allow_insecure', x)} />{t('允许不安全证书 (skip-cert-verify)', 'Allow insecure certificate')}</label>
      </div>
    </Dialog>
  )
}

function ImportDialog({ open, onOpenChange, groups, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; groups: Group[]; onDone: () => void }) {
  const { t } = useT()
  const [text, setText] = useState('')
  const [name, setName] = useState('')
  const [gids, setGids] = useState<number[]>([])
  const [preview, setPreview] = useState<any>(null)
  const [busy, setBusy] = useState(false)
  const run = async (commit: boolean) => {
    setBusy(true)
    try {
      if (!commit) setPreview(await post('import/preview', { text }))
      else {
        const r = await post<any>('import', { text, server_name: name || t('导入节点', 'Imported'), group_ids: gids })
        toast.success(t(`已导入 ${r.created} 个节点`, `Imported ${r.created} nodes`))
        setText(''); setPreview(null); onOpenChange(false); onDone()
      }
    } catch (e: any) { toast.error(e.message) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange} wide title={t('静态导入节点', 'Import static nodes')}
      desc={t('粘贴分享链接（vless/vmess/trojan/hysteria2/hy2/ss）、Base64 订阅或 Clash YAML。静态节点无流量统计。', 'Paste share links, a base64 subscription or a Clash YAML. Static nodes have no traffic stats.')}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>{t('取消', 'Cancel')}</Button>
        <Button variant="outline" loading={busy && !preview} onClick={() => run(false)} disabled={!text.trim()}>{t('解析预览', 'Preview')}</Button>
        <Button variant="primary" loading={busy && !!preview} onClick={() => run(true)} disabled={!preview?.nodes?.length}>{t('导入', 'Import')} {preview?.nodes?.length ? `(${preview.nodes.length})` : ''}</Button></>}>
      <div className="space-y-3">
        <Textarea rows={7} className="font-mono text-[12px]" value={text} onChange={(e) => { setText(e.target.value); setPreview(null) }} placeholder={'vless://uuid@host:443?type=ws&security=tls&path=%2Fvl#HK\nhy2://password@host:443?sni=host#HK-Hy2\n\n# 或者 Clash YAML:\nproxies:\n  - {name: SG, type: trojan, server: sg.example.com, port: 443, password: xxx}'} />
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('归入服务器名称', 'Static server name')}><Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('导入节点', 'Imported')} /></Field>
          <Field label={t('加入分组', 'Add to groups')}>
            <div className="flex min-h-9 flex-wrap gap-1.5 rounded-lg border border-line p-1.5">
              {groups.map((g) => (
                <button key={g.id} onClick={() => setGids((p) => p.includes(g.id) ? p.filter((x) => x !== g.id) : [...p, g.id])}
                  className={cn('h-6 rounded-md px-2 text-[12px] font-medium transition-colors', gids.includes(g.id) ? 'bg-accent text-white' : 'bg-elev text-muted hover:text-fg')}>{g.name}</button>
              ))}
            </div>
          </Field>
        </div>
        {preview && (
          <div className="overflow-hidden rounded-lg border border-line">
            {preview.nodes.map((n: any, i: number) => (
              <div key={i} className="flex items-center gap-3 border-b border-line px-3 py-2 last:border-0">
                <ProtoBadge protocol={n.type} />
                <span className="min-w-0 flex-1 truncate font-medium">{n.name || '—'}</span>
                <span className="truncate font-mono text-[12px] text-muted">{n.server}:{n.port}</span>
                {n.region && <Badge>{n.region}</Badge>}
              </div>
            ))}
            {preview.errors.map((e: string, i: number) => <div key={`e${i}`} className="bg-bad/5 px-3 py-1.5 font-mono text-[11.5px] text-bad">{e}</div>)}
          </div>
        )}
      </div>
    </Dialog>
  )
}

function ServerCard({ s, groups, onEdit, onReload, onAddEp, onEditEp }: { s: Server; groups: Group[]; onEdit: () => void; onReload: () => void; onAddEp: () => void; onEditEp: (e: Endpoint) => void }) {
  const { t } = useT()
  const [confirm, setConfirm] = useState<null | 'server' | Endpoint>(null)
  const [secret, setSecret] = useState<any>(null)
  const [preview, setPreview] = useState<any>(null)
  const sys = s.system || {}
  const groupName = (id: number) => groups.find((g) => g.id === id)?.name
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
            <div className="h-8 w-px bg-line" />
            <div className="text-right"><div className="text-[11px] text-subtle">{t('总流量', 'Total')}</div><div className="tabular text-[13px] font-medium">{bytes(s.total_up + s.total_down)}</div></div>
          </div>
        )}
        <div className="flex items-center gap-1">
          <Button size="sm" variant="outline" onClick={onAddEp}><Plus className="h-3.5 w-3.5" />{t('端点', 'Endpoint')}</Button>
          <Menu>
            <MenuTrigger asChild><Button size="icon-sm" variant="ghost"><MoreHorizontal className="h-4 w-4" /></Button></MenuTrigger>
            <MenuContent>
              <MenuItem icon={<Pencil />} onSelect={onEdit}>{t('编辑', 'Edit')}</MenuItem>
              {s.kind === 'agent' && <>
                <MenuItem icon={<Terminal />} onSelect={async () => setPreview(await get(`servers/${s.id}/agent-config`))}>{t('预览 Agent 配置', 'Preview agent config')}</MenuItem>
                <MenuItem icon={<KeyRound />} onSelect={async () => setSecret(await post(`servers/${s.id}/rotate-secret`))}>{t('重置密钥 / 安装命令', 'Rotate secret / install cmd')}</MenuItem>
              </>}
              <MenuItem icon={<RefreshCcw />} onSelect={async () => { await patch(`servers/${s.id}`, { enabled: !s.enabled }); onReload() }}>{s.enabled ? t('停用', 'Disable') : t('启用', 'Enable')}</MenuItem>
              <MenuSep />
              <MenuItem icon={<Trash2 />} danger onSelect={() => setConfirm('server')}>{t('删除服务器', 'Delete server')}</MenuItem>
            </MenuContent>
          </Menu>
        </div>
      </div>
      {s.kind === 'agent' && sys.load && (
        <div className="flex flex-wrap gap-x-6 gap-y-1 border-t border-line bg-elev/30 px-5 py-2 text-[12px] text-muted">
          <span className="flex items-center gap-1.5"><Cpu className="h-3.5 w-3.5 text-subtle" />{t('负载', 'Load')} <span className="tabular text-fg">{(sys.load as number[]).map((x) => x.toFixed(2)).join(' · ')}</span></span>
          {sys.uptime && <span>{t('运行', 'Uptime')} <span className="text-fg">{duration(sys.uptime)}</span></span>}
          {sys.os && <span>{sys.os} · {sys.arch}</span>}
          <span>xray.service <span className={sys.xray_running ? 'text-ok' : 'text-bad'}>●</span></span>
          <span>hysteria-server <span className={sys.hy2_running ? 'text-ok' : 'text-bad'}>●</span></span>
        </div>
      )}
      <div className="overflow-x-auto border-t border-line">
        <table className="w-full min-w-[760px] table-fixed text-[13px]">
          <colgroup><col className="w-[19%]" /><col className="w-[15%]" /><col className="w-[11%]" /><col className="w-[23%]" /><col className="w-[16%]" /><col className="w-[8%]" /><col className="w-[8%]" /></colgroup>
          <thead><tr className="text-left text-[11.5px] font-medium text-subtle">
            <th className="px-5 py-2 font-medium">{t('协议', 'Protocol')}</th><th className="px-3 py-2 font-medium">{t('传输', 'Transport')}</th>
            <th className="px-3 py-2 font-medium">{t('端口', 'Port')}</th><th className="px-3 py-2 font-medium">SNI / Path</th>
            <th className="px-3 py-2 font-medium">{t('分组', 'Groups')}</th><th className="px-3 py-2 font-medium">{t('模式', 'Mode')}</th>
            <th className="w-[90px] px-3 py-2 text-right font-medium">{t('启用', 'On')}</th></tr></thead>
          <tbody>
            {s.endpoints.map((e) => (
              <tr key={e.id} className="group border-t border-line/70 transition-colors hover:bg-elev/40">
                <td className="px-5 py-2.5"><div className="flex items-center gap-2"><ProtoBadge protocol={e.protocol} /><span className="truncate text-muted">{e.name || ''}</span></div></td>
                <td className="px-3 py-2.5 text-muted">{transportLabel(e)}{e.flow && <span className="ml-1 text-[11px] text-subtle">vision</span>}</td>
                <td className="tabular px-3 py-2.5 font-mono text-[12.5px]">{e.port}{e.hop_ports && <span className="text-subtle">, {e.hop_ports}</span>}</td>
                <td className="max-w-[240px] truncate px-3 py-2.5 font-mono text-[12px] text-muted">{e.sni || e.host || '—'}{e.path && <span className="text-subtle"> {e.path}</span>}</td>
                <td className="px-3 py-2.5"><div className="flex gap-1 overflow-hidden">{e.group_ids.slice(0, 2).map((g) => <Badge key={g}>{groupName(g)}</Badge>)}{e.group_ids.length > 2 && <Tip content={e.group_ids.slice(2).map(groupName).join(" · ")}><span><Badge>+{e.group_ids.length - 2}</Badge></span></Tip>}{!e.group_ids.length && <span className="text-subtle">—</span>}</div></td>
                <td className="px-3 py-2.5">{e.managed ? <Tip content={t('每个用户独立凭据，由 Agent 同步', 'Per-user credentials synced by the agent')}><span><Badge tone="accent">{t('托管', 'Managed')}</Badge></span></Tip> : <Badge tone="info">{t('静态', 'Static')}</Badge>}</td>
                <td className="px-3 py-2.5">
                  <div className="flex items-center justify-end gap-1">
                    <span className="flex gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                      <Button size="icon-sm" variant="ghost" onClick={() => onEditEp(e)}><Pencil className="h-3.5 w-3.5" /></Button>
                      <Button size="icon-sm" variant="ghost" onClick={() => setConfirm(e)}><Trash2 className="h-3.5 w-3.5" /></Button>
                    </span>
                    <Switch checked={e.enabled} onChange={async (x) => { await patch(`endpoints/${e.id}`, { enabled: x }); onReload() }} />
                  </div>
                </td>
              </tr>
            ))}
            {!s.endpoints.length && <tr><td colSpan={7} className="px-5 py-6 text-center text-[12.5px] text-subtle">{t('暂无端点 — 运行 agent migrate --apply 会自动发现，或手动添加', 'No endpoints — `agent migrate --apply` discovers them, or add one manually')}</td></tr>}
          </tbody>
        </table>
      </div>
      <Confirm open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)} title={confirm === 'server' ? t(`删除服务器「${s.name}」？`, `Delete server “${s.name}”?`) : t('删除此端点？', 'Delete this endpoint?')}
        onConfirm={async () => { if (confirm === 'server') await del(`servers/${s.id}`); else if (confirm) await del(`endpoints/${(confirm as Endpoint).id}`); toast.success(t('已删除', 'Deleted')); onReload() }} />
      <Dialog open={!!secret} onOpenChange={(o) => !o && setSecret(null)} wide title={t('新的 Agent 密钥', 'New agent secret')} desc={t('旧密钥已失效。重新运行安装命令，或更新 /etc/nodehub-agent/config.json 中的 secret。', 'Old secret revoked. Re-run the installer or update `secret` in /etc/nodehub-agent/config.json.')}>
        {secret && <div className="space-y-3"><CodeBlock>{secret.install}</CodeBlock><CodeBlock>{secret.agent_secret}</CodeBlock></div>}
      </Dialog>
      <Dialog open={!!preview} onOpenChange={(o) => !o && setPreview(null)} wide title={t('Agent 将应用的配置', 'Config the agent will apply')} desc={`revision ${preview?.revision ?? ''}`}>
        {preview && <CodeBlock>{JSON.stringify({ ...preview, hysteria2: { users: Object.fromEntries(Object.entries(preview.hysteria2.users).map(([k, v]) => [k.slice(0, 4) + '…', v])) } }, null, 2)}</CodeBlock>}
      </Dialog>
    </Card>
  )
}

export default function Nodes() {
  const { t } = useT()
  const servers = useQuery(() => get<Server[]>('servers'), [], { interval: 30000 })
  const groups = useQuery(() => get<Group[]>('groups'), [])
  const [srvDlg, setSrvDlg] = useState<{ open: boolean; server?: Server | null }>({ open: false })
  const [epDlg, setEpDlg] = useState<{ open: boolean; server: Server | null; ep: Endpoint | null }>({ open: false, server: null, ep: null })
  const [imp, setImp] = useState(false)
  const reload = () => { servers.reload(); groups.reload() }
  return (
    <>
      <PageHeader title={t('节点', 'Nodes')} desc={t('服务器（VPS）与其入站端点。Agent 托管的端点为每个用户生成独立凭据。', 'Servers and their inbound endpoints. Agent-managed endpoints get per-user credentials.')}
        actions={<>
          <Button variant="outline" onClick={() => setImp(true)}><FileInput className="h-4 w-4" />{t('导入节点', 'Import')}</Button>
          <Button variant="outline" onClick={() => window.open('/agent/install.sh', '_blank')}><Download className="h-4 w-4" />install.sh</Button>
          <Button variant="primary" onClick={() => setSrvDlg({ open: true })}><Plus className="h-4 w-4" />{t('添加服务器', 'Add server')}</Button>
        </>} />
      <div className="space-y-3">
        {servers.data?.map((s) => (
          <ServerCard key={s.id} s={s} groups={groups.data ?? []} onReload={reload} onEdit={() => setSrvDlg({ open: true, server: s })}
            onAddEp={() => setEpDlg({ open: true, server: s, ep: null })} onEditEp={(ep) => setEpDlg({ open: true, server: s, ep })} />
        ))}
        {servers.loading && !servers.data && [0, 1].map((i) => <Skeleton key={i} className="h-48 rounded-xl" />)}
        {servers.data?.length === 0 && <Card><Empty icon={<ServerIcon />} title={t('还没有服务器', 'No servers yet')} desc={t('添加一台 VPS 并安装 Agent，或直接导入分享链接。', 'Add a VPS and install the agent, or import share links.')} action={<Button variant="primary" onClick={() => setSrvDlg({ open: true })}><Plus className="h-4 w-4" />{t('添加服务器', 'Add server')}</Button>} /></Card>}
      </div>
      <ServerDialog open={srvDlg.open} server={srvDlg.server} onOpenChange={(o) => setSrvDlg({ open: o, server: o ? srvDlg.server : null })} onDone={reload} />
      <EndpointDialog open={epDlg.open} server={epDlg.server} ep={epDlg.ep} onOpenChange={(o) => setEpDlg((p) => ({ ...p, open: o }))} onDone={reload} />
      <ImportDialog open={imp} onOpenChange={setImp} groups={groups.data ?? []} onDone={reload} />
    </>
  )
}

