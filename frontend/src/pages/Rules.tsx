import { Eye, Plus, RotateCcw, Save } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Badge, Button, Card, CardHeader, CodeBlock, Confirm, Dialog, ErrorState, Input, PageHeader, Segmented, Select, Skeleton, Textarea } from '@/components/ui'
import { get, post, put, type ClashConfig, type ClashPreview } from '@/lib/api'
import { copy } from '@/lib/format'
import { usePageTitle, useQuery } from '@/lib/hooks'
import { useT } from '@/lib/i18n'

const RULE_TYPES = ['DOMAIN-SUFFIX', 'DOMAIN', 'DOMAIN-KEYWORD', 'GEOSITE', 'GEOIP', 'IP-CIDR'] as const

function countRules(text: string): number {
  return text.split('\n').filter((l) => {
    const s = l.trim()
    return s && !s.startsWith('#')
  }).length
}

function insertRule(text: string, rule: string, position: 'top' | 'before-match'): string {
  const lines = text.split('\n')
  if (position === 'top') {
    const idx = lines.findIndex((l) => l.trim() && !l.trim().startsWith('#'))
    if (idx === -1) return rule
    lines.splice(idx, 0, rule)
    return lines.join('\n')
  }
  const matchIdx = lines.findIndex((l) => l.trim().replace(/^-\s*/, '').toUpperCase().startsWith('MATCH,'))
  if (matchIdx === -1) return `${text.trimEnd()}\n${rule}`
  lines.splice(matchIdx, 0, rule)
  return lines.join('\n')
}

