# API 接口与示例

本页整理 ICEDR 核心 HTTP API 的鉴权边界、分页与筛选参数、常用请求/响应示例以及外链分享完整调用顺序，便于前后端联调、自动化脚本接入与问题回归。

## 基础约定与 Swagger

- **基础路径**：所有业务接口均挂载在 `/api` 前缀下（例如 `GET /api/health`）。未带 `/api` 前缀直接请求后端模块根路径会返回 `404`（`code: "API_ROUTE_NOT_FOUND"`）。
- **OpenAPI / Swagger 文档**：在本地开发与非生产环境（`APP_ENV` / `NODE_ENV` 非 `production`）启动后端后，可访问 `/api/docs` 查看实时交互式 Swagger 文档；生产环境默认关闭公开 Swagger 暴露以收敛攻击面。
- **数据格式**：除文件分片上传（二进制流 `application/octet-stream`）与文件下载流（支持 `Range` / `206 Partial Content`）外，请求与响应均使用 UTF-8 `application/json`。
- **请求头约定**：
  - 主站登录会话：`Authorization: Bearer <accessToken>`
  - 外链访客访问会话：`X-Share-Access-Session: <accessSessionId>`（需要账号验证的外链可同时携带 `Authorization`）

## 接口权限矩阵

| 权限级别 | 认证要求 | 典型接口分组 |
| --- | --- | --- |
| **匿名公开** | 无需 `Authorization` | `GET /api/health`、`GET /api/setup/status`、`GET /api/auth/settings`、`POST /api/auth/login`、`GET /api/shares/:token`（元数据）、`POST /api/shares/:token/access-sessions/anonymous`、`POST /api/shares/:token/access-sessions/email-code`、`POST /api/shares/:token/access-sessions/verify-email` |
| **已验证分享访客** | `X-Share-Access-Session`（账号策略外链需已验证邮箱的登录态） | `GET /api/shares/:token`（含内容列表）、`POST /api/shares/:token/items/:nodeId/preview-intents`、`POST /api/shares/:token/items/:nodeId/download-intents`、`GET /api/shares/:token/items/:nodeId/download` |
| **已登录成员** | `Authorization: Bearer <token>`，并具备对应工作区读写权限（`file:read/write`、`share:read/write`） | `GET /api/auth/me`、`/api/file-nodes/*`（文件列表、搜索、上传、预览、下载、回收站）、`/api/shares`（创建、查看本人分享、撤销本人分享）、`/api/transfers/*` |
| **系统管理员** | `Authorization: Bearer <token>`，角色为 `owner` 或具备对应管理权限的 `admin`（敏感变更可能要求最近重新认证） | `GET /api/audit/events`（`audit:read`）、`/api/workspaces/*`、`/api/storage/*`、`/api/admin/storage-integrity/*`、`PATCH /api/auth/settings`、`/api/mail/*`、`/api/site/*`（`settings:manage`） |

## 分页、排序与过滤约定

列表搜索与审计查询统一采用基于 `limit` + `offset` 的偏移分页与显式排序方向参数：

### 文件搜索（`GET /api/file-nodes/search`）

| 参数 | 类型 / 可选值 | 说明 |
| --- | --- | --- |
| `workspaceId` | `string` | 目标工作区 ID |
| `spaceScope` | `workspace` \| `personal` | 工作区共享空间或当前用户个人空间 |
| `parentNodeId` | `string` | 限定父目录节点 ID |
| `query` | `string` | 按名称关键词模糊匹配 |
| `type` | `folder` \| `doc` \| `sheet` \| `image` \| `video` \| `archive` \| `other` | 按节点类型过滤 |
| `state` | `active` \| `archived` \| `all` | 正常文件、回收站或全部（默认 `active`） |
| `starred` | `true` \| `false` | 仅筛选已收藏或未收藏项 |
| `shared` | `shared` \| `unshared` \| `all` | 按是否存在有效分享过滤 |
| `createdFrom` / `createdTo` | ISO 8601 时间字符串 | 创建时间区间过滤 |
| `updatedFrom` / `updatedTo` | ISO 8601 时间字符串 | 修改时间区间过滤 |
| `minSizeBytes` / `maxSizeBytes` | 非负整数 | 文件字节大小区间过滤 |
| `sortBy` | `name` \| `createdAt` \| `updatedAt` \| `sizeBytes` | 排序字段 |
| `sortDirection` | `asc` \| `desc` | 升序或降序 |
| `limit` / `offset` | `limit`：`1..100`；`offset`：`>= 0` | 分页条数与起始偏移 |

