// Run after npm run build: node_modules/.bin/electron test/workspace.electron.cjs
// Uses a real hidden Electron window, an isolated HOME and a deterministic CLI fixture.
const { app, BrowserWindow, ipcMain } = require('electron');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { protectNavigation } = require('../electron/navigation.cjs');
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'devtonic-smoke-'));
console.log('Test directory:', home);
process.env.HOME = home;
process.env.HERMES_HOME = path.join(home, '.hermes');
delete process.env.DEVTONIC_HERMES;
app.setPath('userData', path.join(home, 'profile'));
const root = path.join(home, 'project');
const worker = path.join(home, '.hermes/fix-workers/QA-JOB');
const bin = path.join(home, '.local/bin');
const started = Math.floor(Date.now()/1000);
for (const d of [root, bin, worker]) fs.mkdirSync(d, {recursive:true});
const git = (...args) => execFileSync('git', ['-C',root,'-c','user.name=Test','-c','user.email=test@example.org',...args]);
git('init','-q');
fs.writeFileSync(path.join(root,'color.js'),'original\n');
const example = '#!/usr/bin/env python3\ngreeting_label = "Hello"\nvalue = ';
fs.writeFileSync(path.join(root,'example'),example);
git('add','color.js','example'); git('commit','-qm','fixture');
const source = process.env.DEVTONIC_TEST_ASAR || path.resolve(__dirname, '..');
const review = require(path.join(source,'electron/git-review.cjs')).createReviews(path.join(home,'reviews'));
ipcMain.handle('git-review', (_event, payload) => review(payload));
// Keep network and installer launches out of the renderer smoke. Exercise the
// actual host preference toggle and signed-manifest rejection in an isolated home.
const updates = require(path.join(source,'electron/updates.cjs')).createUpdates({
  isPackaged:true, getVersion:() => '1.1.4', getPath:() => home,
}, {fetch:async () => Response.json({}), handoff:() => assert.fail('Invalid installer')});
ipcMain.handle('app-updates', (_event, action) => updates.action(action));
const settings = path.join(home, '.hermes-mission-control.json');
fs.writeFileSync(settings, JSON.stringify({setupDone:true,lastProject:root,chatSessionsByProject:{[root]:['Original','Other']},
  usageRates:{[JSON.stringify(['openai-codex','gpt-demo-900k'])]:{input:2000000}}}));
fs.writeFileSync(path.join(bin,'hermes'), `#!/usr/bin/env node
const fs = require('fs'), dir = ${JSON.stringify(worker)};
const send = event => console.log(JSON.stringify(event));
const prompt = process.argv[process.argv.indexOf('-q')+1];
const token = prompt.endsWith('Add inline validation to the signup form') ? 'queue-test-wait'
  : prompt.endsWith('Check the form on mobile') ? 'queue-test-later'
  : prompt.endsWith('Check keyboard navigation first') ? 'queue-test-first'
  : prompt.match(/queue-test-[a-z]+$/)?.[0];
if (token) {
  fs.appendFileSync(dir+'/turns',token+'\\n');
  if (token.endsWith('wait')) {
    process.on('SIGINT', () => setTimeout(() => {
      fs.appendFileSync(dir+'/turns','stopped\\n'); process.exit(130);
    },250));
    const publish = (todos, revision) => {
      const tool_call_id = 'plan'+revision;
      send({type:'tool_use',name:'todo_list',tool_call_id,input:{todos,merge:false}});
      send({type:'tool_result',name:'todo_list',tool_call_id,output:JSON.stringify({todos,revision})});
    };
    const steps = [
      {id:'a',status:'completed',content:'Trace form submission'},
      {id:'b',status:'in_progress',content:'Update input validation'},
      {id:'c',status:'pending',content:'Run regression tests'},
    ];
    if (prompt.includes('todo_list') && prompt.includes('merge:false')) fs.writeFileSync(dir+'/has-guidance','ok');
    publish(steps,1);
    const advance = setInterval(() => {
      if (!fs.existsSync(dir+'/advance')) return;
      clearInterval(advance);
      fs.unlinkSync(dir+'/advance');
      publish([steps[0],{...steps[1],status:'completed'},{...steps[2],status:'in_progress'}],2);
    }, 50);
    send({type:'tool_use',name:'read_file',tool_call_id:'queue',input:{path:'src/Form.jsx'}});
    setTimeout(()=>process.exit(1),20000);
  } else {
    send({type:'result',exit_code:0,text:'Finished '+token});
  }
  return;
}
fs.writeFileSync(dir+'/state','running');
fs.writeFileSync(dir+'/worker.pid',String(process.ppid));
fs.writeFileSync(dir+'/started','${started}');
send({type:'text',text:'I’ll update the theme.'});
send({type:'tool_use',name:'patch',tool_call_id:'color',input:{path:'color.js'}});
fs.writeFileSync('color.js','blueFixtureLine\\n');
send({type:'tool_result',name:'patch',tool_call_id:'color',output:'{"success":true}'});
send({type:'tool_use', name:'terminal', tool_call_id:'d', input:{command:'~/.hermes/scripts/dispatch-fix.sh QA-JOB . fixture.md'}});
send({type:'tool_result', name:'terminal', tool_call_id:'d', output:JSON.stringify({output:'DISPATCHED QA-JOB pid='+process.ppid+' state='+dir,exit_code:0})});
const timer = setInterval(() => {
  if (fs.existsSync(dir+'/finish')) {
    send({type:'result',text:'The foreground work is complete. [Details](https://example.org/fixture)',exit_code:0});
    clearInterval(timer);
  }
},50);
setTimeout(()=>process.exit(1),20000).unref();
`, {mode:0o700});

