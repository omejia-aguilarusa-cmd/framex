import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {buildVersion} from '../build-version.mjs';

test('local edits, commits and merges have reproducible application versions', async t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'frame-x-version-'));
  t.after(() => fs.rmSync(temp, {recursive: true, force: true, maxRetries: 4}));
  const repo = path.join(temp, 'source');
  fs.mkdirSync(repo);
  const env = {...process.env, GIT_AUTHOR_DATE: '2026-12-07T12:30:45Z', GIT_COMMITTER_DATE: '2026-12-07T12:30:45Z'};
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com',
    '-c', 'commit.gpgSign=false', ...args], {cwd: repo, env, windowsHide: true, stdio: 'pipe'});
  const write = (name, value) => fs.writeFileSync(path.join(repo, name), value);
  git('init', '-b', 'main');
  for (const name of ['build-version.mjs', '.gitattributes']) {
    fs.copyFileSync(new URL('../' + name, import.meta.url), path.join(repo, name));
  }
  write('.gitignore', '*.log\n');
  write('tracked.md', 'original\n');
  git('add', '.');
  git('commit', '-m', 'Initial version');
  const first = await buildVersion(repo);
  assert.match(first, /^2026\.12\.07\.123045-g[0-9a-f]{12}$/);
  write('ignored.log', 'output');
  assert.equal(await buildVersion(repo), first);

  write('tracked.md', 'draft A\n');
  const draft = await buildVersion(repo);
  assert.ok(draft.startsWith(first + '-dev.'));
  write('tracked.md', 'draft B\n');
  assert.notEqual(await buildVersion(repo), draft);
  write('tracked.md', 'draft A\n');
  git('add', 'tracked.md');
  assert.equal(await buildVersion(repo), draft);
  git('restore', '--staged', '--worktree', 'tracked.md');
  assert.equal(await buildVersion(repo), first);
  fs.unlinkSync(path.join(repo, 'tracked.md'));
  assert.notEqual(await buildVersion(repo), first);
  git('restore', 'tracked.md');

  git('switch', '-c', 'feature');
  write('new file.md', 'first\n');
  const added = await buildVersion(repo);
  write('new file.md', 'second\n');
  assert.notEqual(await buildVersion(repo), added);
  git('add', '.');
  git('commit', '-m', 'Feature');
  const feature = await buildVersion(repo);
  git('switch', 'main');
  git('merge', '--no-ff', 'feature', '-m', 'Merge feature');
  const merged = await buildVersion(repo);
  assert.equal(new Set([first, feature, merged]).size, 3);
  assert.ok(!merged.includes('-dev.'));

  const shallow = path.join(temp, 'shallow');
  git('clone', '--depth', '1', pathToFileURL(repo).href, shallow);
  assert.equal(await buildVersion(shallow), merged);
  const archive = path.join(temp, 'source.tar'), unpacked = path.join(temp, 'unpacked');
  git('archive', '--format=tar', '--output=' + archive, 'HEAD');
  fs.mkdirSync(unpacked);
  execFileSync('tar', ['-xf', archive, '-C', unpacked], {windowsHide: true});
  const archived = await import(pathToFileURL(path.join(unpacked, 'build-version.mjs')));
  assert.equal(await archived.buildVersion(), merged);

  const plain = path.join(temp, 'plain');
  fs.mkdirSync(path.join(plain, 'web'), {recursive: true});
  const script = path.join(plain, 'web', 'editor.js');
  fs.writeFileSync(script, 'original');
  const local = await buildVersion(plain);
  assert.match(local, /^0\.0\.0-local\.[0-9a-f]{12}$/);
  fs.writeFileSync(script, 'updated');
  assert.notEqual(await buildVersion(plain), local);
});
