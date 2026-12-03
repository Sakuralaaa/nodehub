import { CalendarClock, Download, Megaphone, RefreshCcw, ShieldAlert, Zap } from 'lucide-react'
import QRCode from 'qrcode'
import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { ThemeLangControls } from '@/components/Layout'
import { ProtoBadge } from '@/components/shared'
import { Card, CopyButton, Segmented, Skeleton } from '@/components/ui'
import { get } from '@/lib/api'
import { bytes, cn, date, daysLeft, pct } from '@/lib/format'
import { useQuery } from '@/lib/hooks'
import { useT } from '@/lib/i18n'

const b64 = (s: string) => btoa(unescape(encodeURIComponent(s)))

function Ring({ value }: { value: number }) {
  const r = 52
  const c = 2 * Math.PI * r
  const v = Math.min(100, value)
  const color = v >= 100 ? 'rgb(var(--bad))' : v >= 80 ? 'rgb(var(--warn))' : 'url(#ringg)'
  return (
    <svg viewBox="0 0 120 120" className="h-[132px] w-[132px] -rotate-90">
      <defs><linearGradient id="ringg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#8b5cf6" /><stop offset="1" stopColor="#06b6d4" /></linearGradient></defs>
      <circle cx="60" cy="60" r={r} fill="none" stroke="rgb(var(--elev))" strokeWidth="10" />
      <circle cx="60" cy="60" r={r} fill="none" stroke={color} strokeWidth="10" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - v / 100)} style={{ transition: 'stroke-dashoffset 1s cubic-bezier(.2,.8,.2,1)' }} />
    </svg>
  )
}

