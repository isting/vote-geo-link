# GeoLink 地域分流短链平台

一个支持多档防伪风控的地域分流推广短链管理平台。管理员可创建、编辑、启停和监控推广短链，按允许访问的国家/地区进行流量调度；命中规则的访问者跳转目标落地页，不符合条件或风控拦截的访问者统一进入备用页。

## 已实现功能

- 推广短链全生命周期管理（创建、编辑、启停、过期时间、删除、搜索/筛选/分页）
- 3 档地域判断模式：
  - **极速 IP 模式（`fast`）**：服务端 IP 归属校验后 302 直跳，零中转延迟
  - **智能防伪模式（`smart`）**：H5 无感核验，拦截机房/商业 VPN、时区不符、明显语言冲突、自动化脚本与同设备短时跨国切 IP
  - **严格定位模式（`strict`）**：在智能防伪基础上要求 H5 授权 GPS 定位，离线校验经纬度落入允许国家边界
- 管理后台与配置接口密码保护（HttpOnly 会话 Cookie，登录和 Bearer / Basic Auth 共用密码尝试限流）
- 服务端跳转路由：`/r/[slug]`、核验接口：`/api/resolve/[slug]`、统一备用页：`/unavailable`（完全公开，不受管理密码限制）
- URL 安全校验，拦截内网/环回/元数据等危险地址
- 实时统计面板与详情抽屉（国家分布、放行率、近 24h 访问量、拦截原因日志）
- 单进程文件存储 `data/db.json` 保留最近 10,000 条访问明细。累积指标和近 24 小时计数在明细归档后继续统计

## 本地运行

```bash
npm install
cp .env.example .env.local
# 如需本地也开启登录页，可在 .env.local 中填写 ADMIN_PASSWORD
npm run dev
```

然后打开 `http://localhost:3000`。

> 本地开发（`npm run dev`）未配置 `ADMIN_PASSWORD` 时默认进入“开发免密模式”方便调试；生产环境（`npm run start`）未配置 `ADMIN_PASSWORD` 时会自动锁定管理控制台与配置 API，防止裸奔暴露。

运行 `npm run typecheck` 检查类型，运行 `npm test` 构建并执行回归测试。HTTP 测试使用临时数据库和本地服务。

## 环境变量与 Git 安全说明

所有密码与密钥均通过环境变量注入，`.gitignore` 已忽略 `.env`、`.env.*` 和 `data/db.json`，仅保留 `.env.example` 作为模板，可安全上传 Git 仓库。

| 变量名 | 是否必填 | 说明 |
| --- | --- | --- |
| `APP_BASE_URL` | 生产推荐 | 正式公网域名。后台复制的短链及备用页跳转都使用此域名 |
| `ADMIN_PASSWORD` | **生产必填** | 管理后台登录密码；修改并重启服务后旧登录会话自动失效 |
| `GEO_VERIFY_SECRET` | 生产推荐 | H5 核验 Token 的 HMAC 签名密钥（建议 32 字节以上随机字符串） |
| `TRUSTED_PROXY_SECRET` | **生产地域分流必填** | 与反代共享的独立随机密钥，建议使用 `openssl rand -hex 32` 生成 |
| `TRUST_CDN_HEADERS` | 可选（默认 `false`） | 读取可信反代覆盖写入的 `X-GeoLink-Country` 和 `X-GeoLink-ASN` |
| `IPWHOIS_API_KEY` | 可选 | 使用 [IPWHOIS Pro](https://ipwhois.io/documentation/pro) 的配额查询网络归属。留空使用免费端点 |

## 反向代理部署建议

同机部署可用 `npm run start -- --hostname 127.0.0.1` 启动 Next.js，由 Nginx 对公网提供 HTTPS。Nginx 必须覆盖请求头中的访客 IP、协议和共享密钥。下面的指令放在转发给 Next.js 的 `location` 中。

```nginx
proxy_set_header Host $host;
proxy_set_header X-Real-IP $remote_addr;
proxy_set_header X-Forwarded-For $remote_addr;
proxy_set_header X-Forwarded-Host $host;
proxy_set_header X-Forwarded-Proto $scheme;
proxy_set_header X-GeoLink-Proxy-Secret "<与 TRUSTED_PROXY_SECRET 相同的随机值>";
proxy_set_header X-GeoLink-Country "";
proxy_set_header X-GeoLink-ASN "";
```

- 如果 Nginx 前面还有 CDN，请在 Nginx 的 real IP 配置中限定可信 CDN 网段，让 `$remote_addr` 表示访客公网 IP。需要读取 CDN 国家码和 ASN 时，由可信反代覆盖写入对应的 `X-GeoLink-*` 请求头，再启用 `TRUST_CDN_HEADERS=true`。已有 CDN 部署升级时也需要配置共享密钥和这些请求头。
- 缺少可信反代凭据时，应用把访客 IP 视为未知。登录和密码 API 仍会限流，共用未知 IP 的限额。
- 地理供应商只有国家结果时，极速模式仍可按国家判断。智能和严格模式会进入备用页，统计显示「暂时无法核验 IP 网络类型」。
- 使用本地 `data/db.json` 时请以单进程运行。现有数据在第一次归档时自动写入累计计数，旧版本已经删除的访问明细无法补回。
- 美国严格定位采用 [Natural Earth 1:10m Admin 0 Countries v5.1.2](https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-admin-0-countries/) 的美国多边形数据。
