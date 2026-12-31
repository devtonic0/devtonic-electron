import test from 'node:test';
import assert from 'node:assert/strict';
import { compileFunction } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

// Mount the real Chat and prompt queue in memory. Only the host controls supply
// geometry: scroll events, React commits and observer callbacks race independently.
const bundle = buildSync({ absWorkingDir: fileURLToPath(new URL('../src/panels/', import.meta.url)),
  entryPoints: ['Chat.jsx'], platform: 'node', packages: 'external', bundle: true, write: false,
  loader: { '.css': 'empty' }, external: ['./Review.jsx', './Workers.jsx', './EnvPromptModal.jsx',
    '../store.js', '../reviews.js', '../routing.js', '../Markdown.jsx', '../env-prompt.js',
    '../chat-launch.mjs', '../runtime.js'] });
const mount = compileFunction(bundle.outputFiles[0].text, ['module', 'require', 'ResizeObserver', 'process', 'sessionStorage']);

async function chat(t, history = [{ who: 'hermes', text: 'Earlier answer' }]) {
  const nodes = {}, events = new Map(), rows = [];
  const log = { clientHeight: 200, scrollHeight: 900, top: 0, frame: 75,
    getBoundingClientRect() { return { top: this.frame, bottom: this.frame + this.clientHeight }; },
    get scrollTop() { return this.top; },
    set scrollTop(y) { this.top = Math.max(0, Math.min(y, this.scrollHeight - this.clientHeight)); },
    scrollTo({ top }) { this.scrollTop = top; } };
  const app = { nodes, log,
    line(row) { return { text: row.bubble.text, y: row.bubble.getBoundingClientRect().top - log.frame }; },
    diff(id) { act(() => events.get('chat-diff')({ key: 'demo::main', id, diff: { stat: '1 file' } })); },
    scroll(top = log.scrollTop) { act(() => { log.scrollTop = top; log.props.onScroll({ currentTarget: log }); }); },
    resize(node = log) { act(() => node.resized([{ target: node }])); },
    worker() { act(() => events.get('chat-message')({ key: 'demo::main',
      message: { who: 'worker', status: 'finished', text: 'Report' } })); },
    type(value) { act(() => nodes['chat-input'].props.onChange({ target: { value } })); },
    async send(text) {
      app.type(text);
      await act(async () => nodes['chat-input'].props.onKeyDown({ key: 'Enter', nativeEvent: {}, preventDefault() {} }));
    },
  };
  const transcript = {
    get children() { return app.offsets ? rows : []; },
    contains(node) { return rows.some(row => row === node || row.bubble === node); },
  };
  const Control = React.forwardRef((props, ref) => {
    const name = props['data-action'] || props.className;
    const [node] = React.useState(() => name === 'chat-scroll' ? log : name === 'chat-log' ? transcript : { focus() {} });
    React.useImperativeHandle(ref, () => node, []);
    React.useLayoutEffect(() => {
      if (!name?.startsWith('msg ') && name !== 'msg-system') return;
      const index = rows.push(node) - 1;
      node.getBoundingClientRect = () => {
        const origin = log.frame - log.scrollTop;
        return { top: origin + app.offsets[index], bottom: origin + (app.offsets[index + 1] ?? log.scrollHeight) };
      };
      const bubble = React.Children.toArray(props.children).find(c => c.props?.className?.startsWith('bubble'));
      if (bubble) {
        node.bubble ??= { getBoundingClientRect() {
          const { top, bottom } = node.getBoundingClientRect();
          return { top: top + (node.inset ?? 48), bottom };
        } };
        node.bubble.text = bubble.props.text;
      }
      node.querySelector = selector => selector.endsWith('.bubble') ? node.bubble : null;
      return () => rows.splice(rows.indexOf(node), 1);
    });
    React.useLayoutEffect(() => {
      if (!name) return;
      nodes[name] = node;
      return () => { if (nodes[name] === node) delete nodes[name]; };
    }, [name]);
    node.props = props;
    return React.Children.toArray(props.children).filter(React.isValidElement);
  });
  class ResizeObserver {
    constructor(callback) { this.callback = callback; this.targets = []; }
    observe(node) { this.targets.push(node); node.resized = this.callback; }
    disconnect() { for (const node of this.targets) delete node.resized; }
  }
  globalThis.window = Object.assign(new EventTarget(), { HTMLIFrameElement: class {},
    require: () => ({ join: () => '', homedir: () => '', readFileSync: () => '', promises: { readFile: async () => '' } }) });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument: new EventTarget() }));
  t.after(() => {
    act(() => root.unmount());
    delete globalThis.window;
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
    assert.equal(log.resized, undefined);
  });
  const empty = () => null;
  const deps = {
    react: { ...React, createElement: (type, ...args) => React.createElement(typeof type === 'string' ? Control : type, ...args) },
    'lucide-react': new Proxy({}, { get: () => empty }),
    '../Markdown.jsx': empty,
    './Review.jsx': { Activity: empty, WorkerSummary: empty, DiffBlock: empty },
    '../routing.js': { routingStatus: () => ({ enabled: false }) },
    '../store.js': { projectRoot: 'demo', chatHistoryKey: (r, s) => `${r}::${s}`,
      sessionsForProject: () => ['main', 'other'], activeSessionForProject: () => 'main', setProjectSessions() {},
      historyForProject: (_, s) => s === 'main' ? history : null, chatContext: () => '',
      appendChatMessage: (_, message) => events.get('chat-message')({ key: 'demo::main', message }),
      bus: { on: (event, fn) => { events.set(event, fn); return () => events.delete(event); }, emit() {} },
    },
    '../reviews.js': { startTurn(target, publish) {
      app.activity = text => act(() => publish({ ...target, entries: [{ text }], live: true }));
      return { event() {}, ready: new Promise(() => {}) };
    } },
    '../env-prompt.js': { loadProjectEnv: async () => ({}) },
  };
  const mod = {};
  mount(mod, id => deps[id] ?? {}, ResizeObserver, { env: {} }, { getItem: () => null });
  await act(async () => root.render(React.createElement(mod.exports.default)));
  assert.equal(log.scrollTop, 700);
  return app;
}

