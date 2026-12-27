import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as tar from 'tar';
import { archive, restore, parts } from '../src/workspace-archive.mjs';

function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'archive-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const profile = path.join(root, 'custom profile');
  mkdirSync(profile);
  return { fs: process.getBuiltinModule('fs'), tar, profile, path, home: root, project: root, file: path.join(root, 'export.tgz') };
}

test('export only explicit selections, even with a custom profile and home as project', async t => {
  const ctx = fixture(t);
  assert.ok(parts.filter(p => !p.sensitive).every(p => !['app','sessions','env','config'].includes(p.key)));
  writeFileSync(path.join(ctx.profile, '.env'), 'fixture-only');
  writeFileSync(path.join(ctx.home, '.hermes-mission-control.json'), '{}');
  const model = path.join(ctx.profile, 'config.yaml');
  writeFileSync(model, 'original');
  const enabled = new Set(['config']);
  await archive(ctx, enabled);
  const files = [];
  await tar.list({file:ctx.file, onEntry: e => files.push(e.path)});
  assert.deepEqual(files, ['.hermes/config.yaml']);
  writeFileSync(model, 'next');
  const backup = await restore(ctx, enabled);
  assert.equal(readFileSync(model,'utf8'),'original');
  assert.equal(readFileSync(path.join(backup,'.hermes/config.yaml'),'utf8'),'next');
  assert.equal(readFileSync(path.join(ctx.profile,'.env'),'utf8'),'fixture-only');
});

test('unselected secrets and unexpected files cannot be restored', async t => {
  const ctx = fixture(t);
  writeFileSync(path.join(ctx.home, 'unexpected'), 'fixture');
  await tar.create({file:ctx.file, cwd:ctx.home}, ['unexpected']);
  await assert.rejects(restore(ctx, new Set(['env'])), /No selected/);
  ctx.file = path.join(ctx.home, 'selected.tgz');
  writeFileSync(path.join(ctx.profile, '.env'), 'example');
  await archive(ctx, new Set(['env']));
  await assert.rejects(restore(ctx, new Set(['config'])), /No selected/);
});

test('workspace export refuses symlinked files', { skip: process.platform === 'win32' }, async t => {
  const ctx = fixture(t);
  writeFileSync(path.join(ctx.home, 'other'), 'fixture');
  symlinkSync(path.join(ctx.home, 'other'),path.join(ctx.profile,'.env'));
  await assert.rejects(archive(ctx, new Set(['env'])), /link/i);
  assert.equal(existsSync(ctx.file), false);
});
