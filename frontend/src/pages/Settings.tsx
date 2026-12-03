import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button, Card, CardHeader, CodeBlock, ErrorState, Field, Input, PageHeader, Skeleton, Textarea } from '@/components/ui'
import { get, put, type PanelSettings } from '@/lib/api'
import { usePageTitle, useQuery } from '@/lib/hooks'
import { useT } from '@/lib/i18n'

export default function SettingsPage() {
  const { t } = useT()
  usePageTitle(t('设置', 'Settings'))
  const s = useQuery((sig) => get<PanelSettings>('settings', undefined, sig), [])
  const [f, setF] = useState<Partial<PanelSettings>>({})
  const [busy, setBusy] = useState(false)

  useEffect(() => { if (s.data) setF(s.data) }, [s.data])
  const set = <K extends keyof PanelSettings>(k: K, v: PanelSettings[K]) => setF((p) => ({ ...p, [k]: v }))

  const save = async () => {
    const rawHours = f.sub_update_hours === null || f.sub_update_hours === undefined ? '' : String(f.sub_update_hours).trim()
    const hours = rawHours === '' ? null : Number(rawHours)
    if (hours !== null && (!Number.isInteger(hours) || hours < 1 || hours > 168)) {
      toast.error(t('更新间隔需为 1–168 之间的整数', 'Update interval must be an integer between 1 and 168'))
      return
    }
    setBusy(true)
    try {
      await put('settings', {
        site_title: f.site_title ?? '',
        public_url: (f.public_url ?? '').trim(),
        sub_update_hours: hours,
        support_url: (f.support_url ?? '').trim(),
        announcement: f.announcement ?? '',
      })
      toast.success(t('已保存', 'Saved'))
      s.reload({ silent: true })
    } catch (e: any) {
      toast.error(e?.message || t('保存失败', 'Save failed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHeader title={t('设置', 'Settings')} actions={<Button variant="primary" loading={busy} disabled={s.loading || !s.data} onClick={save}>{t('保存', 'Save')}</Button>} />
      {s.error && !s.data ? (
        <Card><ErrorState error={s.error} onRetry={() => s.reload()} /></Card>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          <Card className="pb-5">
            <CardHeader title={t('订阅', 'Subscription')} desc={t('影响订阅文件名、更新间隔与用户页面', 'Affects profile name, update interval and the user page')} />
            {s.loading && !s.data ? (
              <div className="mt-4 space-y-3 px-5">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-9" />)}</div>
            ) : (
              <div className="mt-4 space-y-3 px-5">
                <Field label={t('站点标题', 'Site title')}><Input value={f.site_title ?? ''} onChange={(e) => set('site_title', e.target.value)} placeholder="NodeHub" /></Field>
                <Field label={t('公开访问地址', 'Public URL')} hint={t('用于生成订阅链接与 Agent 安装命令，例如 https://panel.example.com', 'Used for subscription links and agent install commands')}><Input value={f.public_url ?? ''} onChange={(e) => set('public_url', e.target.value)} placeholder="https://panel.example.com" /></Field>
                <Field label={t('客户端更新间隔（小时）', 'Client update interval (hours)')} hint={t('范围 1–168，留空使用默认值', 'Range 1–168; leave blank for default')}><Input type="number" min={1} max={168} value={f.sub_update_hours ?? ''} onChange={(e) => set('sub_update_hours', e.target.value)} placeholder="12" /></Field>
                <Field label={t('支持链接', 'Support URL')} hint={t('展示在用户订阅页顶部与底部', 'Displayed on the user subscription page')}><Input value={f.support_url ?? ''} onChange={(e) => set('support_url', e.target.value)} placeholder="https://t.me/..." /></Field>
                <Field label={t('用户页公告', 'Announcement on user page')}><Textarea rows={3} value={f.announcement ?? ''} onChange={(e) => set('announcement', e.target.value)} /></Field>
              </div>
            )}
          </Card>
          <Card className="pb-5">
            <CardHeader title={t('运行信息', 'Runtime')} desc={t('通过环境变量配置（docker-compose.yml / .env）', 'Configured via environment variables')} />
            <div className="mt-4 space-y-3 px-5 text-[13px]">
              <div className="flex justify-between"><span className="text-muted">{t('时区（流量重置按此计算）', 'Timezone (resets use it)')}</span><span className="font-mono">{f.timezone || '—'}</span></div>
              <CodeBlock>{`NODEHUB_ADMIN_PASSWORD=…        # 管理员密码（启动时哈希）
NODEHUB_SECRET_KEY=…            # 会话签名密钥
NODEHUB_PUBLIC_URL=https://panel.example.com
NODEHUB_COOKIE_SECURE=true      # 经 HTTPS 访问时开启
NODEHUB_TIMEZONE=Asia/Shanghai`}</CodeBlock>
              <div className="text-[12.5px] text-muted">{t('备份：复制 data/ 目录（SQLite 数据库 + 密钥）即可。', 'Backup: copy the data/ directory (SQLite DB + key).')}</div>
            </div>
          </Card>
        </div>
      )}
    </>
  )
}
