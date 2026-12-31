import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { compileFunction } from 'node:vm';
import { buildSync } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// Keep one copy of CodeMirror across the editor, Emmet and tests. No renderer,
// filesystem bridge, AI provider or desktop profile is needed.
const entry = new URL('../src/panels/CodeEditor.jsx', import.meta.url);
const bundle = buildSync({ stdin: { resolveDir: fileURLToPath(new URL('.', entry)), loader: 'jsx',
  contents: readFileSync(entry, 'utf8') + `
    export { baseExtensions, EditorState, EditorStatus, nextError, inspectError, setProjectProblems };
    export { language, syntaxTreeAvailable } from '@codemirror/language';
    export { TreeFragment } from '@lezer/common';
    export { forceLinting, forEachDiagnostic } from '@codemirror/lint';
    export { undo } from '@codemirror/commands';
    export { ViewPlugin, runScopeHandlers } from '@codemirror/view';
    export { autocompletion, completionStatus, currentCompletions, selectedCompletion } from '@codemirror/autocomplete';
  ` }, external: ['react', 'lucide-react'], platform: 'node', loader: { '.css': 'empty' }, bundle: true, write: false });
const mod = {};
compileFunction(bundle.outputFiles[0].text, ['module', 'require'])(mod, createRequire(import.meta.url));
const { baseExtensions, EditorState, language, syntaxTreeAvailable, forceLinting, forEachDiagnostic, undo,
  ViewPlugin, runScopeHandlers, autocompletion, completionStatus, currentCompletions, selectedCompletion } = mod.exports;
function open(path, text = '') {
  const view = { focus() {}, plugin: () => null,
    dispatch: spec => { view.state = spec.state || view.state.update(spec).state; } };
  view.state = EditorState.create({ doc: text, extensions: baseExtensions(path, () => {}, text, () => {}) });
  return view;
}
function status(view) {
  return renderToStaticMarkup(React.createElement(mod.exports.EditorStatus, { view }));
}
async function lint(view, host = { plugin: spec => spec.create(view) }) {
  forceLinting(host);
  await Promise.resolve();
  const errors = [];
  forEachDiagnostic(view.state, (error, from, to) => errors.push({ ...error, from, to }));
  return errors;
}

test('extensionless scripts and data get the real grammar, including env and versioned interpreters', () => {
  for (const [text, grammar] of [
    ['#!/usr/bin/env -S python3.12 -u\nprint(42)', 'python'],
    ['#!/opt/bin/node\nconsole.log(1)', 'javascript'],
    ['\uFEFF#!/usr/bin/env ts-node\nconst value: number = 3;', 'typescript'],
    ['def run(value):\n    return value', 'python'], ['const run = () => true;', 'javascript'],
    ['export interface Row { key: string }', 'typescript'], ['  {"answer": 42}', 'json'],
    ['[ {"active": true} ]', 'json'], ['<!doctype html>\n<html></html>', 'html'],
    ['<?xml version="1.0"?><doc/>', 'xml'], ['fn main() {}', 'rust'], ['#include <iostream>\nint main() {}', 'cpp'],
  ]) assert.equal(open('bin/run', text).state.facet(language)?.name, grammar, text);
});

test('status names the detected language; a filename wins over conflicting content', () => {
  for (const [path, name] of [
    ['src/view.TSX', 'TSX'], ['a.jsx', 'JSX'], ['view.mts', 'TypeScript'], ['app.cjs', 'JavaScript'],
    ['lib/stub.pyi', 'Python'], ['src/main.rs', 'Rust'], ['style.css', 'CSS'], ['file.svg', 'SVG'],
    ['docs/README.md', 'Markdown'], ['queries.sql', 'SQL'], ['data.json', 'JSON'], ['dir/config.jsonc', 'JSONC'],
    ['web/Dockerfile', 'Dockerfile'], ['app/Makefile', 'Makefile'], ['.bashrc', 'Shell'], ['.zshrc', 'Shell'],
    ['Cargo.toml', 'TOML'], ['workflow.yml', 'YAML'], ['lib\\view.cpp', 'C++'], ['setup.sh', 'Shell'],
  ]) assert.ok(status(open(path, '#!/bin/python3\nprint(42)')).includes(`>${name}</span>`), path);
  assert.match(status(open('bin/task', '#!/usr/bin/env bash\necho ok')), />Shell<\/span>/);
});

