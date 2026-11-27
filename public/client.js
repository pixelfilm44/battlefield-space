// BattleField Space — browser client.
(() => {
  const $ = s => document.querySelector(s);
  const R = window.Rules;
  const P = R.PIECES;
  const COLOR_ME = '#00f0ff', COLOR_EN = '#ff2bd6';
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  };
  // Seat tokens live per tab, so two tabs in one browser can be two different players.
  const tok = {
    get(code) { try { return sessionStorage.getItem('bfs_tok_' + code); } catch { return null; } },
    set(code, v) { try { sessionStorage.setItem('bfs_tok_' + code, v); } catch {} },
  };

  const S = {
    ws: null, code: null, seat: null, view: null, pending: null,
    setup: null, setupSel: null, selected: null, targets: [],
    queue: [], busy: false, lastTurnSeen: null, overShown: false,
    peek: new Map(), // enemy piece id -> { type, start }: rank briefly shown after it survives your attack
  };

  // Board coordinates <-> display coordinates (each player sees their own side at the bottom).
  const flip = (r, c) => (S.seat === 1 ? [9 - r, 9 - c] : [r, c]);
  const PEEK_MS = 4000; // ~3 s fully visible, then a 1 s fade
  function startPeek(id, type) {
    S.peek.set(id, { type, start: Date.now() });
    setTimeout(() => {
      const pk = S.peek.get(id);
      if (pk && Date.now() - pk.start >= PEEK_MS) { S.peek.delete(id); if (S.view) renderBoard(); }
    }, PEEK_MS + 50);
  }
  const colorFor = owner => (owner === S.seat ? COLOR_ME : COLOR_EN);
  const pieceName = t => (t ? `${P[t].name}${P[t].rank ? ' (' + P[t].label + ')' : ''}` : 'concealed unit');

  // ---------------- networking ----------------
  function send(msg) {
    if (S.ws && S.ws.readyState === 1) S.ws.send(JSON.stringify(msg));
    else { S.pending = msg; connect(); }
  }
  function connect() {
    if (S.ws && (S.ws.readyState === 0 || S.ws.readyState === 1)) return;
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`);
    S.ws = ws;
    ws.onopen = () => { if (S.pending) { ws.send(JSON.stringify(S.pending)); S.pending = null; } };
    ws.onmessage = e => onMessage(JSON.parse(e.data));
    ws.onclose = () => {
      if (S.ws !== ws) return;
      S.ws = null;
      if (S.code) {
        setTag('#myName', 'Reconnecting…');
        setTimeout(() => { if (!S.ws) send({ t: 'join', code: S.code, name: myName(), token: tok.get(S.code) }); }, 1500);
      }
    };
  }

  function onMessage(m) {
    if (m.t === 'joined') {
      S.code = m.code; S.seat = m.seat;
      tok.set(m.code, m.token);
      const url = new URL(location.href); url.searchParams.set('room', m.code);
      history.replaceState(null, '', url);
      $('#roomCode').textContent = m.code;
      $('#lobby').classList.add('hidden'); $('#game').classList.remove('hidden');
      requestAnimationFrame(() => FX.resize());
    } else if (m.t === 'state') {
      S.queue.push(m); pump();
    } else if (m.t === 'error') {
      toast(m.msg);
      if (m.fatal) { S.code = null; $('#game').classList.add('hidden'); $('#lobby').classList.remove('hidden'); }
      if (S.view) renderBoard();
    } else if (m.t === 'chat') {
      addChat(m.seat === S.seat ? 'me' : 'en', m.name, m.text);
      if (m.seat !== S.seat) Sound.tick();
    }
  }

  async function pump() {
    if (S.busy) return;
    S.busy = true;
    try {
      while (S.queue.length) {
        const st = S.queue.shift();
        const prev = S.view;
        let after = null;
        if (st.event && prev && prev.phase === 'play' && prev.board) {
          // Background tabs don't run animation frames, so skip the show and just log it.
          if (document.hidden) { if (st.event.kind === 'battle') addLog(...describe(st.event)); }
          else after = await playEvent(st.event);
        }
        apply(st);
        if (after) after();
      }
    } catch (e) { console.error(e); }
    S.busy = false;
  }

  function apply(st) {
    const prevPhase = S.view && S.view.phase;
    S.view = st;
    if (!S.setup) S.setup = loadSetup() || randomSetup(false);
    if (st.phase !== 'play') { S.selected = null; S.targets = []; }
    if (st.phase === 'play' && prevPhase !== 'play') {
      S.log = []; $('#log').innerHTML = '';
      addLog(st.turn === S.seat ? 'Battle begins — you strike first.' : 'Battle begins — the enemy strikes first.', 'big');
    }
    if (st.phase !== 'over') { S.overShown = false; $('#overModal').classList.add('hidden'); }
    render();
    if (st.phase === 'play' && st.turn === S.seat && S.lastTurnSeen !== st.moveNo) {
      S.lastTurnSeen = st.moveNo;
      if (st.moveNo > 0) Sound.turn();
    }
    document.title = st.phase === 'play' && st.turn === S.seat ? '▶ Your move — BattleField Space' : 'BattleField Space';
    if (st.phase === 'over' && !S.overShown) { S.overShown = true; showGameOver(prevPhase === 'play'); }
  }

  // ---------------- setup helpers ----------------
  // S.setup: 40 piece types, index i -> display row 6 + floor(i/10) (row 6 = front line), column i%10
  function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  function randomSetup(fortress) {
    const slots = Array(40).fill(null);
    const rest = R.fullSet();
    const take = t => rest.splice(rest.indexOf(t), 1);
    const col = Math.floor(Math.random() * 10);
    slots[30 + col] = 'flag'; take('flag');
    if (fortress) {
      for (const i of [30 + col - 1, 30 + col + 1, 20 + col]) {
        if (i === 30 + col - 1 && col === 0) continue;
        if (i === 30 + col + 1 && col === 9) continue;
        slots[i] = 'bomb'; take('bomb');
      }
    }
    shuffle(rest);
    for (let i = 0; i < 40; i++) if (!slots[i]) slots[i] = rest.pop();
    return slots;
  }
  // A layout may be partial (null = empty square) but never has more of a type than allowed.
  function validLocal(a) {
    if (!Array.isArray(a) || a.length !== 40) return false;
    const left = {};
    for (const t of R.ORDER) left[t] = P[t].count;
    for (const t of a) { if (t === null) continue; if (!(t in left) || --left[t] < 0) return false; }
    return true;
  }
  function trayCounts() {
    const left = {};
    for (const t of R.ORDER) left[t] = P[t].count;
    for (const t of S.setup) if (t) left[t]--;
    return left;
  }
  const unplaced = () => S.setup.filter(t => !t).length;
  function fillRest() {
    const left = trayCounts(), bag = [];
    for (const t of R.ORDER) for (let k = 0; k < left[t]; k++) bag.push(t);
    shuffle(bag);
    for (let i = 0; i < 40; i++) if (!S.setup[i]) S.setup[i] = bag.pop();
  }
  function loadSetup() { try { const a = JSON.parse(store.get('bfs_setup')); return validLocal(a) ? a : null; } catch { return null; } }
  function saveSetup() { store.set('bfs_setup', JSON.stringify(S.setup)); }
  const myReady = () => !!(S.view && S.view.players[S.seat] && S.view.players[S.seat].ready);
  const inSetup = () => S.view && (S.view.phase === 'setup' || S.view.phase === 'waiting');

  // ---------------- rendering ----------------
  function render() { renderBoard(); renderSide(); }

  function pieceEl(p, opts = {}) {
    const el = document.createElement('div');
    const mine = p.owner === S.seat;
    el.className = 'piece ' + (mine ? 'mine' : 'enemy');
    if (p.id) el.dataset.id = p.id;
    if (p.type) {
      el.classList.add('t-' + p.type);
      el.innerHTML = `<span class="rk">${P[p.type].label}</span><span class="nm">${P[p.type].name}</span>`;
    } else {
      el.classList.add('hidden-rank');
      el.innerHTML = '<span class="rk">◈</span>';
      // Just survived one of our attacks: show its rank for a moment, then fade back to hidden.
      const pk = p.id && S.peek.get(p.id);
      if (pk && S.view.phase === 'play') {
        const elapsed = Date.now() - pk.start;
        if (elapsed < PEEK_MS) {
          el.classList.add('peeking', 't-' + pk.type);
          el.style.setProperty('--peek-delay', -elapsed + 'ms');
          el.style.setProperty('--peek-ms', PEEK_MS + 'ms');
          el.insertAdjacentHTML('beforeend', `<span class="peek-face"><span class="rk">${P[pk.type].label}</span><span class="nm">${P[pk.type].name}</span></span>`);
        }
      }
    }
    if (opts.ghost) el.classList.add('ghost');
    return el;
  }

  function renderBoard() {
    const v = S.view; if (!v) return;
    const board = $('#board');
    board.innerHTML = '';
    const setupMode = inSetup();
    board.classList.toggle('setup-mode', setupMode && !myReady());
    const enemySeat = 1 - S.seat;
    const enemyReady = v.players[enemySeat] && v.players[enemySeat].ready;
    const last = v.lastMove ? [v.lastMove.from, v.lastMove.to].map(([r, c]) => flip(r, c).join()) : [];
    const sel = S.selected ? flip(...S.selected).join() : null;
    const tg = new Set(S.targets.map(([r, c]) => flip(r, c).join()));

    for (let dr = 0; dr < 10; dr++) for (let dc = 0; dc < 10; dc++) {
      const [r, c] = flip(dr, dc);
      const cell = document.createElement('div');
      cell.className = 'cell';
      cell.dataset.dr = dr; cell.dataset.dc = dc;
      if (setupMode) { if (dr >= 6) cell.classList.add('zone-me'); else if (dr <= 3) cell.classList.add('zone-enemy'); }
      if (last.includes(dr + ',' + dc)) cell.classList.add('last');
      let piece = null;
      if (setupMode) {
        if (dr >= 6 && S.setup[(dr - 6) * 10 + dc]) piece = pieceEl({ owner: S.seat, type: S.setup[(dr - 6) * 10 + dc] });
        else if (dr <= 3 && enemyReady) piece = pieceEl({ owner: enemySeat, type: null }, { ghost: true });
        if (piece && dr >= 6 && S.setupSel && S.setupSel.kind === 'board' && S.setupSel.i === (dr - 6) * 10 + dc) piece.classList.add('selected');
        if (dr >= 6 && S.setupSel && S.setupSel.kind === 'tray' && !myReady()) cell.classList.add('drop-hint');
      } else if (v.board && v.board[r][c]) {
        const p = v.board[r][c];
        piece = pieceEl(p);
        if (v.phase === 'play' && p.owner === S.seat && v.turn === S.seat && R.isMovable(p.type)) piece.classList.add('can-move');
        if (sel === dr + ',' + dc) piece.classList.add('selected');
      }
      if (tg.has(dr + ',' + dc)) {
        cell.classList.add('target');
        if (v.board && v.board[r][c]) cell.classList.add('attack');
      }
      if (piece) cell.appendChild(piece);
      board.appendChild(cell);
    }
  }

  function setTag(sel, text, cls = {}) {
    const el = $(sel); el.textContent = text;
    const tag = el.parentElement;
    for (const k of ['offline', 'active']) tag.classList.toggle(k, !!cls[k]);
  }

  function renderSide() {
    const v = S.view;
    const me = v.players[S.seat], en = v.players[1 - S.seat];
    const vsBot = !!(en && en.bot);
    $('#copyBtn').classList.toggle('hidden', vsBot);
    $('#enemyName').parentElement.classList.toggle('bot', vsBot);
    setTag('#myName', `${me ? me.name : 'You'} (you)`, { offline: me && !me.connected, active: v.phase === 'play' && v.turn === S.seat });
    setTag('#enemyName', en ? en.name + (en.connected ? '' : ' — disconnected') : 'Waiting for opponent…',
      { offline: !en || !en.connected, active: v.phase === 'play' && v.turn !== S.seat });

    const st = $('#status'); st.className = 'status card';
    let html = '';
    if (v.phase === 'waiting') html = `AWAITING OPPONENT<small>Send your friend the invite link or room code <b>${v.code}</b>. You can deploy while you wait.</small>`;
    else if (v.phase === 'setup') {
      html = myReady()
        ? `DEPLOYED<small>${en && en.ready ? 'Launching…' : 'Waiting for the enemy to finish deploying…'}</small>`
        : `DEPLOY YOUR FORCES<small>${en && en.ready ? 'The enemy is ready and waiting on you.' : 'The enemy is deploying too.'}</small>`;
    } else if (v.phase === 'play') {
      if (v.turn === S.seat) { st.classList.add('my-turn'); html = 'YOUR MOVE<small>Select a glowing unit, then a highlighted square.</small>'; }
      else { st.classList.add('their-turn'); html = 'ENEMY MOVE<small>Stand by…</small>'; }
    } else if (v.phase === 'over') html = `${v.winner === -1 ? 'DRAW' : v.winner === S.seat ? 'VICTORY' : 'DEFEAT'}<small>${reasonText(v)}</small>`;
    st.innerHTML = html;

    const setupVis = inSetup();
    $('#setupPanel').classList.toggle('hidden', !setupVis);
    if (setupVis) {
      const ready = myReady();
      for (const b of document.querySelectorAll('#setupPanel .btn:not(#readyBtn)')) b.disabled = ready;
      const missing = unplaced();
      $('#readyBtn').textContent = ready ? 'Edit deployment' : missing ? `Place ${missing} more unit${missing > 1 ? 's' : ''}` : 'Ready for battle';
      $('#readyBtn').disabled = !ready && missing > 0;
      $('#readyBtn').classList.toggle('primary', !ready);
      renderTray(ready);
    }
    $('#forcesPanel').classList.toggle('hidden', !(v.phase === 'play' || v.phase === 'over'));
    if (v.phase === 'play' || v.phase === 'over') {
      $('#enemyForces').innerHTML = forcesHtml(1 - S.seat);
      $('#myForces').innerHTML = forcesHtml(S.seat);
    }
    $('#resignBtn').classList.toggle('hidden', v.phase !== 'play');
    $('#rematchBtn').disabled = v.phase === 'over' && v.rematch && v.rematch[S.seat];
    if (v.phase === 'over') {
      const theirs = v.rematch && v.rematch[1 - S.seat], mine = v.rematch && v.rematch[S.seat];
      $('#rematchBtn').textContent = vsBot ? 'Play again' : mine ? 'Waiting for opponent…' : theirs ? 'Accept rematch' : 'Rematch';
    }
  }

  function forcesHtml(owner) {
    const lost = S.view.captured[owner] || [];
    return R.ORDER.map(t => {
      const left = P[t].count - lost.filter(x => x === t).length;
      // Miners matter for the Fortress rule, so flag them when they run low.
      const cls = (left === 0 ? ' zero' : '') + (t === 'miner' && left <= 1 ? ' warn' : '');
      return `<div class="chip${cls}" title="${P[t].name}"><b>${P[t].label}</b><span>×${left}</span></div>`;
    }).join('');
  }

  function reasonText(v) {
    const winName = v.winner >= 0 && v.players[v.winner] ? v.players[v.winner].name : '';
    const you = v.winner === S.seat;
    switch (v.reason) {
      case 'flag': return you ? 'You captured the enemy flag!' : 'Your flag was captured.';
      case 'fortress': return you
        ? 'Your flag is sealed behind bombs and the enemy has no miners left. Fortress victory!'
        : `${winName}'s flag is sealed behind bombs and you have no miners left to breach it.`;
      case 'nomoves': return you ? 'The enemy has no units left that can move.' : 'You have no units left that can move.';
      case 'resign': return you ? 'The enemy surrendered.' : 'You surrendered.';
      case 'fortress-draw': return 'Both flags are sealed behind bombs and neither side has miners left.';
      case 'stalemate': return 'Neither side can move.';
      default: return '';
    }
  }

  function showGameOver(animated) {
    const v = S.view;
    const t = $('#overTitle');
    if (v.winner === -1) { t.textContent = 'DRAW'; t.className = 'draw'; }
    else if (v.winner === S.seat) { t.textContent = 'VICTORY'; t.className = 'win'; }
    else { t.textContent = 'DEFEAT'; t.className = 'lose'; }
    $('#overReason').textContent = reasonText(v);
    const delay = animated ? 900 : 0;
    setTimeout(() => {
      $('#overModal').classList.remove('hidden');
      if (v.winner === S.seat) { Sound.win(); FX.fireworks(3.5, [COLOR_ME, '#ffe14d', '#ffffff', COLOR_EN]); }
      else if (v.winner !== -1) Sound.lose();
    }, delay);
    addLog(reasonText(v), 'big');
  }

  // ---------------- log / chat / toast ----------------
  function addLog(text, cls = '') {
    const d = document.createElement('div');
    d.className = cls; d.textContent = text;
    $('#log').prepend(d);
  }
  function addChat(who, name, text) {
    const d = document.createElement('div');
    if (who === 'sys') { d.className = 'sys'; d.textContent = text; }
    else { const b = document.createElement('b'); b.className = who; b.textContent = name + ': '; d.append(b, document.createTextNode(text)); }
    const box = $('#chat'); box.append(d); box.scrollTop = box.scrollHeight;
  }
  let toastT;
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.add('hidden'), 3200);
  }

  function describe(ev) {
    const a = ev.attacker, d = ev.defender, mineA = a.owner === S.seat;
    if (ev.flag) return [mineA ? 'You captured the enemy Flag!' : 'The enemy captured your Flag!', 'big'];
    if (ev.defused) return [mineA ? 'Your Miner defused an enemy Bomb.' : 'An enemy Miner defused one of your Bombs.', mineA ? 'good' : 'bad'];
    if (ev.bombed) return [mineA ? `Your ${pieceName(a.type)} hit a Bomb and was destroyed.` : `An enemy ${pieceName(a.type)} hit your Bomb and was destroyed.`, mineA ? 'bad' : 'good'];
    if (ev.winner === 'attacker') {
      if (mineA) return [`Your ${pieceName(a.type)} destroyed an enemy ${pieceName(d.type)}${ev.spyStrike ? ' — assassination!' : ev.tie ? ' (equal rank)' : ''}. Your rank stays hidden.`, 'good'];
      return [a.type
        ? `An enemy ${pieceName(a.type)} destroyed your ${pieceName(d.type)}${ev.spyStrike ? ' — assassinated by the Spy!' : '.'}`
        : `A concealed enemy unit destroyed your ${pieceName(d.type)}. Its rank was not revealed.`, 'bad'];
    }
    return [mineA ? `Your ${pieceName(a.type)} was destroyed by an enemy ${pieceName(d.type)}.` : `Your ${pieceName(d.type)} destroyed an attacking ${pieceName(a.type)}.`, mineA ? 'bad' : 'good'];
  }

  // ---------------- animations ----------------
  const cellAt = (r, c) => { const [dr, dc] = flip(r, c); return $('#board').children[dr * 10 + dc]; };
  function centerOf(el) {
    const w = $('#boardWrap').getBoundingClientRect(), r = el.getBoundingClientRect();
    return { x: r.left - w.left + r.width / 2, y: r.top - w.top + r.height / 2 };
  }
  function flipFrom(id, oldRect, duration = 220) {
    if (!oldRect) return;
    const el = document.querySelector(`.piece[data-id="${id}"]`);
    if (!el) return;
    const nr = el.getBoundingClientRect();
    el.style.transition = 'none';
    el.style.transform = `translate(${oldRect.left - nr.left}px, ${oldRect.top - nr.top}px)`;
    el.style.zIndex = 5;
    el.getBoundingClientRect();
    el.style.transition = `transform ${duration}ms cubic-bezier(.2,.8,.3,1)`;
    el.style.transform = '';
    setTimeout(() => { el.style.zIndex = ''; el.style.transition = ''; }, duration + 20);
  }
  function faceUp(el, type) {
    if (!el || !type || !el.classList.contains('hidden-rank')) return;
    el.classList.remove('hidden-rank'); el.classList.add('t-' + type, 'reveal-flash');
    el.innerHTML = `<span class="rk">${P[type].label}</span><span class="nm">${P[type].name}</span>`;
  }
  function showBanner(ev) {
    const side = x => `<span class="${x.owner === S.seat ? 'c-me' : 'c-en'}">${x.type ? P[x.type].name.toUpperCase() + (P[x.type].rank ? ' ' + P[x.type].label : '') : '? ? ?'}</span>`;
    const b = $('#banner');
    b.innerHTML = `<div class="vs">${side(ev.attacker)}<span class="x">⚔</span>${side(ev.defender)}</div><div class="res"></div>`;
    b.classList.remove('hidden');
    b.style.animation = 'none'; b.offsetHeight; b.style.animation = '';
  }
  const bannerResult = text => { $('#banner .res').textContent = text; };

  async function playEvent(ev) {
    S.selected = null; S.targets = [];
    if (ev.kind === 'move') {
      const el = document.querySelector(`.piece[data-id="${ev.id}"]`);
      const rect = el && el.getBoundingClientRect();
      Sound.move(ev.dash);
      return () => flipFrom(ev.id, rect, ev.dash ? 380 : 220);
    }

    // ---- battle ----
    const fromCell = cellAt(...ev.from), toCell = cellAt(...ev.to);
    const aEl = fromCell.querySelector('.piece'), dEl = toCell.querySelector('.piece');
    const A = centerOf(fromCell), D = centerOf(toCell);
    const lunge = { x: (D.x - A.x) * 0.3, y: (D.y - A.y) * 0.3 };
    const A2 = { x: A.x + lunge.x, y: A.y + lunge.y };
    const attackerWins = ev.winner === 'attacker';
    const winOwner = attackerWins ? ev.attacker.owner : ev.defender.owner;
    const loseOwner = attackerWins ? ev.defender.owner : ev.attacker.owner;

    if (aEl) {
      aEl.style.transition = 'transform .22s cubic-bezier(.3,1.6,.6,1)';
      aEl.style.transform = `translate(${lunge.x}px, ${lunge.y}px) scale(1.08)`;
      aEl.style.zIndex = 5;
    }
    Sound.clash();
    faceUp(aEl, ev.attacker.type); faceUp(dEl, ev.defender.type);
    showBanner(ev);
    await sleep(700);

    const winType = attackerWins ? ev.attacker.type : ev.defender.type;
    const loseType = attackerWins ? ev.defender.type : ev.attacker.type;
    const kit = t => FX.ARSENAL[t] || FX.ARSENAL.scout;
    const deathBoom = async (type, at) => {
      const k = kit(type);
      if (k.boom === 'fizzle') Sound.fizzle(); else Sound.boom(k.boomSize);
      FX.shake(6 * k.boomSize);
      await FX.explode(k.boom, at, colorFor(loseOwner));
    };

    if (ev.bombed) {
      bannerResult('DETONATION');
      if (dEl) dEl.classList.add('detonate');
      await sleep(300);
      if (aEl) aEl.classList.add('vanish');
      FX.explode('mega', A2, '#ff8a00'); FX.shake(18);
      await deathBoom(loseType, A2); // the attacker still goes out its own way
    } else if (!attackerWins) {
      // Deflection: the attacker fires its own weapon, the stronger defender's shield
      // bounces the shot straight back, and the attacker is destroyed by its own fire.
      const style = kit(ev.attacker.type).laser;
      bannerResult('DEFLECTED');
      Sound.laser(style);
      await Promise.race([FX.laser(style, A2, D, colorFor(ev.attacker.owner)), sleep(1500)]);
      Sound.deflect();
      FX.shield(D, A2, colorFor(ev.defender.owner));
      if (dEl) dEl.classList.add('shielded');
      await sleep(120);
      await Promise.race([FX.ricochet(D, A2, colorFor(ev.attacker.owner)), sleep(800)]);
      if (aEl) aEl.classList.add('vanish');
      await deathBoom(loseType, A2);
      if (dEl) dEl.classList.remove('shielded');
    } else {
      // A concealed winner fires an unidentifiable shot so its weapon can't give its rank away.
      const style = winType ? kit(winType).laser : 'cloaked';
      const src = attackerWins ? A2 : D, dst = attackerWins ? D : A2;
      Sound.laser(style);
      if (ev.defused) bannerResult('BOMB DEFUSED');
      else if (ev.flag) bannerResult('FLAG CAPTURED');
      else if (ev.tie) bannerResult('EQUAL RANK — ATTACKER HOLDS');
      else if (attackerWins && !ev.attacker.type) bannerResult('ENEMY IDENTITY CONCEALED');
      else if (ev.spyStrike) bannerResult('ASSASSINATION');
      await Promise.race([FX.laser(style, src, dst, colorFor(winOwner)), sleep(1500)]);
      const loser = attackerWins ? dEl : aEl;
      if (loser) loser.classList.add('vanish');
      await deathBoom(loseType, dst);
    }
    $('#banner').classList.add('hidden');
    // An enemy defender that survived our attack (a stronger unit or a bomb) keeps its rank showing briefly.
    if (!attackerWins && ev.attacker.owner === S.seat && ev.defender.type) startPeek(ev.defender.id, ev.defender.type);
    const [text, cls] = describe(ev);
    addLog(text, cls);
    const rect = aEl && aEl.getBoundingClientRect();
    return () => { if (attackerWins) flipFrom(ev.attacker.id, rect, 260); };
  }

  // ---------------- input ----------------
  $('#board').addEventListener('click', e => {
    const cell = e.target.closest('.cell'); if (!cell || !S.view) return;
    const dr = +cell.dataset.dr, dc = +cell.dataset.dc;
    const v = S.view;

    if (inSetup()) {
      if (myReady() || dr < 6 || S.justDragged) return;
      const i = (dr - 6) * 10 + dc, sel = S.setupSel;
      if (!sel) { if (S.setup[i]) S.setupSel = { kind: 'board', i }; }
      else if (sel.kind === 'tray') {
        S.setup[i] = sel.type; // whatever was there goes back to the tray
        if (!trayCounts()[sel.type]) S.setupSel = null;
      } else if (sel.i === i) S.setupSel = null;
      else { [S.setup[i], S.setup[sel.i]] = [S.setup[sel.i], S.setup[i]]; S.setupSel = null; }
      saveSetup(); Sound.tick();
      return render();
    }

    if (v.phase !== 'play' || S.busy || v.turn !== S.seat) return;
    const [r, c] = flip(dr, dc);
    if (S.selected && S.targets.some(t => t[0] === r && t[1] === c)) {
      send({ t: 'move', from: S.selected, to: [r, c] });
      S.selected = null; S.targets = [];
      return renderBoard();
    }
    const p = v.board[r][c];
    if (p && p.owner === S.seat && R.isMovable(p.type) && !(S.selected && S.selected[0] === r && S.selected[1] === c)) {
      S.selected = [r, c]; S.targets = R.legalTargets(v.board, r, c);
      if (!S.targets.length) toast('That unit has nowhere to go.');
      Sound.tick();
    } else { S.selected = null; S.targets = []; }
    renderBoard();
  });

  // ---------------- deployment: tray, drag & drop, saved layouts ----------------
  function renderTray(locked) {
    const left = trayCounts(), sel = S.setupSel;
    $('#tray').innerHTML = R.ORDER.map(t => `<div class="chip piece-chip${left[t] ? '' : ' zero'}${sel && sel.kind === 'tray' && sel.type === t ? ' sel' : ''}${locked ? ' locked' : ''}" data-type="${t}" title="${P[t].name}">` +
      `<b>${P[t].label}</b><span>×${left[t]}</span></div>`).join('');
    $('#tray').classList.toggle('drop-hint', !!(sel && sel.kind === 'board'));
  }
  function setupChanged() { saveSetup(); Sound.tick(); render(); }
  $('#tray').addEventListener('click', e => {
    if (myReady() || S.justDragged) return;
    if (S.setupSel && S.setupSel.kind === 'board') { S.setup[S.setupSel.i] = null; S.setupSel = null; return setupChanged(); }
    const chip = e.target.closest('.chip'); if (!chip) return;
    const t = chip.dataset.type;
    if (!trayCounts()[t]) return;
    S.setupSel = S.setupSel && S.setupSel.kind === 'tray' && S.setupSel.type === t ? null : { kind: 'tray', type: t };
    Sound.tick(); render();
  });
  // Right-click a deployed unit to send it back to the tray.
  $('#board').addEventListener('contextmenu', e => {
    const cell = e.target.closest('.cell');
    if (!cell || !inSetup() || myReady() || +cell.dataset.dr < 6) return;
    e.preventDefault();
    const i = (+cell.dataset.dr - 6) * 10 + +cell.dataset.dc;
    if (S.setup[i]) { S.setup[i] = null; S.setupSel = null; setupChanged(); }
  });

  // Pointer-based drag (works for mouse and touch).
  let drag = null;
  function dragStart(e) {
    if (!inSetup() || myReady() || e.button > 0) return;
    const chip = e.target.closest('#tray .chip');
    const cell = e.target.closest('#board .cell');
    let src = null, el = null;
    if (chip && trayCounts()[chip.dataset.type]) { src = { kind: 'tray', type: chip.dataset.type }; el = chip; }
    else if (cell && +cell.dataset.dr >= 6) {
      const i = (+cell.dataset.dr - 6) * 10 + +cell.dataset.dc;
      if (S.setup[i]) { src = { kind: 'board', i, type: S.setup[i] }; el = cell.querySelector('.piece'); }
    }
    if (!src) return;
    drag = { src, el, x: e.clientX, y: e.clientY, ghost: null, id: e.pointerId };
  }
  function dragMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.ghost) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
      const size = $('#board').children[0].getBoundingClientRect().width;
      const g = pieceEl({ owner: S.seat, type: drag.src.type });
      g.classList.add('drag-ghost');
      g.style.width = g.style.height = size * 0.86 + 'px';
      document.body.appendChild(g);
      drag.ghost = g; drag.size = size;
      if (drag.src.kind === 'board' && drag.el) drag.el.classList.add('ghost');
    }
    e.preventDefault();
    drag.ghost.style.left = e.clientX - drag.size * 0.43 + 'px';
    drag.ghost.style.top = e.clientY - drag.size * 0.43 + 'px';
  }
  function dragEnd(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag; drag = null;
    if (!d.ghost) return; // it was a click
    d.ghost.remove();
    S.justDragged = true; setTimeout(() => { S.justDragged = false; }, 0);
    const under = document.elementFromPoint(e.clientX, e.clientY);
    const cell = under && under.closest('#board .cell');
    S.setupSel = null;
    if (cell && +cell.dataset.dr >= 6) {
      const j = (+cell.dataset.dr - 6) * 10 + +cell.dataset.dc;
      if (d.src.kind === 'tray') S.setup[j] = d.src.type;
      else [S.setup[j], S.setup[d.src.i]] = [S.setup[d.src.i], S.setup[j]];
    } else if (d.src.kind === 'board' && under && under.closest('#tray')) {
      S.setup[d.src.i] = null;
    }
    setupChanged();
  }
  document.addEventListener('pointerdown', dragStart);
  document.addEventListener('pointermove', dragMove, { passive: false });
  document.addEventListener('pointerup', dragEnd);
  document.addEventListener('pointercancel', e => { if (drag && drag.ghost) drag.ghost.remove(); drag = null; render(); });

  $('#clearBtn').onclick = () => { S.setup = Array(40).fill(null); S.setupSel = null; setupChanged(); };
  $('#fillBtn').onclick = () => { fillRest(); S.setupSel = null; setupChanged(); };
  $('#randBtn').onclick = () => { S.setup = randomSetup(false); S.setupSel = null; setupChanged(); };
  $('#fortBtn').onclick = () => { S.setup = randomSetup(true); S.setupSel = null; setupChanged(); };
  $('#slots').innerHTML = ['A', 'B', 'C'].map(k =>
    `<div class="slot"><span>Layout ${k}</span><button class="btn small" data-save="${k}">Save</button><button class="btn small" data-load="${k}">Load</button></div>`).join('');
  $('#slots').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b || myReady()) return;
    if (b.dataset.save) { store.set('bfs_slot_' + b.dataset.save, JSON.stringify(S.setup)); toast(`Layout ${b.dataset.save} saved.`); }
    if (b.dataset.load) {
      let a = null; try { a = JSON.parse(store.get('bfs_slot_' + b.dataset.load)); } catch {}
      if (!validLocal(a)) return toast(`Layout ${b.dataset.load} is empty.`);
      S.setup = a; S.setupSel = null; setupChanged();
    }
  });

  $('#readyBtn').onclick = () => {
    if (myReady()) return send({ t: 'unready' });
    if (unplaced()) return toast('Place all 40 units first.');
    S.setupSel = null; saveSetup();
    const pieces = S.setup.map((type, i) => { const [r, c] = flip(6 + Math.floor(i / 10), i % 10); return { r, c, type }; });
    send({ t: 'setup', pieces });
  };
  $('#resignBtn').onclick = () => { if (confirm('Surrender this battle?')) send({ t: 'resign' }); };
  $('#rematchBtn').onclick = () => send({ t: 'rematch' });
  $('#closeOverBtn').onclick = () => $('#overModal').classList.add('hidden');
  $('#chatForm').onsubmit = e => {
    e.preventDefault();
    const text = $('#chatInput').value.trim();
    if (text) send({ t: 'chat', text });
    $('#chatInput').value = '';
  };
  $('#copyBtn').onclick = async () => {
    const url = `${location.origin}${location.pathname}?room=${S.code}`;
    try { await navigator.clipboard.writeText(url); toast('Invite link copied — send it to your friend.'); }
    catch { prompt('Copy this invite link:', url); }
  };
  const muteLabel = () => { $('#muteBtn').textContent = Sound.muted ? '🔇' : '🔊'; };
  $('#muteBtn').onclick = () => { Sound.toggle(); muteLabel(); };
  muteLabel();
  document.querySelectorAll('.rulesBtn').forEach(b => b.onclick = () => $('#rulesModal').classList.remove('hidden'));
  $('#closeRulesBtn').onclick = () => $('#rulesModal').classList.add('hidden');
  document.querySelectorAll('.modal').forEach(m => m.addEventListener('click', e => { if (e.target === m && m.id === 'rulesModal') m.classList.add('hidden'); }));
  $('#rankTable').innerHTML = R.ORDER.map(t => {
    const notes = {
      marshal: 'Highest rank. Vulnerable only to an attacking Spy (and bombs).', scout: 'Moves any distance in a straight line.',
      miner: 'The only unit that can remove bombs.', spy: 'Defeats the Marshal when the Spy attacks.',
      bomb: 'Immovable. Destroys any attacker except a Miner.', flag: 'Immovable. Lose it and you lose the battle.',
    };
    const k = FX.ARSENAL[t];
    return `<tr><td>${P[t].label}</td><td>${P[t].name} ×${P[t].count}</td><td>${notes[t] || ''}</td><td class="arsenal">${k.weapon}<br><small>${k.death}</small></td></tr>`;
  }).join('');

  // ---------------- lobby ----------------
  const myName = () => ($('#nameInput').value.trim() || 'Commander').slice(0, 20);
  $('#nameInput').value = store.get('bfs_name') || '';
  $('#nameInput').oninput = () => store.set('bfs_name', $('#nameInput').value);
  $('#createBtn').onclick = () => send({ t: 'create', name: myName() });
  let level = store.get('bfs_level') || 'normal';
  const showLevel = () => document.querySelectorAll('#levels .level').forEach(b => b.classList.toggle('on', b.dataset.level === level));
  $('#levels').onclick = e => { const b = e.target.closest('.level'); if (!b) return; level = b.dataset.level; store.set('bfs_level', level); showLevel(); };
  showLevel();
  $('#aiBtn').onclick = () => send({ t: 'create', name: myName(), ai: level });
  const join = () => {
    const code = $('#codeInput').value.trim().toUpperCase();
    if (code.length !== 5) return toast('Enter the 5-character room code.');
    send({ t: 'join', code, name: myName(), token: tok.get(code) });
  };
  $('#joinBtn').onclick = join;
  $('#codeInput').onkeydown = e => { if (e.key === 'Enter') join(); };

  FX.init($('#fx'), $('#boardWrap'));
  new ResizeObserver(() => FX.resize()).observe($('#boardWrap'));

  const roomParam = new URLSearchParams(location.search).get('room');
  if (roomParam) {
    $('#codeInput').value = roomParam.toUpperCase();
    // Rejoin automatically if we've been in this room before (e.g. page refresh).
    if (tok.get(roomParam.toUpperCase())) join();
  }

  // Debug hook for testing effects from the console: BFS.demo()
  window.BFS = {
    rank(t) { const k = FX.ARSENAL[t]; this.demo(k.laser || 'beam', k.boom); },
    deflect(t = 'captain') {
      const a = centerOf($('#board').children[72]), b = centerOf($('#board').children[42]), k = FX.ARSENAL[t];
      Sound.laser(k.laser);
      FX.laser(k.laser, a, b, COLOR_ME).then(async () => { Sound.deflect(); FX.shield(b, a, COLOR_EN); await sleep(120); await FX.ricochet(b, a, COLOR_ME); Sound.boom(k.boomSize); FX.explode(k.boom, a, COLOR_ME); });
    },
    demo(laser, boom) {
      const a = centerOf($('#board').children[72]), b = centerOf($('#board').children[42]);
      const l = laser || FX.pick(FX.LASER_STYLES);
      Sound.laser(l);
      FX.laser(l, a, b, COLOR_ME).then(() => { const x = boom || FX.pick(FX.BOOM_STYLES); Sound.boom(1); FX.shake(6); FX.explode(x, b, COLOR_EN); });
    },
  };
})();
