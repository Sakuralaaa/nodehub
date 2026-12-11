import { AlertTriangle, CalendarClock, Download, LifeBuoy, Megaphone, RefreshCcw, ShieldAlert } from 'lucide-react'
import QRCode from 'qrcode'
import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { Logo, ThemeLangControls } from '@/components/Layout'
import { ProtoBadge } from '@/components/shared'
import { Button, Card, CopyButton, ErrorState, Segmented, Skeleton } from '@/components/ui'
import { ApiError, get, type SubInfo } from '@/lib/api'
import { bytes, cn, date, daysLeft, pct } from '@/lib/format'
import { usePageTitle, useQuery } from '@/lib/hooks'
import { useT } from '@/lib/i18n'

function b64Utf8(s: string): string {
  const arr = new TextEncoder().encode(s)
  let bin = ''
  arr.forEach((b) => { bin += String.fromCharCode(b) })
  return btoa(bin)
}

function Ring({ value }: { value: number }) {
  const r = 50
  const c = 2 * Math.PI * r
  const v = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0))
  const color = v >= 100 ? 'rgb(var(--bad))' : v >= 80 ? 'rgb(var(--warn))' : 'rgb(var(--accent))'
  return (
    <svg viewBox="0 0 120 120" className="h-[124px] w-[124px] -rotate-90" aria-hidden="true">
      <circle cx="60" cy="60" r={r} fill="none" stroke="rgb(var(--elev))" strokeWidth="8" />
      <circle cx="60" cy="60" r={r} fill="none" stroke={color} strokeWidth="8" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - v / 100)} style={{ transition: 'stroke-dashoffset 0.8s cubic-bezier(.2,.8,.2,1)' }} />
    </svg>
  )
}

