/* SCRAWLBRAWL — real-time doodle lane battler for two players face to face.
   Notebook-paper battlefield, blue pen vs red pen. Drag troop cards from your
   edge into a lane; doodle armies march, clash, and siege the enemy castle.
   Ink regenerates over time — spend it well, read their hands, counter-pick.
   150s match, double ink in the last 30s, sudden death if castles tie. */
(() => {
const canvas = document.getElementById('c');
const ctx = canvas.getContext('2d');

// ---------- tuning ----------
const INK_MAX = 10, INK_START = 4;
const INK_RATE = 55, OT_RATE = 27, SD_RATE = 18;   // ticks per 1 ink
const MATCH_TICKS = 150 * 60, OT_AT = 30 * 60;     // 2.5 min, overtime last 30s
const FORT_HP = 300, FORT_RANGE = 175, FORT_RATE = 46, PENCIL_DMG = 12, PENCIL_SPD = 4.4;
const ARROW_SPD = 3.6;
const KINDS = {
  dude:   { label:'DUDE',   cost:2, hp:34,  dmg:9,  rate:42, speed:0.85, range:16,  r:9 },
  mob:    { label:'MOB',    cost:3, hp:12,  dmg:7,  rate:26, speed:1.2,  range:13,  r:6, count:3 },
  archer: { label:'ARCHER', cost:3, hp:20,  dmg:8,  rate:30, speed:0.8,  range:150, r:9, ranged:true },
  blot:   { label:'BLOT',   cost:5, hp:120, dmg:30, rate:75, speed:0.5,  range:20,  r:14 },
  eraser: { label:'ERASER', cost:4, spell:true, radius:62, dmg:30, fortDmg:15, delay:55 },
};
const ORDER = ['dude', 'mob', 'archer', 'blot', 'eraser'];
const CARD_H = 76, CARD_M = 8, PIP_H = 14;

// solo test mode (?ai=1): a scripted opponent drives the top (red) side
const AI_SIDE = 1;
const AI_TICK = 34, AI_JIT = 26;          // decision cadence ~0.55-1.0s (doubles as reaction delay)
const AI_DERP = 0.16;                     // odds a decision tick just hesitates — keeps it beatable
const AI_DEF_Y = 0.55;                    // enemies in the top 55% of the field demand an answer
const AI_COUNTER = { dude: 'archer', archer: 'mob', mob: 'eraser', blot: 'mob' };
const AI_WAVES = [['blot', 'mob'], ['dude', 'archer'], ['mob', 'archer']];
const AI_WAVES_OT = [['blot', 'mob'], ['blot', 'mob'], ['mob', 'archer']];
let aiOn = false;
try { aiOn = new URLSearchParams(window.location.search).get('ai') === '1'; } catch {}
const ai = { cool: 90, plan: null };

// ---------- theme ----------
const PL = [
  { name:'BLUE', ink:'#2447d8', soft:'rgba(36,71,216,',  hi:'#4a6bf0' },   // bottom
  { name:'RED',  ink:'#d8242b', soft:'rgba(216,36,43,',  hi:'#f04a52' },   // top
];
const PAPER = '#fbf8ee', PENCIL = '#8b8578';

// ---------- state ----------
// W/H are the PLAYFIELD (notebook page) dimensions — every bit of gameplay
// geometry derives from them. VW/VH are the raw viewport; PF is where the
// page sits inside it. On phones they coincide; on squarer screens (iPad)
// the page keeps a fixed aspect and the surplus becomes wooden desk.
let W = 0, H = 0, VW = 0, VH = 0, dpr = 1, SC = 1, UI = 1, bg = null, uid = 1;
const PF = { x: 0, y: 0, w: 0, h: 0 };
const ASPECT_MIN = 0.40, ASPECT_MAX = 0.5625;   // real phones run ~0.44–0.52 (SE: 0.562) — untouched inside this band
const S = {
  screen: 'title',            // title | countdown | play | over
  t: 0, count: 0, countT: 0, shake: 0, winner: -1,
  timeLeft: MATCH_TICKS, sudden: false, otAnnounced: false,
  ink: [INK_START, INK_START], inkT: [INK_RATE, INK_RATE], deployCount: [0, 0],
  fortHp: [FORT_HP, FORT_HP], fortCd: [0, 0],
  units: [], arrows: [], bombs: [], parts: [], decals: [],
  msg: null, deny: [0, 0], wins: [0, 0],
};
try { const sv = JSON.parse(localStorage.getItem('scrawlbrawl') || '{}'); if (sv.wins) S.wins = sv.wins; } catch {}

// ---------- geometry ----------
const mdir = side => side === 0 ? -1 : 1;              // march direction in y
const laneW = () => (W - 20) / 3;
const laneX = i => 10 + laneW() * (i + 0.5);
const laneOf = x => Math.max(0, Math.min(2, Math.floor((x - 10) / laneW())));
const edgeDepth = () => (CARD_M + CARD_H + 6 + PIP_H + 6) * UI;
const fortY = side => side === 0 ? H - edgeDepth() - 22 : edgeDepth() + 22;
const spawnY = side => fortY(side) + mdir(side) * 28;
const fieldBox = () => ({ x0: 14, x1: W - 14, y0: fortY(1) + 26, y1: fortY(0) - 26 });

function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  VW = window.innerWidth; VH = window.innerHeight;
  canvas.width = VW * dpr; canvas.height = VH * dpr;
  canvas.style.width = VW + 'px'; canvas.style.height = VH + 'px';
  const a = VW / VH;
  W = a > ASPECT_MAX ? Math.round(VH * ASPECT_MAX) : VW;
  H = a < ASPECT_MIN ? Math.round(VW / ASPECT_MIN) : VH;
  PF.w = W; PF.h = H;
  PF.x = Math.round((VW - W) / 2); PF.y = Math.round((VH - H) / 2);
  SC = H / 850;
  UI = Math.min(1.25, Math.max(1, VW / W, VH / H));   // bigger table -> modestly bigger cards/pips/scoreboard
  prerenderBg();
}
window.addEventListener('resize', resize);

// wooden desk surface for the margins around the page (iPad and other squarer
// screens). Prerendered with the paper; invisible on phones where PF fills the
// viewport. Kept scenery-neutral so neither player gets "the nice side".
function drawDesk(b) {
  b.fillStyle = '#a87c50'; b.fillRect(0, 0, VW, VH);
  const plank = 92;
  for (let py = 0, i = 0; py < VH; py += plank, i++) {
    b.fillStyle = (hash(i * 7) > 0.5 ? 'rgba(255,225,180,' : 'rgba(70,40,15,') + (0.04 + hash(i * 3) * 0.05) + ')';
    b.fillRect(0, py, VW, plank);
    b.strokeStyle = 'rgba(70,42,18,0.35)'; b.lineWidth = 1;
    b.beginPath(); b.moveTo(0, py + 0.5); b.lineTo(VW, py + 0.5); b.stroke();
    b.strokeStyle = 'rgba(80,50,22,0.14)'; b.lineWidth = 1.3;
    for (let k = 0; k < 3; k++) {                    // wavy grain lines
      const gy = py + plank * (0.2 + k * 0.28) + jit(i * 13 + k) * 6;
      b.beginPath();
      for (let x = 0; x <= VW; x += 24) b.lineTo(x, gy + Math.sin(x * 0.011 + i * 2 + k * 4) * 2.6 + jit(i + k * 9 + x) * 0.7);
      b.stroke();
    }
    if (hash(i * 31) > 0.6) {                        // the occasional knot
      const kx = VW * hash(i * 17), ky = py + plank * (0.3 + hash(i * 23) * 0.4);
      b.strokeStyle = 'rgba(70,42,18,0.26)'; b.lineWidth = 1.5;
      for (const [rx, ry] of [[7, 4], [3.5, 2]]) { b.beginPath(); b.ellipse(kx, ky, rx, ry, 0.3, 0, 7); b.stroke(); }
    }
  }
  const v = b.createRadialGradient(VW / 2, VH / 2, Math.min(VW, VH) * 0.45, VW / 2, VH / 2, Math.max(VW, VH) * 0.78);
  v.addColorStop(0, 'rgba(30,18,6,0)'); v.addColorStop(1, 'rgba(30,18,6,0.34)');
  b.fillStyle = v; b.fillRect(0, 0, VW, VH);
  if (PF.x >= 48) {                                  // desk clutter, only with real side margins
    // coffee ring straight on the wood, upper right
    b.strokeStyle = 'rgba(70,40,15,0.32)'; b.lineWidth = 6;
    b.beginPath(); b.arc(VW - PF.x / 2, VH * 0.26, Math.min(34, PF.x * 0.34), 0, 7); b.stroke();
    b.strokeStyle = 'rgba(70,40,15,0.18)'; b.lineWidth = 2.5;
    b.beginPath(); b.arc(VW - PF.x / 2 + 4, VH * 0.26 - 3, Math.min(34, PF.x * 0.34) + 6, 0, 7); b.stroke();
    // pencil lying along the left margin
    b.save();
    b.translate(PF.x / 2, VH * 0.6); b.rotate(0.05);
    const len = Math.min(300, VH * 0.34), w = 7, top = -len / 2;
    b.fillStyle = 'rgba(40,24,8,0.25)'; b.fillRect(-w / 2 + 3, top + 4, w, len);           // shadow
    b.fillStyle = '#efa0b4'; b.fillRect(-w / 2, top, w, len * 0.06);                        // eraser
    b.fillStyle = '#b9b4ac'; b.fillRect(-w / 2, top + len * 0.06, w, len * 0.035);          // ferrule
    b.fillStyle = '#e8a33c'; b.fillRect(-w / 2, top + len * 0.095, w, len * 0.775);         // body
    b.fillStyle = 'rgba(120,70,10,0.3)'; b.fillRect(-w / 2, top + len * 0.095, w * 0.3, len * 0.775);
    b.fillStyle = '#d9bd90';                                                                // whittled tip
    b.beginPath(); b.moveTo(-w / 2, top + len * 0.87); b.lineTo(w / 2, top + len * 0.87); b.lineTo(0, top + len * 0.97); b.closePath(); b.fill();
    b.fillStyle = '#4a463c';
    b.beginPath(); b.moveTo(-w * 0.18, top + len * 0.945); b.lineTo(w * 0.18, top + len * 0.945); b.lineTo(0, top + len * 0.985); b.closePath(); b.fill();
    b.restore();
    // pink eraser block, lower right
    b.save();
    b.translate(VW - PF.x / 2, VH * 0.74); b.rotate(-0.35);
    b.fillStyle = 'rgba(40,24,8,0.22)'; b.fillRect(-13, -6, 32, 20);
    b.fillStyle = '#e88ca4'; b.fillRect(-16, -10, 32, 20);
    b.fillStyle = 'rgba(255,255,255,0.25)'; b.fillRect(-16, -10, 32, 6);
    b.fillStyle = 'rgba(120,40,60,0.3)'; b.fillRect(-16, 6, 32, 4);
    b.restore();
  }
}

// pre-rendered notebook paper (rotationally symmetric so neither player gets "the nice side")
function prerenderBg() {
  bg = document.createElement('canvas');
  bg.width = VW * dpr; bg.height = VH * dpr;
  const b = bg.getContext('2d');
  b.setTransform(dpr, 0, 0, dpr, 0, 0);
  const framed = PF.x > 0 || PF.y > 0;
  if (framed) drawDesk(b);
  b.save();
  b.translate(PF.x, PF.y);
  if (framed) {                                      // page drop shadow on the desk
    b.save();
    b.shadowColor = 'rgba(50,30,10,0.5)'; b.shadowBlur = 16; b.shadowOffsetY = 5;
    b.fillStyle = PAPER; b.fillRect(0, 0, W, H);
    b.restore();
  }
  b.fillStyle = PAPER; b.fillRect(0, 0, W, H);
  // faint page shading
  const g = b.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.max(W, H) * 0.75);
  g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(180,168,140,0.16)');
  b.fillStyle = g; b.fillRect(0, 0, W, H);
  // graph grid
  b.strokeStyle = 'rgba(120,170,220,0.28)'; b.lineWidth = 1;
  for (let x = 0.5; x < W; x += 26) { b.beginPath(); b.moveTo(x, 0); b.lineTo(x, H); b.stroke(); }
  for (let y = 0.5; y < H; y += 26) { b.beginPath(); b.moveTo(0, y); b.lineTo(W, y); b.stroke(); }
  // red margin rules, one per side (symmetric)
  b.strokeStyle = 'rgba(230,120,120,0.45)'; b.lineWidth = 1.5;
  b.beginPath(); b.moveTo(30, 0); b.lineTo(30, H); b.stroke();
  b.beginPath(); b.moveTo(W - 30, 0); b.lineTo(W - 30, H); b.stroke();
  // lane divider pencil dashes
  b.strokeStyle = 'rgba(139,133,120,0.3)'; b.lineWidth = 1.5; b.setLineDash([7, 9]);
  for (const i of [1, 2]) { const x = 10 + laneW() * i; b.beginPath(); b.moveTo(x, fortY(1) + 10); b.lineTo(x, fortY(0) - 10); b.stroke(); }
  // centre fold line
  b.strokeStyle = 'rgba(139,133,120,0.45)'; b.setLineDash([3, 6]);
  b.beginPath(); b.moveTo(14, H / 2); b.lineTo(W - 14, H / 2); b.stroke();
  b.setLineDash([]);
  // coffee ring pair (rotationally symmetric)
  const ring = (x, y, r) => {
    b.strokeStyle = 'rgba(170,120,60,0.13)'; b.lineWidth = 7;
    b.beginPath(); b.arc(x, y, r, 0, 7); b.stroke();
    b.strokeStyle = 'rgba(170,120,60,0.08)'; b.lineWidth = 3;
    b.beginPath(); b.arc(x + 3, y - 2, r + 5, 0, 7); b.stroke();
  };
  ring(W * 0.82, H * 0.335, 30); ring(W * 0.18, H * 0.665, 30);
  // margin doodles (star + spiral, mirrored pair)
  const doodle = (x, y, flip) => {
    b.save(); b.translate(x, y); if (flip) b.rotate(Math.PI);
    b.strokeStyle = 'rgba(139,133,120,0.4)'; b.lineWidth = 1.4;
    b.beginPath();
    for (let i = 0; i <= 10; i++) { const a = i * Math.PI * 4 / 5 - Math.PI / 2, r = 7; const px = Math.cos(a) * r, py = Math.sin(a) * r; i ? b.lineTo(px, py) : b.moveTo(px, py); }
    b.stroke();
    b.beginPath();
    for (let a = 0; a < 12; a += 0.4) b.lineTo(Math.cos(a) * a * 0.6, 26 + Math.sin(a) * a * 0.6);
    b.stroke();
    b.restore();
  };
  doodle(W - 15, H * 0.42, false); doodle(15, H * 0.58, true);
  b.restore();
}

