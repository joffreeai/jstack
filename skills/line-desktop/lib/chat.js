import { LineError } from './errors.js';
import { centre, searchSpot } from './geometry.js';
import { findLabel, ocrMatches, pickRow } from './ocr.js';
import { pickSearchRow, rowsFromText, shownTitles } from './search-rows.js';
import { normalizeText } from './text.js';
import { waitUntil } from './time.js';
import {
  FRIEND_POPUP_TITLES,
  POPUP_CLICK_ROLES,
  ROW_CLICK_ROLES,
  SEARCH_CLICK_ROLES,
  SEARCH_ROW_CLICK_ROLES,
  TEXT,
  TITLE_BAR_ROLES,
} from './ui-map.js';

// Opening a chat and making sure it is the right one. Uses the ui adapter only.

// Sort LINE's windows into the friend popup and dialogs that were not there before.
// Windows are matched by title and subrole, counted, because a dialog may also be titled "LINE".
export function classifyWindows(windows, { friendTitles = [], before = [] } = {}) {
  const key = (w) => `${w.title ?? ''}|${w.subrole ?? ''}`;
  const known = new Map();
  for (const w of before) known.set(key(w), (known.get(key(w)) ?? 0) + 1);
  const out = { popup: null, dialogs: [] };
  for (const w of windows) {
    if (friendTitles.includes(w.title)) {
      out.popup = w;
      continue;
    }
    if (w.main) continue;
    const left = known.get(key(w)) ?? 0;
    if (left > 0) {
      known.set(key(w), left - 1);
      if (!w.modal) continue;
    }
    out.dialogs.push(w);
  }
  return out;
}

export function dialogError(texts) {
  const all = texts.join(' \n ');
  if (TEXT.userNotFound.test(all)) return new LineError('USER_NOT_FOUND', 'LINE says the user was not found', { texts });
  if (TEXT.captcha.test(all)) return new LineError('CAPTCHA', 'LINE asks for a CAPTCHA', { texts });
  if (TEXT.limit.test(all)) return new LineError('RATE_LIMIT', 'LINE reports a limit', { texts });
  return new LineError('UNEXPECTED_DIALOG', 'LINE showed an unexpected window', { texts });
}

function popupWords(seen) {
  return [...seen.texts, ...seen.buttons].join(' \n ');
}

// A Friend search popup left open by an earlier run would be taken for this link's answer.
// Close it first, unless it shows a CAPTCHA: that one stays for the user.
export function closeLeftoverPopup(ctx) {
  const { ui } = ctx;
  const { popup } = classifyWindows(ui.windows(), { friendTitles: FRIEND_POPUP_TITLES });
  if (!popup) return false;
  const seen = ui.windowTexts(popup.index);
  if (TEXT.captcha.test(popupWords(seen))) {
    throw new LineError('CAPTCHA', 'a Friend search popup with a CAPTCHA is already open; left for the user', { popup: seen });
  }
  ui.closeWindow(popup.index);
  ctx.sleep(500);
  return true;
}

// Press a button of one of LINE's windows by its label: by AX, else on the one label read by
// OCR that matches, inside the window. Returns how ('ax' or 'ocr'), or null when not found.
export function pressWindowButton(ctx, win, re) {
  const { ui } = ctx;
  if (ui.pressButton(win.index, re)) return 'ax';
  const label = findLabel(ui.windowLines(win.index), re);
  if (!label) return null;
  const p = centre(label.box);
  const f = win.frame;
  if (f && !(p.x > f.x && p.x < f.x + f.w && p.y > f.y && p.y < f.y + f.h)) return null;
  return ui.clickAt(p, { roles: POPUP_CLICK_ROLES }).clicked ? 'ocr' : null;
}

// The profile popup of an existing friend says so and has a Chats button: press it.
export function pressChats(ctx, popup) {
  return pressWindowButton(ctx, popup, TEXT.chatsButton);
}

function popupOpen(ctx) {
  return classifyWindows(ctx.ui.windows(), { friendTitles: FRIEND_POPUP_TITLES }).popup;
}

// A click on a popup that is not the key window only focuses it: raise it and click its title
// bar first, so the click on Chats (or Add) is a press.
export function focusPopup(ctx, popup) {
  const { ui } = ctx;
  ui.focusWindow(popup.index);
  const f = popup.frame;
  if (f && f.w > 40) ui.clickAt({ x: f.x + f.w / 2, y: f.y + 10 }, { roles: TITLE_BAR_ROLES });
  ctx.sleep(300);
}

