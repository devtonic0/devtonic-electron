const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash, generateKeyPairSync, sign } = require('node:crypto');
const { EventEmitter } = require('node:events');
const { createRequire } = require('node:module');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { compileFunction } = require('node:vm');

const repo = 'devtonic0/devtonic-electron';
const releases = `https://github.com/${repo}/releases`;
const feed = `${releases}/latest/download/update.json`;
const current = '1.1.4', version = '1.1.10';
const filename = `Devtonic-${version}-Linux-amd64.deb`;
const assetURL = `${releases}/download/v${version}/${filename}`;
const bytes = Buffer.from('update fixture');
const sha256 = createHash('sha256').update(bytes).digest('hex');
const asset = { sha256, size: bytes.length };
const payload = { schema:1, repo, version, commit:'a'.repeat(40), assets:{ [filename]:asset } };
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const key = publicKey.export({ format:'der', type:'spki' }).toString('base64');
function signed(data = payload) {
  const raw = Buffer.from(JSON.stringify(data, null, 2));
  return { payload:raw.toString('base64'), signature:sign(null, raw, privateKey).toString('base64') };
}
const envelope = signed();
const redirect = location => new Response(null, { status:302, headers:{ location } });
function profile(t) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'devtonic-updates-'));
  t.after(() => fs.rmSync(dir, { recursive:true, force:true }));
  return dir;
}
function setup(t, { dir = profile(t), installed = true, build = current, manifest = envelope,
  request = url => url === feed ? Response.json(manifest) : new Response(bytes),
  timeout = () => new AbortController().signal, ...options } = {}) {
  const calls = [], installs = [];
  const clock = { setInterval(fn, delay) { clock.tick = fn; clock.delay = delay; }, clearInterval() { clock.tick = null; }, timeout };
  const app = { isPackaged:installed, getVersion:() => build, getPath:() => dir };
  const updater = require('../electron/updates.cjs').createUpdates(app, {
    platform:'linux', arch:'x64', appImage:false, publicKey:key, timers:clock,
    fetch(url, init) { calls.push({ url, init }); return request(url, init); },
    handoff:info => installs.push(info), ...options,
  });
  const status = () => updater.action('status');
  const wait = async () => {
    await t.waitFor(() => assert.ok(!['checking', 'downloading'].includes(status().phase)), { interval:1 });
    return status();
  };
  return { ...updater, status, wait, calls, installs, clock, dir, file:path.join(dir, 'updates', filename) };
}

test('startup follows only release redirects, streams progress and hands off exactly once on quit', async t => {
  const tagged = `${releases}/download/v${version}/update.json`;
  const cdn = 'https://release-assets.githubusercontent.com/download?fixture=1';
  const objects = 'https://objects.githubusercontent.com/release';
  let stream;
  const u = setup(t, { request(url) {
    if (url === feed) return redirect(tagged);
    if (url === tagged) return redirect(objects);
    if (url === objects) return Response.json(envelope);
    if (url === assetURL) return redirect(cdn);
    if (url === cdn) return new Response(new ReadableStream({ start(c) { stream = c; c.enqueue(bytes.subarray(0, 4)); } }));
  } });
  assert.equal(u.status().phase, 'checking');
  u.action('check');
  await t.waitFor(() => assert.ok(u.status().progress > 0), { interval:1 });
  assert.equal(u.status().phase, 'downloading');
  assert.ok(u.status().progress < 100);
  assert.ok(!fs.existsSync(u.file));
  stream.enqueue(bytes.subarray(4)); stream.close();
  const status = await u.wait();
  assert.deepEqual(status, { current, version, enabled:true, phase:'ready', message:status.message, progress:100 });
  assert.match(status.message, /quit/i);
  status.enabled = false;
  assert.equal(u.status().enabled, true);
  assert.deepEqual(u.calls.map(c => c.url), [feed, tagged, objects, assetURL, cdn]);
  for (const { init } of u.calls) {
    assert.equal(init.redirect, 'manual');
    assert.equal(init.credentials, 'omit');
    assert.ok(init.signal instanceof AbortSignal);
    assert.doesNotMatch(JSON.stringify(init.headers || {}), /cookie|authorization/i);
  }
  assert.deepEqual(fs.readFileSync(u.file), bytes);
  if (process.platform !== 'win32') {
    for (const file of [u.file, path.dirname(u.file)]) assert.equal(fs.statSync(file).mode & 0o077, 0);
  }
  assert.deepEqual(u.installs, []);
  u.quit(); u.quit();
  assert.deepEqual(u.installs, [{ file:u.file, sha256, version, current, feed:Buffer.from(JSON.stringify(envelope)).toString('base64') }]);
  assert.equal(u.clock.tick, null);
});

