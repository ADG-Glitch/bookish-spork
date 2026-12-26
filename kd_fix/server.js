/**
 * 狂点榜 · 对战服务器      npm i ws && node server.js
 * 环境变量: PORT(3000)  TICK(心跳ms,1000)
 *
 * 客户端 -> 服务端
 *   hello {name} | addFriend {name} | invite {toId,diff,time}
 *   reply {inviteId,ok} | tap {roomId,n} | quit {roomId} | ping
 * 服务端 -> 客户端
 *   ready | online | invited | inviteResult | matched | roomState | roomEnd | pong
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const TICK = Number(process.env.TICK || 1000);

const users = new Map();   // id -> {id,name,ws,score}
const friends = new Map(); // id -> Set<id>
const invites = new Map(); // inviteId -> {...}
const rooms = new Map();   // roomId -> room
const byName = new Map();  // 在线昵称 -> id
let seq = 0;
const newId = p => p + (++seq).toString(36).toUpperCase() + Math.random().toString(36).slice(2, 5).toUpperCase();

/* ---------- 静态文件 ---------- */
const MIME = { '.html': 'text/html;charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const ROOT = path.join(__dirname, 'public');
const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, online: users.size, rooms: rooms.size, uptime: Math.floor(process.uptime()) }));
  }
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const file = path.join(ROOT, path.normalize(p).replace(/^(\.\.[/\\])+/, ''));
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain;charset=utf-8' }); return res.end('Not Found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
    res.end(buf);
  });
});

/* ---------- WebSocket(同端口) ---------- */
const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => {
  wss.handleUpgrade(req, socket, head, ws => {
    ws.user = { id: newId('U'), name: '玩家' + Math.random().toString(36).slice(2, 6).toUpperCase(), ws, score: 0 };
    users.set(ws.user.id, ws.user);
    wss.emit('connection', ws, req);
  });
});

function send(ws, o) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); }
function broadcast(o) { const s = JSON.stringify(o); for (const u of users.values()) if (u.ws.readyState === 1) u.ws.send(s); }
function onlineList() { return [...users.values()].map(u => ({ id: u.id, name: u.name, score: u.score || 0 })); }
function friendList(id) {
  return [...(friends.get(id) || new Set())].map(fid => {
    const u = users.get(fid);
    return u ? { id: fid, name: u.name, online: true } : { id: fid, name: fid, online: false };
  });
}
function snapshot(u) {
  return { t: 'ready', id: u.id, name: u.name, online: onlineList(),
           friends: friendList(u.id), invites: myInvites(u.id), first: true };
}
function myInvites(id) { return [...invites.values()].filter(i => i.to === id); }
/* 增量推送: 不回传 ready(避免客户端收到 ready 再触发动作造成死循环) */
function pushFriends(u) { send(u.ws, { t: 'friends', list: friendList(u.id) }); }
function pushInvites(u) { send(u.ws, { t: 'myInvites', list: myInvites(u.id) }); }

wss.on('connection', ws => {
  const u = ws.user;
  send(ws, snapshot(u));
  broadcast({ t: 'online', list: onlineList() });

  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    try { handle(ws, m); } catch (e) { console.error('handle error', e.message); }
  });

  ws.on('close', () => {
    byName.delete(u.name);
    for (const [iid, iv] of invites) if (iv.to === u.id || iv.from === u.id) invites.delete(iid);
    users.delete(u.id);
    for (const set of friends.values()) set.delete(u.id);
    for (const r of [...rooms.values()]) if (r.a.id === u.id || r.b.id === u.id) endRoom(r, 'quit', u.id);
    broadcast({ t: 'online', list: onlineList() });
  });
});

