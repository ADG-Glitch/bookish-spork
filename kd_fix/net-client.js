/* ================= 狂点榜 · 联机适配层 =================
 * 把假的「在线/邀请/1V1」换成真实服务器数据。
 * 用法: 在你原 HTML 的 </body> 前引入本文件, 并把 SERVER 改成你的地址。
 * 服务器没开时自动回退到原来的本地模式, 游戏照常能玩。
 */
(function () {
  'use strict';
  const SERVER = location.hostname === 'localhost' || location.hostname === '127.0.0.1'
    ? 'ws://' + location.host
    : 'wss://' + location.host;          // ← 部署后改成 'wss://你的域名'

  let ws = null, ready = false, reconnect = 0;
  let myId = null, myName = null;
  let online = [], friends = [], invites = [];
  let room = null;                        // {id,diff,time,left,me,op,opName}
  const listeners = {};
  const on = (k, f) => (listeners[k] = listeners[k] || []).push(f);
  const emit = (k, d) => (listeners[k] || []).forEach(f => f(d));

  function connect() {
    try { ws = new WebSocket(SERVER); } catch (e) { return schedule(); }
    ws.onopen = () => {
      ready = true; reconnect = 0;
      send({ t: 'hello', name: myName || (typeof LS !== 'undefined' && LS.get('nick')) || '' });
      emit('status', true);
    };
    ws.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch { return; } dispatch(m); };
    ws.onclose = () => { ready = false; ws = null; emit('status', false); schedule(); };
    ws.onerror = () => { try { ws.close(); } catch {} };
  }
  function schedule() {
    if (reconnect > 8) return;
    reconnect++;
    setTimeout(connect, Math.min(30000, 1000 * Math.pow(1.8, reconnect)));
  }
  function send(o) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); }

  function dispatch(m) {
    switch (m.t) {
      case 'ready':
        myId = m.id; myName = m.name;
        if (m.first) {                       // 只有首次(登录后)才重置本地列表
          online = m.online || []; friends = m.friends || []; invites = m.invites || [];
          if (typeof LS !== 'undefined' && !LS.get('nick')) LS.set('nick', m.name);
          emit('online', online); emit('friends', friends); emit('invites', invites);
        }
        emit('me', { id: m.id, name: m.name });
        break;
      case 'online': online = m.list || []; emit('online', online);
        friends = friends.map(f => { const o = online.find(x => x.id === f.id); return o ? { ...f, name: o.name, online: true } : f; });
        emit('friends', friends); break;
      case 'friends': friends = m.list || []; emit('friends', friends); break;   // 增量: 不再触发 ready
      case 'myInvites': invites = m.list || []; emit('invites', invites); break;
      case 'invited': invites.push(m.invite); emit('invites', invites);
        emit('toast', `${m.invite.fromName} 邀请你 1V1`); break;
      case 'inviteResult': emit('toast', m.msg); emit('inviteResult', m); break;
      case 'matched':
        room = { id: m.roomId, diff: m.diff, time: m.time, left: m.time, me: 0, op: 0, opName: m.opponent, myId: m.myId };
        emit('matched', room); break;
      case 'roomState':
        if (!room || room.id !== m.roomId) return;
        room.me = m.me; room.op = m.op; room.left = m.left; room.opName = m.opName || room.opName;
        emit('roomState', room); break;
      case 'roomEnd':
        emit('roomEnd', m); room = null; break;
    }
  }

  /* ---------- 对外 API ---------- */
  const Net = {
    on, get ready() { return ready; },
    get online() { return online; },
    get friends() { return friends; },
    get invites() { return invites; },
    get room() { return room; },
    get myId() { return myId; },
    get myName() { return myName; },
    connect,
    rename(n) { myName = n; send({ t: 'hello', name: n }); },
    addFriend(n) { send({ t: 'addFriend', name: n }); },
    invite(id, diff, time) { send({ t: 'invite', toId: id, diff, time }); },
    reply(id, ok) { send({ t: 'reply', inviteId: id, ok }); invites = invites.filter(i => i.id !== id); emit('invites', invites); },
    tap(n) { if (room) send({ t: 'tap', roomId: room.id, n: n || 1 }); },
    quit() { if (room) { send({ t: 'quit', roomId: room.id }); room = null; } },
    ping() { send({ t: 'ping' }); }
  };
  window.Net = Net;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', connect);
  else connect();
  setInterval(() => Net.ping(), 25000);
})();
