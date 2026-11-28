// @ref LLP 1116.003 D8 — `check` on a web sheet drawn as a dialog (docs/recipes/web-look.md): a header of a heading and buttons,
// then ONE box. The header is one grid over the whole frame (title above the box, buttons at its foot), so a row the box has
// scrolled out of view, above it or below it, is under that grid's box where a finger would land; the box clips it, and scrolling
// the box brings it in, so it is not covered. A box that clips and does not scroll leaves such a row covered for good.
import { afterAll, test, expect } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../../scripts/agent.mjs';
import { checkOp } from '../../scripts/agent-check.mjs';
import { serveBuildTree } from './serve.mjs';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const compiler = resolve(process.env.CARGO_TARGET_DIR ?? resolve(ROOT, 'target'), 'debug', process.platform === 'win32' ? 'contract.exe' : 'contract');

const fixtures = [];
afterAll(() => { for (const dir of fixtures) rmSync(dir, { recursive: true, force: true }); });

const built = (() => {
  const ready = new Map();
  return (name, source) => {
    if (!ready.has(name)) ready.set(name, (async () => {
      const dir = mkdtempSync(join(tmpdir(), `exact-check-${name}-`));
      fixtures.push(dir);
      const contract = join(dir, 'app.contract'), plan = join(dir, 'app.plan'), dist = join(dir, 'dist');
      writeFileSync(contract, source);
      const compile = spawnSync(compiler, ['build', contract, '-o', plan], { encoding: 'utf8' });
      if (compile.status !== 0) throw new Error(compile.stderr);
      const build = spawnSync(process.execPath, ['host/web-js/build.mjs', 'caltrain', '--plan', plan, '--out', dist, '--render', 'none'], { cwd: ROOT, encoding: 'utf8' });
      if (build.status !== 0) throw new Error(build.stderr);
      const server = createServer((request, response) => serveBuildTree(dist, request, response));
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      server.unref();
      return `http://127.0.0.1:${server.address().port}/`;
    })());
    return ready.get(name);
  };
})();

const kinds = (run) => {
  const out = {};
  for (const f of run.findings) { const who = f.node.replace(/'s label .*$/, ''); (out[who] ??= []).push(f.kind); }
  return out;
};

// A sheet of thirty rows in one box, `box` its element: a `scroll`, or a column that clips and scrolls nothing.
const sheet = (box) => `routes nav
  home "/"
  pick "/pick"
component SheetBoxFixture
  action open
    nav = go(nav, "/pick")
  action back
    nav = back(nav)
  action follow(url: string)
    nav = go(nav, url)
  view
    main navigationKey=\`\${top(nav).id}\` navigate=follow width="100%" height="100%"
      for e in stack(nav) key=e.id
        if e.name == "pick"
          column navigationKey=\`\${e.id}\` navigationPresentation="modal" position="absolute" inset=0
            header
              button press=back testId="cancel"
                text "Cancel"
              text "Pick one" role="heading" aria-level=2
              button press=back testId="save"
                text "Save"
            ${box}
              column
                for i in [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30] key=i
                  button press=back testId=\`row-\${i}\` height=52 flex-shrink=0
                    text \`Row \${i}\`
        else
          column navigationKey=\`\${e.id}\` position="absolute" inset=0
            header
              text "Home" role="heading" aria-level=1
            button press=open testId="open"
              text "Pick"
`;
const SCROLLS = sheet('scroll testId="box" flex=1 min-height=0');
const CLIPS = sheet('column testId="box" flex=1 min-height=0 overflow="hidden"');

// Open the sheet, put its box at `at` (its start, or scrolled to its end), and read what the check finds and what it saw under the header.
async function look(source, size, at) {
  const session = await open({ host: 'web', url: await built(source === SCROLLS ? 'sheet-scrolls' : 'sheet-clips', source), size });
  try {
    await session.tap('open');
    await session.clock('settle');
    if (at === 'end') await session.carrier.evaluate(`(() => { const box = document.querySelector('[data-testid="box"]'); box.scrollTop = box.scrollHeight; })()`);
    await session.clock('settle');
    const run = (await checkOp(session, ['light'])).check[0];
    const obs = await session.op({ op: 'check' }), ids = new Map(((await session.op({ op: 'tree' })).nodes ?? []).map((n) => [n.props?.testId, n.id]));
    const under = obs.items.filter((it) => it.beneath && [...ids].some(([name, id]) => id === it.id && name?.startsWith('row-'))).map((it) => [...ids].find(([, id]) => id === it.id)[0]);
    return { found: kinds(run), under };
  } finally { await session.close(); }
}

for (const [label, size] of [['a phone', [390, 844]], ['a wide window', [1280, 900]]]) {
  for (const at of ['start', 'end']) {
    test(`on ${label} a sheet's rows its box has scrolled out of view are not covered, the box at its ${at}`, async () => {
      const { found, under } = await look(SCROLLS, size, at);
      // The rows the box clips lie under the header's box, where a finger would land: the check had something to judge.
      expect(under.length).toBeGreaterThan(0);
      expect(found).toEqual({});
    }, 120_000);
  }
}

test("a sheet's box that clips and does not scroll leaves the rows it hides covered", async () => {
  const { found, under } = await look(CLIPS, [390, 844], 'start');
  expect(under.length).toBeGreaterThan(0);
  expect(under.filter((row) => found[row]?.includes('covered'))).toEqual(under);
}, 120_000);