test('a late diff and layout changes above a paused reader keep the same line in view', async t => {
  const app = await chat(t, [{ who: 'hermes', id: 'early', text: 'Old reply' }, { who: 'user', text: 'Reading here' }]);
  const { log, nodes, scroll, resize, line } = app;
  app.offsets = [0, 300];
  scroll(330);
  const row = nodes['msg user'];
  assert.deepEqual(line(row), { text: 'Reading here', y: 18 });
  app.offsets[1] += 180;
  log.scrollHeight += 250; // Only 180 above the visible line.
  app.diff('early');
  assert.equal(nodes['msg user'], row);
  assert.equal(line(row).y, 18);
  scroll(); // The correction's event must not count as user input.
  log.scrollTop -= 10; // A real scroll beats the observer and its own event.
  app.offsets[1] += 110;
  log.scrollHeight += 110;
  log.frame += 40; // The dock itself also moved.
  resize(nodes['chat-log']);
  scroll();
  assert.equal(line(row).y, 28);
  log.clientHeight = 0;
  resize();
  log.scrollTop = 0;
  app.offsets[1] -= 170;
  log.scrollHeight -= 170;
  log.clientHeight = 200;
  resize();
  assert.equal(line(row).y, 28);
  assert.ok(nodes['chat-latest']);
});

test('a collapsed row no longer anchors the next late update above the reader', async t => {
  const app = await chat(t, [{ who: 'hermes', text: 'Details' }, { who: 'user', text: 'Now visible' }]);
  const { log, nodes, scroll, resize, line } = app;
  app.offsets = [0, 560];
  scroll(330);
  app.offsets[1] = 300;
  log.scrollHeight -= 260;
  resize();
  assert.deepEqual(line(nodes['msg user']), { text: 'Now visible', y: 18 });
  app.offsets[1] += 140;
  log.scrollHeight += 140;
  resize();
  assert.equal(line(nodes['msg user']).y, 18);
});

test('a worker insertion does not displace the live activity row', async t => {
  const app = await chat(t);
  const { log, nodes, scroll, worker } = app;
  await app.send('first');
  app.activity('Working');
  app.offsets = [0, 180, 320];
  scroll(390);
  const live = nodes['msg hermes'];
  const before = live.getBoundingClientRect().top - log.frame;
  app.offsets.push(560);
  log.scrollHeight += 240;
  worker();
  assert.equal(nodes['msg hermes'], live);
  assert.equal(live.getBoundingClientRect().top - log.frame, before);
  assert.ok(nodes['chat-latest']);
});

test('near the end, correcting a row is not a return to Latest but a pending downward scroll is', async t => {
  const app = await chat(t, [{ who: 'system', text: 'Note' }, { who: 'user', text: 'Reading' }]);
  const { log, nodes, scroll, resize, line } = app;
  app.offsets = [0, 470];
  scroll(500);
  log.clientHeight = 388;
  app.offsets[1] += 120;
  log.scrollHeight += 120;
  resize();
  scroll();
  assert.equal(line(nodes['msg user']).y, 18);
  assert.ok(nodes['chat-latest']);
  log.scrollTop += 12;
  app.offsets[1] += 90;
  log.scrollHeight += 90;
  resize();
  scroll();
  assert.equal(nodes['chat-latest'], undefined);
});

