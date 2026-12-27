import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { runtimePaths } from '../src/runtime-paths.mjs';
import { installSpec, verifiedDownload, installRuntime } from '../electron/runtime.cjs';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';

function paths(platform, home, env = {}, available = []) {
  return runtimePaths({ platform, home, env, path: platform === 'win32' ? path.win32 : path.posix, available: file => available.includes(file) });
}

test('find the actual Hermes launcher even when a desktop shortcut omits shell PATH', () => {
  assert.equal(paths('darwin','/Users/a',{},['/opt/homebrew/bin/hermes']).cli, '/opt/homebrew/bin/hermes');
  assert.equal(paths('linux','/tmp/a',{PATH:'.:relative:/tools'},['relative/hermes','/tools/hermes']).cli, '/tools/hermes');
  const win = paths('win32','C:\\Users\\A',{LOCALAPPDATA:'C:\\Users\\A\\AppData\\Local'});
  assert.equal(win.cli, 'C:\\Users\\A\\AppData\\Local\\hermes\\bin\\hermes.exe');
  const profile = paths('linux','/tmp/a',{HERMES_HOME:'/tmp/other'});
  assert.equal(profile.home, '/tmp/other');
  assert.equal(profile.cli, '/tmp/a/.local/bin/hermes');
});

test('installer uses a pinned source checkout and a noninteractive mode, never evaluates a network pipe', () => {
  for (const platform of ['win32','darwin','linux']) {
    const spec = installSpec(platform);
    assert.match(spec.url,/^https:\/\/raw\.githubusercontent\.com\/NousResearch\/hermes-agent\/[a-f0-9]{40}\/scripts\/install\.(sh|ps1)$/);
    assert.match(spec.sha256,/^[a-f0-9]{64}$/);
    const argv = spec.args('unusual path/install');
    assert.ok(argv.includes('unusual path/install'));
    assert.ok(argv.includes(spec.url.split('/')[5]));
    assert.match(argv.join(' '),/non-?interactive/i);
    assert.doesNotMatch(argv.join(' '), /\||invoke-expression|\biex\b/i);
  }
  assert.throws(() => installSpec('freebsd'));
});

test('reject failed or altered installer downloads before executing a file', async () => {
  const file = Buffer.from('fixture');
  const spec = {url:'https://example.org/test',sha256:createHash('sha256').update(file).digest('hex')};
  assert.deepEqual(await verifiedDownload(spec,async () => new Response(file)),file);
  await assert.rejects(verifiedDownload(spec,async () => new Response('wrong')), /integrity/i);
  await assert.rejects(verifiedDownload(spec,async () => new Response('denied',{status:403})), /403/);
});

test('never overwrite an existing runtime; check the actual launcher, not just the installer exit code', async () => {
  const data = Buffer.from('test artifact');
  let called = 0, temp;
  const options = {spec:{...installSpec('linux'),sha256:createHash('sha256').update(data).digest('hex')},
    fetch: async () => new Response(data), notify: () => {}, run: async (_,args) => { called++; temp = args[0]; assert.ok(existsSync(temp)); }};
  await installRuntime({...options, probe: async () => true});
  assert.equal(called,0);
  await assert.rejects(installRuntime({...options, probe: async () => false}),/launcher/i);
  assert.equal(called,1);
  assert.equal(existsSync(temp),false);
});
