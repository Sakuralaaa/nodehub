"""MCP server (Model Context Protocol) over Streamable HTTP at /mcp.

Every tool is a thin, declarative wrapper over a REST endpoint and is executed by calling the
panel's own API in-process with the caller's API token, so scopes, validation and audit logging are
identical to REST.  The `nodehub mcp` CLI command bridges stdio clients to this endpoint.
"""
from __future__ import annotations

import json
import secrets
from dataclasses import dataclass, field
from typing import Any

import httpx
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel

from . import schemas as S

PROTOCOL_VERSIONS = ("2025-06-18", "2025-03-26", "2024-11-05")
SERVER_INFO = {"name": "nodehub", "title": "NodeHub proxy panel", "version": "1.0.0"}

router = APIRouter()


@dataclass
class Tool:
    name: str
    description: str
    method: str
    path: str
    path_params: dict[str, str] = field(default_factory=dict)   # name -> description
    body: type[BaseModel] | None = None
    query: dict[str, dict] = field(default_factory=dict)        # name -> json schema
    read_only: bool = False
    destructive: bool = False

    def input_schema(self) -> dict:
        props: dict[str, Any] = {}
        required: list[str] = []
        for p, desc in self.path_params.items():
            props[p] = {"type": "integer", "description": desc}
            required.append(p)
        props.update(self.query)
        if self.body is not None:
            bs = self.body.model_json_schema()
            defs = bs.get("$defs")
            for k, v in bs.get("properties", {}).items():
                props[k] = v
            required += [r for r in bs.get("required", []) if r not in required]
            schema = {"type": "object", "properties": props, "required": required}
            if defs:
                schema["$defs"] = defs
            return schema
        return {"type": "object", "properties": props, "required": required}

    def spec(self) -> dict:
        return {"name": self.name, "description": self.description, "inputSchema": self.input_schema(),
                "annotations": {"readOnlyHint": self.read_only, "destructiveHint": self.destructive}}


RANGE = {"type": "string", "enum": ["24h", "7d", "30d"], "default": "24h"}
SID, UID, GID, EID, TID = ("Server id", "User id", "Group id", "Endpoint id", "API token id")


class _TextIn(BaseModel):
    text: str


