// Computer opponent. It plays fair: it only sees what a human in its seat would see
// (its own units, plus the ranks shown in battles), and it remembers those ranks
// for a limited time depending on difficulty.
const Rules = require('./public/rules.js');
const P = Rules.PIECES;

const VALUE = {
  flag: 1000, marshal: 100, general: 80, colonel: 60, major: 45, captain: 30,
  lieutenant: 20, sergeant: 12, miner: 26, scout: 8, spy: 45, bomb: 12,
};

const LEVELS = {
  easy:   { label: 'Easy',   noise: 30, memory: 6,        blunder: 0.2,  caution: 0.3 },
  normal: { label: 'Normal', noise: 8,  memory: 24,       blunder: 0.03, caution: 0.7 },
  hard:   { label: 'Hard',   noise: 1.5, memory: Infinity, blunder: 0,   caution: 0.9 },
};

const TAUNTS = {
  win: ['Target neutralized.', 'Was that your best unit?', 'Calculated.', 'Another one for the scrap heap.'],
  lose: ['A lucky shot.', 'Noted. Recalibrating.', 'You will pay for that.', 'Hmm. Unexpected.'],
  bomb: ['Watch your step, Commander.', 'Mines everywhere. I did warn you.'],
};

const pick = a => a[Math.floor(Math.random() * a.length)];
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

class Bot {
  constructor(seat, level) {
    this.seat = seat;
    this.levelKey = LEVELS[level] ? level : 'normal';
    this.level = LEVELS[this.levelKey];
    this.reset();
  }
  get name() { return `AI · ${this.level.label}`; }

  reset() {
    this.known = new Map(); // enemy piece id -> { type, at }
    this.moved = new Set(); // enemy piece ids seen moving (so not bombs/flag)
  }

  // ---------- deployment ----------
  setup() {
    // depth 0 = front line, 3 = back row
    const slots = Array.from({ length: 4 }, () => Array(10).fill(null));
    const pool = Rules.fullSet();
    const take = t => pool.splice(pool.indexOf(t), 1);
    const put = (d, c, t) => { slots[d][c] = t; take(t); };

    const fc = Math.random() < 0.5 ? pick([0, 9]) : Math.floor(Math.random() * 10);
    put(3, fc, 'flag');
    if (Math.random() < 0.8) { // seal the flag (Fortress rule)
      if (fc > 0) put(3, fc - 1, 'bomb');
      if (fc < 9) put(3, fc + 1, 'bomb');
      put(2, fc, 'bomb');
    }
    const empties = depths => shuffle(depths.flatMap(d => slots[d].map((t, c) => (t ? null : [d, c])).filter(Boolean)));
    const placeAll = (type, depths) => {
      const spots = empties(depths);
      while (pool.includes(type) && spots.length) { const [d, c] = spots.pop(); put(d, c, type); }
    };
    // a couple of decoy bombs elsewhere, the rest near the back
    const decoys = empties([1, 2]).slice(0, Math.min(2, pool.filter(t => t === 'bomb').length));
    for (const [d, c] of decoys) put(d, c, 'bomb');
    placeAll('bomb', [2, 3]);
    placeAll('miner', [2, 3]);
    // scouts and a few sergeants on the front line to probe
    for (const [d, c] of empties([0]).slice(0, 4)) put(d, c, 'scout');
    placeAll('spy', [1, 2]);
    const rest = shuffle(pool.slice());
    const spots = empties([0, 1, 2, 3]);
    rest.forEach((t, i) => { const [d, c] = spots[i]; slots[d][c] = t; });

    const rows = Rules.setupRows(this.seat);
    const front = this.seat === 0 ? 6 : 3, dir = this.seat === 0 ? 1 : -1;
    const out = [];
    for (let d = 0; d < 4; d++) for (let c = 0; c < 10; c++) {
      const r = front + dir * d;
      const col = this.seat === 0 ? c : 9 - c;
      if (!rows.includes(r)) throw new Error('bad row');
      out.push({ r, c: col, type: slots[d][c] });
    }
    return out;
  }

  // ---------- memory ----------
  observe(ev, moveNo) {
    if (!ev) return;
    const enemy = x => x.owner !== this.seat;
    if (ev.kind === 'move') {
      if (ev.owner !== this.seat) {
        this.moved.add(ev.id);
        if (ev.dash) this.known.set(ev.id, { type: 'scout', at: moveNo });
      }
      return;
    }
    const a = ev.attacker, d = ev.defender;
    if (enemy(a)) this.moved.add(a.id);
    if (ev.winner === 'attacker') {
      this.known.delete(d.id);
      if (enemy(a) && a.type) this.known.set(a.id, { type: a.type, at: moveNo });
    } else {
      this.known.delete(a.id);
      if (enemy(d)) this.known.set(d.id, { type: d.type, at: moveNo });
    }
  }

