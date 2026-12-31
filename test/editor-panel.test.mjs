import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { posix, win32 } from 'node:path';
import { compileFunction } from 'node:vm';
import { EventEmitter } from 'node:events';
import { transformSync } from 'esbuild';
import React from 'react';

// Drive the synchronous desktop open/save path with an in-memory filesystem.
// No profile, renderer process, credentials or real AI provider are involved.
function panel(edit = true, { windows = false, hits = ['./other', './task'] } = {}) {
  const path = windows ? win32 : posix;
  const root = windows ? 'C:\\project' : '/project';
  const task = path.join(root, 'task');
  const subscriptions = new Map(), timers = new Set(), written = [], requests = [];
  const values = [];
  let cursor;
  const useState = initial => {
    const i = cursor++;
    if (!(i in values)) values[i] = typeof initial === 'function' ? initial() : initial;
    return [values[i], change => { values[i] = typeof change === 'function' ? change(values[i]) : change; }];
  };
  const useRef = initial => useState({ current: initial })[0];
  const useCallback = (fn, deps) => {
    const slot = useRef(null);
    if (!slot.current || deps.some((d, i) => d !== slot.current.deps[i])) slot.current = { fn, deps };
    return slot.current.fn;
  };
  const useEffect = (setup, keys) => {
    const ref = useRef(null);
    if (keys && ref.current && keys.every((key, i) => ref.current.keys?.[i] === key)) return;
    ref.current?.cleanup?.();
    ref.current = { keys, cleanup: setup() };
  };
  const on = (key, fn) => { subscriptions.set(key, fn); return () => subscriptions.delete(key); };
  const fixes = [], alerts = [], files = new Map();
  const read = p => files.get(path.normalize(p)) ?? 'text:' + path.normalize(p);
  const fs = { writeFileSync(p, text) { written.push([p, text]); files.set(path.normalize(p), text); }, readFileSync: read,
    existsSync: p => p.endsWith('/eslint') };
  const searches = [];
  const child = { spawn() {
    const proc = Object.assign(new EventEmitter(), { stdout: new EventEmitter() });
    searches.push(proc);
    return proc;
  }, execFile(command, args, options, done) {
    if (command === 'rg') return done(null, hits.map(file => `${file}:1:text`).join('\n'));
    assert.equal(command, root + '/node_modules/.bin/eslint');
    done(null, JSON.stringify([{ filePath: task, messages: [{ severity: 2, line: 1, message: 'broken' }] }]));
  } };
  const win = { require: name => ({ fs, path, child_process: child })[name], confirm: () => false,
    addEventListener: on, removeEventListener: key => subscriptions.delete(key) };
  function Editor() {}
  const modules = {
    react: { ...React, useState, useRef, useEffect, useLayoutEffect: useEffect, useMemo: fn => fn(), useCallback },
    '../store.js': { projectRoot: root, bus: { on }, scanTree: () => ({ links: [], nodes: [] }), readFileSafe: read },
    '../llm.js': { ghostComplete: data => requests.push(data), fixProblem: () => new Promise(resolve => fixes.push(resolve)) },
    '../runtime.js': {}, './CodeEditor.jsx': Editor,
    'lucide-react': new Proxy({}, { get: () => 'span' }),
  };
  const code = readFileSync(new URL('../src/panels/Code.jsx', import.meta.url), 'utf8');
  const mod = {};
  compileFunction(transformSync(code, { loader: 'jsx', format: 'cjs' }).code,
    ['module', 'require', 'window', 'setTimeout', 'clearTimeout', 'alert'])(mod, id => modules[id], win,
      fn => { timers.add(fn); return fn; }, fn => timers.delete(fn), text => alerts.push(text));
  function render(match = element => element.type === Editor) {
    cursor = 0;
    function visit(element) {
      if (!React.isValidElement(element)) return;
      if (match(element)) return element.props;
      return React.Children.toArray(element.props.children).map(visit).find(Boolean);
    }
    return visit(mod.exports.default());
  }
  render();
  subscriptions.get('open-file')(task);
  if (edit) render().onChange('const local = 1;\nloc');
  render();
  function replace() {
    render(n => n.props.placeholder === 'Search code…').onChange({ target: { value: 'text' } });
    render(n => n.props.title === 'search & replace').onClick();
    render(n => n.props.placeholder === 'replace with…').onChange({ target: { value: 'new' } });
    render(n => n.props.className === 'send-btn replace-btn').onClick();
  }
  return { render, timers, requests, subscriptions, written, fixes, searches, replace, alerts, task };
}