TOOLS: list[Tool] = [
    # servers
    Tool("list_servers", "List all servers (VPS + static containers) with online status, versions, traffic "
         "totals and their endpoints.", "GET", "/api/v1/servers", read_only=True),
    Tool("get_server", "Get one server with its endpoints.", "GET", "/api/v1/servers/{server_id}",
         {"server_id": SID}, read_only=True),
    Tool("create_server", "Register a VPS (kind=agent) or a static container. For agents the response contains "
         "the agent secret and a one-line install command (shown once).", "POST", "/api/v1/servers", body=S.ServerIn),
    Tool("update_server", "Update server fields (name, address, region, enabled…).", "PATCH",
         "/api/v1/servers/{server_id}", {"server_id": SID}, body=S.ServerPatch),
    Tool("delete_server", "Delete a server and all its endpoints.", "DELETE", "/api/v1/servers/{server_id}",
         {"server_id": SID}, destructive=True),
    Tool("rotate_server_secret", "Rotate a server's agent secret; returns new secret + install command.", "POST",
         "/api/v1/servers/{server_id}/rotate-secret", {"server_id": SID}),
    Tool("reset_server_traffic", "Zero a server's current-cycle traffic usage (restores it if over quota).", "POST",
         "/api/v1/servers/{server_id}/reset-traffic", {"server_id": SID}),
    Tool("check_server_geo", "Ask a server's agent to run a Google/Meta CN (送中) geo-probe on its next heartbeat.",
         "POST", "/api/v1/servers/{server_id}/check-geo", {"server_id": SID}),
    Tool("preview_agent_config", "Show the exact client lists the agent on a server will apply.", "GET",
         "/api/v1/servers/{server_id}/agent-config", {"server_id": SID}, read_only=True),
    # endpoints
    Tool("list_endpoints", "List endpoints (inbounds), optionally for one server.", "GET", "/api/v1/endpoints",
         query={"server_id": {"type": "integer"}}, read_only=True),
    Tool("create_endpoint", "Create an endpoint. managed=true → per-user credentials synced by the agent "
         "(needs xray_tag matching the inbound tag for Xray); managed=false → static_secret shared by all. "
         "Optional dialer_proxy_endpoint_id chains traffic through another endpoint (Clash dialer-proxy / sing-box detour).",
         "POST", "/api/v1/endpoints", body=S.EndpointIn),
    Tool("update_endpoint", "Update endpoint fields (set dialer_proxy_endpoint_id to chain through another endpoint, "
         "or null to revert to direct).", "PATCH", "/api/v1/endpoints/{endpoint_id}",
         {"endpoint_id": EID}, body=S.EndpointPatch),
    Tool("delete_endpoint", "Delete an endpoint.", "DELETE", "/api/v1/endpoints/{endpoint_id}",
         {"endpoint_id": EID}, destructive=True),
    Tool("preview_import", "Parse share links (vless/vmess/trojan/hysteria2/hy2/ss), a base64 subscription or a "
         "Clash YAML and show what would be imported.", "POST", "/api/v1/import/preview", body=S.ImportIn,
         read_only=True),
    Tool("import_nodes", "Import static nodes (no agent, no traffic stats) and optionally add them to groups.",
         "POST", "/api/v1/import", body=S.ImportIn),
    # groups
    Tool("list_groups", "List groups with their endpoint ids, member counts and shared-link state.", "GET",
         "/api/v1/groups", read_only=True),
    Tool("create_group", "Create a group that grants a subset of endpoints.", "POST", "/api/v1/groups",
         body=S.GroupIn),
    Tool("update_group", "Update a group; endpoint_ids replaces the granted endpoint set.", "PATCH",
         "/api/v1/groups/{group_id}", {"group_id": GID}, body=S.GroupPatch),
    Tool("delete_group", "Delete a group.", "DELETE", "/api/v1/groups/{group_id}", {"group_id": GID},
         destructive=True),
    Tool("set_group_shared_link", "Enable/disable a group-level shared subscription link with its own quota.",
         "POST", "/api/v1/groups/{group_id}/shared-link", {"group_id": GID}, body=S.SharedLinkIn),
    # users
    Tool("list_users", "List users. Filters: q (name/note contains), group_id, status "
         "(active|disabled|expired|limited).", "GET", "/api/v1/users",
         query={"q": {"type": "string"}, "group_id": {"type": "integer"},
                "status": {"type": "string", "enum": ["active", "disabled", "expired", "limited"]}},
         read_only=True),
    Tool("get_user", "Get a user incl. credentials and subscription URLs.", "GET", "/api/v1/users/{user_id}",
         {"user_id": UID}, read_only=True),
    Tool("create_user", "Create a user with groups, quota (GB, 0=unlimited), reset strategy and expiry.", "POST",
         "/api/v1/users", body=S.UserIn),
    Tool("update_user", "Update a user (enable/disable, quota_gb, groups, expiry, reset strategy…).", "PATCH",
         "/api/v1/users/{user_id}", {"user_id": UID}, body=S.UserPatch),
    Tool("delete_user", "Delete a user.", "DELETE", "/api/v1/users/{user_id}", {"user_id": UID}, destructive=True),
    Tool("regenerate_user_token", "Revoke a user's subscription link and issue a new one.", "POST",
         "/api/v1/users/{user_id}/regenerate-token", {"user_id": UID}),
    Tool("reset_user_credentials", "Rotate a user's proxy UUID/password.", "POST",
         "/api/v1/users/{user_id}/reset-credentials", {"user_id": UID}),
    Tool("reset_user_traffic", "Zero a user's current-cycle traffic usage.", "POST",
         "/api/v1/users/{user_id}/reset-traffic", {"user_id": UID}),
    Tool("get_user_links", "Share links for every node a user can use.", "GET", "/api/v1/users/{user_id}/links",
         {"user_id": UID}, read_only=True),
    Tool("get_subscription", "Render a user's subscription content (clash YAML, v2ray base64 or sing-box JSON).",
         "SUB", "", {"user_id": UID},
         query={"target": {"type": "string", "enum": ["clash", "v2ray", "singbox"], "default": "clash"}},
         read_only=True),
    # traffic
    Tool("traffic_summary", "Dashboard headline numbers: servers online, users by status, 24h/30d traffic, "
         "users near quota, expiring soon.", "GET", "/api/v1/dashboard/summary", read_only=True),
    Tool("traffic_series", "Traffic time series. Optional server_id / user_id; per=server for a per-server "
         "breakdown.", "GET", "/api/v1/traffic/series",
         query={"range": RANGE, "server_id": {"type": "integer"}, "user_id": {"type": "integer"},
                "per": {"type": "string", "enum": ["server"]}}, read_only=True),
    Tool("top_users", "Users ranked by traffic in a range.", "GET", "/api/v1/traffic/top-users",
         query={"range": RANGE, "limit": {"type": "integer", "default": 10}}, read_only=True),
    Tool("server_traffic", "Per-server traffic totals in a range.", "GET", "/api/v1/traffic/servers",
         query={"range": RANGE}, read_only=True),
    # admin
    Tool("list_api_tokens", "List API tokens (admin scope).", "GET", "/api/v1/tokens", read_only=True),
    Tool("create_api_token", "Create a scoped API token (admin scope). Raw token returned once.", "POST",
         "/api/v1/tokens", body=S.TokenIn),
    Tool("revoke_api_token", "Revoke an API token (admin scope).", "DELETE", "/api/v1/tokens/{token_id}",
         {"token_id": TID}, destructive=True),
    Tool("audit_log", "Recent audit log entries (admin scope).", "GET", "/api/v1/audit",
         query={"limit": {"type": "integer", "default": 50}, "action": {"type": "string"}}, read_only=True),
    Tool("get_clash_config", "Get current Clash routing rules and base/DNS YAML template.", "GET",
         "/api/v1/clash-config", read_only=True),
    Tool("update_clash_config", "Update Clash routing rules and/or base/DNS YAML (takes effect immediately for all subscriptions; pass empty string to reset to defaults).",
         "PUT", "/api/v1/clash-config", body=S.ClashConfigIn),
]
TOOL_MAP = {t.name: t for t in TOOLS}


