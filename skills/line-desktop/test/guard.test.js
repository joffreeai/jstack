import assert from 'node:assert/strict';
import { test } from 'node:test';
import { guardCommand } from '../lib/commands/guard.js';
import { decideGuard, idleSatisfied, onlyAsleep, worthWaiting } from '../lib/guard.js';
import { readLease } from '../lib/state.js';
import { FakeUI, awakeProbe, makeCtx } from './helpers/fake-ui.js';

const codes = (d) => d.problems.map((p) => p.code);

test('an awake, unlocked, idle Mac with LINE open passes', () => {
  const d = decideGuard(awakeProbe());
  assert.equal(d.ok, true);
  assert.deepEqual(d.problems, []);
  assert.equal(d.idleBasis, 'idle');
});

test('each problem gets its own code, most important first', () => {
  const d = decideGuard(
    awakeProbe({
      accessibility: false,
      session: { locked: true, onConsole: true },
      display: { asleep: true },
      idleSeconds: 5,
      line: { running: false },
    }),
  );
  assert.deepEqual(codes(d), ['NOPERM', 'LOCKED', 'DISPLAY_ASLEEP', 'NOLINE', 'ACTIVE']);
  assert.match(d.problems[0].action, /Privacy & Security > Accessibility/);
  const noScreen = decideGuard(awakeProbe({ screenRecording: false }));
  assert.deepEqual(codes(noScreen), ['NOSCREEN']);
  assert.match(noScreen.problems[0].action, /Screen & System Audio Recording/);
  assert.match(d.problems[0].action, /the app that runs this agent/);
  assert.match(d.problems[0].action, /Never click/);
});

test('locked: the lock flag, an off-console session, or the login window in front', () => {
  assert.deepEqual(codes(decideGuard(awakeProbe({ session: { locked: true, onConsole: true } }))), ['LOCKED']);
  assert.deepEqual(codes(decideGuard(awakeProbe({ session: { locked: false, onConsole: false } }))), ['LOCKED']);
  const loginFront = awakeProbe({ frontmost: { pid: 1, bundleId: 'com.apple.loginwindow', name: 'loginwindow' } });
  assert.deepEqual(codes(decideGuard(loginFront)), ['LOCKED']);
});

test('a sleeping display is not mistaken for a lock, and LINE windows are not judged while asleep', () => {
  // While the display sleeps, LINE (Qt) lists placeholder windows with the role AXApplication.
  const asleep = awakeProbe({
    display: { asleep: true },
    frontmost: { pid: 1, bundleId: 'com.apple.loginwindow', name: 'loginwindow' },
    line: { running: true, pid: 7, windows: [{ role: 'AXApplication', title: 'LINE' }] },
  });
  assert.deepEqual(codes(decideGuard(asleep)), ['DISPLAY_ASLEEP']);
  assert.equal(onlyAsleep(decideGuard(asleep)), true);
});

test('the screen saver counts as a sleeping display', () => {
  const d = decideGuard(awakeProbe({ frontmost: { pid: 2, bundleId: 'com.apple.ScreenSaver.Engine', name: 'ScreenSaverEngine' } }));
  assert.deepEqual(codes(d), ['DISPLAY_ASLEEP']);
  assert.match(d.problems[0].message, /screen saver/);
});

test('LINE running with its window closed passes (commands reopen it); not running is NOLINE', () => {
  assert.equal(decideGuard(awakeProbe({ line: { running: true, pid: 7, windows: [] } })).ok, true);
  assert.deepEqual(codes(decideGuard(awakeProbe({ line: { running: false } }))), ['NOLINE']);
});

test('guard notes a closed LINE window', () => {
  const out = guardCommand(makeCtx(new FakeUI({ probe: { line: { running: true, pid: 7, windows: [] } } })), {});
  assert.equal(out.ok, true);
  assert.match(out.note, /reopen/);
});

