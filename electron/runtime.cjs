const { interruptChat } = require('./chat-interrupt.cjs');
const { createHash } = require('node:crypto');
const { spawn } = require('node:child_process');
const { existsSync, statSync, accessSync, constants } = require('node:fs');
const { mkdtemp, writeFile, rm } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

// Hermes Agent v1.1.1: pin both the bootstrap script and the source it checks out.
const revision = '4f19896848cf7d09d934ec99c12f1c2e6c7de6ec';
function installSpec(platform) {
  if (!['linux', 'darwin', 'win32'].includes(platform)) throw Error('Unsupported operating system');
  const win = platform === 'win32';
  const name = win ? 'install.ps1' : 'install.sh';
  return { name, revision, url: `https://raw.githubusercontent.com/NousResearch/hermes-agent/${revision}/scripts/${name}`,
    sha256: win ? '7fb084a41f4cae4cbe215204815178b5ebac12482643c7105d1bc43c1439bcec'
      : '4ce214a9ab9b862c1c950f2fa7fc5cb7d8da4e62fae82e3f775e82ce8ed0265c',
    command: win ? 'powershell.exe' : '/bin/bash',
    // A pwsh parent (including Actions) can leave Windows PowerShell 5.1
    // unable to load Get-FileHash. Let it rebuild its own module search path.
    env: parent => win ? Object.fromEntries(Object.entries(parent).filter(([key]) => key.toLowerCase() !== 'psmodulepath')) : parent,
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
async function probe(timeout = 25000) {
  const { cli } = await resolveRuntime();
  try {
    await run(cli, ['--version'], { timeout });
    return true;
  } catch { return false; }
}
function run(command, args, { env, timeout } = {}) {
  return new Promise((resolve, reject) => {
    // No interactive input, and no installer or CLI output in the renderer or logs.
    const child = spawn(command, args, { cwd: os.homedir(), windowsHide: true, stdio: 'ignore', env, timeout, killSignal: 'SIGKILL' });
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
    await run(spec.command, spec.args(file), { env: spec.env(process.env) });
    notify('Checking the installed launcher…');
    // On a fresh source install, v1.1.1's --version synchronously checks GitHub
    // for updates (two API requests and up to 60s for git ls-remote).
    if (!(await probe(90000))) throw Error('Could not verify the Hermes launcher. Check the installation before continuing.');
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
module.exports = { installSpec, verifiedDownload, installRuntime, registerRuntime, resolveRuntime, probe, run };
