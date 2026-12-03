import { Bot, KeyRound, Plus, ShieldCheck, Terminal, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Badge, Button, Card, CardHeader, CodeBlock, Confirm, Dialog, Empty, Field, Input, PageHeader, Segmented, Select } from '@/components/ui'
import { del, get, post, type Token } from '@/lib/api'
import { ago, date } from '@/lib/format'
import { useQuery } from '@/lib/hooks'
import { useT } from '@/lib/i18n'

const SCOPE_TONE = { read: 'info', write: 'accent', admin: 'warn' } as const

export default function Tokens() {
  const { t } = useT()
  const tokens = useQuery(() => get<Token[]>('tokens'), [])
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [scope, setScope] = useState('write')
  const [days, setDays] = useState('')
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
  return (
    <>
      <PageHeader title={t('API 与 MCP', 'API & MCP')} desc={t('为脚本、CLI 与 AI Agent 签发带权限范围的令牌。令牌只在创建时显示一次。', 'Issue scoped tokens for scripts, the CLI and AI agents. Tokens are shown once.')}
        actions={<Button variant="primary" onClick={() => { setOpen(true); setCreated(null); setName('') }}><Plus className="h-4 w-4" />{t('创建令牌', 'New token')}</Button>} />

      <div className="grid gap-3 lg:grid-cols-3">
        {[
          { icon: <ShieldCheck className="h-4 w-4" />, s: 'read', d: t('只读：列出节点、用户、流量、订阅内容', 'List nodes, users, traffic, subscriptions') },
          { icon: <KeyRound className="h-4 w-4" />, s: 'write', d: t('读写：增删改节点/分组/用户、导入、重置', 'Create/update/delete nodes, groups, users') },
          { icon: <Bot className="h-4 w-4" />, s: 'admin', d: t('管理：另含令牌管理与审计日志', 'Plus token management and audit log') },
        ].map((x) => (
          <Card key={x.s} className="flex items-start gap-3 p-4">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-elev text-muted">{x.icon}</span>
            <div><Badge tone={SCOPE_TONE[x.s as keyof typeof SCOPE_TONE]}>{x.s}</Badge><div className="mt-1.5 text-[12.5px] text-muted">{x.d}</div></div>
          </Card>
        ))}
      </div>

      <Card className="mt-3">
        <CardHeader title={t('访问令牌', 'Access tokens')} />
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[640px] text-[13px]">
            <thead><tr className="text-left text-[11.5px] text-subtle">
              <th className="px-5 py-2 font-medium">{t('名称', 'Name')}</th><th className="px-3 py-2 font-medium">{t('令牌', 'Token')}</th><th className="px-3 py-2 font-medium">{t('权限', 'Scope')}</th>
              <th className="px-3 py-2 font-medium">{t('最近使用', 'Last used')}</th><th className="px-3 py-2 font-medium">{t('过期', 'Expires')}</th><th className="w-12" /></tr></thead>
            <tbody>
              {tokens.data?.map((tk) => (
                <tr key={tk.id} className={'border-t border-line/70 ' + (tk.revoked ? 'opacity-50' : '')}>
                  <td className="px-5 py-2.5 font-medium">{tk.name}</td>
                  <td className="px-3 py-2.5 font-mono text-[12px] text-muted">{tk.prefix}••••••••</td>
                  <td className="px-3 py-2.5">{tk.revoked ? <Badge>{t('已吊销', 'Revoked')}</Badge> : <Badge tone={SCOPE_TONE[tk.scope as keyof typeof SCOPE_TONE]}>{tk.scope}</Badge>}</td>
                  <td className="px-3 py-2.5 text-muted">{ago(tk.last_used_at)}</td>
                  <td className="px-3 py-2.5 text-muted">{tk.expires_at ? date(tk.expires_at) : t('永不', 'Never')}</td>
                  <td className="px-3 py-2.5">{!tk.revoked && <Button size="icon-sm" variant="ghost" onClick={() => setConfirm(tk)}><Trash2 className="h-3.5 w-3.5" /></Button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {tokens.data?.length === 0 && <Empty icon={<KeyRound />} title={t('还没有令牌', 'No tokens yet')} />}
        </div>
      </Card>

      <Card className="mt-3">
        <CardHeader title={<span className="flex items-center gap-2"><Terminal className="h-4 w-4 text-subtle" />{t('接入示例', 'Connect a client')}</span>}
          desc={<>MCP Streamable HTTP: <code className="font-mono text-fg">{origin}/mcp</code> · OpenAPI: <a className="text-accent hover:underline" href="/api/docs" target="_blank" rel="noreferrer">/api/docs</a></>}
          right={<Segmented size="sm" value={client} onChange={setClient} options={[{ value: 'claude', label: 'Claude Desktop' }, { value: 'cursor', label: 'Cursor' }, { value: 'codex', label: 'Codex' }, { value: 'cli', label: 'CLI' }]} />} />
        <div className="px-5 pb-5 pt-3"><CodeBlock>{snippets[client]}</CodeBlock></div>
      </Card>

      <Dialog open={open} onOpenChange={setOpen} title={created ? t('令牌已创建', 'Token created') : t('创建 API 令牌', 'Create API token')}
        desc={created ? t('请立即复制，关闭后无法再次查看。', 'Copy it now — it will not be shown again.') : undefined}
        footer={created ? <Button variant="primary" onClick={() => setOpen(false)}>{t('完成', 'Done')}</Button> : <>
          <Button variant="ghost" onClick={() => setOpen(false)}>{t('取消', 'Cancel')}</Button>
          <Button variant="primary" disabled={!name} onClick={async () => {
            try { const r = await post<Token>('tokens', { name, scope, expires_days: days ? Number(days) : null }); setCreated(r); tokens.reload() } catch (e: any) { toast.error(e.message) }
          }}>{t('创建', 'Create')}</Button></>}>
        {created ? <CodeBlock>{created.token!}</CodeBlock> : (
          <div className="space-y-3">
            <Field label={t('名称', 'Name')}><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="claude-desktop" /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('权限范围', 'Scope')}><Select value={scope} onChange={(e) => setScope(e.target.value)}><option value="read">read</option><option value="write">write</option><option value="admin">admin</option></Select></Field>
              <Field label={t('有效期（天）', 'Expires in (days)')}><Input type="number" value={days} onChange={(e) => setDays(e.target.value)} placeholder={t('永不过期', 'never')} /></Field>
            </div>
          </div>
        )}
      </Dialog>
      <Confirm open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)} title={t(`吊销令牌「${confirm?.name}」？`, `Revoke “${confirm?.name}”?`)} confirmText={t('吊销', 'Revoke')}
        onConfirm={async () => { await del(`tokens/${confirm!.id}`); tokens.reload() }} />
    </>
  )
}
