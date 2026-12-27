import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LineError } from './errors.js';
import { pidAlive } from './sendlog.js';

// Machine-local state that is not a log: the UI lock (one command drives LINE at a time)
// and the input lease (when we last posted a click or key). Timestamps only, no chat data.

export function stateDir() {
  return process.env.LINE_DESKTOP_STATE_DIR || path.join(os.tmpdir(), 'line-desktop');
}

export const UI_LOCK_STALE_MS = 10 * 60 * 1000;

export function acquireUiLock({ dir = stateDir(), command, staleMs = UI_LOCK_STALE_MS, isAlive = pidAlive } = {}) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, 'ui.lock');
  const mine = () => {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8')).pid === process.pid;
    } catch {
      return false; // already gone
    }
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(file, 'wx', 0o600);
      fs.writeSync(fd, JSON.stringify({ pid: process.pid, command, at: Date.now() }));
      fs.closeSync(fd);
      return {
        // A step that may take long (an upload) says that it is still at it: a lock older than
        // `staleMs` counts as left behind. Swapped in whole, so nobody reads half of it.
        refresh() {
          if (!mine()) return;
          fs.writeFileSync(`${file}.${process.pid}`, JSON.stringify({ pid: process.pid, command, at: Date.now() }), { mode: 0o600 });
          fs.renameSync(`${file}.${process.pid}`, file);
        },
        release() {
          if (mine()) fs.rmSync(file, { force: true });
        },
      };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let holder = null;
      try {
        holder = JSON.parse(fs.readFileSync(file, 'utf8'));
      } catch {
        // unreadable: treat as stale
      }
      const stale = !holder || !isAlive(holder.pid) || Date.now() - holder.at > staleMs;
      if (!stale) {
        throw new LineError('BUSY', `${holder.command} (pid ${holder.pid}) is driving LINE`, { holder });
      }
      fs.rmSync(file, { force: true });
    }
  }
  throw new LineError('BUSY', 'could not take the LINE lock');
}

export function readLease(dir = stateDir()) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, 'lease.json'), 'utf8'));
  } catch {
    return null;
  }
}

export function writeLease(lease, dir = stateDir()) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(dir, 'lease.json'), JSON.stringify(lease), { mode: 0o600 });
}