// The link opened the Friend search popup: for an existing friend, open the chat from it.
// LINE leaves the popup open after Chats (run 4, 15 Nov 2026: the chat opened behind it), so
// the popup closing proves nothing: the chat title does. Press Chats, close the popup, read
// the title. A chat that did not change gets one more try through the link; a chat that
// changed to another title is WRONG_CHAT, with no second try. Verified live in run 5.
function chatFromPopup(ctx, popup, { url, want, titleMatch, before }) {
  const { ui } = ctx;
  const seen = ui.windowTexts(popup.index);
  const words = popupWords(seen);
  if (!TEXT.alreadyFriend.test(words)) {
    ui.closeWindow(popup.index);
    throw new LineError('NOT_FRIEND', 'the link opened the Friend search popup: not a friend yet');
  }
  const wait = (fn, ms) => waitUntil(fn, { timeoutMs: ms, intervalMs: 300, sleep: ctx.sleep, now: ctx.now });
  const same = (a, b) => Boolean(a && b) && ocrMatches(a, b, titleMatch);
  // Without an expected title: the chat titled like a line of the popup (the friend's name),
  // or any chat that opened in place of the one before.
  const isTarget = (t) => (want ? same(t, want) : !same(t, before) || seen.texts.some((n) => same(t, n)));
  const tries = [];
  let current = popup;
  for (let n = 1; n <= 2 && current; n++) {
    focusPopup(ctx, current);
    const pressed = pressChats(ctx, current);
    ctx.sleep(1500);
    const still = popupOpen(ctx);
    if (still) ui.closeWindow(still.index);
    const title = pressed
      ? wait(() => {
          const t = ui.chatTitle();
          return t && isTarget(t) ? t : null;
        }, 4000)
      : null;
    if (title) return { title, pressed, tries: n };
    const now = ui.chatTitle();
    tries.push({ pressed, popupStayed: Boolean(still), title: now });
    if (!pressed) break;
    if (want && now && !same(now, before)) {
      throw new LineError('WRONG_CHAT', `the open chat is "${now}", not "${want}"`, { seen: now, expected: want, tries });
    }
    if (n === 2) break;
    const windows = ui.windows();
    ui.openUrl(url);
    ctx.sleep(2500);
    current = wait(() => classifyWindows(ui.windows(), { friendTitles: FRIEND_POPUP_TITLES, before: windows }).popup, 4000);
  }
  const left = popupOpen(ctx);
  if (left) ui.closeWindow(left.index);
  throw new LineError('UI_NOT_FOUND', 'the profile popup says this is a friend, but its Chats button did not open the chat', {
    popup: seen,
    tries,
  });
}

// The chat-list search box. LINE 26.5 shows it to accessibility only while it has focus, so it
// is clicked first when needed (where AX last showed it, else on its placeholder text, else
// where LINE draws it). run() clears it before anything is typed and always clears it again
// afterwards; search.cleared says whether that worked.
function searchBox(ctx) {
  const { ui } = ctx;
  const wait = (fn, ms) => waitUntil(fn, { timeoutMs: ms, intervalMs: 300, sleep: ctx.sleep, now: ctx.now });
  const search = { chatsView: ui.showChats(), via: null };
  const fail = (message, extra = {}) => new LineError('SEARCH_FAILED', message, { search, ...extra });

  let spot = null;
  const reveal = () => {
    const field = ui.searchField();
    if (field) {
      search.via = search.via ?? 'ax';
      spot = { point: centre(field.frame), via: 'ax' };
      return true;
    }
    spot = spot ?? searchSpot(ui.chatListHeader());
    if (!spot) return false;
    search.via = search.via ?? spot.via;
    const r = ui.clickAt(spot.point, { roles: SEARCH_CLICK_ROLES });
    search.hit = r.hit?.role ?? null;
    return r.clicked && Boolean(wait(() => ui.searchField(), 1500));
  };
  const clear = (keys = false) => {
    if (!reveal()) return null;
    const r = ui.setSearchText('', { keys });
    return r.value === null ? null : r.value === '';
  };
  const type = (text, keys, what = 'title') => {
    const typed = ui.setSearchText(text, { keys });
    search.method = typed.method;
    if (normalizeText(typed.value) !== normalizeText(text)) throw fail(`the chat-list search box did not take the ${what}`);
  };
  const run = (fn) => {
    if (!reveal()) throw fail('the chat-list search box was not found or did not take focus', { spot });
    try {
      if (clear() !== true) throw fail('the chat-list search box could not be cleared, so nothing was typed');
      return fn();
    } finally {
      try {
        search.cleared = clear(search.method === 'keys');
      } catch (e) {
        if (e instanceof LineError && ['ACTIVE', 'LOCKED', 'DISPLAY_ASLEEP'].includes(e.code)) throw e;
        search.cleared = false;
      }
    }
  };
  return { search, wait, fail, type, run };
}

