// Daily challenge core tests — node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { dateKey, seedFor, goalFor, evaluate, createDaily, goalShort, DAILY_GOALS, DAILY_KEY } from '../js/daily.js';
import { FuseGame, makeRng } from '../js/logic.js';

function fakeStorage(init = {}) {
  const map = new Map(Object.entries(init));
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), _map: map };
}

const t = (k, v = {}) => `${k}:${JSON.stringify(v)}`;

test('dateKey is local YYYY-MM-DD', () => {
  assert.equal(dateKey(new Date(2026, 11, 12, 23, 59)), '2026-12-12');
  assert.equal(dateKey(new Date(2026, 0, 5, 0, 1)), '2026-01-05');
});

test('seedFor is stable and differs between days', () => {
  assert.equal(seedFor('2026-12-12'), seedFor('2026-12-12'));
  assert.notEqual(seedFor('2026-12-12'), seedFor('2026-12-13'));
  assert.ok(seedFor('2026-12-12') >= 0);
});

test('same seed reproduces the same opening board', () => {
  const a = new FuseGame({ rng: makeRng(seedFor('2026-12-12')) });
  const b = new FuseGame({ rng: makeRng(seedFor('2026-12-12')) });
  const snapA = a.snapshot();
  const snapB = b.snapshot();
  assert.deepEqual(snapA.values, snapB.values);
});

test('different days give different boards', () => {
  const a = new FuseGame({ rng: makeRng(seedFor('2026-12-12')) }).snapshot();
  const b = new FuseGame({ rng: makeRng(seedFor('2026-12-13')) }).snapshot();
  assert.notDeepEqual(a.values, b.values);
});

test('goal rotates on a fixed weekday table', () => {
  // 2026-12-12 is a Saturday; 2026-12-13 Sunday.
  assert.equal(goalFor('2026-12-12').id, 'sat-tile');
  assert.equal(goalFor('2026-12-13').id, 'sun-score');
  assert.equal(goalFor('2026-12-14').id, 'mon-tile');
});

test('score goals stay in the tuned range (800, not 6,000)', () => {
  for (const g of DAILY_GOALS) {
    if (g.type === 'score') assert.ok(g.target <= 2000, `${g.id} target ${g.target} is too high for this game`);
  }
});

test('HUD goal labels stay short enough not to clip', () => {
  for (const g of [{ type: 'score', target: 10000 }, { type: 'tile', target: 512 }, { type: 'movesTile', target: 256, moves: 30 }]) {
    const txt = goalShort(g);
    assert.ok(txt.length <= 9, `too long: ${txt}`);
    assert.ok(!txt.includes('undefined'));
  }
});

test('evaluate handles all three goal types', () => {
  assert.equal(evaluate({ score: 6000, maxTile: 128, moves: 20 }, { type: 'score', target: 6000 }).done, true);
  assert.equal(evaluate({ score: 5999, maxTile: 128, moves: 20 }, { type: 'score', target: 6000 }).done, false);
  assert.equal(evaluate({ score: 1, maxTile: 256, moves: 20 }, { type: 'tile', target: 256 }).done, true);
  assert.equal(evaluate({ score: 1, maxTile: 128, moves: 18 }, { type: 'movesTile', target: 128, moves: 18 }).done, true);
  assert.equal(evaluate({ score: 1, maxTile: 128, moves: 19 }, { type: 'movesTile', target: 128, moves: 18 }).done, false);
});

test('only the first attempt of a day counts', () => {
  const s = fakeStorage();
  const d = createDaily(s, () => new Date(2026, 11, 12, 10));
  assert.equal(d.begin(), true);
  assert.equal(d.begin(), false);
  const st = d.finish({ score: 9000, maxTile: 384, moves: 60 });
  assert.equal(st.done, true);
  const st2 = d.finish({ score: 100, maxTile: 8, moves: 2 });
  assert.equal(st2.bestScore, 9000, 'later runs must not lower or overwrite the scored run');
});

test('day rollover resets the day but keeps streak', () => {
  const s = fakeStorage();
  let now = new Date(2026, 11, 12, 10);
  const d = createDaily(s, () => now);
  d.begin();
  d.finish({ score: 9000, maxTile: 384, moves: 40 });
  assert.equal(d.state().done, true);
  now = new Date(2026, 11, 13, 9);
  const st = d.state();
  assert.equal(st.date, '2026-12-13');
  assert.equal(st.attempts, 0);
  assert.equal(st.done, false);
  assert.equal(st.streak, 1, 'streak carried across the day');
});

test('corrupt storage never throws', () => {
  const s = fakeStorage({ [DAILY_KEY]: '{' });
  const d = createDaily(s, () => new Date(2026, 11, 12, 10));
  const st = d.state();
  assert.equal(st.date, '2026-12-12');
  assert.equal(st.attempts, 0);
});

test('practice runs never overwrite the scored run', () => {
  const s = fakeStorage();
  const d = createDaily(s, () => new Date(2026, 11, 12, 10));
  d.begin();
  d.finish({ score: 3000, maxTile: 128, moves: 40 });
  const before = d.state();
  const again = d.finish({ score: 99999, maxTile: 4096, moves: 40 });
  assert.equal(again.bestScore, before.bestScore);
  assert.equal(again.finished, true);
});

test('status text reflects state', () => {
  const s = fakeStorage();
  const d = createDaily(s, () => new Date(2026, 11, 12, 10));
  assert.match(d.statusText(t), /dailyNotPlayed/);
  d.begin();
  assert.match(d.statusText(t), /dailyPlaying/);
  d.finish({ score: 99999, maxTile: 1024, moves: 30 });
  assert.match(d.statusText(t), /dailyDone/);

  // A fresh scored run that misses the goal → practice label afterwards.
  const s2 = fakeStorage();
  const d2 = createDaily(s2, () => new Date(2026, 11, 12, 10));
  d2.begin();
  d2.finish({ score: 1, maxTile: 4, moves: 3 });
  assert.match(d2.statusText(t), /dailyTryAgain/);
});
