const { interruptChat } = require('./chat-interrupt.cjs');
const { createHash } = require('node:crypto');
const { execFile, spawn } = require('node:child_process');
const { existsSync, statSync, accessSync, constants } = require('node:fs');
const { mkdtemp, writeFile, rm } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');

// Hermes Agent v1.1.1: pin both the bootstrap script and the source it checks out.
const revision = '4f19896848cf7d09d934ec99c12f1c2e6c7de6ec';
function installSpec(platform) {
  if (!['linux', 'darwin', 'win32'].includes(platform)) throw Error('Unsupported operating system');
  const win = platform === 'win32';
  const name = win ? 'install.ps1' : 'install.sh';
  return { name, url: `https://raw.githubusercontent.com/NousResearch/hermes-agent/${revision}/scripts/${name}`,
    sha256: win ? '7fb084a41f4cae4cbe215204815178b5ebac12482643c7105d1bc43c1439bcec'
      : '4ce214a9ab9b862c1c950f2fa7fc5cb7d8da4e62fae82e3f775e82ce8ed0265c',
    command: win ? 'powershell.exe' : '/bin/bash',
    args: file => win
      ? ['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',file,'-NonInteractive','-Commit',revision,'-SkipBrowser','-SkipComputerUse','-NoGatewayService']
      : [file,'--non-interactive','--commit',revision,'--skip-browser','--skip-computer-use','--no-gateway-service'],
  };
}

async function verifiedDownload(spec, request) {
  const response = await request(spec.url, { redirect: 'error', signal: AbortSignal.timeout(45000) });
  if (!response.ok) throw Error(`Installer download failed (HTTP ${response.status}).`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (createHash('sha256').update(bytes).digest('hex') !== spec.sha256) throw Error('Installer integrity check failed. No script was run.');
  return bytes;
}

async function resolveRuntime() {
  const { runtimePaths } = await import('../src/runtime-paths.mjs');
  return runtimePaths({ platform: process.platform, home: os.homedir(), env: process.env, path,
    available(file) { try { accessSync(file, constants.X_OK); return statSync(file).isFile(); } catch { return false; } },
  });
}
async function probe() {
  const { cli } = await resolveRuntime();
  try {
    await promisify(execFile)(cli, ['--version'], { timeout: 25000, windowsHide: true, cwd: os.homedir() });
    return true;
  } catch { return false; }
}
function run(command, args) {
  return new Promise((resolve, reject) => {
    // Installer logs can include local paths, URLs and environment diagnostics.
    // Do not pass them to the renderer or retain them in chat history.
    const child = spawn(command, args, { cwd: os.homedir(), windowsHide: true, stdio: 'ignore' });
    child.once('error', () => reject(Error('Could not start the system installer. Check PowerShell or Bash.')));
    child.once('close', code => code === 0 ? resolve() : reject(Error(`Hermes installer stopped (exit ${code}). Check Git, network connectivity and script permissions.`)));
  });
}
async function installRuntime({spec, notify, probe, run, fetch}) {
  if (await probe()) return;
  notify('Downloading the verified Hermes installer…');
  const bytes = await verifiedDownload(spec, fetch);
  const dir = await mkdtemp(path.join(os.tmpdir(), 'devtonic-setup-'));
  try {
    const file = path.join(dir, spec.name);
    await writeFile(file, bytes, { mode: 0o600, flag: 'wx' });
    notify('Installing Hermes, Python and runtime dependencies…');
    await run(spec.command, spec.args(file));
    notify('Checking the installed launcher…');
    if (!(await probe())) throw Error('Could not verify the Hermes launcher. Check the installation before continuing.');
  } finally { await rm(dir, { recursive: true, force: true }); }
}

function registerRuntime(ipcMain, getWindow) {
  let installing = false;
  ipcMain.handle('runtime', async (event, action, target) => {
    const main = getWindow()?.webContents;
    if (!main || event.sender !== main || event.senderFrame !== main.mainFrame) throw Error('Invalid setup window');
    const { home, cli } = await resolveRuntime();
    if (action === 'interrupt-chat') return interruptChat(cli, target);
    if (action === 'check') {
      const ready = await probe();
      const existing = existsSync(cli) || existsSync(path.join(home, 'hermes-agent'));
      return { ready, existing, cli, home };
    }
    if (action !== 'install' || installing) throw Error('Installer unavailable');
    if (existsSync(cli) || existsSync(path.join(home, 'hermes-agent'))) throw Error('An existing installation was found. Repair it before retrying.');
    installing = true;
    try {
      await installRuntime({ spec: installSpec(process.platform), probe, run, fetch,
        notify: text => { if (!main.isDestroyed()) main.send('runtime-progress', text); } });
    } finally { installing = false; }
  });
}
module.exports = { installSpec, verifiedDownload, installRuntime, registerRuntime, probe, run };
