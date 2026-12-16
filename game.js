/*
 * Bubble Shooter — PewPlay original aim-and-pop puzzle, revised shell.
 * Core kept from the original game: hex grid, groups of three or more
 * pop, bubbles left hanging fall, combo, levels with a descending
 * ceiling, endless with new rows, swap current/next, dotted aim guide
 * with wall bounces. Everything (art, sound) is generated in code.
 * Rifacimento: zero-bar lagoon HUD (mode top-left, big score top-centre,
 * red fullscreen top-right also in the menu), menu in the game's own
 * aqua/bubble colours. Modes:
 * modes (Gentle / Classic levels / Endless x1.5), a symbol on every
 * bubble colour for colour-blind players, landing ghost on the guide,
 * Continue of the saved board, same-frame aim.
 */
(function () {
  'use strict';

  var GAME_ID = 'bubble-shooter';
  var TAU = Math.PI * 2;

  /* Storage: keys prefixed with the game id. Old keys kept: the old
     Levels best (best-0) is the Classic best, the old Endless best
     (best-1) is the Endless best; played/muted keep their formats
     (JSON-encoded, as the old kit wrote them). */
  var store = {
    get: function (k, d) {
      try {
        var v = localStorage.getItem(GAME_ID + ':' + k);
        if (v === null) return d;
        try { return JSON.parse(v); } catch (e) { return v; }
      } catch (e) { return d; }
    },
    set: function (k, v) {
      try { localStorage.setItem(GAME_ID + ':' + k, JSON.stringify(v)); } catch (e) { /* ignore */ }
    }
  };

  var COLS = 11;
  var COLORS = ['#ff4d6d', '#ffb830', '#3ddc84', '#3aa8ff', '#b46cff', '#f5f5f5'];
  var NAMES = ['pink ring', 'amber triangle', 'green diamond', 'blue square', 'violet cross', 'white crescent'];
  // Gentle: levels, fewer colours, slower ceiling, longer guide.
  // Classic: the original levels. Endless x1.5: the original endless,
  // score and a half again.
  var MODES = {
    gentle:  { label: 'Gentle',  kind: 'levels',  maxColors: 5, guide: 56, mult: 1,
               every: function (level) { return Math.max(8, 13 - level); } },
    classic: { label: 'Classic', kind: 'levels',  maxColors: 6, guide: 40, mult: 1,
               every: function (level) { return Math.max(5, 9 - level); } },
    endless: { label: 'Endless', kind: 'endless', maxColors: 5, guide: 40, mult: 1.5,
               every: function () { return 6; } }
  };
  var BEST_KEY = { gentle: 'best:gentle', classic: 'best-0', endless: 'best-1' };
  var mode = 'classic';
  (function () {
    var m = store.get('mode', 0);
    if (MODES[m]) mode = m;
    else if (m === 1) mode = 'endless';
  })();
  function modeConf() { return MODES[mode]; }
  var bests = {
    gentle: +store.get(BEST_KEY.gentle, 0) || 0,
    classic: +store.get(BEST_KEY.classic, 0) || 0,
    endless: +store.get(BEST_KEY.endless, 0) || 0
  };

  /* DOM */
  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d');
  var $ = function (id) { return document.getElementById(id); };
  var ui = {
    corner: $('corner'), btnPause: $('btn-pause'), btnSound: $('btn-sound'), btnFs: $('btn-fullscreen'),
    hudMode: $('hud-mode'), hudModeName: $('hud-mode-name'), hudModeSub: $('hud-mode-sub'),
    scoreboard: $('scoreboard'), sbScore: $('sb-score'), sbSub: $('sb-sub'),
    btnSwap: $('btn-swap'), btnSymbols: $('btn-symbols'), sr: $('sr-status'),
    start: $('start'), record: $('record'),
    continueRow: $('continue-row'), btnContinue: $('btn-continue'),
    overlay: $('overlay'), ovTitle: $('ov-title'), ovName: $('ov-name'),
    ovText: $('ov-text'), ovPrimary: $('ov-primary'), ovSecondary: $('ov-secondary')
  };
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var symbols = store.get('symbols', true) !== false;
  function isDark() { return document.documentElement.getAttribute('data-theme') === 'dark'; }
  function announce(msg) { if (ui.sr) ui.sr.textContent = msg; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  /* Sound: tiny Web Audio synth */
  var Snd = {
    ac: null, muted: store.get('muted', false) === true,
    init: function () {
      if (!this.ac) {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (AC) { try { this.ac = new AC(); } catch (e) { this.ac = null; } }
      }
      if (this.ac && this.ac.state === 'suspended') this.ac.resume();
    },
    setMuted: function (m) { this.muted = m; store.set('muted', m); },
    ok: function () { return this.ac && this.ac.state === 'running' && !this.muted; },
    tone: function (f0, f1, dur, type, vol, delay) {
      if (!this.ok()) return;
      var t = this.ac.currentTime + (delay || 0);
      var o = this.ac.createOscillator(), g = this.ac.createGain();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(f0, t);
      o.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
      g.gain.setValueAtTime(vol || 0.08, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(this.ac.destination);
      o.start(t); o.stop(t + dur + 0.02);
    },
    noise: function (dur, vol, freq, delay) {
      if (!this.ok()) return;
      var t = this.ac.currentTime + (delay || 0);
      var n = Math.floor(this.ac.sampleRate * dur);
      var buf = this.ac.createBuffer(1, n, this.ac.sampleRate);
      var ch = buf.getChannelData(0);
      for (var i = 0; i < n; i++) ch[i] = (Math.random() * 2 - 1) * (1 - i / n);
      var src = this.ac.createBufferSource(); src.buffer = buf;
      var f = this.ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq || 800;
      var g = this.ac.createGain(); g.gain.value = vol || 0.06;
      src.connect(f); f.connect(g); g.connect(this.ac.destination);
      src.start(t);
    },
    shoot: function () { this.tone(520, 760, 0.07, 'triangle', 0.07); },
    swap: function () { this.tone(380, 520, 0.06, 'sine', 0.06); },
    stick: function () { this.tone(300, 220, 0.05, 'triangle', 0.07); },
    bounce: function () { this.tone(800, 700, 0.03, 'sine', 0.025); },
    pop: function (n, combo) {
      var base = 620 + n * 30 + (combo - 1) * 60;
      this.tone(base, base * 1.5, 0.12, 'sine', 0.09);
      this.noise(0.08, 0.05, 2400);
    },
    drop: function () { this.tone(420, 140, 0.28, 'sine', 0.06, 0.08); },
    descend: function () { this.noise(0.16, 0.06, 500); this.tone(160, 90, 0.2, 'triangle', 0.06); },
    clear: function () { var s = this; [523, 659, 784, 1047].forEach(function (f, i) { s.tone(f, f, 0.16, 'triangle', 0.09, i * 0.09); }); },
    over: function () { var s = this; [392, 330, 262, 196].forEach(function (f, i) { s.tone(f, f * 0.94, 0.22, 'triangle', 0.09, i * 0.14); }); },
    click: function () { this.tone(660, 880, 0.05, 'sine', 0.05); }
  };

  /* State */
  var state = 'menu';           // menu | play | paused | ending | over
  var rows = null, shot = null, cur = 0, nxt = 1, aim = -Math.PI / 2;
  var popping = [], droppingB = [], popups = [];
  var level = 1, score = 0, combo = 0, shotsSince = 0, descend = 0;
  var shake = 0, endT = 0, time = 0, newBest = false;
  var geo = { W: 0, H: 0, fw: 0, fx: 0, fy: 60, d: 40, r: 20, rh: 35, sx: 0, sy: 0 };

  var width = function (r) { return r % 2 ? COLS - 1 : COLS; };
  function colorsInPlay() {
    var s = {}, out = [];
    rows.forEach(function (row) { row.forEach(function (v) { if (v >= 0 && !s[v]) { s[v] = 1; out.push(v); } }); });
    return out;
  }
  function numColors() {
    if (modeConf().kind === 'endless') return 5;
    return Math.min(modeConf().maxColors, 3 + Math.floor((level + 1) / 2));
  }
  function newBubble() {
    var inPlay = rows ? colorsInPlay() : [];
    var pool = inPlay.length ? inPlay : [];
    if (!pool.length) for (var i = 0; i < numColors(); i++) pool.push(i);
    return pool[Math.floor(Math.random() * pool.length)];
  }
  function buildLevel() {
    rows = [];
    var n = modeConf().kind === 'levels' ? Math.min(10, 4 + level) : 6, k = numColors();
    for (var r = 0; r < n; r++) {
      var row = [];
      for (var c = 0; c < width(r); c++) {
        var prev = c > 0 ? row[c - 1] : -1;
        var up = r > 0 ? rows[r - 1][Math.min(c, width(r - 1) - 1)] : -1;
        var roll = Math.random();
        row.push(roll < 0.35 && prev >= 0 ? prev : roll < 0.55 && up >= 0 ? up : Math.floor(Math.random() * k));
      }
      rows.push(row);
    }
    while (rows.length < 18) rows.push(new Array(width(rows.length)).fill(-1));
    descend = 0;
  }
  function menuBoard() {
    // calm deterministic board behind the start screen
    rows = [];
    var pat = [0, 0, 3, 3, 2, 2, 1, 1, 4, 4, 0];
    for (var r = 0; r < 6; r++) {
      var row = [];
      for (var c = 0; c < width(r); c++) row.push(pat[(c + r * 3) % pat.length] % 5);
      rows.push(row);
    }
    while (rows.length < 18) rows.push(new Array(width(rows.length)).fill(-1));
    descend = 0; cur = 2; nxt = 0; aim = -Math.PI / 2 - 0.35;
    shot = null; popping = []; droppingB = []; popups = [];
  }
  function resetGame() {
    level = 1; score = 0; combo = 0; shotsSince = 0;
    popping = []; droppingB = []; popups = []; shot = null;
    buildLevel();
    cur = newBubble(); nxt = newBubble(); aim = -Math.PI / 2;
  }

  /* Geometry */
  function layout() {
    var W = window.innerWidth, H = window.innerHeight;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var top = W < 560 ? 164 : (H < 520 ? 92 : 120);   // clear the mode/score/topbar row
    var fw = Math.min(W - 24, (H - top - 8) * 0.7, 620);
    var d = fw / COLS, r = d / 2, rh = d * 0.866;
    geo = { W: W, H: H, fw: fw, fx: (W - fw) / 2, fy: top, d: d, r: r, rh: rh,
            sx: W / 2, sy: H - Math.max(54, d * 1.55) };
  }
  function pos(r, c) {
    return { x: geo.fx + geo.r + c * geo.d + (r % 2 ? geo.r : 0),
             y: geo.fy + geo.r + (r + descend) * geo.rh };
  }
  function nearestCell(x, y) {
    var r = clamp(Math.round((y - geo.fy - geo.r) / geo.rh - descend), 0, rows.length - 1);
    var best = null, bd = Infinity;
    for (var rr = Math.max(0, r - 1); rr <= Math.min(rows.length - 1, r + 1); rr++)
      for (var c = 0; c < width(rr); c++) {
        if (rows[rr][c] >= 0) continue;
        var p = pos(rr, c), dd = Math.hypot(p.x - x, p.y - y);
        if (dd < bd) { bd = dd; best = [rr, c]; }
      }
    return best;
  }
  function neighbors(r, c) {
    var out = [], odd = r % 2;
    var cand = [[r, c - 1], [r, c + 1], [r - 1, odd ? c : c - 1], [r - 1, odd ? c + 1 : c],
                [r + 1, odd ? c : c - 1], [r + 1, odd ? c + 1 : c]];
    cand.forEach(function (rc) {
      if (rc[0] >= 0 && rc[0] < rows.length && rc[1] >= 0 && rc[1] < width(rc[0])) out.push(rc);
    });
    return out;
  }
  function groupAt(board, r, c) {
    var color = board[r][c], group = [[r, c]], seen = {};
    seen[r + ',' + c] = 1;
    for (var k = 0; k < group.length; k++)
      neighbors(group[k][0], group[k][1]).forEach(function (rc) {
        var key = rc[0] + ',' + rc[1];
        if (!seen[key] && board[rc[0]][rc[1]] === color) { seen[key] = 1; group.push(rc); }
      });
    return group;
  }
  function floatingOn(board) {
    var keep = {}, q = [];
    for (var c = 0; c < width(0); c++) if (board[0][c] >= 0) { keep['0,' + c] = 1; q.push([0, c]); }
    for (var k = 0; k < q.length; k++)
      neighbors(q[k][0], q[k][1]).forEach(function (rc) {
        var key = rc[0] + ',' + rc[1];
        if (!keep[key] && board[rc[0]][rc[1]] >= 0) { keep[key] = 1; q.push(rc); }
      });
    var out = [];
    board.forEach(function (row, r) {
      row.forEach(function (v, c) { if (v >= 0 && !keep[r + ',' + c]) out.push([r, c]); });
    });
    return out;
  }

  /* Shooting */
  function fire() {
    if (state !== 'play' || shot || popping.length > 6) return;
    var sp = geo.d * 22;
    shot = { x: geo.sx, y: geo.sy, vx: Math.cos(aim) * sp, vy: Math.sin(aim) * sp, c: cur };
    cur = nxt; nxt = newBubble();
    Snd.shoot();
    refreshCorner();
  }
  function swapNext() {
    if (state !== 'play' || shot) return;
    var t = cur; cur = nxt; nxt = t;
    Snd.swap();
    announce('Swapped. Shooting ' + NAMES[cur] + ', next ' + NAMES[nxt] + '.');
  }
  function stick(cell) {
    var r = cell[0], c = cell[1], color = shot.c;
    rows[r][c] = color;
    shot = null;
    Snd.stick();
    var group = groupAt(rows, r, c);
    if (group.length >= 3) {
      combo++;
      group.forEach(function (rc, i) {
        var p = pos(rc[0], rc[1]);
        popping.push({ x: p.x, y: p.y, c: rows[rc[0]][rc[1]], t: -i * 0.03 });
        rows[rc[0]][rc[1]] = -1;
      });
      var fellCells = floatingOn(rows);
      fellCells.forEach(function (rc) {
        var p = pos(rc[0], rc[1]);
        droppingB.push({ x: p.x, y: p.y, c: rows[rc[0]][rc[1]],
                         vx: reduced ? 0 : (Math.random() - 0.5) * 120, vy: reduced ? 40 : -Math.random() * 120 });
        rows[rc[0]][rc[1]] = -1;
      });
      var fell = fellCells.length;
      var pts = group.length * 10 + fell * 20 * (fell > 3 ? 2 : 1);
      var gained = Math.round(pts * (1 + (combo - 1) * 0.5) * modeConf().mult);
      score += gained;
      var p0 = pos(r, c);
      popups.push({ text: '+' + gained + (fell ? '  ' + fell + ' dropped' : '') + (combo > 1 ? '  combo x' + combo : ''),
                    x: p0.x, y: p0.y, t: 0, big: fell > 3 });
      Snd.pop(group.length, combo);
      if (fell) Snd.drop();
      announce('Popped ' + group.length + (fell ? ', ' + fell + ' dropped' : '') + '. Score ' + score + '.');
    } else {
      combo = 0;
    }
    shotsSince++;
    if (shotsSince >= modeConf().every(level)) { shotsSince = 0; pushDown(); }
    if (colorsInPlay().length === 0) { levelDone(); saveRun(); refreshCorner(); return; }
    for (var rr = 0; rr < rows.length; rr++)
      if (rows[rr].some(function (v) { return v >= 0; }) && pos(rr, 0).y + geo.r > geo.sy - geo.d * 0.8) {
        lose(); return;
      }
    if (colorsInPlay().indexOf(cur) < 0) cur = newBubble();
    if (colorsInPlay().indexOf(nxt) < 0) nxt = newBubble();
    saveRun();
    refreshCorner();
  }
  function pushDown() {
    if (modeConf().kind === 'levels') {
      descend += 1;
    } else {
      // endless: a new row on top; old rows shift down one parity step
      var k = numColors(), old = rows;
      rows = [new Array(COLS).fill(0).map(function () { return Math.floor(Math.random() * k); })];
      for (var r = 0; r < old.length - 1; r++) {
        var w = width(r + 1);
        rows.push(old[r].slice(0, w).concat(new Array(Math.max(0, w - old[r].length)).fill(-1)));
      }
    }
    if (!reduced) shake = 3;
    Snd.descend();
    announce(modeConf().kind === 'levels' ? 'The ceiling moved down.' : 'A new row of bubbles arrived.');
  }
  function levelDone() {
    var bonus = Math.round((500 + level * 100) * modeConf().mult);
    score += bonus;
    popups.push({ text: 'Board clear! +' + bonus, x: geo.W / 2, y: geo.H * 0.4, t: 0, big: true });
    Snd.clear();
    level++;
    buildLevel();
    shotsSince = 0; combo = 0;
    cur = newBubble(); nxt = newBubble();
    announce('Board clear, bonus ' + bonus + '. Level ' + level + '.');
  }
  function lose() {
    state = 'ending';
    endT = 0;
    if (!reduced) shake = 6;
    Snd.over();
    clearRun();
    newBest = score > bests[mode];
    if (newBest) {
      bests[mode] = score;
      store.set(BEST_KEY[mode], score);
    }
    refreshCorner();
  }
  function lowestY() {
    var y = -Infinity;
    for (var rr = 0; rr < rows.length; rr++)
      if (rows[rr].some(function (v) { return v >= 0; })) y = Math.max(y, pos(rr, 0).y + geo.r);
    return y;
  }

  /* Simulate a shot at an angle without changing the board (guide
     ghost + tests/autopilot). Returns stick cell, pop group, drops. */
  function simulate(angle, color) {
    var sp = geo.d * 22;
    var x = geo.sx, y = geo.sy, vx = Math.cos(angle) * sp, vy = Math.sin(angle) * sp;
    var dt = 1 / 240, cell = null;
    for (var i = 0; i < 240 * 4 && !cell; i++) {
      x += vx * dt; y += vy * dt;
      if (x < geo.fx + geo.r) { x = geo.fx + geo.r; vx = Math.abs(vx); }
      if (x > geo.fx + geo.fw - geo.r) { x = geo.fx + geo.fw - geo.r; vx = -Math.abs(vx); }
      var hit = y < geo.fy + geo.r + descend * geo.rh;
      if (!hit)
        for (var rr = 0; rr < rows.length && !hit; rr++)
          for (var c = 0; c < width(rr); c++) {
            if (rows[rr][c] < 0) continue;
            var p = pos(rr, c);
            if (Math.hypot(p.x - x, p.y - y) < geo.d * 0.86) { hit = true; break; }
          }
      if (hit) cell = nearestCell(x, y);
    }
    if (!cell) return null;
    var board = rows.map(function (row) { return row.slice(); });
    board[cell[0]][cell[1]] = color;
    var group = groupAt(board, cell[0], cell[1]);
    var fell = 0;
    if (group.length >= 3) {
      group.forEach(function (rc) { board[rc[0]][rc[1]] = -1; });
      fell = floatingOn(board).length;
    }
    return { cell: cell, group: group.length, fell: fell };
  }

  function update(dt) {
    if (state === 'ending') {
      endT += dt;
      if (endT > 0.9) showOver();
    }
    if (state !== 'play' && state !== 'ending' && state !== 'menu') return;
    if (keys.left) aim = Math.max(-Math.PI + 0.14, aim - dt * 1.8);
    if (keys.right) aim = Math.min(-0.14, aim + dt * 1.8);
    popping.forEach(function (p) { p.t += dt; });
    popping = popping.filter(function (p) { return p.t < 0.25; });
    droppingB.forEach(function (b) { b.vy += 1400 * dt; b.x += b.vx * dt; b.y += b.vy * dt; });
    droppingB = droppingB.filter(function (b) { return b.y < geo.H + 40; });
    popups.forEach(function (p) { p.t += dt; p.y -= 34 * dt; });
    popups = popups.filter(function (p) { return p.t < 1.15; });
    if (shake > 0) shake = Math.max(0, shake - dt * 14);
    if (!shot || state !== 'play') return;
    var steps = 6;
    for (var s = 0; s < steps && shot; s++) {
      shot.x += shot.vx * dt / steps;
      shot.y += shot.vy * dt / steps;
      if (shot.x < geo.fx + geo.r) { shot.x = geo.fx + geo.r; shot.vx = Math.abs(shot.vx); Snd.bounce(); }
      if (shot.x > geo.fx + geo.fw - geo.r) { shot.x = geo.fx + geo.fw - geo.r; shot.vx = -Math.abs(shot.vx); Snd.bounce(); }
      var hit = shot.y < geo.fy + geo.r + descend * geo.rh;
      if (!hit)
        for (var rr = 0; rr < rows.length && !hit; rr++)
          for (var c = 0; c < width(rr); c++) {
            if (rows[rr][c] < 0) continue;
            var p = pos(rr, c);
            if (Math.hypot(p.x - shot.x, p.y - shot.y) < geo.d * 0.86) { hit = true; break; }
          }
      if (hit) {
        var cell = nearestCell(shot.x, shot.y);
        if (cell) stick(cell); else shot = null;
      }
    }
  }

  /* Drawing */
  function shade(hex, f) {
    var n = parseInt(hex.slice(1), 16);
    var r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    function ch(v) { return clamp(Math.round(f >= 0 ? v + (255 - v) * f : v * (1 + f)), 0, 255); }
    return 'rgb(' + ch(r) + ',' + ch(g) + ',' + ch(b) + ')';
  }
  function symbol(c, x, y, r) {
    var s = r * 0.42;
    ctx.save();
    ctx.fillStyle = c === 5 ? '#33506e' : 'rgba(255,255,255,.92)';
    ctx.strokeStyle = ctx.fillStyle;
    ctx.lineWidth = Math.max(1.6, r * 0.14);
    ctx.beginPath();
    if (c === 0) { ctx.arc(x, y, s * 0.72, 0, TAU); ctx.stroke(); }
    else if (c === 1) { ctx.moveTo(x, y - s); ctx.lineTo(x + s * 0.9, y + s * 0.75); ctx.lineTo(x - s * 0.9, y + s * 0.75); ctx.closePath(); ctx.fill(); }
    else if (c === 2) { ctx.moveTo(x, y - s); ctx.lineTo(x + s * 0.8, y); ctx.lineTo(x, y + s); ctx.lineTo(x - s * 0.8, y); ctx.closePath(); ctx.fill(); }
    else if (c === 3) { ctx.rect(x - s * 0.75, y - s * 0.75, s * 1.5, s * 1.5); ctx.fill(); }
    else if (c === 4) {
      ctx.lineCap = 'round';
      ctx.moveTo(x - s * 0.8, y); ctx.lineTo(x + s * 0.8, y);
      ctx.moveTo(x, y - s * 0.8); ctx.lineTo(x, y + s * 0.8);
      ctx.stroke();
    } else {
      ctx.arc(x, y, s * 0.85, Math.PI * 0.35, Math.PI * 1.65);
      ctx.arc(x + s * 0.45, y, s * 0.68, Math.PI * 1.5, Math.PI * 0.5, true);
      ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }
  function bubble(x, y, r, c, alpha) {
    var col = COLORS[c];
    ctx.save();
    if (alpha !== undefined) ctx.globalAlpha = alpha;
    var g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
    g.addColorStop(0, shade(col, 0.55));
    g.addColorStop(0.55, col);
    g.addColorStop(1, shade(col, -0.32));
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r * 0.96, 0, TAU); ctx.fill();
    ctx.strokeStyle = shade(col, -0.45);
    ctx.lineWidth = Math.max(1, r * 0.06);
    ctx.beginPath(); ctx.arc(x, y, r * 0.96, 0, TAU); ctx.stroke();
    if (symbols) symbol(c, x, y + r * 0.08, r);
    ctx.strokeStyle = 'rgba(255,255,255,.4)';
    ctx.lineWidth = Math.max(1, r * 0.1);
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.arc(x, y, r * 0.7, Math.PI * 1.08, Math.PI * 1.42); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.75)';
    ctx.beginPath();
    ctx.ellipse(x - r * 0.38, y - r * 0.48, r * 0.2, r * 0.11, -0.6, 0, TAU);
    ctx.fill();
    ctx.restore();
  }
  function text(str, x, y, size, color, align, weight) {
    ctx.save();
    ctx.font = (weight || 700) + ' ' + size + 'px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    ctx.textAlign = align || 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(str, x, y);
    ctx.restore();
  }
  function render() {
    var W = geo.W, H = geo.H;
    var dark = isDark();
    var bg = ctx.createLinearGradient(0, 0, 0, H);
    if (dark) { bg.addColorStop(0, '#0c3557'); bg.addColorStop(1, '#061524'); }
    else { bg.addColorStop(0, '#bfe6f5'); bg.addColorStop(1, '#5fa8c9'); }
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    if (shake > 0 && !reduced) ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
    // light rays + rising bubbles (still when reduced-motion)
    var t = reduced ? 0 : time;
    ctx.save();
    ctx.globalAlpha = dark ? 0.1 : 0.16;
    ctx.globalCompositeOperation = 'lighter';
    for (var k = 0; k < 5; k++) {
      var x = W * (0.15 + k * 0.18) + Math.sin(t * 0.4 + k) * 30;
      var g = ctx.createLinearGradient(x, 0, x + 80, H);
      g.addColorStop(0, 'rgba(190,240,255,.9)');
      g.addColorStop(1, 'rgba(190,240,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(x, 0); ctx.lineTo(x + 50, 0); ctx.lineTo(x + 200, H); ctx.lineTo(x + 80, H);
      ctx.closePath(); ctx.fill();
    }
    ctx.restore();
    ctx.strokeStyle = dark ? 'rgba(200,240,255,.25)' : 'rgba(255,255,255,.5)';
    ctx.lineWidth = 1;
    for (var i = 0; i < 18; i++) {
      var by = H - ((t * (12 + i % 5 * 6) + i * 97) % (H + 40));
      var bx = (i * 71.3) % W + Math.sin(t + i) * 8;
      ctx.beginPath(); ctx.arc(bx, by, 2 + i % 4, 0, TAU); ctx.stroke();
    }
    var fx = geo.fx, fy = geo.fy, fw = geo.fw, r = geo.r, d = geo.d, sx = geo.sx, sy = geo.sy;
    // lagoon floor: sand, coral and seaweed outside the glass
    ctx.fillStyle = dark ? '#8a6f45' : '#ecd9a8';
    ctx.beginPath();
    ctx.moveTo(0, H); ctx.lineTo(0, H - 26);
    for (var wx = 0; wx <= W; wx += 40) ctx.lineTo(wx, H - 26 - Math.sin(wx * 0.02 + 1) * 7);
    ctx.lineTo(W, H); ctx.closePath(); ctx.fill();
    function weed(x, h, col, ph) {
      ctx.strokeStyle = col; ctx.lineWidth = 7; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(x, H - 18);
      ctx.quadraticCurveTo(x + Math.sin(t * 1.1 + ph) * 12, H - 18 - h * 0.55,
                           x + Math.sin(t * 1.1 + ph + 0.7) * 18, H - 18 - h);
      ctx.stroke();
    }
    function coral(x, col) {
      ctx.strokeStyle = col; ctx.lineWidth = 6; ctx.lineCap = 'round';
      [[0, 34, -14], [0, 44, 4], [0, 30, 18]].forEach(function (b) {
        ctx.beginPath(); ctx.moveTo(x, H - 20);
        ctx.quadraticCurveTo(x + b[2] * 0.4, H - 20 - b[1] * 0.6, x + b[2], H - 20 - b[1]); ctx.stroke();
      });
    }
    if (fx > 56) { weed(30, 92, dark ? '#1d7a5c' : '#2a9d74', 0); weed(52, 64, dark ? '#166b6e' : '#35b5a8', 2); coral(fx - 34, '#ff7a8a'); }
    if (W - fx - fw > 56) { weed(W - 30, 84, dark ? '#1d7a5c' : '#2a9d74', 1); weed(W - 54, 58, dark ? '#166b6e' : '#35b5a8', 3); coral(fx + fw + 34, '#ffb830'); }
    // glass walls
    ctx.fillStyle = dark ? 'rgba(4,20,36,.45)' : 'rgba(255,255,255,.28)';
    ctx.beginPath(); ctx.roundRect(fx, fy, fw, sy + d - fy, 14); ctx.fill();
    ctx.strokeStyle = dark ? 'rgba(140,220,255,.55)' : 'rgba(12,74,115,.55)';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.roundRect(fx - 1, fy - 1, fw + 2, sy + d - fy, 15); ctx.stroke();
    ctx.fillStyle = dark ? 'rgba(140,220,255,.18)' : 'rgba(255,255,255,.5)';
    ctx.fillRect(fx + 8, fy + 10, 5, Math.max(0, sy - fy - 30));
    // danger line + warning triangle when the stack gets close
    var lineY = sy - d * 0.8;
    ctx.save();
    ctx.setLineDash([6, 8]);
    ctx.strokeStyle = 'rgba(255,90,90,.55)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(fx, lineY); ctx.lineTo(fx + fw, lineY); ctx.stroke();
    ctx.restore();
    if (rows && state !== 'menu' && lowestY() > lineY - geo.rh * 2) {
      var wx = fx + fw - 16, wy = lineY - 14;
      ctx.fillStyle = '#ffb830';
      ctx.strokeStyle = '#7a5200';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(wx, wy - 11); ctx.lineTo(wx + 11, wy + 9); ctx.lineTo(wx - 11, wy + 9);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      text('!', wx, wy + 3, 13, '#4a3200', 'center', 900);
    }
    if (!rows) { ctx.restore(); return; }
    if (descend) {
      var cy = fy + descend * geo.rh;
      ctx.fillStyle = dark ? '#3d5a6e' : '#7fa6ba';
      ctx.fillRect(fx, fy, fw, cy - fy);
      ctx.fillStyle = 'rgba(0,0,0,.25)';
      for (var px = fx + 8; px < fx + fw - 4; px += 26) ctx.fillRect(px, fy + 4, 12, Math.max(0, cy - fy - 8));
      ctx.fillStyle = 'rgba(0,0,0,.35)';
      ctx.fillRect(fx, cy - 4, fw, 4);
    }
    for (var rr = 0; rr < rows.length; rr++)
      for (var c = 0; c < width(rr); c++) {
        var v = rows[rr][c];
        if (v < 0) continue;
        var p = pos(rr, c);
        bubble(p.x, p.y, r, v);
      }
    popping.forEach(function (p) {
      if (p.t < 0) { bubble(p.x, p.y, r, p.c); return; }
      var kk = p.t / 0.25;
      ctx.save();
      ctx.globalAlpha = 1 - kk;
      ctx.strokeStyle = COLORS[p.c];
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(p.x, p.y, r * (1 + kk), 0, TAU); ctx.stroke();
      ctx.restore();
    });
    droppingB.forEach(function (b) { bubble(b.x, b.y, r, b.c); });
    // aim guide with bounces + landing ghost
    if (!shot && state === 'play') {
      var gx = sx, gy = sy, vx = Math.cos(aim), vy = Math.sin(aim);
      ctx.fillStyle = dark ? 'rgba(255,255,255,.75)' : 'rgba(10,50,80,.65)';
      for (var s2 = 0; s2 < modeConf().guide; s2++) {
        gx += vx * d * 0.55; gy += vy * d * 0.55;
        if (gx < fx + r) { gx = fx + r; vx = -vx; }
        if (gx > fx + fw - r) { gx = fx + fw - r; vx = -vx; }
        if (gy < fy) break;
        var hitB = false;
        for (var r2 = 0; r2 < rows.length && !hitB; r2++)
          for (var c2 = 0; c2 < width(r2); c2++) {
            if (rows[r2][c2] < 0) continue;
            var pp = pos(r2, c2);
            if (Math.hypot(pp.x - gx, pp.y - gy) < d * 0.85) { hitB = true; break; }
          }
        ctx.save();
        ctx.globalAlpha = 1 - s2 / modeConf().guide;
        ctx.beginPath(); ctx.arc(gx, gy, Math.max(1.5, r * 0.12), 0, TAU); ctx.fill();
        ctx.restore();
        if (hitB) break;
      }
      var sim = simulate(aim, cur);
      if (sim) {
        var gp = pos(sim.cell[0], sim.cell[1]);
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = sim.group >= 3 ? '#ffd166' : (dark ? 'rgba(255,255,255,.8)' : 'rgba(10,50,80,.7)');
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(gp.x, gp.y, r * 0.96, 0, TAU); ctx.stroke();
        ctx.restore();
        bubble(gp.x, gp.y, r, cur, 0.35);
      }
    }
    // shell launcher
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(aim + Math.PI / 2);
    ctx.fillStyle = dark ? '#c7d6e0' : '#e8f2f8';
    ctx.strokeStyle = dark ? '#5e7a8c' : '#7fa6ba';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(-d * 0.28, -d * 1.2, d * 0.56, d * 1.05, d * 0.12);
    ctx.fill(); ctx.stroke();
    ctx.restore();
    ctx.fillStyle = dark ? '#2f5d7c' : '#4a86ad';
    ctx.beginPath(); ctx.ellipse(sx, sy + d * 0.28, d * 0.85, d * 0.42, 0, 0, TAU); ctx.fill();
    if (shot) bubble(shot.x, shot.y, r, shot.c);
    else if (state !== 'over') bubble(sx, sy, r, cur);
    // next bubble (tap to swap)
    var nx = sx + d * 2.2, ny = sy + d * 0.3;
    bubble(nx, ny, r * 0.75, nxt);
    text('next', nx, ny + r * 1.15, 10.5, dark ? 'rgba(255,255,255,.65)' : 'rgba(10,50,80,.7)', 'center', 700);
    // shots left before the ceiling/row moves
    var every = modeConf().every(level);
    for (var k2 = 0; k2 < every; k2++) {
      ctx.fillStyle = k2 < every - shotsSince ? 'rgba(111,224,255,.9)' : (dark ? 'rgba(255,255,255,.15)' : 'rgba(10,50,80,.18)');
      ctx.beginPath();
      ctx.arc(sx - d * 1.6 - k2 * 13, sy + d * 0.45, 4, 0, TAU);
      ctx.fill();
    }
    popups.forEach(function (p) {
      ctx.save();
      ctx.globalAlpha = 1 - p.t / 1.15;
      text(p.text, p.x, p.y, p.big ? 24 : 17, p.big ? '#ffd166' : (dark ? '#fff' : '#0a3a5c'), 'center', 900);
      ctx.restore();
    });
    ctx.restore();
    syncHud();
  }
  var hudKey = '';
  function syncHud() {
    var inGame = state !== 'menu';
    show(ui.hudMode, inGame); show(ui.scoreboard, inGame);
    ui.corner.classList.toggle('in-game', inGame);
    if (!inGame) { hudKey = ''; return; }
    var key = mode + '|' + level + '|' + score + '|' + combo + '|' + bests[mode];
    if (key === hudKey) return;
    hudKey = key;
    ui.hudModeName.textContent = modeConf().label + (mode === 'endless' ? ' ×1.5' : '');
    ui.hudModeSub.textContent = (modeConf().kind === 'levels' ? 'Level ' + level : 'New row every 6 shots') +
      (combo > 1 ? ' · combo ×' + combo : '');
    ui.sbScore.textContent = score;
    ui.sbSub.textContent = 'Best ' + bests[mode];
  }

  /* UI / state transitions */
  function show(el, on) { el.classList.toggle('hidden', !on); }
  function refreshCorner() {
    ui.btnSwap.disabled = !(state === 'play' && !shot);
    ui.btnSymbols.setAttribute('aria-pressed', symbols ? 'true' : 'false');
    ui.btnSound.setAttribute('aria-pressed', Snd.muted ? 'false' : 'true');
    ui.btnSound.setAttribute('aria-label', Snd.muted ? 'Sound off' : 'Sound on');
  }
  function refreshStart() {
    ui.record.textContent =
      'Best — Gentle ' + bests.gentle + ' · Classic ' + bests.classic + ' · Endless ' + bests.endless +
      '.';
    var run = loadRun();
    show(ui.continueRow, !!run);
    if (run) ui.btnContinue.textContent =
      'Continue · ' + MODES[run.mode].label +
      (MODES[run.mode].kind === 'levels' ? ' level ' + run.level : '') +
      ' · ' + run.score + ' points';
  }
  function showStart() {
    state = 'menu';
    keys.left = keys.right = false;
    pressed = false;
    menuBoard();
    show(ui.start, true);
    show(ui.overlay, false);
    refreshStart();
  }
  function startGame(m, resume) {
    Snd.init();
    Snd.click();
    if (m && MODES[m]) { mode = m; store.set('mode', mode); }
    resetGame();
    if (resume) restoreRun(resume);
    else store.set('played', (+store.get('played', 0) || 0) + 1);
    state = 'play';
    show(ui.start, false);
    show(ui.overlay, false);
    refreshCorner();
    announce(modeConf().label + (modeConf().kind === 'levels' ? ' level ' + level : '') +
             '. Shooting ' + NAMES[cur] + ', next ' + NAMES[nxt] + '.');
    saveRun();
  }
  function pauseGame() {
    if (state !== 'play') return;
    state = 'paused';
    keys.left = keys.right = false;
    pressed = false;
    saveRun();
    ui.ovTitle.textContent = 'Paused · ' + modeConf().label;
    ui.ovName.textContent = 'Bubble Shooter';
    ui.ovText.textContent = 'Score ' + score +
      (modeConf().kind === 'levels' ? ' · Level ' + level : '') +
      '. Drag to aim, release or Space to shoot, S swaps current and next.';
    ui.ovPrimary.textContent = 'Resume';
    ui.ovSecondary.textContent = 'Main menu';
    show(ui.overlay, true);
    refreshCorner();
  }
  function resumeGame() {
    if (state !== 'paused') return;
    Snd.init();
    state = 'play';
    show(ui.overlay, false);
    last = performance.now();
    refreshCorner();
  }
  function showOver() {
    state = 'over';
    ui.ovTitle.textContent = 'The bubbles reached you · ' + modeConf().label;
    ui.ovName.textContent = 'Bubble Shooter';
    ui.ovText.textContent = 'Score ' + score +
      (newBest ? ' — new best!' : ' · Best ' + bests[mode]) +
      (modeConf().kind === 'levels' ? ' · Reached level ' + level : '') + '.';
    ui.ovPrimary.textContent = 'Play again';
    ui.ovSecondary.textContent = 'Main menu';
    show(ui.overlay, true);
    announce('Game over. Score ' + score + '.');
  }

  /* Continue: board saved after every shot, restored from the start
     screen, cleared when the bubbles reach the line. */
  function saveRun() {
    if (state !== 'play' && state !== 'paused') return;
    try {
      store.set('run', {
        mode: mode, level: level, score: score, combo: combo,
        shotsSince: shotsSince, descend: descend, cur: cur, nxt: nxt,
        rows: rows.map(function (row) { return row.slice(); })
      });
    } catch (e) { /* storage blocked: play on without Continue */ }
  }
  function loadRun() {
    var d = store.get('run', null);
    if (!d || !MODES[d.mode] || !Array.isArray(d.rows) || d.rows.length !== 18) return null;
    for (var r = 0; r < 18; r++)
      if (!Array.isArray(d.rows[r]) || d.rows[r].length !== width(r)) return null;
    return d;
  }
  function clearRun() { store.set('run', null); }
  function restoreRun(d) {
    mode = d.mode;
    store.set('mode', mode);
    level = d.level || 1;
    score = d.score || 0;
    combo = d.combo || 0;
    shotsSince = d.shotsSince || 0;
    descend = d.descend || 0;
    rows = d.rows.map(function (row) { return row.slice(); });
    cur = d.cur >= 0 && d.cur < 6 ? d.cur : newBubble();
    nxt = d.nxt >= 0 && d.nxt < 6 ? d.nxt : newBubble();
    shot = null; popping = []; droppingB = []; popups = [];
    aim = -Math.PI / 2;
  }

  function tapButton(btn, fn) {
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      btn.blur();
      Snd.init();
      fn();
    });
  }
  tapButton($('btn-gentle'), function () { startGame('gentle'); });
  tapButton($('btn-classic'), function () { startGame('classic'); });
  tapButton($('btn-endless'), function () { startGame('endless'); });
  tapButton(ui.btnContinue, function () {
    var d = loadRun();
    if (d) startGame(d.mode, d); else refreshStart();
  });
  tapButton(ui.ovPrimary, function () {
    if (state === 'paused') resumeGame();
    else if (state === 'over') startGame(mode);
  });
  tapButton(ui.ovSecondary, function () { showStart(); });
  tapButton(ui.btnPause, pauseGame);
  tapButton(ui.btnSwap, function () { swapNext(); refreshCorner(); });
  tapButton(ui.btnSymbols, function () {
    symbols = !symbols;
    store.set('symbols', symbols);
    refreshCorner();
  });
  tapButton(ui.btnSound, function () {
    Snd.setMuted(!Snd.muted);
    refreshCorner();
    Snd.click();
  });
  // fullscreen: red button in the game, also in the menu; hidden when
  // unsupported (iPhone Safari) or refused (iframe without allowfullscreen)
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    var el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  function syncFs() { ui.btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) ui.btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);
  tapButton(ui.btnFs, function () {
    try {
      var pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        var el = document.documentElement;
        pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(function () { ui.btnFs.classList.add('hidden'); });
    } catch (err) { ui.btnFs.classList.add('hidden'); }
  });
  refreshCorner();

  /* Input: aim in the same frame as the pointer, mouse and finger. */
  var pressed = false, pressId = -1;
  var keys = { left: false, right: false };
  function setAim(x, y) {
    var a = Math.atan2(y - geo.sy, x - geo.sx);
    aim = clamp(a, -Math.PI + 0.14, -0.14);
    if (a > 0 && a < Math.PI / 2) aim = -0.14;
    else if (a >= Math.PI / 2) aim = -Math.PI + 0.14;
  }
  canvas.addEventListener('pointerdown', function (e) {
    Snd.init();
    if (state !== 'play') return;
    e.preventDefault();
    if (Math.hypot(e.clientX - (geo.sx + geo.d * 2.2), e.clientY - (geo.sy + geo.d * 0.3)) < geo.d) {
      swapNext();
      return;
    }
    pressed = true;
    pressId = e.pointerId;
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    setAim(e.clientX, e.clientY);
  });
  canvas.addEventListener('pointermove', function (e) {
    if (state !== 'play') return;
    if (pressed && e.pointerId === pressId) setAim(e.clientX, e.clientY);
    else if (e.pointerType === 'mouse') setAim(e.clientX, e.clientY);
  });
  function release(e) {
    if (!pressed || e.pointerId !== pressId) return;
    pressed = false;
    if (state !== 'play' || e.type !== 'pointerup') return;
    setAim(e.clientX, e.clientY);
    if (e.clientY < geo.sy - geo.d * 0.3) fire();
  }
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  document.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  window.addEventListener('keydown', function (e) {
    var k = e.key;
    Snd.init();
    if (k === 'ArrowLeft' || k === 'a' || k === 'A') { keys.left = true; e.preventDefault(); }
    else if (k === 'ArrowRight' || k === 'd' || k === 'D') { keys.right = true; e.preventDefault(); }
    else if (k === 's' || k === 'S' || k === 'h' || k === 'H' || k === 'Tab') {
      if (k === 'Tab') e.preventDefault();
      if (!e.repeat && state === 'play') { swapNext(); refreshCorner(); }
    }
    else if (k === 'l' || k === 'L') { if (!e.repeat) ui.btnSymbols.click(); }
    else if (k === 'm' || k === 'M') { if (!e.repeat) ui.btnSound.click(); }
    else if (k === ' ' || k === 'Spacebar' || k === 'ArrowUp' || k === 'Enter') {
      if (document.activeElement && document.activeElement.tagName === 'BUTTON') return;
      e.preventDefault();
      if (e.repeat) return;
      if (state === 'play') fire();
      else if (state === 'menu' || state === 'over') startGame(mode);
      else if (state === 'paused') resumeGame();
    } else if (k === 'p' || k === 'P' || k === 'Escape') {
      if (k === 'Escape' && fsElement()) return; // Esc exits fullscreen, no pause
      if (state === 'play') pauseGame();
      else if (state === 'paused') resumeGame();
    }
  });
  window.addEventListener('keyup', function (e) {
    var k = e.key;
    if (k === 'ArrowLeft' || k === 'a' || k === 'A') keys.left = false;
    else if (k === 'ArrowRight' || k === 'd' || k === 'D') keys.right = false;
  });
  window.addEventListener('blur', function () { keys.left = keys.right = false; });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) pauseGame();
    last = performance.now();
  });
  window.addEventListener('resize', layout);
  window.addEventListener('orientationchange', function () { setTimeout(layout, 120); });

  /* Main loop: fixed-step update, render every frame. */
  var last = performance.now(), acc = 0, STEP = 1 / 60;
  function frame(now) {
    requestAnimationFrame(frame);
    var dt = (now - last) / 1000;
    last = now;
    if (!(dt > 0)) dt = 0;
    if (dt > 0.1) dt = 0.1;
    time += dt;
    if (state !== 'paused') {
      acc += dt;
      var n = 0;
      while (acc >= STEP && n < 6) { update(STEP); acc -= STEP; n++; }
      if (n === 6) acc = 0;
    }
    render();
  }

  /* Small hook used by automated tests/screenshots (real game state). */
  window.__bubbleShooter = {
    state: function () {
      return {
        state: state, mode: mode, level: level, score: score,
        best: bests[mode], combo: combo, shotsSince: shotsSince,
        descend: descend, cur: cur, nxt: nxt, aim: Math.round(aim * 1000) / 1000,
        bubbles: rows ? rows.reduce(function (a, row) {
          return a + row.filter(function (v) { return v >= 0; }).length;
        }, 0) : 0,
        symbols: symbols, shot: !!shot
      };
    },
    board: function () { return rows ? rows.map(function (row) { return row.slice(); }) : null; },
    simulate: function (angle) { return simulate(angle, cur); },
    setAim: function (angle) { aim = clamp(angle, -Math.PI + 0.14, -0.14); },
    fire: function () { fire(); },
    swap: function () { swapNext(); },
    step: function (sec) {
      var n = Math.round(sec / STEP);
      for (var i = 0; i < n; i++) update(STEP);
      render();
    },
    arrange: function (n) {
      var conf = [
        { mode: 'gentle', level: 2, score: 640, aim: -1.25, cur: 0, nxt: 3, shots: 3 },
        { mode: 'classic', level: 4, score: 2480, aim: -1.95, cur: 2, nxt: 1, shots: 2 },
        { mode: 'endless', level: 1, score: 5120, aim: -0.85, cur: 3, nxt: 4, shots: 4 }
      ][n] || {};
      startGame(conf.mode || 'classic');
      level = conf.level || 1;
      // deterministic clustered board for screenshots
      rows = [];
      var k = numColors();
      for (var r = 0; r < 7; r++) {
        var row = [];
        for (var c = 0; c < width(r); c++)
          row.push((Math.floor(c / 2) + r * 2) % k);
        rows.push(row);
      }
      while (rows.length < 18) rows.push(new Array(width(rows.length)).fill(-1));
      descend = conf.mode === 'classic' ? 1 : 0;
      score = conf.score || 0;
      shotsSince = conf.shots || 0;
      cur = conf.cur; nxt = conf.nxt; aim = conf.aim;
      shot = null; popping = []; droppingB = []; popups = [];
      saveRun();
      refreshCorner();
      render();
    },
    // stack a side column past the line (centre stays free to shoot),
    // to prove losing works on the next stick
    fillToLine: function () {
      for (var r = 0; r < rows.length; r++)
        for (var c = 0; c < 2; c++)
          if (pos(r, c).y + geo.r > geo.sy - geo.d * 0.8 - geo.rh * 6)
            rows[r][c] = (r + c) % numColors();
      render();
    }
  };

  layout();
  showStart();
  requestAnimationFrame(frame);
})();