// ---------- flow ----------
function startMatch() {
  S.units = []; S.arrows = []; S.bombs = []; S.parts = []; S.decals = [];
  S.ink = [INK_START, INK_START]; S.inkT = [INK_RATE, INK_RATE];
  S.fortHp = [FORT_HP, FORT_HP]; S.fortCd = [60, 60];
  S.timeLeft = MATCH_TICKS; S.sudden = false; S.otAnnounced = false;
  S.winner = -1; S.msg = null;
  ai.cool = 90; ai.plan = null;
  S.screen = 'countdown'; S.count = 3; S.countT = 0;
  sfx('count');
}
function endMatch(winner) {
  if (S.screen === 'over') return;
  S.winner = winner;
  S.wins[winner]++; save();
  S.screen = 'over';
  S.shake = 12;
  const fy = fortY(1 - winner);
  for (let i = 0; i < 4; i++) pow(laneX(i % 3) + (i - 1.5) * 8, fy + (i % 2 ? -18 : 14), ['POW!', 'BAM!', 'CRASH!', 'WHAM!'][i], PL[winner].ink);
  sparks(W / 2, fy, PL[1 - winner].ink, 40);
  sfx('win');
}
function endOfTime() {
  if (S.fortHp[0] > S.fortHp[1]) endMatch(0);
  else if (S.fortHp[1] > S.fortHp[0]) endMatch(1);
  else { S.sudden = true; announce('SUDDEN DEATH! next castle hit wins', '#333'); sfx('sudden'); }
}
function save() { localStorage.setItem('scrawlbrawl', JSON.stringify({ wins: S.wins })); }

