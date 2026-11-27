// Shared game rules — loaded by the server (Node) and the browser client.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Rules = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const SIZE = 10;

  // Same piece set as the classic game: 40 pieces per side.
  const PIECES = {
    marshal:    { rank: 10, count: 1, name: 'Marshal',    label: '10' },
    general:    { rank: 9,  count: 1, name: 'General',    label: '9' },
    colonel:    { rank: 8,  count: 2, name: 'Colonel',    label: '8' },
    major:      { rank: 7,  count: 3, name: 'Major',      label: '7' },
    captain:    { rank: 6,  count: 4, name: 'Captain',    label: '6' },
    lieutenant: { rank: 5,  count: 4, name: 'Lieutenant', label: '5' },
    sergeant:   { rank: 4,  count: 4, name: 'Sergeant',   label: '4' },
    miner:      { rank: 3,  count: 5, name: 'Miner',      label: '3' },
    scout:      { rank: 2,  count: 8, name: 'Scout',      label: '2' },
    spy:        { rank: 1,  count: 1, name: 'Spy',        label: 'S' },
    bomb:       { rank: 0,  count: 6, name: 'Bomb',       label: '✹' },
    flag:       { rank: 0,  count: 1, name: 'Flag',       label: '⚑' },
  };
  const ORDER = Object.keys(PIECES);
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

  // Two 2x2 "lakes" (void rifts) in the middle rows.
  function isLake(r, c) {
    return (r === 4 || r === 5) && (c === 2 || c === 3 || c === 6 || c === 7);
  }
  function inBounds(r, c) { return r >= 0 && r < SIZE && c >= 0 && c < SIZE; }
  function isMovable(type) { return !!type && type !== 'bomb' && type !== 'flag'; }
  function setupRows(seat) { return seat === 0 ? [6, 7, 8, 9] : [0, 1, 2, 3]; }

  function fullSet() {
    const a = [];
    for (const t of ORDER) for (let i = 0; i < PIECES[t].count; i++) a.push(t);
    return a;
  }

  // board[r][c] = null | { owner, type }  (type may be null for hidden enemy pieces)
  function legalTargets(board, r, c) {
    const p = board[r][c];
    if (!p || !isMovable(p.type)) return [];
    const out = [];
    for (const [dr, dc] of DIRS) {
      let nr = r + dr, nc = c + dc;
      while (inBounds(nr, nc) && !isLake(nr, nc)) {
        const q = board[nr][nc];
        if (q) { if (q.owner !== p.owner) out.push([nr, nc]); break; }
        out.push([nr, nc]);
        if (p.type !== 'scout') break;
        nr += dr; nc += dc;
      }
    }
    return out;
  }

  function hasLegalMove(board, owner) {
    for (let r = 0; r < SIZE; r++)
      for (let c = 0; c < SIZE; c++) {
        const p = board[r][c];
        if (p && p.owner === owner && legalTargets(board, r, c).length) return true;
      }
    return false;
  }

  // Battle resolution with the house rules:
  //  - equal ranks: the ATTACKER wins, stays, and keeps its rank hidden
  //  - only miners can remove bombs; anything else hitting a bomb is destroyed
  //  - the spy defeats the marshal only when the spy attacks
  function battle(aType, dType) {
    if (dType === 'flag') return { winner: 'attacker', flag: true };
    if (dType === 'bomb') {
      return aType === 'miner' ? { winner: 'attacker', defused: true } : { winner: 'defender', bombed: true };
    }
    if (aType === 'spy' && dType === 'marshal') return { winner: 'attacker', spyStrike: true };
    const a = PIECES[aType].rank, d = PIECES[dType].rank;
    if (a > d) return { winner: 'attacker' };
    if (a === d) return { winner: 'attacker', tie: true };
    return { winner: 'defender' };
  }

  // A flag is "fortified" when every orthogonal neighbour is a friendly bomb,
  // the board edge, or a void rift (and at least one bomb is involved).
  function flagFortified(board, owner) {
    let fr = -1, fc = -1;
    for (let r = 0; r < SIZE; r++)
      for (let c = 0; c < SIZE; c++) {
        const p = board[r][c];
        if (p && p.owner === owner && p.type === 'flag') { fr = r; fc = c; }
      }
    if (fr < 0) return false;
    let bombs = 0;
    for (const [dr, dc] of DIRS) {
      const nr = fr + dr, nc = fc + dc;
      if (!inBounds(nr, nc) || isLake(nr, nc)) continue;
      const q = board[nr][nc];
      if (!q || q.owner !== owner || q.type !== 'bomb') return false;
      bombs++;
    }
    return bombs > 0;
  }

  function countType(board, owner, type) {
    let n = 0;
    for (const row of board) for (const p of row) if (p && p.owner === owner && p.type === type) n++;
    return n;
  }

  return { SIZE, PIECES, ORDER, isLake, inBounds, isMovable, setupRows, fullSet,
           legalTargets, hasLegalMove, battle, flagFortified, countType };
});