### 审计日志查询（`GET /api/audit/events`）

| 参数 | 类型 / 可选值 | 说明 |
| --- | --- | --- |
| `scope` | `all` \| `system` \| `workspace` | 查询范围；`workspace` 配合 `workspaceId` 使用 |
| `workspaceId` | `string` | 限定工作区 ID |
| `actor` | `workspace` \| `account` \| `visitor` \| `system` | 主体类型 |
| `action` | `string` | 精确审计事件名（如 `share.created`、`file.uploaded`） |
| `resourceType` | `file` \| `share` \| `transfer` \| `system` | 关联资源类别 |
| `result` | `success` \| `failed` | 执行结果过滤 |
| `nodeId` / `shareToken` | `string` | 按特定文件节点或分享 Token 追踪 |
| `ipAddress` | `string` | 来源 IP 过滤 |
| `query` | `string` | 关键词检索 |
| `createdFrom` / `createdTo` | ISO 8601 时间字符串 | 事件时间范围 |
| `sortBy` / `sortDirection` | `createdAt` \| `actor` \| `action`；`asc` \| `desc` | 排序方式 |
| `limit` / `offset` | `limit >= 1`；`offset >= 0` | 分页条数与起始偏移 |

## 核心接口请求与响应示例

### 1. 登录与获取当前会话

**请求：`POST /api/auth/login`**（匿名）

```http
POST /api/auth/login HTTP/1.1
Content-Type: application/json

{
  "email": "admin@example.net",
  "password": "ReplaceWithStrongPassword!2026"
}
```

**响应：`201 Created`**

```json
{
  "accessToken": "eyJhbGciOi...",
  "expiresAt": "2026-12-09T11:00:00.000Z",
  "user": {
    "id": "usr_01j...",
    "email": "admin@example.net",
    "displayName": "Workspace Admin",
    "role": "owner",
    "emailVerified": true
  }
}
```

后续接口携带 `Authorization: Bearer <accessToken>` 调用 `GET /api/auth/me` 即可校验会话并读取当前用户信息。

### 2. 查询文件列表与搜索

**请求：`GET /api/file-nodes/search`**（已登录成员，`file:read`）

```http
GET /api/file-nodes/search?workspaceId=ws_default&spaceScope=workspace&type=doc&sortBy=updatedAt&sortDirection=desc&limit=20&offset=0 HTTP/1.1
Authorization: Bearer <accessToken>
```

**响应：`200 OK`**

```json
{
  "total": 1,
  "limit": 20,
  "offset": 0,
  "items": [
    {
      "id": "node_01j...",
      "workspaceId": "ws_default",
      "spaceScope": "workspace",
      "parentNodeId": null,
      "name": "architecture-notes.md",
      "kind": "doc",
      "mimeType": "text/markdown",
      "sizeBytes": 4821,
      "starred": true,
      "archived": false,
      "integrityStatus": "verified",
      "updatedAt": "2026-12-08T03:15:00.000Z"
    }
  ]
}
```

### 3. 文件上传会话流程

文件上传分为 **申请上传意图 -> 上传分片 -> 完成提交** 三步：

1. **申请上传会话**：`POST /api/file-nodes/upload-intents`（`file:write`）
   ```json
   {
     "workspaceId": "ws_default",
     "spaceScope": "workspace",
     "fileName": "report.pdf",
     "mimeType": "application/pdf",
     "fileSizeBytes": 1048576,
     "conflictStrategy": "rename"
   }
   ```
   响应返回 `uploadSessionId`、`objectKey`、`chunkSizeBytes`、`transferId` 及嵌套 `lifecycle` 对象。
