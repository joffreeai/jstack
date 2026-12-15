import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCommand } from '../lib/cli.js';
import { listChatsCommand, MAX_QUERIES } from '../lib/commands/list-chats.js';
import { openChatCommand } from '../lib/commands/open-chat.js';
import { sendTextCommand } from '../lib/commands/send-text.js';
import { cleanTitle, pickSearchRow, rowsFromText, shownTitles } from '../lib/search-rows.js';
import { FakeUI, makeCtx, tempDir } from './helpers/fake-ui.js';

// LINE 26.6 draws a chat-list search as sections and shows its rows to accessibility only some
// of the time; the rows are read from the screen. Names here are invented; the positions are
// those of live run 11 (29 Nov 2026), in screen points.

const LIST = { x: 935, y: 446, w: 307, h: 677 };
const l = (text, x, y, w = 120, h = 14, confidence = 0.9) => ({ text, confidence, box: { x, y, w, h } });

// "Kiwi" typed into the search box: five of eight chats, "See more", then three of the chats
// whose messages match. The tabs above the list and the ad below it are outside the list.
const KIWI = [
  l('All', 947, 367, 16, 10),
  l('Kiwi', 981, 425, 40, 14),
  l('Chats 8', 953, 464, 42, 10),
  l('ACME-Kiwi Test...', 1021, 489, 128, 16),
  l('好的，那就這樣說定了，', 1019, 509, 132, 12),
  l('到時候再聯絡你喔。', 1019, 523, 138, 14),
  l('Yesterday', 1173, 493, 28, 10),
  l('Koala Sample／樣本', 1019, 563, 112, 12),
  l('https://', 1019, 581, 40, 12),
  l('www.example.com/in/s...', 1019, 595, 128, 14),
  l('Jul 29, 2025', 1159, 563, 42, 12),
  l('範例Kiwi', 1019, 641, 60, 15),
  l('收到了', 1021, 659, 52, 12),
  l('Jun 26, 2024', 1153, 635, 48, 10),
  l('樣品-Kiwi', 1019, 710, 80, 14),
  l('好喔！', 1019, 729, 42, 12),
  l('Oct 18, 2023', 1155, 705, 46, 12),
  l('Sample Hiking Cl..', 1019, 773, 93, 17),
  l('（439）', 1115, 773, 34, 14),
  l('Welcome, new members! Our', 1019, 793, 120, 12),
  l('next walk is on Saturday.', 1017, 807, 144, 17),
  l('11:35', 1171, 777, 30, 10),
  l('See more∨', 1055, 843, 68, 12),
  l('Messages 13', 951, 889, 72, 12),
  l('Alice Sample', 1018, 924, 43, 16),
  l('1 message found', 1019, 945, 92, 12),
  l('ACME-Kiwi Test 測試', 1021, 995, 138, 14),
  l('1 message found', 1023, 1017, 88, 12),
  l('Bob Sample', 1019, 1067, 46, 12),
  l('1 message found', 1021, 1087, 90, 14),
  l('AD', 945, 1135, 14, 10),
  l('A holiday ad', 963, 1147, 136, 18),
];

test('rowsFromText: sections, names from the first line of each row, cut names, See more', () => {
  const { rows, more, none, sections } = rowsFromText(KIWI, LIST);
  assert.deepEqual(sections, ['chats', 'messages']);
  assert.equal(more, true);
  assert.equal(none, false);
  assert.deepEqual(
    rows.map((r) => [r.section, r.title, r.truncated]),
    [
      ['chats', 'ACME-Kiwi Test', true],
      ['chats', 'Koala Sample／樣本', false],
      ['chats', '範例Kiwi', false],
      ['chats', '樣品-Kiwi', false],
      ['chats', 'Sample Hiking Cl', true],
      ['messages', 'Alice Sample', false],
      ['messages', 'ACME-Kiwi Test 測試', false],
      ['messages', 'Bob Sample', false],
    ],
  );
  // The click goes on the name: inside its OCR box, never further right than 40 points.
  assert.deepEqual(rows[0].point, { x: 1061, y: 497 });
  assert.deepEqual(shownTitles(rows), ['ACME-Kiwi Test…', 'Koala Sample／樣本', '範例Kiwi', '樣品-Kiwi', 'Sample Hiking Cl…']);
});