async function check() {
  const win = new BrowserWindow({show:false,width:1440,height:900,webPreferences:{nodeIntegration:true,contextIsolation:false,webviewTag:true,backgroundThrottling:false,offscreen:true}});
  const wc = win.webContents;
  // Offscreen frames keep Chromium from coalescing the whole drag into one
  // mousemove while hidden. rc-dock mounts the zones on the first hover.
  wc.on('paint', () => {});
  wc.session.setPermissionCheckHandler(() => false);
  wc.session.setPermissionRequestHandler((_, __, respond) => respond(false));
  const errors = [], urls = [];
  protectNavigation(wc, url => urls.push(url));
  wc.on('console-message', ({level, message}) => { if (level === 'error') errors.push(message.slice(0,180)); });
  const js = expr => wc.executeJavaScript(expr);
  const load = async () => {
    await win.loadFile(path.join(source,'dist/index.html'));
    await wait(700);
    assert.equal(await js(`require('os').homedir()`), home);
  };
  const click = async selector => { await js(`document.querySelector(${JSON.stringify(selector)}).click()`); await wait(160); };
  const shot = async name => {
    await wc.capturePage(); await wait(100);
    fs.writeFileSync(path.join(home, name+'.png'), (await wc.capturePage()).toPNG());
  };
  const point = (selector, x=.5, y=.5) => js(`(() => {const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:Math.round(r.x+${x}*r.width),y:Math.round(r.y+${y}*r.height)}})()`);
  const tab = name => `.workbench .dock-tab:has([aria-controls$="-panel-${name}"])`;
  const panel = name => `.dock-panel:has(#${name})`;
  const drag = async (from,to,x,y,preview,cancel=false) => {
    const a = await point(from), b = await point(to,x,y);
    wc.sendInputEvent({type:'mouseDown',...a,button:'left',clickCount:1});
    for (let i=1; i<=18; i++) {
      wc.sendInputEvent({type:'mouseMove',x:Math.round(a.x+(b.x-a.x)*i/18),y:Math.round(a.y+(b.y-a.y)*i/18),modifiers:['leftButtonDown']});
      await wait(18);
    }
    await wait(100);
    assert.ok(await js(`document.querySelector('.dock-drop-indicator').getBoundingClientRect().width > 0`), 'show the drop preview before release');
    if (preview) await shot(preview);
    if (cancel) await js(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
    wc.sendInputEvent({type:'mouseUp',...b,button:'left',clickCount:1});
    await wait(300);
  };
  const groups = () => js(`Array.from(document.querySelectorAll('.workbench .dock-panel:not(.dock-mbox-hide .dock-panel)'),p=>Array.from(p.querySelectorAll('.dock-tab .panel-label'),e=>e.textContent).join(','))`);
  async function findAction(name) {
    await js(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true}))`);
    await wait(100);
    assert.ok(await js(`document.activeElement.matches('.finder input')`));
    await wc.insertText(name); await wait(100);
    await js(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))`);
    await wait(300);
  }
  const session = async name => {
    await js(`(() => {const s = document.querySelector('.session-select');s.value='${name}';s.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await wait(180);
  };
  await load();
  assert.deepEqual(await groups(), ['Hermes','Code,Terminal,Git']);
  const sidebar = () => js(`Array.from(document.querySelectorAll('.rail nav [aria-expanded]'), b =>
    [b.getAttribute('aria-label'), b.getAttribute('aria-expanded'), document.getElementById(b.getAttribute('aria-controls')).hidden])`);
  assert.deepEqual(await sidebar(), [['Workspace','true',false], ['Google','false',true], ['Project','false',true]], 'fresh sidebar groups');
  await shot('sidebar');
  assert.ok(await js(`!!document.querySelector('#sidebar-Workspace .module-drag:has([data-panel=tasks]) + .module-drag [data-panel=workers]')`));
  await click('.identity button');
  await click('[aria-controls=sidebar-Workspace]');
  assert.deepEqual(await js(`['.rail.compact [aria-controls=sidebar-Workspace]', '[data-panel=chat]', '.chat-input']
    .map(s => !!document.querySelector(s).offsetWidth)`), [true, false, true], 'compact toggle hides links, not chat');
  await click('[aria-controls=sidebar-Google]');
  assert.deepEqual(await js(`Array.from(document.querySelectorAll('#sidebar-Google [data-panel]'),
    b => b.offsetWidth && b.dataset.panel)`), ['gmail','calendar'], 'Google expands in compact mode');
  await click('[aria-controls=sidebar-Project]');
  assert.deepEqual(await sidebar(), [['Workspace','false',true], ['Google','true',false], ['Project','true',false]]);
  await click('[aria-controls=sidebar-Workspace]');
  await click('.identity button');
  await js(`document.querySelector('.chat-input').focus()`);
  await wc.insertText('Run the test worker'); await wait(100); await click('.composer .send-btn');
  await wait(600);
  const chat = () => js(`document.querySelector('.chat-scroll').innerText`);
  assert.match(await chat(), /QA-JOB/, 'show a confirmed launch while the foreground task is still running');
  assert.equal(await js(`getComputedStyle(document.querySelector('.worker-link')).opacity`),'1');
  assert.ok(await js(`!!document.querySelector('.stop-turn')`));
  const until = async (expr, description) => {
    for (let i=0; i<80; i++) { if (await js(expr)) return; await wait(80); }
    assert.fail(`${description} (${errors.join(', ')})`);
  };
  await until(`document.querySelector('.activity-body')?.textContent.includes('update the theme')`, 'live commentary');
  await until(`document.querySelector('.live-patch')?.textContent.includes('blueFixtureLine')`, 'live edit preview');
  await click('[data-panel=tasks]');
  await until(`!!document.querySelector('.agent-worker') && !!document.querySelector('.agent-turn .scanning')`, 'turn and worker without a plan');
  assert.equal(await js(`!!document.querySelector('.agents-panel [role=progressbar]')`), false);
  assert.doesNotMatch(await js(`document.querySelector('.agents-panel').innerText`), /blueFixtureLine|dispatch-fix|private.md/);
  await shot('agents-workers');
  await click(`${tab('tasks')} .dock-tab-close-btn`);
  await shot('launch');
  await js(`document.querySelector('.chat-input').focus()`);
  await wc.insertText('Keep this draft');
  await drag(tab('chat'),panel('code'),.52,.52,'merge');
  assert.deepEqual(await groups(),['Code,Terminal,Git,Hermes']);
  assert.equal(await js(`document.querySelector('.chat-input').value`),'Keep this draft');
  assert.ok(await js(`!!document.querySelector('.stop-turn')`));
  await click('[data-panel="code"]');
  fs.writeFileSync(path.join(worker,'finish'),'');
  await wait(600);
  await click('[data-panel="chat"]');
  assert.match(await chat(),/foreground work is complete/);
  const before = wc.getURL();
  await click('.msg.hermes a');
  await js(`void window.open('https://example.org/popup')`);
  assert.deepEqual(urls,['https://example.org/fixture','https://example.org/popup']);
  assert.equal(wc.getURL(),before);
  await click('[title="Undo layout change"]');
  assert.deepEqual(await groups(), ['Hermes','Code,Terminal,Git']);
  await drag(tab('terminal'),tab('code'),.25,.5,'insert');
  assert.deepEqual(await groups(), ['Hermes','Terminal,Code,Git']);
  await drag('[data-panel="notes"]',panel('code'),.5,.93,'split');
  assert.deepEqual(await groups(), ['Hermes','Terminal,Code,Git','Notes']);
  await drag('[data-panel="notes"]',panel('chat'),.5,.5,null,true);
  assert.deepEqual(await groups(), ['Hermes','Terminal,Code,Git','Notes']);
  await drag('[data-panel="notes"]',panel('chat'),.5,.5);
  assert.deepEqual(await groups(), ['Hermes,Notes','Terminal,Code,Git']);
  await click('[data-panel="chat"]');
  assert.equal(await js(`document.querySelector('.chat-input').value`),'Keep this draft');
  await click('[title="New chat"]');
  assert.equal(await js(`document.querySelector('.chat-input').value`),'');
  await session('Original');
  assert.equal(await js(`document.querySelector('.chat-input').value`),'Keep this draft');
  await click('.project-switch');
  assert.ok(await js(`document.activeElement.matches('.finder input')`));
  await click('.finder [title="Close"]');
  await session('Other');
  await load();
  assert.deepEqual(await groups(), ['Hermes,Notes','Terminal,Code,Git']);
  assert.deepEqual(await sidebar(), [['Workspace','true',false], ['Google','true',false], ['Project','true',false]], 'saved group choices survive reload');
  assert.doesNotMatch(await chat(), /QA-JOB/);
  const identity = {fix_id:'QA-JOB',started_at:started,workdir:root};
  fs.writeFileSync(path.join(worker,'tasks.json'),JSON.stringify({...identity,
    todos:[{id:'layout',content:'Check panel layout',status:'in_progress'}]}));
  fs.writeFileSync(path.join(root,'job.js'),'workerFixtureLine\n');
  fs.writeFileSync(path.join(root,'job2.js'),'secondWorkerFile\n' + 'line\n'.repeat(350));

  await click('[data-panel=tasks]');
  await until(`document.querySelector('.agent-worker')?.textContent.includes('QA-JOB')`, 'project worker in Agents');
  await click('.agent-worker');
  await click(`${tab('tasks')} .dock-tab-close-btn`);
  await until(`document.querySelector('.worker-detail .live-patch')?.textContent.includes('secondWorkerFile')`, 'live worker changes');
  await until(`document.querySelector('.worker-detail [data-worker-checklist]')?.textContent.includes('Check panel layout')`, 'live worker checklist');
  await click('[data-panel=plan]');
  await until(`document.querySelector('#plan [data-worker-checklist]')?.innerText.includes('Check panel layout')`, 'project worker checklist in Tasks');
  assert.doesNotMatch(await js(`document.querySelector('.prompt-tasks').textContent`), /Check panel layout/);
  await shot('worker-checklist');
  await click(`${tab('plan')} .dock-tab-close-btn`);
  await click(`${tab('workers')} .dock-tab-close-btn`);
  git('add','job.js','job2.js'); git('commit','-qm','worker');
  fs.writeFileSync(path.join(worker,'state'),'done rc=0');
  fs.writeFileSync(path.join(worker,'worker.out'),'Worker checks passed.');
  // Only the new renderer should consume the report: checklists stay in memory.
  await load();
  fs.writeFileSync(path.join(worker,'report.json'),JSON.stringify({...identity,rc:0,ok:true,summary:'Worker checks passed.',duration_s:9,
    todos:[{id:'layout',content:'Verified panel layout',status:'completed'}]}));
  for (let i = 0; i < 80 && !fs.readFileSync(settings, 'utf8').includes('Worker checks passed.'); i++) await wait(80);
  assert.ok(fs.readFileSync(settings, 'utf8').includes('Worker checks passed.'), 'background delivery');
  assert.doesNotMatch(await chat(), /Worker checks passed/);
  await session('Original');
  assert.equal((await chat()).match(/Worker checks passed/g)?.length,1);
  await shot('complete');
  // Simulate delayed layout inside an existing message, without a new React render.
  const bubble = `document.querySelector('.worker-message.finished .bubble')`;
  const atEnd = `((el) => el.scrollHeight > el.clientHeight && el.scrollHeight - el.clientHeight - el.scrollTop < 2)(document.querySelector('.chat-scroll'))`;
  await js(`${bubble}.style.minHeight = '1600px'`);
  await until(atEnd, 'follow a growing worker message');
  await js(`document.querySelector('.chat-scroll').scrollTop = 0`);
  await until(`!!document.querySelector('[data-action=chat-latest]')?.offsetWidth`, 'pause on scrollback');
  await js(`${bubble}.style.minHeight = '2100px'; new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))`);
  assert.equal(await js(`document.querySelector('.chat-scroll').scrollTop`), 0, 'preserve scrollback');
  // Reading the worker result must survive a late diff above the viewport.
  const earlier = `document.querySelector('.worker-message.started .bubble')`;
  const relativeTop = `${bubble}.querySelector('p').getBoundingClientRect().top - document.querySelector('.chat-scroll').getBoundingClientRect().top`;
  const painted = `new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))`;
  await js(`document.querySelector('.chat-scroll').scrollTop += (${relativeTop}) - 12; ${painted}`);
  const beforeTop = await js(relativeTop);
  assert.ok(Math.abs(beforeTop - 12) < 2, 'the result is at the top of the viewport');
  await js(`${earlier}.style.minHeight = '650px'; ${painted}`);
  assert.ok(Math.abs(await js(relativeTop) - beforeTop) < 2, 'keep the visible paragraph in place after earlier content grows');
  await js(`${earlier}.style.removeProperty('min-height'); ${painted}`);
  await click('[data-action=chat-latest]');
  await until(atEnd, 'return to latest');
  await js(`${bubble}.style.removeProperty('min-height')`);
  await drag(`${panel('chat')} .pane-grip`, panel('code'), .93, .5, 'group');
  assert.deepEqual(await groups(), ['Terminal,Code,Git','Hermes,Notes']);
  await click('[title="Undo layout change"]');
  await click(`${panel('chat')} [title="Maximize pane"]`);
  assert.ok(await js(`!!document.querySelector('.dock-mbox-show [title="Restore pane"]')`));
  await findAction('Code');
  assert.equal(await js(`!!document.querySelector('.dock-mbox-show')`),false);
  assert.ok(await js(`(() => {const r=document.querySelector('#code.dock-tabpane-active').getBoundingClientRect();return r.width>0 && r.left>=0 && r.right<=innerWidth})()`));
  await findAction('Reset workspace');
  assert.deepEqual(await groups(),['Hermes','Code,Terminal,Git,Notes']);
  await click('[title="Undo layout change"]');
  assert.deepEqual(await groups(),['Hermes,Notes','Terminal,Code,Git']);
  await click('.worker-link');
  assert.equal(await js(`document.querySelector('.worker-detail-head b')?.innerText`),'QA-JOB');
  await until(`document.querySelector('.worker-detail [data-worker-checklist]')?.innerText.includes('Verified panel layout')`, 'final worker checklist');
  await click('[title="Switch to light theme"]');
  await click('[title="Collapse sidebar"]');
  win.setSize(1100,640);
  await wait(400);
  await shot('compact');
  assert.ok(await js(`document.querySelector('.worker-detail-head .worker-badge').classList.contains('ok')`));
  await drag(tab('notes'), panel('code'), .5, .16, 'compact-drag', true);
  assert.deepEqual(await groups(), ['Hermes,Notes','Terminal,Code,Git,Workers']);
  assert.equal(await js(`document.querySelectorAll('.dock-fbox .dock-panel').length`),0);
  await until(`!!document.querySelector('.worker-message.finished .open-review')`, 'worker diff in chat');
  assert.equal(await js(`document.querySelector('.msg.hermes .activity-head').getAttribute('aria-expanded')`),'false');
  await click('.msg.hermes .activity-head');
  assert.ok(await js(`document.querySelector('.msg.hermes .activity-body').innerText.includes('update the theme')`));
  await click('.msg.hermes .activity-head');
  assert.equal(await js(`document.querySelector('.msg.hermes .diff-toggle').getAttribute('aria-expanded')`),'false');
  await click('.msg.hermes .diff-toggle');
  await until(`document.querySelector('.msg.hermes .diff-list')?.innerText.includes('color.js')`, 'expand file summary');
  await click('.msg.hermes .open-review');
  await until(`document.querySelector('#review.dock-tabpane-active')?.innerText.includes('blueFixtureLine')`, 'restore exact foreground hunks');
  assert.doesNotMatch(await js(`document.querySelector('#review').innerText`), /workerFixtureLine/);
  await click('.worker-message.finished .open-review');
  await until(`document.querySelector('#review')?.innerText.includes('workerFixtureLine')`, 'review the worker commit');
  assert.equal(await js(`document.querySelectorAll('#review .review-file').length`),2);
  await click('#review .review-file:last-child');
  await until(`document.querySelector('#review .review-patch')?.textContent.includes('secondWorkerFile')`,'select second file');
  await click('#review .review-patch .patch-more');
  assert.ok(await js(`document.querySelectorAll('#review .review-patch .added').length === 351`));
  assert.equal(await js(`document.querySelectorAll('#review').length`),1);
  assert.doesNotMatch(fs.readFileSync(settings,'utf8'),/blueFixtureLine|secondWorkerFile/);
  await click('[data-panel=workers]');
  await click('.worker-report .open-review');
  await until(`document.querySelector('#review.dock-tabpane-active')?.innerText.includes('workerFixtureLine')`, 'open from Workers detail');
  await shot('review');
  await click('[data-panel=chat]');
  await click('[title="New chat"]');
  const turns = () => fs.readFileSync(path.join(worker,'turns'),'utf8').trim().split('\n');
  const queueType = async text => {
    await js(`document.querySelector('.chat-input').focus()`);
    await wc.insertText(text);
    await until(`document.querySelector('.chat-input').value === ${JSON.stringify(text)}`, 'new draft');
  };
  const holdTurn = async () => {
    await queueType('Add inline validation to the signup form'); await click('.composer .send-btn');
    await until(`document.querySelector('.activity-body')?.textContent.includes('Read')`, 'waiting turn');
  };
  await holdTurn();
  await queueType('Check the form on mobile');
  await js(`document.querySelector('.chat-input').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))`);
  await until(`document.querySelector('.queue-row')?.textContent.includes('Check the form on mobile')`, 'queued via Enter');
  await queueType('queue-test-drop'); await click('.queue-add');
  await click('.queue-row:last-child button');
  assert.deepEqual(turns(), ['queue-test-wait']);
  await queueType('Check keyboard navigation first');
  await click('[data-panel=tasks]');
  await until(`document.querySelector('.agent-turn')?.innerText.includes('Update input validation')`, 'open live plan mid-run');
  const agents = () => js(`document.querySelector('.agents-panel').innerText`);
  assert.match(await agents(), /Add inline validation to the signup form/);
  assert.match(await agents(), /1 of 3/);
  assert.match(await agents(), /Check the form on mobile/);
  assert.doesNotMatch(await agents(), /Check keyboard navigation first|queue-test-drop|QA-JOB/);
  assert.equal(await js(`document.querySelector('.agents-panel [role=progressbar]').getAttribute('aria-valuenow')`),'1');
  assert.ok(await js(`['.agent-steps .in_progress svg','.agent-steps .pending svg','.agent-dots i'].every(selector =>
    document.querySelector('.agents-panel').querySelector(selector).getAnimations().length > 0) || matchMedia('(prefers-reduced-motion: reduce)').matches`));
  await until(`document.querySelector('.agent-turn .agent-elapsed')?.textContent !== '00:00'`, 'live elapsed clock');
  await shot('agents');
  assert.equal(await js(`document.querySelector('[data-panel=tasks]').getAttribute('aria-label')`),'Agents');
  assert.equal(await js(`document.querySelector('[data-panel=plan]')?.getAttribute('aria-label')`),'Tasks');
  assert.ok(fs.existsSync(path.join(worker,'has-guidance')), 'request a new plan for this prompt');
  await click('.agent-open-tasks');
  await until(`document.querySelector('.prompt-tasks')?.innerText.includes('Update input validation')`, 'only the current checklist');
  const taskText = () => js(`document.querySelector('.prompt-tasks').innerText`);
  assert.doesNotMatch(await taskText(), /Check the form on mobile|Check keyboard navigation first|QA-JOB|Read src|ship it/);
  assert.deepEqual(await js(`[...document.querySelectorAll('.prompt-tasks li')].map(el=>el.className)`), ['completed','in_progress','pending']);
  await shot('prompt-tasks');
  fs.writeFileSync(path.join(worker,'advance'),'1');
  await until(`document.querySelector('.prompt-tasks [role=progressbar]')?.getAttribute('aria-valuenow')==='2'`, 'advance live plan');
  assert.equal(await js(`document.querySelectorAll('.prompt-tasks li.completed').length`), 2);
  assert.ok(await js(`getComputedStyle(document.querySelector('.prompt-tasks li:nth-child(2) svg')).animationName.includes('agent-complete') || matchMedia('(prefers-reduced-motion: reduce)').matches`));
  await click(`${tab('plan')} .dock-tab-close-btn`);
  await click('[data-panel=tasks]');
  await click('.agent-chat');
  await shot('queue');
  await click('.queue-interrupt');
  await queueType('unsent draft');
  await until(`document.querySelector('.chat-scroll').innerText.includes('Finished queue-test-later')`, 'interrupt then drain');
  assert.deepEqual(turns(), ['queue-test-wait','stopped','queue-test-first','queue-test-later']);
  assert.equal(await js(`document.querySelector('.chat-input').value`),'unsent draft');
  await click('[title="New chat"]');
  await holdTurn();
  await queueType('queue-test-resumed'); await click('.queue-add'); await click('.stop-turn');
  await until(`!!document.querySelector('.queue-resume:enabled')`, 'manual stop holds remaining queue');
  assert.equal(turns().at(-1),'stopped');
  await click('[data-panel=tasks]');
  assert.match(await agents(), /Paused/);
  assert.equal(await js(`document.querySelector('.agent-queue').getAnimations({subtree:true}).length`),0);
  assert.match(await agents(), /queue-test-resumed/);
  assert.doesNotMatch(await agents(), /Update input validation/);
  await click('.agent-chat');
  await click('.queue-resume');
  await until(`document.querySelector('.chat-scroll').innerText.includes('Finished queue-test-resumed')`, 'resume after manual stop');
  assert.equal(turns().at(-1),'queue-test-resumed');
  await click('[data-panel=tasks]');
  await until(`document.querySelector('.agents-panel')?.innerText.includes('No agents running')`, 'finished runs leave Agents');
  assert.equal(await js(`!!document.querySelector('[data-panel=tasks] .agent-indicator')`),false);
  await click('[data-panel=plan]');
  await until(`document.querySelector('.prompt-tasks')?.innerText.includes('No active tasks')`, 'finished plan cleared');
  assert.doesNotMatch(await taskText(), /Update input validation|Run regression tests|queue-test-resumed/);
  await click(`${tab('plan')} .dock-tab-close-btn`);
  await click('[data-panel=tasks]');
  await click('.agent-schedules');
  await until(`!!document.querySelector(${JSON.stringify(tab('schedules'))})`, 'schedules still available');
  await click(`${tab('schedules')} .dock-tab-close-btn`);
  await click(`${tab('tasks')} .dock-tab-close-btn`);
  await click('[data-panel=chat]');

  await click('[data-panel=code]');
  await js(`[...document.querySelectorAll('#code .ft-item')].find(el => el.textContent.trim() === 'example').click()`);
  await until(`document.querySelector('.code-language')?.textContent.includes('Python') && !!document.querySelector('.cm-lint-marker-error') && !!document.querySelector('.code-problems:enabled')`, 'extensionless Python syntax error');
  await click('.code-problems');
  // A point error can put the selection directly on the line's element.
  await until(`document.activeElement.matches('.cm-content') && document.querySelector('#code .cm-activeLine')?.textContent === 'value = ' && document.querySelector('.cm-tooltip-lint')?.innerText.includes('Line 3')`, 'jump to the broken line');
  await wc.insertText('greet');
  await until(`document.querySelector('.cm-tooltip-autocomplete [aria-selected=true] .cm-completionLabel')?.textContent === 'greeting_label' && getComputedStyle(document.querySelector('[aria-selected=true] .cm-completion-tab')).visibility === 'visible'`, 'local Tab prediction');
  await shot('local-prediction');
  await js(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',code:'Tab',keyCode:9,bubbles:true,cancelable:true}))`);
  await until(`document.querySelector('.cm-content')?.textContent.endsWith('value = greeting_label') && !document.querySelector('.cm-lint-marker-error')`, 'Tab completes and the error clears');
  // A dark highlighter on a light canvas makes strings almost invisible.
  const stringColor = () => js(`getComputedStyle([...document.querySelectorAll('#code .cm-line span')].find(el => el.textContent.includes('Hello'))).color`);
  const light = await stringColor();
  await click('[title="Switch to dark theme"]');
  assert.notEqual(await stringColor(), light, 'syntax colors follow the workspace theme');
  await click('[title="Switch to light theme"]');
  assert.equal(await stringColor(), light);
  assert.ok(await js(`!!document.querySelector('#code .dirty-dot')`), 'theme switch preserves unsaved edits');
  await js(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'s',ctrlKey:true,bubbles:true,cancelable:true}))`);
  await until(`!document.querySelector('#code .dirty-dot')`, 'save editor change');
  assert.equal(fs.readFileSync(path.join(root,'example'),'utf8'),example+'greeting_label');

  const logs = path.join(home, '.hermes', 'logs');
  fs.mkdirSync(logs, { recursive:true });
  const stamp = new Date(Date.now() - 1000).toISOString();
  fs.writeFileSync(path.join(logs, 'agent.log'), [
    `${stamp} INFO agent.turn_usage: API call #1: model=gpt-demo provider=openai in=1000000 out=0`,
    `${stamp} INFO agent.turn_usage: API call #2: model=gpt-demo-900k provider=openai-codex in=2000000 out=0`,
  ].join('\n'));
  await click('[data-panel=usage]');
  await until(`document.querySelectorAll('.du-model').length === 2`, 'usage from the isolated profile');
  const spend = `[...document.querySelectorAll('.du-metrics span')].find(el => el.textContent === 'Cost · USD')?.nextElementSibling.textContent`;
  const equivalent = `document.querySelector('.du-equivalent b').textContent`;
  const setManual = value => js(`(() => {
    const model = [...document.querySelectorAll('.du-model')].find(el => el.querySelector('strong').textContent === 'gpt-demo');
    model.querySelector('details').open = true;
    model.querySelector('input[name=input]').value = ${JSON.stringify(value)};
    model.querySelector('form').requestSubmit();
  })()`);
  const reopenUsage = async () => {
    await js(`document.querySelector(${JSON.stringify(tab('usage') + ' .dock-tab-close-btn')}).click()`);
    await until(`!document.querySelector('.dt-usage')`, 'Usage closed');
    await js(`document.querySelector('[data-panel=usage]').click()`);
    await until(`document.querySelectorAll('.du-model').length === 2`, 'Usage reopened');
    assert.equal(await js(`document.querySelector('.du-find').disabled`), false, 'closed lookup no longer owns the button');
  };
  await js(`(() => {
    const original = window.fetch;
    const price = input => Response.json({ openai:{ models:{ 'gpt-demo':{ cost:{ input, output:10 } } } } });
    const replies = [price(2), new Response(null, { status:503 }),
      new Promise(resolve => { window.finishOldLookup = () => resolve(price(9)); }), price(4)];
    window.fetch = async (url, init) => {
      if (url !== 'https://models.dev/api.json') return original(url, init);
      const response = replies.shift();
      if (!replies.length) window.fetch = original;
      return response;
    };
  })()`);
  assert.equal(await js(equivalent), '—', 'stale token count cannot become a price');
  assert.ok(await js(`!!document.querySelector('.du-invalid-rate')`));
  await click('.du-find');
  await until(`${spend} === '≈$2.00'`, 'list price spend');
  assert.equal(await js(equivalent), '≈$4.00');
  await click('.du-reset');
  await until(`!document.querySelector('.du-invalid-rate') && !document.querySelector('.du-model input[name=input]').value`, 'clear stale override');
  await setManual('2000000');
  assert.ok(await js(`document.querySelector('.du-model details[open] input[name=input]').validity.rangeOverflow`));
  assert.equal(await js(spend), '≈$2.00', 'reject a new token count');
  await setManual('3');
  await until(`${spend} === '≈$3.00'`, 'manual price wins');
  await click('.du-find');
  await until(`document.querySelector('.dt-usage [role=alert]')?.textContent.includes('Previous rates kept')`, 'lookup failure');
  assert.equal(await js(spend), '≈$3.00');
  assert.equal(await js(equivalent), '≈$4.00');
  await setManual('');
  await until(`${spend} === '≈$2.00'`, 'blank restores the retained list price');
  await click('.du-find');
  await until(`!!document.querySelector('.du-find:disabled')`, 'slow lookup pending');
  await reopenUsage();
  await click('.du-find');
  await until(`${spend} === '≈$4.00'`, 'new lookup after reopening');
  await js(`window.finishOldLookup()`);
  await reopenUsage(); // Read saved prices, not just the current component's state.
  assert.equal(await js(`!!document.querySelector('.du-invalid-rate, .du-reset')`), false, 'reset survives reopening');
  assert.equal(await js(spend), '≈$4.00');
  assert.equal(await js(equivalent), '≈$8.00');
  await click('[data-panel=settings]');
  await until(`document.querySelector('.app-updates')?.innerText.includes('1.1.4')`, 'installed version');
  await click('.app-updates [role=switch]');
  await until(`document.querySelector('.app-updates [role=switch]')?.getAttribute('aria-checked') === 'false'`, 'disable updates');
  await click('.app-updates .tb-btn');
  await until(`!!document.querySelector('.update-status[data-phase=error]')`, 'reject unsigned release');
  assert.equal(updates.action('status').enabled, false);
  await shot('updates');
  updates.quit();
  assert.deepEqual(errors,[]);
  console.log('PASS: in-flight chat move, drafts, hidden reply, links, undo, reorder, sidebar split/cancel/merge, pane drag, Ctrl+K, maximize, reset, restart, live edits, collapsed activity, saved turn and worker diffs, file selection, pagination, queue, interrupt and resume');
}
app.whenReady().then(check).then(() => app.exit(0), error => { console.error(error); app.exit(1); });
