# 反向代理

反向代理负责把正式域名的请求转发到 ICEDR，并保留客户端地址、协议和主机信息。ICEDR 页面与服务端应作为同一个站点转发，不需要拆成多个公开上游。

## 上线前准备

- ICEDR 已在 `127.0.0.1:13000` 或受保护的内网地址运行。
- DNS 已把域名指向代理服务器。
- 防火墙只公开 `80` 和 `443`，不直接公开数据库、MinIO 或内部应用端口。
- 正式公开地址变量使用同一个 HTTPS 域名。

以下示例使用 `drive.your-domain.tld`，请完整替换为真实域名。

## Nginx 配置

保存为 `/etc/nginx/conf.d/icedr.conf` 或发行版对应的站点文件：

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name drive.your-domain.tld;

    client_max_body_size 0;
    client_body_timeout 3600s;
    send_timeout 3600s;

    location / {
        proxy_pass http://127.0.0.1:13000;
        proxy_http_version 1.1;

        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        proxy_request_buffering off;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }
}
```

检查并重新加载：

```bash
sudo nginx -t
sudo systemctl reload nginx
```

`client_max_body_size 0` 表示 Nginx 不额外限制上传大小。实际上传仍受 ICEDR 配额、磁盘和上游网络限制。如果组织要求明确上限，可以改成例如 `20g`。

## Caddy 配置

Caddy 默认可以自动申请和续期证书。保存为 `/etc/caddy/Caddyfile`：

```text
drive.your-domain.tld {
    encode zstd gzip

    reverse_proxy 127.0.0.1:13000 {
        transport http {
            dial_timeout 10s
            response_header_timeout 1h
        }
    }
}
```

检查并重新加载：

```bash
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

Caddy 默认不设置较小的请求体上限。若在 Caddy 前还有 CDN、WAF 或云负载均衡，需要同时检查那些层的上传限制和超时。

## ICEDR 公开地址与关键环境变量关系

使用正式域名（以 `https://drive.your-domain.tld` 为例）时，在应用运行环境（二进制或自定义容器直传变量）中设置：

```dotenv
API_CORS_ORIGIN=https://drive.your-domain.tld
API_PUBLIC_BASE_URL=https://drive.your-domain.tld/api
PUBLIC_SHARE_BASE_URL=https://drive.your-domain.tld/share/s
API_TRUST_PROXY=1
```

::: tip 使用仓库 `deploy/docker-compose.yml` 时的变量名映射
`deploy/docker-compose.yml` 从宿主机 `.env` 读取 `ICEDR_DOCKER_*` 前缀变量再注入容器。若直接使用该 Compose 文件部署，请在宿主机 `.env` 中配置 `ICEDR_DOCKER_API_CORS_ORIGIN`、`ICEDR_DOCKER_API_PUBLIC_BASE_URL`、`ICEDR_DOCKER_PUBLIC_SHARE_BASE_URL` 与 `ICEDR_DOCKER_API_TRUST_PROXY`（未设置时容器内对应变量会为空），并根据下方代理拓扑选择 `API_TRUST_PROXY` 取值。
:::

容易混淆的四个地址变量分工如下：

| 变量 | 生效阶段 | 推荐值（同源部署） | 作用与相互关系 |
| --- | --- | --- | --- |
| `VITE_API_BASE_URL` | **前端构建期** | `/api`（默认，无需修改） | 决定浏览器前端发起 API 请求的路径前缀。官方镜像与二进制保持默认 `/api`，天然与当前访问域名同源；仅当前端静态资源独立托管在另一域名时才需在构建时改为完整 URL。 |
| `API_PUBLIC_BASE_URL` | **服务端运行期** | `https://drive.your-domain.tld/api` | 服务端对外公布的 API 根地址，用于拼装 OAuth 回调基准地址、安全响应头 CSP `connect-src` 白名单以及外部可访问链接。必须包含 `/api` 后缀。 |
| `API_CORS_ORIGIN` | **服务端运行期** | `https://drive.your-domain.tld` | 允许携带凭据跨域访问 `/api` 的浏览器 `Origin`（协议 + 域名 + 非标端口，不含路径）。同源部署下也应设为正式 HTTPS Origin，以便严格匹配来源校验与 CSP。 |
| `PUBLIC_SHARE_BASE_URL` | **服务端运行期** | `https://drive.your-domain.tld/share/s` | 创建外链分享时返回给用户的公开链接前缀（最终生成 `.../share/s/:token`）。若未设置或仍为旧地址，复制出的外链会跳向错误域名。 |

