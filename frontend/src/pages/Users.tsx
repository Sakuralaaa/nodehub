import { ExternalLink, KeyRound, MoreHorizontal, Pencil, Plus, QrCode, RefreshCcw, RotateCcw, Search, Trash2, UserPlus, Users as UsersIcon } from 'lucide-react'
import QRCode from 'qrcode'
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { GroupChip, ProtoBadge, UserStatus } from '@/components/shared'
import { TrafficChart } from '@/components/TrafficChart'
import { Button, Card, Confirm, CopyButton, Dialog, Drawer, Empty, ErrorState, Field, Input, Menu, MenuContent, MenuItem, MenuSep, MenuTrigger, PageHeader, Progress, Segmented, Select, Skeleton, Switch } from '@/components/ui'
import { del, get, patch, post, type Group, type Series, type User, type UserLink } from '@/lib/api'
import { ago, bytes, cn, date, daysLeft, GROUP_COLORS, localDateOffset, pct, toLocalDateInput } from '@/lib/format'
import { usePageTitle, useQuery } from '@/lib/hooks'
import { useT } from '@/lib/i18n'

const GB = 1024 ** 3
const WD_ZH = ['一', '二', '三', '四', '五', '六', '日']
const WD_EN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

function resetText(u: User, t: (a: string, b: string) => string) {
  const wdIdx = Math.min(Math.max((u.reset_day || 1) - 1, 0), 6)
  switch (u.reset_strategy) {
    case 'daily': return t('每日', 'Daily')
    case 'weekly': return t(`每周${WD_ZH[wdIdx]}`, `Weekly · ${WD_EN[wdIdx]}`)
    case 'monthly': return t(`每月 ${u.reset_day} 日`, `Monthly · day ${u.reset_day}`)
    default: return t('不重置', 'Never')
  }
}

