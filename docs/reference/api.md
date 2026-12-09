# API 接口与示例

本页整理 ICEDR 核心 HTTP API 的鉴权边界、分页与筛选参数、常用请求/响应示例以及外链分享完整调用顺序，便于前后端联调、自动化脚本接入与问题回归。

## 基础约定与 Swagger

- **基础路径**：所有业务接口均挂载在 `/api` 前缀下（例如 `GET /api/health`）。当后端挂载了前端静态产物（存在 `index.html`）时，未带 `/api` 前缀直接请求已知后端模块根路径会返回 `404`（`code: "API_ROUTE_NOT_FOUND"`）；若仅独立运行后端且不存在前端 `index.html`，`main.ts` 会在注册静态回退处理器前提前返回，此时仅返回普通 `404`，客户端不应依赖该业务码始终存在。
- **OpenAPI / Swagger 文档**：在本地开发与非生产环境（`APP_ENV` / `NODE_ENV` 非 `production`）启动后端后，可访问 `/api/docs` 查看实时交互式 Swagger 文档；生产环境默认关闭公开 Swagger 暴露以收敛攻击面。
- **数据格式**：除文件分片上传（二进制流 `application/octet-stream`）与文件下载流（支持 `Range` / `206 Partial Content`）外，请求与响应均使用 UTF-8 `application/json`。
- **请求头约定**：
  - 主站登录会话：`Authorization: Bearer <token>`（严格遵循 RFC 6750 §2.1 语法；无效或过期令牌在 `401` 响应头中返回 `WWW-Authenticate: Bearer realm="ICEDR", error="invalid_token"`）
  - 5 分钟安全管理会话（Sudo Mode）：`X-Step-Up-Token: <stepUpToken>`（修改认证策略、OAuth、Passkey 配置、邮件配置、工作区外链策略、成员与平台角色等高危写操作必需；缺失或失效返回 `403` `code: "AUTH_REAUTH_REQUIRED"`, `purpose: "admin-security"`）
  - 外链访客访问会话：`X-Share-Access-Session: <accessSessionId>`（需要账号验证的外链可同时携带 `Authorization`）
- **HTTP 状态与缓存语义（RFC 9110 / 9111 / 4918 / 6266）**：
  - 非资源创建型动作接口（如 `POST /api/auth/login`、`POST /api/auth/logout`、批量文件移动/回收站/恢复、取消上传、恢复版本、合并标签、确认校验异常等）统一返回 `200 OK`。
  - 所有安全 `GET` 接口零数据库写副作用；`/api/*` 默认返回 `Cache-Control: no-store`（公开站点设置与翻译接口除外），支持 `ETag` / `Last-Modified` 条件校验的下载与文本读取返回 `Cache-Control: private, no-cache` 并优先于 `Range` 评估 `If-None-Match` 返回 `304 Not Modified`。
  - `PUT /api/file-nodes/:id/content` 的 `If-Match` 执行 RFC 9110 强比较（拒绝弱标签 `W/"..."` 与未加引号值）。
  - 四级池化存储配额超限时返回 RFC 4918 `507 Insufficient Storage`（`code: "STORAGE_QUOTA_EXCEEDED"` 并携带 `scope: "user" | "workspace" | "policy" | "global"`）。
  - `Workspace.rootNodeId` 允许为 `null`（采用虚拟工作区根目录模型，不再硬编码伪造节点 ID）。

## 接口权限矩阵

