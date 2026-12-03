import { ExternalLink, KeyRound, MoreHorizontal, Pencil, Plus, QrCode, RefreshCcw, RotateCcw, Search, Trash2, UserPlus, Users as UsersIcon } from 'lucide-react'
import QRCode from 'qrcode'
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { GroupChip, ProtoBadge, TrafficChart, UserStatus } from '@/components/shared'
import { Button, Card, Confirm, CopyButton, Dialog, Drawer, Empty, Field, Input, Menu, MenuContent, MenuItem, MenuSep, MenuTrigger, PageHeader, Progress, Segmented, Select, Skeleton, Switch } from '@/components/ui'
import { del, get, patch, post, type Group, type Series, type User } from '@/lib/api'
import { ago, bytes, cn, date, daysLeft, GROUP_COLORS, pct } from '@/lib/format'
import { useQuery } from '@/lib/hooks'
import { useT } from '@/lib/i18n'

const GB = 1024 ** 3

function resetText(u: User, t: (a: string, b: string) => string) {
  const wd = ['一', '二', '三', '四', '五', '六', '日']
  const wdEn = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
  switch (u.reset_strategy) {
    case 'daily': return t('每日', 'Daily')
    case 'weekly': return t(`每周${wd[u.reset_day - 1]}`, `Weekly · ${wdEn[u.reset_day - 1]}`)
    case 'monthly': return t(`每月 ${u.reset_day} 日`, `Monthly · day ${u.reset_day}`)
    default: return t('不重置', 'Never')
  }
}

function UserDialog({ open, onOpenChange, user, groups, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; user: User | null; groups: Group[]; onDone: () => void }) {
  const { t } = useT()
  const [f, setF] = useState<any>({})
  const [busy, setBusy] = useState(false)
  const base = user ? { username: user.username, note: user.note, enabled: user.enabled, group_ids: user.group_ids, quota_gb: +(user.quota_bytes / GB).toFixed(2), reset_strategy: user.reset_strategy, reset_day: user.reset_day, expire: user.expire_at ? user.expire_at.slice(0, 10) : '' }
    : { username: '', note: '', enabled: true, group_ids: [], quota_gb: 100, reset_strategy: 'monthly', reset_day: 1, expire: '' }
  const v = { ...base, ...f }
  const set = (k: string, val: any) => setF((p: any) => ({ ...p, [k]: val }))
  const close = (o: boolean) => { if (!o) setF({}); onOpenChange(o) }
  const save = async () => {
    setBusy(true)
    try {
      const body: any = { username: v.username, note: v.note, enabled: v.enabled, group_ids: v.group_ids, quota_gb: Number(v.quota_gb) || 0, reset_strategy: v.reset_strategy, reset_day: Number(v.reset_day) || 1 }
      if (v.expire) body.expire_at = new Date(`${v.expire}T23:59:59`).toISOString()
      else if (user) body.clear_expire = true
      if (user) await patch(`users/${user.id}`, body)
      else await post('users', body)
      toast.success(t('已保存', 'Saved'))
      close(false)
      onDone()
    } catch (e: any) { toast.error(e.message) } finally { setBusy(false) }
  }
  const presets = [[t('1 个月', '1 mo'), 30], [t('3 个月', '3 mo'), 90], [t('1 年', '1 yr'), 365]] as const
  return (
    <Dialog open={open} onOpenChange={close} wide title={user ? t('编辑用户', 'Edit user') : t('新建用户', 'New user')}
      footer={<><Button variant="ghost" onClick={() => close(false)}>{t('取消', 'Cancel')}</Button><Button variant="primary" loading={busy} onClick={save} disabled={!v.username}>{t('保存', 'Save')}</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('用户名', 'Username')}><Input value={v.username} onChange={(e) => set('username', e.target.value)} placeholder="zhang.wei" /></Field>
        <Field label={t('设备备注', 'Device note')}><Input value={v.note} onChange={(e) => set('note', e.target.value)} placeholder={t('MacBook / iPhone', 'MacBook / iPhone')} /></Field>
        <Field label={t('分组', 'Groups')} className="col-span-2">
          <div className="flex flex-wrap gap-1.5">
            {groups.map((g) => {
              const on = v.group_ids.includes(g.id)
              return (
                <button key={g.id} onClick={() => set('group_ids', on ? v.group_ids.filter((x: number) => x !== g.id) : [...v.group_ids, g.id])}
                  className={cn('inline-flex h-8 items-center gap-2 rounded-lg border px-3 text-[12.5px] font-medium transition-all', on ? 'border-accent/50 bg-accent/10 text-fg' : 'border-line text-muted hover:border-subtle hover:text-fg')}>
                  <span className="h-2 w-2 rounded-full" style={{ background: GROUP_COLORS[g.color] }} />{g.name}<span className="text-[11px] text-subtle">{g.endpoint_ids.length}</span>
                </button>
              )
            })}
          </div>
        </Field>
        <Field label={t('流量配额 (GB)', 'Quota (GB)')} hint={t('0 表示不限', '0 = unlimited')}><Input type="number" min={0} value={v.quota_gb} onChange={(e) => set('quota_gb', e.target.value)} /></Field>
        <Field label={t('重置周期', 'Reset cycle')}>
          <div className="flex gap-2">
            <Select value={v.reset_strategy} onChange={(e) => set('reset_strategy', e.target.value)} className="min-w-[110px]">
              <option value="none">{t('不重置', 'Never')}</option><option value="daily">{t('每日', 'Daily')}</option><option value="weekly">{t('每周', 'Weekly')}</option><option value="monthly">{t('每月', 'Monthly')}</option>
            </Select>
            {(v.reset_strategy === 'weekly' || v.reset_strategy === 'monthly') && (
              <Input type="number" min={1} max={v.reset_strategy === 'weekly' ? 7 : 31} value={v.reset_day} onChange={(e) => set('reset_day', e.target.value)} className="w-20" title={v.reset_strategy === 'weekly' ? '1=Mon … 7=Sun' : '1–31'} />
            )}
          </div>
        </Field>
        <Field label={t('到期日', 'Expiry')} hint={t('留空表示永不过期', 'Empty = never')}>
          <Input type="date" value={v.expire} onChange={(e) => set('expire', e.target.value)} />
        </Field>
        <Field label={t('快捷设置', 'Presets')}>
          <div className="flex h-9 gap-1.5">
            {presets.map(([l, d]) => <Button key={d} size="sm" variant="outline" className="h-9" onClick={() => set('expire', new Date(Date.now() + d * 86400000).toISOString().slice(0, 10))}>{l}</Button>)}
          </div>
        </Field>
        <label className="col-span-2 flex items-center gap-2.5 text-[13px]"><Switch checked={v.enabled} onChange={(x) => set('enabled', x)} />{t('启用', 'Enabled')}</label>
      </div>
    </Dialog>
  )
}

