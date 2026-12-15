import { LineError } from '../errors.js';
import { prepareLogDir } from '../logdir.js';
import { appendRecord, clearHalt, keyState, readHalt, readRecords } from '../sendlog.js';

// Log-dir housekeeping. None of these touch LINE.

function logDirOf(ctx, opts) {
  return prepareLogDir(opts.logDir, { repoRoot: ctx.repoRoot, git: ctx.git });
}

export function statusCommand(ctx, opts) {
  const dir = logDirOf(ctx, opts);
  const records = readRecords(dir);
  const keys = opts.key ? [opts.key] : [...new Set(records.filter((r) => r.key).map((r) => r.key))];
  return {
    ok: true,
    halt: readHalt(dir),
    keys: keys.map((key) => {
      const s = keyState(records, key);
      return { key, status: s.status, attempts: s.attempts, lastAt: s.last?.at ?? null, lastStatus: s.last?.status ?? null };
    }),
  };
}

// After a person checked the chat: record whether an uncertain send went out.
export function resolveCommand(ctx, opts) {
  if (!opts.key) throw new LineError('USAGE', 'resolve needs --key');
  if (!['sent', 'not-sent'].includes(opts.outcome)) throw new LineError('USAGE', 'resolve needs --outcome sent or not-sent');
  const dir = logDirOf(ctx, opts);
  const state = keyState(readRecords(dir), opts.key);
  if (state.status !== 'uncertain') {
    throw new LineError('USAGE', `nothing to resolve: key ${opts.key} is ${state.status}`);
  }
  appendRecord(dir, {
    key: opts.key,
    command: state.last.command,
    hash: state.hash,
    target: state.last.target,
    status: 'resolved',
    outcome: opts.outcome,
    note: opts.note ?? null,
  });
  return { ok: true, key: opts.key, status: opts.outcome === 'sent' ? 'sent' : 'retryable' };
}

export function clearHaltCommand(ctx, opts) {
  const dir = logDirOf(ctx, opts);
  return { ok: true, cleared: clearHalt(dir) };
}
