import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { compileFunction } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// Exercise the renderer with real React, without launching Electron or an updater.
const entry = fileURLToPath(new URL('../src/AppUpdates.jsx', import.meta.url));
const bundle = buildSync({ entryPoints: [entry], bundle: true, platform: 'node', packages: 'external',
  loader: { '.css': 'empty' }, write: false, logLevel: 'silent' });
const mod = {};
compileFunction(bundle.outputFiles[0].text, ['module', 'require'])(mod, createRequire(entry));
const { createUpdateMonitor, UpdateContext, UpdateSettings, UpdateIndicator } = mod.exports;
const installed = { current: '3.1.4', enabled: true, phase: 'idle', version: '', progress: 0, message: '' };
const ready = { ...installed, phase: 'ready', version: '3.2.0' };
const show = (Component, status) => renderToStaticMarkup(createElement(UpdateContext.Provider,
  { value: { status } }, createElement(Component)));

test('Settings keeps the installed version, progress, errors and opt-out visible; only ready reaches the rail', () => {
  for (const phase of ['idle', 'current', 'checking', 'downloading', 'error', 'unsupported']) {
    const status = { ...installed, phase, progress: 42, message: `Fixture: ${phase}` };
    assert.equal(show(UpdateIndicator, status), '');
    const html = show(UpdateSettings, status);
    assert.match(html, /3\.1\.4/);
    assert.match(html, /role="switch"[^>]*aria-checked="true"/);
    assert.match(html, new RegExp(status.message));
    assert.match(html, /Check now/);
    assert.equal(/<button[^>]*class="tb-btn"[^>]*disabled/.test(html), ['checking', 'downloading', 'unsupported'].includes(phase));
    assert.equal(/role="switch"[^>]*disabled/.test(html), phase === 'unsupported');
    assert.equal(html.includes('<progress'), phase === 'downloading');
    if (phase === 'downloading') assert.match(html, /42%/);
  }
  for (const Component of [UpdateSettings, UpdateIndicator]) {
    assert.match(show(Component, ready), /3\.2\.0.*when you quit/i);
    const manual = show(Component, { ...ready, enabled: false, message: 'Installing automatically' });
    assert.match(manual, /enable automatic updates.*when you quit/i);
    assert.doesNotMatch(manual, /installing automatically|system authorization|restart now|quit now/i);
  }
});

test('one status poller; manual check stays opted out, old polls cannot overwrite actions, teardown stops polling', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = [];
  let reply = installed, view;
  global.window = { require: () => ({ ipcRenderer: { invoke: (...args) => { calls.push(args); return reply; } } }) };
  t.after(() => { delete global.window; });
  const monitor = createUpdateMonitor(next => { view = next; });
  await monitor.watch(false);
  assert.deepEqual(calls, [['app-updates', 'status']]);
  const old = Promise.withResolvers();
  reply = old.promise;
  t.mock.timers.tick(30_000);
  assert.equal(calls.length, 2);
  reply = { ...installed, enabled: false };
  await monitor.run('disable');
  old.resolve(ready);
  await Promise.resolve();
  assert.equal(view.status.enabled, false);
  await monitor.watch(true);
  reply = { ...reply, phase: 'checking' };
  await monitor.run('check');
  assert.equal(view.status.enabled, false);
  reply = { ...ready, enabled: false };
  t.mock.timers.tick(2000);
  await Promise.resolve();
  assert.match(show(UpdateSettings, view.status), /enable automatic updates/i);
  reply = ready;
  await monitor.run('enable');
  assert.equal(view.status.enabled, true);
  monitor.stop();
  t.mock.timers.tick(60_000);
  assert.deepEqual(calls, ['status', 'status', 'disable', 'status', 'check', 'status', 'enable'].map(action => ['app-updates', action]));
});

test('missing IPC is contained and cannot advertise a ready update', async () => {
  let view;
  const monitor = createUpdateMonitor(next => { view = next; });
  await monitor.watch(true);
  monitor.stop();
  assert.equal(view.status.phase, 'error');
  assert.equal(show(UpdateIndicator, view.status), '');
  assert.match(show(UpdateSettings, view.status), /unavailable/i);
});