export default function RulesPage() {
  const { t } = useT()
  usePageTitle(t('分流规则', 'Rules'))
  const cfg = useQuery((sig) => get<ClashConfig>('clash-config', undefined, sig), [])
  const [tab, setTab] = useState<'rules' | 'base'>('rules')
  const [rulesText, setRulesText] = useState('')
  const [baseYaml, setBaseYaml] = useState('')
  const [saving, setSaving] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const [preview, setPreview] = useState<ClashPreview | null>(null)
  const [resetKind, setResetKind] = useState<null | 'rules' | 'base'>(null)

  // Quick-add rule bar state
  const [rType, setRType] = useState<(typeof RULE_TYPES)[number]>('DOMAIN-SUFFIX')
  const [rValue, setRValue] = useState('')
  const [rTarget, setRTarget] = useState('🚀 节点选择')
  const [rPos, setRPos] = useState<'top' | 'before-match'>('top')

  useEffect(() => {
    if (!cfg.data) return
    setRulesText(cfg.data.rules_text)
    setBaseYaml(cfg.data.base_yaml)
    if (cfg.data.available_targets.length && !cfg.data.available_targets.includes(rTarget)) {
      setRTarget(cfg.data.available_targets[0])
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg.data])

  const rulesDirty = !!cfg.data && rulesText.trim() !== cfg.data.rules_text.trim()
  const baseDirty = !!cfg.data && baseYaml.trim() !== cfg.data.base_yaml.trim()
  const anyDirty = rulesDirty || baseDirty
  const ruleCount = useMemo(() => countRules(rulesText), [rulesText])

  const save = async () => {
    setSaving(true)
    try {
      const body: { rules_text?: string; base_yaml?: string } = {}
      if (rulesDirty || cfg.data?.custom_rules) {
        body.rules_text = rulesText.trim() === cfg.data?.default_rules_text.trim() ? '' : rulesText
      }
      if (baseDirty || cfg.data?.custom_base) {
        body.base_yaml = baseYaml.trim() === cfg.data?.default_base_yaml.trim() ? '' : baseYaml
      }
      if (!Object.keys(body).length) {
        toast.success(t('没有变更', 'No changes'))
        return
      }
      const updated = await put<ClashConfig>('clash-config', body)
      cfg.setData(updated)
      toast.success(t('已保存，所有订阅即时生效', 'Saved — active immediately for all subscriptions'))
    } catch (e: any) {
      toast.error(e?.message || t('保存失败', 'Save failed'))
    } finally {
      setSaving(false)
    }
  }

  const runPreview = async () => {
    setPreviewing(true)
    try {
      const res = await post<ClashPreview>('clash-config/preview', {
        rules_text: rulesText,
        base_yaml: baseYaml,
      })
      setPreview(res)
    } catch (e: any) {
      toast.error(e?.message || t('配置校验失败', 'Validation failed'))
    } finally {
      setPreviewing(false)
    }
  }

  const addQuickRule = () => {
    const val = rValue.trim()
    if (!val) return
    const suffix = rType === 'IP-CIDR' || rType === 'GEOIP' ? ',no-resolve' : ''
    const line = `${rType},${val},${rTarget}${suffix}`
    setRulesText((prev) => insertRule(prev, line, rPos))
    setRValue('')
    toast.success(t(`已添加到编辑器（记得点击保存）`, 'Added to editor (click Save to apply)'))
  }

  const snippets = [
    { label: t('屏蔽 QUIC（减少 UDP 443 卡顿）', 'Block QUIC (UDP 443)'), rule: 'AND,((NETWORK,udp),(DST-PORT,443)),REJECT', pos: 'top' as const },
    { label: t('GitHub 强制走节点选择', 'Route GitHub via Select'), rule: 'GEOSITE,github,🚀 节点选择', pos: 'top' as const },
    { label: t('Telegram 强制走节点选择', 'Route Telegram via Select'), rule: 'GEOSITE,telegram,🚀 节点选择', pos: 'top' as const },
    { label: t('局域网段直连', 'Direct RFC1918 LAN'), rule: 'IP-CIDR,192.168.0.0/16,DIRECT,no-resolve', pos: 'top' as const },
  ]

  return (
    <>
      <PageHeader
        title={t('分流规则', 'Routing rules')}
        desc={t('在线管理 Clash / Mihomo 订阅的分流规则与 DNS 配置，保存后所有用户下次拉取订阅立即生效。', 'Edit Clash / Mihomo routing rules and DNS/base YAML live — changes apply immediately on next subscription pull.')}
        actions={
          <>
            <Button variant="outline" loading={previewing} disabled={!cfg.data} onClick={runPreview}>
              <Eye className="h-3.5 w-3.5" />{t('校验并预览', 'Validate & preview')}
            </Button>
            <Button variant="outline" disabled={!cfg.data} onClick={() => setResetKind(tab)}>
              <RotateCcw className="h-3.5 w-3.5" />{t('恢复默认', 'Reset defaults')}
            </Button>
            <Button variant="primary" loading={saving} disabled={!cfg.data || !anyDirty} onClick={save}>
              <Save className="h-3.5 w-3.5" />{t('保存', 'Save')}{anyDirty ? ' *' : ''}
            </Button>
          </>
        }
      />

      {cfg.error && !cfg.data ? (
        <Card><ErrorState error={cfg.error} onRetry={() => cfg.reload()} /></Card>
      ) : !cfg.data ? (
        <div className="space-y-3"><Skeleton className="h-10 w-64" /><Skeleton className="h-96 rounded-xl" /></div>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <Segmented
              value={tab}
              onChange={setTab}
              options={[
                {
                  value: 'rules',
                  label: (
                    <span className="inline-flex items-center gap-1.5">
                      {t('分流规则', 'Rules')}
                      <span className="font-mono text-[11px] text-subtle">{ruleCount}</span>
                      {cfg.data.custom_rules && <span className="h-1.5 w-1.5 rounded-full bg-accent" />}
                    </span>
                  ),
                },
                {
                  value: 'base',
                  label: (
                    <span className="inline-flex items-center gap-1.5">
                      {t('DNS 与基础配置', 'Base & DNS YAML')}
                      {cfg.data.custom_base && <span className="h-1.5 w-1.5 rounded-full bg-accent" />}
                    </span>
                  ),
                },
              ]}
            />
            <div className="flex items-center gap-2 text-[12px] text-subtle">
              {(tab === 'rules' ? cfg.data.custom_rules : cfg.data.custom_base)
                ? <Badge tone="accent">{t('已自定义', 'Customized')}</Badge>
                : <Badge>{t('使用内置默认', 'Built-in default')}</Badge>}
            </div>
          </div>

          {tab === 'rules' ? (
            <div className="grid gap-3 xl:grid-cols-[1fr_300px]">
              <Card className="p-4 sm:p-5">
                <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-elev/40 p-2.5">
                  <Select value={rType} onChange={(e) => setRType(e.target.value as any)} className="h-8 w-[148px]">
                    {RULE_TYPES.map((rt) => <option key={rt} value={rt}>{rt}</option>)}
                  </Select>
                  <Input
                    className="h-8 min-w-[160px] flex-1 font-mono text-[12.5px]"
                    value={rValue}
                    onChange={(e) => setRValue(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addQuickRule() } }}
                    placeholder={rType === 'IP-CIDR' ? '10.0.0.0/8' : rType === 'GEOSITE' ? 'github' : 'example.com'}
                  />
                  <Select value={rTarget} onChange={(e) => setRTarget(e.target.value)} className="h-8 w-[136px]">
                    {cfg.data.available_targets.map((tg) => <option key={tg} value={tg}>{tg}</option>)}
                  </Select>
                  <Select value={rPos} onChange={(e) => setRPos(e.target.value as any)} className="h-8 w-[104px]">
                    <option value="top">{t('置顶插入', 'Insert top')}</option>
                    <option value="before-match">{t('MATCH 前', 'Before MATCH')}</option>
                  </Select>
                  <Button size="sm" variant="primary" disabled={!rValue.trim()} onClick={addQuickRule}>
                    <Plus className="h-3.5 w-3.5" />{t('添加', 'Add')}
                  </Button>
                </div>

                <Textarea
                  rows={20}
                  spellCheck={false}
                  className="font-mono text-[12.5px] leading-[1.65]"
                  value={rulesText}
                  onChange={(e) => setRulesText(e.target.value)}
                  placeholder="GEOSITE,cn,DIRECT&#10;MATCH,🚀 节点选择"
                />
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[12px] text-subtle">
                  <span>{t('每行一条规则，支持 # 注释，自上而下匹配，最后一行通常为 MATCH,🚀 节点选择', 'One rule per line, # comments supported, matched top-to-bottom.')}</span>
                  <span className="tabular font-mono">{ruleCount} {t('条规则', 'rules')}</span>
                </div>
              </Card>

              <div className="space-y-3">
                <Card className="p-4">
                  <div className="section-kicker mb-2.5">{t('可用目标策略组（点击复制）', 'Available targets (click to copy)')}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {cfg.data.available_targets.map((tg) => (
                      <button
                        key={tg}
                        type="button"
                        onClick={async () => {
                          if (await copy(tg)) toast.success(t(`已复制 ${tg}`, `Copied ${tg}`))
                        }}
                        className="rounded-md border border-line bg-elev/70 px-2 py-1 font-mono text-[11.5px] text-fg transition-colors hover:border-subtle hover:bg-elev"
                      >
                        {tg}
                      </button>
                    ))}
                  </div>
                </Card>

                <Card className="p-4">
                  <div className="section-kicker mb-2.5">{t('常用规则一键插入', 'Quick rule snippets')}</div>
                  <div className="space-y-1.5">
                    {snippets.map((sp) => (
                      <button
                        key={sp.rule}
                        type="button"
                        onClick={() => {
                          setRulesText((prev) => insertRule(prev, sp.rule, sp.pos))
                          toast.success(t('已插入规则，点击右上角保存生效', 'Inserted — click Save to apply'))
                        }}
                        className="block w-full rounded-lg border border-line bg-panel px-2.5 py-2 text-left transition-colors hover:border-subtle/70 hover:bg-elev/50"
                      >
                        <div className="text-[12.5px] font-medium text-fg">{sp.label}</div>
                        <div className="mt-0.5 truncate font-mono text-[11px] text-subtle">{sp.rule}</div>
                      </button>
                    ))}
                  </div>
                </Card>

                <Card className="p-4 text-[12px] leading-relaxed text-muted">
                  <div className="section-kicker mb-1.5">{t('生效说明', 'How it works')}</div>
                  <p>{t('规则保存后直接存储在数据库中，无需改代码或重新部署；客户端在下次更新订阅时立即拉取新规则。', 'Saved directly in the database with zero redeploy — clients receive updated rules on their next subscription refresh.')}</p>
                </Card>
              </div>
            </div>
          ) : (
            <div className="grid gap-3 xl:grid-cols-[1fr_300px]">
              <Card className="p-4 sm:p-5">
                <CardHeader
                  className="mb-3 px-0 pt-0"
                  title={t('Clash 基础与 DNS 模板 (YAML)', 'Clash Base & DNS Template (YAML)')}
                  desc={t('控制 mixed-port、ipv6、find-process-mode、sniffer、geox-url 与 dns 等基础段落', 'Controls mixed-port, ipv6, find-process-mode, sniffer, geox-url and dns sections')}
                />
                <Textarea
                  rows={24}
                  spellCheck={false}
                  className="font-mono text-[12px] leading-[1.65]"
                  value={baseYaml}
                  onChange={(e) => setBaseYaml(e.target.value)}
                />
              </Card>

              <div className="space-y-3">
                <Card className="p-4 text-[12.5px] leading-relaxed text-muted">
                  <div className="section-kicker mb-2">{t('注意事项', 'Notes')}</div>
                  <ul className="list-disc space-y-1.5 pl-4">
                    <li>{t('proxies、proxy-groups 和 rules 由系统动态注入，请勿在此 YAML 中填写。', 'proxies, proxy-groups and rules are injected automatically — do not include them here.')}</li>
                    <li>{t('海外 DoH（如 1.1.1.1 / 8.8.8.8）建议带 #🚀 节点选择 后缀走代理，避免国内直连超时拖慢网页加载。', 'Append #🚀 节点选择 to overseas DoH servers (1.1.1.1 / 8.8.8.8) so they never hang on direct connections.')}</li>
                    <li>{t('默认已关闭 ipv6 与 find-process-mode，兼顾解析速度与低开销；如需开启可直接修改并保存。', 'ipv6 and find-process-mode default to off for lower latency; edit freely if needed.')}</li>
                  </ul>
                </Card>
              </div>
            </div>
          )}
        </>
      )}

      <Dialog
        open={!!preview}
        onOpenChange={(o) => !o && setPreview(null)}
        wide="xl"
        title={t('Clash 订阅生成预览', 'Rendered Clash profile preview')}
        desc={preview ? t(`校验通过 · 共 ${preview.rule_count} 条规则（节点凭据已脱敏）`, `Valid · ${preview.rule_count} rules (credentials redacted)`) : undefined}
        footer={<Button variant="primary" onClick={() => setPreview(null)}>{t('关闭', 'Close')}</Button>}
      >
        {preview && <CodeBlock>{preview.yaml}</CodeBlock>}
      </Dialog>

      <Confirm
        open={!!resetKind}
        onOpenChange={(o) => !o && setResetKind(null)}
        danger={false}
        title={resetKind === 'rules' ? t('恢复默认分流规则？', 'Reset routing rules to defaults?') : t('恢复默认 DNS 与基础配置？', 'Reset base & DNS YAML to defaults?')}
        message={t('将清除当前自定义内容并恢复为系统内置默认模板。', 'Clears your custom configuration for this section and restores built-in defaults.')}
        confirmText={t('恢复默认', 'Reset')}
        onConfirm={async () => {
          if (!resetKind) return
          const body = resetKind === 'rules' ? { rules_text: '' } : { base_yaml: '' }
          const updated = await put<ClashConfig>('clash-config', body)
          cfg.setData(updated)
          toast.success(t('已恢复内置默认配置', 'Restored built-in defaults'))
        }}
      />
    </>
  )
}
