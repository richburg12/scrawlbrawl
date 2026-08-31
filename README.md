# SCRAWLBRAWL

Real-time doodle lane battler for two players sitting face to face with one
phone flat on the table. Part of the FLATPLAY suite.

Blue pen vs red pen on notebook paper. Drag troop cards from your own edge
into one of three lanes; doodle armies march, clash mid-page, and siege the
enemy castle. Ink regenerates over time — spend it well, read your opponent's
hands, counter-pick their pushes.

## Rules

- **150 second match.** Destroy the enemy castle (300 HP), or have the
  healthier castle when time runs out. Last 30 seconds: **overtime, double ink**.
  Tied at the buzzer: **sudden death — next castle hit wins**.
- **Ink**: max 10, regenerates automatically. Every card costs ink.
- Castles defend themselves by throwing pencils (better than any single
  unescorted troop can survive — send waves, not stragglers).

## Troops

| Card | Cost | Role |
|---|---|---|
| DUDE | 2 | cheap efficient swordsman |
| MOB | 3 | three fast imps — swarms down big single targets (counters BLOT) |
| ARCHER | 3 | outranges melee (counters DUDE), fragile |
| BLOT | 5 | huge ink-monster tank, wrecks castles, slow |
| ERASER | 4 | spell: erases EVERY doodle in the circle, both colors — lead your target |

## Tech

Pure static site, no engine: fixed-timestep canvas sim, all tuning constants
at the top of `game.js`. In-game UI is drawn twice/rotated so each player
reads their own edge upright; the title explainer is a single upright screen
both players read together before laying the phone flat. Web-audio foley is
pencil-scratch noise, not chiptune. Wins tally in localStorage.

## Test

```
node sim-test.js
```

Headless DOM-stubbed simulation: counter matchups, ink economy, timer /
overtime / sudden-death flow, three full random AI-vs-AI matches, render
smoke test.
