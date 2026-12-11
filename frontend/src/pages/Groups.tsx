import { Boxes, ExternalLink, Link2, MoreHorizontal, Pencil, Plus, RotateCcw, SlidersHorizontal, Trash2, Users } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Flag, ProtoBadge, transportLabel } from '@/components/shared'
import { Button, Card, Checkbox, Confirm, CopyButton, Dialog, Empty, ErrorState, Field, Input, Menu, MenuContent, MenuItem, MenuSep, MenuTrigger, PageHeader, Progress, Select, Skeleton, Switch, Textarea } from '@/components/ui'
import { del, get, patch, post, type Group, type Server } from '@/lib/api'
import { bytes, cn, date, GROUP_COLORS, pct, toLocalDateInput } from '@/lib/format'
import { usePageTitle, useQuery } from '@/lib/hooks'
import { useT } from '@/lib/i18n'

const GB = 1024 ** 3
const WD_ZH = ['一', '二', '三', '四', '五', '六', '日']
const WD_EN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

function sharedResetLabel(strategy: string, day: number, t: (a: string, b: string) => string) {
  const wdIdx = Math.min(Math.max((day || 1) - 1, 0), 6)
  switch (strategy) {
    case 'daily': return t('每日重置', 'Daily reset')
    case 'weekly': return t(`每周${WD_ZH[wdIdx]}重置`, `Weekly (${WD_EN[wdIdx]})`)
    case 'monthly': return t(`每月 ${day || 1} 日重置`, `Monthly (day ${day || 1})`)
    default: return ''
  }
}

export function EndpointPicker({ servers, value, onChange }: { servers: Server[]; value: number[]; onChange: (v: number[]) => void }) {
  const { t } = useT()
  const sel = new Set(value)
  return (
    <div className="divide-y divide-line overflow-hidden rounded-lg border border-line">
      {servers.map((s) => {
        const ids = s.endpoints.map((e) => e.id)
        const n = ids.filter((i) => sel.has(i)).length
        return (
          <div key={s.id}>
            <label className="flex cursor-pointer items-center gap-2.5 bg-elev/40 px-3 py-2">
              <Checkbox checked={n === ids.length && n > 0} indeterminate={n > 0 && n < ids.length}
                onChange={(x) => onChange(x ? [...new Set([...value, ...ids])] : value.filter((i) => !ids.includes(i)))} />
              <Flag code={s.region} size="sm" />
              <span className="flex-1 font-medium">{s.name}</span>
              <span className="font-mono text-[11.5px] text-subtle">{n}/{ids.length}</span>
            </label>
            <div className="grid gap-x-3 px-3 py-1 sm:grid-cols-2">
              {s.endpoints.map((e) => (
                <label key={e.id} className="flex cursor-pointer items-center gap-2.5 rounded-md py-1.5 pl-6">
                  <Checkbox checked={sel.has(e.id)} onChange={(x) => onChange(x ? [...value, e.id] : value.filter((i) => i !== e.id))} />
                  <ProtoBadge protocol={e.protocol} />
                  <span className="min-w-0 flex-1 truncate text-[12.5px] text-muted" title={e.dialer_proxy_name ? `${e.name || transportLabel(e)} · ${t('经', 'via')} ${e.dialer_proxy_name}` : undefined}>
                    {e.name || transportLabel(e)} · {e.port}
                    {e.dialer_proxy_endpoint_id && <span className="ml-1 text-[11px] text-accent">⛓ {e.dialer_proxy_name || `#${e.dialer_proxy_endpoint_id}`}</span>}
                  </span>
                </label>
              ))}
              {!s.endpoints.length && <div className="py-1.5 pl-6 text-[12px] text-subtle">{t('无端点', 'No endpoints')}</div>}
            </div>
          </div>
        )
      })}
      {!servers.length && <div className="px-3 py-4 text-center text-[12.5px] text-subtle">{t('暂无可用服务器', 'No servers yet')}</div>}
    </div>
  )
}

