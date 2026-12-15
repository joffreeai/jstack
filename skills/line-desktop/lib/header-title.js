import { editDistance } from './file-bubble.js';
import { ocrKey } from './ocr.js';

// The open chat's title, from its header. LINE 26.6 names a button there after the chat
// ("Keep Memo"), but OCR of the header also reads the icons beside the title: "D Keep Memo G"
// (live run 11, 29 Nov 2026). A button's title is the answer when the picture agrees with it:
// OCR read it whole, or all but one letter of a title of four or more. Otherwise OCR's reading
// stands, as before LINE 26.6. Buttons come left to right; icons such as "Mute chat" never
// agree with the picture of a chat's name.
export function pickHeaderTitle(ocrTitle, buttonTitles) {
  const read = ocrKey(ocrTitle);
  if (!read) return ocrTitle ?? null;
  for (const title of buttonTitles ?? []) {
    const key = ocrKey(title);
    if ([...key].length < 2) continue;
    if (read.includes(key)) return String(title).trim();
    if ([...key].length >= 4 && editDistance(read, key) <= 1) return String(title).trim();
  }
  return ocrTitle;
}