test('only packaged, supported targets check on startup and every six hours', async t => {
  for (const options of [{ installed:false }, { platform:'freebsd' }, { arch:'arm64' }, { platform:'win32', arch:'ia32' },
    { platform:'darwin', arch:'arm' }, { build:'1.1.4-dev' }]) {
    const u = setup(t, options);
    for (const action of ['status','check','enable','disable']) assert.equal(u.action(action).phase, 'unsupported');
    assert.equal(u.calls.length, 0);
    assert.ok(!u.clock.tick);
    assert.deepEqual(fs.readdirSync(u.dir), []);
  }
  const u = setup(t, { build:version });
  assert.equal((await u.wait()).phase, 'current');
  assert.equal(u.status().version, '');
  assert.equal(u.clock.delay, 6 * 60 * 60 * 1000);
  u.clock.tick(); await u.wait();
  assert.deepEqual(u.calls.map(c => c.url), [feed, feed]);
  u.quit(); assert.deepEqual(u.installs, []);
});

test('uses exact signed AppImage, Windows and macOS names and never a supplied URL', async t => {
  for (const [platform, arch, suffix] of [['linux','x64','Linux-x86_64.AppImage'], ['win32','x64','Windows-x64-Setup.exe'],
    ['darwin','x64','macOS-x64.dmg'], ['darwin','arm64','macOS-arm64.dmg']]) {
    const name = `Devtonic-${version}-${suffix}`;
    const manifest = signed({ ...payload, assets:{ ...payload.assets, [name]:{ ...asset, url:'https://invalid.example/' } } });
    const u = setup(t, { platform, arch, appImage:platform === 'linux', manifest });
    assert.equal((await u.wait()).phase, 'ready');
    assert.deepEqual(u.calls.map(c => c.url), [feed, `${releases}/download/v${version}/${name}`]);
  }
});

test('rejects unsigned, malformed, cross-app, incompatible and non-newer offers before downloading', async t => {
  const bad = [null, payload, { ...envelope, signature:'' }, { ...envelope, payload:envelope.payload + '!' },
    { ...envelope, signature:envelope.signature + '\n' }, { ...envelope, payload:signed({ ...payload, commit:'b'.repeat(40) }).payload },
    ...[{ schema:'1' }, { repo:repo + '-fork' }, { commit:'A'.repeat(40) }, { commit:'a'.repeat(39) }, { assets:{} },
      { assets:{ [`Devtonic-${version}-Windows-x64-Setup.exe`]:asset } }, { assets:{ ['../' + filename]:asset } },
      ...['1.1.03','1.1.4-rc1','1.2','v1.1.5','1.1.5/..','2.0.9007199254740992', [version]].map(version => ({ version })),
      ...[{ size:0 }, { size:2.5 }, { size:'5' }, { size:512 * 1024 * 1024 + 1 }, { sha256:sha256.toUpperCase() },
        { sha256:[sha256] }].map(change => ({ assets:{ [filename]:{ ...asset, ...change } } })),
    ].map(change => signed({ ...payload, ...change }))];
  for (const options of [{ publicKey:undefined }, { build:'1.1.11' }, ...bad.map(manifest => ({ manifest }))]) {
    const u = setup(t, options);
    assert.equal((await u.wait()).phase, 'error');
    assert.equal(u.calls.length, 1);
    assert.equal(u.status().version, '');
    u.quit(); assert.deepEqual(u.installs, []);
  }
});

test('bounds redirects, response sizes and request time, without leaking error details', async t => {
  for (const target of [feed, `http://github.com/${repo}/releases/download/v${version}/update.json`,
    'https://github.com/other/project/releases/download/v2.0.0/update.json', 'https://github.com/devtonic0/devtonic-electron.evil/',
    'https://release-assets.githubusercontent.com.evil.test/a', 'https://user@objects.githubusercontent.com/file',
    'https://objects.githubusercontent.com:8443/file', 'file:///updates']) {
    const u = setup(t, { request:() => redirect(target) });
    assert.equal((await u.wait()).phase, 'error');
    assert.ok(u.calls.length <= (target === feed ? 6 : 1));
  }
  const deadline = new AbortController();
  const stalled = setup(t, { timeout:() => deadline.signal, request:(_, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(Error('PRIVATE diagnostic')));
  }) });
  deadline.abort();
  assert.equal((await stalled.wait()).phase, 'error');
  assert.doesNotMatch(JSON.stringify(stalled.status()), /PRIVATE/);
  const huge = setup(t, { request:() => new Response(JSON.stringify(envelope) + ' '.repeat(1024 * 1024)) });
  assert.equal((await huge.wait()).phase, 'error');
  assert.equal(huge.calls.length, 1);
});