test('unrelated interpreters, prose and evidence beyond the sample stay plain text', () => {
  for (const text of ['Please import the data.', 'A list:\n- one\n- two', '#!/usr/bin/other python\nconst n = 1;',
    ' '.repeat(5000) + 'def hidden():\n    pass']) {
    const view = open('note.unknown', text);
    assert.equal(view.state.facet(language), null);
    assert.match(status(view), />Plain text<\/span>/);
  }
});

test('editing an extensionless buffer re-detects in place, including undo', () => {
  const view = open('run');
  const text = '#!/usr/bin/python3\nprint(1)';
  view.dispatch({ changes: { from: 0, insert: text }, selection: { anchor: text.length } });
  assert.equal(view.state.facet(language)?.name, 'python');
  assert.equal(view.state.selection.main.head, text.length);
  assert.match(status(view), />Python<\/span>/);
  assert.ok(undo(view));
  assert.equal(view.state.doc.length, 0);
  assert.equal(view.state.facet(language), null);
  assert.match(status(view), />Plain text<\/span>/);
});

test('strict JSON reports a navigable error at the UTF-16 offset and clears after repair', async () => {
  const source = '{"💡": true,\n "broken": }';
  const view = open('config.json', source);
  const errors = await lint(view);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].from, source.indexOf('}'));
  assert.match(status(view), /<button[^>]*class="code-problems"[^>]*aria-label="1 error[^"\n]*next error/i);
  mod.exports.nextError(view);
  assert.equal(view.state.selection.main.from, errors[0].from);
  view.dispatch({ changes: { from: errors[0].from, insert: 'false' } });
  assert.deepEqual(await lint(view), []);
  assert.doesNotMatch(status(view), /code-problems/);
});

test('skip unrelated grammars, fenced examples and lenient configs but not strict JSON', async () => {
  const sample = '# Example\n\n```js\nconst unfinished = ;\n```';
  const view = open('instructions', sample);
  assert.match(status(view), />Markdown<\/span>/);
  assert.deepEqual(await lint(view), []);
  const comments = '{\n  // comment\n  "item": 1,\n}';
  assert.equal((await lint(open('package.json', comments))).length, 1);
  for (const path of ['settings.jsonc', 'tsconfig.base.json', 'jsconfig.json', '.vscode/settings.json', '.eslintrc',
    'config.json5', 'site.vue', 'page.svelte', 'style.scss', 'style.sass', 'style.less', 'README.md', 'run.sh', 'notes.txt']) {
    assert.deepEqual(await lint(open(path, comments)), [], path);
  }
});

test('grammar errors follow edits and undo without running project checks', async () => {
  for (const [path, good, bad] of [
    ['lib.js', 'const ok = 1;', 'const broken = ;'],
    ['main.ts', 'interface Row { id: number }', 'const item: number = ;'],
    ['main.tsx', 'const v = <div />;', 'const v = <div;'],
    ['run', '#!/usr/bin/env python3\nprint(42)', '#!/usr/bin/env python3\ndef missing(:\n    pass'],
    ['main.rs', 'fn main() {}', 'fn main( { let n = ; }'],
    ['app.cpp', 'int main() { return 0; }', 'int main( { return 0; }'],
    ['app.css', 'body { color: black; }', 'body { color: black; '],
    ['site.html', '<ul><li>a<li>b</ul>', '<div></span>'],
    ['data.xml', '<doc>ok</doc>', '<doc></oops>'],
  ]) {
    const view = open(path, good);
    assert.deepEqual(await lint(view), [], path);
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: bad } });
    const errors = await lint(view);
    assert.ok(errors.length, path);
    for (const problem of errors) {
      assert.equal(problem.severity, 'error');
      assert.ok(problem.message.length > 5);
      assert.ok(problem.from >= 0 && problem.to >= problem.from && problem.to <= bad.length);
    }
    assert.ok(undo(view));
    assert.deepEqual(await lint(view), [], path);
  }
});

test('a project warning on the last line does not hide a syntax error at EOF', async () => {
  const view = open('example.py', 'value = ');
  mod.exports.setProjectProblems(view, [{ line: 1, sev: 'warn', text: 'Review this assignment' }]);
  const both = await lint(view);
  assert.deepEqual(both.map(d => d.source), ['Project', 'Line 1']);
  assert.match(status(view), /1 error/);
  mod.exports.nextError(view);
  assert.equal(view.state.selection.main.from, view.state.doc.length);
});