function QR({ text, size = 168 }: { text: string; size?: number }) {
  const [src, setSrc] = useState('')
  useEffect(() => { QRCode.toDataURL(text, { margin: 1, width: size * 2, color: { dark: '#111116', light: '#ffffff' } }).then(setSrc) }, [text, size])
  return src ? <img src={src} width={size} height={size} className="rounded-lg border border-line bg-white p-1.5" alt="QR" /> : <div style={{ width: size, height: size }} />
}

function UserDrawer({ id, onClose, onChanged }: { id: number | null; onClose: () => void; onChanged: () => void }) {
  const { t } = useT()
  const u = useQuery(() => (id ? get<User>(`users/${id}`) : Promise.resolve(undefined)), [id])
  const links = useQuery(() => (id ? get<any[]>(`users/${id}/links`) : Promise.resolve([])), [id])
  const [range, setRange] = useState<'24h' | '7d' | '30d'>('7d')
  const series = useQuery(() => (id ? get<Series>('traffic/series', { range, user_id: id }) : Promise.resolve(undefined)), [id, range])
  const [qr, setQr] = useState<'clash' | 'auto' | 'singbox'>('auto')
  const d = u.data
  const act = async (path: string, msg: string) => { await post(`users/${id}/${path}`); toast.success(msg); u.reload(); links.reload(); onChanged() }
  return (
    <Drawer open={id !== null} onOpenChange={(o) => !o && onClose()} title={d?.username ?? '…'} desc={d?.note}>
      {!d ? <div className="space-y-3"><Skeleton className="h-24" /><Skeleton className="h-40" /></div> : (
        <div className="space-y-5">
          <div className="flex items-center gap-2"><UserStatus status={d.status} />{d.groups.map((g) => <GroupChip key={g.id} {...g} />)}</div>
          <div className="grid grid-cols-3 gap-2">
            {[[t('已用', 'Used'), bytes(d.used_bytes)], [t('配额', 'Quota'), d.quota_bytes ? bytes(d.quota_bytes) : '∞'], [t('到期', 'Expires'), d.expire_at ? date(d.expire_at) : t('永久', 'Never')]].map(([k, v]) => (
              <div key={k} className="rounded-lg border border-line px-3 py-2"><div className="text-[11.5px] text-subtle">{k}</div><div className="tabular mt-0.5 font-semibold">{v}</div></div>
            ))}
          </div>
          {d.quota_bytes > 0 && <div><Progress value={pct(d.used_bytes, d.quota_bytes)} /><div className="mt-1.5 flex justify-between text-[11.5px] text-subtle"><span>↑ {bytes(d.used_up)} · ↓ {bytes(d.used_down)}</span><span>{t('下次重置', 'Next reset')} {d.next_reset ? date(d.next_reset) : '—'}</span></div></div>}

          <div>
            <div className="mb-2 flex items-center justify-between"><span className="text-[13px] font-semibold">{t('订阅链接', 'Subscription')}</span>
              <a href={d.urls!.page} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[12px] font-medium text-accent hover:underline">{t('用户页面', 'User page')}<ExternalLink className="h-3 w-3" /></a></div>
            <div className="flex gap-4">
              <div className="flex flex-col items-center gap-2">
                <QR text={d.urls![qr === 'auto' ? 'auto' : qr]} size={132} />
                <Segmented size="sm" value={qr} onChange={setQr} options={[{ value: 'auto', label: t('通用', 'Auto') }, { value: 'clash', label: 'Clash' }, { value: 'singbox', label: 'sing-box' }]} />
              </div>
              <div className="min-w-0 flex-1 space-y-1.5">
                {([['auto', t('自动识别', 'Auto-detect')], ['clash', 'Clash / Mihomo'], ['v2ray', 'V2Ray (Base64)'], ['singbox', 'sing-box']] as const).map(([k, l]) => (
                  <div key={k} className="flex items-center gap-1.5">
                    <div className="min-w-0 flex-1 rounded-md bg-elev px-2 py-1.5"><div className="text-[11px] text-subtle">{l}</div><div className="truncate font-mono text-[11.5px]">{d.urls![k]}</div></div>
                    <CopyButton text={d.urls![k]} />
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between"><span className="text-[13px] font-semibold">{t('流量', 'Traffic')}</span>
              <Segmented size="sm" value={range} onChange={setRange} options={[{ value: '24h', label: '24h' }, { value: '7d', label: '7d' }, { value: '30d', label: '30d' }]} /></div>
            <div className="-mx-2"><TrafficChart data={series.data} height={170} /></div>
          </div>

          <div>
            <div className="mb-2 text-[13px] font-semibold">{t('节点', 'Nodes')} <span className="font-normal text-subtle">· {links.data?.length ?? 0}</span></div>
            <div className="divide-y divide-line overflow-hidden rounded-lg border border-line">
              {links.data?.map((l, i) => (
                <div key={i} className="flex items-center gap-2 px-3 py-2"><ProtoBadge protocol={l.type} /><span className="min-w-0 flex-1 truncate text-[12.5px]">{l.name}</span><CopyButton text={l.link} variant="ghost" /></div>
              ))}
              {links.data?.length === 0 && <div className="px-3 py-4 text-center text-[12.5px] text-subtle">{t('所属分组没有可用节点', 'No endpoints in this user’s groups')}</div>}
            </div>
          </div>

          <div className="space-y-1.5 rounded-lg border border-line p-3 text-[12px] text-muted">
            <div className="flex justify-between"><span>{t('最后拉取订阅', 'Last fetched')}</span><span className="text-fg">{ago(d.last_sub_at)}</span></div>
            <div className="flex justify-between gap-3"><span>User-Agent</span><span className="truncate font-mono text-fg">{d.last_sub_ua || '—'}</span></div>
            <div className="flex justify-between"><span>{t('累计流量', 'Lifetime')}</span><span className="text-fg">{bytes(d.lifetime_used)}</span></div>
            <div className="flex justify-between"><span>Xray email / Hy2 id</span><span className="font-mono text-fg">{d.email}</span></div>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => act('reset-traffic', t('已重置流量', 'Traffic reset'))}><RotateCcw className="h-3.5 w-3.5" />{t('重置流量', 'Reset traffic')}</Button>
            <Button size="sm" variant="outline" onClick={() => act('regenerate-token', t('订阅链接已更换，旧链接失效', 'New link issued, old one revoked'))}><RefreshCcw className="h-3.5 w-3.5" />{t('更换订阅链接', 'Regenerate link')}</Button>
            <Button size="sm" variant="outline" onClick={() => act('reset-credentials', t('已更换 UUID/密码', 'Credentials rotated'))}><KeyRound className="h-3.5 w-3.5" />{t('更换 UUID/密码', 'Rotate UUID/password')}</Button>
          </div>
        </div>
      )}
    </Drawer>
  )
}

export default function UsersPage() {
  const { t } = useT()
  const users = useQuery(() => get<User[]>('users'), [])
  const groups = useQuery(() => get<Group[]>('groups'), [])
  const [q, setQ] = useState('')
  const [gid, setGid] = useState<string>('')
  const [st, setSt] = useState<string>('all')
  const [dlg, setDlg] = useState<{ open: boolean; user: User | null }>({ open: false, user: null })
  const [detail, setDetail] = useState<number | null>(null)
  const [confirm, setConfirm] = useState<User | null>(null)
  const rows = useMemo(() => (users.data ?? []).filter((u) =>
    (!q || u.username.toLowerCase().includes(q.toLowerCase()) || u.note.toLowerCase().includes(q.toLowerCase())) &&
    (!gid || u.group_ids.includes(Number(gid))) && (st === 'all' || u.status === st)), [users.data, q, gid, st])
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: users.data?.length ?? 0 }
    users.data?.forEach((u) => { c[u.status] = (c[u.status] ?? 0) + 1 })
    return c
  }, [users.data])
  const reload = () => { users.reload(); groups.reload() }

  return (
    <>
      <PageHeader title={t('用户', 'Users')} desc={t('每个用户拥有独立订阅链接、UUID/密码、流量配额与到期时间。', 'Each user has their own subscription link, credentials, quota and expiry.')}
        actions={<Button variant="primary" onClick={() => setDlg({ open: true, user: null })}><UserPlus className="h-4 w-4" />{t('新建用户', 'New user')}</Button>} />
      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
          <div className="relative w-full sm:w-64">
            <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-subtle" />
            <Input className="h-8 pl-8" placeholder={t('搜索用户名或备注', 'Search name or note')} value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <Select className="h-8 w-40" value={gid} onChange={(e) => setGid(e.target.value)}>
            <option value="">{t('全部分组', 'All groups')}</option>
            {groups.data?.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </Select>
          <div className="ml-auto">
            <Segmented size="sm" value={st} onChange={setSt} options={[
              { value: 'all', label: <>{t('全部', 'All')} <span className="text-subtle">{counts.all}</span></> },
              { value: 'active', label: <>{t('正常', 'Active')} <span className="text-subtle">{counts.active ?? 0}</span></> },
              { value: 'limited', label: <>{t('超额', 'Over')} <span className="text-subtle">{counts.limited ?? 0}</span></> },
              { value: 'expired', label: <>{t('过期', 'Expired')} <span className="text-subtle">{counts.expired ?? 0}</span></> },
              { value: 'disabled', label: <>{t('停用', 'Off')} <span className="text-subtle">{counts.disabled ?? 0}</span></> },
            ]} />
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[920px] text-[13px]">
            <thead><tr className="text-left text-[11.5px] text-subtle">
              <th className="px-4 py-2.5 font-medium">{t('用户', 'User')}</th>
              <th className="px-3 py-2.5 font-medium">{t('分组', 'Groups')}</th>
              <th className="w-[220px] px-3 py-2.5 font-medium">{t('本周期用量', 'Usage this cycle')}</th>
              <th className="px-3 py-2.5 font-medium">{t('重置', 'Reset')}</th>
              <th className="px-3 py-2.5 font-medium">{t('到期', 'Expiry')}</th>
              <th className="px-3 py-2.5 font-medium">{t('状态', 'Status')}</th>
              <th className="px-3 py-2.5 font-medium">{t('最近订阅', 'Last sync')}</th>
              <th className="w-10" /></tr></thead>
            <tbody>
              {rows.map((u) => {
                const p = pct(u.used_bytes, u.quota_bytes)
                const dl = daysLeft(u.expire_at)
                return (
                  <tr key={u.id} onClick={() => setDetail(u.id)} className="cursor-pointer border-t border-line/70 transition-colors hover:bg-elev/40">
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2.5">
                        <div className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-gradient-to-br from-violet-500/20 to-cyan-500/20 text-[12px] font-semibold text-accent">{u.username[0]?.toUpperCase()}</div>
                        <div className="min-w-0"><div className="truncate font-medium">{u.username}</div><div className="truncate text-[12px] text-subtle">{u.note || '—'}</div></div>
                      </div>
                    </td>
                    <td className="px-3 py-2.5"><div className="flex flex-wrap gap-1">{u.groups.map((g) => <GroupChip key={g.id} {...g} />)}</div></td>
                    <td className="px-3 py-2.5">
                      <div className="mb-1 flex justify-between text-[12px]"><span className={cn('tabular font-medium', p >= 100 ? 'text-bad' : p >= 80 ? 'text-warn' : '')}>{bytes(u.used_bytes)}</span><span className="tabular text-subtle">{u.quota_bytes ? bytes(u.quota_bytes, 0) : '∞'}</span></div>
                      {u.quota_bytes ? <Progress value={p} /> : <div className="h-1.5 rounded-full bg-elev" />}
                    </td>
                    <td className="px-3 py-2.5 text-muted">{resetText(u, t)}</td>
                    <td className="px-3 py-2.5">{u.expire_at ? <span className={cn('tabular', dl !== null && dl <= 7 ? (dl <= 0 ? 'text-bad' : 'text-warn') : 'text-muted')}>{date(u.expire_at)}</span> : <span className="text-subtle">{t('永久', 'Never')}</span>}</td>
                    <td className="px-3 py-2.5"><UserStatus status={u.status} /></td>
                    <td className="px-3 py-2.5 text-[12px] text-muted">{ago(u.last_sub_at)}</td>
                    <td className="px-2 py-2.5" onClick={(e) => e.stopPropagation()}>
                      <Menu>
                        <MenuTrigger asChild><Button size="icon-sm" variant="ghost"><MoreHorizontal className="h-4 w-4" /></Button></MenuTrigger>
                        <MenuContent>
                          <MenuItem icon={<Pencil />} onSelect={() => setDlg({ open: true, user: u })}>{t('编辑', 'Edit')}</MenuItem>
                          <MenuItem icon={<QrCode />} onSelect={() => setDetail(u.id)}>{t('订阅与二维码', 'Subscription & QR')}</MenuItem>
                          <MenuItem icon={<RotateCcw />} onSelect={async () => { await post(`users/${u.id}/reset-traffic`); toast.success(t('已重置流量', 'Traffic reset')); reload() }}>{t('重置流量', 'Reset traffic')}</MenuItem>
                          <MenuItem icon={<RefreshCcw />} onSelect={async () => { await patch(`users/${u.id}`, { enabled: !u.enabled }); reload() }}>{u.enabled ? t('停用', 'Disable') : t('启用', 'Enable')}</MenuItem>
                          <MenuSep />
                          <MenuItem icon={<Trash2 />} danger onSelect={() => setConfirm(u)}>{t('删除', 'Delete')}</MenuItem>
                        </MenuContent>
                      </Menu>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {users.loading && !users.data && <div className="space-y-2 p-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-10" />)}</div>}
          {users.data && rows.length === 0 && <Empty icon={<UsersIcon />} title={t('没有匹配的用户', 'No matching users')} action={<Button variant="primary" onClick={() => setDlg({ open: true, user: null })}><Plus className="h-4 w-4" />{t('新建用户', 'New user')}</Button>} />}
        </div>
      </Card>
      <UserDialog open={dlg.open} user={dlg.user} groups={groups.data ?? []} onOpenChange={(o) => setDlg((p) => ({ ...p, open: o }))} onDone={reload} />
      <UserDrawer id={detail} onClose={() => setDetail(null)} onChanged={reload} />
      <Confirm open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)} title={t(`删除用户「${confirm?.username}」？`, `Delete user “${confirm?.username}”?`)}
        onConfirm={async () => { await del(`users/${confirm!.id}`); toast.success(t('已删除', 'Deleted')); reload() }} />
    </>
  )
}
