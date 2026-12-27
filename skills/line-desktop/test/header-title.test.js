import assert from 'node:assert/strict';
import { test } from 'node:test';
import { headerTitle, pickHeaderTitle } from '../lib/header-title.js';

// LINE 26.6 names a header button after the chat; OCR also reads the icons beside the title
// (live run 11, 29 Nov 2026: "D Keep Memo G"). Names are invented.

test('pickHeaderTitle: the button the picture agrees with, without the icons OCR read', () => {
  assert.equal(pickHeaderTitle('D Keep Memo G', ['Keep Memo', 'Open in separate window', 'More']), 'Keep Memo');
  assert.equal(pickHeaderTitle('ACME-Kiwi Test 測試', ['ACME-Kiwi Test 測試', 'Mute chat']), 'ACME-Kiwi Test 測試');
  // OCR slipped on one letter of a name of four or more: the button's exact text.
  assert.equal(pickHeaderTitle('樣晶-Kiwi', ['樣品-Kiwi', 'Mute chat']), '樣品-Kiwi');
  // Spacing and full-width parentheses are OCR's; the button's text is LINE's.
  assert.equal(pickHeaderTitle('Pat Sample （Acme）', ['Pat Sample (Acme)']), 'Pat Sample (Acme)');
});

test('pickHeaderTitle: icons never stand for the title; with no agreement OCR stands', () => {
  // The title button missing: only icons, which the picture of the name never matches.
  assert.equal(pickHeaderTitle('Sample Shop', ['Mute chat', 'Open in separate window', 'Search chat', 'Call', 'Notes', 'More']), 'Sample Shop');
  assert.equal(pickHeaderTitle('Sample Shop', []), 'Sample Shop');
  assert.equal(pickHeaderTitle('Sample Shop', undefined), 'Sample Shop');
  // Too short to trust on one letter's difference.
  assert.equal(pickHeaderTitle('Ann', ['Amy']), 'Ann');
  // Nothing read: nothing to agree with.
  assert.equal(pickHeaderTitle(null, ['Keep Memo']), null);
  assert.equal(pickHeaderTitle('', ['Keep Memo']), '');
});

test('headerTitle: says whether the name is LINE\'s own text or only what OCR read', () => {
  assert.deepEqual(headerTitle('D Keep Memo G', ['Keep Memo', 'More']), { title: 'Keep Memo', named: true });
  assert.deepEqual(headerTitle('Keep Memo G', ['Mute chat']), { title: 'Keep Memo G', named: false });
  assert.deepEqual(headerTitle(null, ['Keep Memo']), { title: null, named: false });
});
