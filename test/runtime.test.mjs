import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { runtimePaths } from '../src/runtime-paths.mjs';
import { installSpec, verifiedDownload, installRuntime, probe } from '../electron/runtime.cjs';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';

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
  const revision = '4f19896848cf7d09d934ec99c12f1c2e6c7de6ec';
  for (const platform of ['win32','darwin','linux']) {
    const spec = installSpec(platform);
    const win = platform === 'win32';
    const file = 'unusual path/install';
    assert.equal(spec.revision, revision);
    assert.equal(spec.command, win ? 'powershell.exe' : '/bin/bash');
    assert.equal(spec.url,`https://raw.githubusercontent.com/NousResearch/hermes-agent/${revision}/scripts/install.${win ? 'ps1' : 'sh'}`);
    assert.equal(spec.sha256, win ? '7fb084a41f4cae4cbe215204815178b5ebac12482643c7105d1bc43c1439bcec'
      : '4ce214a9ab9b862c1c950f2fa7fc5cb7d8da4e62fae82e3f775e82ce8ed0265c');
    assert.deepEqual(spec.args(file), win
      ? ['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',file,'-NonInteractive','-Commit',revision,'-SkipBrowser','-SkipComputerUse','-NoGatewayService']
      : [file,'--non-interactive','--commit',revision,'--skip-browser','--skip-computer-use','--no-gateway-service']);
  }
  assert.throws(() => installSpec('freebsd'));
});

test('let Windows PowerShell find its own Get-FileHash without changing the parent environment', () => {
  const base = {SystemRoot:'C:\\Windows', LOCALAPPDATA:'C:\\Local', HERMES_HOME:'D:\\Agent', Path:'C:\\bin'};
  const parent = Object.freeze({...base, PSModulePath:'pwsh modules', psmodulepath:'another spelling'});
  assert.deepEqual(installSpec('win32').env(parent), base);
  assert.deepEqual(installSpec('linux').env(parent), parent);
  assert.deepEqual(installSpec('darwin').env(parent), parent);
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

test('allow a cold --version probe to finish its synchronous upstream update check', async () => {
  const data = Buffer.from('fixture');
  const spec = {...installSpec('linux'),sha256:createHash('sha256').update(data).digest('hex')};
  const attempts = [];
  await installRuntime({spec, fetch: async () => new Response(data), notify: () => {}, run: async () => {},
    probe: async (timeout = 25000) => {
      attempts.push(timeout);
      return attempts.length === 2 && timeout > 60000 && Number.isFinite(timeout);
    }});
  assert.equal(attempts.length, 2);
  assert.equal(attempts[0], 25000);
});

test('probe a real executable without open input; reject failed or timed-out launchers', {skip: process.platform === 'win32'}, async t => {
  const home = mkdtempSync(path.join(os.tmpdir(), 'runtime fixture-'));
  const cli = path.join(home, 'hermes');
  const previous = process.env.DEVTONIC_HERMES;
  t.after(() => {
    if (previous === undefined) delete process.env.DEVTONIC_HERMES;
    else process.env.DEVTONIC_HERMES = previous;
    rmSync(home, {recursive:true, force:true});
  });
  process.env.DEVTONIC_HERMES = cli;
  writeFileSync(cli, `#!/usr/bin/env node
if (process.argv.length !== 3 || process.argv[2] !== '--version') process.exit(2);
setTimeout(() => process.exit(3), 1000);
process.stdin.on('end', () => process.exit(0)).resume();
`, {mode:0o700});
  assert.equal(await probe(), true);
  writeFileSync(cli, '#!/bin/sh\nexit 1\n');
  assert.equal(await probe(), false);
  writeFileSync(cli, '#!/bin/sh\nexec sleep 1\n');
  assert.equal(await probe(50), false);
});
