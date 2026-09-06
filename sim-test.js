/* Headless simulation tests for SCRAWLBRAWL. Run: node sim-test.js
   Stubs out DOM/canvas/audio and drives the game via window.__g hooks. */
'use strict';

// ---------- DOM stubs ----------
function makeCtx() {
  const t = {};
  return new Proxy(t, {
    get(tgt, p) {
      if (p === 'canvas') return canvasStub;
      if (p === 'createLinearGradient' || p === 'createRadialGradient' || p === 'createPattern')
        return () => ({ addColorStop() {} });
      if (p === 'measureText') return () => ({ width: 10 });
      if (p in tgt) return tgt[p];
      return () => {};
    },
    set(tgt, p, v) { tgt[p] = v; return true; },
  });
}
function makeCanvas() {
  return { getContext: () => makeCtx(), style: {}, width: 0, height: 0, addEventListener() {} };
}
const canvasStub = makeCanvas();
global.window = {
  innerWidth: 390, innerHeight: 844, devicePixelRatio: 2,
  addEventListener() {},
};
global.document = {
  getElementById: () => canvasStub,
  createElement: () => makeCanvas(),
  addEventListener() {},
};
global.localStorage = { getItem: () => null, setItem() {} };
global.requestAnimationFrame = () => {};

require('./game.js');
const g = global.window.__g;
const S = g.S;

// ---------- helpers ----------
let pass = 0, fail = 0;
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name + (detail ? ' — ' + detail : '')); }
}
function run(ticks) { for (let i = 0; i < ticks; i++) { if (S.screen !== 'play') break; g.step(); } }
function fresh() { g.play(); S.ink = [99, 99]; }
const alive = (side, kind) => S.units.filter(u => u.owner === side && (!kind || u.kind === kind)).length;

// ---------- scenarios ----------
console.log('1) symmetric duel: dude vs dude, same lane');
{
  fresh();
  g.deploy(0, 'dude', 1, 0, 0);
  g.deploy(1, 'dude', 1, 0, 0);
  run(60 * 40);
  ok(alive(0) === 0 && alive(1) === 0, 'both dudes trade evenly and die', `left: ${alive(0)}/${alive(1)}`);
  ok(S.fortHp[0] === 300 && S.fortHp[1] === 300, 'no castle damage from an even trade', S.fortHp.join('/'));
}

console.log('2) lone BLOT vs undefended castle');
{
  fresh();
  g.deploy(0, 'blot', 1, 0, 0);
  run(60 * 60);
  const dmg = 300 - S.fortHp[1];
  ok(alive(0, 'blot') === 0, 'castle pencils eventually kill the lone blot');
  ok(dmg >= 60 && dmg <= 200, 'lone blot deals meaningful but not fatal damage (60-200)', 'dealt ' + dmg);
}

console.log('3) MOB (3 ink) counters BLOT (5 ink) mid-lane');
{
  fresh();
  g.deploy(0, 'mob', 1, 0, 0);
  g.deploy(1, 'blot', 1, 0, 0);
  run(60 * 40);
  ok(alive(1, 'blot') === 0, 'the mob brings down the blot', 'blot alive: ' + alive(1, 'blot'));
}

console.log('4) ARCHER beats DUDE in an open lane');
{
  fresh();
  g.deploy(0, 'archer', 1, 0, 0);
  g.deploy(1, 'dude', 1, 0, 0);
  let duelT = 0;
  while (alive(1, 'dude') > 0 && duelT++ < 60 * 40) g.step();   // check right after the duel,
  run(30);                                                       // before castle fire matters
  ok(alive(1, 'dude') === 0, 'dude dies', 'dude alive: ' + alive(1, 'dude'));
  ok(alive(0, 'archer') === 1, 'archer survives (ranged counter works)', 'archer alive: ' + alive(0, 'archer'));
}

console.log('5) ERASER wipes a mob (both-sides friendly fire)');
{
  fresh();
  g.deploy(0, 'mob', 0, 0, 0);
  run(60 * 2);
  const m = S.units.find(u => u.kind === 'mob');
  g.deploy(1, 'eraser', 0, m.x, m.y - 1.2 * 55);   // lead the marching mob by its travel during the fuse
  g.deploy(1, 'dude', 0, 0, 0);   // red's own dude far away survives
  run(60 * 3);
  ok(alive(0, 'mob') === 0, 'all three mob imps erased', 'imps left: ' + alive(0, 'mob'));
}

