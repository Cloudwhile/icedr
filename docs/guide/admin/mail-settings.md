# 邮件设置

SMTP 用于外链邮箱验证码、密码重置、登录校验和账号安全通知。进入“管理面板 → 系统设置 → 平台配置 → 邮件投递（邮件 / SMTP）”进行配置。

## 内置服务商预设

管理台与初始化向导内置常见 SMTP 服务商预设，选择后会自动填充主机名、标准端口、传输加密模式及固定用户名（不会覆盖已填密码或发件邮箱）：

| 预设 | 默认主机 | 端口 | 加密模式 | 认证说明 |
| --- | --- | --- | --- | --- |
| Cloudflare 邮件服务 | `smtp.mx.cloudflare.net` | `465` | 隐式 TLS (`tls`) | 仅支持 465 隐式 TLS；用户名固定 `api_token`，密码填写具备 `Email Sending: Edit` 权限的 Cloudflare API Token，且发件域名须先接入 Cloudflare Email Sending |
| Resend | `smtp.resend.com` | `465` | 隐式 TLS (`tls`) | 用户名固定 `resend`，密码填写 Resend API Key |
| Amazon SES | `email-smtp.<region>.amazonaws.com` | `587` | `STARTTLS` | 替换区域并使用 SES 专用 SMTP 凭据 |
| 阿里云邮件推送 | `smtpdm.aliyun.com` | `465` | 隐式 TLS (`tls`) | 使用控制台创建的发信地址与 SMTP 密码 |
| 腾讯企业邮 | `smtp.exmail.qq.com` | `465` | 隐式 TLS (`tls`) | 发件邮箱须与登录账号一致，使用客户端专用密码 |
| QQ 邮箱 | `smtp.qq.com` | `465` | 隐式 TLS (`tls`) | 发件邮箱须与登录邮箱一致，使用 SMTP 授权码 |
| 网易 163 / 126 | `smtp.163.com` | `465` | 隐式 TLS (`tls`) | 发件邮箱须与登录邮箱一致，使用授权码 |
| Gmail / Google Workspace | `smtp.gmail.com` | `587` | `STARTTLS` | 开启两步验证并使用 16 位应用专用密码 |
| Microsoft 365 / Outlook | `smtp.office365.com` | `587` | `STARTTLS` | 开启 Authenticated SMTP，发件邮箱须与登录账号一致 |
| 自定义 SMTP | 自定义 | `587` | `STARTTLS` | 适用于 Postfix、Exim、Mailpit 或企业内网中继 |

## 传输加密模式（RFC 8314 / RFC 6409 / RFC 4954）

| 模式 (`securityMode`) | 推荐端口 | 协议行为与安全约束 |
| --- | --- | --- |
| `starttls`（推荐） | `587` | 强制 `STARTTLS` 升级到 `TLSv1.2+`（`requireTLS: true`）并严格校验证书与主机名，防止降级攻击 |
| `tls` | `465` | 隐式 TLS / SMTPS，自建连首字节起即使用 `TLSv1.2+` 并严格校验证书 |
| `none` | `25` / 内网端口 | 无加密连接；按 RFC 4954 / RFC 8314 **严禁配置用户名或密码**，且**生产环境下仅允许连接私网或本机回环中继**（始终阻断云元数据与链路本地地址） |

> 端口 `465` 强制要求 `tls`，端口 `587` 强制要求 `starttls`。切换加密模式时界面会自动联动标准端口（自定义非标端口保持不变）。旧版接口传入 `secure: true/false` 仍向下兼容。

## 高级协议参数（RFC 5321 / RFC 5322 / RFC 3834）

可在「高级 SMTP 协议参数」折叠区按需覆盖以下协议项：

- **EHLO / HELO 域名（`ehloDomain`）**：SMTP 握手时发送的合法 FQDN，留空时自动从信封发件人或发件邮箱域名推导，避免容器默认短主机名被 MTA 以 `501` 拒收。
- **信封发件人 / Return-Path（`envelopeFrom`）**：独立指定 RFC 5321 `MAIL FROM` 退信地址，用于 SPF 与 DMARC 对齐；留空时默认与发件邮箱一致。
- **SMTP 认证机制（`authMethod`）**：默认 `auto` 自动协商，也可按服务商要求显式指定 `PLAIN`、`LOGIN` 或 `CRAM-MD5`。

