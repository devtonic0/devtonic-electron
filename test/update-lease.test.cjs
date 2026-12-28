const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { compileFunction } = require('node:vm');
const { createRequire } = require('node:module');

function scratch(t) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'desktop lease-'));
  t.after(() => fs.rmSync(root, { recursive:true, force:true }));
  return root;
}

// Exercise the installed shell without touching /opt, invoking polkit or installing a package.
function deb(t) {
  const root = scratch(t), resources = path.join(root, 'resources');
  fs.mkdirSync(resources);
  const script = path.join(resources, 'install-update.sh'), file = path.join(root, 'update.deb');
  const source = fs.readFileSync(path.join(__dirname, '../build/install-update.sh'), 'utf8')
    .replace("'/opt/Devtonic/resources'", '"$TEST_RESOURCES"')
    .replaceAll('dpkg-deb', 'dpkg_deb').replaceAll('dpkg-query', 'dpkg_query')
    .replace('export PATH', `export PATH
      dpkg_deb() { case "$3" in Package) echo devtonic;; Architecture) echo amd64;; Version) echo 2;; esac; }
      dpkg_query() { echo 1; }`)
    .replace('/usr/bin/pkexec', '/bin/sh "$resources/prompt"');
  assert.ok(!source.includes('/usr/bin/pkexec'));
  fs.writeFileSync(script, source);
  fs.writeFileSync(file, 'fixture');
  const hash = createHash('sha256').update('fixture').digest('hex');
  const install = () => spawnSync('/bin/sh', [script, '2147483647', file, hash, '1', 'feed'], {
    env:{ TEST_RESOURCES:resources }, encoding:'utf8', timeout:5000,
  });
  return { resources, install, prompt:path.join(resources, 'prompt') };
}

test('a reopened DEB app prevents the detached helper from reaching authorization', { skip:process.platform !== 'linux' }, t => {
  const { resources, install, prompt } = deb(t);
  fs.writeFileSync(prompt, 'cat >/dev/null; echo authorized');
  const fd = fs.openSync(resources, 'r');
  try {
    assert.equal(spawnSync('/usr/bin/flock', ['-sn', '0'], { stdio:[fd, 'ignore', 'ignore'] }).status, 0);
    const blocked = install();
    assert.equal(blocked.stdout, '');
    assert.equal(blocked.status, 1, blocked.stderr);
  } finally { fs.closeSync(fd); }
  assert.equal(install().stdout, 'authorized\n');
});

test('the DEB shell excludes startup through authorization even when pkexec closes inherited descriptors', { skip:process.platform !== 'linux' }, t => {
  const { resources, install, prompt } = deb(t);
  const root = path.dirname(resources);
  // Relocate the fixed install path only in this disposable copy.
  const module = path.join(root, 'lease.cjs');
  fs.writeFileSync(module, fs.readFileSync(require.resolve('../electron/update-lease.cjs'), 'utf8')
    .replaceAll('/opt/Devtonic', root));
  const probe = path.join(root, 'reopen.cjs');
  fs.writeFileSync(probe, `const { acquireUpdateLease } = require('./lease.cjs');
    const location = {
      platform:'linux', execPath:__dirname + '/devtonic', resourcesPath:__dirname + '/resources',
    };
    const ok = acquireUpdateLease({ isPackaged:true }, location);
    if (ok) {
      const assert = require('node:assert/strict');
      const { spawnSync } = require('node:child_process');
      // Shared leases coexist and outlive the flock subprocess.
      assert.equal(acquireUpdateLease({ isPackaged:true }, location), true);
      assert.equal(spawnSync('/usr/bin/flock', ['-xn', location.resourcesPath, 'true']).status, 1);
    }
    console.log(ok ? 'started' : 'busy');`);
  fs.writeFileSync(prompt, `exec 9<&-
    cat >/dev/null
    exec "${process.execPath}" "$TEST_RESOURCES/../reopen.cjs"`);
  const active = install();
  assert.equal(active.status, 0, active.stderr);
  assert.equal(active.stdout, 'busy\n');
  assert.equal(spawnSync(process.execPath, [probe], { encoding:'utf8' }).stdout, 'started\n');
  assert.equal(spawnSync('/usr/bin/flock', ['-xn', resources, 'true']).status, 0, 'released on process exit');
});

test('development and unrelated packages need no helper', () => {
  const { acquireUpdateLease } = require('../electron/update-lease.cjs');
  const installed = { platform:'linux', resourcesPath:'/opt/Devtonic/resources', execPath:'/opt/Devtonic/devtonic' };
  assert.equal(acquireUpdateLease({ isPackaged:false }, installed), true);
  for (const where of [
    { platform:'linux', resourcesPath:'/other/resources', execPath:'/other/devtonic' },
    { platform:'win32' },
  ]) assert.equal(acquireUpdateLease({ isPackaged:true }, where), true);
});