// The rows a search shows: read from the screen (LINE 26.6, where accessibility shows a
// search's rows only some of the time), and the accessibility rows with their OCR titles that
// LINE 26.5 gave. Either may be empty.
function searchView(ui) {
  const r = ui.listRows();
  const read = rowsFromText(r.lines, r.list?.frame);
  return { list: r.list, ax: r.rows ?? [], read, searched: searchedView(read) };
}

// LINE 26.6 shows a search's sections, or says there are no results. Until it does, the screen
// still shows the whole chat list, which can change under a click as the search starts.
function searchedView(read) {
  return read.sections.length > 0 || read.none;
}

const samePlace = (a, b) => Boolean(a && b) && a.title === b.title && Math.abs(a.point.y - b.point.y) <= 4;

// The same frame, give or take two points (a list under a row must be the chat list itself).
function nearFrame(a, b) {
  return Boolean(a && b) && ['x', 'y', 'w', 'h'].every((k) => Math.abs(a[k] - b[k]) <= 2);
}

// Find a chat through the chat-list search box and click its row. A row read from the screen
// is clicked on its name, and only after two reads in a row agree on it (LINE may still be
// redrawing the list); a row from the accessibility tree is clicked in its middle. The box is
// cleared before typing and always cleared again afterwards; the result says whether that worked.
export function openFromList(ctx, title, { titleMatch = 'exact' } = {}) {
  const { ui } = ctx;
  const box = searchBox(ctx);
  const { search, wait, fail } = box;
  return box.run(() => {
    let view = { ax: [], read: { rows: [] }, searched: false };
    let previous = null;
    const look = () =>
      wait(() => {
        view = searchView(ui);
        const row = view.searched ? pickSearchRow(view.read.rows, title, titleMatch) : null;
        if (row) {
          const steady = samePlace(row, previous);
          previous = row;
          return steady ? { kind: 'read', row } : null;
        }
        previous = null;
        const ax = pickRow(view.ax, title, titleMatch);
        return ax ? { kind: 'ax', row: ax } : null;
      }, 4000);
    box.type(title, false);
    let found = look();
    // Text set through AX may not start LINE's search; typing it does.
    if (!found && search.method === 'ax') {
      previous = null;
      box.type(title, true);
      found = look();
    }
    if (!found) {
      const seen = view.searched ? shownTitles(view.read.rows) : view.ax.map((r) => r.title).filter(Boolean);
      return { clicked: false, seen: seen.slice(0, 15), rows: view.searched ? view.read.rows.length : view.ax.length, more: view.read.more, search };
    }

    if (found.kind === 'read') {
      const f = view.list?.frame;
      const p = found.row.point;
      if (!f || p.x < f.x || p.x > f.x + f.w || p.y < f.y || p.y > f.y + f.h) {
        throw fail('the chat row read from the screen is not inside the chat list', { point: p });
      }
      const r = ui.clickAt(p, { roles: SEARCH_ROW_CLICK_ROLES, accept: (hit) => hit.role !== 'AXList' || nearFrame(hit.frame, f) });
      if (!r.clicked) throw fail('the chat row could not be clicked safely', { hit: r.hit?.role ?? null, row: 'screen' });
      ctx.sleep(800);
      return { clicked: true, search, row: 'screen' };
    }

    let r = ui.clickAt(centre(found.row.frame), { roles: ROW_CLICK_ROLES });
    // Something with no role yet at the row (run 6: LINE was still redrawing the filtered
    // list): nothing was clicked, so look for the row again after a pause and try once more.
    if (!r.clicked && r.hit?.role === '') {
      ctx.sleep(700);
      found = look();
      if (found?.kind === 'ax') r = ui.clickAt(centre(found.row.frame), { roles: ROW_CLICK_ROLES });
      else if (found?.kind === 'read') {
        const f = view.list?.frame;
        r = ui.clickAt(found.row.point, { roles: SEARCH_ROW_CLICK_ROLES, accept: (hit) => hit.role !== 'AXList' || nearFrame(hit.frame, f) });
      }
    }
    if (!r.clicked) throw fail('the chat row could not be clicked safely', { hit: r.hit?.role ?? null });
    ctx.sleep(800);
    return { clicked: true, search, row: found.kind === 'read' ? 'screen' : 'ax' };
  });
}