export default function SubPage() {
  const { token } = useParams()
  const { t } = useT()
  const info = useQuery(() => get<any>(`/api/public/sub/${token}`), [token])
  const [qrKind, setQrKind] = useState<'auto' | 'clash' | 'singbox'>('auto')
  const [qr, setQr] = useState('')
  const d = info.data
  useEffect(() => {
    if (d) QRCode.toDataURL(d.urls[qrKind], { margin: 1, width: 360, color: { dark: '#111116', light: '#ffffff' } }).then(setQr)
  }, [d, qrKind])

  if (info.error) {
    return <div className="grid min-h-screen place-items-center px-4 text-center"><div><ShieldAlert className="mx-auto h-10 w-10 text-subtle" /><div className="mt-3 text-[16px] font-semibold">{t('订阅不存在或已失效', 'Subscription not found or revoked')}</div><div className="mt-1 text-[13px] text-muted">{t('请联系管理员获取新链接', 'Ask your admin for a new link')}</div></div></div>
  }
  const name = encodeURIComponent(d?.site_title ?? 'NodeHub')
  const apps = d ? [
    { k: 'clash', name: 'Clash Verge', sub: 'Mihomo · Win / macOS / Linux', href: `clash://install-config?url=${encodeURIComponent(d.urls.clash)}&name=${name}`, color: 'from-violet-500 to-fuchsia-500' },
    { k: 'stash', name: 'Stash', sub: 'iOS · macOS', href: `stash://install-config?url=${encodeURIComponent(d.urls.clash)}`, color: 'from-sky-500 to-indigo-500' },
    { k: 'shadowrocket', name: 'Shadowrocket', sub: 'iOS', href: `shadowrocket://add/sub://${b64(d.urls.v2ray)}?remark=${name}`, color: 'from-rose-500 to-orange-500' },
    { k: 'singbox', name: 'sing-box', sub: 'iOS · Android · macOS', href: `sing-box://import-remote-profile?url=${encodeURIComponent(d.urls.singbox)}#${name}`, color: 'from-emerald-500 to-teal-500' },
    { k: 'hiddify', name: 'Hiddify', sub: 'Android · Windows', href: `hiddify://import/${d.urls.auto}#${name}`, color: 'from-cyan-500 to-blue-500' },
    { k: 'v2rayng', name: 'v2rayNG', sub: t('Android · v2rayN 请复制链接', 'Android · copy link for v2rayN'), href: `v2rayng://install-sub?url=${encodeURIComponent(d.urls.v2ray)}&name=${name}`, color: 'from-amber-500 to-yellow-500' },
  ] : []
  const used = d ? d.used_up + d.used_down : 0
  const p = d ? pct(used, d.quota_bytes) : 0
  const dl = d ? daysLeft(d.expire_at) : null
  const statusText: Record<string, [string, string]> = { active: [t('正常使用中', 'Active'), 'text-ok'], limited: [t('流量已用尽', 'Quota exhausted'), 'text-bad'], expired: [t('已过期', 'Expired'), 'text-warn'], disabled: [t('已停用', 'Disabled'), 'text-muted'] }

  return (
    <div className="relative min-h-screen overflow-hidden">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[420px] [background:radial-gradient(700px_320px_at_50%_-20%,rgb(var(--accent)/0.18),transparent)]" />
      <div className="relative mx-auto max-w-3xl px-4 pb-16 pt-6 sm:px-6">
        <div className="mb-8 flex items-center justify-between">
          <div className="flex items-center gap-2.5 text-[15px] font-semibold"><span className="grid h-7 w-7 place-items-center rounded-lg bg-gradient-to-br from-violet-500 to-cyan-500 text-white"><Zap className="h-4 w-4" /></span>{d?.site_title ?? 'NodeHub'}</div>
          <ThemeLangControls />
        </div>
        {!d ? <div className="space-y-3"><Skeleton className="h-48 rounded-2xl" /><Skeleton className="h-64 rounded-2xl" /></div> : (
          <div className="animate-slide-up space-y-4">
            <Card className="overflow-hidden rounded-2xl">
              <div className="flex flex-col items-center gap-6 p-6 sm:flex-row sm:p-7">
                <div className="relative grid place-items-center">
                  <Ring value={d.quota_bytes ? p : 0} />
                  <div className="absolute text-center">
                    <div className="tabular text-[22px] font-semibold tracking-[-0.03em]">{d.quota_bytes ? `${p.toFixed(0)}%` : '∞'}</div>
                    <div className="text-[11px] text-subtle">{t('已使用', 'used')}</div>
                  </div>
                </div>
                <div className="min-w-0 flex-1 text-center sm:text-left">
                  <div className="text-[13px] text-muted">{t('你好，', 'Hi, ')}<span className="font-medium text-fg">{d.username}</span></div>
                  <div className={cn('mt-0.5 text-[22px] font-semibold tracking-[-0.02em]', statusText[d.status]?.[1])}>{statusText[d.status]?.[0]}</div>
                  <div className="mt-4 grid grid-cols-3 gap-3">
                    <div><div className="text-[11.5px] text-subtle">{t('已用流量', 'Used')}</div><div className="tabular mt-0.5 font-semibold">{bytes(used)}</div></div>
                    <div><div className="text-[11.5px] text-subtle">{t('总流量', 'Quota')}</div><div className="tabular mt-0.5 font-semibold">{d.quota_bytes ? bytes(d.quota_bytes) : t('不限', 'Unlimited')}</div></div>
                    <div><div className="text-[11.5px] text-subtle">{t('剩余', 'Left')}</div><div className="tabular mt-0.5 font-semibold">{d.quota_bytes ? bytes(Math.max(0, d.quota_bytes - used)) : '∞'}</div></div>
                  </div>
                  <div className="mt-4 flex flex-wrap justify-center gap-x-5 gap-y-1 text-[12.5px] text-muted sm:justify-start">
                    <span className="flex items-center gap-1.5"><CalendarClock className="h-3.5 w-3.5" />{d.expire_at ? <>{t('到期', 'Expires')} {date(d.expire_at)}{dl !== null && dl > 0 && <span className="text-subtle">（{t(`${dl} 天`, `${dl}d`)}）</span>}</> : t('永久有效', 'Never expires')}</span>
                    {d.next_reset && <span className="flex items-center gap-1.5"><RefreshCcw className="h-3.5 w-3.5" />{t('流量重置', 'Resets')} {date(d.next_reset)}</span>}
                  </div>
                </div>
              </div>
              {d.announcement && <div className="flex items-start gap-2 border-t border-line bg-accent/5 px-6 py-3 text-[13px]"><Megaphone className="mt-0.5 h-4 w-4 shrink-0 text-accent" />{d.announcement}</div>}
            </Card>

            <Card className="rounded-2xl p-5 sm:p-6">
              <div className="text-[15px] font-semibold">{t('一键导入', 'One-click import')}</div>
              <div className="mt-1 text-[12.5px] text-muted">{t('在已安装客户端的设备上点击对应按钮，或用客户端扫描二维码。', 'Tap your client on a device where it’s installed, or scan the QR code.')}</div>
              <div className="mt-4 grid gap-5 md:grid-cols-[1fr_auto]">
                <div className="grid gap-2 sm:grid-cols-2">
                  {apps.map((a) => (
                    <a key={a.k} href={a.href} className="group flex items-center gap-3 rounded-xl border border-line bg-panel px-3 py-2.5 transition-all hover:-translate-y-px hover:border-accent/40 hover:shadow-pop">
                      <span className={cn('grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-gradient-to-br text-[13px] font-bold text-white', a.color)}>{a.name[0]}</span>
                      <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-medium">{a.name}</span><span className="block truncate text-[11.5px] text-subtle">{a.sub}</span></span>
                      <Download className="h-4 w-4 text-subtle transition-colors group-hover:text-accent" />
                    </a>
                  ))}
                </div>
                <div className="flex flex-col items-center gap-2">
                  {qr ? <img src={qr} className="h-[180px] w-[180px] rounded-xl border border-line bg-white p-2" alt="QR" /> : <div className="h-[180px] w-[180px]" />}
                  <Segmented size="sm" value={qrKind} onChange={setQrKind} options={[{ value: 'auto', label: t('通用', 'Auto') }, { value: 'clash', label: 'Clash' }, { value: 'singbox', label: 'sing-box' }]} />
                </div>
              </div>
              <div className="mt-5 space-y-2">
                {([['auto', t('通用订阅（自动识别客户端）', 'Universal (auto-detect)')], ['clash', 'Clash / Mihomo YAML'], ['singbox', 'sing-box JSON']] as const).map(([k, l]) => (
                  <div key={k} className="flex items-center gap-2">
                    <div className="min-w-0 flex-1 rounded-lg bg-elev px-3 py-2"><div className="text-[11px] text-subtle">{l}</div><div className="truncate font-mono text-[12px]">{d.urls[k]}</div></div>
                    <CopyButton text={d.urls[k]} label={t('复制', 'Copy')} />
                  </div>
                ))}
              </div>
            </Card>

            <Card className="rounded-2xl">
              <div className="flex items-center justify-between px-5 pt-5 sm:px-6"><div className="text-[15px] font-semibold">{t('可用节点', 'Available nodes')}</div><span className="text-[12px] text-subtle">{d.nodes.length}</span></div>
              <div className="mt-3 divide-y divide-line border-t border-line">
                {d.nodes.map((n: any, i: number) => (
                  <div key={i} className="flex items-center gap-3 px-5 py-2.5 sm:px-6">
                    <ProtoBadge protocol={n.type} />
                    <span className="min-w-0 flex-1 truncate text-[13px]">{n.name}</span>
                    {n.link && <CopyButton text={n.link} variant="ghost" />}
                  </div>
                ))}
                {!d.nodes.length && <div className="px-6 py-6 text-center text-[13px] text-subtle">{t('暂无可用节点', 'No nodes available')}</div>}
              </div>
            </Card>
            <div className="pt-2 text-center text-[11.5px] text-subtle">{t('请勿分享此页面链接 — 它等同于你的账号凭据。', 'Do not share this page — it is equivalent to your credentials.')}</div>
          </div>
        )}
      </div>
    </div>
  )
}