test('Mac startup uses the physical Applications path like the installer, not a launch alias', { skip:process.platform === 'win32' }, t => {
  const { acquireUpdateLease } = require('../electron/update-lease.cjs');
  const root = scratch(t);
  const open = dir => acquireUpdateLease({ isPackaged:true }, {
    platform:'darwin', resourcesPath:path.join(dir, 'Contents/Resources'), execPath:path.join(dir, 'Contents/MacOS/Devtonic'),
  });
  const installed = path.join(root, 'Applications/Devtonic.app'), copy = path.join(root, 'Downloads/Devtonic.app');
  fs.mkdirSync(path.join(installed, 'Contents/Resources'), { recursive:true });
  fs.mkdirSync(path.join(copy, 'Contents/Resources'), { recursive:true });
  assert.equal(open(copy), true);
  const alias = path.join(root, 'Devtonic.app');
  fs.symlinkSync(installed, alias);
  assert.equal(open(alias), false, 'a symlink must not bypass the installed lease');
});

test('Mac startup rejects a missing helper or a lease on a superseded bundle', { skip:process.platform === 'win32' }, t => {
  const { acquireUpdateLease } = require('../electron/update-lease.cjs');
  const contents = path.join(scratch(t), 'Applications/Devtonic.app/Contents');
  const resourcesPath = path.join(contents, 'Resources');
  const open = () => acquireUpdateLease({ isPackaged:true }, {
    platform:'darwin', resourcesPath, execPath:path.join(contents, 'MacOS/Devtonic'),
  });
  fs.mkdirSync(resourcesPath, { recursive:true });
  fs.writeFileSync(path.join(contents, 'Info.plist'), 'old');
  assert.equal(open(), false);
  fs.writeFileSync(path.join(resourcesPath, 'install-update-mac'), `#!/bin/sh
    cd "$(dirname "$0")/.." || exit 1
    mv Info.plist old && printf new >Info.plist`, { mode:0o700 });
  assert.equal(open(), false);
  assert.equal(fs.readFileSync(path.join(contents, 'Info.plist'), 'utf8'), 'new');
});

test('Mac leases exclude competing readers and swaps across the bundle exchange', { skip:!['darwin', 'linux'].includes(process.platform) }, t => {
  const root = scratch(t), app = path.join(root, 'Devtonic.app'), next = path.join(root, 'new.app');
  const helper = path.join(root, 'install-update-mac');
  // On Linux exercise the same helper with the equivalent atomic exchange syscall.
  const flags = process.platform === 'darwin' ? [] : ['-D_GNU_SOURCE', '-DRENAME_SWAP=RENAME_EXCHANGE',
    '-Drenamex_np(a,b,f)=renameat2(AT_FDCWD,a,AT_FDCWD,b,f)'];
  const build = spawnSync('cc', [...flags, path.join(__dirname, '../build/install-update-mac.c'), '-o', helper],
    { encoding:'utf8', env:{ ...process.env, TMPDIR:root } });
  assert.equal(build.status, 0, build.stderr);
  function pin(dir) {
    fs.mkdirSync(path.join(dir, 'Contents'), { recursive:true });
    const file = path.join(dir, 'Contents/Info.plist');
    fs.writeFileSync(file, dir);
    return fs.openSync(file, 'r');
  }
  const current = pin(app), staged = pin(next), live = path.join(app, 'Contents/Info.plist');
  const run = (fd, ...args) => spawnSync(helper, args, { stdio:[fd, 'ignore', 'ignore'], timeout:3000 }).status;
  try {
    const reader = fs.openSync(live, 'r');
    try {
      assert.equal(run(reader, '--shared'), 0);
      assert.equal(run(current, '--exclusive'), 1);
      assert.equal(run(current, app, next), 1);
    } finally { fs.closeSync(reader); }
    assert.equal(run(current, '--exclusive'), 0);
    assert.equal(run(staged, '--exclusive'), 0);
    assert.equal(run(current, app, next), 0);
    assert.equal(fs.readFileSync(live, 'utf8'), next);
    assert.equal(run(current, app, next), 1, 'superseded pin');
    const reopened = fs.openSync(live, 'r');
    try { assert.equal(run(reopened, '--shared'), 1); }
    finally { fs.closeSync(reopened); }
  } finally { fs.closeSync(current); fs.closeSync(staged); }
});

test('main exits before opening a workspace or registering an update handoff on contention', () => {
  const file = require.resolve('../electron/main.cjs');
  const boot = compileFunction(fs.readFileSync(file, 'utf8'), ['require', '__dirname']);
  const local = createRequire(file), calls = [];
  const app = { isPackaged:true, exit:code => calls.push(code), requestSingleInstanceLock:() => assert.fail('startup continued') };
  const modules = { electron:{ app, dialog:{ showErrorBox() {} }, ipcMain:{ handle() {} } },
    './update-lease.cjs':{ acquireUpdateLease:() => false }, './runtime.cjs':{ registerRuntime() {} },
    './git-review.cjs':{ createReviews() {} } };
  boot(name => modules[name] || local(name), path.dirname(file));
  assert.deepEqual(calls, [1]);
});
