import { LineError } from './errors.js';

// Paths that have not passed a live test on the user's Mac yet. Each one refuses unless the
// caller passes --experimental. When a path passes a live test, delete its entry and its
// requireVerified call, and move it to "Verified" in SKILL.md, in the same PR.
export const UNVERIFIED = {
  sendFilesPicker: 'send-files --via picker (LINE\'s file picker)',
  addFriend: 'add-friend that presses Add (only --until-popup is verified)',
};

// The refusal for an unverified path, or null when it may run.
export function refusal(opts, name) {
  if (opts?.experimental || !UNVERIFIED[name]) return null;
  return new LineError('EXPERIMENTAL', `not verified live yet: ${UNVERIFIED[name]}. Pass --experimental to run it anyway.`, {
    unverified: name,
  });
}

export function requireVerified(opts, name) {
  const r = refusal(opts, name);
  if (r) throw r;
}
