import { Bot, KeyRound, Plus, ShieldCheck, Terminal, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Badge, Button, Card, CardHeader, CodeBlock, Confirm, Dialog, Empty, ErrorState, Field, Input, PageHeader, Segmented, Select, Skeleton } from '@/components/ui'
import { del, get, post, type Token } from '@/lib/api'
import { ago, date } from '@/lib/format'
import { usePageTitle, useQuery } from '@/lib/hooks'
import { useT } from '@/lib/i18n'

const SCOPE_TONE = { read: 'info', write: 'accent', admin: 'warn' } as const

export default function Tokens() {
  const { t } = useT()
  usePageTitle(t('API 与 MCP', 'API & MCP'))
  const tokens = useQuery((sig) => get<Token[]>('tokens', undefined, sig), [])
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [scope, setScope] = useState<'read' | 'write' | 'admin'>('write')
  const [days, setDays] = useState('')
  const [busy, setBusy] = useState(false)
  const [created, setCreated] = useState<Token | null>(null)
  const [confirm, setConfirm] = useState<Token | null>(null)
  const [client, setClient] = useState<'claude' | 'cursor' | 'codex' | 'cli'>('claude')

  const origin = location.origin
  const tok = created?.token ?? 'nhk_xxx'
  const snippets: Record<string, string> = {
    claude: JSON.stringify({ mcpServers: { nodehub: { command: 'npx', args: ['-y', 'mcp-remote', `${origin}/mcp`, '--header', `Authorization: Bearer ${tok}`] } } }, null, 2),
    cursor: JSON.stringify({ mcpServers: { nodehub: { url: `${origin}/mcp`, headers: { Authorization: `Bearer ${tok}` } } } }, null, 2),
    codex: `# ~/.codex/config.toml\n[mcp_servers.nodehub]\nurl = "${origin}/mcp"\nbearer_token_env_var = "NODEHUB_TOKEN"\n\n# 或使用 stdio 桥（无需 Node）：\n# [mcp_servers.nodehub]\n# command = "nodehub"\n# args = ["mcp"]\n# env = { NODEHUB_URL = "${origin}", NODEHUB_TOKEN = "${tok}" }`,
    cli: `pip install ./cli          # 或: pipx install ./cli\nexport NODEHUB_URL=${origin}\nexport NODEHUB_TOKEN=${tok}\n\nnodehub users list\nnodehub users create alice --group 科研组 --quota 100 --reset monthly --expire 2027-01-01\nnodehub sub alice --target clash > alice.yaml\nnodehub traffic top --range 7d`,
  }

  const openCreate = () => {
    setCreated(null)
    setName('')
    setScope('write')
    setDays('')
    setOpen(true)
  }

  const create = async () => {
    const exp = days.trim() ? Number(days) : null
    if (exp !== null && (!Number.isInteger(exp) || exp < 1 || exp > 3650)) {
      toast.error(t('有效期需为 1–3650 之间的整数', 'Expiry days must be an integer between 1 and 3650'))
      return
    }
    setBusy(true)
    try {
      const r = await post<Token>('tokens', { name: name.trim(), scope, expires_days: exp })
      setCreated(r)
      tokens.reload()
      toast.success(t('令牌已创建', 'Token created'))
    } catch (e: any) {
      toast.error(e?.message || t('创建失败', 'Create failed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHeader title={t('API 与 MCP', 'API & MCP')} desc={t('为脚本、CLI 与 AI Agent 签发带权限范围的令牌。令牌只在创建时显示一次。', 'Issue scoped tokens for scripts, the CLI and AI agents. Tokens are shown once.')}
        actions={<Button variant="primary" onClick={openCreate}><Plus className="h-4 w-4" />{t('创建令牌', 'New token')}</Button>} />

      <div className="grid gap-3 lg:grid-cols-3">
        {[
          { icon: <ShieldCheck className="h-4 w-4" />, s: 'read' as const, d: t('只读：列出节点、用户、流量、订阅内容', 'List nodes, users, traffic, subscriptions') },
          { icon: <KeyRound className="h-4 w-4" />, s: 'write' as const, d: t('读写：增删改节点/分组/用户、导入、重置', 'Create/update/delete nodes, groups, users') },
          { icon: <Bot className="h-4 w-4" />, s: 'admin' as const, d: t('管理：另含令牌管理与审计日志', 'Plus token management and audit log') },
        ].map((x) => (
          <Card key={x.s} className="flex items-start gap-3 p-4">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-line bg-elev text-muted">{x.icon}</span>
            <div><Badge tone={SCOPE_TONE[x.s]}>{x.s}</Badge><div className="mt-1.5 text-[12.5px] text-muted">{x.d}</div></div>
          </Card>
        ))}
      </div>

      <Card className="mt-3">
        <CardHeader title={t('访问令牌', 'Access tokens')} />
        {tokens.error && !tokens.data ? (
          <ErrorState error={tokens.error} onRetry={() => tokens.reload()} />
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[640px] text-[13px]">
              <thead><tr className="text-left text-[11px] uppercase tracking-[0.04em] text-subtle">
                <th className="px-5 py-2 font-medium">{t('名称', 'Name')}</th><th className="px-3 py-2 font-medium">{t('令牌', 'Token')}</th><th className="px-3 py-2 font-medium">{t('权限', 'Scope')}</th>
                <th className="px-3 py-2 font-medium">{t('最近使用', 'Last used')}</th><th className="px-3 py-2 font-medium">{t('过期', 'Expires')}</th><th className="w-12" /></tr></thead>
              <tbody>
                {tokens.data?.map((tk) => (
                  <tr key={tk.id} className={'border-t border-line/70 ' + (tk.revoked ? 'opacity-50' : '')}>
                    <td className="px-5 py-2.5 font-medium">{tk.name}</td>
                    <td className="px-3 py-2.5 font-mono text-[12px] text-muted">{tk.prefix}••••••••</td>
                    <td className="px-3 py-2.5">{tk.revoked ? <Badge>{t('已吊销', 'Revoked')}</Badge> : <Badge tone={SCOPE_TONE[tk.scope]}>{tk.scope}</Badge>}</td>
                    <td className="px-3 py-2.5 text-muted">{ago(tk.last_used_at)}</td>
                    <td className="px-3 py-2.5 text-muted">{tk.expires_at ? date(tk.expires_at) : t('永不', 'Never')}</td>
                    <td className="px-3 py-2.5">{!tk.revoked && <Button size="icon-sm" variant="ghost" aria-label={t('吊销令牌', 'Revoke token')} onClick={() => setConfirm(tk)}><Trash2 className="h-3.5 w-3.5" /></Button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {tokens.loading && !tokens.data && <div className="space-y-2 p-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-9" />)}</div>}
            {tokens.data?.length === 0 && <Empty icon={<KeyRound />} title={t('还没有令牌', 'No tokens yet')} />}
          </div>
        )}
      </Card>

      <Card className="mt-3">
        <CardHeader title={<span className="flex items-center gap-2"><Terminal className="h-4 w-4 text-subtle" />{t('接入示例', 'Connect a client')}</span>}
          desc={<>MCP Streamable HTTP: <code className="font-mono text-fg">{origin}/mcp</code> · OpenAPI: <a className="text-accent hover:underline" href="/api/docs" target="_blank" rel="noreferrer">/api/docs</a></>}
          right={<Segmented size="sm" value={client} onChange={setClient} options={[{ value: 'claude', label: 'Claude Desktop' }, { value: 'cursor', label: 'Cursor' }, { value: 'codex', label: 'Codex' }, { value: 'cli', label: 'CLI' }]} />} />
        <div className="px-5 pb-5 pt-3"><CodeBlock>{snippets[client]}</CodeBlock></div>
      </Card>

      <Dialog open={open} onOpenChange={setOpen} title={created ? t('令牌已创建', 'Token created') : t('创建 API 令牌', 'Create API token')}
        desc={created ? t('请立即复制，离开页面后无法再次查看。下方接入示例已自动填入此令牌。', 'Copy it now — it will not be shown again. The snippets below are prefilled for this session.') : undefined}
        footer={created ? <Button variant="primary" onClick={() => setOpen(false)}>{t('完成', 'Done')}</Button> : <>
          <Button variant="ghost" onClick={() => setOpen(false)}>{t('取消', 'Cancel')}</Button>
          <Button variant="primary" loading={busy} disabled={!name.trim()} onClick={create}>{t('创建', 'Create')}</Button></>}>
        {created ? <CodeBlock>{created.token!}</CodeBlock> : (
          <div className="space-y-3">
            <Field label={t('名称', 'Name')}><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="claude-desktop" /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('权限范围', 'Scope')}><Select value={scope} onChange={(e) => setScope(e.target.value as 'read' | 'write' | 'admin')}><option value="read">read</option><option value="write">write</option><option value="admin">admin</option></Select></Field>
              <Field label={t('有效期（天）', 'Expires in (days)')}><Input type="number" min={1} max={3650} value={days} onChange={(e) => setDays(e.target.value)} placeholder={t('永不过期', 'never')} /></Field>
            </div>
          </div>
        )}
      </Dialog>
      <Confirm open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)} title={t(`吊销令牌「${confirm?.name}」？`, `Revoke “${confirm?.name}”?`)} confirmText={t('吊销', 'Revoke')}
        onConfirm={async () => { await del(`tokens/${confirm!.id}`); toast.success(t('已吊销', 'Revoked')); tokens.reload() }} />
    </>
  )
}
