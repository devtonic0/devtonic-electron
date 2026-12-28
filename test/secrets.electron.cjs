// DEVTONIC_TEST_DIST=/absolute/build node_modules/.bin/electron test/secrets.electron.cjs
// Real hidden renderer; no real project, user profile, CLI, or network.
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'secrets-ui-'));
const root = path.join(home, 'project'), nested = path.join(root, 'apps/api');
const globalDir = path.join(home, 'custom'), bin = path.join(home, '.local/bin');
const settings = path.join(home, '.hermes-mission-control.json');
const cli = path.join(bin,'hermes');
Object.assign(process.env, { HOME:home, USERPROFILE:home, HERMES_HOME:globalDir, DEVTONIC_HERMES:cli });
app.setPath('home',home); app.setPath('userData',path.join(home,'profile'));
const review = require('../electron/git-review.cjs').createReviews(path.join(home,'reviews'));
ipcMain.handle('git-review', (_event, payload) => review(payload));
ipcMain.handle('app-updates', () => ({ current: app.getVersion(), enabled: false, phase: 'unsupported' }));
for (const dir of [nested,globalDir,bin]) fs.mkdirSync(dir,{recursive:true});
fs.writeFileSync(settings, JSON.stringify({setupDone:true,lastProject:root}));
fs.writeFileSync(path.join(root,'.env'), 'FIXTURE_TOKEN=root-fixture\n');
fs.writeFileSync(path.join(root,'.env.local'), 'FIXTURE_TOKEN=\n');
fs.writeFileSync(path.join(nested,'.env.local'), 'OTHER=hidden-fixture\nOTHER=last-fixture\n');
fs.writeFileSync(path.join(nested,'.env.example'), 'TEMPLATE=should-not-be-used');
fs.writeFileSync(cli, `#!/usr/bin/env node
const fs = require('node:fs');
fs.appendFileSync(process.env.HOME+'/turns','1');
const send = e => console.log(JSON.stringify(e));
send({type:'tool_result', name:'terminal', output:JSON.stringify({exit_code:1,output:'Missing FIXTURE_TOKEN'})});
send({type:'result', text:'Need access.\\nDEVTONIC_SECRET_REQUEST: FIXTURE_TOKEN',exit_code:0});
`,{mode:0o700});

async function run() {
  const win = new BrowserWindow({show:false,width:1200,height:800,webPreferences:{nodeIntegration:true,contextIsolation:false,backgroundThrottling:false}});
  const wc = win.webContents;
  wc.session.webRequest.onBeforeRequest(({url},done) => done({cancel:/^https?:/.test(url)}));
  const js = code => wc.executeJavaScript(code);
  const el = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const wait = async (code, label) => {
    for (let i=0;i<65;i++) { if (await js(code)) return; await delay(60); }
    throw new Error('Timed out: '+label);
  };
  const click = async selector => { await js(`${el(selector)}.click()`); await delay(100); };
  const type = async (selector,text) => { await js(`${el(selector)}.focus()`); await wc.insertText(text); await delay(90); };
  const dist = process.env.DEVTONIC_TEST_DIST || path.join(__dirname,'../dist');
  await win.loadFile(path.join(dist,'index.html'));
  await wait(`!!${el('.chat-input')}`, 'chat');
  assert.ok(await js(`require('os').homedir()===${JSON.stringify(home)}`));
  assert.ok(await js(`!!${el('.composer [aria-label="Secrets"]')}`), 'visible Secrets entry in composer');
  await type('.chat-input','Run the fixture');
  await click('.composer button.send-btn');
  await wait(`!!${el('.env-modal input[type=password]:enabled')}`, 'masked request');
  assert.ok(await js(`${el('.env-modal .env-modal-target-path')}.textContent.includes(${JSON.stringify(path.join(root,'.env.local'))})`));
  assert.ok(await js(`!document.body.innerText.includes('DEVTONIC_SECRET_REQUEST')`));
  assert.ok(await js(`!${el('.env-modal')}.innerText.includes('retry')`));
  await type('.env-modal input[type=password]','masked-fixture');
  await click('.env-modal-actions button.send-btn');
  await wait(`!${el('.env-modal')}`, 'save without replay');
  assert.ok(fs.readFileSync(path.join(root,'.env.local'),'utf8').includes('masked-fixture'));
  assert.ok(!fs.readFileSync(settings,'utf8').includes('masked-fixture'));
  assert.ok(!fs.existsSync(path.join(globalDir,'.env')));
  await click('.composer [aria-label="Secrets"]');
  await click('.env-modal [aria-label="Manage secrets"]');
  await wait(`!!${el('.secret-manager .secret-find')}`, 'open manager');
  await type('.secret-find','OTHER');
  await wait(`!!${el('.secret-match')}`, 'cross-file result');
  await click('.secret-match');
  await wait(`document.querySelectorAll('.secret-manager .secret-row').length===2`, 'duplicate rows');
  assert.ok(await js(`!${el('.secret-manager')}.innerText.includes('fixture')`));
  assert.ok(await js(`!${el('.secret-manager')}.innerText.includes('.env.example')`));
  await click('.secret-row .secret-edit');
  await type('.secret-row input[type=password]','replacement');
  const file = path.join(nested,'.env.local');
  fs.appendFileSync(file,'EXTERNAL=change\n');
  await click('.secret-row button.send-btn');
  await wait(`!!${el('.secret-manager [role=alert]')}`, 'changed-file warning');
  assert.ok(!fs.readFileSync(file,'utf8').includes('replacement'));
  assert.equal(fs.readFileSync(path.join(home,'turns'),'utf8'),'1');
  win.destroy();
  console.log('Passed: masked prompt, target, no replay, search, duplicates, changed-file protection.');
}
app.whenReady().then(run).then(() => app.exit(0),e => { console.error(e.message); app.exit(1); });
