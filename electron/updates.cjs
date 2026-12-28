const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID, verify } = require('node:crypto');

const repo = 'devtonic0/devtonic-electron';
const releases = `https://github.com/${repo}/releases`;
const feed = `${releases}/latest/download/update.json`;
const pinnedKey = 'MCowBQYDK2VwAyEAaCwQBg4AzV/Fo3wo6+lJuEYWB0XLswPdTW0NYbgTrdE=';
const maxAsset = 512 * 1024 * 1024;
const readFlags = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK;

class InvalidUpdate extends Error {}

function requireValid(condition) {
  if (!condition) throw new InvalidUpdate('Invalid update');
}

function target(platform, arch, appImage) {
  if (platform === 'linux' && arch === 'x64') return appImage ? 'Linux-x86_64.AppImage' : 'Linux-amd64.deb';
  if (platform === 'win32' && arch === 'x64') return 'Windows-x64-Setup.exe';
  if (platform === 'darwin' && ['arm64','x64'].includes(arch)) return `macOS-${arch}.dmg`;
}

function validVersion(value) {
  if (typeof value !== 'string' || !/^\d+\.\d+\.\d+$/.test(value)) return false;
  const parts = value.split('.').map(Number);
  return parts.every(Number.isSafeInteger) && parts.join('.') === value;
}
function compare(a, b) {
  const [x,y,z] = a.split('.').map(Number), [i,j,k] = b.split('.').map(Number);
  return x - i || y - j || z - k;
}

function base64(value) {
  requireValid(typeof value === 'string' && value.length);
  const bytes = Buffer.from(value, 'base64');
  requireValid(bytes.toString('base64') === value);
  return bytes;
}
function json(bytes) {
  return JSON.parse(new TextDecoder('utf-8', { fatal:true }).decode(bytes));
}
function offer(bytes, publicKey, current, suffix) {
  const envelope = json(bytes);
  const raw = base64(envelope.payload), signature = base64(envelope.signature);
  const key = { key:base64(publicKey), format:'der', type:'spki' };
  requireValid(signature.length === 64 && verify(null, raw, key, signature));
  const data = json(raw);
  const { version, commit, assets } = data;
  requireValid(data.schema === 1 && data.repo === repo && typeof commit === 'string' && /^[0-9a-f]{40}$/.test(commit));
  requireValid(validVersion(version) && compare(version, current) >= 0);
  const name = `Devtonic-${version}-${suffix}`;
  requireValid(Object.hasOwn(assets, name));
  const { size, sha256 } = assets[name];
  requireValid(Number.isSafeInteger(size) && size > 0 && size <= maxAsset &&
    typeof sha256 === 'string' && /^[0-9a-f]{64}$/.test(sha256));
  return { version, name, size, sha256 };
}

// GitHub resolves the latest feed to a versioned tag before redirecting to its asset CDN.
function redirect(location, url, source) {
  requireValid(location);
  const next = new URL(location, url);
  requireValid(next.protocol === 'https:' && !next.username && !next.password && !next.port && !next.hash);
  if (next.hostname === 'github.com') {
    const version = next.pathname.split('/').at(-2).slice(1);
    requireValid(next.href === source || (source === feed && validVersion(version) &&
      next.href === `${releases}/download/v${version}/update.json`));
  } else requireValid(['release-assets.githubusercontent.com','objects.githubusercontent.com'].includes(next.hostname));
  return next.href;
}

async function receive(request, source, limit, signal, write) {
  let url = source, release = source;
  for (let hops = 0; ; hops++) {
    signal.throwIfAborted();
    const response = await request(url, { signal, redirect:'manual', credentials:'omit', cache:'no-store',
      headers:{ 'Accept-Encoding':'identity' } });
    const { body, status, headers } = response;
    if (status !== 200) {
      await body?.cancel();
      if (status >= 500 || status === 429) throw Error('Service unavailable');
      requireValid(hops < 4 && [301,302,303,307,308].includes(status));
      url = redirect(headers.get('location'), url, release);
      if (url.startsWith(releases)) release = url;
      continue;
    }
    const length = headers.get('content-length');
    if (response.redirected || (length !== null && (!/^\d+$/.test(length) || Number(length) > limit))) {
      await body?.cancel();
      throw new InvalidUpdate('Invalid response');
    }
    let total = 0;
    for await (const chunk of body) {
      signal.throwIfAborted();
      total += chunk.length;
      requireValid(total <= limit);
      await write(chunk, total);
    }
    signal.throwIfAborted();
    requireValid(length === null || total === Number(length));
    return { total, release };
  }
}

