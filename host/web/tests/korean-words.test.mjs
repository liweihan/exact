// The shell breaks a Korean page's lines between its words, never between the syllables of one (`:root:lang(ko)`
// takes `word-break: keep-all`, host/web/index.html), as UIKit keeps a Hangul word whole and the native hosts' line
// breaker does (textflow `keeps_korean_word`); a word longer than its line breaks inside, not past its box
// (`overflow-wrap: anywhere`, as the kernel reads `normal` for Korean text). A page in another language keeps the
// browser's own breaks. A paragraph in a box of no width shows every break Chrome allows; one in a box three and a
// half syllables wide shows where it breaks a line.
import { test, expect } from 'bun:test';
import { readFileSync } from 'node:fs';
import { withLook } from '../look.mjs';
import { chromium as browserPath } from '../../../scripts/agent-launch.mjs';

const web = new URL('../', import.meta.url);
const sheet = withLook(readFileSync(new URL('index.html', web), 'utf8')).match(/<style>([\s\S]*?)<\/style>/)[1];
const BREAKS = { chat: '확인해 주세요.', stylist: 'Alice 스타일리스트', date: '2026년 11월 30일 (월)' };
const LINES = { short: '확인해 주세요.', long: '패스로 돌아오는지는' };
const page = (lang) => `<!doctype html><html lang="${lang}"><head><style>${sheet}
  .breaks { width: 0; overflow-wrap: normal; } .lines { width: 3.5em; }</style></head><body>${Object.entries(BREAKS)
  .map(([id, words]) => `<p class="breaks" id="${id}">${words}</p>`).join('')}${Object.entries(LINES)
  .map(([id, words]) => `<p class="lines" id="${id}">${words}</p>`).join('')}
  <div style="overflow-wrap: normal"><p class="lines" id="authored">돌아오는지는</p></div></body></html>`;

// Each paragraph's lines, as the words each holds, and the paragraphs drawn past their box
function read() {
  const lines = {};
  for (const p of document.querySelectorAll('p')) {
    const text = p.firstChild, rows = new Map(), range = document.createRange();
    for (let at = 0; at < text.length; at++) {
      range.setStart(text, at);
      range.setEnd(text, at + 1);
      const rect = range.getClientRects()[0];
      if (!rect) continue;
      const top = Math.round(rect.top);
      rows.set(top, (rows.get(top) ?? '') + text.data[at]);
    }
    lines[p.id] = [...rows.values()].map((row) => row.trim()).filter(Boolean);
  }
  const past = [...document.querySelectorAll('p.lines')].filter((p) => p.scrollWidth > p.clientWidth).map((p) => p.id);
  return { lines, past };
}

async function readIn(lang) {
  const playwright = await import('playwright-core');
  const browser = await playwright.chromium.launch({ headless: true, executablePath: browserPath().executable });
  try {
    const tab = await browser.newPage();
    await tab.setContent(page(lang));
    return await tab.evaluate(read);
  } finally {
    await browser.close();
  }
}

test('a Korean page breaks its lines between words only', async () => {
  const { lines } = await readIn('ko');
  expect({ chat: lines.chat, stylist: lines.stylist, date: lines.date }).toEqual({
    chat: ['확인해', '주세요.'],
    stylist: ['Alice', '스타일리스트'],
    date: ['2026년', '11월', '30일', '(월)'],
  });
});

test('a Korean word longer than its line breaks inside it, and no other word does', async () => {
  const { lines, past } = await readIn('ko');
  expect(lines.short).toEqual(['확인해', '주세요.']);
  expect(lines.long[0]).toBe('패스로');
  expect(lines.long.length).toBeGreaterThan(2);
  expect(lines.long.slice(1).join('')).toBe('돌아오는지는');
  // An author's own overflow-wrap on a node above still holds: the word stays whole, past its box.
  expect(lines.authored).toEqual(['돌아오는지는']);
  expect(past).toEqual(['authored']);
});

test('a page in another language keeps the browser’s breaks between syllables', async () => {
  const { lines } = await readIn('en');
  expect(lines.chat).toEqual(['확', '인', '해', '주', '세', '요.']);
  expect(lines.stylist).toEqual(['Alice', '스', '타', '일', '리', '스', '트']);
});