2. **上传分片**：`PUT /api/file-nodes/upload-sessions/:sessionId/parts/0`（请求体为二进制分片字节流），并按需调用分片确认接口。
3. **提交完成**：`POST /api/file-nodes/uploads/complete`
   ```json
   {
     "workspaceId": "ws_default",
     "spaceScope": "workspace",
     "uploadSessionId": "ups_01j...",
     "objectKey": "workspaces/ws_default/...",
     "fileName": "report.pdf",
     "mimeType": "application/pdf",
     "sizeBytes": 1048576,
     "transferId": "trf_01j...",
     "checksumSha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
   }
   ```

任务状态字段遵循 [传输任务状态机](/reference/transfer-state-machine)。

### 4. 创建外链分享

**请求：`POST /api/shares`**（已登录成员，`share:write`）

```http
POST /api/shares HTTP/1.1
Authorization: Bearer <accessToken>
Content-Type: application/json

{
  "workspaceId": "ws_default",
  "title": "Q4 设计评审资料",
  "rootItemIds": ["node_01j..."],
  "expiresDays": 7,
  "allowPreview": true,
  "allowDownload": true,
  "policy": {
    "accessMode": "email_verification",
    "allowedDomain": "example.net",
    "maxViews": 100,
    "maxDownloads": 20,
    "waitValue": 0,
    "waitUnit": "seconds"
  }
}
```

**响应：`201 Created`**

```json
{
  "token": "shr_9xK2...",
  "shareUrl": "https://drive.example.net/share/s/shr_9xK2...",
  "title": "Q4 设计评审资料",
  "status": "active",
  "expiresDays": 7,
  "allowPreview": true,
  "allowDownload": true,
  "visitCount": 0,
  "downloadCount": 0,
  "createdAt": "2026-12-08T03:20:00.000Z"
}
```

### 5. 查询审计日志

**请求：`GET /api/audit/events`**（管理员，`audit:read`）

```http
GET /api/audit/events?scope=all&resourceType=share&result=failed&limit=25&offset=0 HTTP/1.1
Authorization: Bearer <accessToken>
```

**响应：`200 OK`**

```json
{
  "generatedAt": "2026-12-08T03:30:00.000Z",
  "total": 1,
  "summary": {
    "failed": 1
  },
  "facets": {
    "actors": ["visitor", "workspace"],
    "actions": ["share.access_code_failed", "share.created"]
  },
  "items": [
    {
      "id": "aud_01j...",
      "actor": "visitor",
      "action": "share.access_code_failed",
      "resourceType": "share",
      "result": "failed",
      "shareToken": "shr_9xK2...",
      "ipAddress": "203.0.113.10",
      "createdAt": "2026-12-08T03:28:11.000Z",
      "metadata": {
        "visitorEmail": "guest@example.net"
      }
    }
  ]
}
```

## 外链分享完整调用顺序

外链访问页（`/share/s/:token`）需要严格按 **读取公开策略 -> 建立访问会话 -> 读取分享目录/文件 -> 申请预览或下载意图 -> 拉取文件流** 的顺序调用：

```text
访客浏览器                                              ICEDR /api/shares/:token
   │                                                               │
   │ 1. GET /api/shares/:token                                     │
   │ ────────────────────────────────────────────────────────────▶ │
   │ ◀── 返回标题、状态、策略要求（匿名 / 邮箱验证码 / 登录账号）      │
   │                                                               │
   │ 2. 按策略建立访问会话（三选一）：                                 │
   │   [A 匿名模式] POST .../access-sessions/anonymous             │
   │   [B 邮箱验证] POST .../access-sessions/email-code            │
   │               POST .../access-sessions/verify-email           │
   │   [C 账号模式] POST .../access-sessions/account (含 Bearer)   │
   │ ────────────────────────────────────────────────────────────▶ │
   │ ◀── 返回 { sessionId, expiresAt, policyDecision }             │
   │                                                               │
   │ 3. GET /api/shares/:token (Header: X-Share-Access-Session)    │
   │ ────────────────────────────────────────────────────────────▶ │
   │ ◀── 返回已解锁的 items 列表与倒计时等待状态                      │
   │                                                               │
   │ 4a. 预览：POST .../items/:nodeId/preview-intents              │
   │     (Header: X-Share-Access-Session)                          │
   │ ────────────────────────────────────────────────────────────▶ │
   │ ◀── 返回 previewId、renderMode、capability 与 statusUrl        │
   │                                                               │
   │ 4b. 下载或媒体流：POST .../items/:nodeId/download-intents      │
   │     Body: { "purpose": "download" | "preview" }               │
   │ ────────────────────────────────────────────────────────────▶ │
   │ ◀── 返回 { downloadId, downloadUrl, lifecycle }               │
   │                                                               │
   │ 5. GET .../items/:nodeId/download?downloadId=... (支持 Range) │
   │ ────────────────────────────────────────────────────────────▶ │
   │ ◀── 返回 200 / 206 文件字节流，并写入下载审计记录                │
```