function UserDialog({ open, onOpenChange, user, groups, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; user: User | null; groups: Group[]; onDone: () => void }) {
  const { t } = useT()
  const [f, setF] = useState<Record<string, any>>({})
  const [busy, setBusy] = useState(false)
  const base = user
    ? {
      username: user.username,
      note: user.note,
      enabled: user.enabled,
      group_ids: user.group_ids,
      quota_gb: +(user.quota_bytes / GB).toFixed(2),
      reset_strategy: user.reset_strategy,
      reset_day: user.reset_strategy === 'weekly' ? Math.min(Math.max(user.reset_day, 1), 7) : user.reset_day,
      expire: toLocalDateInput(user.expire_at),
    }
    : { username: '', note: '', enabled: true, group_ids: [] as number[], quota_gb: 100, reset_strategy: 'monthly', reset_day: 1, expire: '' }
  const v = { ...base, ...f }
  const set = (k: string, val: any) => setF((p) => ({ ...p, [k]: val }))
  const close = (o: boolean) => { if (!o) setF({}); onOpenChange(o) }

  const onStrategyChange = (strategy: string) => {
    setF((p) => {
      const curDay = Number(p.reset_day ?? base.reset_day) || 1
      const nextDay = strategy === 'weekly' ? Math.min(Math.max(curDay, 1), 7) : Math.min(Math.max(curDay, 1), 31)
      return { ...p, reset_strategy: strategy, reset_day: nextDay }
    })
  }

  const save = async () => {
    setBusy(true)
    try {
      const rawDay = Number(v.reset_day) || 1
      const resetDay = v.reset_strategy === 'weekly' ? Math.min(Math.max(rawDay, 1), 7) : Math.min(Math.max(rawDay, 1), 31)
      const body: Record<string, any> = {
        username: v.username.trim(),
        note: v.note,
        enabled: v.enabled,
        group_ids: v.group_ids,
        quota_gb: Math.max(0, Number(v.quota_gb) || 0),
        reset_strategy: v.reset_strategy,
        reset_day: resetDay,
      }
      if (v.expire) body.expire_at = new Date(`${v.expire}T23:59:59`).toISOString()
      else if (user) body.clear_expire = true
      if (user) await patch(`users/${user.id}`, body)
      else await post('users', body)
      toast.success(t('已保存', 'Saved'))
      close(false)
      onDone()
    } catch (e: any) { toast.error(e?.message || t('保存失败', 'Save failed')) } finally { setBusy(false) }
  }
  const presets = [[t('1 个月', '1 mo'), 30], [t('3 个月', '3 mo'), 90], [t('1 年', '1 yr'), 365]] as const
  return (
    <Dialog open={open} onOpenChange={close} wide title={user ? t('编辑用户', 'Edit user') : t('新建用户', 'New user')}
      footer={<><Button variant="ghost" onClick={() => close(false)}>{t('取消', 'Cancel')}</Button><Button variant="primary" loading={busy} onClick={save} disabled={!v.username.trim()}>{t('保存', 'Save')}</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('用户名', 'Username')}><Input value={v.username} onChange={(e) => set('username', e.target.value)} placeholder="zhang.wei" /></Field>
        <Field label={t('设备备注', 'Device note')}><Input value={v.note} onChange={(e) => set('note', e.target.value)} placeholder={t('MacBook / iPhone', 'MacBook / iPhone')} /></Field>
        <Field as="div" label={t('分组', 'Groups')} className="col-span-2">
          <div className="flex flex-wrap gap-1.5">
            {groups.map((g) => {
              const on = v.group_ids.includes(g.id)
              return (
                <button key={g.id} type="button" onClick={() => set('group_ids', on ? v.group_ids.filter((x: number) => x !== g.id) : [...v.group_ids, g.id])}
                  className={cn('inline-flex h-8 items-center gap-2 rounded-lg border px-3 text-[12.5px] font-medium transition-colors', on ? 'border-accent/55 bg-accent/10 text-fg' : 'border-line text-muted hover:border-subtle hover:text-fg')}>
                  <span className="h-2 w-2 rounded-full" style={{ background: GROUP_COLORS[g.color] ?? g.color }} />{g.name}<span className="text-[11px] text-subtle">{g.endpoint_ids.length}</span>
                </button>
              )
            })}
            {!groups.length && <span className="text-[12.5px] text-subtle">{t('请先在分组页创建分组', 'Create a group first')}</span>}
          </div>
        </Field>
        <Field label={t('流量配额 (GB)', 'Quota (GB)')} hint={t('0 表示不限', '0 = unlimited')}><Input type="number" min={0} step="any" value={v.quota_gb} onChange={(e) => set('quota_gb', e.target.value)} /></Field>
        <Field as="div" label={t('重置周期', 'Reset cycle')}>
          <div className="flex gap-2">
            <Select value={v.reset_strategy} onChange={(e) => onStrategyChange(e.target.value)} className="min-w-[110px]">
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
              <Input type="number" min={1} max={31} value={v.reset_day} onChange={(e) => set('reset_day', e.target.value)} className="w-20" title="1–31" />
            )}
          </div>
        </Field>
        <Field label={t('到期日', 'Expiry')} hint={t('留空表示永不过期', 'Empty = never')}>
          <Input type="date" value={v.expire} onChange={(e) => set('expire', e.target.value)} />
        </Field>
        <Field as="div" label={t('快捷设置', 'Presets')}>
          <div className="flex h-9 gap-1.5">
            {presets.map(([l, d]) => <Button key={d} size="sm" variant="outline" className="h-9" onClick={() => set('expire', localDateOffset(d))}>{l}</Button>)}
          </div>
        </Field>
        <label className="col-span-2 flex cursor-pointer items-center gap-2.5 text-[13px]"><Switch checked={v.enabled} onChange={(x) => set('enabled', x)} />{t('启用', 'Enabled')}</label>
      </div>
    </Dialog>
  )
}

