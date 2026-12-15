import { CODES } from './errors.js';

// The guard decides from one probe of the Mac whether it is safe to take over LINE:
// the Mac unlocked with the display awake, the user idle for minIdle seconds, LINE running
// with a window, and Accessibility and Screen Recording on (LINE shows chat titles only as
// pictures, so every title check reads a screenshot). Pure logic: the probe comes from
// native/line-ax.

export const PRIORITY = ['NOPERM', 'NOSCREEN', 'LOCKED', 'DISPLAY_ASLEEP', 'NOLINE', 'ACTIVE'];
export const WAITABLE = new Set(['LOCKED', 'DISPLAY_ASLEEP', 'ACTIVE']);

const LOGIN_WINDOW = 'com.apple.loginwindow';
const SCREEN_SAVER = 'com.apple.ScreenSaver.Engine';

function problem(code, message) {
  return { code, message, action: CODES[code]?.action ?? '' };
}

// Our own clicks and keys (and waking the display) reset the Mac's idle timer too.
// So the user counts as away if idle for minIdle, or if no input has come in since
// our own last input (the lease, written after every input we post).
export function idleSatisfied(idleSeconds, { minIdle = 60, now, lease, tolerance = 0.75 } = {}) {
  if (typeof idleSeconds !== 'number' || !Number.isFinite(idleSeconds) || idleSeconds < 0) {
    return { ok: false, basis: 'unknown' };
  }
  if (idleSeconds >= minIdle) return { ok: true, basis: 'idle' };
  const own = lease?.lastOwnInputAt;
  if (typeof own === 'number' && typeof now === 'number') {
    const sinceOwn = now - own;
    if (sinceOwn >= 0 && idleSeconds + tolerance >= sinceOwn) return { ok: true, basis: 'own-input' };
  }
  return { ok: false, basis: 'idle' };
}

export function decideGuard(probe, { minIdle = 60, now, lease, tolerance } = {}) {
  const problems = [];
  const front = probe?.frontmost?.bundleId ?? '';
  const asleep = Boolean(probe?.display?.asleep) || front === SCREEN_SAVER;
  const locked =
    Boolean(probe?.session?.locked) || probe?.session?.onConsole === false || (!asleep && front === LOGIN_WINDOW);

  if (!probe?.accessibility) {
    problems.push(problem('NOPERM', 'Accessibility permission is off for the app that runs this agent'));
  }
  if (!probe?.screenRecording) {
    problems.push(problem('NOSCREEN', 'Screen Recording is off for the app that runs this agent'));
  }
  if (locked) problems.push(problem('LOCKED', 'the Mac is locked'));
  if (asleep) {
    problems.push(problem('DISPLAY_ASLEEP', front === SCREEN_SAVER ? 'the screen saver is running' : 'the display is asleep'));
  }
  // A LINE whose window is closed is fine: commands reopen it (the Dock-click way). While
  // the Mac is locked or the display sleeps, LINE (a Qt app) lists placeholder windows with
  // the role AXApplication, so its windows say nothing then.
  if (!probe?.line?.running) problems.push(problem('NOLINE', 'LINE is not running'));
  const idle = idleSatisfied(probe?.idleSeconds, { minIdle, now: now ?? probe?.now, lease, tolerance });
  if (!idle.ok) {
    const secs = typeof probe?.idleSeconds === 'number' ? Math.floor(probe.idleSeconds) : '?';
    problems.push(problem('ACTIVE', `The user used the Mac ${secs}s ago (needs ${minIdle}s idle)`));
  }

  problems.sort((a, b) => PRIORITY.indexOf(a.code) - PRIORITY.indexOf(b.code));
  return {
    ok: problems.length === 0,
    problems,
    idleSeconds: probe?.idleSeconds,
    idleBasis: idle.basis,
    screenRecording: Boolean(probe?.screenRecording),
  };
}

// Waiting only helps when every problem can go away by itself.
export function worthWaiting(decision) {
  return !decision.ok && decision.problems.every((p) => WAITABLE.has(p.code));
}

// Waking the display is fine only when the user has been away long enough and nothing else is
// wrong: waking a locked Mac just shows the lock screen.
export function onlyAsleep(decision) {
  return !decision.ok && decision.problems.length === 1 && decision.problems[0].code === 'DISPLAY_ASLEEP';
}
