import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const remote = 'https://github.com/Quiyyy/reader-plugin.git';
const fixture = '81a87e9d7bb38db31cc1f755021af5b809e79169';

test('same-SHA previews are reusable and stable packages advance together', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'Reader publication '));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const repo = join(cwd, 'origin.git');
  // Exercise the unmodified CI script with a local remote and no network.
  const env = {
    ...process.env, GIT_CONFIG_GLOBAL: join(cwd, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1',
    GIT_ALLOW_PROTOCOL: 'file', GITHUB_REPOSITORY: 'Quiyyy/reader-plugin',
    GITHUB_EVENT_NAME: 'push', GITHUB_TOKEN: 'test-only', GITHUB_SHA: '1'.repeat(40),
  };
  const git = async (...args) => (await run('git', args, { cwd, env })).stdout.trim();
  await git('init', '--bare', repo);
  await git('config', '--global', `url.${pathToFileURL(repo).href}.insteadOf`, remote);
  for (const file of ['scripts/publish-marketplace.mjs', 'distribution/git-http.mjs']) {
    await mkdir(dirname(join(cwd, file)), { recursive: true });
    await copyFile(new URL('../../' + file, import.meta.url), join(cwd, file));
  }
  const targets = ['linux-x64', 'win32-x64'];
  await writeFile(join(cwd, 'distribution/node-runtime.json'), JSON.stringify({ targets: Object.fromEntries(targets.map(key => [key, {}])) }));
  const packages = join(cwd, 'artifacts/marketplace');
  async function prepare(testFixture) {
    for (const target of targets) {
      const directory = join(packages, target + (testFixture ? '-fixture' : ''));
      await mkdir(directory, { recursive: true });
      const source = { commit: testFixture ? fixture : env.GITHUB_SHA, dirty: false };
      await writeFile(join(directory, 'runtime-manifest.json'), JSON.stringify({ source, testFixture, target, version: 'test' }));
    }
  }
  const publish = async (branch, ...args) => JSON.parse((await run(process.execPath, ['scripts/publish-marketplace.mjs', ...args], {
    cwd, env: { ...env, GITHUB_REF: 'refs/heads/' + branch },
  })).stdout);
  await prepare(true);
  await prepare(false);
  const preview = await publish('dev');
  assert.deepEqual(await publish('main'), preview);
  const stable = await publish('main', '--stable');
  assert.deepEqual(await publish('main', '--stable'), stable);

  await writeFile(join(packages, 'win32-x64/extra.txt'), 'different bytes');
  await assert.rejects(publish('main'), /Immutable preview changed/);
  env.GITHUB_SHA = '2'.repeat(40);
  await prepare(false);
  const next = await publish('main', '--stable');
  for (const { branch, sha } of [...Object.values(stable.published), stable.catalogs.current]) {
    assert.equal(await git('--git-dir', repo, 'rev-parse', branch + '^'), sha);
  }
  assert.deepEqual(await publish('main', '--stable'), next);
});
