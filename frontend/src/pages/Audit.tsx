import { ChevronDown, ChevronRight, RefreshCw, ScrollText } from 'lucide-react'
import { Fragment, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Badge, Button, Card, Empty, ErrorState, PageHeader, Select, Skeleton } from '@/components/ui'
import { get, type AuditLogItem } from '@/lib/api'
import { date } from '@/lib/format'
import { usePageTitle, useQuery } from '@/lib/hooks'
import { useT } from '@/lib/i18n'

const PAGE_SIZE = 50

export default function Audit() {
  const { t } = useT()
  usePageTitle(t('审计日志', 'Audit log'))
  const [action, setAction] = useState('')
  const [extra, setExtra] = useState<AuditLogItem[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [expanded, setExpanded] = useState<number | null>(null)

  const logs = useQuery((sig) => get<AuditLogItem[]>('audit', { limit: PAGE_SIZE, offset: 0, action }, sig), [action])

  useEffect(() => {
    setExtra([])
    setExpanded(null)
    setHasMore((logs.data?.length ?? 0) >= PAGE_SIZE)
  }, [logs.data, action])

  const items = [...(logs.data ?? []), ...extra]

  const loadMore = async () => {
    setLoadingMore(true)
    try {
      const next = await get<AuditLogItem[]>('audit', { limit: PAGE_SIZE, offset: items.length, action })
      setExtra((p) => [...p, ...next])
      setHasMore(next.length >= PAGE_SIZE)
    } catch (e: any) {
      toast.error(e?.message || t('加载失败', 'Load failed'))
    } finally {
      setLoadingMore(false)
    }
  }

  const tone = (a: string): 'bad' | 'ok' | 'info' | 'neutral' =>
    a.includes('delete') || a.includes('failed') || a.includes('revoke')
      ? 'bad'
      : a.includes('create') || a === 'auth.login'
        ? 'ok'
        : a.startsWith('agent')
          ? 'info'
          : 'neutral'

  return (
    <>
      <PageHeader title={t('审计日志', 'Audit log')} desc={t('所有管理员与 API 令牌的写操作（敏感字段已脱敏）', 'Every admin and API-token write action (secrets redacted)')}
        actions={
          <>
            <Select className="h-8 w-44" value={action} onChange={(e) => setAction(e.target.value)}>
              <option value="">{t('全部操作', 'All actions')}</option>
              {['auth', 'server', 'endpoint', 'group', 'user', 'token', 'import', 'agent', 'settings'].map((a) => <option key={a} value={a}>{a}.*</option>)}
            </Select>
            <Button size="sm" variant="outline" onClick={() => logs.reload()} loading={logs.loading && !!logs.data}>
              <RefreshCw className="h-3.5 w-3.5" />{t('刷新', 'Refresh')}
            </Button>
          </>
        } />
      <Card>
        {logs.error && !logs.data ? (
          <ErrorState error={logs.error} onRetry={() => logs.reload()} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-[13px]">
              <thead><tr className="text-left text-[11px] uppercase tracking-[0.04em] text-subtle">
                <th className="w-8 pl-4 py-2.5" />
                <th className="px-2 py-2.5 font-medium">{t('时间', 'Time')}</th><th className="px-3 py-2.5 font-medium">{t('操作者', 'Actor')}</th>
                <th className="px-3 py-2.5 font-medium">{t('操作', 'Action')}</th><th className="px-3 py-2.5 font-medium">{t('对象', 'Target')}</th>
                <th className="px-3 py-2.5 font-medium">{t('详情', 'Detail')}</th><th className="px-3 py-2.5 font-medium">IP</th></tr></thead>
              <tbody>
                {items.map((l) => {
                  const hasDetail = Object.keys(l.detail || {}).length > 0
                  const isOpen = expanded === l.id
                  return (
                    <Fragment key={l.id}>
                      <tr onClick={() => hasDetail && setExpanded(isOpen ? null : l.id)} className={'border-t border-line/70 align-top transition-colors ' + (hasDetail ? 'cursor-pointer hover:bg-elev/40' : '')}>
                        <td className="pl-4 py-2.5 text-subtle">
                          {hasDetail ? (isOpen ? <ChevronDown className="mt-0.5 h-3.5 w-3.5" /> : <ChevronRight className="mt-0.5 h-3.5 w-3.5" />) : null}
                        </td>
                        <td className="tabular whitespace-nowrap px-2 py-2.5 text-muted">{date(l.ts, true)}</td>
                        <td className="px-3 py-2.5 font-mono text-[12px]">{l.actor}</td>
                        <td className="px-3 py-2.5"><Badge tone={tone(l.action)}>{l.action}</Badge></td>
                        <td className="px-3 py-2.5 font-mono text-[12px] text-muted">{l.target || '—'}</td>
                        <td className="max-w-[340px] truncate px-3 py-2.5 font-mono text-[11.5px] text-subtle">{hasDetail ? JSON.stringify(l.detail) : '—'}</td>
                        <td className="px-3 py-2.5 font-mono text-[12px] text-subtle">{l.ip || '—'}</td>
                      </tr>
                      {isOpen && hasDetail && (
                        <tr className="border-t border-line/50 bg-elev/35">
                          <td colSpan={7} className="px-6 py-3">
                            <pre className="overflow-x-auto whitespace-pre-wrap break-all font-mono text-[11.5px] leading-relaxed text-fg/85">
                              {JSON.stringify(l.detail, null, 2)}
                            </pre>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
            {logs.loading && !logs.data && <div className="space-y-2 p-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-9" />)}</div>}
            {logs.data && items.length === 0 && <Empty icon={<ScrollText />} title={t('暂无记录', 'Nothing yet')} />}
            {hasMore && (
              <div className="border-t border-line px-4 py-3 text-center">
                <Button size="sm" variant="outline" loading={loadingMore} onClick={loadMore}>
                  {t('加载更多', 'Load more')}
                </Button>
              </div>
            )}
          </div>
        )}
      </Card>
    </>
  )
}