| 权限级别 | 认证要求 | 典型接口分组 |
| --- | --- | --- |
| **匿名公开** | 无需 `Authorization` | `GET /api/health`、`GET /api/setup/status`、`GET /api/auth/settings`、`POST /api/auth/login`、`GET /api/shares/:token`（元数据）、`POST /api/shares/:token/access-sessions/anonymous`、`POST /api/shares/:token/access-sessions/email-code`、`POST /api/shares/:token/access-sessions/verify-email` |
| **已验证分享访客** | `X-Share-Access-Session`（账号策略外链需已验证邮箱的登录态） | `GET /api/shares/:token`（含内容列表）、`POST /api/shares/:token/items/:nodeId/preview-intents`、`POST /api/shares/:token/items/:nodeId/download-intents`、`GET /api/shares/:token/items/:nodeId/download` |
| **已登录用户（工作区角色矩阵）** | `Authorization: Bearer <token>`，按工作区成员角色 `manager` / `content_manager` / `contributor` / `viewer` 分级鉴权；个人空间（`spaceScope=personal`）严格隔离仅限所有者本人 | `GET /api/auth/me`（含 `workspaceRoles`）、`/api/file-nodes/*`、`/api/file-tags/*`、`/api/shares`、`/api/transfers/*` |
| **工作区管理员（`manager`）** | `Authorization: Bearer <token>` + `X-Step-Up-Token`（写操作） | `GET/POST/PATCH/DELETE /api/workspaces/:workspaceId/members*`、`PATCH /api/workspaces/:workspaceId/share-settings`、工作区目录存储挂载与成员配额管理 |
| **平台管理员（`owner` / `admin`）** | `Authorization: Bearer <token>` + `X-Step-Up-Token`（高危安全写操作必需；对他人 `personal` 个人空间无访问旁路，统一返回 `404`） | `GET /api/admin/users`、`PATCH /api/admin/users/:userId/role`、`GET /api/audit/events`（`audit:read`）、`/api/workspaces/*`、`/api/storage/*`、`/api/admin/storage-integrity/*`、`PUT /api/admin/auth-policy`、`PATCH /api/auth/settings`、`/api/identity/oauth/settings*`、`PATCH /api/auth/passkeys/settings`、`/api/mail/*`、`/api/site/*` |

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
| `tagId` / `tagged` | `string` / `true` \| `false` | 按指定标签或是否存在任意标签过滤 |
| `shared` | `shared` \| `unshared` \| `all` | 按是否存在当前调用者可见的有效分享过滤 |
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
| `limit` / `offset` | `limit`：`1..500`（默认 `100`，超出 `500` 会被服务端截断为 `500`）；`offset`：`>= 0`（默认 `0`） | 分页条数与起始偏移；翻页时客户端应按响应返回的实际 `limit` 递增 `offset`（`offset += response.limit`），避免请求超大 `limit` 被截断后跳过记录 |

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

**响应：`200 OK`**

```json
{
  "token": "eyJhbGciOi...",
  "expiresAt": "2026-12-09T11:00:00.000Z",
  "user": {
    "id": "usr_01j...",
    "email": "admin@example.net",
    "displayName": "Workspace Admin",
    "role": "owner",
    "workspaceRoles": {
      "workspace-default": "manager"
    },
    "emailVerified": true
  }
}
```

后续接口携带 `Authorization: Bearer <token>`（读取登录响应的 `token` 字段）调用 `GET /api/auth/me` 即可校验会话并读取当前用户信息。

### 2. 查询文件列表与搜索

**请求：`GET /api/file-nodes/search`**（已登录成员，`file:read`）

```http
GET /api/file-nodes/search?workspaceId=ws_default&spaceScope=workspace&type=doc&sortBy=updatedAt&sortDirection=desc&limit=20&offset=0 HTTP/1.1
Authorization: Bearer <token>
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
      "hasContent": true,
      "starred": true,
      "archivedAt": null,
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
   响应返回 `sessionId`（对应后续完成提交步骤中的 `uploadSessionId`）、`uploadMethod`、`objectKey`、`chunkSizeBytes`、`transferId` 及嵌套 `lifecycle` 对象。
2. **上传分片**（按响应 `uploadMethod` 分支执行）：
   - **服务端分片上传（`chunked`）**：调用 `PUT /api/file-nodes/upload-sessions/:sessionId/chunks/:partIndex`（请求体为该分片的二进制字节流）。
   - **对象存储直传分片（`object-multipart`）**：先调用 `POST /api/file-nodes/upload-sessions/:sessionId/parts/:partIndex/upload-intents` 获取该分片的预签名 `uploadUrl` 与请求头，向对象存储直传分片后，再调用 `POST /api/file-nodes/upload-sessions/:sessionId/parts/:partIndex/completions` 提交 `{ "eTag": "...", "sizeBytes": ... }` 确认分片。
3. **提交完成**：`POST /api/file-nodes/upload-completions`
   ```json
   {
     "workspaceId": "ws_default",
     "spaceScope": "workspace",
     "uploadSessionId": "ups_01j...",
     "objectKey": "workspaces/ws_default/...",
     "fileName": "report.pdf",
     "mimeType": "application/pdf",
     "sizeBytes": 1048576,
     "transferId": "trf_01j..."
   }
   ```
   > 可选字段 `checksumSha256`（64 位十六进制 SHA-256）：若客户端传入该字段，必须填写所上传文件真实内容的 SHA-256 摘要，服务端会在完成阶段校验摘要一致性，不匹配将拒绝提交并清理已上传对象。

任务状态字段遵循 [传输任务状态机](/reference/transfer-state-machine)。

### 4. 创建外链分享

**请求：`POST /api/shares`**（已登录成员，`share:write`）

```http
POST /api/shares HTTP/1.1
Authorization: Bearer <token>
Content-Type: application/json

