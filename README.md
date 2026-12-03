# NodeHub

自托管的代理节点管理 + 订阅面板。为「几台 VPS 上直接用 systemd 跑 Xray / Hysteria2、没有 3x-ui / Marzban」的场景设计：
不替换你现有的配置，而是在上面加一层**按用户管理、按分组授权、按流量限额**的能力，并提供 Clash / sing-box / V2Ray 订阅、REST API、CLI 和 MCP。

| 仪表盘（深色） | 用户详情 / 订阅（浅色） |
| --- | --- |
| ![dashboard](docs/screenshots/dashboard-dark.png) | ![user](docs/screenshots/user-detail-light.png) |
| **节点** | **用户订阅页（手机）** |
| ![nodes](docs/screenshots/nodes-light.png) | <img src="docs/screenshots/subscription-mobile-dark.png" width="300"> |

更多截图见 [`docs/screenshots/`](docs/screenshots/)（每个页面都有 `-light` / `-dark` 两个版本）。

---

## 目录

1. [功能一览](#功能一览)
2. [架构](#架构)
3. [快速开始（docker compose 一条命令）](#快速开始)
4. [HTTPS](#https)
5. [在每台 VPS 上安装 Agent](#在每台-vps-上安装-agent)
6. [你的 3 台服务器的迁移步骤](#你的-3-台服务器的迁移步骤)
7. [日常使用：分组、用户、订阅](#日常使用)
8. [流量统计与限额是怎么工作的](#流量统计与限额)
9. [自动化：REST API / CLI / MCP](#自动化)
10. [安全](#安全)
11. [备份、升级与回滚](#备份升级与回滚)
12. [开发与测试](#开发与测试)
13. [已知限制](#已知限制)

---

## 功能一览

- **节点 / 端点**：每台 VPS 一个「服务器」，下面挂多个「端点」（VLESS Reality、VLESS/Trojan/VMess + WS/TLS、Trojan TLS、VMess TLS、Hysteria2，另支持 gRPC / HTTPUpgrade / XHTTP、Shadowsocks）。
- **静态导入**：粘贴 `vless:// vmess:// trojan:// hysteria2:// hy2:// ss://` 链接、Base64 订阅或 Clash YAML，无需 Agent（这类节点没有流量统计，所有人共用同一凭据）。
- **分组权限隔离**：分组 = 一组端点。用户属于一个或多个分组，只能拿到这些分组里的节点（例如「科研组」只有美国和新加坡 2 台）。分组还可以开启**共享订阅链接**（独立配额）。
- **用户**：独立订阅令牌（可吊销/重新生成）、独立 UUID / 密码（可轮换）、流量配额（GB）、重置周期（不重置 / 每日 / 每周 X / 每月 X 日）、到期时间、启用/停用、设备备注。
- **流量统计与限额**：每台 VPS 上的 Go 静态二进制 Agent 管理 Xray 客户端列表（热更新）并读取 Xray Stats API，接管 Hysteria2 的 HTTP 认证并读取 trafficStats API；超额 / 过期 / 停用的用户会被移除、拒绝认证并踢下线。
- **仪表盘**：总流量、24h / 7d / 30d 趋势（按节点堆叠或上/下行）、节点在线状态与心跳、流量排行、配额进度条、需要关注的用户。
- **订阅**：`/sub/<token>`，`?target=clash`（Mihomo YAML，含自动测速、手动选择、按地区、AI/流媒体/Telegram 分流和规则集）、`v2ray`（Base64 链接）、`singbox`（sing-box 1.11+ JSON）；不带 target 时按 User-Agent 自动识别。带 `Subscription-Userinfo`、`profile-update-interval`、`content-disposition`。
- **用户订阅页** `/s/<token>`：用量环、到期 / 重置时间、一键导入（Clash Verge、Stash、Shadowrocket、sing-box、Hiddify、v2rayNG）、二维码、节点列表。
- **自动化**：OpenAPI 文档（`/api/docs`），带权限范围的 API 令牌（read / write / admin），`nodehub` CLI，MCP Server（`/mcp` Streamable HTTP + `nodehub mcp` stdio 桥）。
- **安全**：密码 scrypt 哈希、登录限速、HttpOnly + SameSite=Strict 会话 Cookie + 双重提交 CSRF、审计日志（敏感字段脱敏）、访问日志中订阅令牌脱敏、CSP 等安全头。
- **界面**：简体中文默认，可切换 English；浅色 / 深色 / 跟随系统；响应式（手机可用）。

## 架构

```
                       ┌──────────────────────────────── 面板（docker compose）────────────────────────────────┐
  浏览器 / 管理员 ───►  │  Caddy (可选, 自动 HTTPS) ─► FastAPI  ──  SQLite (data/nodehub.db)                        │
  Clash/sing-box  ───►  │      /sub/<token> 订阅   /s/<token> 用户页   /api/v1 REST   /mcp MCP   /api/docs        │
  CLI / AI Agent  ───►  │      React SPA (构建进镜像)       /agent/install.sh + agent 二进制分发                    │
                       └───────────────────────────────▲───────────────────────────────────────────────────────────┘
                                                       │ HTTPS，每台服务器独立密钥（Bearer nhs_… + X-Node-Id）
                                                       │ GET  /api/agent/v1/config   拉取「哪些用户能用哪些入站」
                                                       │ POST /api/agent/v1/report   推送流量增量，返回需要踢的用户
               ┌───────────────────────────────────────┴───────────────── 每台 VPS ─────────────────────────────┐
               │ nodehub-agent (Go 静态二进制, systemd)                                                         │
               │   ├─ Xray: 把客户端列表渲染进 config（模板 = 你原来的配置 + stats/api），                       │
               │   │        xray api adu/rmu 热增删用户（失败则 systemctl restart xray），                        │
               │   │        xray api statsquery -reset 读取 user>>>uN>>>traffic                                 │
               │   └─ Hysteria2: auth.type=http → agent 127.0.0.1:18980/auth（按用户密码返回 id=uN）             │
               │                trafficStats 127.0.0.1:18981 → /traffic?clear=1、/online、/kick                  │
               │ xray.service / hysteria-server.service（保持原样运行） · Komari Agent（完全不碰）                │
               └────────────────────────────────────────────────────────────────────────────────────────────────┘
```

- **技术栈**：后端 Python 3.12 + FastAPI + SQLAlchemy 2 + SQLite（WAL）；前端 React 18 + Vite + TypeScript + Tailwind + Radix UI + Recharts；Agent Go 1.23（零第三方依赖，`CGO_ENABLED=0` 静态编译 amd64/arm64）；CLI 纯 Python 标准库。
- 用户在 Xray 中的 `email` 和在 Hysteria2 中的认证 id 都是 `u<用户ID>`，流量按它归属。
- 面板是唯一的数据源；Agent 无状态可重装（未上报的流量增量会持久化在 `/var/lib/nodehub-agent/state.json`，面板暂时不可达也不会丢）。

## 快速开始

需要一台能跑 Docker 的机器（可以是三台 VPS 之一，也可以是家里的小主机，只要 VPS 能通过 HTTPS 访问到它）。

```bash
git clone <this repo> nodehub && cd nodehub      # 或者直接把目录拷过去
cp .env.example .env
vim .env            # 至少改：NODEHUB_ADMIN_PASSWORD、NODEHUB_PUBLIC_URL（以及 NODEHUB_SECRET_KEY）
docker compose up -d --build
```

浏览器打开 `http://127.0.0.1:8000`（或你的域名），用 `admin` + 你设置的密码登录。

> 没设置 `NODEHUB_ADMIN_PASSWORD` 时，首次启动会随机生成一个并写入 `data/initial_admin_password.txt`。

本地不用 Docker 试用（含演示数据：3 台服务器、4 个分组、11 个用户、30 天流量）：

```bash
cd frontend && npm ci && npm run build && cd ..
pip install ./backend
make dev            # http://127.0.0.1:8000  admin / demo-admin
```

## HTTPS

**强烈建议**面板走 HTTPS：订阅链接里的 token 等同于用户凭据，Agent 的节点密钥也走这条链路。

方案 A：自带的 Caddy（自动申请 Let's Encrypt 证书）

```bash
# .env 中：NODEHUB_DOMAIN=panel.example.com  NODEHUB_PUBLIC_URL=https://panel.example.com  NODEHUB_COOKIE_SECURE=true
docker compose --profile caddy up -d --build
```

Caddy 配置在 `deploy/Caddyfile`，里面有一段注释掉的示例：只允许指定 IP 访问管理后台，订阅路径保持公开。

方案 B：你已有的 Nginx / Caddy 反代到 `127.0.0.1:8000`，记得传 `X-Forwarded-For` / `X-Forwarded-Proto`。

> ⚠️ 如果面板和 Xray 装在同一台 VPS 上，注意 443 端口冲突：VMISS 洛杉矶的 443 已被 Reality 占用，请换一台机器或给面板用别的端口 / 子域名经已有 Nginx 反代。

## 在每台 VPS 上安装 Agent

1. 面板 →「节点」→「添加服务器」，填名称（如 `VMISS 洛杉矶`）、公网地址（订阅里用的域名/IP）、地区。创建后会显示**只出现一次**的 Agent 密钥和安装命令。
2. 在 VPS 上以 root 执行那条命令，形如：

   ```bash
   curl -fsSL https://panel.example.com/agent/install.sh | sudo bash -s -- \
        --panel https://panel.example.com --node-id 1 --secret nhs_xxxxxxxx
   ```

   安装脚本会：下载 `nodehub-agent` 到 `/usr/local/bin`；从 `xray.service` / `hysteria-server.service` 的 `ExecStart` 自动找到配置文件路径；写 `/etc/nodehub-agent/config.json` 和 `nodehub-agent.service`；然后**只做一次 dry-run 迁移预览，不改任何东西**。

3. 看预览（会列出要加的 `stats/api/policy`、要打的 tag、发现的入站），并且 `xray run -test` 已经验证过新配置。确认无误：

   ```bash
   nodehub-agent migrate -c /etc/nodehub-agent/config.json --apply   # 备份原配置 → 写入 → 重启 xray → 把入站登记到面板
   systemctl enable --now nodehub-agent                               # 启动 agent（Hysteria 的认证后端）
   systemctl restart hysteria-server                                  # 让 Hysteria2 改用 HTTP 认证
   nodehub-agent check -c /etc/nodehub-agent/config.json              # 自检：面板 / Xray API / Hysteria API
   ```

4. 回到面板「节点」页，服务器变为「在线」，端点已自动出现。检查每个端点的**公网端口 / SNI / Path**是否正确（见下一节的注意事项）。
5. 「分组」里把端点勾进分组，「用户」里把用户放进分组 —— 1 分钟内（Agent 上报周期）各 VPS 就会生效。

迁移做了什么、没做什么：

| 会改 | 不会改 |
| --- | --- |
| Xray：加 `stats {}`、`api`（`listen 127.0.0.1:10085`，HandlerService + StatsService）、`policy.levels.0.statsUserUplink/Downlink`、`policy.system.statsInbound*`；给没有 tag 的入站补 tag；给原有客户端补一个 `legacy-…` 的 email | 端口、证书、Reality 私钥 / shortId / serverNames / dest、fallbacks、routing、outbounds、Nginx |
| Hysteria2：`auth` 块改为 `type: http` 指向 Agent；加 `trafficStats`（只监听 127.0.0.1，带随机 secret） | `listen`、`tls` / `acme`、`obfs`、`masquerade`、带宽设置 |

- **原有的客户端默认保留**（`legacy` 用户：Xray 里的原 UUID/密码、Hysteria2 的原密码仍可用），迁移当天不会断任何人。全部用户都换成面板订阅后，再执行 `nodehub-agent migrate -c … --apply --drop-legacy` 清掉它们。
- 原始文件备份在 `/etc/nodehub-agent/backups/<时间>/`，随时 `nodehub-agent rollback -c /etc/nodehub-agent/config.json --backup /etc/nodehub-agent/backups/<时间>` 一键恢复。
- 写回配置时保留原文件的属主和权限（官方脚本装的 Xray 以 `nobody`、Hysteria 以 `hysteria` 用户运行）。
- Komari Agent 不受任何影响。

## 你的 3 台服务器的迁移步骤

建议顺序：**先 AWS 新加坡（流量最少）→ Acck 香港 → VMISS 洛杉矶（Reality 主力）**，每台迁完用自己手机测一遍再迁下一台。

### 1. AWS 新加坡（Xray 26.3.27：VLESS / Trojan / VMess WS+TLS；Hysteria2 2.9.2）

```bash
# 面板里添加服务器：名称「AWS 新加坡」，地址 = 你的 WS 域名，地区 SG
curl -fsSL https://panel.example.com/agent/install.sh | sudo bash -s -- --panel https://panel.example.com --node-id <ID> --secret <SECRET>
nodehub-agent migrate -c /etc/nodehub-agent/config.json --apply
systemctl enable --now nodehub-agent && systemctl restart hysteria-server
nodehub-agent check -c /etc/nodehub-agent/config.json
```

WS+TLS 有两种常见部署，迁移预览里能看出来：

- **Xray 自己做 TLS**（入站 `security: tls`、监听 `0.0.0.0:443`）：发现的端点直接可用。
- **前面有 Nginx/Caddy 终止 TLS**，Xray 入站监听 `127.0.0.1:xxxx`：这些端点会以「**已停用 / 待确认公网端口**」状态登记（避免把内部端口发进订阅）。到面板里把端口改成 `443`、安全选 `TLS`、填 SNI 和 Host，然后打开开关。

### 2. Acck 香港（Xray 26.10.29：VLESS/Trojan/VMess WS+TLS；Hysteria2 2.13.0）

同上。香港节点在 Clash 订阅里会自动排除出「🤖 AI 服务」组（OpenAI / Anthropic 不对香港开放）。

### 3. VMISS 洛杉矶（Xray 26.3.27：VLESS Reality、Trojan TLS、VMess TLS；Nginx 127.0.0.1:9443 作 Reality 回落；Hysteria2 2.12.2）

同样的命令。要点：

- Reality 的 `privateKey`、`shortIds`、`serverNames`、`dest: 127.0.0.1:9443` 全部原样保留；Agent 会用私钥推导出**公钥**（`pbk`）并登记到面板，订阅里自动带上。Nginx 回落站不受影响。
- VLESS Reality 的 `flow: xtls-rprx-vision` 会从原客户端继承，面板生成的每个用户都带同样的 flow。
- Trojan TLS / VMess TLS 的证书路径不变；如果证书域名和面板里服务器「地址」不同，在端点上填 SNI。

### 迁移后检查清单

- [ ] 面板「节点」页三台都「在线」，Xray / Hysteria 版本号正确
- [ ] 每个端点的端口 / SNI / Path 与实际一致（特别是 WS 的 Path、Hysteria2 的端口）
- [ ] 建一个测试用户，放进「家庭」分组，用 Clash Verge 导入订阅，逐个节点测速
- [ ] 下载一点东西，1~2 分钟后在用户详情里看到流量
- [ ] 把测试用户配额改成比已用量小 → 1 分钟内该用户在三台机器上都连不上；重置流量后恢复
- [ ] 全部人换成新订阅后：`nodehub-agent migrate … --apply --drop-legacy`

> 关于 Xray ≥ 26.5 的 freedom `finalRules`：新版本默认拒绝代理流量访问内网 / 127.0.0.1。这和 NodeHub 无关、迁移也不会改它；如果你的用户需要通过代理访问 VPS 本机服务，请自行在 freedom 出站加 `finalRules` 放行（最小范围）。

## 日常使用

- **分组**：「分组」→ 新建 → 勾选端点（可整台服务器勾选）。分组卡片上能打开**分组共享订阅**：生成一条所有人共用的链接（有独立配额，相当于一个隐藏的共享账户）。
- **用户**：「用户」→ 新建，选分组、配额（GB，0=不限）、重置周期（每周填 1–7 表示周一到周日；每月填 1–31，大于当月天数时按月末算）、到期日。点击用户行打开详情：订阅链接（自动识别 / Clash / V2Ray / sing-box）、二维码、近 24h/7d/30d 流量、节点链接，以及「重置流量」「更换订阅链接（旧链接立即失效）」「更换 UUID/密码」。
- **订阅地址**：
  - `https://panel/sub/<token>` 自动识别客户端（Clash/Mihomo/Stash/Verge → YAML；sing-box/SFA/SFI/Hiddify → JSON；其他 → Base64）。浏览器打开会跳转到用户页面。
  - `?target=clash` / `?target=v2ray` / `?target=singbox` 强制格式。
  - 响应头：`subscription-userinfo: upload=…; download=…; total=…; expire=…`、`profile-update-interval: 12`、`content-disposition: attachment; filename*=UTF-8''NodeHub-<用户>.yaml`、`profile-title`。
  - 用户被停用 / 过期 / 超额时订阅仍能更新，但只包含一个「⚠️ 流量已用尽 / 已过期 / 已停用」占位节点，客户端里一眼能看出原因。
- **用户页面** `https://panel/s/<token>`：发给用户自己看用量、一键导入、扫码。
- **Clash 配置结构**：`🚀 节点选择`（手动）、`♻️ 自动选择`（url-test）、每个地区一个 url-test 组（`🇺🇸 美国节点`、`🇭🇰 香港节点`…）、`🤖 AI 服务`（排除香港）、`📺 流媒体`、`📲 Telegram`、`Ⓜ️ 微软服务`、`🍎 苹果服务`、`🎯 全球直连`、`🐟 漏网之鱼`；规则基于 MetaCubeX geosite/geoip（广告拦截、AI、流媒体、Telegram、国内直连），DNS 为 fake-ip + 国内外分流。

## 流量统计与限额

1. Agent 每 60 秒：`xray api statsquery -reset` 读出每个 `uN` 的上/下行增量 + 各入站总量；`GET /traffic?clear=1` 读 Hysteria2 每个 id 的增量；`GET /online` 读在线用户。
2. 增量 POST 给面板（失败就累积，下次一起报）。面板把增量加到用户本周期用量和小时桶（`traffic_samples`，默认保留 120 天）。
3. 某次上报让用户越过配额时，面板在响应里返回 `kick: ["uN"]`，同时这个用户从下发配置里消失（配置 revision 变化）：
   - **Hysteria2**：Agent 的认证后端立即拒绝该密码，并调用 `/kick` 断开现有连接。
   - **Xray**：Agent 用 `xray api rmu` 从运行中的入站删除该用户（新连接立即失败），并重写配置文件以便重启后保持一致。Xray 无法单独掐断某个用户的已有连接，所以开启 `hot_reload`（默认）时，在踢人后会重启一次 xray 以断开长连接（只在有人超额时发生）。
4. 过期 / 停用的用户同样从配置中移除；如果他们仍然在线（Hysteria2 `/online`），会被踢。
5. 重置周期由面板每分钟检查一次，按 `NODEHUB_TIMEZONE`（默认 Asia/Shanghai）计算边界；重置后用户自动回到配置里（Xray 用 `adu` 热添加，无需重启）。

## 自动化

### REST API

- 文档：`https://panel/api/docs`（Swagger UI）/ `/api/redoc` / `/api/openapi.json`
- 认证：`Authorization: Bearer nhk_…`，令牌在「API 与 MCP」页面创建，只显示一次；权限 `read` < `write` < `admin`（admin 额外可管理令牌、读审计日志、改设置）。可设置有效期、随时吊销。

```bash
curl -H "Authorization: Bearer $NODEHUB_TOKEN" https://panel.example.com/api/v1/users?status=limited
curl -X POST -H "Authorization: Bearer $NODEHUB_TOKEN" -H 'content-type: application/json' \
     -d '{"username":"zhao.lei","group_ids":[2],"quota_gb":100,"reset_strategy":"monthly","reset_day":1}' \
     https://panel.example.com/api/v1/users
```

### CLI

```bash
pip install ./cli                    # 纯标准库，Python ≥ 3.9；Docker 镜像里也自带
nodehub config --url https://panel.example.com --token nhk_xxx     # 存到 ~/.config/nodehub/config.json (600)
# 或者用环境变量 NODEHUB_URL / NODEHUB_TOKEN

nodehub servers list
nodehub servers create "AWS 新加坡" --address sg.example.com --region SG      # 打印 Agent 安装命令
nodehub endpoints list --server "Acck 香港"
nodehub endpoints update 7 --set port=443 --set enabled=true
nodehub import links.txt --group 朋友 --server-name "朋友分享"               # 静态导入，--dry-run 只预览
nodehub groups create 科研组 --endpoints 1 2 9 10
nodehub groups shared-link 科研组 on --quota 300
nodehub users create zhao.lei --group 科研组 --quota 100 --reset monthly --reset-day 1 --expire 2027-06-30
nodehub users update zhao.lei --quota 200
nodehub users disable intern
nodehub users regen-token alice
nodehub sub zhao.lei --target clash -o zhao.yaml
nodehub traffic summary
nodehub traffic top --range 30d
nodehub tokens create grafana --scope read --days 365
nodehub audit --limit 20
nodehub --json users list            # 任意命令加 --json 输出机器可读 JSON
```

### MCP（给 Claude / Cursor / Codex 等 AI Agent）

- **Streamable HTTP**：`https://panel.example.com/mcp`，`Authorization: Bearer <API 令牌>`。工具权限 = 令牌权限（read 令牌调用写操作会返回错误）。所有调用和 REST 一样写审计日志。
- **stdio**：`nodehub mcp`（CLI 自带的桥，读 `NODEHUB_URL` / `NODEHUB_TOKEN`）。
- 共 36 个工具：`list_servers / get_server / create_server / update_server / delete_server / rotate_server_secret / preview_agent_config / list_endpoints / create_endpoint / update_endpoint / delete_endpoint / preview_import / import_nodes / list_groups / create_group / update_group / delete_group / set_group_shared_link / list_users / get_user / create_user / update_user / delete_user / regenerate_user_token / reset_user_credentials / reset_user_traffic / get_user_links / get_subscription / traffic_summary / traffic_series / top_users / server_traffic / list_api_tokens / create_api_token / revoke_api_token / audit_log`，输入都有 JSON Schema（与 OpenAPI 同源）。

客户端配置示例在 [`docs/mcp-examples/`](docs/mcp-examples/)：

```jsonc
// Claude Desktop — claude_desktop_config.json（stdio 桥，无需 Node）
{ "mcpServers": { "nodehub": { "command": "nodehub", "args": ["mcp"],
    "env": { "NODEHUB_URL": "https://panel.example.com", "NODEHUB_TOKEN": "nhk_…" } } } }

// Cursor — ~/.cursor/mcp.json（直连 HTTP）
{ "mcpServers": { "nodehub": { "url": "https://panel.example.com/mcp",
    "headers": { "Authorization": "Bearer nhk_…" } } } }
```

```toml
# Codex — ~/.codex/config.toml
[mcp_servers.nodehub]
url = "https://panel.example.com/mcp"
bearer_token_env_var = "NODEHUB_TOKEN"
```

建议给 AI 用 `write` 令牌（不给 `admin`），并设置有效期。

## 安全

- 管理员密码只以 scrypt 哈希存储（`NODEHUB_ADMIN_PASSWORD` 在启动时哈希；也可直接给 `NODEHUB_ADMIN_PASSWORD_HASH`）。修改 `.env` 后重启即生效。
- 登录失败限速：同一 IP 15 分钟内最多 5 次失败，超出返回 429。
- 会话：签名 JWT 放在 `HttpOnly; SameSite=Strict` Cookie（HTTPS 时设 `NODEHUB_COOKIE_SECURE=true` 加 `Secure`），写操作必须带与会话绑定的 `X-CSRF-Token`（双重提交）。API 令牌不使用 Cookie，天然不受 CSRF 影响。
- API 令牌、Agent 密钥都只存 SHA-256 哈希，原文只显示一次。Agent 密钥按服务器隔离，可在面板一键轮换。
- 审计日志记录所有管理员 / API 令牌 / Agent 的写操作（操作者、IP、对象、参数），`password / uuid / token / secret` 等字段自动打码；访问日志里的订阅 token 被替换为 `***`。
- 安全响应头：CSP、`X-Frame-Options: DENY`、`nosniff`、`Referrer-Policy: no-referrer`（Caddy 额外加 HSTS）。
- Agent 侧：Xray API、Hysteria 认证后端和 trafficStats 都只监听 `127.0.0.1`；trafficStats 有随机 secret；Agent 配置文件 600 权限。
- 订阅 token 等于账号凭据：提醒用户别外传；泄露后在用户详情里「更换订阅链接」，必要时「更换 UUID/密码」。

## 备份、升级与回滚

- **备份**：整个 `data/` 目录（`nodehub.db` + `.secret_key`）。在线备份：`sqlite3 data/nodehub.db ".backup data/backup-$(date +%F).db"`。建议 cron 每天一次并同步到别处。
- **升级面板**：`git pull && docker compose up -d --build`（数据库表自动创建；新的 Agent 二进制会随镜像发布，VPS 上重跑安装命令即可升级 Agent，配置文件会保留）。
- **Agent 回滚**：`nodehub-agent rollback -c /etc/nodehub-agent/config.json --backup /etc/nodehub-agent/backups/<时间>`，然后 `systemctl disable --now nodehub-agent`。
- **卸载 Agent**：回滚后 `rm -rf /usr/local/bin/nodehub-agent /etc/nodehub-agent /var/lib/nodehub-agent /etc/systemd/system/nodehub-agent.service`。

## 开发与测试

```bash
make test            # 后端 pytest（44 项）+ Agent go vet / go test
make web             # 构建前端
make agent           # 交叉编译 agent/dist/nodehub-agent-linux-{amd64,arm64}
make dev             # 演示数据 + 热重载
make e2e XRAY=/path/xray HYSTERIA=/path/hysteria   # 真实 Xray + Hysteria2 端到端测试
make screenshots     # 用 Playwright 截取所有页面（浅色 + 深色）
make validate-clients  # 用 mihomo -t 和 sing-box check 校验所有用户的订阅
```

测试覆盖：

- `backend/tests/test_links.py`：各种分享链接 / Base64 订阅 / Clash YAML 的解析与往返渲染。
- `backend/tests/test_quota.py`：状态判定、跨越配额触发踢人、按时区的日/周/月重置边界（含月末钳位、跨年）。
- `backend/tests/test_subscription.py`：分组权限隔离、Clash 输出结构与引用完整性、Subscription-Userinfo 等响应头、v2ray / sing-box 输出、UA 识别、停用用户、令牌轮换、分组共享链接、静态导入；装了 mihomo 时还会跑 `mihomo -t`（`MIHOMO_BIN=…`）。
- `backend/tests/test_auth_agent.py`：未认证、登录限速、CSRF、令牌权限范围与吊销、审计日志脱敏、Agent 认证/下发/上报/超额踢人/过期踢人、入站发现、MCP 握手与工具调用。
- `agent/agent_test.go`：迁移补丁（保留 Reality/回落/证书、幂等）、Reality 公钥推导（对照 `xray x25519`）、配置渲染、stats 解析、Hysteria YAML 补丁、HTTP 认证后端、trafficStats/kick。
- `scripts/e2e_local.py`：本机起面板 + Agent + 真 Xray（Reality + WS）+ 真 Hysteria2 + 客户端，验证迁移、发现、真实下载计量、超额后在两种内核上都被拒、旧客户端不受影响、重置后恢复。结果见 `docs/verification/`。

## 已知限制

- 面板 Docker 镜像在开发环境中没有实际 `docker build` 过（开发沙箱无 Docker）；镜像中各步骤（前端构建、Go 交叉编译、pip 安装）都分别在沙箱里执行验证过。首次部署若遇到问题请先看 `docker compose logs`。
- Xray 无法单独断开某个用户的已有连接；超额时（hot_reload 模式）会重启一次 xray 来断开长连接，会让其他用户的连接也重连一次（客户端通常无感）。如不希望重启，把 Agent 配置里 `xray.hot_reload` 设为 `false`：每次用户变更都直接重启 xray（更简单但更频繁）。
- 流量统计粒度 = 上报周期（默认 60 秒），超额后最多会多用约一个周期的流量。
- 静态导入的节点没有流量统计，也无法按用户限额（所有人共用一个凭据）。
- Hysteria2 的 `masquerade`、端口跳跃等设置不会被面板修改；端口跳跃范围需要在端点上手动填写（`hop_ports`）才会出现在订阅里。
- 只有一个管理员账号（多管理员 / 2FA 未实现）；需要更细粒度时请用 API 令牌的 read / write / admin 范围。
- 数据库是 SQLite，适合个人 / 小团队规模（数百用户、几十台节点没问题）。
- Shadowsocks 只支持静态导入（Agent 不托管 SS 入站的用户）。

## 目录结构

```
nodehub/
├── backend/            FastAPI 面板（nodehub/ 源码、tests/ 测试、pyproject.toml）
│   └── nodehub/
│       ├── api/        resources.py（服务器/端点/导入/分组/用户）、system.py（认证/仪表盘/令牌/审计/设置）、public.py（订阅/Agent 协议）
│       ├── services/   links.py（链接解析/渲染）、subscription.py（Clash/v2ray/sing-box）、quota.py（限额/重置）、core.py
│       ├── mcp.py      MCP Streamable HTTP 服务端
│       └── seed.py     演示数据
├── frontend/           React + Vite + Tailwind 管理界面与用户订阅页
├── agent/              Go Agent（main/agent/xray/hy2/migrate.go + 测试）与 install.sh
├── cli/                nodehub 命令行（含 MCP stdio 桥）
├── deploy/             Caddyfile、容器入口脚本
├── scripts/            e2e_local.py、screenshots.py、validate_clients.sh
├── docs/               screenshots/、mcp-examples/、verification/
├── Dockerfile  docker-compose.yml  .env.example  Makefile
```