test('rowsFromText: a list without sections (LINE 26.5, or no query) gives rows of an unknown section', () => {
  const lines = [l('Keep Memo', 1019, 470), l('a note to self', 1019, 490), l('Sample Shop', 1019, 541), l('Thanks!', 1019, 561)];
  const { rows, sections } = rowsFromText(lines, LIST);
  assert.deepEqual(sections, []);
  assert.deepEqual(rows.map((r) => [r.section, r.title]), [['unknown', 'Keep Memo'], ['unknown', 'Sample Shop']]);
});

test('rowsFromText: "No results", low-confidence text and no list at all', () => {
  const none = rowsFromText([l('No results found.', 1025, 486)], LIST);
  assert.equal(none.none, true);
  assert.deepEqual(none.rows, []);
  // LINE repeats the query in quotes above "No results found." (live run 11): no row either.
  const echoed = rowsFromText([l("'Sample Person 甲'", 1035, 815, 110, 16), l('No results found.', 1041, 838, 96, 12)], LIST);
  assert.equal(echoed.none, true);
  assert.deepEqual(echoed.rows, []);
  assert.deepEqual(rowsFromText([l('Keep Memo', 1019, 470, 80, 14, 0.1)], LIST).rows, []);
  assert.deepEqual(rowsFromText(KIWI, null).rows, []);
  assert.deepEqual(rowsFromText(undefined, LIST).rows, []);
});

test('cleanTitle: an ellipsis cuts the name short; a member count is dropped', () => {
  assert.deepEqual(cleanTitle('ACME-Kiwi Test...'), { title: 'ACME-Kiwi Test', truncated: true, group: false });
  assert.deepEqual(cleanTitle('Sample Hiking Club..（439） x'), { title: 'Sample Hiking Club', truncated: true, group: false });
  assert.deepEqual(cleanTitle('Sample Shop…'), { title: 'Sample Shop', truncated: true, group: false });
  assert.deepEqual(cleanTitle('Hikers (10)'), { title: 'Hikers', truncated: false, group: true });
  assert.deepEqual(cleanTitle('Pat Sample (Acme)'), { title: 'Pat Sample (Acme)', truncated: false, group: false });
  // Quote marks OCR may read around a name.
  assert.deepEqual(cleanTitle('"Sample Person 甲\''), { title: 'Sample Person 甲', truncated: false, group: false });
  assert.deepEqual(cleanTitle('[Team] Sample Group'), { title: '[Team] Sample Group', truncated: false, group: false });
});

test('pickSearchRow: exact first; a cut name stands for the full one only when it is the one candidate', () => {
  const { rows } = rowsFromText(KIWI, LIST);
  assert.equal(pickSearchRow(rows, '範例Kiwi').title, '範例Kiwi');
  // The full name is in the Messages section, but only the Chats row may be opened.
  const acme = pickSearchRow(rows, 'ACME-Kiwi Test 測試');
  assert.equal(acme.section, 'chats');
  assert.equal(acme.truncated, true);
  assert.equal(pickSearchRow(rows, 'Sample Hiking Club').title, 'Sample Hiking Cl');
  // Only in the Messages section: never opened from there.
  assert.equal(pickSearchRow(rows, 'Alice Sample'), null);
  assert.equal(pickSearchRow(rows, 'Nobody Here'), null);
});

test('pickSearchRow: two cut names that could both be it, or too short a name, pick nothing', () => {
  const row = (title, truncated) => ({ section: 'chats', title, truncated, point: { x: 1, y: 1 } });
  assert.equal(pickSearchRow([row('Sample Shop', true), row('Sample Shop Ta', true)], 'Sample Shop Tango'), null);
  assert.equal(pickSearchRow([row('Sam', true)], 'Sample Shop'), null);
  // A noisy read of a whole name (a stray mark after it) still counts when it is the only one.
  assert.equal(pickSearchRow([row('Keep Memo G', false)], 'Keep Memo').title, 'Keep Memo G');
  // Marks at the ends of a name never decide a match, on either side; real brackets match themselves.
  assert.equal(pickSearchRow([row('«Sample Person 甲»', false)], 'Sample Person 甲').title, '«Sample Person 甲»');
  assert.equal(pickSearchRow([row('[Team] Sample Group', false), row('Team Sample', false)], '[Team] Sample Group').title, '[Team] Sample Group');
  // With --title-match prefix, a cut name that starts with the given prefix counts.
  assert.equal(pickSearchRow([row('Sample Shop Ta', true)], 'Sample Shop', 'prefix').title, 'Sample Shop Ta');
});

