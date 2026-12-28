const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

// Electron's single-instance lock is per profile. The installer replaces a
// machine-wide installation, so even profiles with updates disabled participate.
function acquireUpdateLease(app, { platform, resourcesPath, execPath } = process) {
  if (!app.isPackaged || !['linux', 'darwin'].includes(platform)) return true;
  const mac = platform === 'darwin';
  let fd, acquired = false;
  try {
    if (mac) {
      // Match the shell's physical (pwd -P) installation, including launch aliases.
      if (!path.isAbsolute(resourcesPath) || execPath !== path.join(resourcesPath, '../MacOS/Devtonic')) return true;
      resourcesPath = fs.realpathSync(resourcesPath);
      if (!resourcesPath.endsWith('/Applications/Devtonic.app/Contents/Resources')) return true;
    } else if (resourcesPath !== '/opt/Devtonic/resources' || execPath !== '/opt/Devtonic/devtonic') return true;

    const target = mac ? path.join(resourcesPath, '../Info.plist') : resourcesPath;
    const helper = mac ? path.join(resourcesPath, 'install-update-mac') : '/usr/bin/flock';
    if (mac && !fs.lstatSync(helper).isFile()) return false;
    fd = fs.openSync(target, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW |
      (mac ? fs.constants.O_NONBLOCK : fs.constants.O_DIRECTORY));
    const pinned = fs.fstatSync(fd, { bigint:true });
    if (mac && !pinned.isFile()) return false;
    // flock follows the open file description shared with the short-lived
    // child. Keep our copy until process exit, including the will-quit handoff.
    const result = spawnSync(helper, mac ? ['--shared'] : ['-sn', '0'], {
      stdio:[fd, 'ignore', 'ignore'], timeout:5000, env:{ PATH:'/usr/bin:/bin' },
    });
    if (result.status !== 0) return false;
    // The bundle may have been exchanged between open and flock.
    const live = fs.lstatSync(target, { bigint:true });
    acquired = live.dev === pinned.dev && live.ino === pinned.ino;
    return acquired;
  } catch { return false; }
  finally { if (!acquired && fd !== undefined) fs.closeSync(fd); }
}

module.exports = { acquireUpdateLease };