关键注意事项：

- **访问会话隔离**：外链访问会话通过 `X-Share-Access-Session` 传递，与主站管理员或成员的 `Authorization` 会话相互独立；匿名访客验证失败不会触发主站登录跳转。
- **倒计时等待策略**：当分享配置了等待时间且尚未到达可下载时刻时，申请下载意图会返回 `403`（`code: "SHARE_ACCESS_WAITING"`），客户端应保持在当前分享页按剩余时间提示等待后重试。
- **意图单次/短期有效**：`downloadId` 具有时效性，过期后返回 `DOWNLOAD_INTENT_EXPIRED`，客户端需重新调用 `download-intents` 获取新 `downloadId`。

## 模块常见错误码对照

错误响应统一包含 `message` 与稳定业务码 `code`（限流场景附加 `retryAfter` 或 `Retry-After` 响应头）：

| 模块 | 常见 `code` | HTTP 状态 | 触发场景与客户端动作 |
| --- | --- | --- | --- |
| 认证与安全 (`auth`) | `AUTH_SESSION_REQUIRED` / `AUTH_SESSION_EXPIRED` | `401` | 未携带令牌或主会话过期，清理本地登录态并引导重新登录 |
| 认证与安全 (`auth`) | `AUTH_REAUTH_REQUIRED` | `401` | 修改安全/认证配置等敏感操作要求最近重新认证（密码、Passkey 或恢复码） |
| 文件与上传 (`file-nodes`) | `UPLOAD_SESSION_EXPIRED` / `DOWNLOAD_INTENT_EXPIRED` | `400` / `410` | 上传会话或下载意图已过期，重新创建会话/意图，不要复用旧 ID |
| 文件与上传 (`file-nodes`) | `PREVIEW_UNSUPPORTED` / `PREVIEW_TOO_LARGE` | `400` / `422` | 格式不支持在线预览或超出体积上限（`retryable: false`），引导下载原文件 |
| 传输生命周期 (`transfers`) | `TRANSFER_STATE_CONFLICT` | `409` | 并发更新与服务端终态冲突，重新查询最新任务状态 |
| 外链分享 (`shares`) | `SHARE_NOT_FOUND` | `404` | 链接不存在 |
| 外链分享 (`shares`) | `SHARE_REVOKED` / `SHARE_EXPIRED` / `SHARE_VIEW_LIMIT_REACHED` / `SHARE_DOWNLOAD_LIMIT_REACHED` | `410` | 链接已撤销、已过期或访问/下载次数耗尽，展示对应终态提示页 |
| 外链分享 (`shares`) | `SHARE_ACCESS_SESSION_REQUIRED` / `SHARE_ACCESS_SESSION_INVALID` | `403` | 尚未建立或需重建外链访问会话，回到外链验证步骤 |
| 外链分享 (`shares`) | `SHARE_PREVIEW_DISABLED` / `SHARE_DOWNLOAD_DISABLED` | `403` | 分享策略禁用了预览或下载，隐藏或禁用对应操作按钮 |
| 全局限流 | *(配合 `Retry-After`)* | `429` | 验证码发送、验证尝试或访问频率超限，按 `retryAfter` 等待后重试 |

完整错误码清单与排障建议见 [错误码参考](/reference/error-codes)。