// ---------- deploy ----------
function deploy(side, kind, lane, x, y) {
  const K = KINDS[kind];
  if (S.ink[side] < K.cost) return false;
  S.ink[side] -= K.cost;
  S.deployCount[side]++;
  if (K.spell) {
    const f = fieldBox();
    S.bombs.push({ x: Math.max(f.x0 + 20, Math.min(f.x1 - 20, x)), y: Math.max(f.y0, Math.min(f.y1, y)), owner: side, t: K.delay, seed: Math.random() * 999 });
    sfx('deploy');
    return true;
  }
  const n = K.count || 1;
  for (let i = 0; i < n; i++) {
    const off = n === 1 ? ((uid % 5) - 2) * 3 : (i - (n - 1) / 2) * 13;
    S.units.push({
      id: uid++, owner: side, kind, lane,
      x: laneX(lane) + off, y: spawnY(side) - mdir(side) * (n === 1 ? 0 : Math.abs(i - 1) * 8),
      off, hp: K.hp, cd: Math.floor(K.rate / 2), atk: 0, ph: Math.random() * 6,
    });
  }
  sparks(laneX(lane), spawnY(side), PL[side].ink, 8);
  sfx('deploy');
  return true;
}

// ---------- AI opponent (solo test mode, ?ai=1) ----------
// Deploys through the same deploy() path as a human — pays full costs, never cheats.
function aiStep() {
  if (--ai.cool > 0) return;
  ai.cool = AI_TICK + Math.floor(Math.random() * AI_JIT);
  const my = AI_SIDE, foe = 1 - AI_SIDE, f = fieldBox(), fh = f.y1 - f.y0;
  const ot = S.sudden || S.timeLeft <= OT_AT;
  if (!S.sudden && Math.random() < (ot ? AI_DERP * 0.5 : AI_DERP)) return;   // occasional hesitation
  const threat = [0, 0, 0], guard = [0, 0, 0], seen = [{}, {}, {}];
  for (const u of S.units) {
    if (u.hp <= 0) continue;
    const close = 1 - Math.min(1, Math.max(0, (u.y - f.y0) / fh));           // 1 = at the AI castle
    if (u.owner === foe) { threat[u.lane] += KINDS[u.kind].cost * (0.35 + close); seen[u.lane][u.kind] = (seen[u.lane][u.kind] || 0) + 1; }
    else guard[u.lane] += KINDS[u.kind].cost * (0.35 + close);
  }
  // defend the hottest unanswered lane with the counter triangle
  let dl = -1, dv = 1.5;
  for (let l = 0; l < 3; l++) { const p = threat[l] - guard[l] * 0.8; if (p > dv) { dv = p; dl = l; } }
  if (dl >= 0 && S.units.some(u => u.owner === foe && u.hp > 0 && u.lane === dl && u.y - f.y0 < fh * AI_DEF_Y)) {
    let dom = 'dude', dn = 0;
    for (const k in seen[dl]) if (seen[dl][k] > dn) { dn = seen[dl][k]; dom = k; }
    let pick = AI_COUNTER[dom];
    if (pick === 'eraser') {                       // eraser hits BOTH colors: only nuke real clumps, clear of my stack
      const es = S.units.filter(u => u.owner === foe && u.hp > 0 && u.lane === dl);
      if (es.length >= 2 && S.ink[my] >= KINDS.eraser.cost) {
        const cx = es.reduce((s, u) => s + u.x, 0) / es.length;
        const ty = es.reduce((s, u) => s + u.y, 0) / es.length + mdir(foe) * KINDS[es[0].kind].speed * SC * KINDS.eraser.delay;
        const own = S.units.filter(u => u.owner === my && u.hp > 0 && Math.hypot(u.x - cx, u.y - ty) < KINDS.eraser.radius + 12).length;
        if (own <= 1) { deploy(my, 'eraser', dl, cx, ty); return; }
      }
      pick = 'archer';
    }
    if (S.ink[my] >= KINDS[pick].cost) { deploy(my, pick, dl, laneX(dl), 0); ai.plan = null; }
    return;                                        // else: keep saving toward the counter
  }
  // otherwise push the least defended lane with a saved-up wave (tank first, support behind)
  if (!ai.plan) {
    let pl = 0, pv = 1e9;
    for (let l = 0; l < 3; l++) { const v = threat[l] + Math.random() * 1.5; if (v < pv) { pv = v; pl = l; } }
    const w = (ot ? AI_WAVES_OT : AI_WAVES)[Math.floor(Math.random() * 3)];
    ai.plan = { lane: pl, q: w.slice(), need: w.reduce((s, k) => s + KINDS[k].cost, 0) };
  }
  const p = ai.plan, gate = p.q.length > 1 ? Math.min(p.need, INK_MAX - 1) : KINDS[p.q[0]].cost;
  if (S.ink[my] >= gate) {
    deploy(my, p.q.shift(), p.lane, laneX(p.lane), 0);
    if (!p.q.length) ai.plan = null;
  }
}

// ---------- input ----------
function cardRects(side) {
  const cw = Math.min(64 * UI, (W - 24) / 5 - 8), gap = 8 * UI, ch = CARD_H * UI;
  const total = 5 * cw + 4 * gap, x0 = (W - total) / 2;
  return ORDER.map((kind, i) => {
    let r = { kind, x: x0 + i * (cw + gap), y: H - CARD_M * UI - ch, w: cw, h: ch };
    if (side === 1) r = { kind, x: W - r.x - r.w, y: H - r.y - r.h, w: r.w, h: r.h };
    return r;
  });
}
const drags = new Map();     // pointerId -> {side, kind, x, y}
canvas.addEventListener('pointerdown', e => {
  unlock();
  if (S.screen === 'title' || S.screen === 'over') { startMatch(); return; }
  const px = e.clientX - PF.x, py = e.clientY - PF.y;   // viewport -> playfield coords
  for (const side of [0, 1]) {
    for (const r of cardRects(side)) {
      if (px > r.x && px < r.x + r.w && py > r.y && py < r.y + r.h) {
        if (S.ink[side] < KINDS[r.kind].cost) { S.deny[side] = 20; sfx('deny'); return; }
        drags.set(e.pointerId, { side, kind: r.kind, x: px, y: py });
        sfx('pick');
        return;
      }
    }
  }
  e.preventDefault();
});
canvas.addEventListener('pointermove', e => {
  const d = drags.get(e.pointerId);
  if (d) { d.x = e.clientX - PF.x; d.y = e.clientY - PF.y; }
  e.preventDefault();
});
function endTouch(e) {
  const d = drags.get(e.pointerId);
  if (!d) return;
  drags.delete(e.pointerId);
  const inField = d.side === 0 ? d.y < H - edgeDepth() : d.y > edgeDepth();
  if (!inField) return;
  if (S.ink[d.side] < KINDS[d.kind].cost) { S.deny[d.side] = 20; sfx('deny'); return; }
  deploy(d.side, d.kind, laneOf(d.x), d.x, d.y);
}
canvas.addEventListener('pointerup', endTouch);
canvas.addEventListener('pointercancel', endTouch);
document.addEventListener('contextmenu', e => e.preventDefault());
document.addEventListener('gesturestart', e => e.preventDefault());

