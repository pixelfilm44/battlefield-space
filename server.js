// BattleField Space — authoritative multiplayer server.
// Serves the client from ./public and runs games over WebSockets.
// The server is the only place that knows every piece, so nobody can peek.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const Rules = require('./public/rules.js');
const { Bot } = require('./ai.js');

const PORT = process.env.PORT || 3000;
const PUB = path.join(__dirname, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
};

const server = http.createServer((req, res) => {
  let p;
  try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { p = '/'; }
  if (p === '/') p = '/index.html';
  const file = path.normalize(path.join(PUB, p));
  if (!file.startsWith(PUB + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server });
const rooms = new Map();

function makeCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s;
  do { s = ''; for (let i = 0; i < 5; i++) s += chars[crypto.randomInt(chars.length)]; } while (rooms.has(s));
  return s;
}
const emptyBoard = () => Array.from({ length: 10 }, () => Array(10).fill(null));

function createRoom() {
  const room = {
    code: makeCode(), players: [null, null], phase: 'waiting', board: emptyBoard(),
    setups: [null, null], turn: 0, firstTurn: 0, history: [[], []], captured: [[], []],
    winner: null, reason: null, lastMove: null, moveNo: 0, rematch: [false, false],
    nextId: 1, idleSince: Date.now(),
  };
  rooms.set(room.code, room);
  return room;
}

function send(ws, msg) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); }

function viewFor(room, seat, event) {
  const revealAll = room.phase === 'over';
  const board = (room.phase === 'play' || room.phase === 'over')
    ? room.board.map(row => row.map(p => {
        if (!p) return null;
        // Enemy ranks are only ever shown during a battle — players must remember them.
        const vis = p.owner === seat || revealAll;
        return { id: p.id, owner: p.owner, type: vis ? p.type : null };
      }))
    : null;
  return {
    t: 'state', code: room.code, seat, phase: room.phase, turn: room.turn, moveNo: room.moveNo,
    players: room.players.map(pl => pl ? { name: pl.name, connected: !!pl.ws || !!pl.bot, ready: pl.ready, bot: !!pl.bot } : null),
    board, captured: room.captured, winner: room.winner, reason: room.reason,
    lastMove: room.lastMove, rematch: room.rematch,
    event: event ? filterEvent(event, seat) : null,
  };
}

// House rule: a winning attacker never reveals its rank to the defender.
function filterEvent(ev, seat) {
  if (ev.kind !== 'battle') return ev;
  const e = JSON.parse(JSON.stringify(ev));
  if (ev.winner === 'attacker' && ev.attacker.owner !== seat) {
    e.attacker.type = null;
    delete e.tie;
    delete e.spyStrike;
  }
  return e;
}

function broadcast(room, event) {
  room.players.forEach((pl, i) => { if (pl) send(pl.ws, viewFor(room, i, event)); });
  if (room.bot) botTurn(room, event);
}

// ---------- computer opponent ----------
function botTurn(room, event) {
  const bot = room.bot, seat = bot.seat;
  if (event) {
    const seen = filterEvent(event, seat);
    bot.observe(seen, room.moveNo);
    const line = bot.react(seen);
    if (line) setTimeout(() => room.players.forEach(pl => pl && send(pl.ws, { t: 'chat', seat, name: bot.name, text: line })), 2600);
  }
  if (room.phase !== 'play' || room.turn !== seat || room.botTimer) return;
  // wait for the human's screen to finish the previous animation
  const delay = process.env.AI_FAST ? 0 : event && event.kind === 'battle' ? 3200 : 900;
  room.botTimer = setTimeout(() => {
    room.botTimer = null;
    if (room.phase !== 'play' || room.turn !== seat) return;
    const mv = bot.chooseMove(viewFor(room, seat), (id, from, to) => violatesTwoSquare(room.history[seat], id, from, to));
    if (mv) handleMove(room, seat, mv, e => console.error('AI move rejected:', e));
  }, delay);
}

function prepareBot(room) {
  room.bot.reset();
  room.setups[room.bot.seat] = room.bot.setup();
  room.players[room.bot.seat].ready = true;
}

function startGame(room) {
  room.board = emptyBoard();
  for (let seat = 0; seat < 2; seat++) {
    for (const { r, c, type } of room.setups[seat]) {
      room.board[r][c] = { id: room.nextId++, owner: seat, type };
    }
  }
  room.phase = 'play';
  room.turn = room.firstTurn;
  room.history = [[], []];
  room.captured = [[], []];
  room.moveNo = 0;
  room.lastMove = null;
}

