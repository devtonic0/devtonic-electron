// The main process calls this only for a verified, newer release on normal quit.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

function matches(file, digest) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 512 * 1024 * 1024) return false;
  const hash = createHash('sha256');
  const chunk = Buffer.allocUnsafe(1024 * 1024);
  const fd = fs.openSync(file, 'r');
  try {
    let bytes;
    while ((bytes = fs.readSync(fd, chunk, 0, chunk.length, null))) hash.update(chunk.subarray(0, bytes));
    return hash.digest('hex') === digest;
  } finally { fs.closeSync(fd); }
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
  if (!stat.isFile() || stat.uid !== process.getuid() || stat.nlink !== 1) return false;
  const header = Buffer.alloc(11);
  const fd = fs.openSync(image, 'r');
  try { fs.readSync(fd, header, 0, header.length, 0); } finally { fs.closeSync(fd); }
  if (header.readUInt32BE(0) !== 0x7f454c46 || header.readUIntBE(8, 3) !== 0x414902) return false;
  // Copy to the same filesystem first. Failed copies cannot damage the old app.
  const next = path.join(path.dirname(image), `.devtonic-${randomUUID()}.tmp`);
  fs.copyFileSync(file, next, fs.constants.COPYFILE_EXCL);
  try {
    if (!matches(next, sha256)) return false;
    fs.chmodSync(next, 0o755);
    if (captureImage(image) !== original) return false;
    fs.renameSync(next, image);
    return true;
  } finally { fs.rmSync(next, { force: true }); }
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
    const env = { ...process.env };
    for (const key of Object.keys(env)) {
      if (/^(PSModulePath|BASH_ENV|ENV|NODE_OPTIONS|LD_PRELOAD|LD_LIBRARY_PATH|PERL5OPT|PERL5LIB)$/i.test(key)) delete env[key];
    }
    const child = run(exe, args, { detached: true, stdio: 'ignore', windowsHide: true, cwd: path.dirname(file), env });
    child.on('error', () => {}); // A blocked installer leaves the current app intact.
    child.unref();
    return true;
  } catch { return false; }
}

module.exports = { handoff, captureImage };