test('a tagged feed redirect must match the signed release, even on a subsequent check', async t => {
  let changed = false;
  const u = setup(t, { request(url) {
    if (url === assetURL) return new Response(bytes);
    if (changed && url === feed) return redirect(`${releases}/download/v1.1.9/update.json`);
    return Response.json(envelope);
  } });
  assert.equal((await u.wait()).phase, 'ready');
  changed = true;
  u.clock.tick();
  assert.equal((await u.wait()).phase, 'error');
  u.quit(); assert.deepEqual(u.installs, []);
});

test('bad status, unsafe asset redirect, short, oversized and corrupt streams leave nothing installable', async t => {
  for (const response of [new Response(bytes, { status:206 }), redirect('https://evil.test/file'),
    new Response(bytes, { headers:{ 'content-length':'900000000' } }), new Response(bytes.subarray(1)),
    new Response(Buffer.concat([bytes, bytes])), new Response(Buffer.alloc(bytes.length))]) {
    const u = setup(t, { request:url => url === feed ? Response.json(envelope) : response });
    assert.equal((await u.wait()).phase, 'error');
    assert.equal(u.calls.length, 2);
    assert.deepEqual(fs.readdirSync(path.dirname(u.file)), []);
    u.quit(); assert.deepEqual(u.installs, []);
  }
});

test('opt-out aborts a download, persists across launches, and manual ready is not an install', async t => {
  let signal;
  const u = setup(t, { request(url, init) {
    if (url === feed) return Response.json(envelope);
    signal = init.signal;
    return new Response(new ReadableStream({ start(c) {
      c.enqueue(bytes.subarray(0, 4));
      signal.addEventListener('abort', () => c.error(Error('cancelled')));
    } }));
  } });
  await t.waitFor(() => assert.ok(u.status().progress > 0), { interval:1 });
  assert.equal(u.action('disable').enabled, false);
  assert.ok(signal.aborted);
  await t.waitFor(() => assert.deepEqual(fs.readdirSync(path.dirname(u.file)), ['disabled']), { interval:1 });
  u.clock.tick?.(); u.quit();
  assert.equal(u.calls.length, 2);
  const manual = setup(t, { dir:u.dir });
  assert.equal(manual.status().enabled, false);
  assert.equal(manual.calls.length, 0);
  assert.equal(manual.action('check').phase, 'checking');
  assert.equal((await manual.wait()).phase, 'ready');
  assert.match(manual.status().message, /enable.*install/i);
  manual.quit(); assert.deepEqual(manual.installs, []);
  const enabled = setup(t, { dir:u.dir });
  assert.equal(enabled.action('enable').phase, 'checking');
  assert.equal((await enabled.wait()).phase, 'ready');
  assert.deepEqual(enabled.calls.map(c => c.url), [feed]);
  assert.match(enabled.action('disable').message, /enable.*install/i);
  enabled.quit();
  assert.deepEqual(enabled.installs, []);
});

test('first launch creates private storage and later releases prune only obsolete installers', async t => {
  const dir = path.join(profile(t), 'Devtonic');
  const u = setup(t, { dir });
  assert.equal((await u.wait()).phase, 'ready');
  u.quit();
  const other = path.join(path.dirname(u.file), 'Devtonic-1.0.0-Linux-amd64.deb.notes');
  fs.writeFileSync(other, 'keep');
  const upgraded = setup(t, { dir, build:version });
  assert.equal((await upgraded.wait()).phase, 'current');
  assert.ok(!fs.existsSync(u.file));
  assert.equal(fs.readFileSync(other, 'utf8'), 'keep');
});

test('a replacement at the temporary path is neither promoted nor removed', { skip:process.platform === 'win32' }, async t => {
  const dir = profile(t), cache = path.join(dir, 'updates');
  let tmp;
  const u = setup(t, { dir, request(url) {
    if (url === feed) return Response.json(envelope);
    tmp = path.join(cache, fs.readdirSync(cache).find(name => name.endsWith('.part')));
    fs.unlinkSync(tmp);
    fs.writeFileSync(tmp, Buffer.alloc(bytes.length), { mode:0o600 });
    return new Response(bytes);
  } });
  assert.equal((await u.wait()).phase, 'error');
  assert.ok(!fs.existsSync(u.file) && fs.existsSync(tmp));
  u.quit(); assert.deepEqual(u.installs, []);
});

test('a transient outage does not discard a verified installer already waiting for quit', async t => {
  let offline = false;
  const u = setup(t, {request(url) {
    if (offline) return new Response('', {status:503});
    return url === feed ? Response.json(envelope) : new Response(bytes);
  }});
  await u.wait();
  offline = true;
  u.clock.tick();
  assert.equal((await u.wait()).phase, 'ready');
  u.quit();
  assert.equal(u.installs.length, 1);
});