function endGame(room, winner, reason) {
  room.phase = 'over';
  room.winner = winner;
  room.reason = reason;
  room.rematch = [false, false];
  if (room.bot) room.rematch[room.bot.seat] = true; // the computer is always up for another round
}

function validSetup(seat, pieces) {
  if (!Array.isArray(pieces) || pieces.length !== 40) return false;
  const rows = Rules.setupRows(seat);
  const seen = new Set();
  const need = {};
  for (const t of Rules.fullSet()) need[t] = (need[t] || 0) + 1;
  for (const p of pieces) {
    if (!p || !Number.isInteger(p.r) || !Number.isInteger(p.c)) return false;
    if (!rows.includes(p.r) || p.c < 0 || p.c > 9) return false;
    const k = p.r * 10 + p.c;
    if (seen.has(k)) return false;
    seen.add(k);
    if (!need[p.type]) return false;
    need[p.type]--;
  }
  return Object.values(need).every(n => n === 0);
}

const same = (a, b) => a[0] === b[0] && a[1] === b[1];

// Two-square rule: no shuttling the same unit between two squares more than 3 times in a row.
function violatesTwoSquare(h, id, from, to) {
  if (h.length < 3) return false;
  const [m1, m2, m3] = h.slice(-3);
  return m1.id === id && m2.id === id && m3.id === id &&
    same(m1.from, m3.from) && same(m1.to, m3.to) && same(m2.from, m1.to) && same(m2.to, m1.from) &&
    same(from, m3.to) && same(to, m3.from);
}

function handleMove(room, seat, msg, err) {
  if (room.phase !== 'play') return err('The battle has not started.');
  if (room.turn !== seat) return err('Not your turn.');
  const from = msg.from, to = msg.to;
  if (!Array.isArray(from) || !Array.isArray(to) || ![...from, ...to].every(Number.isInteger)) return err('Bad move.');
  const [fr, fc] = from, [tr, tc] = to;
  if (!Rules.inBounds(fr, fc) || !Rules.inBounds(tr, tc)) return err('Bad move.');
  const p = room.board[fr][fc];
  if (!p || p.owner !== seat) return err('That is not your unit.');
  if (!Rules.legalTargets(room.board, fr, fc).some(t => t[0] === tr && t[1] === tc)) return err('Illegal move.');

  const h = room.history[seat];
  if (violatesTwoSquare(h, p.id, from, to)) {
    return err('Two-square rule: you cannot shuttle the same unit back and forth more than 3 times.');
  }
  h.push({ id: p.id, from: [fr, fc], to: [tr, tc] });
  if (h.length > 6) h.shift();

  const dist = Math.abs(tr - fr) + Math.abs(tc - fc);

  const d = room.board[tr][tc];
  let event;
  if (!d) {
    room.board[tr][tc] = p; room.board[fr][fc] = null;
    event = { kind: 'move', id: p.id, owner: seat, from, to, dash: p.type === 'scout' && dist > 1 };
  } else {
    const res = Rules.battle(p.type, d.type);
    event = {
      kind: 'battle', from, to,
      attacker: { id: p.id, owner: seat, type: p.type },
      defender: { id: d.id, owner: d.owner, type: d.type },
      winner: res.winner, tie: !!res.tie, defused: !!res.defused, bombed: !!res.bombed,
      flag: !!res.flag, spyStrike: !!res.spyStrike,
    };
    if (res.winner === 'attacker') {
      room.board[tr][tc] = p; room.board[fr][fc] = null;
      room.captured[d.owner].push(d.type);
    } else {
      room.board[fr][fc] = null;
      room.captured[seat].push(p.type);
    }
  }
  room.lastMove = { from, to };
  room.moveNo++;
  room.turn = 1 - seat;

  // Victory checks
  const b = room.board;
  if (event.flag) endGame(room, seat, 'flag');
  else {
    const fort0 = Rules.flagFortified(b, 0) && Rules.countType(b, 1, 'miner') === 0;
    const fort1 = Rules.flagFortified(b, 1) && Rules.countType(b, 0, 'miner') === 0;
    if (fort0 && fort1) endGame(room, -1, 'fortress-draw');
    else if (fort0) endGame(room, 0, 'fortress');
    else if (fort1) endGame(room, 1, 'fortress');
    else if (!Rules.hasLegalMove(b, 1 - seat)) {
      if (!Rules.hasLegalMove(b, seat)) endGame(room, -1, 'stalemate');
      else endGame(room, seat, 'nomoves');
    }
  }
  broadcast(room, event);
}