{
  "workspaceId": "ws_default",
  "title": "Q4 设计评审资料",
  "rootItemIds": ["node_01j..."],
  "expiresDays": 7,
  "allowPreview": true,
  "allowDownload": true,
  "policy": {
    "requireEmailVerification": true,
    "allowedDomain": "example.net",
    "maxViews": 100,
    "maxDownloads": 20,
    "waitValue": 0,
    "waitUnit": "seconds",
    "speedValue": 0,
    "speedUnit": "MB/s",
    "expiresValue": 7,
    "expiresUnit": "days"
  }
}
```

**响应：`201 Created`**

```json
{
  "token": "shr_9xK2...",
  "url": "https://drive.example.net/share/s/shr_9xK2...",
  "workspaceId": "ws_default",
  "title": "Q4 设计评审资料",
  "mode": "single-file",
  "owner": "Workspace Admin",
  "expiresDays": 7,
  "allowPreview": true,
  "allowDownload": true,
  "revokedAt": null,
  "createdAt": "2026-12-08T03:20:00.000Z"
}
```

### 5. 查询审计日志

**请求：`GET /api/audit/events`**（管理员，`audit:read`）

```http
GET /api/audit/events?scope=all&resourceType=share&result=failed&limit=25&offset=0 HTTP/1.1
Authorization: Bearer <token>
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

### 6. 工作区成员与平台用户角色管理（Sudo Mode）

所有写接口均需携带 5 分钟可复用的 `X-Step-Up-Token`（通过 `POST /api/auth/security/reauth/password`、`passkey-verification` 或 `recovery-code` 传入 `"purpose": "admin-security"` 获取）：

- `GET /api/workspaces/:workspaceId/members`：列出工作区成员、平台角色、工作区角色、个人配额与个人空间已用字节。
- `POST /api/workspaces/:workspaceId/members`：按 `email` 或 `userId` 添加或更新工作区成员角色（`manager | content_manager | contributor | viewer`）。
- `PATCH /api/workspaces/:workspaceId/members/:userId`：变更指定成员的工作区角色（保护最后一位 `manager` 不被降级）。
- `DELETE /api/workspaces/:workspaceId/members/:userId`：移除工作区成员（保护最后一位 `manager`，且非 `owner` 不可移除平台 `owner`）。
- `GET /api/admin/users`：列出全部平台账户、平台角色及所属工作区角色汇总（仅平台 `owner` / `admin`）。
- `PATCH /api/admin/users/:userId/role`：更新平台角色（`owner | admin | user`；仅 `owner` 可授予/修改 `owner` 或其他 `admin`，并保护系统最后一位 `owner`）。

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
   │ ◀── 返回 { sessionId, availableAt, waitSeconds, expiresAt }   │
   │                                                               │
   │ 3. (若存在等待时间则等待至 availableAt 后)                    │
   │    GET /api/shares/:token (Header: X-Share-Access-Session)    │
   │ ────────────────────────────────────────────────────────────▶ │
   │ ◀── 等待期已过时返回已解锁的 items 列表（等待期内仅返回元数据）│
   │                                                               │
   │ 4a. 预览：POST .../items/:nodeId/preview-intents              │
   │     (Header: X-Share-Access-Session)                          │
   │ ────────────────────────────────────────────────────────────▶ │
   │ ◀── 返回 previewId、renderMode、capability 与 statusUrl        │
   │                                                               │
   │ 4b. 下载或媒体流：POST .../items/:nodeId/download-intents      │
   │     (Header: X-Share-Access-Session)                          │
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
- **倒计时等待策略**：对于需要访问会话且配置了等待时间的分享，在到达会话响应的 `availableAt` 之前调用 `GET /api/shares/:token` 仅返回分享元数据（不含 `items`，也不包含剩余倒计时字段），同时申请下载意图会返回 `403`（`code: "SHARE_ACCESS_WAITING"`）；客户端应根据会话响应中的 `availableAt` 本地倒计时等待，到时后再重新请求分享详情与下载意图。
- **意图单次/短期有效**：外链 `downloadId` 具有时效性，过期失效后再次请求 `GET .../items/:nodeId/download?downloadId=...` 会因找不到有效意图返回 HTTP `404`（`"Download intent not found"`），此时客户端需重新调用 `download-intents` 获取新 `downloadId`（注：`DOWNLOAD_INTENT_EXPIRED` 是任务生命周期对象 `lifecycle.errorCode` 的状态码，并非该下载流接口返回的 HTTP 业务 `code`）。