test('typing and waiting never forwards the editor to an AI service', async () => {
  const { timers, requests } = panel();
  for (const timer of timers) await timer();
  assert.deepEqual(requests, []);
});

test('refusing a new file from the event bus leaves the dirty editor and Ctrl+S target intact', () => {
  const { subscriptions, render, written } = panel();
  subscriptions.get('open-file')('/project/other.py');
  assert.equal(render().path, '/project/task');
  subscriptions.get('keydown')({ key: 's', ctrlKey: true, preventDefault() {} });
  assert.deepEqual(written, [['/project/task', 'const local = 1;\nloc']]);
});

test('Replace All refuses the entire batch before writing when a later target is dirty', () => {
  for (const options of [{}, { windows: true, hits: ['./other', '.\\task'] }]) {
    const p = panel(true, options);
    p.replace();
    assert.deepEqual(p.written, []);
    assert.deepEqual(p.alerts, []);
    assert.match(p.render(n => n.props.className === 'ai-status').children, /save.*replac/i);
    assert.equal(p.render().value, 'const local = 1;\nloc');
  }
});

test('Replace All updates a clean native Windows target once and leaves unrelated drafts alone', () => {
  const p = panel(false, { windows: true, hits: ['.\\task', './task'] });
  p.replace();
  assert.deepEqual(p.written, [[p.task, 'new:' + p.task]]);
  assert.equal(p.render().value, 'new:' + p.task);
  assert.equal(p.render(n => n.props.title === 'Ctrl+S').disabled, true);
  const other = panel(true, { hits: ['./other'] });
  other.replace();
  assert.deepEqual(other.written, [['/project/other', 'new:/project/other']]);
  assert.equal(other.render().value, 'const local = 1;\nloc');
});

test('Windows Problems and Fix with AI recognize a dirty file opened with mixed separators', () => {
  const p = panel(false, { windows: true });
  p.subscriptions.get('open-file')('C:\\project/./task');
  p.render().onChange('local');
  p.render(n => n.props.children === '▲ problems').onClick();
  assert.equal(p.render().problems.length, 1);
  p.render(n => n.props.title === 'Fix with AI').onClick();
  assert.equal(p.fixes.length, 0);
  assert.match(p.render(n => n.props.className === 'ai-status').children, /save.*fix/i);
  assert.deepEqual(p.written, []);
});

test('a delayed explicit AI fix cannot overwrite new text after a project check', async () => {
  const { render, written, fixes } = panel(false);
  render(n => n.props.children === '▲ problems').onClick();
  const pending = render(n => n.props.title === 'Fix with AI').onClick();
  render().onChange('later edit');
  fixes.shift()('old fix');
  await pending;
  assert.deepEqual(written, []);
  assert.equal(render().value, 'later edit');
});

test('AI search is explicit and a late reply cannot replace a new query', () => {
  const { render, searches } = panel();
  render(n => n.props.title === 'Text search (ripgrep)').onClick();
  const input = () => render(n => n.props.placeholder === 'Ask about code…');
  input().onChange({ target: { value: 'first query' } });
  assert.equal(searches.length, 0);
  input().onKeyDown({ key: 'Enter' });
  assert.equal(searches.length, 1);
  input().onChange({ target: { value: 'new query' } });
  searches[0].stdout.emit('data', 'stale.js:5 — old match');
  searches[0].emit('close');
  assert.equal(render(n => n.props.className === 'hit-file'), undefined);
});
