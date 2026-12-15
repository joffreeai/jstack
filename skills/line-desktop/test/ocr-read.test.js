import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyLine, messagesFromOcr } from '../lib/ocr-read.js';

// An invented message area: x 300..900, y 60..620. Theirs start near the left (after the
// avatar), mine end near the right edge. Times sit beside the bubble's bottom.
const frame = { x: 300, y: 60, w: 600, h: 560 };
const l = (text, x, y, w = 120, h = 16, confidence = 0.9) => ({ text, confidence, box: { x, y, w, h } });

test('classifyLine: times, read marks, centred dates and notices, message text', () => {
  assert.equal(classifyLine(l('10:01', 490, 104, 34, 12), frame), 'time');
  assert.equal(classifyLine(l('PM 3:12', 490, 104, 50, 12), frame), 'time');
  assert.equal(classifyLine(l('Read', 770, 128, 30, 12), frame), 'read');
  assert.equal(classifyLine(l('Read 10:02', 750, 144, 60, 12), frame), 'time');
  assert.equal(classifyLine(l('Today', 580, 70, 40, 14), frame), 'date');
  assert.equal(classifyLine(l('Fri, 11/13', 570, 70, 60, 14), frame), 'date');
  assert.equal(classifyLine(l('Thu, Nov 12', 570, 70, 60, 14), frame), 'date');
  assert.equal(classifyLine(l('11月13日 星期五', 560, 70, 80, 14), frame), 'date');
  assert.equal(classifyLine(l('Sample Shop unsent a message', 520, 70, 160, 14), frame), 'notice');
  assert.equal(classifyLine(l('Hello there', 360, 100), frame), 'text');
});

test('messagesFromOcr: bubbles by side, lines of one bubble joined, times attached', () => {
  const lines = [
    l('Fri, 11/13', 570, 70, 60, 14),
    l('Hello, could you quote', 360, 100, 180),
    l('100 cards?', 360, 119, 80),
    l('10:01', 548, 120, 34, 12),
    l('Sure.', 840, 160, 40),
    l('Read', 800, 150, 30, 12),
    l('10:05', 800, 164, 34, 12),
    l('Today', 580, 200, 40, 14),
    l('Sample Shop unsent a message', 520, 230, 160, 14),
    l('Paper A is fine', 360, 260, 120),
    l('noise', 360, 300, 40, 16, 0.1),
  ];
  assert.deepEqual(messagesFromOcr(lines, frame, { title: 'Sample Shop' }), [
    { date: 'Fri, 11/13', time: '10:01', sender: 'Sample Shop', text: 'Hello, could you quote\n100 cards?' },
    { date: 'Fri, 11/13', time: '10:05', sender: 'me', text: 'Sure.' },
    { date: 'Today', time: null, sender: 'notice', text: 'Sample Shop unsent a message' },
    { date: 'Today', time: null, sender: 'Sample Shop', text: 'Paper A is fine' },
  ]);
});

test('messagesFromOcr: in a group chat (a member count in the title) the others are "them"', () => {
  const lines = [l('See you at 7', 360, 100), l('OK', 850, 140, 30)];
  assert.deepEqual(
    messagesFromOcr(lines, frame, { title: 'Sample Group (5)' }).map((m) => m.sender),
    ['them', 'me'],
  );
  assert.deepEqual(messagesFromOcr([], frame), []);
});

test('messagesFromOcr: two bubbles in a row from one side stay apart', () => {
  const lines = [l('First', 360, 100, 60), l('Second', 360, 140, 70)];
  assert.equal(messagesFromOcr(lines, frame).length, 2);
});