test('project warnings coexist with syntax checks but are not counted by the jump button', async () => {
  const view = open('main.js', 'const a = 1;\nconst amount =   ;');
  mod.exports.setProjectProblems(view, [{ line: 1, sev: 'warn', text: 'project-only warning' }]);
  const errors = await lint(view);
  assert.equal(errors.length, 2);
  assert.equal(errors[0].message, 'project-only warning');
  assert.equal(view.state.sliceDoc(errors[1].from, errors[1].to), ';');
  assert.match(status(view), /1 error/);
  view.dispatch({ changes: { from: errors[1].from, insert: '2' } });
  assert.deepEqual((await lint(view)).map(d => d.message), ['project-only warning']);
  assert.doesNotMatch(status(view), /code-problems/);
  mod.exports.setProjectProblems(view, []);
  assert.deepEqual(await lint(view), []);
});

test('click the correct marker, then wrap to the next error without editing', async () => {
  const view = open('work.js', 'const bad = ;\nconst alsoBad = ;');
  const doc = view.state.doc;
  const [first, second] = await lint(view);
  const hover = [];
  view.plugin = () => ({ activateHover: (_, offset) => hover.push(offset) });
  view.documentTop = 30;
  view.lineBlockAtHeight = y => doc.line(y >= 20 ? 2 : 1);
  const marker = { closest: () => marker, matches: () => true, getBoundingClientRect: () => ({ top: 51, height: 12 }) };
  mod.exports.inspectError(view, marker);
  assert.equal(view.state.selection.main.from, second.from);
  assert.equal(hover.at(-1), second.from);
  mod.exports.nextError(view);
  assert.equal(view.state.selection.main.from, first.from);
  assert.equal(hover.at(-1), first.from);
  assert.equal(view.state.doc, doc);
});

test('an edit before a partial parse does not turn its cutoff into a real syntax error', () => {
  const { TreeFragment } = mod.exports;
  const parser = open('long.js').state.facet(language).parser;
  const prefix = 'const broken = ;\nfunction run() {\n' + '  work();\n'.repeat(193);
  const source = prefix + '  work();\n'.repeat(900) + '}\nconst last = ;';
  // Reproduce a slow first paint without depending on the runner's speed.
  const partial = parser.startParse(source);
  partial.stopAt(prefix.length - 1);
  let tree;
  do { tree = partial.advance(); } while (!tree);
  assert.ok(tree.length < source.length);
  const fragments = TreeFragment.applyChanges(TreeFragment.addTree(tree, [], true),
    [{ fromA: 0, toA: 0, fromB: 0, toB: 1 }]);
  const errors = [];
  parser.parse(' ' + source, fragments).iterate({ enter(node) {
    if (node.type.isError) errors.push(node.from);
  } });
  assert.deepEqual(errors, [source.indexOf(';') + 1, source.lastIndexOf(';') + 1]);
});

test('idle parsing finds both ends of long scripts and cancels work on edit', async () => {
  const long = 'const broken = ;\nfunction run() {\n' + '  work();\n'.repeat(15_360) + '}\nconst last = ;';
  const view = open('long.js', long);
  const idle = new Set(), plugins = new Map();
  view.dom = { ownerDocument: { defaultView: {
    requestIdleCallback(run) { idle.add(run); return run; }, cancelIdleCallback(run) { idle.delete(run); },
  } } };
  view.plugin = spec => {
    if (!plugins.has(spec)) plugins.set(spec, spec.create(view));
    return plugins.get(spec);
  };
  const dispatch = view.dispatch;
  view.dispatch = spec => {
    const startState = view.state;
    dispatch(spec);
    const { state } = view;
    for (const plugin of plugins.values()) plugin.update?.({ startState, state, docChanged: startState.doc !== state.doc });
  };
  try {
    assert.deepEqual(await lint(view, view), []);
    assert.ok(!syntaxTreeAvailable(view.state));
    const [stale] = idle;
    view.dispatch({ changes: { from: 0, insert: ' ' } });
    assert.equal(idle.size, 0);
    await lint(view, view);
    stale({ timeRemaining: () => 5 });
    assert.equal(idle.size, 1);
    let calls = 0;
    for (const run of idle) {
      assert.ok(++calls <= 300);
      idle.delete(run);
      run({ timeRemaining: () => 5 });
    }
    assert.deepEqual((await lint(view, view)).map(e => e.from), [long.indexOf(';') + 1, long.lastIndexOf(';') + 1]);
    assert.ok(syntaxTreeAvailable(view.state));
  } finally { for (const plugin of plugins.values()) plugin.destroy?.(); }
  assert.deepEqual(await lint(open('huge.js', long.repeat(2))), []);
});

