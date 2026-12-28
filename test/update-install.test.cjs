const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { handoff, captureImage } = require('../electron/update-install.cjs');

const image = Buffer.from([127, 69, 76, 70, 2, 1, 1, 0, 65, 73, 2]);
const hash = b => createHash('sha256').update(b).digest('hex');
function setup(t, ext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, `Devtonic-${ext}`);
  fs.writeFileSync(file, image);
  return { file, sha256: hash(image), version: '1.1.5' };
}

test('only the running, user-owned AppImage is replaced, atomically and executable', t => {
  const update = setup(t, '1.1.5-Linux-x86_64.AppImage');
  const root = path.dirname(update.file);
  const target = path.join(root, 'Devtonic.AppImage');
  fs.writeFileSync(target, Buffer.concat([image, Buffer.from('old')]), {mode:0o755});
  const location = {platform:'linux', image:target, appDir:root, executable:path.join(root, 'devtonic'), original:captureImage(target)};
  const original = fs.readFileSync(target);
  assert.equal(handoff({...update, sha256:hash('wrong')}, location), false);
  assert.equal(handoff(update, {...location, executable:'/opt/Devtonic/devtonic'}), false);
  const alias = path.join(root, 'alias.AppImage');
  fs.symlinkSync(target, alias);
  assert.equal(handoff(update, {...location, image:alias}), false);
  assert.deepEqual(fs.readFileSync(target), original);
  assert.equal(handoff(update, location), true);
  assert.deepEqual(fs.readFileSync(target), image);
  assert.ok(fs.statSync(target).mode & 0o100);
  assert.equal(fs.readdirSync(root).length, 3);
  assert.equal(handoff(update, location), false, 'a replacement image is not the copy we launched');
});

test('AppImage refuses a world or group writable installation directory', t => {
  const update = setup(t, '1.1.5-Linux-x86_64.AppImage');
  const root = path.dirname(update.file);
  const folder = path.join(root, 'apps');
  fs.mkdirSync(folder);
  const target = path.join(folder, 'Devtonic.AppImage');
  fs.writeFileSync(target, image, {mode:0o755});
  const where = {platform:'linux', image:target, appDir:root, executable:path.join(root, 'devtonic'), original:captureImage(target)};
  fs.chmodSync(folder, 0o777);
  assert.equal(handoff(update, where), false);
  fs.chmodSync(folder, 0o775);
  assert.equal(handoff(update, where), false);
  assert.equal(captureImage(target), where.original);
  assert.deepEqual(fs.readdirSync(folder), ['Devtonic.AppImage']);
});

test('installed builds invoke only a bundled helper with literal arguments after quit', t => {
  const update = setup(t, '1.1.5-Linux-amd64.deb');
  update.current = '1.1.4';
  update.feed = 'cHVibGlj';
  const calls = [];
  const run = (...args) => { calls.push(args); return {on(){}, unref(){}}; };
  const where = {platform:'linux', resources:'/opt/Devtonic/resources', image:'', executable:'/opt/Devtonic/devtonic'};
  assert.equal(handoff({...update, sha256:'bad'}, where, run), false);
  assert.equal(handoff(update, {...where, resources:'/elsewhere'}, run), false);
  process.env.DEVTONIC_UNRELATED_FIXTURE = 'not-for-the-installer';
  try { assert.equal(handoff(update, where, run), true); }
  finally { delete process.env.DEVTONIC_UNRELATED_FIXTURE; }
  assert.ok(!('DEVTONIC_UNRELATED_FIXTURE' in calls[0][2].env));
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].slice(0,2), ['/bin/sh', ['/opt/Devtonic/resources/install-update.sh', String(process.pid), update.file, update.sha256, update.current, update.feed]]);
  assert.equal(calls[0][2].detached, true);
  assert.equal(calls[0][2].stdio,'ignore');
  assert.ok(!calls[0][2].shell);
});

test('Mac bundle and Windows setup use fixed helpers, never an installer command from the feed', t => {
  for (const [platform,resources,ext,script] of [
    ['darwin','/Applications/Devtonic.app/Contents/Resources','macOS-x64.dmg','install-update.sh'],
    ['win32','C:\\Program Files\\Devtonic\\resources','Windows-x64-Setup.exe','install-update.ps1']
  ]) {
    const update = setup(t, `1.1.5-${ext}`);
    update.current = '1.1.4';
    const calls = [];
    const run = (...args) => { calls.push(args); return {on(){}, unref(){}}; };
    assert.equal(handoff(update, {platform,resources,systemRoot:'C:\\Windows'}, run), true);
    assert.equal(calls.length, 1);
    assert.ok(calls[0][1].some(arg => arg.endsWith(script)));
    assert.deepEqual(calls[0][1].slice(-4), [String(process.pid),update.file,update.sha256,update.current]);
    assert.ok(!calls[0][2].shell);
  }
});

test('installer helper rejects a changed download before OS installation', t => {
  const update = setup(t, '1.1.5-Linux-amd64.deb');
  assert.throws(() => execFileSync('/bin/sh', ['build/install-update.sh','2147483647',update.file,hash('changed')],
    {stdio:'pipe', timeout:3000}), {status:1});
});
