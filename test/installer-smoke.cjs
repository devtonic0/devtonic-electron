// Deliberately not a *.test.*: this installs real software on a fresh hosted runner.
const { installRuntime, installSpec, probe, run } = require('../electron/runtime.cjs');
const { spawn, spawnSync } = require('node:child_process');
const { homedir } = require('node:os');
const { join } = require('node:path');

// Disposable branch diagnostic. Emit only fixed labels, never child output.
async function diagnoseWindows(command, args) {
  for (const host of [command, 'pwsh.exe']) {
    for (const windowsHide of [true, false]) {
      const check = spawnSync(host, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
        '$ErrorActionPreference="Stop"; [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)'],
      { cwd: homedir(), windowsHide, stdio: 'ignore', timeout: 10000 });
      console.log('Console encoding', host, 'hidden', windowsHide, 'exit', check.status);
    }
  }
  const markers = [
    ['git-start', /installing git/i], ['git-ready', /prerequisites ok/i], ['pinned-checkout', /checking out/i],
    ['download', /failed to download|webrequest/i], ['integrity', /digest mismatch/i],
    ['tls', /TLS|SSL|secure channel/i], ['progress', /Write-Progress/i], ['parse', /ParserError/i],
    ['policy', /running scripts is disabled|not digitally signed/i], ['parameter', /parameter cannot|parameter binding/i],
    ['invalid-handle', /handle is invalid/i], ['encoding', /OutputEncoding/i], ['permission', /access is denied/i],
    ['extract', /self-extractor|not found in the downloaded archive/i], ['git-https', /without git-remote-https/i],
    ['uv', /downloading uv/i], ['python', /Downloading Python/i], ['pm', /Installing dependencies/i],
    ['products', /Building the hermes command/i], ['ambiguous', /ambiguous/i], ['method', /method invocation failed/i],
  ];
  return new Promise((resolve, reject) => {
    const proc = spawn(command, args, { cwd: homedir(), windowsHide: true, stdio: ['ignore','pipe','pipe'] });
    const seen = new Set();
    for (const stream of [proc.stdout, proc.stderr]) stream.on('data', bytes => {
      for (const [label, match] of markers) if (match.test(bytes.toString())) seen.add(label);
    });
    proc.once('error', () => reject(Error('PowerShell launch failed.')));
    proc.once('close', code => {
      console.log('Installer categories:', [...seen].join(', '), 'exit', code);
      if (code === 0) resolve(); else reject(Error('PowerShell installer failed.'));
    });
  });
}

async function diagnoseLauncher() {
  const cli = process.platform === 'win32' ? join(process.env.LOCALAPPDATA, 'hermes', 'bin', 'hermes.exe')
    : join(homedir(), '.local', 'bin', 'hermes');
  const start = Date.now();
  const result = spawnSync(cli, ['--version'], { cwd: homedir(), windowsHide: true, stdio: ['ignore','pipe','pipe'], timeout: 60000 });
  console.log('Version with stdin closed:', result.status, 'reported version:', /Hermes Agent/i.test(result.stdout || ''),
    'timeout:', result.error?.code === 'ETIMEDOUT', 'elapsed ms:', Date.now() - start);
}

async function smoke() {
  if (process.env.GITHUB_ACTIONS !== 'true' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted' ||
      process.env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || process.env.GITHUB_REF !== 'refs/heads/fix/native-setup' ||
      process.env.GITHUB_REPOSITORY !== 'devtonic0/devtonic-electron') {
    throw Error('Only install on a disposable GitHub-hosted runner.');
  }
  if (await probe()) throw Error('Expected a clean runner without Hermes.');
  let checking = false;
  await installRuntime({ spec: installSpec(process.platform), fetch, probe,
    notify: text => { console.log(text); checking = text.startsWith('Checking'); },
    run: process.platform === 'win32' ? diagnoseWindows : run,
  }).catch(async err => {
    if (checking) await diagnoseLauncher();
    throw err;
  });
  console.log('Verified installed Hermes CLI with --version.');
}
smoke().catch(() => { console.error('Hosted installer check failed.'); process.exitCode = 1; });
