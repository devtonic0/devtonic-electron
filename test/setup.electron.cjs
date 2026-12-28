// Hidden first-run tour. Real Electron IPC, no network, no live agent or settings.
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { registerRuntime } = require('../electron/runtime.cjs');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'devtonic-setup-test-'));
process.env.HOME = home;
process.env.HERMES_HOME = path.join(home, '.hermes');
process.env.DEVTONIC_HERMES = path.join(home, 'fixture');
process.env.PATH = '/usr/bin:/bin';
app.setPath('userData', path.join(home, 'profile'));
let win;
registerRuntime(ipcMain, () => win);
ipcMain.handle('app-updates', () => ({ current: app.getVersion(), enabled: false, phase: 'unsupported' }));
const run = script => win.webContents.executeJavaScript(script);
async function until(script) {
  for (let i = 0; i < 80; i++) {
    if (await run(`Boolean(${script})`)) return;
    await delay(100);
  }
  throw new Error(`Timed out: ${script}`);
}
async function test() {
  win = new BrowserWindow({ show: false, width: 1180, height: 760,
    webPreferences: { nodeIntegration: true, contextIsolation: false, webviewTag: true, backgroundThrottling: false } });
  const errors = [];
  win.webContents.on('console-message', ({level, message}) => {
    if (level === 'error') errors.push(message);
  });
  await win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  assert.equal(await run(`window.require('os').homedir()`), home);
  await until(`document.querySelector('[data-action="install"]:enabled')`);
  assert.ok(fs.existsSync(path.join(home, 'Devtonic Projects', 'Welcome')));
  fs.writeFileSync(process.env.DEVTONIC_HERMES, '#!/bin/sh\n[ "$1" = --version ]\n', {mode: 0o700});
  await run(`document.querySelector('[data-action="check"]').click()`);
  await until(`document.querySelector('[data-action="provider"]:enabled')`);
  assert.equal(await run('!!document.querySelector(\'[data-action="install"]\')'), false);
  if (process.env.DEVTONIC_SETUP_CAPTURE) {
    await delay(450);
    fs.writeFileSync(process.env.DEVTONIC_SETUP_CAPTURE, (await win.capturePage()).toPNG());
  }
  await run(`document.querySelector('[data-action="provider"]').click()`);
  await until(`!document.querySelector('.setup-tour') && document.body.innerText.includes('Config')`);
  assert.equal(JSON.parse(fs.readFileSync(path.join(home,'.hermes-mission-control.json'))).setupDone, true);
  assert.deepEqual(errors, []);
  console.log('First launch, isolated project, CLI detection, provider handoff: OK');
}
app.whenReady().then(test).then(() => app.exit(0), error => { console.error(error); app.exit(1); });
app.on('quit', () => fs.rmSync(home, {recursive:true,force:true}));