// ---------- simulation ----------
let last = performance.now(), acc = 0;
function tick(now) {
  requestAnimationFrame(tick);
  const dt = Math.min(now - last, 100); last = now;
  acc += dt;
  let n = 0;
  while (acc >= 1000 / 60 && n < 3) { step(); acc -= 1000 / 60; n++; }
  if (n === 3) acc = 0;
  render();
}
function step() {
  S.t++;
  if (S.deny[0] > 0) S.deny[0]--;
  if (S.deny[1] > 0) S.deny[1]--;
  if (S.screen === 'countdown') {
    S.countT++;
    if (S.countT >= 45) {
      S.countT = 0; S.count--;
      if (S.count <= 0) { S.screen = 'play'; announce('BRAWL!', '#333'); sfx('go'); } else sfx('count');
    }
  }
  if (S.msg && --S.msg.t <= 0) S.msg = null;
  for (const q of S.parts) {
    q.x += q.vx; q.y += q.vy; q.vx *= 0.93; q.vy *= 0.93; q.life--;
    if (q.type === 'puff') q.size += 0.25;
  }
  S.parts = S.parts.filter(q => q.life > 0);
  if (S.screen !== 'play') return;

  // clock + ink
  if (!S.sudden && --S.timeLeft <= 0) { endOfTime(); if (S.screen === 'over') return; }
  if (!S.sudden && !S.otAnnounced && S.timeLeft <= OT_AT) {
    S.otAnnounced = true; announce('OVERTIME! double ink!', '#b06a00'); sfx('ot');
  }
  const rate = S.sudden ? SD_RATE : (S.timeLeft <= OT_AT ? OT_RATE : INK_RATE);
  for (const side of [0, 1]) {
    if (--S.inkT[side] <= 0) { S.inkT[side] = rate; if (S.ink[side] < INK_MAX) S.ink[side]++; }
  }
  if (aiOn) aiStep();

  // eraser bombs
  for (const bmb of S.bombs) {
    if (--bmb.t > 0) continue;
    bmb.dead = true;
    const R = KINDS.eraser.radius;
    S.decals.push({ x: bmb.x, y: bmb.y, r: R * 0.85, seed: uid++ });
    if (S.decals.length > 22) S.decals.shift();
    for (const u of S.units) {                       // erases BOTH sides' doodles
      if (u.hp > 0 && Math.hypot(u.x - bmb.x, u.y - bmb.y) < R + 6) {
        u.hp -= KINDS.eraser.dmg;
        if (u.hp <= 0) killUnit(u, true);
      }
    }
    const ef = 1 - bmb.owner;
    if (Math.abs(bmb.y - fortY(ef)) < R) damageFort(ef, KINDS.eraser.fortDmg, bmb.x, bmb.owner);
    S.shake = Math.max(S.shake, 7);
    sparks(bmb.x, bmb.y, '#b8b2a4', 22);
    sfx('boom');
    if (S.screen !== 'play') return;
  }
  S.bombs = S.bombs.filter(b => !b.dead);

  // units
  for (const u of S.units) {
    if (u.hp <= 0) continue;
    const K = KINDS[u.kind];
    if (u.cd > 0) u.cd--;
    if (u.atk > 0) u.atk--;
    const md = mdir(u.owner);
    // nearest live enemy in my lane column, roughly ahead
    let best = null, bd = 1e9;
    for (const e of S.units) {
      if (e.owner === u.owner || e.hp <= 0) continue;
      if (Math.abs(e.x - u.x) > laneW() * 0.55) continue;
      if ((e.y - u.y) * md < -14) continue;
      const d = Math.hypot(e.x - u.x, e.y - u.y);
      if (d < bd) { bd = d; best = e; }
    }
    const range = K.ranged ? K.range * SC : K.range;
    const engaged = best && bd <= (K.ranged ? range : range + KINDS[best.kind].r);
    const fortD = Math.abs(u.y - fortY(1 - u.owner));
    if (engaged) {
      if (u.cd <= 0) attack(u, best);
    } else if (fortD <= (K.ranged ? range : K.range + 12)) {
      if (u.cd <= 0) attackFort(u);
    } else {
      // queue up behind a stopped ally instead of stacking
      let blocked = false;
      for (const a of S.units) {
        if (a === u || a.owner !== u.owner || a.hp <= 0 || a.lane !== u.lane) continue;
        const gap = (a.y - u.y) * md;
        if (gap > 0 && gap < 24 && Math.abs(a.x - u.x) < 15 && a.stopped) { blocked = true; break; }
      }
      if (!blocked) {
        u.y += md * K.speed * SC;
        u.x += (laneX(u.lane) + u.off - u.x) * 0.04;
        u.ph += K.speed * 0.22;
      }
      u.stopped = blocked;
      continue;
    }
    u.stopped = true;
  }
  S.units = S.units.filter(u => u.hp > 0);

  // arrows + fort pencils
  for (const a of S.arrows) {
    a.x += a.vx; a.y += a.vy; a.life--;
    if (a.life <= 0 || a.y < -20 || a.y > H + 20) { a.dead = true; continue; }
    for (const u of S.units) {
      if (u.owner === a.owner || u.hp <= 0) continue;
      if (Math.hypot(u.x - a.x, u.y - a.y) < KINDS[u.kind].r + 5) {
        u.hp -= a.dmg;
        sparks(a.x, a.y, PL[u.owner].ink, 3);
        sfx('tok');
        if (u.hp <= 0) killUnit(u);
        a.dead = true;
        break;
      }
    }
    if (a.dead || a.pencil) continue;
    const ef = 1 - a.owner;
    if ((a.y - fortY(ef)) * mdir(a.owner) > 0) {
      damageFort(ef, a.dmg, a.x, a.owner);
      a.dead = true;
      if (S.screen !== 'play') return;
    }
  }
  S.arrows = S.arrows.filter(a => !a.dead);

  // fort defense: pencil turrets
  for (const side of [0, 1]) {
    if (S.fortCd[side] > 0) { S.fortCd[side]--; continue; }
    let best = null, bd = 1e9;
    for (const u of S.units) {
      if (u.owner === side || u.hp <= 0) continue;
      const d = Math.abs(u.y - fortY(side));
      if (d < FORT_RANGE * SC && d < bd) { bd = d; best = u; }
    }
    if (best) {
      S.fortCd[side] = FORT_RATE;
      const sx = laneX(best.lane), sy = fortY(side);
      const dist = Math.hypot(best.x - sx, best.y - sy);
      const t = dist / (PENCIL_SPD * SC);
      const tx = best.x, ty = best.y + mdir(best.owner) * KINDS[best.kind].speed * SC * t * 0.7;
      const ang = Math.atan2(ty - sy, tx - sx);
      S.arrows.push({ x: sx, y: sy, vx: Math.cos(ang) * PENCIL_SPD * SC, vy: Math.sin(ang) * PENCIL_SPD * SC, owner: side, dmg: PENCIL_DMG, life: 130, pencil: true });
      sfx('pencil');
    }
  }
}

function attack(u, e) {
  const K = KINDS[u.kind];
  u.cd = K.rate; u.atk = 8;
  if (K.ranged) {
    const ang = Math.atan2(e.y - u.y, e.x - u.x);
    S.arrows.push({ x: u.x, y: u.y, vx: Math.cos(ang) * ARROW_SPD * SC, vy: Math.sin(ang) * ARROW_SPD * SC, owner: u.owner, dmg: K.dmg, life: 90 });
    sfx('arrow');
    return;
  }
  e.hp -= K.dmg;
  sparks((u.x + e.x) / 2, (u.y + e.y) / 2, PENCIL, 4);
  sfx('tok');
  if (e.hp <= 0) killUnit(e);
}
function attackFort(u) {
  const K = KINDS[u.kind];
  u.cd = K.rate; u.atk = 8;
  if (K.ranged) {
    S.arrows.push({ x: u.x, y: u.y, vx: 0, vy: mdir(u.owner) * ARROW_SPD * SC, owner: u.owner, dmg: K.dmg, life: 90 });
    sfx('arrow');
    return;
  }
  damageFort(1 - u.owner, K.dmg, u.x, u.owner);
}
function damageFort(side, dmg, x, attacker) {
  if (S.screen !== 'play') return;
  S.fortHp[side] -= dmg;
  S.shake = Math.max(S.shake, 5);
  sparks(x, fortY(side), PL[side].ink, 8);
  sfx('fortHit');
  if (S.sudden) { endMatch(attacker); return; }
  if (S.fortHp[side] <= 0) { S.fortHp[side] = 0; endMatch(1 - side); }
}
function killUnit(u, erased) {
  u.hp = -999;
  if (erased) {
    S.parts.push({ type: 'puff', x: u.x, y: u.y, vx: 0, vy: 0, life: 22, max: 22, size: 6, color: '#c9c2b2' });
  } else {
    pow(u.x, u.y, ['POW!', 'BOP!', 'OOF!', 'ZAP!'][u.id % 4], PL[1 - u.owner].ink);
    sparks(u.x, u.y, PL[u.owner].ink, 8);
  }
  sfx('pop');
}
function sparks(x, y, color, n) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, v = 0.8 + Math.random() * 3.2;
    S.parts.push({ type: 'tick', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 14 + Math.random() * 16, max: 30, size: 3 + Math.random() * 4, color, rot: Math.random() * Math.PI });
  }
}
function pow(x, y, txt, color) {
  S.parts.push({ type: 'txt', x, y, vx: 0, vy: -0.3, life: 38, max: 38, txt, color, rot: (Math.random() - 0.5) * 0.5 });
}
function announce(text, color) { S.msg = { text, color, t: 110 }; }