export default function SubPage() {
  const { token } = useParams()
  const { t } = useT()
  const info = useQuery((sig) => get<SubInfo>(`/api/public/sub/${token}`, undefined, sig), [token])
  const [qrKind, setQrKind] = useState<'auto' | 'clash' | 'singbox'>('auto')
  const [qr, setQr] = useState('')
  const d = info.data
  usePageTitle(undefined, d?.site_title || 'NodeHub')

  useEffect(() => {
    if (!d) return
    let active = true
    QRCode.toDataURL(d.urls[qrKind], { margin: 1, width: 360, color: { dark: '#141413', light: '#ffffff' } })
      .then((url) => { if (active) setQr(url) })
      .catch(() => { if (active) setQr('') })
    return () => { active = false }
  }, [d, qrKind])

  if (info.error) {
    const isNotFound = info.error instanceof ApiError && info.error.status === 404
    return (
      <div className="flex min-h-screen flex-col bg-bg px-4 py-5">
        <div className="mx-auto flex w-full max-w-3xl items-center justify-between">
          <Logo />
          <ThemeLangControls />
        </div>
        <div className="grid flex-1 place-items-center text-center">
          {isNotFound ? (
            <div className="max-w-sm">
              <div className="mx-auto mb-3 grid h-11 w-11 place-items-center rounded-lg border border-line bg-elev text-subtle">
                <ShieldAlert className="h-5 w-5" />
              </div>
              <div className="text-[16px] font-semibold">{t('订阅不存在或已失效', 'Subscription not found or revoked')}</div>
              <div className="mt-1 text-[13px] text-muted">{t('请联系管理员获取新链接', 'Ask your admin for a new link')}</div>
            </div>
          ) : (
            <ErrorState error={info.error} onRetry={() => info.reload()} />
          )}
        </div>
      </div>
    )
  }

  const name = encodeURIComponent(d?.site_title ?? 'NodeHub')
  const apps = d ? [
    { k: 'clash', tag: 'CV', name: 'Clash Verge', sub: 'Mihomo · Win / macOS / Linux', href: `clash://install-config?url=${encodeURIComponent(d.urls.clash)}&name=${name}` },
    { k: 'stash', tag: 'ST', name: 'Stash', sub: 'iOS · macOS', href: `stash://install-config?url=${encodeURIComponent(d.urls.clash)}` },
    { k: 'shadowrocket', tag: 'SR', name: 'Shadowrocket', sub: 'iOS', href: `shadowrocket://add/sub://${b64Utf8(d.urls.v2ray)}?remark=${name}` },
    { k: 'singbox', tag: 'SB', name: 'sing-box', sub: 'iOS · Android · macOS', href: `sing-box://import-remote-profile?url=${encodeURIComponent(d.urls.singbox)}#${name}` },
    { k: 'hiddify', tag: 'HD', name: 'Hiddify', sub: 'Android · Windows', href: `hiddify://import/${d.urls.auto}#${name}` },
    { k: 'v2rayng', tag: 'V2', name: 'v2rayNG', sub: t('Android · v2rayN 请复制下方链接', 'Android · copy link below for v2rayN'), href: `v2rayng://install-sub?url=${encodeURIComponent(d.urls.v2ray)}&name=${name}` },
  ] : []

  const used = d ? d.used_up + d.used_down : 0
  const p = d ? pct(used, d.quota_bytes) : 0
  const dl = d ? daysLeft(d.expire_at) : null
  const statusText: Record<string, [string, string]> = {
    active: [t('正常使用中', 'Active'), 'text-ok'],
    limited: [t('流量已用尽', 'Quota exhausted'), 'text-bad'],
    expired: [t('已过期', 'Expired'), 'text-warn'],
    disabled: [t('已停用', 'Disabled'), 'text-muted'],
  }

  return (
    <div className="min-h-screen bg-bg">
      <div className="mx-auto max-w-3xl px-4 pb-16 pt-5 sm:px-6">
        <header className="mb-6 flex items-center justify-between border-b border-line pb-4">
          <Logo title={d?.site_title || 'NodeHub'} />
          <div className="flex items-center gap-2">
            {d?.support_url && (
              <a href={d.support_url} target="_blank" rel="noreferrer" className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-line bg-panel px-2.5 text-[12px] font-medium text-muted transition-colors hover:bg-elev hover:text-fg">
                <LifeBuoy className="h-3.5 w-3.5" />{t('帮助', 'Support')}
              </a>
            )}
            <ThemeLangControls />
          </div>
        </header>

        {!d ? <div className="space-y-3"><Skeleton className="h-48 rounded-xl" /><Skeleton className="h-64 rounded-xl" /></div> : (
          <div className="animate-slide-up space-y-4">
            <Card className="overflow-hidden">
              <div className="flex flex-col items-center gap-6 p-6 sm:flex-row sm:p-7">
                <div className="relative grid place-items-center">
                  <Ring value={d.quota_bytes ? p : 0} />
                  <div className="absolute text-center">
                    <div className="tabular text-[21px] font-semibold tracking-[-0.03em]">{d.quota_bytes ? `${p.toFixed(0)}%` : '∞'}</div>
                    <div className="text-[11px] text-subtle">{t('已使用', 'used')}</div>
                  </div>
                </div>
                <div className="min-w-0 flex-1 text-center sm:text-left">
                  <div className="text-[12.5px] text-muted">{t('账号', 'Account')} · <span className="font-mono font-medium text-fg">{d.username}</span></div>
                  <div className={cn('mt-0.5 text-[21px] font-semibold tracking-[-0.02em]', statusText[d.status]?.[1])}>{statusText[d.status]?.[0]}</div>
                  <div className="mt-4 grid grid-cols-3 gap-3 border-t border-line/70 pt-3.5">
                    <div><div className="text-[11px] text-subtle">{t('已用流量', 'Used')}</div><div className="tabular mt-0.5 font-semibold">{bytes(used)}</div></div>
                    <div><div className="text-[11px] text-subtle">{t('总流量', 'Quota')}</div><div className="tabular mt-0.5 font-semibold">{d.quota_bytes ? bytes(d.quota_bytes) : t('不限', 'Unlimited')}</div></div>
                    <div><div className="text-[11px] text-subtle">{t('剩余', 'Left')}</div><div className="tabular mt-0.5 font-semibold">{d.quota_bytes ? bytes(Math.max(0, d.quota_bytes - used)) : '∞'}</div></div>
                  </div>
                  <div className="mt-3.5 flex flex-wrap justify-center gap-x-5 gap-y-1 text-[12.5px] text-muted sm:justify-start">
                    <span className="flex items-center gap-1.5"><CalendarClock className="h-3.5 w-3.5" />{d.expire_at ? <>{t('到期', 'Expires')} {date(d.expire_at)}{dl !== null && dl > 0 && <span className="text-subtle">（{t(`${dl} 天`, `${dl}d`)}）</span>}</> : t('永久有效', 'Never expires')}</span>
                    {d.next_reset && <span className="flex items-center gap-1.5"><RefreshCcw className="h-3.5 w-3.5" />{t('流量重置', 'Resets')} {date(d.next_reset)}</span>}
                  </div>
                </div>
              </div>
              {d.announcement && (
                <div className="flex items-start gap-2.5 border-t border-line bg-elev/50 px-6 py-3 text-[13px] text-fg/90">
                  <Megaphone className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                  <span className="whitespace-pre-line">{d.announcement}</span>
                </div>
              )}
            </Card>

            <Card className="p-5 sm:p-6">
              <div className="text-[14.5px] font-semibold">{t('客户端导入', 'Import to client')}</div>
              <div className="mt-0.5 text-[12.5px] text-muted">{t('在已安装客户端的设备上点击对应项，或扫描右侧二维码。', 'Select your client on a device where it is installed, or scan the QR code.')}</div>
              {d.status !== 'active' && (
                <div className="mt-3 flex items-center gap-2 rounded-lg border border-warn/30 bg-warn/10 px-3 py-2 text-[12.5px] text-warn">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>{t('当前账号非正常状态，导入后暂不会返回可用节点。', 'This account is currently inactive; no active nodes will be served until restored.')}</span>
                </div>
              )}
              <div className="mt-4 grid gap-5 md:grid-cols-[1fr_auto]">
                <div className="grid gap-2 sm:grid-cols-2">
                  {apps.map((a) => (
                    <a key={a.k} href={a.href} className="group flex items-center gap-3 rounded-lg border border-line bg-panel px-3 py-2.5 transition-colors hover:border-subtle/60 hover:bg-elev/40">
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-md border border-line bg-elev font-mono text-[11.5px] font-semibold text-fg">{a.tag}</span>
                      <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-medium text-fg">{a.name}</span><span className="block truncate text-[11.5px] text-subtle">{a.sub}</span></span>
                      <Download className="h-3.5 w-3.5 text-subtle transition-colors group-hover:text-fg" />
                    </a>
                  ))}
                </div>
                <div className="flex flex-col items-center gap-2">
                  {qr ? <img src={qr} className="h-[176px] w-[176px] rounded-xl border border-line bg-white p-2" alt="QR" /> : <div className="h-[176px] w-[176px] rounded-xl border border-line bg-elev" />}
                  <Segmented size="sm" value={qrKind} onChange={setQrKind} options={[{ value: 'auto', label: t('通用', 'Auto') }, { value: 'clash', label: 'Clash' }, { value: 'singbox', label: 'sing-box' }]} />
                </div>
              </div>
              <div className="mt-5 space-y-2 border-t border-line pt-4">
                {([
                  ['auto', t('通用订阅（自动识别客户端）', 'Universal (auto-detect)')],
                  ['clash', 'Clash / Mihomo YAML'],
                  ['v2ray', 'V2Ray / v2rayN (Base64)'],
                  ['singbox', 'sing-box JSON'],
                ] as const).map(([k, l]) => (
                  <div key={k} className="flex items-center gap-2">
                    <div className="min-w-0 flex-1 rounded-lg border border-line bg-elev/55 px-3 py-1.5"><div className="text-[11px] text-subtle">{l}</div><div className="truncate font-mono text-[12px]">{d.urls[k]}</div></div>
                    <CopyButton text={d.urls[k]} label={t('复制', 'Copy')} />
                  </div>
                ))}
              </div>
            </Card>

            <Card>
              <div className="flex items-center justify-between px-5 pt-4 sm:px-6"><div className="text-[14.5px] font-semibold">{t('可用节点', 'Available nodes')}</div><span className="font-mono text-[12px] text-subtle">{d.nodes.length}</span></div>
              <div className="mt-3 divide-y divide-line border-t border-line">
                {d.nodes.map((n, i) => (
                  <div key={i} className="flex items-center gap-3 px-5 py-2.5 sm:px-6">
                    <ProtoBadge protocol={n.type} />
                    <span className="min-w-0 flex-1 truncate text-[13px]">
                      {n.name}
                      {n.dialer_proxy && <span className="ml-2 inline-block rounded bg-elev px-1.5 py-0.5 text-[11px] text-subtle">{t('经', 'via')} {n.dialer_proxy}</span>}
                    </span>
                    {n.link && <CopyButton text={n.link} variant="ghost" />}
                  </div>
                ))}
                {!d.nodes.length && <div className="px-6 py-6 text-center text-[13px] text-subtle">{t('暂无可用节点', 'No nodes available')}</div>}
              </div>
            </Card>

            <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 pt-2 text-center text-[11.5px] text-subtle">
              <span>{t('请勿分享此页面链接 — 它等同于你的账号凭据。', 'Do not share this page — it is equivalent to your credentials.')}</span>
              {d.support_url && (
                <Button size="sm" variant="ghost" className="h-6 px-2 text-[11.5px]" onClick={() => window.open(d.support_url, '_blank', 'noopener,noreferrer')}>
                  {t('联系支持', 'Contact support')}
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
