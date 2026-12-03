import { Activity, AlertTriangle, ArrowDownRight, ArrowUpRight, CalendarClock, HardDrive, Server, Users } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Flag } from '@/components/shared'
import { Legend, SERIES_COLORS, TrafficChart } from '@/components/TrafficChart'
import { Badge, Card, CardHeader, ErrorState, PageHeader, Progress, Segmented, Skeleton, StatusDot } from '@/components/ui'
import { get, type DashboardSummary, type Series, type Server as Srv, type ServerTrafficItem, type TopUserItem, type User } from '@/lib/api'
import { ago, bytes, bytesParts, cn, daysLeft, pct } from '@/lib/format'
import { usePageTitle, useQuery } from '@/lib/hooks'
import { useT } from '@/lib/i18n'

type Range = '24h' | '7d' | '30d'

function Stat({ icon, label, value, unit, sub, trend }: { icon: ReactNode; label: string; value: ReactNode; unit?: string; sub?: ReactNode; trend?: number | null }) {
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="section-kicker">{label}</span>
        <span className="text-subtle [&>svg]:h-3.5 [&>svg]:w-3.5">{icon}</span>
      </div>
      <div className="mt-2.5 flex items-baseline gap-1">
        <span className="tabular text-[25px] font-semibold tracking-[-0.03em] text-fg">{value}</span>
        {unit && <span className="text-[12.5px] font-medium text-muted">{unit}</span>}
        {trend != null && Number.isFinite(trend) && (
          <span className={cn('ml-1.5 inline-flex items-center text-[11.5px] font-medium', trend >= 0 ? 'text-ok' : 'text-bad')}>
            {trend >= 0 ? <ArrowUpRight className="h-3.5 w-3.5" /> : <ArrowDownRight className="h-3.5 w-3.5" />}{Math.abs(trend).toFixed(0)}%
          </span>
        )}
      </div>
      {sub && <div className="mt-1.5 text-[12px] text-subtle">{sub}</div>}
    </Card>
  )
}

