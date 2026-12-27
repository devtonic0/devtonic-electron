const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

test('web links leave the workspace intact; unsafe schemes never reach the OS', () => {
  const view = new EventEmitter();
  view.setWindowOpenHandler = fn => { view.popup = fn; };
  const opened = [];
  const { protectNavigation } = require('../electron/navigation.cjs');
  protectNavigation(view, url => opened.push(url));
  for (const url of ['https://example.org/a?q=1', 'file:///etc/hosts', 'javascript:void(0)', 'data:text/html,test', 'invalid']) {
    let blocked = false;
    view.emit('will-navigate', { preventDefault() { blocked = true; } }, url);
    assert.ok(blocked);
  }
  for (const url of ['http://localhost:3000', 'file:///a']) assert.equal(view.popup({ url }).action, 'deny');
  assert.deepEqual(opened, ['https://example.org/a?q=1', 'http://localhost:3000/']);
});