此外，在反向代理后运行 ICEDR 时，必须根据真实网络拓扑配置 `API_TRUST_PROXY`，并严格限制应用端口仅允许反向代理访问：

- **同机进程代理（宿主机 Nginx/Caddy -> 宿主机二进制进程 `127.0.0.1:13000`）**：双方共享回环网络命名空间，可设为 `API_TRUST_PROXY=loopback`。
- **宿主机代理转发至 Docker 容器（宿主机 Nginx/Caddy -> Docker 桥接映射端口 `-p 127.0.0.1:13000:13000`）或单层内网代理**：容器内看到的连接来源是 Docker 网桥网关而非 `127.0.0.1`，此时 `loopback` **不会**信任转发头（会导致限流/审计记录网桥 IP，且 HTTPS OAuth 回调被误判为 HTTP）。应设为单跳信任 `API_TRUST_PROXY=1`（或明确指定受控代理网段 CIDR），同时将容器端口绑定在宿主机 `127.0.0.1:13000:13000` 或通过防火墙阻止外部绕过代理直连应用端口。

## 常见部署问题排查

| 现象 | 常见根因 | 排查与修复方法 |
| --- | --- | --- |
| 浏览器控制台报 CORS 错误或 `403` 来源拒绝 | `API_CORS_ORIGIN` 与浏览器地址栏协议/域名不一致（例如漏写 `https://`、多了尾部 `/` 或混用端口访问） | 确保 `API_CORS_ORIGIN` 精确等于 `https://drive.your-domain.tld`（无尾部斜杠），且用户通过该 HTTPS 域名访问 |
| 上传大文件失败（返回 `413`、`502` 或中断超时） | Nginx 默认 `client_max_body_size 1m`、开启了请求缓冲或 `proxy_read_timeout` 过短；上层 CDN / WAF 限制请求体 | 在 Nginx 设置 `client_max_body_size 0;`、`proxy_request_buffering off;` 并调大 `proxy_read_timeout` / `proxy_send_timeout`；排查上层 CDN 单次请求上限 |
| 复制的外链分享打开后跳转到 `localhost`、内网 IP 或空白页 | `PUBLIC_SHARE_BASE_URL` 未配置为正式域名，或反向代理将 `/share/s/*` 误拦截未回退给 ICEDR 前端入口 | 将 `PUBLIC_SHARE_BASE_URL` 设为 `https://drive.your-domain.tld/share/s` 并重启服务；保持 `location /` 完整转发给 ICEDR，不要单独剥离 `/share` 路径 |
| OAuth 登录回调报 `redirect_uri` 不匹配或协议降级为 `http` | 反向代理未传递 `X-Forwarded-Proto https`、`API_TRUST_PROXY` 未匹配容器网桥拓扑、`API_PUBLIC_BASE_URL` 仍为 `http://`，或 OAuth Provider 已持久化旧的 `redirectUri` | 确认代理透传 `Host` 与 `X-Forwarded-Proto` 且 `API_TRUST_PROXY` 生效；更新 `API_PUBLIC_BASE_URL` 后，**在管理后台编辑并保存对应 OAuth Provider 以刷新其已存储的 `redirectUri`**，再将保存后的回调地址复制到身份提供方 |

更多运行期故障定位见 [故障排查](/reference/troubleshooting)。

## 验证代理

1. 通过域名打开登录页，不再直接使用端口地址。
2. 登录并上传一个小文件。
3. 上传一个较大测试文件，确认没有 `413`、`502` 或超时。
4. 下载文件并确认文件大小一致。
5. 创建外链，确认复制出的域名正确。
6. 查看审计日志中的客户端 IP 是否符合代理链预期。

## 多层代理

使用 CDN 或负载均衡时，应明确哪一层可信任客户端 IP，并防止公网客户端自行伪造转发头。只让受信任代理连接 ICEDR 上游端口，其他来源由防火墙拒绝。

HTTPS 与证书配置见 [HTTPS 配置](/deployment/https)。
