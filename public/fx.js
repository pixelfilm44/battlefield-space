// Laser + explosion effects (canvas) and synthesized sound (WebAudio).
const FX = (() => {
  const TAU = Math.PI * 2;
  let cv, ctx, W = 0, H = 0, raf = 0, last = 0, shake = 0, shakeEl;
  let effects = [];
  let pool = []; // shared particles
  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = a => a[Math.floor(Math.random() * a.length)];
  const cs = () => W / 10; // cell size

  const rgbCache = {};
  function rgba(hex, a) {
    let c = rgbCache[hex];
    if (!c) {
      const h = hex.replace('#', '');
      c = rgbCache[hex] = [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    }
    return `rgba(${c[0]},${c[1]},${c[2]},${Math.max(0, Math.min(1, a))})`;
  }

  function init(canvas, el) {
    cv = canvas; ctx = cv.getContext('2d'); shakeEl = el;
    resize();
    window.addEventListener('resize', resize);
  }
  function resize() {
    const r = cv.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    W = r.width; H = r.height;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function add(e) {
    e.t = 0;
    effects.push(e);
    kick();
    return e;
  }
  function kick() { if (!raf) { last = performance.now(); raf = requestAnimationFrame(loop); } }

  function loop(now) {
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    ctx.clearRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'lighter';
    for (const e of effects) { e.t += dt; e.draw(dt); }
    effects = effects.filter(e => e.t < e.dur);
    stepPool(dt);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    if (shake > 0.4) {
      shakeEl.style.transform = `translate(${rand(-shake, shake)}px,${rand(-shake, shake)}px)`;
      shake *= Math.exp(-7 * dt);
    } else if (shake) { shake = 0; shakeEl.style.transform = ''; }
    if (effects.length || pool.length || shake) raf = requestAnimationFrame(loop);
    else { raf = 0; ctx.clearRect(0, 0, W, H); }
  }

  // ---------- drawing helpers ----------
  function glowPath(pts, color, w, a = 1) {
    if (pts.length < 2 || a <= 0) return;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const passes = [[w * 5, 0.07], [w * 2.6, 0.16], [w * 1.4, 0.45], [w, 0.9]];
    for (const [lw, al] of passes) {
      ctx.strokeStyle = color; ctx.globalAlpha = al * a; ctx.lineWidth = lw;
      ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.stroke();
    }
    ctx.strokeStyle = '#ffffff'; ctx.globalAlpha = a; ctx.lineWidth = Math.max(1, w * 0.35);
    ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  const line = (a, b, color, w, al) => glowPath([a, b], color, w, al);
  function glow(x, y, r, color, a = 1) {
    if (r <= 0 || a <= 0) return;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(255,255,255,${Math.min(1, a)})`);
    g.addColorStop(0.22, rgba(color, a * 0.9));
    g.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
  }
  function ring(x, y, r, color, w, a) {
    if (a <= 0 || r <= 0) return;
    ctx.strokeStyle = color;
    ctx.globalAlpha = a * 0.25; ctx.lineWidth = w * 3; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.stroke();
    ctx.globalAlpha = a; ctx.lineWidth = w; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.stroke();
    ctx.globalAlpha = 1;
  }
  const lerp = (a, b, k) => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
  const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);

  // ---------- particles ----------
  function emit(x, y, o) {
    const n = o.n || 20;
    const s = cs() / 60;
    for (let i = 0; i < n; i++) {
      const ang = o.dir !== undefined ? o.dir + rand(-(o.spread || 0.5), o.spread || 0.5) : rand(0, TAU);
      const sp = rand(o.min || 60, o.max || 300) * s;
      const life = rand(o.life ? o.life[0] : 0.4, o.life ? o.life[1] : 0.9);
      pool.push({
        x: x + (o.jitter ? rand(-o.jitter, o.jitter) : 0), y: y + (o.jitter ? rand(-o.jitter, o.jitter) : 0),
        vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life, max: life,
        size: rand(o.size ? o.size[0] : 1, o.size ? o.size[1] : 2.5) * s,
        color: Array.isArray(o.color) ? pick(o.color) : o.color,
        kind: o.kind || 'spark', drag: o.drag ?? 2.2, g: (o.g || 0) * s,
        rot: rand(0, TAU), vr: rand(-12, 12), delay: o.delay ? rand(0, o.delay) : 0,
      });
    }
    kick();
  }
  function stepPool(dt) {
    const next = [];
    for (const p of pool) {
      if (p.delay > 0) { p.delay -= dt; next.push(p); continue; }
      p.life -= dt;
      if (p.life <= 0) continue;
      const k = Math.exp(-p.drag * dt);
      p.vx *= k; p.vy = p.vy * k + p.g * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt;
      const a = p.life / p.max;
      if (p.kind === 'spark') {
        line({ x: p.x, y: p.y }, { x: p.x - p.vx * 0.035, y: p.y - p.vy * 0.035 }, p.color, p.size, a);
      } else if (p.kind === 'sq') {
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        ctx.globalAlpha = a; ctx.fillStyle = p.color; ctx.fillRect(-p.size, -p.size, p.size * 2, p.size * 2);
        ctx.globalAlpha = a * 0.3; ctx.fillRect(-p.size * 2, -p.size * 2, p.size * 4, p.size * 4);
        ctx.restore(); ctx.globalAlpha = 1;
      } else {
        glow(p.x, p.y, p.size * 3, p.color, a);
      }
      next.push(p);
    }
    pool = next;
  }

  // ============ LASERS (each resolves its promise at the moment of impact) ============
  function beam(a, b, color) {
    return new Promise(res => {
      const ext = 0.12, hold = 0.34, fade = 0.2; let hit = false;
      add({ dur: ext + hold + fade, draw() {
        const t = this.t, k = Math.min(1, t / ext);
        const al = t > ext + hold ? 1 - (t - ext - hold) / fade : 1;
        const head = lerp(a, b, k);
        line(a, head, color, cs() * 0.08 * rand(0.75, 1.25) * (0.4 + al * 0.6), al);
        glow(a.x, a.y, cs() * 0.35 * rand(0.8, 1.1), color, al);
        if (k >= 1) {
          if (!hit) { hit = true; res(); }
          glow(b.x, b.y, cs() * 0.5 * rand(0.7, 1.2), color, al);
          if (al > 0.3) emit(b.x, b.y, { n: 3, color: [color, '#ffffff'], min: 100, max: 380, life: [0.2, 0.5] });
        }
      } });
    });
  }

  function bolts(a, b, color) {
    return new Promise(res => {
      const n = 4, gap = 0.09, travel = 0.13, d = dist(a, b);
      const L = Math.min(d * 0.4, cs() * 0.8); const done = [];
      add({ dur: gap * (n - 1) + travel + 0.15, draw() {
        for (let i = 0; i < n; i++) {
          const lt = (this.t - i * gap) / travel;
          if (lt < 0) continue;
          if (lt < 0.35) glow(a.x, a.y, cs() * 0.3 * (1 - lt * 2), color, 1);
          if (lt <= 1) {
            const head = lerp(a, b, lt), tail = lerp(a, b, Math.max(0, lt - L / d));
            line(tail, head, color, cs() * 0.06, 1);
            glow(head.x, head.y, cs() * 0.16, color, 1);
          } else if (!done[i]) {
            done[i] = true;
            emit(b.x, b.y, { n: 12, color: [color, '#ffffff'], min: 80, max: 320, life: [0.2, 0.45] });
            if (i === n - 1) res();
          }
        }
      } });
    });
  }

  function helix(a, b, color) {
    return new Promise(res => {
      const ext = 0.2, hold = 0.32, fade = 0.2; let hit = false;
      const d = dist(a, b), nx = -(b.y - a.y) / d, ny = (b.x - a.x) / d;
      add({ dur: ext + hold + fade, draw() {
        const t = this.t, k = Math.min(1, t / ext);
        const al = t > ext + hold ? 1 - (t - ext - hold) / fade : 1;
        const amp = cs() * 0.16;
        for (const ph of [0, Math.PI]) {
          const pts = [];
          const steps = Math.max(8, Math.round(d / 4 * k));
          for (let i = 0; i <= steps; i++) {
            const s = (i / steps) * k;
            const env = Math.sin(Math.min(1, s * 4) * Math.PI / 2);
            const off = Math.sin(s * d / (cs() * 0.18) - t * 30 + ph) * amp * env;
            const p = lerp(a, b, s);
            pts.push({ x: p.x + nx * off, y: p.y + ny * off });
          }
          glowPath(pts, ph ? '#ffffff' : color, cs() * 0.04, al);
          if (ph) glowPath(pts, color, cs() * 0.05, al * 0.7);
        }
        line(a, lerp(a, b, k), color, cs() * 0.025, al * 0.8);
        glow(a.x, a.y, cs() * 0.3, color, al);
        if (k >= 1) {
          if (!hit) { hit = true; res(); }
          glow(b.x, b.y, cs() * 0.55 * rand(0.8, 1.2), color, al);
        }
      } });
    });
  }

  function rail(a, b, color) {
    return new Promise(res => {
      const charge = 0.42, fire = 0.4; let fired = false;
      const d = dist(a, b), ux = (b.x - a.x) / d, uy = (b.y - a.y) / d;
      add({ dur: charge + fire, draw() {
        const t = this.t;
        if (t < charge) {
          const k = t / charge;
          ring(a.x, a.y, cs() * (0.7 - k * 0.55), color, 2, k);
          glow(a.x, a.y, cs() * 0.15 + cs() * 0.3 * k, color, 0.5 + k * 0.5);
          if (Math.random() < 0.8) {
            const ang = rand(0, TAU), R = cs() * 0.8;
            pool.push({ x: a.x + Math.cos(ang) * R, y: a.y + Math.sin(ang) * R,
              vx: -Math.cos(ang) * R / 0.25, vy: -Math.sin(ang) * R / 0.25, life: 0.25, max: 0.25,
              size: 1.5, color, kind: 'spark', drag: 0, g: 0, rot: 0, vr: 0, delay: 0 });
          }
        } else {
          if (!fired) { fired = true; res(); shake = Math.max(shake, 5); }
          const k = (t - charge) / fire, al = 1 - k;
          line(a, b, color, cs() * 0.16 * al, al);
          line(a, b, '#ffffff', cs() * 0.04, al);
          // corkscrew rings along the slug path
          const n = Math.floor(d / (cs() * 0.35));
          for (let i = 1; i < n; i++) {
            const p = lerp(a, b, i / n);
            ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(Math.atan2(uy, ux));
            ctx.strokeStyle = color; ctx.globalAlpha = al * 0.8; ctx.lineWidth = 1.5;
            ctx.beginPath(); ctx.ellipse(0, 0, cs() * 0.06, cs() * (0.12 + k * 0.35), 0, 0, TAU); ctx.stroke();
            ctx.restore();
          }
          ctx.globalAlpha = 1;
          glow(b.x, b.y, cs() * 0.7 * al, color, al);
        }
      } });
    });
  }

  function lightning(a, b, color) {
    return new Promise(res => {
      let pts = [], branches = [], acc = 1, hit = false;
      const d = dist(a, b), nx = -(b.y - a.y) / d, ny = (b.x - a.x) / d;
      const jag = () => {
        const segs = 14; pts = [];
        for (let i = 0; i <= segs; i++) {
          const p = lerp(a, b, i / segs);
          const off = (i === 0 || i === segs) ? 0 : rand(-1, 1) * cs() * 0.22;
          pts.push({ x: p.x + nx * off, y: p.y + ny * off });
        }
        branches = [];
        for (let j = 0; j < 2; j++) {
          const s = pts[Math.floor(rand(3, segs - 3))];
          const br = [s];
          let cur = s;
          for (let i = 0; i < 4; i++) { cur = { x: cur.x + rand(-1, 1) * cs() * 0.3, y: cur.y + rand(-1, 1) * cs() * 0.3 }; br.push(cur); }
          branches.push(br);
        }
      };
      add({ dur: 0.6, draw(dt) {
        acc += dt;
        if (acc > 0.045) { acc = 0; jag(); }
        const al = this.t > 0.45 ? 1 - (this.t - 0.45) / 0.15 : 1;
        glowPath(pts, color, cs() * 0.045, al * rand(0.7, 1));
        for (const br of branches) glowPath(br, color, cs() * 0.025, al * 0.7);
        glow(a.x, a.y, cs() * 0.3, color, al);
        glow(b.x, b.y, cs() * 0.45 * rand(0.7, 1.2), color, al);
        if (!hit && this.t > 0.14) { hit = true; res(); }
      } });
    });
  }

  // ============ EXPLOSIONS (resolve when the bulk of the effect is over) ============
  const PAL = c => [c, '#ffffff', '#ffe14d'];
  const done = ms => new Promise(r => setTimeout(r, ms));

  function flash(p, color, r0, r1, dur) {
    add({ dur, draw() { const k = this.t / dur; glow(p.x, p.y, cs() * (r0 + (r1 - r0) * k), color, 1 - k); } });
  }

  function burst(p, color) {
    flash(p, color, 0.3, 1.3, 0.3);
    emit(p.x, p.y, { n: 70, color: PAL(color), min: 80, max: 460, life: [0.4, 1] });
    emit(p.x, p.y, { n: 18, color: PAL(color), kind: 'dot', min: 40, max: 180, g: 220, life: [0.6, 1.2], size: [1, 2] });
    return done(800);
  }

  function shockwave(p, color) {
    flash(p, color, 0.2, 0.9, 0.25);
    for (let i = 0; i < 3; i++) {
      const delay = i * 0.09, dur = 0.65;
      add({ dur: dur + delay, draw() {
        const k = (this.t - delay) / dur; if (k < 0) return;
        ring(p.x, p.y, cs() * (0.2 + k * 1.9), i === 1 ? '#ffffff' : color, 3 * (1 - k) + 0.5, 1 - k);
      } });
    }
    emit(p.x, p.y, { n: 26, color: PAL(color), kind: 'sq', min: 80, max: 260, life: [0.5, 1], size: [1.2, 2.4], drag: 3 });
    return done(800);
  }

  function shatter(p, color) {
    flash(p, color, 0.2, 0.8, 0.2);
    const n = 4, size = cs() * 0.8, fs = size / n;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const fx = p.x - size / 2 + (i + 0.5) * fs, fy = p.y - size / 2 + (j + 0.5) * fs;
      const ang = Math.atan2(fy - p.y, fx - p.x) + rand(-0.4, 0.4);
      const sp = rand(120, 320) * cs() / 60;
      const life = rand(0.7, 1.1);
      pool.push({ x: fx, y: fy, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 60, life, max: life,
        size: fs * 0.42, color: Math.random() < 0.3 ? '#ffffff' : color, kind: 'sq', drag: 1.4, g: 420,
        rot: 0, vr: rand(-14, 14), delay: 0 });
    }
    emit(p.x, p.y, { n: 30, color: PAL(color), min: 100, max: 360, life: [0.3, 0.6] });
    kick();
    return done(900);
  }

  function implode(p, color) {
    return new Promise(res => {
      let popped = false;
      for (let i = 0; i < 46; i++) {
        const ang = rand(0, TAU), R = cs() * rand(0.8, 1.3), T = 0.3;
        pool.push({ x: p.x + Math.cos(ang) * R, y: p.y + Math.sin(ang) * R,
          vx: -Math.cos(ang) * R / T, vy: -Math.sin(ang) * R / T, life: T, max: T * 1.5,
          size: 1.6, color: pick(PAL(color)), kind: 'spark', drag: 0, g: 0, rot: 0, vr: 0, delay: 0 });
      }
      add({ dur: 1.1, draw() {
        const t = this.t;
        if (t < 0.3) { ring(p.x, p.y, cs() * (1.1 - t * 3.3), color, 2, t / 0.3); glow(p.x, p.y, cs() * 0.3 * (1 - t / 0.3), color, 1); }
        else {
          if (!popped) {
            popped = true; shake = Math.max(shake, 7);
            emit(p.x, p.y, { n: 60, color: PAL(color), min: 150, max: 520, life: [0.3, 0.8] });
          }
          const k = (t - 0.3) / 0.8;
          glow(p.x, p.y, cs() * (0.4 + k * 1.2), '#ffffff', (1 - k) * 0.9);
          ring(p.x, p.y, cs() * (0.1 + k * 2.2), color, 2.5, 1 - k);
        }
      } });
      kick();
      setTimeout(res, 900);
    });
  }

  function disintegrate(p, color) {
    const g = 9, size = cs() * 0.8, ps = size / g;
    for (let i = 0; i < g; i++) for (let j = 0; j < g; j++) {
      const life = rand(0.5, 0.9);
      pool.push({ x: p.x - size / 2 + (i + 0.5) * ps, y: p.y - size / 2 + (j + 0.5) * ps,
        vx: rand(-30, 60), vy: rand(-140, -40), life, max: life, size: ps * 0.38,
        color: (i + j) % 3 ? color : '#ffffff', kind: 'sq', drag: 0.8, g: -60, rot: 0, vr: 0,
        delay: (i / g) * 0.35 + rand(0, 0.08) });
    }
    // glitch scan bars
    add({ dur: 0.5, draw() {
      const k = this.t / 0.5;
      for (let i = 0; i < 4; i++) {
        ctx.globalAlpha = (1 - k) * 0.7; ctx.fillStyle = Math.random() < 0.5 ? color : '#ffffff';
        ctx.fillRect(p.x - size / 2 + rand(-6, 6), p.y - size / 2 + rand(0, size), size, rand(1, 3));
      }
      ctx.globalAlpha = 1;
    } });
    kick();
    return done(900);
  }

  function nova(p, color) {
    flash(p, color, 0.3, 1.1, 0.35);
    const spikes = 12, rot0 = rand(0, TAU);
    add({ dur: 0.7, draw() {
      const k = this.t / 0.7;
      for (let i = 0; i < spikes; i++) {
        const ang = rot0 + i * TAU / spikes + k * 0.6;
        const len = cs() * (i % 2 ? 0.9 : 1.6) * Math.sin(Math.min(1, k * 2) * Math.PI / 2);
        line({ x: p.x + Math.cos(ang) * cs() * 0.15 * k, y: p.y + Math.sin(ang) * cs() * 0.15 * k },
             { x: p.x + Math.cos(ang) * len, y: p.y + Math.sin(ang) * len }, i % 2 ? '#ffffff' : color, 2.2 * (1 - k) + 0.4, 1 - k);
      }
    } });
    emit(p.x, p.y, { n: 30, color: PAL(color), kind: 'dot', min: 60, max: 260, life: [0.4, 0.9] });
    return done(750);
  }

  function mega(p, color) {
    const fire = ['#ff8a00', '#ffe14d', '#ff3b3b', '#ffffff', color];
    shake = Math.max(shake, 16);
    [0, 0.07, 0.15, 0.28].forEach((dl, i) => setTimeout(() => {
      const q = { x: p.x + rand(-0.4, 0.4) * cs() * (i ? 1 : 0), y: p.y + rand(-0.4, 0.4) * cs() * (i ? 1 : 0) };
      flash(q, pick(fire), 0.4, 1.6 - i * 0.2, 0.4);
      emit(q.x, q.y, { n: 50, color: fire, min: 100, max: 600, life: [0.4, 1.1] });
    }, dl * 1000));
    add({ dur: 0.9, draw() {
      const k = this.t / 0.9;
      ring(p.x, p.y, cs() * (0.3 + k * 3.4), '#ffb347', 5 * (1 - k) + 0.5, 1 - k);
      ring(p.x, p.y, cs() * (0.2 + k * 2.4), '#ffffff', 2 * (1 - k) + 0.5, (1 - k) * 0.7);
    } });
    emit(p.x, p.y, { n: 40, color: fire, kind: 'dot', min: 60, max: 300, g: 260, life: [0.8, 1.6], size: [1, 2.2], delay: 0.2 });
    return done(1100);
  }

  function fizzle(p, color) {
    const green = '#5dffa0';
    add({ dur: 0.8, draw() {
      const k = this.t / 0.8;
      for (let i = 0; i < 3; i++) {
        const pts = [{ x: p.x + rand(-1, 1) * cs() * 0.3, y: p.y + rand(-1, 1) * cs() * 0.3 }];
        for (let j = 0; j < 3; j++) pts.push({ x: pts[j].x + rand(-1, 1) * cs() * 0.2, y: pts[j].y + rand(-1, 1) * cs() * 0.2 });
        glowPath(pts, green, 1.4, (1 - k) * rand(0.4, 1));
      }
      ring(p.x, p.y, cs() * 0.55 * (1 - k), green, 2, 1 - k);
    } });
    emit(p.x, p.y, { n: 40, color: [green, '#ffffff', color], dir: -Math.PI / 2, spread: 1.1, min: 80, max: 260, g: 380, life: [0.4, 0.9] });
    return done(800);
  }


  // ---------- more weapons ----------
  function needle(a, b, color) { // Spy: near-silent dart with afterimages
    return new Promise(res => {
      const travel = 0.09; let hit = false;
      add({ dur: 0.5, draw() {
        const t = this.t, k = Math.min(1, t / travel);
        const al = t > travel ? Math.max(0, 1 - (t - travel) / 0.4) : 1;
        const head = lerp(a, b, k);
        line(lerp(a, b, Math.max(0, k - 0.25)), head, '#ffffff', cs() * 0.02, al);
        line(a, head, color, cs() * 0.008, al * 0.45);
        for (let i = 1; i <= 4; i++) { const g = lerp(a, b, Math.max(0, k - i * 0.12)); glow(g.x, g.y, cs() * 0.05, color, al * (0.5 - i * 0.1)); }
        if (k >= 1) { if (!hit) { hit = true; res(); } glow(b.x, b.y, cs() * 0.18, color, al); }
      } });
    });
  }

  function twin(a, b, color) { // Sergeant: two parallel beams
    return new Promise(res => {
      const ext = 0.1, hold = 0.3, fade = 0.2; let hit = false;
      const d = dist(a, b), nx = -(b.y - a.y) / d, ny = (b.x - a.x) / d, o = cs() * 0.13;
      add({ dur: ext + hold + fade, draw() {
        const t = this.t, k = Math.min(1, t / ext);
        const al = t > ext + hold ? 1 - (t - ext - hold) / fade : 1;
        for (const sgn of [-1, 1]) {
          const flick = Math.sin(t * 90 + sgn * 1.5) > -0.3 ? 1 : 0.35;
          const a2 = { x: a.x + nx * o * sgn, y: a.y + ny * o * sgn }, b2 = { x: b.x + nx * o * 0.3 * sgn, y: b.y + ny * o * 0.3 * sgn };
          line(a2, lerp(a2, b2, k), color, cs() * 0.05, al * flick);
          glow(a2.x, a2.y, cs() * 0.18, color, al);
        }
        if (k >= 1) { if (!hit) { hit = true; res(); } glow(b.x, b.y, cs() * 0.45 * rand(0.8, 1.1), color, al); }
      } });
    });
  }

  function spread(a, b, color) { // Lieutenant: scatter blaster
    return new Promise(res => {
      const n = 5, travel = 0.16, d = dist(a, b), nx = -(b.y - a.y) / d, ny = (b.x - a.x) / d;
      const ends = Array.from({ length: n }, (_, i) => { const off = (i - 2) * cs() * 0.22; return { x: b.x + nx * off, y: b.y + ny * off }; });
      const done = [];
      add({ dur: travel + 0.25, draw() {
        const k = Math.min(1, this.t / travel);
        glow(a.x, a.y, cs() * 0.4 * (1 - k * 0.7), color, 1 - k * 0.5);
        ends.forEach((e, i) => {
          if (k < 1) {
            const h = lerp(a, e, k), tl = lerp(a, e, Math.max(0, k - 0.18));
            line(tl, h, i === 2 ? '#ffffff' : color, cs() * 0.04, 1);
          } else if (!done[i]) {
            done[i] = true;
            emit(e.x, e.y, { n: 8, color: [color, '#ffffff'], min: 60, max: 220, life: [0.2, 0.4] });
            if (i === 2) res();
          }
        });
      } });
    });
  }

  function plasma(a, b, color) { // Major: slow plasma orb
    return new Promise(res => {
      const charge = 0.25, travel = 0.38; let hit = false;
      add({ dur: charge + travel + 0.05, draw() {
        const t = this.t;
        if (t < charge) { const k = t / charge; glow(a.x, a.y, cs() * (0.1 + 0.3 * k), color, 0.6 + 0.4 * k); ring(a.x, a.y, cs() * 0.35 * k, '#ffffff', 1.5, k); return; }
        const k = Math.min(1, (t - charge) / travel), e = k * k * (3 - 2 * k);
        const p = lerp(a, b, e), wob = Math.sin(t * 40) * cs() * 0.03;
        glow(p.x + wob, p.y - wob, cs() * 0.42, color, 1);
        glow(p.x, p.y, cs() * 0.18, '#ffffff', 1);
        if (Math.random() < 0.9) pool.push({ x: p.x, y: p.y, vx: rand(-40, 40), vy: rand(-40, 40), life: 0.35, max: 0.35, size: 2, color, kind: 'dot', drag: 2, g: 0, rot: 0, vr: 0, delay: 0 });
        if (k >= 1 && !hit) { hit = true; res(); }
      } });
    });
  }

  function orbital(a, b, color) { // Marshal: orbital lance from above
    return new Promise(res => {
      const lock = 0.45, strike = 0.45; let hit = false;
      add({ dur: lock + strike, draw() {
        const t = this.t;
        if (t < lock) {
          const k = t / lock;
          line(a, { x: a.x, y: -10 }, color, cs() * 0.03, 1 - k); // uplink
          ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(k * 3);
          const R = cs() * (0.9 - 0.5 * k);
          ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.globalAlpha = 0.9;
          ctx.beginPath(); ctx.arc(0, 0, R, 0, Math.PI * 2); ctx.stroke();
          for (let i = 0; i < 4; i++) { ctx.rotate(Math.PI / 2); ctx.beginPath(); ctx.moveTo(R * 0.6, 0); ctx.lineTo(R * 1.25, 0); ctx.stroke(); }
          ctx.restore(); ctx.globalAlpha = 1;
          return;
        }
        if (!hit) { hit = true; res(); shake = Math.max(shake, 10); }
        const k = (t - lock) / strike, al = 1 - k;
        line({ x: b.x, y: -20 }, b, color, cs() * 0.35 * al + 2, al);
        line({ x: b.x, y: -20 }, b, '#ffffff', cs() * 0.08 * al + 1, al);
        glow(b.x, b.y, cs() * 1.1 * al, color, al);
      } });
    });
  }

  function cloaked(a, b, color) { // a hidden attacker: shimmering, unidentifiable shot
    return new Promise(res => {
      const dur = 0.55; let hit = false;
      add({ dur, draw() {
        const t = this.t, k = Math.min(1, t / 0.15), al = t > 0.35 ? 1 - (t - 0.35) / 0.2 : 1;
        const segs = 12;
        for (let i = 0; i < segs; i++) {
          if (Math.random() < 0.35) continue;
          const s0 = (i / segs) * k, s1 = ((i + 1) / segs) * k;
          line(lerp(a, b, s0), lerp(a, b, s1), Math.random() < 0.5 ? color : '#cfd8ff', cs() * rand(0.02, 0.06), al * rand(0.4, 0.9));
        }
        if (k >= 1) { if (!hit) { hit = true; res(); } glow(b.x, b.y, cs() * 0.35, '#cfd8ff', al); }
      } });
    });
  }

  // ---------- more explosions ----------
  function vortex(p, color) { // Major
    return new Promise(res => {
      let popped = false;
      add({ dur: 1.0, draw() {
        const t = this.t;
        if (t < 0.4) {
          const k = t / 0.4;
          for (let arm = 0; arm < 4; arm++) {
            const pts = [];
            for (let i = 0; i <= 14; i++) {
              const f = i / 14, ang = arm * Math.PI / 2 + f * 4 + k * 8, R = cs() * 1.1 * (1 - k) * f + cs() * 0.05;
              pts.push({ x: p.x + Math.cos(ang) * R, y: p.y + Math.sin(ang) * R });
            }
            glowPath(pts, arm % 2 ? '#ffffff' : color, 1.8, 0.4 + k * 0.6);
          }
        } else {
          if (!popped) { popped = true; emit(p.x, p.y, { n: 55, color: PAL(color), min: 120, max: 480, life: [0.3, 0.8] }); }
          const k = (t - 0.4) / 0.6;
          ring(p.x, p.y, cs() * (0.2 + 1.8 * k), color, 2.5, 1 - k);
          glow(p.x, p.y, cs() * (0.5 + k), '#ffffff', (1 - k) * 0.8);
        }
      } });
      setTimeout(res, 950);
    });
  }

  function chain(p, color) { // Colonel: chain of detonations
    const offs = [[0, 0], [0.4, -0.3], [-0.35, 0.25], [0.25, 0.4], [-0.3, -0.35]];
    offs.forEach(([ox, oy], i) => setTimeout(() => {
      const q = { x: p.x + ox * cs(), y: p.y + oy * cs() };
      flash(q, i % 2 ? '#ffe14d' : color, 0.15, 0.7, 0.25);
      emit(q.x, q.y, { n: 18, color: PAL(color), min: 80, max: 300, life: [0.25, 0.55] });
      if (i) Sound.pop();
    }, i * 110));
    return done(950);
  }

  function supernova(p, color) { // General
    flash(p, '#ffffff', 0.4, 2.2, 0.45);
    add({ dur: 0.9, draw() {
      const k = this.t / 0.9;
      ring(p.x, p.y, cs() * (0.3 + 2.6 * k), color, 6 * (1 - k) + 0.5, 1 - k);
      ring(p.x, p.y, cs() * (0.2 + 1.6 * k), '#ffe14d', 3 * (1 - k) + 0.5, 1 - k);
      for (let i = 0; i < 24; i++) {
        const ang = i * Math.PI / 12, len = cs() * (0.4 + 1.8 * Math.sqrt(k)) * (i % 3 ? 0.7 : 1.2);
        line({ x: p.x + Math.cos(ang) * len * 0.4, y: p.y + Math.sin(ang) * len * 0.4 }, { x: p.x + Math.cos(ang) * len, y: p.y + Math.sin(ang) * len }, color, 1.5, (1 - k) * 0.8);
      }
    } });
    emit(p.x, p.y, { n: 90, color: PAL(color), min: 120, max: 560, life: [0.4, 1] });
    shake = Math.max(shake, 10);
    return done(1000);
  }

  function singularity(p, color) { // Marshal: collapses into a black hole, then erupts
    return new Promise(res => {
      let popped = false;
      for (let i = 0; i < 60; i++) {
        const ang = rand(0, Math.PI * 2), R = cs() * rand(0.8, 1.6), T = 0.5;
        pool.push({ x: p.x + Math.cos(ang) * R, y: p.y + Math.sin(ang) * R, vx: -Math.cos(ang) * R / T, vy: -Math.sin(ang) * R / T,
          life: T, max: T * 1.4, size: 1.6, color: pick(PAL(color)), kind: 'spark', drag: 0, g: 0, rot: 0, vr: 0, delay: rand(0, 0.1) });
      }
      add({ dur: 1.5, draw() {
        const t = this.t;
        if (t < 0.55) {
          const k = t / 0.55, R = cs() * (0.15 + 0.45 * Math.sin(k * Math.PI));
          ctx.globalCompositeOperation = 'source-over';
          ctx.fillStyle = '#000'; ctx.beginPath(); ctx.arc(p.x, p.y, R, 0, Math.PI * 2); ctx.fill();
          ctx.globalCompositeOperation = 'lighter';
          ring(p.x, p.y, R * 1.1, '#b34dff', 3, 1);
          ring(p.x, p.y, R * 1.35, color, 1.5, 0.6);
        } else {
          if (!popped) { popped = true; shake = Math.max(shake, 20); emit(p.x, p.y, { n: 120, color: [...PAL(color), '#b34dff'], min: 150, max: 700, life: [0.5, 1.2] }); }
          const k = (t - 0.55) / 0.95;
          glow(p.x, p.y, cs() * (0.6 + 2.5 * k), '#ffffff', (1 - k));
          ring(p.x, p.y, cs() * (0.3 + 4 * k), '#b34dff', 5 * (1 - k) + 0.5, 1 - k);
          ring(p.x, p.y, cs() * (0.2 + 3 * k), color, 3 * (1 - k) + 0.5, 1 - k);
        }
      } });
      kick();
      setTimeout(res, 1300);
    });
  }

  // ---------- deflection ----------
  // Hexagonal energy shield flaring around the defender where the shot lands.
  function shield(p, from, color) {
    const ang0 = Math.atan2(from.y - p.y, from.x - p.x);
    const hit = { x: p.x + Math.cos(ang0) * cs() * 0.5, y: p.y + Math.sin(ang0) * cs() * 0.5 };
    add({ dur: 0.75, draw() {
      const k = this.t / 0.75, al = 1 - k, R = cs() * 0.5;
      // hex lattice bubble
      ctx.save(); ctx.translate(p.x, p.y);
      ctx.strokeStyle = color; ctx.lineWidth = 1.4;
      for (let ring_ = 1; ring_ <= 2; ring_++) {
        const r = R * ring_ / 2;
        ctx.globalAlpha = al * (ring_ === 2 ? 0.95 : 0.45);
        ctx.beginPath();
        for (let i = 0; i <= 6; i++) { const a = i * Math.PI / 3 + k * 0.6; const x = Math.cos(a) * r, y = Math.sin(a) * r; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
        ctx.stroke();
      }
      for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3 + k * 0.6; ctx.globalAlpha = al * 0.5; ctx.beginPath(); ctx.moveTo(Math.cos(a) * R * 0.5, Math.sin(a) * R * 0.5); ctx.lineTo(Math.cos(a) * R, Math.sin(a) * R); ctx.stroke(); }
      ctx.restore(); ctx.globalAlpha = 1;
      glow(p.x, p.y, R * 1.1, color, al * 0.35);
      // ripples spreading from the impact point
      for (let i = 0; i < 3; i++) { const kk = k * 1.4 - i * 0.18; if (kk > 0 && kk < 1) ring(hit.x, hit.y, cs() * 0.6 * kk, '#ffffff', 1.5, (1 - kk) * 0.8); }
      glow(hit.x, hit.y, cs() * 0.35 * al, '#ffffff', al);
    } });
    emit(hit.x, hit.y, { n: 26, color: [color, '#ffffff'], dir: ang0, spread: 1.2, min: 120, max: 420, life: [0.2, 0.5] });
    shake = Math.max(shake, 4);
  }
  // The reflected shot races back along an arc to the attacker.
  function ricochet(a, b, color) {
    return new Promise(res => {
      const travel = 0.2; let hit = false;
      const mid = lerp(a, b, 0.5), d = dist(a, b), nx = -(b.y - a.y) / d, ny = (b.x - a.x) / d;
      const ctrl = { x: mid.x + nx * cs() * 0.6, y: mid.y + ny * cs() * 0.6 };
      const at = k => ({ x: (1 - k) * (1 - k) * a.x + 2 * (1 - k) * k * ctrl.x + k * k * b.x, y: (1 - k) * (1 - k) * a.y + 2 * (1 - k) * k * ctrl.y + k * k * b.y });
      add({ dur: travel + 0.3, draw() {
        const t = this.t, k = Math.min(1, t / travel), al = t > travel ? 1 - (t - travel) / 0.3 : 1;
        const pts = [];
        for (let i = 0; i <= 16; i++) pts.push(at(Math.max(0, k - 0.45) + (k - Math.max(0, k - 0.45)) * i / 16));
        glowPath(pts, color, cs() * 0.06, al);
        const h = at(k);
        glow(h.x, h.y, cs() * 0.22, '#ffffff', al);
        if (k < 1 && Math.random() < 0.8) emit(h.x, h.y, { n: 1, color: [color, '#ffffff'], min: 20, max: 80, life: [0.15, 0.3] });
        if (k >= 1 && !hit) { hit = true; res(); }
      } });
    });
  }

  // Every rank has its own signature weapon and its own death.
  const ARSENAL = {
    marshal:    { laser: 'orbital',   weapon: 'Orbital Lance',    boom: 'singularity', death: 'Singularity collapse', boomSize: 1.8 },
    general:    { laser: 'rail',      weapon: 'Railgun',          boom: 'supernova',   death: 'Supernova',            boomSize: 1.5 },
    colonel:    { laser: 'lightning', weapon: 'Arc Lightning',    boom: 'chain',       death: 'Chain detonation',     boomSize: 1.3 },
    major:      { laser: 'plasma',    weapon: 'Plasma Cannon',    boom: 'vortex',      death: 'Vortex',               boomSize: 1.2 },
    captain:    { laser: 'beam',      weapon: 'Pulse Beam',       boom: 'implode',     death: 'Implosion',            boomSize: 1.1 },
    lieutenant: { laser: 'spread',    weapon: 'Scatter Blaster',  boom: 'nova',        death: 'Nova',                 boomSize: 1 },
    sergeant:   { laser: 'twin',      weapon: 'Twin Lasers',      boom: 'shockwave',   death: 'Shockwave',            boomSize: 1 },
    miner:      { laser: 'helix',     weapon: 'Helix Drill',      boom: 'shatter',     death: 'Shatter',              boomSize: 0.9 },
    scout:      { laser: 'bolts',     weapon: 'Burst Repeater',   boom: 'burst',       death: 'Burst',                boomSize: 0.8 },
    spy:        { laser: 'needle',    weapon: 'Silent Needle',    boom: 'disintegrate', death: 'Disintegration',      boomSize: 0.6 },
    bomb:       { laser: null,        weapon: 'Detonation',       boom: 'fizzle',      death: 'Defused fizzle',       boomSize: 0.5 },
    flag:       { laser: null,        weapon: '—',                boom: 'mega',        death: 'Mega-blast',           boomSize: 1.8 },
  };

  const LASERS = { beam, bolts, helix, rail, lightning, needle, twin, spread, plasma, orbital, cloaked };
  const BOOMS = { burst, shockwave, shatter, implode, disintegrate, nova, vortex, chain, supernova, singularity, mega, fizzle };

  function laser(style, a, b, color) { return (LASERS[style] || beam)(a, b, color); }
  function explode(style, p, color) { return (BOOMS[style] || burst)(p, color); }

  function fireworks(seconds, colors) {
    const end = performance.now() + seconds * 1000;
    const tick = () => {
      if (performance.now() > end) return;
      const p = { x: rand(0.1, 0.9) * W, y: rand(0.1, 0.7) * H }, c = pick(colors);
      flash(p, c, 0.1, 0.8, 0.3);
      emit(p.x, p.y, { n: 45, color: [c, '#ffffff'], kind: 'dot', min: 60, max: 260, g: 120, drag: 1.6, life: [0.7, 1.3] });
      Sound.pop();
      setTimeout(tick, rand(180, 380));
    };
    tick();
  }

  return {
    init, resize, laser, explode, fireworks,
    shake: v => { shake = Math.max(shake, v); kick(); },
    shield, ricochet, LASER_STYLES: Object.keys(LASERS), BOOM_STYLES: Object.keys(BOOMS), ARSENAL, pick,
  };
})();

// ---------------- Sound (all synthesized, no files) ----------------
const Sound = (() => {
  let ac = null, master = null, noiseBuf = null;
  let muted = false;
  try { muted = localStorage.getItem('bfs_muted') === '1'; } catch {}

  function ensure() {
    if (!ac) {
      try {
        ac = new (window.AudioContext || window.webkitAudioContext)();
        master = ac.createGain(); master.gain.value = 0.45; master.connect(ac.destination);
        noiseBuf = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
        const d = noiseBuf.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      } catch { ac = null; }
    }
    if (ac && ac.state === 'suspended') ac.resume();
    return ac && !muted;
  }
  window.addEventListener('pointerdown', ensure);
  window.addEventListener('touchend', ensure); // iOS only unlocks audio on touchend
  window.addEventListener('keydown', ensure);

  function tone({ type = 'sine', f0, f1 = f0, dur = 0.2, vol = 0.3, delay = 0 }) {
    if (!ensure()) return;
    const t = ac.currentTime + delay;
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master);
    o.start(t); o.stop(t + dur + 0.05);
  }
  function noise({ dur = 0.5, vol = 0.4, f0 = 3000, f1 = 100, delay = 0, type = 'lowpass', q = 1 }) {
    if (!ensure()) return;
    const t = ac.currentTime + delay;
    const s = ac.createBufferSource(); s.buffer = noiseBuf;
    const f = ac.createBiquadFilter(); f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
    const g = ac.createGain();
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(master);
    s.start(t, Math.random()); s.stop(t + dur + 0.05);
  }

  const S = {
    laser(style) {
      switch (style) {
        case 'bolts':
          for (let i = 0; i < 4; i++) tone({ type: 'square', f0: 1400, f1: 300, dur: 0.09, vol: 0.12, delay: i * 0.09 });
          break;
        case 'helix':
          tone({ type: 'sawtooth', f0: 600, f1: 900, dur: 0.55, vol: 0.1 });
          tone({ type: 'sawtooth', f0: 606, f1: 1200, dur: 0.55, vol: 0.1 });
          break;
        case 'rail':
          tone({ type: 'sine', f0: 150, f1: 2200, dur: 0.42, vol: 0.18 });
          noise({ dur: 0.35, vol: 0.5, f0: 8000, f1: 400, delay: 0.42, type: 'bandpass', q: 0.6 });
          tone({ type: 'square', f0: 200, f1: 40, dur: 0.3, vol: 0.2, delay: 0.42 });
          break;
        case 'lightning':
          for (let i = 0; i < 5; i++) noise({ dur: 0.08, vol: 0.4, f0: 5000, f1: 1500, delay: i * 0.07 + Math.random() * 0.03, type: 'bandpass', q: 2 });
          break;
        case 'needle':
          tone({ type: 'sine', f0: 3200, f1: 1800, dur: 0.08, vol: 0.06 });
          break;
        case 'twin':
          tone({ type: 'sawtooth', f0: 1500, f1: 200, dur: 0.4, vol: 0.1 });
          tone({ type: 'sawtooth', f0: 1520, f1: 210, dur: 0.4, vol: 0.1, delay: 0.03 });
          break;
        case 'spread':
          noise({ dur: 0.25, vol: 0.4, f0: 6000, f1: 600, type: 'bandpass', q: 0.8 });
          tone({ type: 'square', f0: 700, f1: 120, dur: 0.2, vol: 0.12 });
          break;
        case 'plasma':
          tone({ type: 'sine', f0: 120, f1: 520, dur: 0.25, vol: 0.2 });
          tone({ type: 'triangle', f0: 520, f1: 90, dur: 0.45, vol: 0.18, delay: 0.25 });
          break;
        case 'orbital':
          tone({ type: 'sine', f0: 400, f1: 1600, dur: 0.45, vol: 0.12 });
          noise({ dur: 0.6, vol: 0.6, f0: 9000, f1: 200, delay: 0.45 });
          tone({ type: 'sawtooth', f0: 220, f1: 30, dur: 0.6, vol: 0.25, delay: 0.45 });
          break;
        case 'cloaked':
          noise({ dur: 0.45, vol: 0.25, f0: 2000, f1: 6000, type: 'bandpass', q: 3 });
          break;
        default:
          tone({ type: 'sawtooth', f0: 1800, f1: 140, dur: 0.5, vol: 0.16 });
          tone({ type: 'square', f0: 900, f1: 90, dur: 0.45, vol: 0.06 });
      }
    },
    boom(size = 1) {
      noise({ dur: 0.7 * size, vol: 0.55, f0: 2500, f1: 60 });
      tone({ type: 'sine', f0: 110, f1: 28, dur: 0.6 * size, vol: 0.5 });
    },
    fizzle() { noise({ dur: 0.6, vol: 0.3, f0: 6000, f1: 800, type: 'highpass' }); tone({ type: 'sine', f0: 900, f1: 120, dur: 0.5, vol: 0.12 }); },
    move(dash) { tone({ type: 'sine', f0: dash ? 300 : 420, f1: dash ? 1200 : 640, dur: dash ? 0.25 : 0.1, vol: 0.12 }); },
    tick() { tone({ type: 'triangle', f0: 1200, f1: 1600, dur: 0.05, vol: 0.08 }); },
    clash() { tone({ type: 'square', f0: 220, f1: 330, dur: 0.12, vol: 0.1 }); tone({ type: 'square', f0: 330, f1: 220, dur: 0.12, vol: 0.1, delay: 0.12 }); },
    deflect() { tone({ type: 'triangle', f0: 2400, f1: 1300, dur: 0.35, vol: 0.14 }); tone({ type: 'sine', f0: 3100, f1: 2900, dur: 0.5, vol: 0.06 }); noise({ dur: 0.15, vol: 0.25, f0: 7000, f1: 3000, type: 'highpass' }); },
    pop() { noise({ dur: 0.25, vol: 0.18, f0: 4000, f1: 300 }); },
    win() { [523, 659, 784, 1047].forEach((f, i) => tone({ type: 'triangle', f0: f, dur: 0.3, vol: 0.18, delay: i * 0.12 })); },
    lose() { [392, 330, 262, 196].forEach((f, i) => tone({ type: 'sawtooth', f0: f, f1: f * 0.97, dur: 0.35, vol: 0.1, delay: i * 0.16 })); },
    turn() { tone({ type: 'sine', f0: 880, f1: 1320, dur: 0.12, vol: 0.1 }); },
    get muted() { return muted; },
    toggle() { muted = !muted; try { localStorage.setItem('bfs_muted', muted ? '1' : '0'); } catch {} return muted; },
  };
  return S;
})();
