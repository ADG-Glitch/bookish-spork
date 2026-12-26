# 狂点榜 · 联机服务器部署

现在只有 **Node + WebSocket 内存版**：数据存在内存里，重启即清空，单进程可用。
没有数据库、没有账号体系（靠昵称占位）、没有密码，适合小范围玩。

## 一、本地跑起来（3 分钟）

```bash
cd server
npm init -y
npm i ws
node server.js
# ✅  http://localhost:3000   health: /health
```

把你的游戏 HTML 放进 `server/public/index.html`，浏览器开 `http://localhost:3000`。
开两个标签页就是两个玩家，能真实互加好友、发邀请、打 1V1。

> 直接双击 HTML（`file://`）时联机会失败，会自动回退本地假数据模式，游戏照玩。

## 二、上服务器（推荐方式）

### 方式 A：Node 主机（腾讯云轻量 / 阿里云 ECS / 任何 VPS）

```bash
# 服务器上
git clone <你的仓库> && cd server
npm i ws
npm i -g pm2
pm2 start server.js --name kuangdian
pm2 save && pm2 startup      # 开机自启
```

放 `public/index.html` 后，用 **Nginx 反代 + HTTPS**（WebSocket 必须 wss）：

```nginx
server {
    listen 443 ssl;
    server_name yourdomain.com;
    # ssl_certificate / ssl_certificate_key  ...

    location / {
        root  /绝对路径/server/public;
        index index.html;
    }
    location /ws {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "Upgrade";
        proxy_set_header Host $host;
        proxy_read_timeout 3600s;
    }
}
```

然后改 `net-client.js`：`SERVER = 'wss://yourdomain.com/ws'`

### 方式 B：白嫖 / 免运维（推荐给新手）

| 平台 | 做法 | 限制 |
|---|---|---|
| **腾讯云 CloudBase** | 新建云函数（Node 常驻/HTTP 触发），上传 server.js | 免费额度够几十人 |
| **Railway / Render** | 连仓库自动部署，自动给 https 域名 | 免费版会休眠 |
| **Vercel** | ❌ 不支持长连接 WebSocket，别用 | — |
| **Cloudflare Workers** | 要用 Durable Objects 才能做 WS，改造量大 | — |

> 关键：**WebSocket 需要长连接**，纯静态托管（GitHub Pages / Vercel 静态 / OSS）跑不了后端。

## 三、接进你的 HTML

在 `</body>` 前加一行：

```html
<script src="net-client.js"></script>
```

然后把原代码里这几处换成真实数据（不改也能玩，只是还是假的）：

| 原逻辑 | 换成 |
|---|---|
| `friends` 本地数组 | `Net.friends` |
| `f.online` 写死 true | 服务器给的 `online` 字段，真实心跳 |
| `inviteFriend()` 直接进对局 | `Net.invite(id, diff, time)` → 等 `matched` |
| AI 自动加分 | `Net.tap(1)` 上报，`roomState` 拿对手分 |
| 排行榜本地 | 需另加排行榜接口（目前服务器没做） |

对局页改造骨架：

```js
Net.on('matched', r => { startRealArena(r); });     // 收到配对 → 开真人对局
Net.on('roomState', r => { renderScore(r.me, r.op, r.left); });
Net.on('roomEnd', r => { showResult(r.me, r.op); });
// 点击区
tapzone.onclick = () => { myScore++; Net.tap(1); };
```

## 四、这个服务器没做的（要知道）

- **没有数据库**：重启清空。要持久化给 `users`/`friends` 加 SQLite 或 Redis
- **没有鉴权**：谁都能用任意昵称登录，伪装别人。要加需引入 token/微信登录
- **没有排行榜**：排行榜还是本地的
- **没有防刷**：`tap` 没做速率限制，改包能刷分
- **单进程**：多开实例要用 Redis 共享房间表

## 五、健康检查

```bash
curl http://localhost:3000/health
# {"ok":true,"online":2,"rooms":0,"uptime":128}
```

## 六、Windows 一键启动

双击 `start.bat`，或：

```bat
cd /d %~dp0
if not exist node_modules call npm i ws
node server.js
pause
```