// The fake draws LINE 26.6's search: rows missing from accessibility, no role under a row.
const sections = (opts = {}) =>
  new FakeUI({
    title: 'Other',
    searchSections: true,
    chats: ['ACME-Kiwi Test 測試', 'Kiwi Club', 'Keep Memo', 'Sample Shop'],
    titleWidth: 15,
    ...opts,
  });

test('open-chat by title, LINE 26.6: the row is read from the screen and clicked on its name', () => {
  const ui = sections({ messageHits: ['ACME-Kiwi Test 測試'] });
  const out = openChatCommand(makeCtx(ui), { chat: 'ACME-Kiwi Test 測試' });
  assert.equal(out.chat.title, 'ACME-Kiwi Test 測試');
  assert.equal(out.chat.via, 'list');
  assert.equal(out.chat.row, 'screen');
  // The Chats row, although the Messages section shows the same chat.
  assert.deepEqual(ui.rowClicks, ['Chats:ACME-Kiwi Test 測試']);
  assert.equal(out.chat.search.cleared, true);
  assert.equal(ui.search.value, '');
});

test('open-chat by title, LINE 26.6: also when accessibility does show the rows', () => {
  const ui = sections({ axRowsBlank: false });
  assert.equal(openChatCommand(makeCtx(ui), { chat: 'Keep Memo' }).chat.row, 'screen');
  assert.deepEqual(ui.rowClicks, ['Chats:Keep Memo']);
});

test('open-chat by title, LINE 26.6: text set through AX that does not search is typed', () => {
  const ui = sections({ searchAxFilters: false });
  const out = openChatCommand(makeCtx(ui), { chat: 'Keep Memo' });
  assert.equal(out.chat.title, 'Keep Memo');
  assert.equal(out.chat.search.method, 'keys');
  assert.equal(ui.search.value, '');
});

test('open-chat by title, LINE 26.6: a control under the name (not a row) is never clicked', () => {
  const ui = sections({ sectionRowRole: 'AXButton' });
  assert.throws(() => openChatCommand(makeCtx(ui), { chat: 'Keep Memo' }), (e) => {
    assert.equal(e.code, 'SEARCH_FAILED');
    assert.equal(e.details.hit, 'AXButton');
    return true;
  });
  assert.deepEqual(ui.rowClicks, []);
  assert.equal(ui.title, 'Other');
  assert.equal(ui.search.value, '');
});

test('open-chat by title, LINE 26.6: under the name may be the chat list itself, but no other list', () => {
  const ui = sections({ sectionRowRole: 'AXList' });
  assert.equal(openChatCommand(makeCtx(ui), { chat: 'Keep Memo' }).chat.title, 'Keep Memo');
  assert.deepEqual(ui.rowClicks, ['Chats:Keep Memo']);
  // A list with another frame under the point: not clicked.
  const other = sections({ sectionRowRole: 'AXList', sectionListFrame: { x: 0, y: 300, w: 300, h: 100 } });
  assert.throws(() => openChatCommand(makeCtx(other), { chat: 'Keep Memo' }), (e) => {
    assert.equal(e.code, 'SEARCH_FAILED');
    assert.equal(e.details.hit, 'AXList');
    return true;
  });
  assert.deepEqual(other.rowClicks, []);
  assert.equal(other.title, 'Other');
});

test('open-chat by title, LINE 26.6: a chat only the Messages section lists is not found', () => {
  const ui = sections({ messageHits: ['Alice Sample'] });
  assert.throws(() => openChatCommand(makeCtx(ui), { chat: 'Alice Sample' }), (e) => {
    assert.equal(e.code, 'CHAT_NOT_FOUND');
    assert.deepEqual(e.details.seen, []);
    assert.equal(e.details.search.cleared, true);
    return true;
  });
  assert.deepEqual(ui.rowClicks, []);
  assert.equal(ui.title, 'Other');
});

