// DATA FUSE — daily challenge core (pure logic, no DOM).
// A day's board is fully determined by its date key, so every player gets the
// same run. Goal rotates on a fixed 7-day table (deterministic, testable).
import { MILESTONES } from './config.js';

export const DAILY_KEY = 'cyber.data-fuse.daily.v1';

/** Local-time date key, YYYY-MM-DD. */
export function dateKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** FNV-1a 32-bit hash → stable positive seed for a date. */
export function seedFor(key) {
  let h = 0x811c9dc5;
  const s = `data-fuse:${key}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

// Seven goals, indexed by weekday (0 = Sunday). Fixed table: players learn the rhythm.
export const DAILY_GOALS = [
  { id: 'sun-score', type: 'score', target: 800 },
  { id: 'mon-tile', type: 'tile', target: 256 },
  { id: 'tue-moves', type: 'movesTile', target: 128, moves: 18 },
  { id: 'wed-tile', type: 'tile', target: 512 },
  { id: 'thu-score', type: 'score', target: 800 },
  { id: 'fri-moves', type: 'movesTile', target: 256, moves: 30 },
  { id: 'sat-tile', type: 'tile', target: 384 },
];

/** Goal for a date key (parsed as local noon to avoid DST edges). */
export function goalFor(key) {
  const [y, m, d] = key.split('-').map(Number);
  const wd = new Date(y, m - 1, d, 12).getDay();
  return DAILY_GOALS[wd];
}

/** Compact goal for the HUD (space is tight). */
export function goalShort(goal) {
  if (goal.type === 'score') return goal.target.toLocaleString('en-US');
  if (goal.type === 'tile') return String(goal.target);
  return `${goal.target}/${goal.moves}`;
}

export function goalText(goal, t) {
  if (goal.type === 'score') return t('dailyGoalScore', { n: goal.target.toLocaleString('en-US') });
  if (goal.type === 'tile') return t('dailyGoalTile', { n: goal.target });
  return t('dailyGoalMoves', { n: goal.target, m: goal.moves });
}

/** Progress + completion for a finished (or in-progress) game. */
export function evaluate(game, goal) {
  const score = game.score || 0;
  const tile = game.maxTile || 0;
  const moves = game.moves || 0;
  if (goal.type === 'score') return { done: score >= goal.target, ratio: Math.min(1, score / goal.target), score, tile, moves };
  if (goal.type === 'tile') return { done: tile >= goal.target, ratio: Math.min(1, tile / goal.target), score, tile, moves };
  const reached = tile >= goal.target;
  return {
    done: reached && moves <= goal.moves,
    ratio: Math.min(1, Math.max(tile / goal.target, 0)) * (moves <= goal.moves ? 1 : 0.5),
    score, tile, moves,
  };
}

const empty = (key) => ({
  v: 1, date: key, seed: seedFor(key), goal: goalFor(key),
  attempts: 0, finished: false, done: false, bestScore: 0, bestTile: 0,
  badge: null, streak: 0, bestStreak: 0, lastDoneDate: null,
});

function sanitize(raw, key) {
  const base = empty(key);
  if (!raw || typeof raw !== 'object') return base;
  const out = { ...base };
  // Cross-day fields always carry over.
  for (const k of ['streak', 'bestStreak']) {
    if (Number.isFinite(raw[k]) && raw[k] >= 0) out[k] = Math.floor(raw[k]);
  }
  if (typeof raw.lastDoneDate === 'string') out.lastDoneDate = raw.lastDoneDate;
  if (raw.date !== key) return out; // new day: day-specific fields stay reset
  // Same day: restore the scored run.
  for (const k of ['attempts', 'bestScore', 'bestTile']) {
    if (Number.isFinite(raw[k]) && raw[k] >= 0) out[k] = Math.floor(raw[k]);
  }
  out.attempts = Math.min(1, out.attempts);
  if (typeof raw.done === 'boolean') out.done = raw.done;
  if (typeof raw.finished === 'boolean') out.finished = raw.finished;
  if (typeof raw.badge === 'string') out.badge = raw.badge;
  return out;
}

/** Storage-backed daily state. `storage` = localStorage-like (getItem/setItem). */
export function createDaily(storage, now = () => new Date()) {
  const read = () => {
    let rawText = null;
    try { rawText = storage.getItem(DAILY_KEY); } catch { rawText = null; }
    let raw = null;
    try { raw = JSON.parse(rawText || 'null'); } catch { raw = null; }
    return { state: sanitize(raw, dateKey(now())), existed: rawText !== null };
  };
  const write = (s) => { try { storage.setItem(DAILY_KEY, JSON.stringify(s)); } catch { /* blocked */ } };

  return {
    key: () => dateKey(now()),
    /** Today's state, rolling over the day-specific fields. */
    state() {
      const key = dateKey(now());
      const { state: s, existed } = read();
      const grant = !s.done && s.finished && s.goal.type !== 'movesTile'
        && (s.goal.type === 'score' ? s.bestScore >= s.goal.target : s.bestTile >= s.goal.target);
      if (grant) {
        const g = {
          ...s, done: true, badge: key,
          streak: s.lastDoneDate && s.lastDoneDate !== key ? s.streak + 1 : (s.lastDoneDate === key ? s.streak : 1),
        };
        g.bestStreak = Math.max(g.bestStreak, g.streak); g.lastDoneDate = key;
        write(g); return g;
      }
      if (!existed || s.date !== key) {
        const carry = { streak: s.streak, bestStreak: s.bestStreak, lastDoneDate: s.lastDoneDate };
        const fresh = { ...empty(key), ...carry };
        write(fresh);
        return fresh;
      }
      return s;
    },
    /** Call when a scored daily run starts. Returns true if this run counts. */
    begin() {
      const s = this.state();
      if (s.attempts >= 1) return false;
      const next = { ...s, attempts: 1 };
      write(next);
      return true;
    },
    /** Record the result of the scored run; safe to call repeatedly. */
    finish(game) {
      const s = this.state();
      if (!s.attempts || s.finished) return s; // only the first (scored) run is recorded
      const ev = evaluate(game, s.goal);
      const next = { ...s, finished: true, bestScore: Math.max(s.bestScore, ev.score), bestTile: Math.max(s.bestTile, ev.tile) };
      if (ev.done && !s.done) {
        next.done = true;
        next.badge = s.date;
        next.streak = s.lastDoneDate && s.lastDoneDate !== s.date ? s.streak + 1 : (s.lastDoneDate === s.date ? s.streak : 1);
        next.bestStreak = Math.max(s.bestStreak, next.streak);
        next.lastDoneDate = s.date;
      }
      write(next);
      return next;
    },
    /** Display helper: 未玩 / 已達標 / 差少少 */
    statusText(t, s = this.state()) {
      if (s.done) return t('dailyDone');
      if (!s.attempts) return t('dailyNotPlayed');
      if (!s.finished) return t('dailyPlaying');
      return t('dailyTryAgain');
      return t('dailyNotPlayed');
    },
  };
}

export const DAILY_ENABLED = true;
export { MILESTONES };
