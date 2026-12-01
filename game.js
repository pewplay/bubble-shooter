// ================================================================
//  BUBBLE SHOOTER — PewPlay
//  @bg #0f2a44
//  @accent #6fe0ff
//  @files art.js
//  Mira, rimbalza sulle pareti e unisci tre bolle dello stesso colore.
//  Le bolle che restano appese a niente cadono. Livelli o infinito.
// ================================================================
(function () {
  'use strict';
  const { clamp, sfx, store, lerp } = PP;
  const A = PP.art;

  const GAME_ID = 'bubble-shooter';
  const COLS = 11;
  const MODES = [{ label: 'Levels', desc: 'Clear the board, level after level' }, { label: 'Endless', desc: 'A new row every few shots' }];
  const COLORS = ['#ff4d6d', '#ffb830', '#3ddc84', '#3aa8ff', '#b46cff', '#f5f5f5'];

  let mode = 0;
  let rows, shot, cur, nxt, aim, popping, droppingB, level, score, misses, shotsSince, over, cleared, descend, combo;
  let geo = {};

  // griglia: rows[r][c] = indice colore o -1; righe dispari spostate di mezzo diametro
  const width = r => (r % 2 ? COLS - 1 : COLS);
  function colorsInPlay() { const s = new Set(); rows.forEach(row => row.forEach(v => v >= 0 && s.add(v))); return [...s]; }
  function newBubble() {
    const inPlay = rows ? colorsInPlay() : [];
    const pool = inPlay.length ? inPlay : [...Array(numColors()).keys()];
    return pool[Math.floor(Math.random() * pool.length)];
  }
  const numColors = () => (mode === 0 ? Math.min(6, 3 + Math.floor((level + 1) / 2)) : 5);

  function buildLevel() {
    rows = [];
    const n = mode === 0 ? Math.min(10, 4 + level) : 6, k = numColors();
    for (let r = 0; r < n; r++) {
      const row = [];
      for (let c = 0; c < width(r); c++) {
        // gruppetti dello stesso colore: più piacevoli da giocare
        const prev = c > 0 ? row[c - 1] : -1, up = r > 0 ? rows[r - 1][Math.min(c, width(r - 1) - 1)] : -1;
        const roll = Math.random();
        row.push(roll < 0.35 && prev >= 0 ? prev : roll < 0.55 && up >= 0 ? up : Math.floor(Math.random() * k));
      }
      rows.push(row);
    }
    while (rows.length < 18) rows.push(new Array(width(rows.length)).fill(-1));
    descend = 0;
  }
  function start() {
    level = 1; score = 0; misses = 0; shotsSince = 0; over = false; popping = []; droppingB = []; combo = 0;
    buildLevel();
    cur = newBubble(); nxt = newBubble(); shot = null; aim = -Math.PI / 2;
    store.set('played', store.get('played', 0) + 1);
  }

  // ── GEOMETRIA ───────────────────────────────────
  function layout() {
    const W = PP.W, H = PP.H, top = 60;
    const fw = Math.min(W - 20, (H - top - 20) * 0.66, 620);
    const d = fw / COLS, r = d / 2, rh = d * 0.866;
    geo = { W, H, fw, fx: (W - fw) / 2, fy: top, fh: H - top - 10, d, r, rh, sx: W / 2, sy: H - Math.max(60, d * 1.6) };
  }
  const pos = (r, c) => ({ x: geo.fx + geo.r + c * geo.d + (r % 2 ? geo.r : 0), y: geo.fy + geo.r + (r + descend) * geo.rh });
  function nearestCell(x, y) {
    let r = Math.round((y - geo.fy - geo.r) / geo.rh - descend);
    r = clamp(r, 0, rows.length - 1);
    let best = null, bd = Infinity;
    for (let rr = Math.max(0, r - 1); rr <= Math.min(rows.length - 1, r + 1); rr++) for (let c = 0; c < width(rr); c++) {
      if (rows[rr][c] >= 0) continue;
      const p = pos(rr, c), d = Math.hypot(p.x - x, p.y - y);
      if (d < bd) { bd = d; best = [rr, c]; }
    }
    return best;
  }
  function neighbors(r, c) {
    const out = [], odd = r % 2;
    const cand = [[r, c - 1], [r, c + 1], [r - 1, odd ? c : c - 1], [r - 1, odd ? c + 1 : c], [r + 1, odd ? c : c - 1], [r + 1, odd ? c + 1 : c]];
    for (const [rr, cc] of cand) if (rr >= 0 && rr < rows.length && cc >= 0 && cc < width(rr)) out.push([rr, cc]);
    return out;
  }

  // ── TIRO ────────────────────────────────────────
  function fire() {
    if (shot || over || popping.length > 6) return;
    const sp = geo.d * 22;
    shot = { x: geo.sx, y: geo.sy, vx: Math.cos(aim) * sp, vy: Math.sin(aim) * sp, c: cur };
    cur = nxt; nxt = newBubble();
    sfx.tone(520, 0.05, 'triangle', 0.08, 760);
  }
  function swapNext() { if (shot) return; [cur, nxt] = [nxt, cur]; sfx.tone(380, 0.04, 'sine', 0.06); }
  function stick(cell) {
    const [r, c] = cell;
    rows[r][c] = shot.c;
    const color = shot.c;
    shot = null;
    sfx.tone(300, 0.04, 'triangle', 0.07);
    // gruppo dello stesso colore
    const group = [[r, c]], seen = new Set([r + ',' + c]);
    for (let k = 0; k < group.length; k++) for (const [nr, nc] of neighbors(...group[k])) { const key = nr + ',' + nc; if (!seen.has(key) && rows[nr][nc] === color) { seen.add(key); group.push([nr, nc]); } }
    if (group.length >= 3) {
      combo++;
      group.forEach(([gr, gc], i) => { popping.push({ ...pos(gr, gc), c: rows[gr][gc], t: -i * 0.03 }); rows[gr][gc] = -1; });
      const fell = dropFloating();
      const pts = group.length * 10 + fell * 20 * Math.max(1, fell > 3 ? 2 : 1);
      score += pts * (1 + (combo - 1) * 0.5);
      const p = pos(r, c);
      PP.floatText(`+${Math.round(pts * (1 + (combo - 1) * 0.5))}${fell ? `  ${fell} dropped` : ''}`, p.x, p.y, fell > 3 ? '#ffd166' : '#fff', 17 + Math.min(8, fell));
      sfx.tone(700 + group.length * 30, 0.1, 'sine', 0.09);
      misses = 0;
    } else { combo = 0; misses++; }
    shotsSince++;
    // fondo che scende
    const every = mode === 0 ? Math.max(5, 9 - level) : 6;
    if (shotsSince >= every) { shotsSince = 0; pushDown(); }
    if (colorsInPlay().length === 0) return levelDone();
    // troppo in basso?
    for (let rr = 0; rr < rows.length; rr++) if (rows[rr].some(v => v >= 0) && pos(rr, 0).y + geo.r > geo.sy - geo.d * 0.8) return lose();
    if (!colorsInPlay().includes(cur)) cur = newBubble();
    if (!colorsInPlay().includes(nxt)) nxt = newBubble();
  }
  function dropFloating() {
    const keep = new Set(), q = [];
    for (let c = 0; c < width(0); c++) if (rows[0][c] >= 0) { keep.add('0,' + c); q.push([0, c]); }
    for (let k = 0; k < q.length; k++) for (const [nr, nc] of neighbors(...q[k])) { const key = nr + ',' + nc; if (!keep.has(key) && rows[nr][nc] >= 0) { keep.add(key); q.push([nr, nc]); } }
    let n = 0;
    rows.forEach((row, r) => row.forEach((v, c) => { if (v >= 0 && !keep.has(r + ',' + c)) { const p = pos(r, c); droppingB.push({ ...p, c: v, vx: (Math.random() - 0.5) * 120, vy: -Math.random() * 120 }); row[c] = -1; n++; } }));
    if (n) setTimeout(() => sfx.tone(240, 0.2, 'sine', 0.06, 120), 100);
    return n;
  }
  function pushDown() {
    if (mode === 0) { descend += 1; PP.shake = 3; sfx.noise(0.15, 0.06, 600); return; }
    // infinito: nuova riga in cima
    const k = numColors();
    // mantiene la parità delle righe: due righe nuove per volta? no: si sposta tutto e si rigenera la parità
    const old = rows; rows = [];
    const first = new Array(COLS).fill(0).map(() => Math.floor(Math.random() * k));
    rows.push(first);
    // la vecchia riga 0 (11) diventa riga 1 (10): si scarta l'ultima bolla per mantenere la griglia
    for (let r = 0; r < old.length - 1; r++) { const w = width(r + 1); rows.push(old[r].slice(0, w).concat(new Array(Math.max(0, w - old[r].length)).fill(-1))); }
    PP.shake = 3; sfx.noise(0.15, 0.06, 600);
  }
  function levelDone() {
    const bonus = 500 + level * 100;
    score += bonus;
    PP.floatText(`Board clear! +${bonus}`, PP.W / 2, PP.H * 0.4, '#ffd166', 28);
    sfx.win();
    level++;
    buildLevel(); shotsSince = 0;
    cur = newBubble(); nxt = newBubble();
  }
  function lose() {
    over = true;
    const key = `best-${mode}`, b = store.get(key, 0), rec = score > b;
    if (rec) store.set(key, Math.round(score));
    sfx.lose();
    PP.game.overDelay = 900;
    PP.result({ title: 'The bubbles reached you', score: Math.round(score), record: rec && b > 0, best: Math.max(b, Math.round(score)), stats: mode === 0 ? [{ label: 'Level', value: level }] : [] });
  }

  // ── DISEGNO ─────────────────────────────────────
  function bubble(ctx, x, y, r, c) {
    const col = COLORS[c];
    A.ball(ctx, x, y, r * 0.96, col, { light: 0.5 });
    ctx.strokeStyle = A.alpha(A.shade(col, -0.5), 0.6); ctx.lineWidth = Math.max(1, r * 0.06);
    ctx.beginPath(); ctx.arc(x, y, r * 0.96, 0, Math.PI * 2); ctx.stroke();
    // riflesso secondario a mezzaluna
    ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = Math.max(1, r * 0.1);
    ctx.beginPath(); ctx.arc(x, y, r * 0.7, Math.PI * 0.15, Math.PI * 0.55); ctx.stroke();
  }
  function draw(ctx, W, H) {
    layout();
    // fondale marino
    const bg = ctx.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#0c3557'); bg.addColorStop(1, '#061524');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    ctx.save(); ctx.globalAlpha = 0.12; ctx.globalCompositeOperation = 'lighter';
    for (let k = 0; k < 5; k++) { const x = W * (0.15 + k * 0.18) + Math.sin(PP.time * 0.4 + k) * 30; const g = ctx.createLinearGradient(x, 0, x + 80, H); g.addColorStop(0, 'rgba(160,230,255,.9)'); g.addColorStop(1, 'rgba(160,230,255,0)'); ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + 50, 0); ctx.lineTo(x + 200, H); ctx.lineTo(x + 80, H); ctx.closePath(); ctx.fill(); }
    ctx.restore();
    for (let k = 0; k < 18; k++) { const y = (H - ((PP.time * (12 + k % 5 * 6) + k * 97) % (H + 40))); const x = (k * 71.3) % W + Math.sin(PP.time + k) * 8; ctx.strokeStyle = 'rgba(200,240,255,.25)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(x, y, 2 + k % 4, 0, Math.PI * 2); ctx.stroke(); }
    A.vignette(ctx, W, H, 0.55);
    const { fx, fy, fw, r, d, sx, sy } = geo;
    // pareti di vetro
    ctx.fillStyle = 'rgba(4,20,36,.45)'; ctx.fillRect(fx, fy, fw, sy + d - fy);
    ctx.strokeStyle = 'rgba(140,220,255,.35)'; ctx.lineWidth = 2; ctx.strokeRect(fx - 1, fy - 1, fw + 2, sy + d - fy);
    // linea limite
    ctx.setLineDash([6, 8]); ctx.strokeStyle = 'rgba(255,120,120,.35)'; ctx.beginPath(); ctx.moveTo(fx, sy - d * 0.8); ctx.lineTo(fx + fw, sy - d * 0.8); ctx.stroke(); ctx.setLineDash([]);
    if (!rows) return;
    // soffitto che scende
    if (descend) { const y = fy + descend * geo.rh; A.fillTex(ctx, 'metal', { color: '#5e7a8c' }, fx, fy, fw, y - fy); ctx.fillStyle = 'rgba(0,0,0,.3)'; ctx.fillRect(fx, y - 4, fw, 4); }
    for (let rr = 0; rr < rows.length; rr++) for (let c = 0; c < width(rr); c++) { const v = rows[rr][c]; if (v < 0) continue; const p = pos(rr, c); bubble(ctx, p.x, p.y, r, v); }
    for (const p of popping) { if (p.t < 0) { bubble(ctx, p.x, p.y, r, p.c); continue; } const k = p.t / 0.25; ctx.save(); ctx.globalAlpha = 1 - k; ctx.strokeStyle = COLORS[p.c]; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(p.x, p.y, r * (1 + k), 0, Math.PI * 2); ctx.stroke(); ctx.restore(); }
    for (const b of droppingB) bubble(ctx, b.x, b.y, r, b.c);
    // mira
    if (!shot && !over && PP.state === 'playing') {
      let x = sx, y = sy, vx = Math.cos(aim), vy = Math.sin(aim);
      ctx.fillStyle = 'rgba(255,255,255,.7)';
      for (let k = 0, step = 0; k < 40; k++) {
        x += vx * d * 0.55; y += vy * d * 0.55;
        if (x < fx + r) { x = fx + r; vx = -vx; } if (x > fx + fw - r) { x = fx + fw - r; vx = -vx; }
        if (y < fy) break;
        const hitB = rows.some((row, rr) => row.some((v, c) => v >= 0 && Math.hypot(pos(rr, c).x - x, pos(rr, c).y - y) < d * 0.85));
        ctx.globalAlpha = 1 - k / 40; ctx.beginPath(); ctx.arc(x, y, Math.max(1.5, r * 0.12), 0, Math.PI * 2); ctx.fill();
        if (hitB) break; step++;
      }
      ctx.globalAlpha = 1;
    }
    // cannone a conchiglia
    ctx.save(); ctx.translate(sx, sy); ctx.rotate(aim + Math.PI / 2);
    A.panel(ctx, -d * 0.28, -d * 1.2, d * 0.56, d * 1.05, d * 0.12, '#c7d6e0', { depth: 3 });
    ctx.restore();
    A.disc(ctx, sx, sy + d * 0.15, d * 0.85, '#2f5d7c', { depth: d * 0.15 });
    if (shot) bubble(ctx, shot.x, shot.y, r, shot.c); else bubble(ctx, sx, sy, r, cur);
    // prossima
    const nx = sx + d * 2.2, ny = sy + d * 0.45;
    bubble(ctx, nx, ny, r * 0.75, nxt);
    PP.text('next', nx, ny + r * 1.25, 10.5, 'rgba(255,255,255,.6)', 'center', 700);
    PP.drawFx();
    PP.text(`${Math.round(score)}`, 14, 26, 24, '#fff', 'left', 900);
    PP.text(mode === 0 ? `Level ${level} · best ${store.get(`best-${mode}`, 0)}` : `Endless · best ${store.get(`best-${mode}`, 0)}`, 14, 47, 11.5, 'rgba(255,255,255,.72)', 'left', 650);
    // spie dei tiri prima che scenda il soffitto
    const every = mode === 0 ? Math.max(5, 9 - level) : 6;
    for (let k = 0; k < every; k++) { ctx.fillStyle = k < every - shotsSince ? 'rgba(111,224,255,.85)' : 'rgba(255,255,255,.15)'; ctx.beginPath(); ctx.arc(sx - d * 2.2 - k * 12, sy + d * 0.45, 4, 0, Math.PI * 2); ctx.fill(); }
    A.grain(ctx, W, H, 0.035);
  }

  // ── INPUT ───────────────────────────────────────
  function setAim(p) {
    const a = Math.atan2(p.y - geo.sy, p.x - geo.sx);
    aim = clamp(a, -Math.PI + 0.14, -0.14);
    if (a > 0 && a < Math.PI / 2) aim = -0.14; else if (a >= Math.PI / 2) aim = -Math.PI + 0.14;
  }
  let pressed = false;
  function pointerDown(p) {
    if (!rows || over) return;
    if (Math.hypot(p.x - (geo.sx + geo.d * 2.2), p.y - (geo.sy + geo.d * 0.45)) < geo.d) return swapNext();
    pressed = true; setAim(p);
  }
  function pointerMove(p) { if (rows && (pressed || p.type === 'mouse')) setAim(p); }
  function pointerUp(p) { if (pressed) { pressed = false; setAim(p); if (p.y < geo.sy - geo.d * 0.3) fire(); } }
  function keyDown(code) {
    if (code === 'Space' || code === 'ArrowUp' || code === 'Enter') fire();
    else if (code === 'KeyS' || code === 'Tab') swapNext();
  }

  function update(dt) {
    if (!rows) return;
    if (PP.keys.ArrowLeft) aim = Math.max(-Math.PI + 0.14, aim - dt * 1.8);
    if (PP.keys.ArrowRight) aim = Math.min(-0.14, aim + dt * 1.8);
    for (const p of popping) p.t += dt;
    popping = popping.filter(p => p.t < 0.25);
    for (const b of droppingB) { b.vy += 1400 * dt; b.x += b.vx * dt; b.y += b.vy * dt; }
    droppingB = droppingB.filter(b => b.y < PP.H + 40);
    if (!shot) return;
    // integrazione a piccoli passi per non attraversare le bolle
    const steps = 6;
    for (let s = 0; s < steps && shot; s++) {
      shot.x += shot.vx * dt / steps; shot.y += shot.vy * dt / steps;
      const { fx, fw, r, fy } = geo;
      if (shot.x < fx + r) { shot.x = fx + r; shot.vx = Math.abs(shot.vx); sfx.tone(800, 0.02, 'sine', 0.03); }
      if (shot.x > fx + fw - r) { shot.x = fx + fw - r; shot.vx = -Math.abs(shot.vx); sfx.tone(800, 0.02, 'sine', 0.03); }
      let hit = shot.y < fy + r + descend * geo.rh;
      if (!hit) for (let rr = 0; rr < rows.length && !hit; rr++) for (let c = 0; c < width(rr); c++) { if (rows[rr][c] < 0) continue; const p = pos(rr, c); if (Math.hypot(p.x - shot.x, p.y - shot.y) < geo.d * 0.86) { hit = true; break; } }
      if (hit) { const cell = nearestCell(shot.x, shot.y); if (cell) stick(cell); else shot = null; }
    }
  }

  function demo(n) {
    start();
    if (n === 2) { level = 4; buildLevel(); }
    if (n) { score = [0, 1240, 6820, 300][n]; shotsSince = n === 2 ? 3 : 1; }
    aim = [-1.57, -1.2, -2.1, -0.6][n];
    cur = newBubble(); nxt = newBubble();
  }

  function icon(c, S) {
    const bg = c.createLinearGradient(0, 0, 0, S); bg.addColorStop(0, '#0c3557'); bg.addColorStop(1, '#061524'); c.fillStyle = bg; c.fillRect(0, 0, S, S);
    const r = S * 0.11;
    const P = [[0, 0, 0], [1, 0, 0], [2, 0, 3], [3, 0, 3], [0.5, 1, 1], [1.5, 1, 2], [2.5, 1, 3], [1, 2, 2], [2, 2, 4]];
    for (const [x, y, k] of P) bubble(c, S * 0.2 + x * r * 2, S * 0.18 + y * r * 1.75, r, k);
    bubble(c, S * 0.5, S * 0.82, r * 1.1, 1);
  }

  PP.run({
    id: GAME_ID,
    title: 'Bubble Shooter',
    intro: 'Aim and shoot bubbles to make groups of three or more of the same colour.\nBounce off the walls, and cut off whole clusters to drop them for big points.',
    stats: () => [{ label: 'Best', value: store.get(`best-${mode}`, 0), hi: true }, { label: 'Games', value: store.get('played', 0) }],
    choices: () => [{ label: 'Mode', style: 'cards', value: mode, options: MODES, onChange: i => { mode = i; store.set('mode', i); PP.showMain(); } }],
    pauseText: () => `${Math.round(score)} points`,
    init() { mode = store.get('mode', 0); },
    start, update, draw, pointerDown, pointerMove, pointerUp, keyDown, demo, icon,
  });
})();