// What the chat-list search shows for each query: the names in its Chats section, read from
// the screen. Nothing but the search box is clicked, so no chat opens and nothing is marked
// read. A read counts once two reads in a row agree (LINE redraws the list as it searches).
export function listChats(ctx, queries, { settleMs = 5000 } = {}) {
  const { ui } = ctx;
  const box = searchBox(ctx);
  const { search, wait } = box;
  const settle = () => {
    let previous = null;
    let last = null;
    wait(() => {
      last = searchView(ui).read;
      const key = JSON.stringify([last.rows.map((r) => [r.section, r.title, r.truncated]), last.none]);
      const steady = key === previous;
      previous = key;
      return steady;
    }, settleMs);
    return last;
  };
  const searched = searchedView;
  const results = box.run(() => {
    const out = [];
    let keys = false;
    for (const query of queries) {
      box.type(query, keys, 'query');
      let read = settle();
      // Text set through AX may not start LINE's search; typing it does.
      if (!keys && search.method === 'ax' && !searched(read)) {
        keys = true;
        box.type(query, true, 'query');
        read = settle();
      }
      // A search that never started shows the whole list: that is no answer for this query.
      out.push({
        query,
        chats: searched(read)
          ? read.rows.filter((r) => r.section === 'chats').map((r) => ({ title: r.title, truncated: r.truncated, group: r.group }))
          : [],
        more: read.more,
        none: read.none,
        searched: searched(read),
      });
    }
    return out;
  });
  return { results, search };
}

// Open a chat named by title or by line:// URL; returns { title, via }.
// With expectTitle (or a title target) the title must match, or it throws WRONG_CHAT.
export function openChat(ctx, target, { expectTitle, titleMatch = 'exact' } = {}) {
  const { ui } = ctx;
  const want = expectTitle ?? (target.kind === 'title' ? target.title : null);
  let via = target.kind === 'title' ? 'list' : 'link';
  let search;
  let row;

  if (target.kind === 'title') {
    const current = ui.chatTitle();
    if (current && ocrMatches(current, want, titleMatch)) return { title: current, via: 'already-open' };
    const picked = openFromList(ctx, target.title, { titleMatch });
    search = picked.search;
    row = picked.row;
    if (!picked.clicked) {
      const details = { seen: picked.seen, search };
      // More chats matched than LINE lists before its "See more" row: a longer title narrows it.
      if (picked.more) details.more = true;
      throw new LineError('CHAT_NOT_FOUND', `no chat titled "${target.title}" in the chat list`, details);
    }
  } else {
    closeLeftoverPopup(ctx);
    // A link that is not an official account's may open the profile popup: then the title
    // before tells a chat that opened from one that did not.
    const titleBefore = /^line:\/\/ti\/p\/@/i.test(target.url) ? null : ui.chatTitle();
    const before = ui.windows();
    ui.openUrl(target.url);
    // Give LINE time to switch chats; reading the title too early returns the old chat's.
    ctx.sleep(2500);
    const outcome = waitUntil(
      () => {
        const c = classifyWindows(ui.windows(), { friendTitles: FRIEND_POPUP_TITLES, before });
        if (c.popup || c.dialogs.length) return c;
        const title = ui.chatTitle();
        if (title && (!want || ocrMatches(title, want, titleMatch))) return { title };
        return null;
      },
      { timeoutMs: 6000, intervalMs: 400, sleep: ctx.sleep, now: ctx.now },
    );
    if (outcome?.popup) {
      const r = chatFromPopup(ctx, outcome.popup, { url: target.url, want, titleMatch, before: titleBefore });
      return { title: r.title, via: 'link-chats', pressed: r.pressed, tries: r.tries };
    } else if (outcome?.dialogs?.length) {
      const d = outcome.dialogs[0];
      const texts = ui.windowTexts(d.index).texts;
      const err = dialogError(texts);
      if (err.code === 'USER_NOT_FOUND') ui.dismissDialog(d.index);
      throw err;
    }
  }

  const title = waitUntil(
    () => {
      const t = ui.chatTitle();
      return t && (!want || ocrMatches(t, want, titleMatch)) ? t : null;
    },
    { timeoutMs: 4000, intervalMs: 300, sleep: ctx.sleep, now: ctx.now },
  );
  if (title) return search ? { title, via, search, ...(row ? { row } : {}) } : { title, via };
  const seen = ui.chatTitle();
  if (!seen) throw new LineError('TITLE_UNVERIFIED', 'the chat title could not be read');
  throw new LineError('WRONG_CHAT', `the open chat is "${seen}", not "${want}"`, { seen, expected: want });
}