const press = (view, key, shiftKey = false) => runScopeHandlers(view, { key, shiftKey }, 'editor');
async function type(view, insert) {
  const from = view.state.doc.length;
  view.dispatch({ changes: { from, insert }, selection: { anchor: from + insert.length }, userEvent: 'input.type' });
  if (completionStatus(view.state) === 'pending') {
    autocompletion().find(extension => extension instanceof ViewPlugin).create(view);
    await Promise.resolve();
  }
  return currentCompletions(view.state).map(option => option.label);
}

test('Tab accepts the selected suggestion immediately, with a single undo step', async () => {
  const view = open('main.py');
  await type(view, 'prin');
  assert.equal(selectedCompletion(view.state)?.label, 'print');
  assert.ok(press(view, 'Tab'));
  assert.equal(view.state.doc.toString(), 'print');
  assert.equal(completionStatus(view.state), null);
  assert.ok(undo(view));
  assert.equal(view.state.doc.toString(), 'prin');
});

test('same-file identifiers work with arrows and do not leak across files, comments or strings', async () => {
  const source = 'launchPreview launchProject launchProject\n';
  const view = open('tasks.txt', source);
  assert.deepEqual(await type(view, 'laun'), ['launchPreview', 'launchProject']);
  assert.ok(press(view, 'ArrowDown'));
  assert.equal(selectedCompletion(view.state)?.label, 'launchProject');
  assert.ok(press(view, 'Tab'));
  assert.equal(view.state.doc.toString(), source + 'launchProject');
  assert.deepEqual(await type(open('other.txt'), 'laun'), []);
  const code = open('main.js', '// previewComment\nconst item = { previewName: "previewValue" };\nitem.');
  assert.deepEqual(await type(code, 'previ'), ['previewName']);
  assert.ok(press(code, 'Tab'));
  assert.equal(code.state.doc.line(3).text, 'item.previewName');
});

test('native completions, file identifiers and supplemental words work together', async () => {
  for (const [path, source, prefix, expected] of [
    ['app.js', 'const customEntry = 3;\n', 'customE', 'customEntry'],
    ['app.js', '', 'cons', 'const'], ['app.ts', '', 'conso', 'console'],
    ['app.jsx', 'console.', 'lo', 'log'], ['script.py', '', 'retu', 'return'],
    ['data.json', '{"ready": ', 'tru', 'true'], ['lib.rs', '', 'stru', 'struct'],
    ['lib.cpp', '', 'namesp', 'namespace'], ['run', '#!/bin/bash\n', 'expo', 'export'],
  ]) {
    const options = await type(open(path, source), prefix);
    assert.equal(options.filter(label => label === expected).length, 1, `${path}: ${options}`);
  }
  assert.deepEqual(await type(open('main.js', 'const localVariable = 3;\n// '), 'localV'), []);
  assert.deepEqual(await type(open('main.py'), 'conso'), []);
});

test('Escape dismisses, Tab indents, Shift-Tab dedents, Enter keeps a newline', async () => {
  const view = open('name.txt', 'projectName\n');
  await type(view, 'proje');
  assert.equal(completionStatus(view.state), 'active');
  assert.ok(press(view, 'Escape'));
  assert.equal(completionStatus(view.state), null);
  assert.ok(press(view, 'Tab'));
  assert.equal(view.state.doc.toString(), 'projectName\n  proje');
  assert.ok(press(view, 'Tab', true));
  assert.equal(view.state.doc.toString(), 'projectName\nproje');
  await type(view, 'c');
  assert.equal(completionStatus(view.state), 'active');
  assert.ok(press(view, 'Enter'));
  assert.equal(view.state.doc.toString(), 'projectName\nprojec\n');
});

test('fully typed words fall through to indent, while snippets and Emmet still expand', async () => {
  const view = open('main.py');
  await type(view, 'prin');
  await type(view, 't');
  assert.ok(press(view, 'Tab'));
  assert.equal(view.state.doc.toString(), '  print');
  assert.equal(completionStatus(view.state), null);
  assert.ok(undo(view));
  assert.equal(view.state.doc.toString(), 'print');
  const snippet = open('main.py');
  await type(snippet, 'def');
  assert.ok(press(snippet, 'Tab'));
  assert.equal(snippet.state.doc.line(1).text, 'def name(params):');
  assert.ok(press(snippet, 'Tab'));
  assert.equal(snippet.state.sliceDoc(snippet.state.selection.main.from, snippet.state.selection.main.to), 'params');
  const markup = open('index.html');
  await type(markup, 'p');
  assert.ok(press(markup, 'Tab'));
  assert.equal(markup.state.doc.toString(), '<p></p>');
});