// ---------- render helpers ----------
function hash(n) { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); }
const jit = seed => (hash(seed) * 2 - 1);
function rrect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function bothWays(draw, dist) {
  ctx.save(); ctx.translate(W / 2, H / 2 + dist); draw(); ctx.restore();
  ctx.save(); ctx.translate(W / 2, H / 2 - dist); ctx.rotate(Math.PI); draw(); ctx.restore();
}
function edgeFrame(side, fn) {
  ctx.save();
  if (side === 1) { ctx.translate(W / 2, H / 2); ctx.rotate(Math.PI); ctx.translate(-W / 2, -H / 2); }
  fn();
  ctx.restore();
}

// doodle troop sketches. Drawn in local coords, marching direction = -y
// (caller rotates for the top player), so your own doodles look upright to you.
function drawSketch(kind, T, ph, atk, seed, ghost, still) {
  const bf = Math.floor(S.t / 6);
  ctx.save();
  if (!still) ctx.translate(jit(seed * 3 + bf) * 1.1, jit(seed * 7 + bf) * 1.1);
  ctx.strokeStyle = T.ink; ctx.fillStyle = T.ink;
  ctx.lineWidth = 2.2; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (ghost) ctx.globalAlpha *= 0.45;
  const sw = Math.sin(ph);
  if (kind === 'dude' || kind === 'archer' || kind === 'mob') {
    const s = kind === 'mob' ? 0.62 : 1;
    ctx.scale(s, s);
    ctx.beginPath(); ctx.arc(0, -9, 4.2, 0, 7); ctx.stroke();             // head
    ctx.beginPath(); ctx.moveTo(0, -5); ctx.lineTo(0, 4); ctx.stroke();   // body
    ctx.beginPath(); ctx.moveTo(0, 4); ctx.lineTo(-3.5 + sw * 2.5, 11);  // legs
    ctx.moveTo(0, 4); ctx.lineTo(3.5 - sw * 2.5, 11); ctx.stroke();
    if (kind === 'archer') {
      ctx.beginPath(); ctx.moveTo(0, -2); ctx.lineTo(5, -5); ctx.stroke();           // bow arm
      // bow held out front-right, bulging up-right, string as the chord
      ctx.beginPath(); ctx.arc(8, -6, 6.5, -Math.PI * 0.75, Math.PI * 0.25, false); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(3.4, -10.6); ctx.lineTo(12.6, -1.4); ctx.stroke();
      const draw = atk > 4 ? 2 : 0;                                                  // nocked arrow
      ctx.beginPath(); ctx.moveTo(4.5 + draw, -2.5 - draw * 0); ctx.lineTo(12, -10); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(12, -10); ctx.lineTo(8.6, -9.4); ctx.moveTo(12, -10); ctx.lineTo(11.4, -6.6); ctx.stroke();
    } else {
      const lift = atk > 0 ? (atk / 8) * 0.9 : 0;
      ctx.beginPath(); ctx.moveTo(0, -2); ctx.lineTo(-5, 1); ctx.stroke();           // off arm
      ctx.save();
      ctx.translate(0, -2); ctx.rotate(-0.5 - lift);
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(6, -1); ctx.stroke();            // sword arm
      ctx.lineWidth = 2.6;
      ctx.beginPath(); ctx.moveTo(6, -1); ctx.lineTo(12, -6); ctx.stroke();          // sword
      ctx.beginPath(); ctx.moveTo(6.5, -4.5); ctx.lineTo(9.5, -0.5); ctx.stroke();   // guard
      ctx.restore();
    }
  } else if (kind === 'blot') {
    ctx.lineWidth = 2.6;
    ctx.beginPath();                                                     // scribbly blob body
    for (let i = 0; i <= 9; i++) {
      const a = (i / 9) * Math.PI * 2, r = 13 * (1 + jit(seed + i) * 0.16);
      const px = Math.cos(a) * r, py = Math.sin(a) * r * 0.92;
      i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
    }
    ctx.closePath();
    ctx.save(); ctx.globalAlpha *= 0.18; ctx.fill(); ctx.restore();
    ctx.stroke();
    ctx.save(); ctx.globalAlpha *= 0.25;                                 // inner scribble
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let i = 0; i < 7; i++) ctx.lineTo(jit(seed * 11 + i) * 8, jit(seed * 13 + i) * 7);
    ctx.stroke(); ctx.restore();
    const fists = atk > 0 ? 4 : 0;
    ctx.beginPath(); ctx.moveTo(-12, 2); ctx.lineTo(-17, -4 - fists + sw); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(12, 2); ctx.lineTo(17, -4 - fists - sw); ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(-4.5, -4, 3.2, 0, 7); ctx.arc(4.5, -4, 3.2, 0, 7); ctx.fill();
    ctx.fillStyle = T.ink;
    ctx.beginPath(); ctx.arc(-4, -3.4, 1.4, 0, 7); ctx.arc(5, -3.4, 1.4, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.moveTo(-8, -9); ctx.lineTo(-2, -6.5);           // angry brows
    ctx.moveTo(8, -9); ctx.lineTo(2, -6.5); ctx.stroke();
  } else if (kind === 'eraser') {
    ctx.save(); ctx.rotate(-0.22);
    ctx.fillStyle = '#f3f0e6'; ctx.strokeStyle = '#9b9488'; ctx.lineWidth = 1.8;
    rrect(-13, -8, 26, 16, 3); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#efa0b4';
    rrect(-13, -8, 10, 16, 3); ctx.fill();
    ctx.strokeStyle = '#9b9488';
    rrect(-13, -8, 26, 16, 3); ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

function drawUnit(u) {
  const T = PL[u.owner], K = KINDS[u.kind];
  ctx.save();
  ctx.translate(u.x, u.y);
  if (u.owner === 1) ctx.rotate(Math.PI);
  drawSketch(u.kind, T, u.ph, u.atk, u.id);
  ctx.restore();
  if (u.hp < K.hp) {                                  // pencil hp bar (readable both ways)
    const w = K.r * 2 + 6, f = Math.max(0, u.hp / K.hp);
    const y = u.y + (u.owner === 0 ? K.r + 8 : -K.r - 8);
    ctx.fillStyle = 'rgba(139,133,120,0.35)';
    ctx.fillRect(u.x - w / 2, y, w, 2.5);
    ctx.fillStyle = T.ink;
    ctx.fillRect(u.x - w / 2, y, w * f, 2.5);
  }
}

function drawFort(side) {
  const T = PL[side], fy = fortY(side), hp = S.fortHp[side];
  const bf = Math.floor(S.t / 8);
  const fieldEdge = fy + mdir(side) * 8;   // field-facing edge of the wall
  ctx.save();
  ctx.translate(jit(side * 99 + bf) * 0.7, jit(side * 77 + bf) * 0.7);
  ctx.strokeStyle = T.ink; ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.fillStyle = T.soft + '0.06)';
  // wall
  ctx.beginPath(); ctx.rect(16, fy - 8, W - 32, 16); ctx.fill(); ctx.stroke();
  // crenellation teeth toward the field
  ctx.beginPath();
  for (let x = 26; x < W - 26; x += 24) ctx.rect(x, Math.min(fieldEdge, fieldEdge + mdir(side) * 6), 10, 6);
  ctx.stroke();
  // three lane towers with flags
  for (let i = 0; i < 3; i++) {
    const tx = laneX(i);
    ctx.fillStyle = PAPER;
    ctx.beginPath(); ctx.rect(tx - 14, fy - 15, 28, 30); ctx.fill(); ctx.stroke();
    // flag pole toward the field
    const py = fy + mdir(side) * 15, tipY = py + mdir(side) * 14;
    ctx.beginPath(); ctx.moveTo(tx, py); ctx.lineTo(tx, tipY); ctx.stroke();
    const wave = Math.sin(S.t * 0.08 + i) * 2;
    ctx.beginPath(); ctx.moveTo(tx, tipY); ctx.lineTo(tx + 12 + wave, tipY + mdir(side) * 4); ctx.lineTo(tx, tipY + mdir(side) * 8); ctx.closePath();
    ctx.fillStyle = T.ink; ctx.fill();
    // window
    ctx.strokeStyle = T.ink;
    ctx.beginPath(); ctx.arc(tx, fy, 3.5, 0, 7); ctx.stroke();
  }
  // damage scribbles
  if (hp < FORT_HP * 0.67) fortCracks(side, 1);
  if (hp < FORT_HP * 0.34) fortCracks(side, 2);
  ctx.restore();
}
function fortCracks(side, n) {
  const fy = fortY(side);
  ctx.strokeStyle = 'rgba(60,55,45,0.55)'; ctx.lineWidth = 1.6;
  for (let k = 0; k < n * 2; k++) {
    const sx = W * (0.15 + hash(side * 31 + k * 7) * 0.7);
    ctx.beginPath(); ctx.moveTo(sx, fy - 8);
    let x = sx, y = fy - 8;
    for (let s = 0; s < 4; s++) { x += jit(side * 13 + k * 5 + s) * 7; y += 4.5; ctx.lineTo(x, y); }
    ctx.stroke();
  }
}

function drawScoreboard() {
  // one hp bar per castle (a bar reads fine from either edge); only the value
  // is duplicated — upright once for each player. Timer stays drawn both ways.
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const side of [0, 1]) {
    const f = Math.max(0, S.fortHp[side] / FORT_HP);
    ctx.save(); ctx.translate(W / 2 + (side === 0 ? -84 : 84) * UI, H / 2); ctx.scale(UI, UI);
    ctx.strokeStyle = PL[side].ink; ctx.lineWidth = 1.6;
    rrect(-36, -5, 72, 10, 4); ctx.stroke();
    ctx.fillStyle = PL[side].soft + '0.85)';
    if (f > 0) { rrect(-34, -3, 68 * f, 6, 2.5); ctx.fill(); }
    const v = String(Math.max(0, Math.ceil(S.fortHp[side])));
    ctx.fillStyle = PL[side].ink; ctx.font = '12px "Patrick Hand", cursive';
    ctx.fillText(v, 0, 15);
    ctx.rotate(Math.PI); ctx.fillText(v, 0, 15);
    ctx.restore();
  }
  bothWays(() => {
    ctx.scale(UI, UI);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = S.sudden ? '#c02020' : '#4a463c';
    ctx.font = '600 17px "Patrick Hand", cursive';
    if (S.sudden) ctx.fillText('SUDDEN DEATH', 0, 0);
    else {
      const secs = Math.max(0, Math.ceil(S.timeLeft / 60));
      ctx.fillText(Math.floor(secs / 60) + ':' + String(secs % 60).padStart(2, '0'), 0, -1);
      if (S.timeLeft <= OT_AT && Math.floor(S.t / 20) % 2) {
        ctx.fillStyle = '#b06a00'; ctx.font = '11px "Patrick Hand", cursive';
        ctx.fillText('×2 ink', 0, 12);
      }
    }
  }, 16 * UI);
}

function drawCards() {
  for (const side of [0, 1]) {
    edgeFrame(side, () => {
      const cw = Math.min(64 * UI, (W - 24) / 5 - 8), gap = 8 * UI, ch = CARD_H * UI;
      const total = 5 * cw + 4 * gap, x0 = (W - total) / 2;
      const T = PL[side];
      const fpx = f => Math.round(f * UI);
      ORDER.forEach((kind, i) => {
        const K = KINDS[kind];
        const x = x0 + i * (cw + gap), y = H - CARD_M * UI - ch;
        const afford = S.ink[side] >= K.cost;
        ctx.save();
        if (!afford) ctx.globalAlpha = 0.42;
        ctx.fillStyle = '#fffdf6';
        ctx.strokeStyle = afford ? T.ink : PENCIL; ctx.lineWidth = 2 * UI;
        rrect(x, y, cw, ch, 9 * UI); ctx.fill(); ctx.stroke();
        ctx.save();
        ctx.translate(x + cw / 2, y + 30 * UI); ctx.scale(UI, UI);
        drawSketch(kind, afford ? T : { ink: PENCIL, soft: 'rgba(139,133,120,' }, 0, 0, side * 50 + i, false, true);
        ctx.restore();
        ctx.fillStyle = afford ? '#4a463c' : PENCIL;
        ctx.font = fpx(12) + 'px "Patrick Hand", cursive';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(K.label, x + cw / 2, y + ch - 12 * UI);
        // ink cost blob
        ctx.fillStyle = afford ? T.ink : PENCIL;
        ctx.beginPath(); ctx.arc(x + cw - 10 * UI, y + 10 * UI, 8 * UI, 0, 7); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.font = '600 ' + fpx(12) + 'px "Patrick Hand", cursive';
        ctx.fillText(K.cost, x + cw - 10 * UI, y + 10.5 * UI);
        ctx.restore();
      });
      // ink pips
      const py = H - (CARD_M + CARD_H + 6 + PIP_H / 2) * UI;
      const deny = S.deny[side] > 0 && Math.floor(S.t / 3) % 2;
      for (let i = 0; i < INK_MAX; i++) {
        const px = x0 + (8 + i * 15) * UI;
        ctx.strokeStyle = deny ? '#c02020' : T.soft + '0.55)';
        ctx.lineWidth = 1.5 * UI;
        ctx.beginPath(); ctx.arc(px, py, 4.6 * UI, 0, 7); ctx.stroke();
        if (i < S.ink[side]) { ctx.fillStyle = T.ink; ctx.beginPath(); ctx.arc(px, py, 3.1 * UI, 0, 7); ctx.fill(); }
      }
      ctx.fillStyle = 'rgba(74,70,60,0.65)';
      ctx.font = fpx(13) + 'px "Patrick Hand", cursive'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      ctx.fillText('W:' + S.wins[side], x0 + total - 4, py);
      // first-match nudge
      if (S.deployCount[side] === 0 && !(aiOn && side === AI_SIDE) && (S.screen === 'play' || S.screen === 'countdown') && Math.floor(S.t / 40) % 2) {
        ctx.fillStyle = T.ink; ctx.font = fpx(15) + 'px "Patrick Hand", cursive'; ctx.textAlign = 'center';
        ctx.fillText('↑ drag a doodle into a lane! ↑', W / 2, y0Hint());
      }
    });
  }
  function y0Hint() { return H - edgeDepth() - 14 * UI; }
}

function drawDrags() {
  for (const d of drags.values()) {
    const T = PL[d.side], K = KINDS[d.kind];
    const inField = d.side === 0 ? d.y < H - edgeDepth() : d.y > edgeDepth();
    if (K.spell) {
      const f = fieldBox();
      const bx = Math.max(f.x0 + 20, Math.min(f.x1 - 20, d.x));
      const by = Math.max(f.y0, Math.min(f.y1, d.y));
      ctx.strokeStyle = T.soft + (inField ? '0.8)' : '0.3)');
      ctx.lineWidth = 2; ctx.setLineDash([6, 6]);
      ctx.beginPath(); ctx.arc(bx, by, K.radius, 0, 7); ctx.stroke();
      ctx.setLineDash([]);
      ctx.save(); ctx.translate(bx, by); if (d.side === 1) ctx.rotate(Math.PI);
      ctx.globalAlpha = 0.8; drawSketch('eraser', T, 0, 0, 5);
      ctx.restore();
      continue;
    }
    const lane = laneOf(d.x);
    if (inField) {
      ctx.fillStyle = T.soft + '0.07)';
      ctx.fillRect(10 + lane * laneW(), fortY(1) + 12, laneW(), fortY(0) - fortY(1) - 24);
    }
    const gx = laneX(lane), gy = spawnY(d.side);
    ctx.save();
    ctx.translate(gx, gy); if (d.side === 1) ctx.rotate(Math.PI);
    ctx.globalAlpha = inField ? 0.9 : 0.35;
    drawSketch(d.kind, T, 0, 0, 9, true);
    if (K.count) { ctx.translate(-14, 6); drawSketch(d.kind, T, 2, 0, 10, true); ctx.translate(28, 0); drawSketch(d.kind, T, 4, 0, 11, true); }
    ctx.restore();
  }
}

// ---------- render ----------
function render() {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  let shx = 0, shy = 0;
  if (S.shake > 0) { S.shake *= 0.88; shx = (Math.random() - 0.5) * S.shake; shy = (Math.random() - 0.5) * S.shake; if (S.shake < 0.3) S.shake = 0; }
  ctx.drawImage(bg, 0, 0, VW, VH);
  ctx.save();
  ctx.translate(PF.x, PF.y);                          // world layer lives in playfield coords
  if (PF.x > 0 || PF.y > 0) { ctx.beginPath(); ctx.rect(-8, -8, W + 16, H + 16); ctx.clip(); }
  ctx.translate(shx, shy);

  // eraser smudge decals
  for (const dc of S.decals) {
    const g = ctx.createRadialGradient(dc.x, dc.y, 2, dc.x, dc.y, dc.r);
    g.addColorStop(0, 'rgba(251,248,238,0.95)'); g.addColorStop(0.75, 'rgba(248,244,232,0.7)'); g.addColorStop(1, 'rgba(248,244,232,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(dc.x, dc.y, dc.r, 0, 7); ctx.fill();
    ctx.strokeStyle = 'rgba(150,143,128,0.13)'; ctx.lineWidth = 3;
    for (let k = 0; k < 3; k++) {
      ctx.beginPath();
      ctx.arc(dc.x + jit(dc.seed + k) * 8, dc.y + jit(dc.seed + k + 9) * 8, dc.r * (0.35 + k * 0.18), 0.4 + k, 2.6 + k);
      ctx.stroke();
    }
  }

  if (S.screen !== 'title') {
    // spawn row hints
    for (const side of [0, 1]) {
      ctx.strokeStyle = PL[side].soft + '0.2)'; ctx.lineWidth = 1.5; ctx.setLineDash([4, 7]);
      ctx.beginPath(); ctx.moveTo(20, spawnY(side)); ctx.lineTo(W - 20, spawnY(side)); ctx.stroke();
      ctx.setLineDash([]);
    }
    drawFort(0); drawFort(1);

    // bombs: telegraph + falling eraser
    for (const bmb of S.bombs) {
      const K = KINDS.eraser, T = PL[bmb.owner];
      const k = 1 - bmb.t / K.delay;
      ctx.strokeStyle = T.soft + (0.35 + 0.4 * k) + ')';
      ctx.lineWidth = 2 + k * 1.5; ctx.setLineDash([6, 6]);
      ctx.beginPath(); ctx.arc(bmb.x, bmb.y, K.radius * (1.15 - 0.15 * k), 0, 7); ctx.stroke();
      ctx.setLineDash([]);
      const drop = (1 - k) * 90;                       // slides in from the thrower's side
      ctx.save();
      ctx.translate(bmb.x, bmb.y - mdir(bmb.owner) * drop);
      if (bmb.owner === 1) ctx.rotate(Math.PI);
      ctx.globalAlpha = 0.9;
      drawSketch('eraser', T, 0, 0, bmb.seed);
      ctx.restore();
    }

    for (const u of S.units) drawUnit(u);

    // arrows + pencils
    for (const a of S.arrows) {
      const ang = Math.atan2(a.vy, a.vx);
      ctx.save();
      ctx.translate(a.x, a.y); ctx.rotate(ang);
      if (a.pencil) {
        ctx.lineCap = 'round';
        ctx.strokeStyle = '#e8a33c'; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.moveTo(-8, 0); ctx.lineTo(5, 0); ctx.stroke();
        ctx.strokeStyle = '#efa0b4'; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.moveTo(-11, 0); ctx.lineTo(-8, 0); ctx.stroke();
        ctx.strokeStyle = '#4a463c'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(5, 0); ctx.lineTo(10, 0); ctx.stroke();
      } else {
        ctx.strokeStyle = PL[a.owner].ink; ctx.lineWidth = 2; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(-9, 0); ctx.lineTo(4, 0); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(4, 0); ctx.lineTo(0, -3); ctx.moveTo(4, 0); ctx.lineTo(0, 3); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(-9, -2.5); ctx.lineTo(-6, 0); ctx.lineTo(-9, 2.5); ctx.stroke();
      }
      ctx.restore();
    }
  }

  // particles
  for (const q of S.parts) {
    const a = Math.min(1, q.life / (q.max ? q.max * 0.55 : 12));
    ctx.globalAlpha = a;
    if (q.type === 'txt') {
      const grow = Math.min(1, (q.max - q.life) / 6);
      ctx.save();
      ctx.translate(q.x, q.y); ctx.rotate(q.rot); ctx.scale(grow, grow);
      ctx.font = '700 21px Caveat, cursive'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.strokeStyle = PAPER; ctx.lineWidth = 4; ctx.strokeText(q.txt, 0, 0);
      ctx.fillStyle = q.color; ctx.fillText(q.txt, 0, 0);
      ctx.restore();
    } else if (q.type === 'puff') {
      ctx.fillStyle = q.color;
      ctx.beginPath(); ctx.arc(q.x, q.y, q.size, 0, 7); ctx.fill();
    } else {
      ctx.save();
      ctx.translate(q.x, q.y); ctx.rotate(q.rot);
      ctx.strokeStyle = q.color; ctx.lineWidth = 1.8; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-q.size / 2, 0); ctx.lineTo(q.size / 2, 0); ctx.stroke();
      ctx.restore();
    }
  }
  ctx.globalAlpha = 1;
  ctx.restore();
  ctx.save();
  ctx.translate(PF.x, PF.y);                          // UI layer: playfield coords, no shake

  if (S.screen === 'play' || S.screen === 'countdown') {
    drawScoreboard();
    drawCards();
    drawDrags();
    if (aiOn) {
      ctx.fillStyle = 'rgba(74,70,60,0.5)';
      ctx.font = '600 12px "Patrick Hand", cursive'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('VS AI', W / 2, H / 2 + 46);
    }
  }

  if (S.screen === 'countdown') {
    bothWays(() => {
      ctx.font = '700 54px Caveat, cursive'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = '#4a463c';
      ctx.fillText(String(S.count), 0, 0);
    }, Math.min(H * 0.16, 150));
  }
  if (S.msg) {
    bothWays(() => {
      ctx.font = '600 20px "Patrick Hand", cursive'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.globalAlpha = Math.min(1, S.msg.t / 20);
      ctx.strokeStyle = PAPER; ctx.lineWidth = 5; ctx.strokeText(S.msg.text, 0, 0);
      ctx.fillStyle = S.msg.color; ctx.fillText(S.msg.text, 0, 0);
      ctx.globalAlpha = 1;
    }, Math.min(H * 0.11, 105));
  }
  if (S.screen === 'title') drawTitle();
  if (S.screen === 'over') drawOver();
  ctx.restore();
}

function drawTitle() {
  // explainer title: ONE upright full-screen copy, read together with the
  // phone held normally — then laid flat to play. Neutral ink for the prose,
  // both pen colours only as decoration. k shrinks on short/narrow screens.
  const cx = W / 2;
  const k = Math.min(1, H / 700, W / 380);
  const px = f => Math.max(10, Math.round(f * k));
  const NEUTRAL = { ink: '#4a463c', soft: 'rgba(74,70,60,' };
  const troops = [
    ['dude',   0, 'DUDE — 2 ink',   'cheap, solid swordsman — your bread and butter'],
    ['mob',    1, 'MOB — 3 ink',    'three fast imps · swarm and melt big BLOTs'],
    ['archer', 0, 'ARCHER — 3 ink', 'shoots from afar · outranges every melee doodle'],
    ['blot',   1, 'BLOT — 5 ink',   'slow ink tank, wrecks castles — MOBs melt it'],
    ['eraser', -1, 'ERASER — 4 ink', 'bomb · erases doodles of BOTH colours'],
  ];
  // soft paper wash so the explainer reads cleanly over the field
  ctx.save();
  ctx.fillStyle = 'rgba(251,248,238,0.85)';
  const ww = Math.min(W - 16, px(372)), wh = px(500);
  rrect(cx - ww / 2, H / 2 - px(4) - wh / 2, ww, wh, 14); ctx.fill();
  ctx.strokeStyle = 'rgba(139,133,120,0.35)'; ctx.lineWidth = 1.5;
  ctx.setLineDash([8, 7]); ctx.stroke(); ctx.setLineDash([]);
  ctx.restore();
  let y = H / 2 - px(216);
  ctx.textBaseline = 'middle';
  ctx.font = '700 ' + px(50) + 'px Caveat, cursive';
  ctx.textAlign = 'right'; ctx.fillStyle = PL[0].ink; ctx.fillText('SCRAWL', cx + 2, y);
  ctx.textAlign = 'left'; ctx.fillStyle = PL[1].ink; ctx.fillText('BRAWL', cx + 8, y);
  y += px(36);
  ctx.textAlign = 'center'; ctx.font = px(17) + 'px "Patrick Hand", cursive'; ctx.fillStyle = '#6b6558';
  ctx.fillText('drag doodles into a lane — smash the other castle', cx, y);
  y += px(44);
  for (const [kind, col, name, role] of troops) {
    const T = col < 0 ? NEUTRAL : PL[col];
    ctx.save();
    ctx.translate(cx - px(148), y + px(6));
    ctx.scale(0.95 * k, 0.95 * k);
    drawSketch(kind, T, 2, 0, 40 + ORDER.indexOf(kind), false, true);
    ctx.restore();
    ctx.textAlign = 'left';
    ctx.font = '700 ' + px(16) + 'px "Patrick Hand", cursive';
    ctx.fillStyle = col < 0 ? '#4a463c' : PL[col].ink;
    ctx.fillText(name, cx - px(122), y);
    ctx.font = px(14) + 'px "Patrick Hand", cursive'; ctx.fillStyle = '#4a463c';
    ctx.fillText(role, cx - px(122), y + px(18));
    y += px(45);
  }
  y += px(8);
  ctx.textAlign = 'center'; ctx.font = px(15) + 'px "Patrick Hand", cursive'; ctx.fillStyle = '#6b6558';
  ctx.fillText('ink refills on its own — every doodle spends some', cx, y); y += px(21);
  ctx.fillText('send waves! a lone doodle gets pencilled by the castle', cx, y); y += px(21);
  ctx.fillText('150 second match · the final 30s refills ink ×2', cx, y); y += px(21);
  ctx.fillText('tied castles → sudden death: next hit wins', cx, y); y += px(34);
  ctx.font = '700 ' + px(22) + 'px Caveat, cursive'; ctx.fillStyle = '#4a463c';
  ctx.fillText('now lay the phone flat between you', cx, y); y += px(30);
  if (Math.floor(S.t / 30) % 2) {
    ctx.fillStyle = '#4a463c'; ctx.font = '600 ' + px(19) + 'px "Patrick Hand", cursive';
    ctx.fillText('TAP TO SCRIBBLE', cx, y);
  }
}
function drawOver() {
  const T = PL[S.winner];
  bothWays(() => {
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    // doodle crown
    ctx.save();
    ctx.translate(0, -46); ctx.strokeStyle = '#d8a018'; ctx.fillStyle = 'rgba(232,190,60,0.35)'; ctx.lineWidth = 2.5; ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(-20, 8); ctx.lineTo(-22, -8); ctx.lineTo(-11, 0); ctx.lineTo(0, -12); ctx.lineTo(11, 0); ctx.lineTo(22, -8); ctx.lineTo(20, 8); ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.restore();
    ctx.font = '700 44px Caveat, cursive';
    ctx.fillStyle = T.ink; ctx.fillText(T.name + ' WINS!', 0, 0);
    ctx.font = '16px "Patrick Hand", cursive'; ctx.fillStyle = '#6b6558';
    ctx.fillText('castles: ' + Math.max(0, S.fortHp[0]) + ' — ' + Math.max(0, S.fortHp[1]), 0, 34);
    ctx.fillText('wins: ' + S.wins[0] + ' — ' + S.wins[1], 0, 56);
    if (Math.floor(S.t / 30) % 2) {
      ctx.fillStyle = '#4a463c'; ctx.font = '600 18px "Patrick Hand", cursive';
      ctx.fillText('TAP FOR REMATCH', 0, 90);
    }
  }, Math.min(H * 0.18, 170));
}

// ---------- audio: pencil-and-paper foley, no chiptune ----------
let actx = null, noiseBuf = null;
function unlock() {
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume();
    if (actx && !noiseBuf) {
      noiseBuf = actx.createBuffer(1, actx.sampleRate, actx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
  } catch {}
}
function scratch(dur, freq, q, vol, t0) {
  if (!actx || !noiseBuf) return;
  const src = actx.createBufferSource(); src.buffer = noiseBuf;
  src.loop = true; src.playbackRate.value = 0.7 + Math.random() * 0.6;
  const f = actx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
  const g = actx.createGain();
  const t = actx.currentTime + (t0 || 0);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(actx.destination);
  src.start(t); src.stop(t + dur + 0.03);
}
function blip(f0, f1, t0, dur, vol, type) {
  if (!actx) return;
  const o = actx.createOscillator(), g = actx.createGain();
  o.type = type || 'triangle';
  const t = actx.currentTime + t0;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(f1, 1), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(actx.destination);
  o.start(t); o.stop(t + dur + 0.02);
}
function sfx(kind) {
  if (kind === 'deploy') { scratch(0.13, 2000, 1.2, 0.14); scratch(0.09, 3200, 1.5, 0.08, 0.06); }
  else if (kind === 'pick') scratch(0.05, 2600, 2, 0.06);
  else if (kind === 'tok') blip(300 + Math.random() * 60, 160, 0, 0.05, 0.07);
  else if (kind === 'pop') { blip(480, 90, 0, 0.09, 0.1, 'square'); scratch(0.05, 4000, 1, 0.05); }
  else if (kind === 'arrow') scratch(0.06, 5200, 2.5, 0.06);
  else if (kind === 'pencil') { scratch(0.05, 4600, 2.5, 0.05); blip(700, 500, 0, 0.04, 0.03); }
  else if (kind === 'fortHit') { blip(150, 55, 0, 0.16, 0.16); scratch(0.14, 900, 1, 0.1); }
  else if (kind === 'boom') { blip(120, 40, 0, 0.3, 0.15); scratch(0.28, 700, 0.8, 0.16); scratch(0.2, 1600, 1, 0.1, 0.1); }
  else if (kind === 'deny') blip(220, 140, 0, 0.1, 0.08, 'square');
  else if (kind === 'count') blip(520, 520, 0, 0.07, 0.08);
  else if (kind === 'go') { blip(520, 1040, 0, 0.14, 0.11); scratch(0.12, 2400, 1.2, 0.1); }
  else if (kind === 'ot') { blip(660, 880, 0, 0.1, 0.1); blip(880, 1100, 0.1, 0.12, 0.1); }
  else if (kind === 'sudden') { blip(200, 90, 0, 0.25, 0.14, 'sawtooth'); blip(200, 90, 0.25, 0.25, 0.14, 'sawtooth'); }
  else if (kind === 'win') { [523, 659, 784, 1047].forEach((f, i) => blip(f, f, i * 0.11, 0.14, 0.11)); scratch(0.4, 3000, 0.8, 0.06, 0.44); }
}

resize();
requestAnimationFrame(tick);

// test hooks
window.__g = {
  S, step, render, startMatch, deploy, resize,
  geom: () => ({ W, H, VW, VH, UI, SC, PF: { ...PF }, laneW: laneW(), laneX: [laneX(0), laneX(1), laneX(2)], fortY: [fortY(0), fortY(1)], edgeDepth: edgeDepth() }),
  cardRects,
  play() { startMatch(); S.screen = 'play'; },
  setAI(on) { aiOn = !!on; ai.cool = 60; ai.plan = null; },
  setInk(side, v) { S.ink[side] = v; },
  fort(side) { return S.fortHp[side]; },
  units() { return S.units; },
};
})();