test('open-chat by title, LINE 26.6: a chat behind "See more" is not found, and the error says so', () => {
  const chats = ['XY-Ann', 'XY-Bo', 'XY-Cy', 'XY-Di', 'XY-Ed', 'XY-Fay'];
  const ui = sections({ chats });
  // "XY-" lists six chats; LINE shows five, then See more.
  assert.throws(() => openChatCommand(makeCtx(ui), { chat: 'XY-' }), (e) => {
    assert.equal(e.code, 'CHAT_NOT_FOUND');
    assert.equal(e.details.more, true);
    assert.equal(e.details.seen.length, 5);
    return true;
  });
  // The full title narrows the search to one chat.
  assert.equal(openChatCommand(makeCtx(sections({ chats })), { chat: 'XY-Fay' }).chat.title, 'XY-Fay');
});

test('send-text by title, LINE 26.6: opens the chat from the screen, then sends as before', () => {
  const ui = sections();
  const out = sendTextCommand(makeCtx(ui), { chat: 'Keep Memo', text: 'hello', key: 'k1', logDir: tempDir('log') });
  assert.equal(out.status, 'sent');
  assert.deepEqual(ui.sent, [{ chat: 'Keep Memo', text: 'hello' }]);
});

test('list-chats: the names in each query\'s Chats section; nothing opened; the box cleared', () => {
  const ui = sections({ messageHits: [] });
  const out = listChatsCommand(makeCtx(ui), { query: ['Kiwi', 'Nobody', 'Kiwi'] });
  assert.equal(out.ok, true);
  assert.deepEqual(
    out.results.map((r) => r.query),
    ['Kiwi', 'Nobody'],
  );
  assert.deepEqual(out.results[0].chats, [
    { title: 'ACME-Kiwi Te', truncated: true, group: false },
    { title: 'Kiwi Club', truncated: false, group: false },
  ]);
  assert.equal(out.results[0].searched, true);
  assert.deepEqual(out.results[1].chats, []);
  assert.equal(out.results[1].none, true);
  assert.deepEqual(ui.rowClicks, []);
  assert.equal(ui.title, 'Other');
  assert.equal(out.search.cleared, true);
  assert.equal(ui.search.value, '');
  assert.equal(out.frontRestored, true);
});

test('list-chats: text set through AX that does not search is typed, for this and later queries', () => {
  const ui = sections({ searchAxFilters: false, messageHits: [] });
  const out = listChatsCommand(makeCtx(ui), { query: ['Keep', 'Sample'] });
  assert.deepEqual(out.results.map((r) => r.chats.map((c) => c.title)), [['Keep Memo'], ['Sample Shop']]);
  assert.equal(out.search.method, 'keys');
});

test('list-chats: needs a query, takes at most MAX_QUERIES, and checks the Mac first', () => {
  assert.throws(() => listChatsCommand(makeCtx(sections()), {}), { code: 'USAGE' });
  assert.throws(() => listChatsCommand(makeCtx(sections()), { query: ['  '] }), { code: 'USAGE' });
  const many = Array.from({ length: MAX_QUERIES + 1 }, (_, i) => `q${i}`);
  assert.throws(() => listChatsCommand(makeCtx(sections()), { query: many }), { code: 'USAGE' });
  const locked = sections({ probe: { session: { locked: true, onConsole: true } } });
  assert.throws(() => listChatsCommand(makeCtx(locked), { query: ['Keep'] }), { code: 'LOCKED' });
  assert.equal(locked.called('setSearchText'), 0);
});

test('parseCommand: list-chats takes --query more than once, and no target', () => {
  assert.deepEqual(parseCommand(['list-chats', '--query', 'XY-', '--query', 'Keep Memo']).opts.query, ['XY-', 'Keep Memo']);
  assert.throws(() => parseCommand(['list-chats', '--chat', 'Keep Memo']), { code: 'USAGE' });
  assert.throws(() => parseCommand(['list-chats', '--query', 'a', '--experimental']), { code: 'USAGE' });
});