function privatePath(stat) {
  return process.platform === 'win32' || (stat.uid === process.getuid() && !(stat.mode & 0o077));
}
function directory(dir) {
  const stat = fs.lstatSync(dir);
  requireValid(stat.isDirectory() && privatePath(stat) && !path.relative(dir, fs.realpathSync.native(dir)));
}
function entry(file) {
  directory(path.dirname(file));
  const stat = fs.lstatSync(file, { throwIfNoEntry:false });
  if (stat) requireValid(stat.isFile() && stat.nlink === 1 && privatePath(stat));
  return stat;
}
function sameFile(a, b) {
  return a && b && a.dev === b.dev && a.ino === b.ino;
}
function cache(userData) {
  requireValid(path.isAbsolute(userData));
  const base = fs.lstatSync(userData, { throwIfNoEntry:false }) ? userData : path.dirname(userData);
  requireValid(!path.relative(base, fs.realpathSync.native(base)));
  if (base !== userData) fs.mkdirSync(userData, { mode:0o700 });
  const dir = path.join(userData, 'updates');
  if (!fs.lstatSync(dir, { throwIfNoEntry:false })) fs.mkdirSync(dir, { mode:0o700 });
  return dir;
}
function prune(dir, suffix, version, startup = false) {
  directory(dir);
  for (const item of fs.readdirSync(dir, { withFileTypes:true })) {
    if (!item.isFile()) continue;
    const [,v,type] = /^Devtonic-([\d.]+)-(.+)$/.exec(item.name) || [];
    const obsolete = type === suffix && validVersion(v) && (compare(v, version) < 0 || (startup && v === version));
    const attempt = /^attempted-([\d.]+)$/.exec(item.name)?.[1];
    const resolved = validVersion(attempt) && compare(attempt, version) <= 0;
    if (obsolete || resolved || (startup && /^download-[0-9a-f-]{36}\.part$/.test(item.name))) {
      const file = path.join(dir, item.name);
      if (entry(file)) fs.unlinkSync(file);
    }
  }
}

async function cached({ file, size, sha256 }, signal) {
  const before = entry(file);
  if (before?.size !== size) return false;
  const hash = createHash('sha256');
  let total = 0;
  for await (const chunk of fs.createReadStream(file, { flags:readFlags, end:size - 1, signal })) {
    hash.update(chunk);
    total += chunk.length;
  }
  const after = entry(file);
  return sameFile(before, after) && before.ctimeMs === after.ctimeMs && total === size && hash.digest('hex') === sha256;
}

async function download(request, update, signal, progress) {
  const { file, version, name, size, sha256 } = update;
  const tmp = path.join(path.dirname(file), `download-${randomUUID()}.part`);
  const hash = createHash('sha256');
  signal.throwIfAborted();
  entry(file);
  const output = await fs.promises.open(tmp, 'wx', 0o600);
  let original;
  try {
    try {
      original = fs.fstatSync(output.fd);
      const { total } = await receive(request, `${releases}/download/v${version}/${name}`, size, signal, async (chunk, total) => {
        hash.update(chunk);
        await output.writeFile(chunk);
        signal.throwIfAborted();
        progress(Math.min(99, Math.floor(100 * total / size)));
      });
      requireValid(total === size && hash.digest('hex') === sha256);
    } finally { await output.close(); }
    signal.throwIfAborted();
    const complete = entry(tmp);
    requireValid(sameFile(original, complete) && complete.size === size);
    entry(file);
    fs.renameSync(tmp, file);
  } finally {
    if (sameFile(original, entry(tmp))) fs.unlinkSync(tmp);
  }
}

// will-quit cannot await I/O. Rehash only the selected file, in bounded blocks.
function verifiedAtQuit({ file, size, sha256 }) {
  if (entry(file)?.size !== size) return false;
  const fd = fs.openSync(file, readFlags);
  try {
    const before = fs.fstatSync(fd);
    requireValid(before.isFile() && before.size === size && before.nlink === 1 && privatePath(before));
    const hash = createHash('sha256'), buffer = Buffer.allocUnsafe(1024 * 1024);
    for (let left = size; left > 0;) {
      const n = fs.readSync(fd, buffer, 0, Math.min(left, buffer.length));
      requireValid(n > 0);
      hash.update(buffer.subarray(0, n));
      left -= n;
    }
    const after = entry(file);
    return sameFile(before, after) && after.size === size &&
      after.ctimeMs === before.ctimeMs && hash.digest('hex') === sha256;
  } finally { fs.closeSync(fd); }
}