console.log('6) ink economy');
{
  fresh();
  S.ink = [1, 1];
  ok(g.deploy(0, 'blot', 0, 0, 0) === false, 'cannot deploy without ink');
  ok(S.ink[0] === 1, 'failed deploy refunds nothing/spends nothing');
  S.ink = [10, 10];
  g.deploy(0, 'dude', 0, 0, 0);
  ok(S.ink[0] === 8, 'dude costs 2', 'ink: ' + S.ink[0]);
  S.units = [];
  run(60 * 30);
  ok(S.ink[0] === 10 && S.ink[1] === 10, 'ink regens and caps at 10', S.ink.join('/'));
}

console.log('7) timer -> tie -> sudden death -> next hit wins');
{
  fresh();
  S.timeLeft = 2;
  run(10);
  ok(S.sudden === true && S.screen === 'play', 'equal castles at time-up triggers sudden death');
  g.deploy(0, 'blot', 1, 0, 0);   // a lone dude dies to pencil fire — sudden death still needs a real push
  run(60 * 60);
  ok(S.screen === 'over' && S.winner === 0, 'first castle hit ends sudden death, attacker wins',
    'screen=' + S.screen + ' winner=' + S.winner);
}

console.log('8) timer with unequal castles ends immediately');
{
  fresh();
  S.fortHp = [250, 180];
  S.timeLeft = 2;
  run(10);
  ok(S.screen === 'over' && S.winner === 0, 'higher castle HP wins at time-up', 'winner=' + S.winner);
}

console.log('9) castle destruction ends the match');
{
  fresh();
  S.fortHp[1] = 20;
  g.deploy(0, 'blot', 1, 0, 0);
  run(60 * 60);
  ok(S.screen === 'over' && S.winner === 0, 'blot razes weakened castle, blue wins', 'winner=' + S.winner + ' hp=' + S.fortHp[1]);
}

console.log('10) chaotic full match: random AI vs AI never crashes, always resolves');
{
  for (const seed of [1, 2, 3]) {
    fresh();
    S.ink = [4, 4];
    let rng = seed;
    const rand = () => { rng = (rng * 16807) % 2147483647; return rng / 2147483647; };
    const kinds = ['dude', 'mob', 'archer', 'blot', 'eraser'];
    let steps = 0;
    while (S.screen === 'play' && steps < 60 * 400) {
      g.step(); steps++;
      if (steps % 80 === 0) {
        for (const side of [0, 1]) {
          const k = kinds[Math.floor(rand() * 5)];
          if (S.ink[side] >= 0 && rand() < 0.8) {
            const f = { x: 30 + rand() * 330, y: 200 + rand() * 440 };
            g.deploy(side, k, Math.floor(rand() * 3), f.x, f.y);
          }
        }
      }
    }
    ok(S.screen === 'over', `match ${seed} resolves (winner ${S.winner}, castles ${S.fortHp.map(h => Math.max(0, h)).join('/')}, ${Math.round(steps / 60)}s)`);
  }
}

console.log('11) render smoke test in every screen state');
{
  try {
    S.screen = 'title'; g.render();
    g.play(); g.deploy(0, 'mob', 0, 0, 0); g.deploy(1, 'archer', 2, 0, 0);
    g.deploy(0, 'eraser', 1, 195, 400);
    run(30); g.render();
    S.screen = 'countdown'; S.count = 2; g.render();
    S.screen = 'over'; S.winner = 1; g.render();
    ok(true, 'render() ran without throwing in title/play/countdown/over');
  } catch (err) {
    ok(false, 'render() threw', err.stack.split('\n')[0] + ' @ ' + err.stack.split('\n')[1]);
  }
}

console.log('12) heuristic AI (?ai=1 side) beats the random AI in a majority of matches');
{
  let aiWins = 0, resolved = 0;
  const N = 5, kinds = ['dude', 'mob', 'archer', 'blot', 'eraser'];
  for (let seed = 11; seed < 11 + N; seed++) {
    g.setAI(true);
    fresh();
    S.ink = [4, 4];
    let rng = seed;
    const rand = () => { rng = (rng * 16807) % 2147483647; return rng / 2147483647; };
    let steps = 0;
    while (S.screen === 'play' && steps < 60 * 420) {
      g.step(); steps++;
      if (steps % 80 === 0 && rand() < 0.8) {
        const k = kinds[Math.floor(rand() * 5)];
        g.deploy(0, k, Math.floor(rand() * 3), 30 + rand() * 330, 200 + rand() * 440);
      }
    }
    if (S.screen === 'over') { resolved++; if (S.winner === 1) aiWins++; }
  }
  g.setAI(false);
  ok(resolved === N, 'all heuristic-vs-random matches resolve without crashing', resolved + '/' + N);
  ok(aiWins >= 3, 'heuristic AI wins the majority (' + aiWins + '/' + N + ')');
}