系统自动邮件统一遵循 RFC 5322 / RFC 3834 / RFC 3282，自动附加 `Auto-Submitted: auto-generated`、`X-Auto-Response-Suppress: OOF, AutoReply`、与发件域对齐的 `Message-ID`、`Date` 与 `Content-Language`。

## 草稿验证、测试邮件与可投递性自检

1. **草稿直测**：修改参数后无需覆盖线上配置，即可直接点击 **验证连接**（仅测试 TCP / TLS / EHLO / AUTH 握手，不发邮件）或 **发送测试邮件**（按当前界面语言发送）。草稿测试通过后请点击 **保存** 使其生效；仅已保存配置发送测试邮件成功才会刷新 `verifiedAt`。
2. **域名可投递性自检（RFC 7208 / RFC 7489）**：点击 **检查域名可投递性（SPF / DMARC / MX）** 可只读检查发件域 MX 记录、信封域 SPF 记录（含多条 SPF 冲突检测）、DMARC 策略（支持组织域回退）及服务商/信封对齐状态。该检查仅提示，不阻断保存与发信。

## 环境变量参考

| 环境变量 | 说明 | 默认值 |
| --- | --- | --- |
| `SMTP_ENABLED` | 是否启用 SMTP | 有 `SMTP_HOST` 时为 `true` |
| `SMTP_PROVIDER_PRESET` | 预设标识（如 `cloudflare-email`、`resend`、`custom`） | `custom` |
| `SMTP_HOST` | SMTP 主机名或 IP | 空 |
| `SMTP_PORT` | SMTP 端口 | `587`（`tls` 模式 `465`） |
| `SMTP_SECURITY_MODE` | 加密模式：`starttls` / `tls` / `none` | 由 `SMTP_SECURE` 派生 |
| `SMTP_SECURE` | 兼容旧版隐式 TLS 布尔开关 | `false` |
| `SMTP_USERNAME` / `SMTP_PASSWORD` | SMTP 认证凭据（`none` 模式不可设置） | 空 |
| `SMTP_AUTH_METHOD` | 认证机制：`auto` / `PLAIN` / `LOGIN` / `CRAM-MD5` | `auto` |
| `SMTP_EHLO_DOMAIN` | 自定义 EHLO FQDN | 自动推导 |
| `SMTP_FROM_NAME` / `SMTP_FROM_EMAIL` | 发件人展示名与发件邮箱 | `ICEDR` / 空 |
| `SMTP_ENVELOPE_FROM` | 自定义信封 `MAIL FROM` | 同 `SMTP_FROM_EMAIL` |
| `SMTP_REPLY_TO` | 回复邮箱 | 空 |

## 故障排查

界面会针对常见故障返回脱敏的结构化诊断码与排查提示：

- **DNS 解析失败（`MAIL_DNS_FAILED`）**：检查主机名拼写与服务器 DNS 配置。
- **连接超时 / 被拒绝（`MAIL_CONNECTION_TIMEOUT` / `MAIL_CONNECTION_REFUSED`）**：检查出站防火墙是否放行 `465` / `587` 端口。
- **TLS 握手或证书失败（`MAIL_TLS_HANDSHAKE_FAILED` / `MAIL_TLS_CERT_INVALID`）**：核对端口与加密模式组合（如 Cloudflare 仅支持 `465 + tls`），以及服务器证书有效性与域名匹配。
- **认证失败（`MAIL_AUTH_FAILED`）**：检查固定用户名（如 Cloudflare 为 `api_token`、Resend 为 `resend`）及应用专用密码/API Token 权限。
- **发件人被拒收（`MAIL_SENDER_REJECTED`）**：确认发件域名已在服务商接入，或在 QQ/163/Gmail/Outlook 中保持发件邮箱与登录账号一致。

更多组合问题见 [故障排查](/reference/troubleshooting)。