function createUpdates(app, { platform = process.platform, arch = process.arch, appImage = !!process.env.APPIMAGE,
  fetch:request = globalThis.fetch, publicKey = pinnedKey, timers = { setInterval, clearInterval, timeout:AbortSignal.timeout },
  handoff } = {}) {
  if (!handoff) {
    const install = require('./update-install.cjs');
    const original = appImage ? install.captureImage(process.env.APPIMAGE) : null;
    handoff = info => install.handoff(info, undefined, undefined, original);
  }
  const current = app.getVersion(), suffix = target(platform, arch, appImage);
  const state = { current, version:'', enabled:false, phase:'idle', message:'Automatic updates are off.', progress:0 };
  let dir, disabled, timer, active, ready, stopped = false;
  function show(phase, message, version = '', progress = 0) {
    Object.assign(state, { phase, message, version, progress });
  }
  function showReady(version) {
    show('ready', state.enabled ? 'Ready to install when you quit.' : 'Enable automatic updates to install on quit.', version, 100);
  }
  async function check(signal, retry) {
    const chunks = [];
    const deadline = ms => AbortSignal.any([signal, timers.timeout(ms)]);
    const { release } = await receive(request, feed, 64 * 1024, deadline(30000), chunk => chunks.push(chunk));
    signal.throwIfAborted();
    const raw = Buffer.concat(chunks);
    let update;
    try { update = offer(raw, publicKey, current, suffix); }
    catch { throw new InvalidUpdate('Unauthenticated release'); }
    update.feed = raw.toString('base64');
    const { version } = update;
    requireValid(release === feed || release === `${releases}/download/v${version}/update.json`);
    if (version === current) {
      ready = null;
      return show('current', 'Devtonic is up to date.');
    }
    if (ready && ready.version !== version) ready = null;
    if (!retry && entry(path.join(dir, `attempted-${version}`))) {
      ready = null;
      return show('error', `Devtonic ${version} didn’t finish installing. Choose Check now to retry.`);
    }
    update.file = path.join(dir, update.name);
    show('downloading', `Downloading Devtonic ${version}…`, version);
    if (!await cached(update, signal)) {
      await download(request, update, deadline(15 * 60 * 1000), n => { state.progress = n; });
    }
    signal.throwIfAborted();
    prune(dir, suffix, version);
    if (state.enabled) ready = update;
    showReady(version);
  }
  function start(retry = false) {
    if (active || stopped) return;
    const controller = active = new AbortController();
    show('checking', 'Checking for updates…');
    check(controller.signal, retry).catch(error => {
      if (controller.signal.aborted) return;
      if (error instanceof InvalidUpdate) ready = null;
      if (ready) showReady(ready.version);
      else show('error', 'Could not check or verify the update. Try again later.');
    }).finally(() => { if (active === controller) active = null; });
  }
  function action(value) {
    if (!stopped && disabled) {
      if (value === 'check') start(true);
      if (value === 'enable' || value === 'disable') {
        active?.abort();
        active = ready = null;
        state.enabled = false;
        try {
          // An exclusive empty marker makes opting out atomic, independent of any project.
          const off = entry(disabled);
          if (value === 'disable') {
            if (!off) fs.writeFileSync(disabled, '', { flag:'wx', mode:0o600 });
            if (state.phase === 'ready') showReady(state.version);
            else show('idle', 'Automatic updates are off.');
          } else {
            if (off) fs.unlinkSync(disabled);
            state.enabled = true;
            start(true);
          }
        } catch { show('error', 'Updates paused for this session. Could not save this preference.'); }
      }
    }
    return { ...state };
  }
  function quit() {
    if (stopped) return;
    stopped = true;
    timers.clearInterval(timer);
    active?.abort();
    if (!state.enabled || !ready) return;
    try {
      if (!entry(disabled) && verifiedAtQuit(ready)) {
        const { file, sha256, version, feed } = ready;
        // The installer outlives us. If we launch the old version again, show
        // a retry instead of repeatedly prompting at every shutdown.
        fs.writeFileSync(path.join(dir, `attempted-${version}`), '', { flag:'wx', mode:0o600 });
        handoff({ file, sha256, version, current, feed });
      }
    } catch { /* A failed verification or OS handoff must never prevent quitting. */ }
  }

  if (!app.isPackaged || !suffix || !validVersion(current)) {
    show('unsupported', 'Updates require a supported installed build.');
  } else {
    try {
      dir = cache(app.getPath('userData'));
      prune(dir, suffix, current, true);
      disabled = path.join(dir, 'disabled');
      state.enabled = !entry(disabled);
      timer = timers.setInterval(() => { if (state.enabled) start(); }, 6 * 60 * 60 * 1000);
      timer?.unref();
      if (state.enabled) start();
    } catch { show('error', 'Update storage is unavailable.'); }
  }
  return { action, quit };
}

module.exports = { createUpdates };
