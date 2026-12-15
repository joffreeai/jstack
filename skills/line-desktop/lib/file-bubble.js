import { classifyLine, sideOf } from './ocr-read.js';
import { parseTime } from './parse-chat.js';
import { TEXT } from './ui-map.js';

// Did LINE show a file bubble for each file sent? Read from OCR lines of the message area (boxes
// in screen points, lib/ocr.js): a file bubble shows the file's name, with its size or expiry
// below it, on my side of the chat (the right). Pure functions; the command takes the pictures.

// A file name as OCR may read it: width, case, spaces and punctuation aside, and look-alike
// characters folded together (l, I, 1, | and !; o and 0).
export function looseName(s) {
  return String(s ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[|!1il]/g, 'l')
    .replace(/0/g, 'o')
    .replace(/[^\p{L}\p{N}]/gu, '');
}

const ELLIPSIS = /…|\.\s?\.\s?\./;
// OCR may read a stray mark or two around a name (the file icon taken for a letter).
const NOISE = 2;
// OCR may also drop, add or change a character inside a name: run 9 (16 Nov) read
// "line-desktop-test.tt" in LINE's Send files dialog. One such slip is allowed per TYPO_SPAN
// letters and digits of the name, MAX_TYPOS at most; a shorter name must read exactly.
const TYPO_SPAN = 12;
const MAX_TYPOS = 2;

// Characters dropped, added or changed to turn one string into the other.
export function editDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

// `got` reads as `want` with at most `typos` slips inside it, once up to NOISE stray characters
// are taken off its two ends together.
function closeEnough(got, want, typos) {
  for (let s = 0; s <= NOISE; s++) {
    for (let e = 0; s + e <= NOISE; e++) {
      const core = got.slice(s, got.length - e);
      if (Math.abs(core.length - want.length) <= typos && editDistance(core, want) <= typos) return true;
    }
  }
  return false;
}

// Does `text` (one OCR line, or two lines of one bubble joined) read as the file name `name`?
// Loosely the same, with at most two stray characters around it and a slip of OCR inside a long
// enough name, or cut short the way LINE shortens a long name ("a-long-file-na…me.pdf": the
// start and the end of the name).
export function readsAsName(text, name) {
  const want = looseName(name);
  if (want.length < 3) return false;
  const parts = String(text ?? '').split(ELLIPSIS);
  if (parts.length === 2) {
    const head = looseName(parts[0]);
    const tail = looseName(parts[1]);
    for (let k = 0; k <= NOISE; k++) {
      const h = head.slice(k);
      for (let j = 0; j <= NOISE; j++) {
        const t = tail.slice(0, Math.max(0, tail.length - j));
        if (h.length >= 4 && h.length + t.length < want.length && want.startsWith(h) && want.endsWith(t)) return true;
      }
    }
    return false;
  }
  const got = looseName(text);
  if (got === want || (got.length - want.length <= NOISE && got.includes(want))) return true;
  const typos = Math.min(MAX_TYPOS, Math.floor(want.length / TYPO_SPAN));
  return typos > 0 && closeEnough(got, want, typos);
}

// My lines of message text (the right side; not times, read marks or dates, nor the actions
// LINE 26.6 shows under the newest file), top to bottom.
function myTextLines(lines, frame) {
  return (lines ?? [])
    .filter(
      (l) =>
        l?.text?.trim() &&
        l.box &&
        classifyLine(l, frame) === 'text' &&
        sideOf(l.box, frame) === 'right' &&
        !TEXT.fileActions.test(l.text.trim()),
    )
    .sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
}

// What each of my lines may say: itself, and itself with the next line of the same bubble (a
// long name may wrap onto a second line).
function readings(mine) {
  return mine.map((l, i) => {
    const next = mine[i + 1];
    const wraps = next && next.box.y - (l.box.y + l.box.h) <= 0.9 * l.box.h && Math.abs(next.box.x - l.box.x) <= 12;
    return wraps ? [l.text, `${l.text}${next.text}`] : [l.text];
  });
}

const hits = (rs, name) => rs.filter((texts) => texts.some((t) => readsAsName(t, name))).length;

// My time labels (the right side): LINE draws one beside the bottom of each of my bubbles.
function myTimeLines(lines, frame) {
  return (lines ?? []).filter((l) => l?.text?.trim() && l.box && classifyLine(l, frame) === 'time' && sideOf(l.box, frame) === 'right');
}

const READ_MARK = /^(read|已讀|既読)\s*(\d+\s+)?/i;

// The time of the bubble whose first line is `line`: the nearest time label left of the bubble,
// from that line down to the bubble's bottom (LINE 26.6: 48 to 60 points below a file's name).
// "HH:MM", or null.
function bubbleTime(line, times, reach = 80) {
  const near = times
    .filter((t) => t.box.y >= line.box.y - 4 && t.box.y <= line.box.y + reach && t.box.x + t.box.w <= line.box.x + 4)
    .sort((a, b) => a.box.y - b.box.y);
  if (!near.length) return null;
  const text = near[0].text.trim();
  return parseTime(text) ?? parseTime(text.replace(READ_MARK, ''));
}

// How many of my bubbles read as `name` and show one of `minutes` as their time.
function timedHits(mine, times, name, minutes) {
  return readings(mine).filter((texts, i) => texts.some((t) => readsAsName(t, name)) && minutes.includes(bubbleTime(mine[i], times))).length;
}

const pad2 = (n) => String(n).padStart(2, '0');

// The minutes ("HH:MM", local time) LINE may show beside a message sent at `seconds`: that
// minute and the ones before and after it, since a send can fall on either side of a minute's
// turn.
export function minutesAround(seconds) {
  return [-60, 0, 60].map((d) => {
    const t = new Date((seconds + d) * 1000);
    return `${pad2(t.getHours())}:${pad2(t.getMinutes())}`;
  });
}

// For each file name: is there a new bubble with it? `before` and `after` are OCR lines of the
// message area (before the picker opened, and now); `frame` is the message area. A bubble with
// the name must sit among my newest lines (the bottom of the chat: `perFile` lines per file, a
// name and a line or two under it), and be new: more of my lines read as the name than before,
// or none of my newest lines read as it before, or (with `sentAt`, the minutes the send may
// show: minutesAround) more bubbles with the name show one of those minutes than before. The
// last one decides when the same name was sent before: as the new bubble comes in at the
// bottom, the old one may scroll out at the top, and the counts tie (live run 11, 29 Nov 2026).
// Returns { seen, missing } (names).
export function fileBubbles(before, after, frame, names, { perFile = 3, sentAt = null } = {}) {
  const zone = perFile * names.length + 1;
  const mineBefore = myTextLines(before, frame);
  const mineAfter = myTextLines(after, frame);
  const was = readings(mineBefore);
  const now = readings(mineAfter);
  const timesBefore = sentAt ? myTimeLines(before, frame) : [];
  const timesAfter = sentAt ? myTimeLines(after, frame) : [];
  const seen = [];
  const missing = [];
  for (const name of names) {
    const newest = hits(now.slice(-zone), name) > 0;
    const counted = hits(now, name) > hits(was, name) || hits(was.slice(-zone), name) === 0;
    const timed = Boolean(sentAt) && timedHits(mineAfter, timesAfter, name, sentAt) > timedHits(mineBefore, timesBefore, name, sentAt);
    (newest && (counted || timed) ? seen : missing).push(name);
  }
  return { seen, missing };
}