async def call_tool(app, auth_header: str, name: str, args: dict) -> tuple[Any, bool]:  # noqa: ANN001
    tool = TOOL_MAP.get(name)
    if tool is None:
        return f"unknown tool: {name}", True
    args = dict(args or {})
    headers = {"authorization": auth_header, "user-agent": "nodehub-mcp"}
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://mcp.internal") as c:
        if tool.method == "SUB":
            r = await c.get(f"/api/v1/users/{int(args['user_id'])}", headers=headers)
            if r.status_code >= 400:
                return r.json(), True
            r2 = await c.get(f"/sub/{r.json()['token']}", params={"target": args.get("target", "clash")},
                             headers={"user-agent": "nodehub-mcp"})
            return {"userinfo": r2.headers.get("subscription-userinfo"), "content": r2.text}, r2.status_code >= 400
        path = tool.path
        for p in tool.path_params:
            if p not in args:
                return f"missing required argument: {p}", True
            path = path.replace("{" + p + "}", str(int(args.pop(p))))
        params = {k: args.pop(k) for k in list(args) if k in tool.query and args[k] is not None}
        body = args if tool.body is not None else None
        r = await c.request(tool.method, path, params=params, json=body, headers=headers)
    try:
        data = r.json()
    except ValueError:
        data = r.text
    return data, r.status_code >= 400


def _rpc_error(id_, code: int, msg: str) -> dict:
    return {"jsonrpc": "2.0", "id": id_, "error": {"code": code, "message": msg}}


async def handle_rpc(app, auth_header: str, msg: dict) -> dict | None:  # noqa: ANN001
    if not isinstance(msg, dict) or msg.get("jsonrpc") != "2.0":
        return _rpc_error(None, -32600, "Invalid Request")
    mid, method = msg.get("id"), msg.get("method", "")
    if "id" not in msg:  # notification
        return None
    params = msg.get("params") or {}
    if method == "initialize":
        req_v = params.get("protocolVersion")
        return {"jsonrpc": "2.0", "id": mid, "result": {
            "protocolVersion": req_v if req_v in PROTOCOL_VERSIONS else PROTOCOL_VERSIONS[0],
            "capabilities": {"tools": {"listChanged": False}},
            "serverInfo": SERVER_INFO,
            "instructions": "NodeHub manages proxy servers, endpoints, groups, users, quotas and subscriptions. "
                            "Use list_* tools to discover ids before mutating. Quotas are in GB.",
        }}
    if method == "ping":
        return {"jsonrpc": "2.0", "id": mid, "result": {}}
    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": mid, "result": {"tools": [t.spec() for t in TOOLS]}}
    if method == "tools/call":
        data, is_err = await call_tool(app, auth_header, params.get("name", ""), params.get("arguments") or {})
        text = data if isinstance(data, str) else json.dumps(data, ensure_ascii=False, indent=2)
        result: dict = {"content": [{"type": "text", "text": text}], "isError": is_err}
        if isinstance(data, dict) and not is_err:
            result["structuredContent"] = data
        return {"jsonrpc": "2.0", "id": mid, "result": result}
    return _rpc_error(mid, -32601, f"Method not found: {method}")


@router.post("/mcp", tags=["mcp"], summary="MCP Streamable HTTP endpoint (Authorization: Bearer <API token>)")
async def mcp_post(request: Request):
    from .db import SessionLocal
    from .security import resolve_principal

    auth = request.headers.get("authorization", "")
    with SessionLocal() as db:
        p = resolve_principal(request, db) if auth.lower().startswith("bearer ") else None
    if p is None:
        return JSONResponse(_rpc_error(None, -32001, "Unauthorized: send Authorization: Bearer <NodeHub API token>"),
                            status_code=401, headers={"WWW-Authenticate": 'Bearer realm="nodehub"'})
    try:
        payload = await request.json()
    except ValueError:
        return JSONResponse(_rpc_error(None, -32700, "Parse error"), status_code=400)
    app = request.app
    headers = {}
    if isinstance(payload, list):
        out = [r for r in [await handle_rpc(app, auth, m) for m in payload] if r is not None]
        return JSONResponse(out) if out else Response(status_code=202)
    if isinstance(payload, dict) and payload.get("method") == "initialize":
        headers["Mcp-Session-Id"] = secrets.token_hex(16)
    res = await handle_rpc(app, auth, payload)
    if res is None:
        return Response(status_code=202)
    return JSONResponse(res, headers=headers)


@router.get("/mcp", include_in_schema=False)
async def mcp_get():
    # No server-initiated stream; clients fall back to request/response.
    return Response(status_code=405, headers={"Allow": "POST, DELETE"})


@router.delete("/mcp", include_in_schema=False)
async def mcp_delete():
    return Response(status_code=200)
