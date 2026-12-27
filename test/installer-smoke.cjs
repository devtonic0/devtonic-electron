// Deliberately not a *.test.*: this installs real software on a fresh hosted runner.
const { installRuntime, installSpec, probe, run } = require('../electron/runtime.cjs');
const { spawn, spawnSync } = require('node:child_process');
const { writeFileSync } = require('node:fs');
const { homedir } = require('node:os');
const { join, dirname } = require('node:path');

// Disposable branch diagnostic. Emit only fixed labels, never child output.
async function diagnoseWindows(command, args) {
  const index = args.indexOf('-File') + 1;
  const checkFile = join(dirname(args[index]), 'check.ps1');
  writeFileSync(checkFile, `param([string]$Installer, [string]$Revision)
$Error.Clear()
& $Installer -Stage prerequisites -Commit $Revision -NonInteractive -SkipBrowser -SkipComputerUse -NoGatewayService -HermesHome (Join-Path $PSScriptRoot 'disposable') *> $null
$code = $LASTEXITCODE
foreach ($e in @($Error)) {
  Write-Output ('position ' + [int]$e.InvocationInfo.ScriptLineNumber + ' category ' + [int]$e.CategoryInfo.Category + ' code ' + [int]$e.Exception.HResult)
  foreach ($m in [regex]::Matches($e.ScriptStackTrace, 'install[.]ps1: line ([0-9]+)')) { Write-Output ('at ' + $m.Groups[1].Value) }
  foreach ($marker in 'cannot find','overload','operation','progress','network','URI','user interaction','noninteractive','null','member','conversion','security','path','prompt','exception','method','invocation','directory','argument','Win32','forbidden','conflict','policy','parameter','item','connection','HTTP','timeout','unsupported','String','hash','permission','access','process','has been blocked','cannot be loaded','download') {
    if ("$e" -match $marker) { Write-Output ('keyword ' + $marker) }
  }
}
exit $code`, {flag:'wx'});
  const check = spawnSync(command, [...args.slice(0, index), checkFile, args[index], args[args.indexOf('-Commit')+1]],
    { cwd: homedir(), windowsHide: true, timeout: 120000, encoding: 'utf8' });
  const lines = (check.stdout || '').split(/\r?\n/).filter(line => /^(position \d+ category \d+ code -?\d+|at \d+|keyword [a-zA-Z ]{1,24})$/.test(line));
  console.log('Prerequisite result:', check.status, lines.slice(0, 50).join(', '));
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
    const proc = spawn('pwsh.exe', args, { cwd: homedir(), windowsHide: true, stdio: ['ignore','pipe','pipe'] });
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