function handle(ws, m) {
  const u = ws.user;
  switch (m.t) {
    case 'ping': send(ws, { t: 'pong', at: Date.now() }); break;

    case 'hello': {
      const nm = String(m.name || '').trim().slice(0, 16);
      if (nm) { byName.delete(u.name); u.name = nm; byName.set(nm, u.id); }
      send(ws, snapshot(u));
      broadcast({ t: 'online', list: onlineList() });
      break;
    }

    case 'addFriend': {
      const tid = byName.get(String(m.name || '').trim());
      if (!tid || tid === u.id) return send(ws, { t: 'inviteResult', ok: false, msg: '对方不在线或不存在' });
      if (!friends.has(u.id)) friends.set(u.id, new Set());
      if (!friends.has(tid)) friends.set(tid, new Set());
      friends.get(u.id).add(tid); friends.get(tid).add(u.id);
      pushFriends(u);
      const t = users.get(tid); if (t) pushFriends(t);
      break;
    }

    case 'invite': {
      const to = users.get(m.toId);
      if (!to) return send(ws, { t: 'inviteResult', ok: false, msg: '对方已离线' });
      const iv = { id: newId('IV'), from: u.id, fromName: u.name, to: m.toId,
                   diff: m.diff || 'easy', time: Number(m.time) || 30, at: Date.now() };
      invites.set(iv.id, iv);
      send(to.ws, { t: 'invited', invite: iv });
      pushInvites(to);
      send(ws, { t: 'inviteResult', ok: true, msg: '邀请已发送，等待对方接受' });
      break;
    }

    case 'reply': {
      const iv = invites.get(m.inviteId);
      if (!iv || iv.to !== u.id) return;
      invites.delete(iv.id);
      pushInvites(u);
      const from = users.get(iv.from);
      if (!m.ok) { if (from) send(from.ws, { t: 'inviteResult', ok: false, msg: '对方拒绝了邀请' }); return; }
      if (!from) return send(ws, { t: 'inviteResult', ok: false, msg: '发起人已离线' });
      startRoom(from, u, iv);
      break;
    }

    case 'tap': {
      const r = rooms.get(m.roomId);
      if (!r || r.state !== 'run') return;
      const side = r.a.id === u.id ? 'a' : (r.b.id === u.id ? 'b' : null);
      if (!side) return;
      r[side].score += Math.max(0, Math.min(999999, Number(m.n) || 1));
      pushRoom(r);
      break;
    }

    case 'quit': {
      const r = rooms.get(m.roomId);
      if (r) endRoom(r, 'quit', u.id);
      break;
    }
  }
}

function pushRoom(r) {
  for (const id of [r.a.id, r.b.id]) {
    const u = users.get(id); if (!u) continue;
    const me = id === r.a.id ? r.a.score : r.b.score;
    const op = id === r.a.id ? r.b.score : r.a.score;
    send(u.ws, { t: 'roomState', roomId: r.id, me, op, left: r.left,
                 diff: r.diff, opName: (users.get(id === r.a.id ? r.b.id : r.a.id) || {}).name || '对手' });
  }
}

function startRoom(p1, p2, iv) {
  const r = { id: newId('R'), diff: iv.diff, time: iv.time, left: iv.time, state: 'run', timer: null,
              a: { id: p1.id, score: 0 }, b: { id: p2.id, score: 0 } };
  rooms.set(r.id, r);
  for (const u of [p1, p2]) send(u.ws, { t: 'matched', roomId: r.id, diff: r.diff, time: r.time,
      myId: u.id, opponent: u.id === p1.id ? p2.name : p1.name });
  pushRoom(r);
  r.timer = setInterval(() => {
    r.left -= 1;
    if (r.left <= 0) endRoom(r, 'time'); else pushRoom(r);
  }, TICK);
}

function endRoom(r, reason) {
  if (r.timer) clearInterval(r.timer);
  r.state = 'end';
  for (const id of [r.a.id, r.b.id]) {
    const u = users.get(id); if (!u) continue;
    const me = id === r.a.id ? r.a.score : r.b.score;
    const op = id === r.a.id ? r.b.score : r.a.score;
    u.score = (u.score || 0) + me;
    send(u.ws, { t: 'roomEnd', roomId: r.id, reason, me, op,
                 opName: (users.get(id === r.a.id ? r.b.id : r.a.id) || {}).name || '对手' });
  }
  rooms.delete(r.id);
}

server.listen(PORT, () => console.log(`✅  http://localhost:${PORT}   health: /health`));
module.exports = { server, wss };