## 模块常见错误码与状态对照

明确声明业务码的领域/安全错误响应包含 `message` 与稳定业务码 `code`（限流场景附加 `retryAfter` 或 `Retry-After` 响应头）；普通参数校验或资源不存在异常（如常规 `BadRequestException`、`NotFoundException`）不一定包含 `code` 字段，客户端对无 `code` 的响应应按 HTTP 状态码处理：

| 模块 | 常见 `code` / 生命周期错误码 | HTTP 状态 / 载体 | 触发场景与客户端动作 |
| --- | --- | --- | --- |
| 认证与安全 (`auth`) | `AUTH_SESSION_REQUIRED` / `AUTH_SESSION_EXPIRED` | HTTP `401` (`code`) | 未携带令牌或主会话过期，清理本地登录态并引导重新登录 |
| 认证与安全 (`auth`) | `AUTH_REAUTH_REQUIRED` | HTTP `403` (`code`, `purpose`) | 修改高危安全/角色配置缺少或已超过 5 分钟 Sudo Mode 验证窗口，触发二次认证并通过 `X-Step-Up-Token` 重试 |
| 权限与角色 (`rbac`) | `WORKSPACE_PERMISSION_DENIED` | HTTP `403` (`code`, `capability`) | 当前工作区角色（如 `viewer` / `contributor`）不具备对应写/管理能力 |
| 权限与角色 (`rbac`) | `WORKSPACE_LAST_MANAGER_PROTECTED` / `PLATFORM_LAST_OWNER_PROTECTED` | HTTP `400` / `403` (`code`) | 拒绝移除或降级最后一位工作区管理员或平台所有者 |
| 存储配额 (`storage`) | `STORAGE_QUOTA_EXCEEDED` | HTTP `507` (`code`, `scope`) | 触达个人（`user`）、工作区池化（`workspace`）、存储策略（`policy`）或全局/物理容量（`global`）配额上限 |
| 文件与上传 (`file-nodes`) | `UPLOAD_SESSION_EXPIRED` / `DOWNLOAD_INTENT_EXPIRED` | 任务 `lifecycle.errorCode`（下载流过期请求本身返回 HTTP `404`） | 上传会话或下载意图已过期，重新创建会话/意图，不要复用旧 ID |
| 文件与上传 (`file-nodes`) | `PREVIEW_UNSUPPORTED` / `PREVIEW_TOO_LARGE` | `200` / `201` 预览意图响应（`status: "failed"` + `lifecycle.errorCode`） | 格式不支持在线预览或超出体积上限（不会抛出 HTTP `400`/`422`，`lifecycle.retryable` 为 `false`），检查意图状态并引导下载原文件 |
| 传输生命周期 (`transfers`) | `TRANSFER_STATE_CONFLICT` | HTTP `409` (`code`) | 并发更新与服务端终态冲突，重新查询最新任务状态 |
| 外链分享 (`shares`) | `SHARE_NOT_FOUND` | HTTP `404` (`code`) | 链接不存在 |
| 外链分享 (`shares`) | `SHARE_REVOKED` / `SHARE_EXPIRED` / `SHARE_VIEW_LIMIT_REACHED` / `SHARE_DOWNLOAD_LIMIT_REACHED` | HTTP `410` (`code`) | 链接已撤销、已过期或访问/下载次数耗尽，展示对应终态提示页 |
| 外链分享 (`shares`) | `SHARE_ACCESS_SESSION_REQUIRED` / `SHARE_ACCESS_SESSION_INVALID` | HTTP `403` (`code`) | 尚未建立或需重建外链访问会话，回到外链验证步骤 |
| 外链分享 (`shares`) | `SHARE_PREVIEW_DISABLED` / `SHARE_DOWNLOAD_DISABLED` | HTTP `403` (`code`) | 分享策略禁用了预览或下载，隐藏或禁用对应操作按钮 |
| 全局限流 | *(配合 `Retry-After`)* | HTTP `429` | 验证码发送、验证尝试或访问频率超限，按 `retryAfter` 等待后重试 |

完整错误码清单与排障建议见 [错误码参考](/reference/error-codes)。
