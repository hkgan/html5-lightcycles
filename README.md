# LIGHTCYCLES 霓虹光轮（Neon Lightcycles）

> 霓虹光轮对战街机游戏：**双主题网页版（PWA）+ 微信小程序 + 零依赖 Node 服务端**。  
> 支持开放注册登录、个人中心、排行榜、8 位游戏 ID 加好友、实时在线状态与好友联机对战；所有 `/api/*` 请求体、响应体与实时推送帧均走应用层端到端加密。

---

## 目录

- [玩法与功能](#玩法与功能)
- [技术栈与项目结构](#技术栈与项目结构)
- [快速开始（本机运行）](#快速开始本机运行)
- [Docker 部署（在线 / 离线）](#docker-部署在线--离线)
- [配置项（环境变量）](#配置项环境变量)
- [数据持久化、备份与恢复](#数据持久化备份与恢复)
- [健康检查与日志](#健康检查与日志)
- [HTTPS 反向代理](#https-反向代理)
- [微信小程序](#微信小程序)
- [安全设计](#安全设计)
- [常见问题](#常见问题)
- [致谢与许可](#致谢与许可)

---

## 玩法与功能

**玩法**：驾驶霓虹光轮在网格中高速行驶并留下光轨，撞墙、撞到光轨或对手即结束本回合；赢下回合得分并累积连击，连击越高得分倍率越高。支持 4 档难度（`easy` / `normal` / `hard` / `master`，得分倍率 1.0 / 1.25 / 1.6 / 2.1），可单人挑战，也可与好友实时对战。

| 模块 | 说明 |
| --- | --- |
| 双主题皮肤 | **极光霓虹**（`/`）与 **落日霓虹**（`/sunset.html`），独立配色、主题脚本与界面风格；适配桌面、手机横竖屏与触控操作 |
| PWA 网页应用 | Web App Manifest、Service Worker 离线外壳缓存、图标齐全，可「添加到主屏幕」；桌面与移动端浏览器即开即玩 |
| 账号体系 | 开放注册（要求 **>8 位强口令**，实时强度提示）、登录、修改密码（改密后旧会话全部失效并轮换令牌）、登出 |
| 游戏 ID | 注册时自动分配 8 位数字游戏 ID，个人中心 / 顶部点击即可复制，用于加好友 |
| 个人中心 | 总游玩时长、当前排名、最高分 / 最高回合 / 最高连击、游玩场次、联机胜负场次、注册时间、改密时间等；支持修改密码与退出登录 |
| 排行榜 | 查看全服玩家最高分等成绩榜单 |
| 好友系统 | 通过 8 位游戏 ID 发送好友申请、接受 / 婉拒、删除好友；好友上限双向 100；双方在线状态实时显示 |
| 在线玩家 | 面板只看得到**当前在线**的玩家（离线不显示），可一键加好友或直接邀请对战 |
| 联机对战 | 邀请好友或在线玩家实时对战：邀请续期与冷却、接受 / 婉拒、回合同步、结算与再战；首回合 0:0 秒退判 `void` 不计战绩；对局中断线按规则判负 |
| 结算与再战 | 结算面板展示得分、回合、连击、是否新纪录；支持再来一局 / 返回菜单 |
| 怀旧单文件版 | `legacy/solo-classic.html` 保留最初的单文件极简版 |
| 微信小程序 | `miniprogram/` 为原生微信小程序（本机单机版，含双主题、个人中心与改密） |

---

## 技术栈与项目结构

- **服务端**：纯 Node.js 内置模块（`node:http` / `node:crypto` / `node:fs`），**零第三方依赖**，无需 `npm install`
- **Web 前端**：原生 HTML / CSS / JavaScript + Canvas，无框架、无构建步骤
- **应用层加密**：内置 `tweetnacl 1.0.3`（Public Domain，`public/vendor/nacl.js`），X25519 临时密钥协商 + XSalsa20-Poly1305
- **微信小程序**：原生小程序框架，本地档案存储
- **容器化**：Docker / Docker Compose，支持在线构建部署与离线镜像包部署

```text
.
├── server.js                  # 零依赖 Node 服务：静态托管 + API + SSE + 端到端加密 + 游戏业务逻辑
├── package.json
├── public/                    # Web 前端（PWA）
│   ├── index.html             # 极光霓虹主题
│   ├── sunset.html            # 落日霓虹主题
│   ├── app.js                 # 主逻辑：游戏、账号、好友、联机、加密通道
│   ├── theme-classic.js / theme-sunset.js
│   ├── classic.css / sunset.css / social.css
│   ├── sw.js                  # Service Worker
│   ├── manifest.webmanifest / manifest-sunset.webmanifest
│   ├── icons/                 # PWA 图标
│   └── vendor/nacl.js         # tweetnacl 1.0.3
├── miniprogram/               # 微信小程序（本机单机版）
│   ├── lib/                   # engine / render / store / theme / sound / sha256
│   ├── pages/index/           # 首页（游戏 + 菜单 + 个人中心 + 改密）
│   └── tests/                 # run-tests.js（94 项）+ page-flow.js（63 项）
├── legacy/solo-classic.html   # 单文件怀旧版
├── lightcycles/               # 原始上游原型（MIT）
├── data/                      # 运行期数据（db.json，已加入 .gitignore，不入库）
├── docker/                    # 离线部署脚本
│   ├── export-offline.sh      # 联网机：构建镜像并导出离线包
│   └── install-offline.sh     # 离线机：校验、导入镜像并启动容器
├── Dockerfile
├── docker-compose.yml
├── .dockerignore
├── .env.example               # Compose 环境变量示例
└── README.md                  # 本文档
```

---

## 快速开始（本机运行）

要求：Node.js 16+（推荐 18 / 20 / 22，容器镜像使用 `node:22-alpine`）。无需安装任何依赖。

```bash
node server.js
# 或指定端口：
PORT=8080 node server.js
```

启动后访问：

- 极光霓虹版：<http://localhost:3000/>
- 落日霓虹版：<http://localhost:3000/sunset.html>

首次启动会自动创建 `data/db.json`（空库）。可用环境变量 `PORT` / `HOST` / `LC_DATA_DIR` / `TRUST_PROXY` 调整，详见[配置项](#配置项环境变量)。

> Windows PowerShell 设置环境变量写法：`$env:PORT=8080; node server.js`。

---

## Docker 部署（在线 / 离线）

镜像只包含运行期必需文件（`server.js`、`package.json`、`public/`），**不会打入 `data/` 中的真实账号数据**；容器以非 root 用户 `node` 运行，数据持久化到数据卷 `/app/data`。

### 方式一：在线部署（Docker Compose，推荐）

要求：Docker Engine 20.10+、Docker Compose v2 插件，构建机能访问外网（或已配置镜像加速 / 内网镜像仓库）。

```bash
# 在项目根目录执行（首次会拉取 node:22-alpine 并构建镜像）
docker compose up -d --build

# 查看状态（STATUS 显示 healthy 即就绪）
docker compose ps

# 查看日志
docker compose logs -f --tail=100
```

浏览器访问 `http://<服务器IP>:3000/` 与 `http://<服务器IP>:3000/sunset.html`。

修改端口 / 时区等（Compose 会自动读取同目录 `.env`）：

```bash
cp .env.example .env     # 编辑其中的 LC_PORT、TZ、TRUST_PROXY 等
docker compose up -d
# 或临时指定：LC_PORT=8080 docker compose up -d
```

常用操作：

```bash
docker compose restart              # 重启（数据保留）
docker compose down                 # 停止并删除容器（数据卷保留）
docker compose up -d --build        # 更新代码后重新构建并启动
```

> 请勿把 `docker compose down -v` 当作常规操作：`-v` 会删除数据卷 `lightcycles-data`（账号、成绩、好友关系全部丢失）。

### 方式二：在线部署（纯 docker 命令）

```bash
docker build -t lightcycles-neon:2.0.0 .
docker volume create lightcycles-data
docker run -d \
  --name lightcycles \
  --restart unless-stopped \
  --init \
  -p 3000:3000 \
  -e TZ=Asia/Shanghai \
  -v lightcycles-data:/app/data \
  --read-only \
  --tmpfs /tmp:size=16m,mode=1777 \
  --security-opt no-new-privileges:true \
  --cap-drop ALL \
  lightcycles-neon:2.0.0
```

### 方式三：推送到镜像仓库后在线拉取

```bash
docker tag lightcycles-neon:2.0.0 registry.example.com/lightcycles-neon:2.0.0
docker push registry.example.com/lightcycles-neon:2.0.0
# 目标服务器：
docker pull registry.example.com/lightcycles-neon:2.0.0
docker run -d --name lightcycles --restart unless-stopped --init -p 3000:3000 \
  -e TZ=Asia/Shanghai -v lightcycles-data:/app/data \
  --read-only --tmpfs /tmp:size=16m,mode=1777 \
  --security-opt no-new-privileges:true --cap-drop ALL \
  registry.example.com/lightcycles-neon:2.0.0
```

### 离线部署（联网导出 → 拷贝 → 离线安装）

适用于服务器无外网 / 内网隔离环境。

**第 1 步：在联网机器上导出离线包**

要求：联网机器已安装 Docker 且可构建镜像（首次需拉取 `node:22-alpine`；内网仓库可用 `NODE_IMAGE` 指定）。

```bash
# x86_64 服务器（默认目标平台 linux/amd64）
sh docker/export-offline.sh

# ARM64 服务器（如部分云主机）：
PLATFORM=linux/arm64 sh docker/export-offline.sh

# 内网镜像仓库：
NODE_IMAGE=registry.example.com/library/node:22-alpine sh docker/export-offline.sh
```

（Windows 可在 Git Bash 中执行；或使用下方「纯手工命令」等价完成。）

产物位于 `dist/`：

```text
dist/lightcycles-offline-2.0.0-amd64/
├── lightcycles-neon_2.0.0_amd64.tar.gz   # 镜像压缩包（docker save | gzip）
├── install-offline.sh                    # 离线安装脚本
├── README.md                             # 部署文档（本文档副本）
└── SHA256SUMS                            # 完整性校验
dist/lightcycles-offline-2.0.0-amd64.tar.gz   # 上述目录打成的单个压缩包（推荐拷贝）
```

**第 2 步：拷贝到离线服务器**

```bash
scp dist/lightcycles-offline-2.0.0-amd64.tar.gz user@<服务器IP>:/opt/
```

（U 盘、内网共享等方式均可。）

**第 3 步：在离线服务器上安装**

前提：服务器已安装并启动 Docker Engine（离线机器可事先用系统包离线安装 Docker；本脚本负责导入镜像与启动容器）。执行用户需有 docker 权限（root 或 docker 组）。

```bash
cd /opt
tar -xzf lightcycles-offline-2.0.0-amd64.tar.gz
cd lightcycles-offline-2.0.0-amd64

# 校验 → 导入镜像 → 创建数据卷 → 启动容器 → 等待健康检查
sh install-offline.sh

# 自定义端口 / 时区 / 反代标记：
LC_PORT=8080 LC_TZ=Asia/Shanghai TRUST_PROXY=0 sh install-offline.sh
```

成功后输出访问地址。常用命令：

```bash
docker logs -f lightcycles     # 查看日志
docker ps                      # 查看容器与健康状态
docker restart lightcycles     # 重启（数据保留）
```

> 安装目录中请只保留**一个** `lightcycles-neon_*.tar.gz` 镜像包，避免升级时混淆版本。

**升级（离线）**：在联网机器重新导出新离线包 → 拷到服务器解压 → 执行 `sh install-offline.sh --replace`。  
`--replace` 会删除旧容器并用新镜像重建，**数据卷 `lightcycles-data` 保留不变**，账号与成绩都在。  
回滚同理：保留旧版离线包，解压旧包后执行 `sh install-offline.sh --replace`。

**纯手工离线部署（不使用脚本）**

联网机器：

```bash
docker build --platform linux/amd64 -t lightcycles-neon:2.0.0 .
docker save lightcycles-neon:2.0.0 | gzip -9 > lightcycles-neon_2.0.0_amd64.tar.gz
```

离线服务器：

```bash
docker load -i lightcycles-neon_2.0.0_amd64.tar.gz
docker volume create lightcycles-data
docker run -d --name lightcycles --restart unless-stopped --init \
  -p 3000:3000 -e TZ=Asia/Shanghai \
  -v lightcycles-data:/app/data \
  --read-only --tmpfs /tmp:size=16m,mode=1777 \
  --security-opt no-new-privileges:true --cap-drop ALL \
  lightcycles-neon:2.0.0
```

如果离线服务器装有 Compose，也可在含 `docker-compose.yml` 的项目目录下执行：

```bash
docker load -i lightcycles-neon_2.0.0_amd64.tar.gz
docker compose up -d --no-build
```

**离线构建镜像（连基础镜像也无法联网拉取时）**

```bash
# 联网机器：
docker pull --platform linux/amd64 node:22-alpine
docker save node:22-alpine | gzip -9 > node22-alpine.tar.gz

# 离线构建机：
docker load -i node22-alpine.tar.gz
docker build --platform linux/amd64 -t lightcycles-neon:2.0.0 .
```

镜像已内置 `HEALTHCHECK`、优雅关闭（`STOPSIGNAL SIGTERM`）、只读根文件系统兼容与非 root 运行。

---

## 配置项（环境变量）

### 服务端（`server.js` / 容器）

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000`（容器内） | 服务监听端口。容器部署时请保持 `3000`，改宿主机端口用 `LC_PORT` |
| `HOST` | `0.0.0.0` | 监听地址（容器内必须为 `0.0.0.0`） |
| `LC_DATA_DIR` | `/app/data`（容器）/ `./data`（本机） | 数据目录，内含 `db.json`（账号、会话、好友、成绩） |
| `TRUST_PROXY` | `0` | 仅当部署在**可信**反向代理（Nginx 等）之后时设为 `1`；否则保持 `0`，防止伪造 `X-Forwarded-For` 绕过按 IP 限流、伪造 `X-Forwarded-Proto` 污染 Cookie 安全属性 |
| `TZ` | `Asia/Shanghai` | 容器时区（Compose / 安装脚本默认值） |

### 部署工具（Compose / 离线脚本 / 构建）

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `LC_PORT` | `3000` | 宿主机映射端口（Compose 与离线安装脚本） |
| `LC_TAG` | `2.0.0` | Compose 使用的镜像标签（与 `package.json` 的 `version` 一致） |
| `NODE_IMAGE` | `node:22-alpine` | 构建用基础镜像，可换成内网镜像仓库地址 |
| `PLATFORM` | `linux/amd64` | 离线导出目标平台（ARM64 用 `linux/arm64`） |
| `LC_CONTAINER` / `LC_VOLUME` | `lightcycles` / `lightcycles-data` | 仅离线安装脚本使用：容器名 / 数据卷名 |
| `LC_TZ` | `Asia/Shanghai` | 仅离线安装脚本使用：容器时区 |

---

## 数据持久化、备份与恢复

- 全部业务数据保存在 `db.json`（容器内 `/app/data/db.json`，数据卷 `lightcycles-data`）。每次变更均原子写盘（临时文件 + rename），容器可随时删除重建，卷还在数据就在。
- 镜像不包含本机 `data/`；新容器启动时是空库。需要把现有部署的数据迁入容器，请按下方「恢复」操作写入 `db.json` 后重启。

**备份（无需停服）：**

```bash
docker cp lightcycles:/app/data/db.json ./db-backup-$(date +%F).json
```

**恢复 / 迁移现有数据（先停容器，再写入，再启动）：**

```bash
docker stop lightcycles
docker run --rm -i --entrypoint sh -v lightcycles-data:/data \
  lightcycles-neon:2.0.0 -c 'cat > /data/db.json' < ./db-backup-2026-12-15.json
docker start lightcycles
```

PowerShell 中重定向写法不同：

```powershell
docker stop lightcycles
Get-Content -Raw .\db-backup-2026-12-15.json | docker run --rm -i --entrypoint sh -v lightcycles-data:/data lightcycles-neon:2.0.0 -c "cat > /data/db.json"
docker start lightcycles
```

> `db.json` 包含账号口令哈希、会话令牌、好友与成绩数据，属于敏感文件：请妥善保管备份，不要提交到代码仓库或公开分享（仓库 `.gitignore` 已排除 `data/`）。

---

## 健康检查与日志

- 镜像内置 `HEALTHCHECK`：每 15 秒请求一次 `GET /api/crypto/pub`（唯一明文 API），返回 `{"ok":true,...}` 即健康。
- `docker ps` 的 STATUS 列会显示 `healthy` / `unhealthy`；也可用 `docker inspect --format '{{.State.Health.Status}}' lightcycles` 查询。
- 日志输出到标准输出：`docker logs -f lightcycles`；Compose 与离线安装脚本均限制日志为 10 MB × 3 个文件轮转。
- 服务内置优雅关闭：`docker stop` / `Ctrl+C` / `SIGTERM` 时先结束全部 SSE 长连接、同步保存数据后退出（通常 1 秒内完成，不丢数据）。

---

## HTTPS 反向代理

应用层已对 `/api/*` 的请求体、响应体与 SSE 帧做端到端加密（见[安全设计](#安全设计)），能显著提高抓包与被动窃听成本；但**无法防御能主动篡改下发 JS 的中间人**，因此公网部署仍应启用 HTTPS。

Nginx 示例（容器映射到本机 3000 端口时）：

```nginx
server {
    listen 443 ssl http2;
    server_name game.example.com;

    ssl_certificate     /etc/nginx/certs/fullchain.pem;
    ssl_certificate_key /etc/nginx/certs/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # SSE 实时推送（/api/stream）：必须关闭缓冲并延长读超时，否则在线状态/对战消息会延迟或断开
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }
}
```

同时在 Compose `.env` 或运行命令中设置 `TRUST_PROXY=1`（**仅当**流量确实经过上述可信代理时）。启用 HTTPS 后，服务端会自动在 `Set-Cookie` 上附加 `Secure; HttpOnly; SameSite=Lax` 并发送 HSTS，会话 Cookie 回退机制生效。

---

## 微信小程序

`miniprogram/` 是原生微信小程序（本机单机版：本地账号档案、个人中心、改密、双主题光轮玩法，不依赖服务端），用微信开发者工具直接导入该目录即可预览与发布（`project.config.json` 里的 `appid` 按自己的小程序信息填写）。

自测（在 `miniprogram/` 目录下）：

```bash
node tests/run-tests.js      # 94 项逻辑与渲染测试
node tests/page-flow.js      # 63 项页面流程测试
```

---

## 安全设计

- **端到端应用层加密（独立于 HTTPS）**：客户端每次页面加载生成临时 X25519 密钥对，通过 `GET /api/crypto/pub` 获取服务端临时公钥，`nacl.box.before` 协商会话密钥；此后所有 `/api/*` 的请求体、响应体、错误响应与 SSE 推送帧均为 XSalsa20-Poly1305 密文信封，每次独立随机 24 字节 nonce。服务端私钥永不出网，重启即轮换（旧页面收到 `bad_crypto` 后刷新即可重新协商）。
- **防重放 / 防跨接口 / 防篡改**：密文信封内绑定 HTTP 方法、请求路径、时间戳（±5 分钟）与一次性 `rid`；同一 `rid` 只能用一次；任何位篡改都会导致认证失败；请求体有大小上限。
- **认证凭据不外露**：会话 token 只出现在密文信封或加密的 `X-LC-Auth` 头中；HTTP 明文下不签发会话 Cookie，也不再接受明文 `Authorization`、Cookie 或 URL query token；HTTPS（或可信代理确认）下才保留 `Secure; HttpOnly; SameSite=Lax` Cookie 与 Bearer 回退。
- **SSE 实时推送**：改用 `fetch` 流 + 加密认证头（不再用 `EventSource?token=`），逐帧解密；单用户并发连接 6 条、全局上限 2000；登出只断开当前令牌的流。
- **口令与会话**：口令使用异步 `crypto.scrypt` 加盐哈希（`N=16384, r=8, p=1`）；注册要求 >8 位强口令；登录失败信息统一，且对不存在的账号也执行一次哈希以防耗时枚举；修改密码后轮换令牌并使旧会话失效。
- **成绩与时长防作弊**：`POST /api/score/start` 按难度签发一次性成绩票据（32 位随机、短时效、每用户限量），提交成绩时校验票据并核对回合数、连击、得分公式与最短用时；游玩时长按真实流逝时间设预算，拒绝秒报、灌水。
- **联机公平与健壮性**：对局首回合 0:0 秒退判 `void` 不计战绩；邀请续期次数与冷却限制；输入方向白名单校验；好友关系双向上限 100。
- **HTTP 安全响应头**：严格 CSP（`script-src 'self'`、`object-src 'none'`、`frame-ancestors 'none'` 等）、`X-Frame-Options: DENY`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`、`Cross-Origin-Resource-Policy: same-origin`、`Permissions-Policy`，HTTPS 下自动 HSTS；无内联脚本。
- **限流与资源保护**：注册、登录、改密、加好友、邀请等接口按 IP / 用户限流（仅信任 `TRUST_PROXY=1` 时的代理头）；请求体大小与请求头超时收紧；静态文件路径做穿越校验；容器以只读根文件系统、非 root 用户、丢弃全部 capability、`no-new-privileges` 运行。
- **单机 / 本机数据**：业务数据仅存 `data/db.json` 与容器数据卷，不依赖任何第三方服务。

> 安全边界：应用层加密让普通抓包看不到明文、token，且重放/篡改/跨接口调用会被拒绝；但它不能替代 HTTPS（防 JS 被篡改的 MITM 与 XSS 仍需 HTTPS、CSP 等纵深防御）。`data/db.json` 为明文存储的服务端数据文件，请控制宿主机与备份访问权限。

---

## 常见问题

| 现象 | 原因与处理 |
| --- | --- |
| `docker build` 报 `exec format error` 或容器起不来 | 镜像架构与服务器 CPU 不匹配。`uname -m` 为 `x86_64` 用 `PLATFORM=linux/amd64`，为 `aarch64` 用 `PLATFORM=linux/arm64` 重新导出 |
| 构建时拉取 `node:22-alpine` 超时 | 配置 Docker 镜像加速器，或 `NODE_IMAGE=<内网镜像地址>` 构建；完全断网构建见「离线构建镜像」 |
| 端口被占用 / 外部访问不了 | 用 `LC_PORT=8080` 更换宿主机端口；云服务器需在安全组放行该端口 |
| 容器 `unhealthy` 或反复重启 | 执行 `docker logs lightcycles` 查看错误；确认没有把容器内 `PORT` 改成非 3000 |
| 自定义绑定挂载（`-v ./data:/app/data`）后无法写入 | 容器以非 root 用户 `node`（uid 1000）运行，宿主机目录需 `chown -R 1000:1000 ./data`；更推荐默认命名卷 |
| 升级后仍是旧页面 | 浏览器缓存了旧版 Service Worker：强刷一次（Ctrl+F5）或在开发者工具注销 Service Worker 后刷新 |
| 离线安装提示已存在同名容器 | 升级用 `sh install-offline.sh --replace`；仅重启用 `docker restart lightcycles` |
| 离线服务器没有 `docker` 命令 | 先用系统安装包离线安装 Docker Engine 并启动服务，再执行安装脚本 |
| 离线目录有多个镜像包导致混淆 | 安装目录只保留一个 `lightcycles-neon_*.tar.gz` |
| 服务重启后页面提示安全通道异常 / `bad_crypto` | 服务端重启会轮换临时密钥，**刷新页面**即可自动重新协商（登录会话仍有效） |
| 本机运行提示端口被占用 | 换端口：`PORT=3001 node server.js` |

---

## 致谢与许可

- 游戏雏形来自 [JDStraughan/html5-lightcycles](https://github.com/JDStraughan/html5-lightcycles)（MIT License，原始文件保留在 `lightcycles/`，怀旧单文件版在 `legacy/solo-classic.html`）。
- `public/vendor/nacl.js` 为 [TweetNaCl.js](https://github.com/dchest/tweetnacl-js) 1.0.3（Public Domain / Unlicense）。
- 上游 MIT 许可声明见 `lightcycles/README.md`；分发本仓库时请保留该版权与许可声明。
