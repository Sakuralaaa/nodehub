import { ScrollText } from 'lucide-react'
import { useState } from 'react'
import { Badge, Card, Empty, PageHeader, Select, Skeleton } from '@/components/ui'
import { get } from '@/lib/api'
import { date } from '@/lib/format'
import { useQuery } from '@/lib/hooks'
import { useT } from '@/lib/i18n'

export default function Audit() {
  const { t } = useT()
  const [action, setAction] = useState('')
  const logs = useQuery(() => get<any[]>('audit', { limit: 200, action }), [action])
  const tone = (a: string) => (a.includes('delete') || a.includes('failed') || a.includes('revoke') ? 'bad' : a.includes('create') || a === 'auth.login' ? 'ok' : a.startsWith('agent') ? 'info' : 'neutral') as any
  return (
    <>
      <PageHeader title={t('审计日志', 'Audit log')} desc={t('所有管理员与 API 令牌的写操作（敏感字段已脱敏）', 'Every admin and API-token write action (secrets redacted)')}
        actions={<Select className="h-8 w-44" value={action} onChange={(e) => setAction(e.target.value)}>
          <option value="">{t('全部操作', 'All actions')}</option>
          {['auth', 'server', 'endpoint', 'group', 'user', 'token', 'import', 'agent', 'settings'].map((a) => <option key={a} value={a}>{a}.*</option>)}
        </Select>} />
      <Card>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-[13px]">
            <thead><tr className="text-left text-[11.5px] text-subtle">
              <th className="px-5 py-2.5 font-medium">{t('时间', 'Time')}</th><th className="px-3 py-2.5 font-medium">{t('操作者', 'Actor')}</th>
              <th className="px-3 py-2.5 font-medium">{t('操作', 'Action')}</th><th className="px-3 py-2.5 font-medium">{t('对象', 'Target')}</th>
              <th className="px-3 py-2.5 font-medium">{t('详情', 'Detail')}</th><th className="px-3 py-2.5 font-medium">IP</th></tr></thead>
            <tbody>
              {logs.data?.map((l) => (
                <tr key={l.id} className="border-t border-line/70 align-top">
                  <td className="tabular whitespace-nowrap px-5 py-2.5 text-muted">{date(l.ts, true)}</td>
                  <td className="px-3 py-2.5 font-mono text-[12px]">{l.actor}</td>
                  <td className="px-3 py-2.5"><Badge tone={tone(l.action)}>{l.action}</Badge></td>
                  <td className="px-3 py-2.5 font-mono text-[12px] text-muted">{l.target}</td>
                  <td className="max-w-[340px] truncate px-3 py-2.5 font-mono text-[11.5px] text-subtle" title={JSON.stringify(l.detail)}>{Object.keys(l.detail || {}).length ? JSON.stringify(l.detail) : '—'}</td>
                  <td className="px-3 py-2.5 font-mono text-[12px] text-subtle">{l.ip || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {logs.loading && !logs.data && <div className="space-y-2 p-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-9" />)}</div>}
          {logs.data?.length === 0 && <Empty icon={<ScrollText />} title={t('暂无记录', 'Nothing yet')} />}
        </div>
      </Card>
    </>
  )
}