test('idle: 60 s by default, or no input since our own last input (the lease)', () => {
  assert.equal(idleSatisfied(60, { minIdle: 60 }).ok, true);
  assert.equal(idleSatisfied(59.9, { minIdle: 60 }).ok, false);
  // We clicked 3 s ago and nothing has happened since: idle 3 s is our own click.
  assert.deepEqual(idleSatisfied(3, { minIdle: 60, now: 1000, lease: { lastOwnInputAt: 997 } }), { ok: true, basis: 'own-input' });
  // The user touched the trackpad 1 s ago, after our click 3 s ago.
  assert.equal(idleSatisfied(1, { minIdle: 60, now: 1000, lease: { lastOwnInputAt: 997 } }).ok, false);
  // An unknown idle time never passes.
  assert.equal(idleSatisfied(-1, { minIdle: 0 }).ok, false);
  assert.equal(idleSatisfied(undefined, { minIdle: 0 }).ok, false);
});

test('a lease from the future (clock change) does not count', () => {
  assert.equal(idleSatisfied(1, { minIdle: 60, now: 1000, lease: { lastOwnInputAt: 1010 } }).ok, false);
});

test('waiting helps only for problems that can pass by themselves', () => {
  assert.equal(worthWaiting(decideGuard(awakeProbe({ idleSeconds: 5 }))), true);
  assert.equal(worthWaiting(decideGuard(awakeProbe({ accessibility: false }))), false);
  assert.equal(worthWaiting(decideGuard(awakeProbe({ line: { running: false } }))), false);
});

test('guard command: reports problems with the first one as the error', () => {
  const ui = new FakeUI({ probe: { idleSeconds: 12 } });
  const out = guardCommand(makeCtx(ui), {});
  assert.equal(out.ok, false);
  assert.equal(out.error.code, 'ACTIVE');
  assert.equal(out.idleSeconds, 12);
  assert.equal(ui.called('wakeDisplay'), 0);
});

test('guard --wait: polls until the user has been idle long enough', () => {
  const ui = new FakeUI({ probeFn: (n) => awakeProbe({ idleSeconds: n < 3 ? 10 : 75 }) });
  const ctx = makeCtx(ui);
  const out = guardCommand(ctx, { wait: 60 });
  assert.equal(out.ok, true);
  assert.equal(ui.probeCount, 3);
});

test('guard --wait gives up on problems that cannot pass by waiting', () => {
  const ui = new FakeUI({ probe: { accessibility: false } });
  const out = guardCommand(makeCtx(ui), { wait: 600 });
  assert.equal(out.error.code, 'NOPERM');
  assert.equal(ui.probeCount, 1);
});

test('guard --wake wakes a sleeping display only when nothing else is wrong, and records it as our input', () => {
  let woke = false;
  const ui = new FakeUI({ probeFn: () => awakeProbe({ display: { asleep: !woke } }) });
  ui.wakeDisplay = () => {
    woke = true;
    ui.log('wakeDisplay');
  };
  const ctx = makeCtx(ui);
  const out = guardCommand(ctx, { wake: true });
  assert.equal(out.ok, true);
  assert.equal(out.woke, true);
  assert.equal(typeof readLease(ctx.stateDir).lastOwnInputAt, 'number');

  const locked = new FakeUI({ probe: { display: { asleep: true }, session: { locked: true, onConsole: true } } });
  const out2 = guardCommand(makeCtx(locked), { wake: true });
  assert.equal(out2.error.code, 'LOCKED');
  assert.equal(locked.called('wakeDisplay'), 0);
});

test('guard --keep-awake only after a pass', () => {
  const ui = new FakeUI();
  assert.equal(guardCommand(makeCtx(ui), { keepAwake: 600 }).ok, true);
  assert.equal(ui.called('keepAwake'), 1);
  const busy = new FakeUI({ probe: { idleSeconds: 5 } });
  assert.equal(guardCommand(makeCtx(busy), { keepAwake: 600 }).ok, false);
  assert.equal(busy.called('keepAwake'), 0);
});