  react(ev) {
    if (!ev || ev.kind !== 'battle' || Math.random() > 0.3) return null;
    const mine = ev.attacker.owner === this.seat;
    const iWon = (ev.winner === 'attacker') === mine;
    if (ev.bombed && !mine) return pick(TAUNTS.bomb);
    return pick(iWon ? TAUNTS.win : TAUNTS.lose);
  }

  // ---------- thinking ----------
  // view: the same filtered state a human in this seat receives.
  chooseMove(view, violates) {
    const me = this.seat, foe = 1 - me;
    const b = view.board;
    const moveNo = view.moveNo;

    // What we believe about every enemy unit
    const alive = {};
    for (const t of Rules.ORDER) alive[t] = P[t].count;
    for (const t of view.captured[foe]) alive[t]--;
    const belief = new Map(); // id -> type (remembered)
    for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) {
      const p = b[r][c];
      if (!p || p.owner !== foe) continue;
      const k = this.known.get(p.id);
      if (k && moveNo - k.at <= this.level.memory) belief.set(p.id, k.type);
    }
    const unknown = { ...alive };
    for (const t of belief.values()) unknown[t] = Math.max(0, unknown[t] - 1);

    const dist = p => {
      const t = belief.get(p.id);
      if (t) return [[t, 1]];
      const movedOnly = this.moved.has(p.id);
      const entries = Rules.ORDER.filter(x => unknown[x] > 0 && !(movedOnly && !Rules.isMovable(x)));
      const total = entries.reduce((s, x) => s + unknown[x], 0) || 1;
      return entries.map(x => [x, unknown[x] / total]);
    };
    // chance an enemy unit beats `type` if it attacks it
    const threatFrom = (p, type) => dist(p).reduce((s, [t, pr]) =>
      s + (Rules.isMovable(t) && Rules.battle(t, type).winner === 'attacker' ? pr : 0), 0);
    const threatAt = (r, c, type, ignore) => {
      let worst = 0;
      for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nr = r + dr, nc = c + dc;
        if (!Rules.inBounds(nr, nc)) continue;
        const q = b[nr][nc];
        if (q && q.owner === foe && q !== ignore) worst = Math.max(worst, threatFrom(q, type));
      }
      return worst;
    };
    const forward = me === 0 ? -1 : 1;

    const moves = [];
    for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) {
      const p = b[r][c];
      if (!p || p.owner !== me) continue;
      for (const [tr, tc] of Rules.legalTargets(b, r, c)) {
        if (violates(p.id, [r, c], [tr, tc])) continue;
        moves.push({ p, from: [r, c], to: [tr, tc] });
      }
    }
    if (!moves.length) return null;
    if (Math.random() < this.level.blunder) return pick(moves);

    const L = this.level;
    let best = null, bestScore = -Infinity;
    for (const m of moves) {
      const type = m.p.type, val = VALUE[type];
      const [r, c] = m.from, [tr, tc] = m.to;
      const q = b[tr][tc];
      let s = 0;
      const relief = threatAt(r, c, type) * val * 0.6 * L.caution;
      if (q) {
        let ev = 0, pWin = 0;
        for (const [t, pr] of dist(q)) {
          const res = Rules.battle(type, t);
          if (res.winner === 'attacker') { ev += pr * (VALUE[t] + (res.flag ? 5000 : 0)); pWin += pr; }
          else ev -= pr * val;
        }
        s += ev;
        // if we win, we sit on that square afterwards
        s -= pWin * threatAt(tr, tc, type, q) * val * 0.5 * L.caution;
        s += pWin * relief;
        // miners like to dig at units that have never moved
        if (type === 'miner' && !this.moved.has(q.id) && !belief.has(q.id)) s += 4;
      } else {
        const progress = (tr - r) * forward;
        s += progress * (type === 'scout' ? 0.6 : val > 50 ? 0.4 : 1.2);
        s -= threatAt(tr, tc, type) * val * 0.8 * L.caution;
        s += relief;
        // move toward enemy units we know we can beat
        for (const [id, t] of belief) {
          if (Rules.battle(type, t).winner !== 'attacker') continue;
          const pos = findId(b, id);
          if (!pos) continue;
          const before = Math.abs(pos[0] - r) + Math.abs(pos[1] - c);
          const after = Math.abs(pos[0] - tr) + Math.abs(pos[1] - tc);
          if (after < before) s += VALUE[t] * 0.08;
        }
      }
      s += (Math.random() - 0.5) * L.noise;
      if (s > bestScore) { bestScore = s; best = m; }
    }
    return { from: best.from, to: best.to };
  }
}

function findId(b, id) {
  for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) if (b[r][c] && b[r][c].id === id) return [r, c];
  return null;
}

module.exports = { Bot, LEVELS };