test('rechecks cached bytes on startup and again at quit, including same-size tampering', async t => {
  const u = setup(t);
  await u.wait();
  fs.writeFileSync(u.file, Buffer.alloc(bytes.length));
  u.quit(); assert.deepEqual(u.installs, []);
  const retry = setup(t, { dir:u.dir });
  assert.equal((await retry.wait()).phase, 'ready');
  assert.deepEqual(retry.calls.map(c => c.url), [feed, assetURL]);
  retry.quit(); assert.equal(retry.installs.length, 1);
});

test('never follows a cache or installer symlink, even when swapped after verification', { skip:process.platform === 'win32' }, async t => {
  const dir = profile(t), other = profile(t);
  const cache = path.join(dir, 'updates'), outside = path.join(other, filename);
  fs.writeFileSync(outside, bytes, { mode:0o600 });
  fs.symlinkSync(other, cache);
  const linked = setup(t, { dir });
  assert.equal((await linked.wait()).phase, 'error');
  linked.quit(); assert.deepEqual(linked.installs, []);
  fs.unlinkSync(cache);
  const u = setup(t, { dir });
  await u.wait();
  fs.unlinkSync(u.file); fs.symlinkSync(outside, u.file);
  u.quit(); assert.deepEqual(u.installs, []);
  const retry = setup(t, { dir });
  assert.equal((await retry.wait()).phase, 'error');
  retry.quit(); assert.deepEqual(retry.installs, []);
  assert.deepEqual(fs.readFileSync(outside), bytes);
});

test('an unsuccessful handoff requires an explicit retry, not a new prompt on every quit', async t => {
  const dir = profile(t);
  const first = setup(t, {dir});
  await first.wait();
  first.quit();
  assert.equal(first.installs.length, 1);
  const second = setup(t, {dir});
  assert.equal((await second.wait()).phase, 'error');
  assert.match(second.status().message, /Check now/);
  second.clock.tick();
  await second.wait();
  second.quit();
  assert.equal(second.installs.length, 0);
  const third = setup(t, {dir});
  await third.wait();
  third.action('check');
  assert.equal((await third.wait()).phase, 'ready');
  third.quit();
  assert.equal(third.installs.length, 1);
  const upgraded = setup(t, {dir, build:version});
  assert.equal((await upgraded.wait()).phase, 'current');
  assert.deepEqual(fs.readdirSync(path.join(dir, 'updates')), []);
  upgraded.quit();
});

test('main only accepts a single action from the local main frame and skips handoff on restart', async () => {
  const file = require.resolve('../electron/main.cjs');
  const boot = compileFunction(fs.readFileSync(file, 'utf8'), ['require', '__dirname']);
  const local = createRequire(file);
  for (const restart of [false, true]) {
    let quits = 0, relaunches = 0;
    const app = Object.assign(new EventEmitter(), { requestSingleInstanceLock:() => true, whenReady:() => Promise.resolve(),
      relaunch() { relaunches++; }, quit() { app.emit('will-quit'); }, exit() { app.quit(); } });
    const handlers = {}, ipcMain = { handle(name, fn) { handlers[name] = fn; } };
    const sender = Object.assign(new EventEmitter(), { mainFrame:{}, setWindowOpenHandler() {} });
    class BrowserWindow extends EventEmitter {
      webContents = sender;
      loadFile(file) { sender.mainFrame.url = pathToFileURL(file).href; }
    }
    const modules = { electron:{ app, ipcMain, BrowserWindow }, './runtime.cjs':{ registerRuntime() {} },
      './git-review.cjs':{ createReviews() {} }, './updates.cjs':{ createUpdates:() => ({ action:a => a, quit() { quits++; } }) } };
    boot(name => modules[name] || local(name), path.dirname(file));
    await app.whenReady();
    const event = { sender, senderFrame:sender.mainFrame }, handle = handlers['app-updates'];
    assert.equal(typeof handle, 'function');
    assert.equal(handle(event, 'check'), 'check');
    assert.equal(handle({ ...event, sender:{} }, 'disable'), null);
    assert.equal(handle({ ...event, senderFrame:{} }, 'disable'), null);
    assert.equal(handle(event, 'check', 'other'), null);
    assert.equal(handle(event, { action:'check' }), null);
    assert.equal(handle(event, 'install'), null);
    const url = sender.mainFrame.url;
    sender.mainFrame.url = 'https://example.org/';
    assert.equal(handle(event, 'disable'), null);
    sender.mainFrame.url = url;
    assert.equal(quits, 0);
    if (restart) handlers['app-restart'](event);
    else app.emit('window-all-closed');
    assert.equal(relaunches, restart ? 1 : 0);
    assert.equal(quits, restart ? 0 : 1);
  }
});
