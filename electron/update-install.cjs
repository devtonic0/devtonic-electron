// The main process calls this only for a verified, newer release on normal quit.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

function matches(file, digest) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 512 * 1024 * 1024) return false;
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    return verifiedFile(fd, file, digest);
  } finally { fs.closeSync(fd); }
}

function verifiedFile(fd, file, digest) {
  const stat = fs.fstatSync(fd);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 512 * 1024 * 1024) return false;
  const hash = createHash('sha256');
  const chunk = Buffer.allocUnsafe(1024 * 1024);
  for (let offset = 0; offset < stat.size;) {
    const n = fs.readSync(fd, chunk, 0, Math.min(chunk.length, stat.size - offset), offset);
    if (!n) return false;
    hash.update(chunk.subarray(0, n));
    offset += n;
  }
  const named = fs.lstatSync(file);
  return named.dev === stat.dev && named.ino === stat.ino && named.size === stat.size &&
    named.ctimeMs === stat.ctimeMs && hash.digest('hex') === digest;
}

function safeDirectory(dir) {
  const uid = process.getuid();
  let privateTree = false;
  let current = '/';
  for (const part of dir.split('/').filter(Boolean)) {
    current = path.join(current, part);
    const { uid:owner, mode } = fs.lstatSync(current);
    if (owner !== uid && owner !== 0) return false;
    // A sticky ancestor (e.g. /tmp) protects an owned child. Don't stage
    // directly in a shared directory, even if it has the sticky bit.
    if ((mode & 0o022) && (current === dir || (!privateTree && !(mode & 0o1000)))) return false;
    if (!(mode & 0o011)) privateTree = true;
  }
  return current === dir;
}

function captureImage(image) {
  try {
    const { dev, ino, ctimeNs, size } = fs.lstatSync(image, { bigint: true });
    return `${dev}:${ino}:${ctimeNs}:${size}`;
  } catch { return null; }
}

function replaceImage({ file, sha256 }, { image, executable, appDir, original }) {
  // A normal DEB install may inherit another application's APPIMAGE variable.
  if (!original || captureImage(image) !== original || !appDir || !path.isAbsolute(appDir) || executable !== path.join(appDir, 'devtonic') ||
      !path.isAbsolute(image) || !image.endsWith('.AppImage') || fs.realpathSync(image) !== image) return false;
  const stat = fs.lstatSync(image);
  const dir = path.dirname(image);
  if (!stat.isFile() || stat.uid !== process.getuid() || stat.nlink !== 1 || !safeDirectory(dir)) return false;
  const header = Buffer.alloc(11);
  const fd = fs.openSync(image, 'r');
  try { fs.readSync(fd, header, 0, header.length, 0); } finally { fs.closeSync(fd); }
  if (header.readUInt32BE(0) !== 0x7f454c46 || header.readUIntBE(8, 3) !== 0x414902) return false;
  // Copy to the same filesystem first. Failed copies cannot damage the old app.
  const stage = fs.mkdtempSync(path.join(dir, '.devtonic-'));
  const next = path.join(stage, 'update');
  try {
    if (!matches(file, sha256)) return false;
    fs.copyFileSync(file, next, fs.constants.COPYFILE_EXCL);
    const fd = fs.openSync(next, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try {
      if (!verifiedFile(fd, next, sha256)) return false;
      fs.fchmodSync(fd, 0o755);
      fs.fsyncSync(fd);
      if (captureImage(image) !== original || !safeDirectory(dir)) return false;
      fs.renameSync(next, image);
      return true;
    } finally { fs.closeSync(fd); }
  } finally {
    fs.rmSync(next, { force: true });
    fs.rmdirSync(stage);
  }
}

function handoff(update, location = {
  resources: process.resourcesPath, executable: process.execPath, platform: process.platform,
  appDir: process.env.APPDIR, image: process.env.APPIMAGE, systemRoot: process.env.SystemRoot,
}, run = spawn, original = location.original) {
  try {
    const { file, sha256 } = update;
    const { platform, resources, systemRoot } = location;
    if (!path.isAbsolute(file) || !/^[a-f0-9]{64}$/.test(sha256)) return false;
    if (platform === 'linux' && location.image) return replaceImage(update, { ...location, original });
    if (platform === 'linux' && resources !== '/opt/Devtonic/resources') return false;
    if (!['linux', 'win32', 'darwin'].includes(platform) || !matches(file, sha256)) return false;
    const win = platform === 'win32';
    const exe = win ? path.win32.join(systemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe') : '/bin/sh';
    const args = win ? ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned',
      '-File', path.win32.join(resources, 'install-update.ps1')] : [path.join(resources, 'install-update.sh')];
    args.push(String(process.pid), file, sha256, update.current);
    if (platform === 'linux') args.push(update.feed);
    const keep = new Set(('HOME USER LOGNAME USERPROFILE HOMEDRIVE HOMEPATH USERNAME SYSTEMROOT SYSTEMDRIVE WINDIR ' +
      'COMSPEC PROGRAMDATA PROGRAMFILES PROGRAMFILES(X86) PROGRAMW6432 APPDATA LOCALAPPDATA TEMP TMP TMPDIR ' +
      'LANG LC_ALL DISPLAY WAYLAND_DISPLAY XAUTHORITY XDG_RUNTIME_DIR DBUS_SESSION_BUS_ADDRESS').split(' '));
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => keep.has(key.toUpperCase())));
    env.PATH = win ? `${systemRoot}\\System32;${systemRoot}` : '/usr/bin:/bin:/usr/sbin:/sbin';
    const child = run(exe, args, { detached: true, stdio: 'ignore', windowsHide: true, cwd: path.dirname(file), env });
    child.on('error', () => {}); // A blocked installer leaves the current app intact.
    child.unref();
    return true;
  } catch { return false; }
}

module.exports = { handoff, captureImage };