console.log('13) AI mode init: screens render, AI acts through normal deploy rules');
{
  g.setAI(true);
  try {
    S.screen = 'title'; g.render();
    g.startMatch(); g.render();
    ok(S.screen === 'countdown', 'countdown still runs in AI mode');
    g.play();
    let minInk = S.ink[1];
    for (let i = 0; i < 60 * 12 && S.screen === 'play'; i++) { g.step(); minInk = Math.min(minInk, S.ink[1]); }
    g.render();
    ok(S.deployCount[1] > 0, 'AI deploys on its own', 'deploys: ' + S.deployCount[1]);
    ok(minInk >= 0, 'AI never spends ink it does not have', 'min ink ' + minInk);
    S.screen = 'over'; S.winner = 1; g.render();
    ok(true, 'AI-mode render ran without throwing in title/countdown/play/over');
  } catch (err) {
    ok(false, 'AI mode threw', err.stack.split('\n')[0] + ' @ ' + err.stack.split('\n')[1]);
  }
  g.setAI(false);
}

console.log('14) fixed-aspect playfield: phones untouched, iPad clamps to 9:16');
{
  const setView = (w, h) => { global.window.innerWidth = w; global.window.innerHeight = h; g.resize(); };
  for (const [w, h] of [[390, 844], [360, 800], [430, 932], [375, 667]]) {
    setView(w, h);
    const G = g.geom();
    ok(G.PF.x === 0 && G.PF.y === 0 && G.W === w && G.H === h && G.UI === 1,
      `phone ${w}x${h}: playfield = full viewport, UI scale 1`,
      `PF=${G.PF.x},${G.PF.y} ${G.W}x${G.H} UI=${G.UI}`);
  }
  for (const [w, h] of [[768, 1024], [820, 1180], [834, 1112], [1024, 1366]]) {
    setView(w, h);
    const G = g.geom();
    ok(Math.abs(G.W / G.H - 0.5625) < 0.002, `iPad ${w}x${h}: playfield aspect clamps to 9:16`, 'aspect ' + (G.W / G.H).toFixed(4));
    ok(G.PF.x > 0 && Math.abs((w - G.W) / 2 - G.PF.x) <= 1 && G.PF.y === 0,
      `iPad ${w}x${h}: playfield centered, margins become frame`, `PF.x=${G.PF.x}`);
    ok(Math.abs(G.laneX[1] - G.laneX[0] - G.laneW) < 1e-9 && Math.abs(G.laneX[2] - G.laneX[1] - G.laneW) < 1e-9
      && Math.abs(G.laneW * 3 - (G.W - 20)) < 1e-9,
      `iPad ${w}x${h}: three equal lanes derived from the playfield`, 'laneW ' + G.laneW.toFixed(1));
    ok(G.UI > 1 && G.UI <= 1.25, `iPad ${w}x${h}: UI scales up modestly`, 'UI ' + G.UI.toFixed(2));
  }
  setView(768, 1024);
  try {
    S.screen = 'title'; g.render();
    g.play(); S.ink = [99, 99];
    g.deploy(0, 'mob', 0, 0, 0); g.deploy(1, 'archer', 2, 0, 0); g.deploy(0, 'eraser', 1, 288, 500);
    run(60); g.render();
    S.screen = 'countdown'; S.count = 1; g.render();
    S.screen = 'over'; S.winner = 0; g.render();
    ok(true, 'iPad render ran without throwing in title/play/countdown/over');
  } catch (err) {
    ok(false, 'iPad render threw', err.stack.split('\n')[0] + ' @ ' + err.stack.split('\n')[1]);
  }
  const rects = [...g.cardRects(0), ...g.cardRects(1)];
  const Gp = g.geom();
  ok(rects.every(r => r.x >= 0 && r.y >= 0 && r.x + r.w <= Gp.W && r.y + r.h <= Gp.H),
    'card touch rects sit inside the playfield rect on both edges');
  g.setAI(true);
  g.play();
  for (let i = 0; i < 60 * 12 && S.screen === 'play'; i++) g.step();
  ok(S.deployCount[1] > 0, '?ai=1 opponent still deploys at iPad size', 'deploys ' + S.deployCount[1]);
  g.setAI(false);
  setView(390, 844);
  const G0 = g.geom();
  ok(G0.PF.x === 0 && G0.PF.y === 0 && G0.W === 390 && G0.H === 844 && G0.UI === 1,
    'back on a phone: geometry pixel-identical again');
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