function GroupDialog({ open, onOpenChange, group, servers, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; group: Group | null; servers: Server[]; onDone: () => void }) {
  const { t } = useT()
  const [f, setF] = useState<Record<string, any>>({})
  const [busy, setBusy] = useState(false)
  const v = { name: '', description: '', color: 'sky', endpoint_ids: [] as number[], ...group, ...f }
  const set = (k: string, val: any) => setF((p) => ({ ...p, [k]: val }))
  const close = (o: boolean) => { if (!o) setF({}); onOpenChange(o) }
  const save = async () => {
    setBusy(true)
    try {
      const body = { name: v.name.trim(), description: v.description, color: v.color, endpoint_ids: v.endpoint_ids }
      if (group) await patch(`groups/${group.id}`, body)
      else await post('groups', body)
      toast.success(t('已保存', 'Saved'))
      close(false)
      onDone()
    } catch (e: any) { toast.error(e?.message || t('保存失败', 'Save failed')) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onOpenChange={close} wide title={group ? t('编辑分组', 'Edit group') : t('新建分组', 'New group')}
      desc={t('分组决定其成员可以使用哪些节点端点', 'A group decides which endpoints its members can use')}
      footer={<><Button variant="ghost" onClick={() => close(false)}>{t('取消', 'Cancel')}</Button><Button variant="primary" loading={busy} onClick={save} disabled={!v.name.trim()}>{t('保存', 'Save')}</Button></>}>
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
          <Field label={t('名称', 'Name')}><Input value={v.name} onChange={(e) => set('name', e.target.value)} placeholder={t('科研组', 'Research')} /></Field>
          <Field as="div" label={t('颜色', 'Color')}>
            <div className="flex h-9 items-center gap-1.5">
              {Object.entries(GROUP_COLORS).map(([k, c]) => (
                <button key={k} type="button" aria-label={k} onClick={() => set('color', k)} className={cn('h-5 w-5 rounded-full ring-offset-2 ring-offset-panel transition', v.color === k && 'ring-2 ring-fg/60')} style={{ background: c }} />
              ))}
            </div>
          </Field>
        </div>
        <Field label={t('描述', 'Description')}><Textarea rows={2} value={v.description} onChange={(e) => set('description', e.target.value)} /></Field>
        <div>
          <div className="label mb-1.5">{t('可用端点', 'Endpoints')} <span className="text-subtle">· {v.endpoint_ids.length}</span></div>
          <EndpointPicker servers={servers} value={v.endpoint_ids} onChange={(x) => set('endpoint_ids', x)} />
        </div>
      </div>
    </Dialog>
  )
}

function SharedLink({ g, onDone }: { g: Group; onDone: () => void }) {
  const { t } = useT()
  const [busy, setBusy] = useState(false)
  const [cfgOpen, setCfgOpen] = useState(false)
  const [resetConfirm, setResetConfirm] = useState(false)
  const [quotaGb, setQuotaGb] = useState('0')
  const [resetStrategy, setResetStrategy] = useState('none')
  const [resetDay, setResetDay] = useState(1)
  const [expire, setExpire] = useState('')
  const on = !!g.shared?.enabled
  const url = g.shared_urls?.auto ?? (g.shared ? `${location.origin}/sub/${g.shared.token}` : '')
  const pageUrl = g.shared_urls?.page ?? (g.shared ? `${location.origin}/s/${g.shared.token}` : '')

  const toggle = async (next: boolean) => {
    setBusy(true)
    try {
      await post(`groups/${g.id}/shared-link`, {
        enabled: next,
        quota_gb: g.shared ? +(g.shared.quota_bytes / GB).toFixed(2) : 0,
        reset_strategy: g.shared?.reset_strategy ?? 'none',
        reset_day: g.shared?.reset_day ?? 1,
        expire_at: g.shared?.expire_at ?? null,
      })
      toast.success(next ? t('已开启分组共享订阅', 'Shared link enabled') : t('已关闭分组共享订阅', 'Shared link disabled'))
      onDone()
    } catch (e: any) {
      toast.error(e?.message || t('操作失败', 'Action failed'))
    } finally {
      setBusy(false)
    }
  }

  const openCfg = () => {
    const strat = g.shared?.reset_strategy || 'none'
    const day = g.shared?.reset_day || 1
    setQuotaGb(g.shared?.quota_bytes ? String(+(g.shared.quota_bytes / GB).toFixed(2)) : '0')
    setResetStrategy(strat)
    setResetDay(strat === 'weekly' ? Math.min(Math.max(day, 1), 7) : day)
    setExpire(toLocalDateInput(g.shared?.expire_at))
    setCfgOpen(true)
  }

  const onStrategyChange = (strategy: string) => {
    setResetStrategy(strategy)
    setResetDay((cur) => (strategy === 'weekly' ? Math.min(Math.max(cur || 1, 1), 7) : Math.min(Math.max(cur || 1, 1), 31)))
  }

  const saveCfg = async () => {
    setBusy(true)
    try {
      const q = Math.max(0, Number(quotaGb) || 0)
      const clampedDay = resetStrategy === 'weekly' ? Math.min(Math.max(Number(resetDay) || 1, 1), 7) : Math.min(Math.max(Number(resetDay) || 1, 1), 31)
      await post(`groups/${g.id}/shared-link`, {
        enabled: true,
        quota_gb: q,
        reset_strategy: resetStrategy,
        reset_day: clampedDay,
        expire_at: expire ? new Date(`${expire}T23:59:59`).toISOString() : null,
      })
      toast.success(t('已更新共享订阅配置', 'Shared link updated'))
      setCfgOpen(false)
      onDone()
    } catch (e: any) {
      toast.error(e?.message || t('保存失败', 'Save failed'))
    } finally {
      setBusy(false)
    }
  }

  const resetLabel = g.shared ? sharedResetLabel(g.shared.reset_strategy, g.shared.reset_day, t) : ''

  return (
    <div className="border-t border-line px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-[12.5px] font-medium"><Link2 className="h-3.5 w-3.5 text-subtle" />{t('分组共享订阅', 'Shared group link')}</div>
        <div className="flex items-center gap-1.5">
          {on && pageUrl && (
            <a href={pageUrl} target="_blank" rel="noreferrer" title={t('打开订阅页', 'Open user page')} aria-label={t('打开订阅页', 'Open user page')}
              className="grid h-7 w-7 place-items-center rounded-lg text-muted transition-colors hover:bg-elev hover:text-fg">
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
          {on && (
            <Button size="icon-sm" variant="ghost" title={t('配额、重置周期与有效期', 'Quota, reset cycle & expiry')} aria-label={t('配额、重置周期与有效期', 'Quota, reset cycle & expiry')} onClick={openCfg}>
              <SlidersHorizontal className="h-3.5 w-3.5" />
            </Button>
          )}
          <Switch checked={on} disabled={busy} aria-label={t('开关分组共享订阅', 'Toggle shared link')} onChange={toggle} />
        </div>
      </div>
      {on && g.shared && (
        <div className="mt-2 space-y-2">
          <div className="flex items-center gap-1.5">
            <code className="min-w-0 flex-1 truncate rounded-md border border-line bg-elev/70 px-2 py-1 font-mono text-[11.5px] text-muted">{url}</code>
            <CopyButton text={url} />
          </div>
          {(g.shared.quota_bytes > 0 || resetLabel || g.shared.expire_at) && (
            <div className="space-y-1 text-[11.5px] text-subtle">
              {g.shared.quota_bytes > 0 && (
                <div className="flex items-center gap-2">
                  <Progress value={pct(g.shared.used_bytes, g.shared.quota_bytes)} className="flex-1" />
                  <span className="tabular">{bytes(g.shared.used_bytes)} / {bytes(g.shared.quota_bytes)}</span>
                </div>
              )}
              {(resetLabel || g.shared.expire_at) && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                  {resetLabel && <span>{resetLabel}{g.shared.next_reset ? ` · ${t('下次', 'next')} ${date(g.shared.next_reset)}` : ''}</span>}
                  {g.shared.expire_at && <span>{t('到期', 'Expires')} {date(g.shared.expire_at)}</span>}
                </div>
              )}
            </div>
          )}
        </div>
      )}
      <Dialog open={cfgOpen} onOpenChange={setCfgOpen} title={t(`共享订阅设置 · ${g.name}`, `Shared link settings · ${g.name}`)}
        footer={
          <div className="flex w-full items-center justify-between gap-2">
            <div>
              {g.shared && (
                <Button size="sm" variant="outline" onClick={() => setResetConfirm(true)}>
                  <RotateCcw className="h-3.5 w-3.5" />{t('重置流量', 'Reset traffic')}
                </Button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button variant="ghost" onClick={() => setCfgOpen(false)}>{t('取消', 'Cancel')}</Button>
              <Button variant="primary" loading={busy} onClick={saveCfg}>{t('保存', 'Save')}</Button>
            </div>
          </div>
        }>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('流量配额 (GB)', 'Quota (GB)')} hint={t('0 表示不限', '0 = unlimited')}>
            <Input type="number" min={0} step="any" value={quotaGb} onChange={(e) => setQuotaGb(e.target.value)} />
          </Field>
          <Field as="div" label={t('重置周期', 'Reset cycle')}>
            <div className="flex gap-2">
              <Select value={resetStrategy} onChange={(e) => onStrategyChange(e.target.value)} className="min-w-[100px] flex-1">
                <option value="none">{t('不重置', 'Never')}</option>
                <option value="daily">{t('每日', 'Daily')}</option>
                <option value="weekly">{t('每周', 'Weekly')}</option>
                <option value="monthly">{t('每月', 'Monthly')}</option>
              </Select>
              {resetStrategy === 'weekly' && (
                <Select value={String(resetDay)} onChange={(e) => setResetDay(Number(e.target.value))} className="w-24">
                  {WD_ZH.map((w, i) => <option key={i} value={i + 1}>{t(`周${w}`, WD_EN[i])}</option>)}
                </Select>
              )}
              {resetStrategy === 'monthly' && (
                <Input type="number" min={1} max={31} value={resetDay} onChange={(e) => setResetDay(Number(e.target.value))} className="w-16" title="1–31" />
              )}
            </div>
          </Field>
          <Field label={t('到期日', 'Expiry')} hint={t('留空表示永不过期', 'Empty = never')} className="col-span-2">
            <Input type="date" value={expire} onChange={(e) => setExpire(e.target.value)} />
          </Field>
        </div>
      </Dialog>
      <Confirm
        open={resetConfirm}
        onOpenChange={setResetConfirm}
        danger={false}
        title={t(`重置「${g.name}」共享订阅本周期流量？`, `Reset shared link traffic for “${g.name}”?`)}
        message={t('将清零该共享订阅当前周期的已用流量。', 'Current cycle usage for this shared link will be set to 0.')}
        confirmText={t('重置流量', 'Reset traffic')}
        onConfirm={async () => {
          if (!g.shared) return
          await post(`users/${g.shared.id}/reset-traffic`)
          toast.success(t('已重置流量', 'Traffic reset'))
          onDone()
        }}
      />
    </div>
  )
}

export default function Groups() {
  const { t } = useT()
  usePageTitle(t('分组', 'Groups'))
  const groups = useQuery((sig) => get<Group[]>('groups', undefined, sig), [])
  const servers = useQuery((sig) => get<Server[]>('servers', undefined, sig), [])
  const [dlg, setDlg] = useState<{ open: boolean; group: Group | null }>({ open: false, group: null })
  const [confirm, setConfirm] = useState<Group | null>(null)
  const epMap = new Map((servers.data ?? []).flatMap((s) => s.endpoints.map((e) => [e.id, { e, s }] as const)))
  return (
    <>
      <PageHeader title={t('分组', 'Groups')} desc={t('按分组隔离权限：每个用户只会拿到所属分组包含的节点。', 'Permission separation: users only receive endpoints of their groups.')}
        actions={<Button variant="primary" onClick={() => setDlg({ open: true, group: null })}><Plus className="h-4 w-4" />{t('新建分组', 'New group')}</Button>} />
      {groups.error && !groups.data && <Card><ErrorState error={groups.error} onRetry={() => { groups.reload(); servers.reload() }} /></Card>}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {groups.data?.map((g) => {
          const bySrv = new Map<number, { s: Server; protos: string[] }>()
          g.endpoint_ids.forEach((id) => {
            const x = epMap.get(id)
            if (!x) return
            const cur = bySrv.get(x.s.id) ?? { s: x.s, protos: [] }
            cur.protos.push(x.e.protocol)
            bySrv.set(x.s.id, cur)
          })
          return (
            <Card key={g.id} className="flex flex-col overflow-hidden transition-colors hover:border-subtle/40">
              <div className="flex items-start gap-3 px-4 pt-4">
                <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-line bg-elev" style={{ color: GROUP_COLORS[g.color] ?? g.color }}><Boxes className="h-4 w-4" /></div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 font-semibold">
                    <span className="truncate">{g.name}</span>
                  </div>
                  <div className="line-clamp-2 text-[12.5px] text-muted">{g.description || '—'}</div>
                </div>
                <Menu>
                  <MenuTrigger asChild><Button size="icon-sm" variant="ghost" aria-label={t('更多操作', 'More actions')}><MoreHorizontal className="h-4 w-4" /></Button></MenuTrigger>
                  <MenuContent>
                    <MenuItem icon={<Pencil />} onSelect={() => setDlg({ open: true, group: g })}>{t('编辑', 'Edit')}</MenuItem>
                    <MenuSep />
                    <MenuItem icon={<Trash2 />} danger onSelect={() => setConfirm(g)}>{t('删除', 'Delete')}</MenuItem>
                  </MenuContent>
                </Menu>
              </div>
              <div className="flex items-center gap-4 px-4 pt-3 text-[12.5px] text-muted">
                <span className="flex items-center gap-1.5"><Users className="h-3.5 w-3.5" /><span className="tabular font-medium text-fg">{g.user_count}</span> {t('位用户', 'users')}</span>
                <span><span className="tabular font-medium text-fg">{g.endpoint_ids.length}</span> {t('个端点', 'endpoints')}</span>
                <span><span className="tabular font-medium text-fg">{g.server_ids.length}</span> {t('台服务器', 'servers')}</span>
              </div>
              <div className="flex-1 space-y-1.5 px-4 py-3">
                {[...bySrv.values()].map(({ s, protos }) => (
                  <div key={s.id} className="flex items-center gap-2 rounded-lg bg-elev/55 px-2.5 py-1.5">
                    <Flag code={s.region} size="sm" /><span className="min-w-0 flex-1 truncate text-[12.5px] font-medium">{s.name}</span>
                    <span className="flex gap-1">{protos.map((p, i) => <ProtoBadge key={i} protocol={p} />)}</span>
                  </div>
                ))}
                {!bySrv.size && <div className="py-2 text-[12.5px] text-subtle">{t('未选择任何端点', 'No endpoints selected')}</div>}
              </div>
              <SharedLink g={g} onDone={groups.reload} />
            </Card>
          )
        })}
        {groups.loading && !groups.data && [0, 1, 2].map((i) => <Skeleton key={i} className="h-60 rounded-xl" />)}
      </div>
      {groups.data?.length === 0 && <Card><Empty icon={<Boxes />} title={t('还没有分组', 'No groups yet')} desc={t('先创建分组并选择节点，再把用户加入分组。', 'Create a group with some endpoints, then add users.')} /></Card>}
      <GroupDialog open={dlg.open} group={dlg.group} servers={servers.data ?? []} onOpenChange={(o) => setDlg((p) => ({ ...p, open: o }))} onDone={groups.reload} />
      <Confirm open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)} title={t(`删除分组「${confirm?.name}」？`, `Delete group “${confirm?.name}”?`)}
        onConfirm={async () => { await del(`groups/${confirm!.id}`); toast.success(t('已删除', 'Deleted')); groups.reload() }} />
    </>
  )
}