wss.on('connection', ws => {
  let room = null, seat = -1;
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  const err = msg => send(ws, { t: 'error', msg });

  ws.on('message', raw => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg.t !== 'string') return;
    const name = String(msg.name || 'Commander').replace(/[<>]/g, '').slice(0, 20).trim() || 'Commander';

    if (msg.t === 'create') {
      room = createRoom();
      seat = 0;
      const token = crypto.randomUUID();
      room.players[0] = { name, token, ws, ready: false };
      if (['easy', 'normal', 'hard'].includes(msg.ai)) {
        room.bot = new Bot(1, msg.ai);
        room.players[1] = { name: room.bot.name, token: null, ws: null, ready: true, bot: true };
        prepareBot(room);
        room.phase = 'setup';
      }
      send(ws, { t: 'joined', code: room.code, seat, token });
      return broadcast(room);
    }

    if (msg.t === 'join') {
      const r = rooms.get(String(msg.code || '').toUpperCase().trim());
      if (!r) return send(ws, { t: 'error', msg: 'Room not found.', fatal: true });
      let s = r.players.findIndex(pl => pl && msg.token && pl.token === msg.token);
      if (s >= 0) {
        if (r.players[s].ws && r.players[s].ws !== ws) try { r.players[s].ws.close(); } catch {}
        r.players[s].ws = ws; // rejoin keeps the original callsign
      } else {
        s = r.players.findIndex(pl => !pl);
        if (s < 0) return send(ws, { t: 'error', msg: 'That room is full.', fatal: true });
        r.players[s] = { name, token: crypto.randomUUID(), ws, ready: false };
      }
      room = r; seat = s;
      if (room.phase === 'waiting' && room.players[0] && room.players[1]) room.phase = 'setup';
      send(ws, { t: 'joined', code: room.code, seat, token: room.players[seat].token });
      return broadcast(room);
    }

    if (!room || seat < 0) return;
    const me = room.players[seat];

    switch (msg.t) {
      case 'setup': {
        if (room.phase !== 'setup' && room.phase !== 'waiting') return err('Deployment is closed.');
        if (!validSetup(seat, msg.pieces)) return err('Invalid deployment.');
        room.setups[seat] = msg.pieces.map(p => ({ r: p.r, c: p.c, type: p.type }));
        me.ready = true;
        if (room.phase === 'setup' && room.players.every(pl => pl && pl.ready)) startGame(room);
        return broadcast(room);
      }
      case 'unready': {
        if (room.phase !== 'setup' && room.phase !== 'waiting') return;
        me.ready = false;
        return broadcast(room);
      }
      case 'move': return handleMove(room, seat, msg, err);
      case 'resign': {
        if (room.phase !== 'play') return;
        endGame(room, 1 - seat, 'resign');
        return broadcast(room);
      }
      case 'rematch': {
        if (room.phase !== 'over') return;
        room.rematch[seat] = true;
        if (room.rematch[0] && room.rematch[1]) {
          room.phase = 'setup';
          room.firstTurn = 1 - room.firstTurn; // alternate who strikes first
          room.players.forEach(pl => { if (pl) pl.ready = false; });
          room.winner = null; room.reason = null; room.board = emptyBoard();
          room.lastMove = null; room.captured = [[], []]; room.moveNo = 0;
          if (room.bot) prepareBot(room);
        }
        return broadcast(room);
      }
      case 'chat': {
        const text = String(msg.text || '').slice(0, 200).trim();
        if (!text) return;
        room.players.forEach(pl => pl && send(pl.ws, { t: 'chat', seat, name: me.name, text }));
        return;
      }
    }
  });

  ws.on('close', () => {
    if (room && seat >= 0 && room.players[seat] && room.players[seat].ws === ws) {
      room.players[seat].ws = null;
      if (room.players.every(pl => !pl || !pl.ws)) room.idleSince = Date.now();
      broadcast(room);
    }
  });
});

// Drop dead sockets and abandoned rooms.
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false; ws.ping();
  }
  const now = Date.now();
  for (const [code, r] of rooms) {
    if (r.players.every(pl => !pl || !pl.ws) && now - r.idleSince > 60 * 60 * 1000) rooms.delete(code);
  }
}, 30000);

server.listen(PORT, () => console.log(`BattleField Space running on http://localhost:${PORT}`));