export default function Dashboard() {
  const { t } = useT()
  usePageTitle(t('仪表盘', 'Dashboard'))
  const [range, setRange] = useState<Range>('24h')
  const [mode, setMode] = useState<'updown' | 'servers'>('servers')

  const sum = useQuery((sig) => get<DashboardSummary>('dashboard/summary', undefined, sig), [], { interval: 30000 })
  const series = useQuery((sig) => get<Series>('traffic/series', { range, per: mode === 'servers' ? 'server' : undefined }, sig), [range, mode], { interval: 30000 })
  const servers = useQuery((sig) => get<Srv[]>('servers', undefined, sig), [], { interval: 30000 })
  const top = useQuery((sig) => get<TopUserItem[]>('traffic/top-users', { range: range === '24h' ? '7d' : range, limit: 8 }, sig), [range], { interval: 30000 })
  const srvTraffic = useQuery((sig) => get<ServerTrafficItem[]>('traffic/servers', { range }, sig), [range], { interval: 30000 })
  const users = useQuery((sig) => get<User[]>('users', undefined, sig), [], { interval: 30000 })

  const reloadAll = () => {
    sum.reload()
    series.reload()
    servers.reload()
    top.reload()
    srvTraffic.reload()
    users.reload()
  }

  const s = sum.data
  const day = s ? s.traffic_24h.up + s.traffic_24h.down : 0
  const prev = s ? s.traffic_prev_24h.up + s.traffic_prev_24h.down : 0
  const trend = prev ? ((day - prev) / prev) * 100 : null
  const [dv, du] = bytesParts(day)
  const [mv, mu] = bytesParts(s ? s.traffic_30d.up + s.traffic_30d.down : 0)
  const quotaUsers = (users.data ?? [])
    .filter((u) => u.quota_bytes > 0)
    .sort((a, b) => b.used_bytes / b.quota_bytes - a.used_bytes / a.quota_bytes)
    .slice(0, 6)
  const agentServers = (servers.data ?? []).filter((x) => x.kind === 'agent')
  const activeSrvBars = (srvTraffic.data ?? [])
    .filter((r) => r.up + r.down > 0)
    .map((r) => ({ name: r.name, down: r.down, up: r.up }))
  const barChartHeight = Math.max(76, Math.min(220, activeSrvBars.length * 30 + 12))

  return (
    <>
      <PageHeader
        title={t('仪表盘', 'Dashboard')}
        desc={t('节点状态、流量趋势与用户用量一览', 'Node health, traffic trends and user usage at a glance')}
        actions={<Segmented value={range} onChange={setRange} options={[{ value: '24h', label: '24h' }, { value: '7d', label: t('7 天', '7d') }, { value: '30d', label: t('30 天', '30d') }]} />}
      />

      {sum.error && !s ? (
        <Card><ErrorState error={sum.error} onRetry={reloadAll} /></Card>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {s ? (
              <>
                <Stat icon={<Activity />} label={t('24 小时流量', 'Traffic · 24h')} value={dv} unit={du} trend={trend} sub={<>↑ {bytes(s.traffic_24h.up)} · ↓ {bytes(s.traffic_24h.down)}</>} />
                <Stat icon={<HardDrive />} label={t('30 天流量', 'Traffic · 30d')} value={mv} unit={mu} sub={t('全部节点合计', 'All nodes combined')} />
                <Stat
                  icon={<Server />}
                  label={t('在线节点', 'Nodes online')}
                  value={<>{s.servers.online}<span className="text-[15px] font-normal text-subtle">/{s.servers.agent}</span></>}
                  sub={
                    <span className="flex flex-wrap gap-x-2 gap-y-0.5">
                      {s.servers.limited ? <span className="text-bad">{t(`${s.servers.limited} 超额熔断`, `${s.servers.limited} limited`)}</span> : null}
                      {s.servers.static ? <span>{t(`另有 ${s.servers.static} 个静态导入`, `+${s.servers.static} static`)}</span> : (!s.servers.limited ? <span>{t('Agent 心跳正常', 'Agent heartbeats')}</span> : null)}
                    </span>
                  }
                />
                <Stat
                  icon={<Users />}
                  label={t('活跃用户', 'Active users')}
                  value={<>{s.users.active ?? 0}<span className="text-[15px] font-normal text-subtle">/{s.users.total}</span></>}
                  sub={
                    <span className="flex flex-wrap gap-x-2 gap-y-0.5">
                      {s.users.limited ? <span className="text-bad">{t(`${s.users.limited} 超额`, `${s.users.limited} over`)}</span> : null}
                      {s.users.expired ? <span className="text-warn">{t(`${s.users.expired} 过期`, `${s.users.expired} expired`)}</span> : null}
                      {s.users.disabled ? <span>{t(`${s.users.disabled} 停用`, `${s.users.disabled} disabled`)}</span> : null}
                      {!s.users.limited && !s.users.expired && !s.users.disabled ? <span>{t('全部正常', 'All active')}</span> : null}
                    </span>
                  }
                />
              </>
            ) : [0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-[108px] rounded-xl" />)}
          </div>

          <div className="mt-3 grid gap-3 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader
                title={t('流量趋势', 'Traffic')}
                desc={series.data ? <>{t('合计', 'Total')} <span className="tabular font-medium text-fg">{bytes(series.data.total_up + series.data.total_down)}</span></> : ' '}
                right={<Segmented size="sm" value={mode} onChange={setMode} options={[{ value: 'servers', label: t('按节点', 'By node') }, { value: 'updown', label: t('上/下行', 'Up/Down') }]} />}
              />
              {series.error && !series.data ? (
                <ErrorState compact error={series.error} onRetry={() => series.reload()} />
              ) : (
                <>
                  <div className="px-5 pt-2">
                    {series.data && (
                      <Legend
                        items={mode === 'servers'
                          ? series.data.series.map((n, i) => ({ label: n, color: SERIES_COLORS[i % SERIES_COLORS.length] }))
                          : [
                            { label: t('下行', 'Download'), color: 'var(--c1)', value: bytes(series.data.total_down) },
                            { label: t('上行', 'Upload'), color: 'var(--c2)', value: bytes(series.data.total_up) },
                          ]}
                      />
                    )}
                  </div>
                  <div className="px-2 pb-3 pt-2"><TrafficChart data={series.data} mode={mode} height={260} /></div>
                </>
              )}
            </Card>

            <Card>
              <CardHeader title={t('节点状态', 'Node status')} right={<Link to="/nodes" className="text-[12px] font-medium text-accent hover:underline">{t('全部', 'View all')}</Link>} />
              <div className="mt-2 divide-y divide-line">
                {agentServers.map((x) => {
                  const tr = srvTraffic.data?.find((r) => r.server_id === x.id)
                  return (
                    <div key={x.id} className="flex items-center gap-3 px-5 py-3">
                      <Flag code={x.region} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate font-medium text-fg">{x.name}</span>
                          <StatusDot on={x.online} />
                          {x.limited && <Badge tone="bad">{t('超额', 'Limited')}</Badge>}
                        </div>
                        <div className="truncate text-[12px] text-subtle">
                          {x.online ? t('在线', 'Online') : t('离线', 'Offline')} · {ago(x.last_seen)}
                          {x.quota_bytes > 0 ? ` · ${bytes(x.used_bytes)}/${bytes(x.quota_bytes, 0)}` : ` · Xray ${x.xray_version || '—'}`}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="tabular text-[13px] font-medium">{bytes(tr ? tr.up + tr.down : 0)}</div>
                        <div className="text-[11px] text-subtle">{range}</div>
                      </div>
                    </div>
                  )
                })}
                {servers.data && agentServers.length === 0 && (
                  <div className="px-5 py-6 text-center text-[12.5px] text-subtle">{t('暂无 Agent 节点', 'No agent nodes')}</div>
                )}
                {!servers.data && !servers.error && <div className="space-y-3 p-5">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-10" />)}</div>}
                {servers.error && !servers.data && <ErrorState compact error={servers.error} onRetry={() => servers.reload()} />}
              </div>
              {activeSrvBars.length > 0 && (
                <div className="border-t border-line/70 px-3 py-2">
                  <ResponsiveContainer width="100%" height={barChartHeight}>
                    <BarChart data={activeSrvBars} layout="vertical" margin={{ left: 4, right: 8, top: 4, bottom: 4 }}>
                      <XAxis type="number" hide />
                      <YAxis type="category" dataKey="name" width={104} tickLine={false} axisLine={false} tick={{ fontSize: 11.5 }} />
                      <Tooltip formatter={(v: number) => bytes(v)} cursor={false} contentStyle={{ background: 'rgb(var(--panel))', border: '1px solid rgb(var(--line))', borderRadius: 8, fontSize: 12 }} />
                      <Bar dataKey="down" stackId="a" fill="var(--c1)" radius={[3, 0, 0, 3]} barSize={10} name={t('下行', 'Down')} />
                      <Bar dataKey="up" stackId="a" fill="var(--c2)" radius={[0, 3, 3, 0]} barSize={10} name={t('上行', 'Up')} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Card>
          </div>

          <div className="mt-3 grid gap-3 lg:grid-cols-2 xl:grid-cols-3">
            <Card>
              <CardHeader title={t('流量排行', 'Top users')} desc={range === '24h' ? t('近 7 天', 'Last 7 days') : range} />
              <div className="mt-3 space-y-2.5 px-5 pb-5">
                {(top.data ?? []).map((u, i) => {
                  const max = top.data![0]?.total || 1
                  return (
                    <div key={u.user_id} className="flex items-center gap-3">
                      <span className="w-4 text-right font-mono text-[11.5px] tabular text-subtle">{i + 1}</span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2 text-[13px]"><span className="truncate font-medium">{u.username}</span><span className="tabular text-muted">{bytes(u.total)}</span></div>
                        <div className="mt-1 h-1 overflow-hidden rounded-full bg-elev"><div className="h-full rounded-full bg-accent" style={{ width: `${(u.total / max) * 100}%` }} /></div>
                      </div>
                    </div>
                  )
                })}
                {top.data?.length === 0 && <div className="py-6 text-center text-[12.5px] text-subtle">{t('暂无数据', 'No data yet')}</div>}
              </div>
            </Card>

            <Card>
              <CardHeader title={t('配额使用', 'Quota usage')} desc={t('本周期已用 / 总配额', 'Used this cycle / quota')} right={<Link to="/users" className="text-[12px] font-medium text-accent hover:underline">{t('管理', 'Manage')}</Link>} />
              <div className="mt-3 space-y-3.5 px-5 pb-5">
                {quotaUsers.map((u) => {
                  const p = pct(u.used_bytes, u.quota_bytes)
                  return (
                    <div key={u.id}>
                      <div className="mb-1.5 flex items-center justify-between gap-2 text-[13px]">
                        <span className="truncate font-medium">{u.username}</span>
                        <span className="tabular text-[12px] text-muted"><span className={cn(p >= 100 ? 'text-bad' : p >= 80 ? 'text-warn' : 'text-fg')}>{bytes(u.used_bytes)}</span> / {bytes(u.quota_bytes, 0)}</span>
                      </div>
                      <Progress value={p} />
                    </div>
                  )
                })}
                {users.data && quotaUsers.length === 0 && <div className="py-6 text-center text-[12.5px] text-subtle">{t('暂无配额限制用户', 'No users with quota limits')}</div>}
              </div>
            </Card>

            <Card>
              <CardHeader title={t('需要关注', 'Needs attention')} />
              <div className="mt-2 divide-y divide-line">
                {s?.servers_near_quota?.map((srv) => (
                  <div key={`sq${srv.id}`} className="flex items-center gap-3 px-5 py-2.5">
                    <span className={cn('grid h-7 w-7 shrink-0 place-items-center rounded-md', srv.limited ? 'bg-bad/10 text-bad' : 'bg-warn/10 text-warn')}><Server className="h-3.5 w-3.5" /></span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{srv.name}</div>
                      <div className="text-[12px] text-subtle">
                        {srv.limited ? t('单机超额已熔断', 'Server over quota (cut off)') : t('单机流量即将用尽', 'Server almost out of quota')} · {bytes(srv.used_bytes)} / {bytes(srv.quota_bytes, 0)}
                      </div>
                    </div>
                    {srv.limited && <Badge tone="bad">{t('超额', 'Limited')}</Badge>}
                  </div>
                ))}
                {s?.near_quota.map((u) => (
                  <div key={`q${u.id}`} className="flex items-center gap-3 px-5 py-2.5">
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-warn/10 text-warn"><AlertTriangle className="h-3.5 w-3.5" /></span>
                    <div className="min-w-0 flex-1"><div className="truncate font-medium">{u.username}</div><div className="text-[12px] text-subtle">{t('流量即将用尽', 'Almost out of quota')} · {pct(u.used_bytes, u.quota_bytes).toFixed(0)}%</div></div>
                  </div>
                ))}
                {s?.expiring_soon.map((u) => (
                  <div key={`e${u.id}`} className="flex items-center gap-3 px-5 py-2.5">
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-accent/10 text-accent"><CalendarClock className="h-3.5 w-3.5" /></span>
                    <div className="min-w-0 flex-1"><div className="truncate font-medium">{u.username}</div><div className="text-[12px] text-subtle">{t(`${daysLeft(u.expire_at)} 天后到期`, `Expires in ${daysLeft(u.expire_at)}d`)}</div></div>
                  </div>
                ))}
                {agentServers.filter((x) => !x.online).map((x) => (
                  <div key={`s${x.id}`} className="flex items-center gap-3 px-5 py-2.5">
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-bad/10 text-bad"><Server className="h-3.5 w-3.5" /></span>
                    <div className="min-w-0 flex-1"><div className="truncate font-medium">{x.name}</div><div className="text-[12px] text-subtle">{t('Agent 失联', 'Agent offline')} · {ago(x.last_seen)}</div></div>
                    <Badge tone="bad">{t('离线', 'Offline')}</Badge>
                  </div>
                ))}
                {s && !s.near_quota.length && !s.expiring_soon.length && !s.servers_near_quota?.length && agentServers.every((x) => x.online) && (
                  <div className="px-5 py-8 text-center text-[12.5px] text-subtle">{t('所有节点与配额均处于正常状态', 'All systems nominal')}</div>
                )}
              </div>
            </Card>
          </div>
        </>
      )}
    </>
  )
}