function QR({ text, size = 168 }: { text: string; size?: number }) {
  const [src, setSrc] = useState('')
  useEffect(() => {
    let active = true
    QRCode.toDataURL(text, { margin: 1, width: size * 2, color: { dark: '#141413', light: '#ffffff' } })
      .then((url) => { if (active) setSrc(url) })
      .catch(() => { if (active) setSrc('') })
    return () => { active = false }
  }, [text, size])
  return src ? <img src={src} width={size} height={size} className="rounded-lg border border-line bg-white p-1.5" alt="QR" /> : <div style={{ width: size, height: size }} className="rounded-lg border border-line bg-elev" />
}

type DrawerAction = 'reset-traffic' | 'regenerate-token' | 'reset-credentials'

function UserDrawer({ id, onClose, onChanged }: { id: number | null; onClose: () => void; onChanged: () => void }) {
  const { t } = useT()
  const u = useQuery((sig) => (id ? get<User>(`users/${id}`, undefined, sig) : Promise.resolve(undefined)), [id])
  const links = useQuery((sig) => (id ? get<UserLink[]>(`users/${id}/links`, undefined, sig) : Promise.resolve([])), [id])
  const [range, setRange] = useState<'24h' | '7d' | '30d'>('7d')
  const series = useQuery((sig) => (id ? get<Series>('traffic/series', { range, user_id: id }, sig) : Promise.resolve(undefined)), [id, range])
  const [qr, setQr] = useState<'clash' | 'auto' | 'singbox'>('auto')
  const [confirmAct, setConfirmAct] = useState<DrawerAction | null>(null)
  const d = u.data

  const actionMeta: Record<DrawerAction, { title: string; message: string; okMsg: string; confirmText: string; danger: boolean }> = {
    'reset-traffic': {
      title: t('重置本周期流量？', 'Reset traffic usage?'),
      message: t('将清零该用户当前周期的已用流量，超额状态会自动恢复。', 'Current cycle usage will be set to 0 and over-quota status will clear.'),
      okMsg: t('已重置流量', 'Traffic reset'),
      confirmText: t('重置流量', 'Reset traffic'),
      danger: false,
    },
    'regenerate-token': {
      title: t('更换订阅链接？', 'Regenerate subscription link?'),
      message: t('旧订阅链接与用户页链接将立即失效，用户需重新导入新链接。', 'The old subscription URL will stop working immediately.'),
      okMsg: t('订阅链接已更换，旧链接失效', 'New link issued, old one revoked'),
      confirmText: t('更换链接', 'Regenerate'),
      danger: true,
    },
    'reset-credentials': {
      title: t('更换 UUID / 密码？', 'Rotate proxy credentials?'),
      message: t('旧凭据在节点 Agent 同步后会失效，用户需要更新订阅后才能重新连接。', 'Existing clients will disconnect after agents sync until the user updates their subscription.'),
      okMsg: t('已更换 UUID/密码', 'Credentials rotated'),
      confirmText: t('更换凭据', 'Rotate'),
      danger: true,
    },
  }

  return (
    <Drawer open={id !== null} onOpenChange={(o) => !o && onClose()} title={d?.username ?? '…'} desc={d?.note}>
      {u.error && !d ? (
        <ErrorState compact error={u.error} onRetry={() => { u.reload(); links.reload() }} />
      ) : !d ? (
        <div className="space-y-3"><Skeleton className="h-24" /><Skeleton className="h-40" /></div>
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2"><UserStatus status={d.status} />{d.groups.map((g) => <GroupChip key={g.id} {...g} />)}</div>
          <div className="grid grid-cols-3 gap-2">
            {[[t('已用', 'Used'), bytes(d.used_bytes)], [t('配额', 'Quota'), d.quota_bytes ? bytes(d.quota_bytes) : '∞'], [t('到期', 'Expires'), d.expire_at ? date(d.expire_at) : t('永久', 'Never')]].map(([k, val]) => (
              <div key={k} className="rounded-lg border border-line px-3 py-2"><div className="text-[11px] text-subtle">{k}</div><div className="tabular mt-0.5 font-semibold">{val}</div></div>
            ))}
          </div>
          {d.quota_bytes > 0 && <div><Progress value={pct(d.used_bytes, d.quota_bytes)} /><div className="mt-1.5 flex justify-between text-[11.5px] text-subtle"><span>↑ {bytes(d.used_up)} · ↓ {bytes(d.used_down)}</span><span>{t('下次重置', 'Next reset')} {d.next_reset ? date(d.next_reset) : '—'}</span></div></div>}

          <div>
            <div className="mb-2 flex items-center justify-between"><span className="text-[13px] font-semibold">{t('订阅链接', 'Subscription')}</span>
              <a href={d.urls!.page} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[12px] font-medium text-accent hover:underline">{t('用户页面', 'User page')}<ExternalLink className="h-3 w-3" /></a></div>
            <div className="flex flex-col gap-4 sm:flex-row">
              <div className="flex flex-col items-center gap-2">
                <QR text={d.urls![qr === 'auto' ? 'auto' : qr]} size={132} />
                <Segmented size="sm" value={qr} onChange={setQr} options={[{ value: 'auto', label: t('通用', 'Auto') }, { value: 'clash', label: 'Clash' }, { value: 'singbox', label: 'sing-box' }]} />
              </div>
              <div className="min-w-0 flex-1 space-y-1.5">
                {([['auto', t('自动识别', 'Auto-detect')], ['clash', 'Clash / Mihomo'], ['v2ray', 'V2Ray (Base64)'], ['singbox', 'sing-box']] as const).map(([k, l]) => (
                  <div key={k} className="flex items-center gap-1.5">
                    <div className="min-w-0 flex-1 rounded-md border border-line bg-elev/60 px-2 py-1.5"><div className="text-[11px] text-subtle">{l}</div><div className="truncate font-mono text-[11.5px]">{d.urls![k]}</div></div>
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
            <Button size="sm" variant="outline" onClick={() => setConfirmAct('reset-traffic')}><RotateCcw className="h-3.5 w-3.5" />{t('重置流量', 'Reset traffic')}</Button>
            <Button size="sm" variant="outline" onClick={() => setConfirmAct('regenerate-token')}><RefreshCcw className="h-3.5 w-3.5" />{t('更换订阅链接', 'Regenerate link')}</Button>
            <Button size="sm" variant="outline" onClick={() => setConfirmAct('reset-credentials')}><KeyRound className="h-3.5 w-3.5" />{t('更换 UUID/密码', 'Rotate UUID/password')}</Button>
          </div>
        </div>
      )}
      {confirmAct && (
        <Confirm
          open={!!confirmAct}
          onOpenChange={(o) => !o && setConfirmAct(null)}
          title={actionMeta[confirmAct].title}
          message={actionMeta[confirmAct].message}
          confirmText={actionMeta[confirmAct].confirmText}
          danger={actionMeta[confirmAct].danger}
          onConfirm={async () => {
            await post(`users/${id}/${confirmAct}`)
            toast.success(actionMeta[confirmAct].okMsg)
            u.reload()
            links.reload()
            onChanged()
          }}
        />
      )}
    </Drawer>
  )
}

export default function UsersPage() {
  const { t } = useT()
  usePageTitle(t('用户', 'Users'))
  const users = useQuery((sig) => get<User[]>('users', undefined, sig), [])
  const groups = useQuery((sig) => get<Group[]>('groups', undefined, sig), [])
  const [q, setQ] = useState('')
  const [gid, setGid] = useState<string>('')
  const [st, setSt] = useState<string>('all')
  const [dlg, setDlg] = useState<{ open: boolean; user: User | null }>({ open: false, user: null })
  const [detail, setDetail] = useState<number | null>(null)
  const [confirm, setConfirm] = useState<{ user: User; mode: 'delete' | 'reset' } | null>(null)

  const rows = useMemo(() => (users.data ?? []).filter((u) =>
    (!q || u.username.toLowerCase().includes(q.toLowerCase()) || u.note.toLowerCase().includes(q.toLowerCase())) &&
    (!gid || u.group_ids.includes(Number(gid))) && (st === 'all' || u.status === st)), [users.data, q, gid, st])
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: users.data?.length ?? 0 }
    users.data?.forEach((u) => { c[u.status] = (c[u.status] ?? 0) + 1 })
    return c
  }, [users.data])
  const reload = () => { users.reload(); groups.reload() }

  const toggleUser = async (u: User) => {
    try {
      await patch(`users/${u.id}`, { enabled: !u.enabled })
      toast.success(u.enabled ? t('已停用用户', 'User disabled') : t('已启用用户', 'User enabled'))
      reload()
    } catch (e: any) {
      toast.error(e?.message || t('操作失败', 'Action failed'))
    }
  }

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
        {users.error && !users.data ? (
          <ErrorState error={users.error} onRetry={reload} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] text-[13px]">
              <thead><tr className="text-left text-[11px] uppercase tracking-[0.04em] text-subtle">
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
                          <div className="grid h-7 w-7 shrink-0 place-items-center rounded-md border border-line bg-elev font-mono text-[11.5px] font-semibold text-fg">{u.username[0]?.toUpperCase()}</div>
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
                          <MenuTrigger asChild><Button size="icon-sm" variant="ghost" aria-label={t('更多操作', 'More actions')}><MoreHorizontal className="h-4 w-4" /></Button></MenuTrigger>
                          <MenuContent>
                            <MenuItem icon={<Pencil />} onSelect={() => setDlg({ open: true, user: u })}>{t('编辑', 'Edit')}</MenuItem>
                            <MenuItem icon={<QrCode />} onSelect={() => setDetail(u.id)}>{t('订阅与二维码', 'Subscription & QR')}</MenuItem>
                            <MenuItem icon={<RotateCcw />} onSelect={() => setConfirm({ user: u, mode: 'reset' })}>{t('重置流量', 'Reset traffic')}</MenuItem>
                            <MenuItem icon={<RefreshCcw />} onSelect={() => toggleUser(u)}>{u.enabled ? t('停用', 'Disable') : t('启用', 'Enable')}</MenuItem>
                            <MenuSep />
                            <MenuItem icon={<Trash2 />} danger onSelect={() => setConfirm({ user: u, mode: 'delete' })}>{t('删除', 'Delete')}</MenuItem>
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
        )}
      </Card>
      <UserDialog open={dlg.open} user={dlg.user} groups={groups.data ?? []} onOpenChange={(o) => setDlg((p) => ({ ...p, open: o }))} onDone={reload} />
      <UserDrawer id={detail} onClose={() => setDetail(null)} onChanged={reload} />
      <Confirm
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        danger={confirm?.mode === 'delete'}
        title={confirm?.mode === 'reset'
          ? t(`重置「${confirm.user.username}」的流量？`, `Reset traffic for “${confirm.user.username}”?`)
          : t(`删除用户「${confirm?.user.username}」？`, `Delete user “${confirm?.user.username}”?`)}
        message={confirm?.mode === 'reset'
          ? t('将清零当前周期的已用流量。', 'Current cycle usage will be set to 0.')
          : undefined}
        confirmText={confirm?.mode === 'reset' ? t('重置流量', 'Reset traffic') : undefined}
        onConfirm={async () => {
          if (!confirm) return
          if (confirm.mode === 'reset') {
            await post(`users/${confirm.user.id}/reset-traffic`)
            toast.success(t('已重置流量', 'Traffic reset'))
          } else {
            await del(`users/${confirm.user.id}`)
            toast.success(t('已删除', 'Deleted'))
          }
          reload()
        }}
      />
    </>
  )
}
