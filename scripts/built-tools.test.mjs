// What `exact test` and `exact verify` compile is run by a tool built already, so neither needs Cargo where one is
// (LLP 1174 D5): the authored tests' plan, the build's warnings and the semantics check.
import { beforeAll, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

beforeAll(() => {
  // In this checkout's own target/, where `contractTool` looks, whatever the runner's Cargo is pointed at.
  const built = spawnSync('cargo', ['build', '-q', '-p', 'contract', '-p', 'contract-difftest'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, CARGO_TARGET_DIR: undefined } });
  expect(built.status, built.stderr).toBe(0);
}, 900000);

// A `key=` that reads the row's position over a row with a field is warned of, so a compiler that did not run shows.
const APP = `shape Post
  id: string
component App
  state posts = [Post(id="a")]
  view
    column
      for p, i in posts key=i
        input value=p.id aria-label="Post" testId="post"
`;
const TESTS = `test "the field is drawn"
  expect tree has "post"
`;

test('the test plan, the build warnings and contract verify run a built compiler on a machine without Cargo', () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'exact-built-'));
  try {
    writeFileSync(resolve(dir, 'app.contract'), APP);
    writeFileSync(resolve(dir, 'app.test.contract'), TESTS);
    const script = `
const [{ authoredTests }, { compilerWarningsOf }, { contractVerify }] = await Promise.all([
  import('./scripts/agent-test.mjs'), import('./scripts/verify.mjs'), import('./scripts/verify-semantics.mjs')]);
const app = { dir: process.env.APP };
const authored = await authoredTests(app.dir + '/app.test.contract');
const warnings = await compilerWarningsOf(app);
const verified = await contractVerify(app, false).done;
console.log(JSON.stringify({ tests: authored.tests.map(t => t.name), warnings, verified }));`;
    // Only Bun on PATH, and no Rust in the home: nothing here could build a compiler.
    const env = { PATH: dirname(process.execPath), BUN: process.execPath, HOME: dir, APP: dir, TMPDIR: tmpdir() };
    const ran = spawnSync(process.execPath, ['-e', script], { cwd: ROOT, env, encoding: 'utf8', timeout: 600000 });
    expect(ran.status, ran.stderr).toBe(0);
    const said = JSON.parse(ran.stdout.trim().split('\n').at(-1));
    expect(said.tests).toEqual(['the field is drawn']);
    expect(said.warnings.join('\n')).toContain('warning [lower-key-position]');
    expect(said.verified.exit, `${said.verified.output}${said.verified.errors}`).toBe(0);
    expect(said.verified.output).toContain('verify receipt');
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 900000);

// A tester kept in a tool set was compiled in another checkout: it reads the one it runs for.
test('the tester reads the checkout EXACT_ROOT names, not the one that compiled it', () => {
  const tester = resolve(ROOT, 'target/debug', process.platform === 'win32' ? 'difftest.exe' : 'difftest');
  const ran = spawnSync(tester, ['verify', resolve(ROOT, 'apps/hello/app.contract')], { encoding: 'utf8', env: { ...process.env, EXACT_ROOT: tmpdir() } });
  expect(ran.status).toBe(2);
  expect(ran.stderr).toContain('which is no exact2 checkout');
});