test('a delayed pin event during content growth does not cancel follow', async t => {
  const { log, nodes, scroll, resize, worker } = await chat(t);
  log.scrollHeight = 1200;
  scroll(); // A scroll notification from the previous pin, before the resize.
  resize();
  assert.equal(log.scrollTop, 1000);
  assert.ok(nodes['chat-log']?.resized);
  log.scrollHeight = 1400;
  resize(nodes['chat-log']); // A line wraps or a disclosure expands; no React update.
  assert.equal(log.scrollTop, 1200);
  log.scrollHeight = 1600;
  worker();
  assert.equal(log.scrollTop, 1400);
  assert.equal(nodes['chat-latest'], undefined);
});

test('upward movement can beat its event; Latest and a real return to bottom both resume', async t => {
  const { log, nodes, scroll, worker, resize } = await chat(t);
  log.scrollTop = 300;
  log.scrollHeight = 1100;
  worker();
  assert.equal(log.scrollTop, 300);
  scroll();
  const latest = nodes['chat-latest'].props;
  assert.equal(latest.type, 'button');
  assert.ok(React.Children.toArray(latest.children).some(child => typeof child === 'string' && child.trim() === 'Latest'));
  act(() => latest.onClick());
  assert.equal(log.scrollTop, 900);
  assert.equal(nodes['chat-latest'], undefined);
  scroll(500);
  log.clientHeight = 588; // 12px left, but the reader did not move.
  resize();
  scroll();
  assert.ok(nodes['chat-latest']);
  log.scrollHeight += 100;
  resize();
  assert.equal(log.scrollTop, 500);
  log.scrollTop = 612;
  resize(); // Don't consume the pending downward scroll.
  scroll();
  assert.equal(nodes['chat-latest'], undefined);
  log.scrollHeight += 100;
  resize();
  assert.equal(log.scrollTop, 712);
});

for (const order of ['before', 'after']) {
  test(`scrollback survives a clamp notified ${order} resize`, async t => {
    const { log, nodes, scroll, resize } = await chat(t);
    scroll(500);
    log.scrollHeight = 600;
    log.scrollTop = 400;
    if (order === 'before') scroll();
    resize();
    if (order === 'after') scroll();
    log.scrollHeight = 640;
    resize();
    assert.equal(log.scrollTop, 400);
    assert.ok(nodes['chat-latest']);
    scroll(440); // Below the pre-clamp position, but an intentional return.
    assert.equal(nodes['chat-latest'], undefined);
  });
}

test('a hidden dock preserves both reading and following; changing chats resets only the transcript', async t => {
  const { log, nodes, scroll, resize, worker, type } = await chat(t);
  const hide = () => { log.clientHeight = 0; resize(); log.scrollTop = 0; scroll(); };
  const show = () => { log.clientHeight = 200; resize(); };
  hide();
  log.scrollHeight = 1200;
  worker();
  show();
  assert.equal(log.scrollTop, 1000);
  scroll(345);
  type('unsent draft');
  hide();
  log.scrollHeight = 1500;
  worker();
  show();
  assert.equal(log.scrollTop, 345);
  assert.ok(nodes['chat-latest']);
  const select = value => act(() => nodes['session-select'].props.onChange({ target: { value } }));
  select('other');
  assert.equal(nodes['chat-latest'], undefined);
  assert.equal(nodes['chat-input'].props.value, '');
  assert.ok(nodes.welcome);
  select('main');
  assert.equal(log.scrollTop, 1300);
  assert.equal(nodes['chat-input'].props.value, 'unsent draft');
});

test('an admitted turn resumes, activity grows in place, queuing does not resume', async t => {
  const app = await chat(t);
  const { log, nodes, send, scroll } = app;
  scroll(200);
  await send('first');
  assert.equal(log.scrollTop, 700);
  assert.ok(nodes['send-btn stop-turn']);
  log.scrollHeight = 1200;
  app.activity('Working');
  assert.equal(log.scrollTop, 1000);
  log.scrollHeight = 1400;
  app.activity('A longer update in the same turn');
  assert.equal(log.scrollTop, 1200);
  scroll(240);
  await send('later');
  assert.ok(nodes['queue-row']);
  log.scrollHeight += 100;
  app.activity('Still working');
  assert.equal(log.scrollTop, 240);
  assert.ok(nodes['chat-latest']);
});
