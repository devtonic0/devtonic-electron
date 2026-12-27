import test from 'node:test';
import assert from 'node:assert/strict';
import { providerChoices, settingsChoices, watchChanges } from '../src/hermes-sync.mjs';

const fallback = { old: {models:['legacy']}, chat: {models:['retired']} };
test('Hermes owns the choices; preserve custom/current and fall back offline', () => {
  const live = { chat: {models:['new']}, next: {models:['next-v2']} };
  const choices = providerChoices(fallback, live, 'custom');
  assert.deepEqual(choices.chat.models, ['new']);
  assert.deepEqual(choices.next.models, ['next-v2']);
  assert.ok(choices.custom);
  assert.ok(!choices.old);
  assert.deepEqual(providerChoices(fallback, {}, 'chat'), fallback);
});
test('updates existing selectors and adds newly supported ones without duplicating fields', () => {
  const base = [{section:'display',items:[{key:'display.skin', type:'select', options:['old']}]}];
  const fields = {'display.skin':['new'], 'terminal.runtime':['alpha','beta']};
  const items = settingsChoices(base, fields).flatMap(s => s.items);
  assert.deepEqual(items.map(x => x.options), [['new'], ['alpha','beta']]);
  assert.deepEqual(settingsChoices(base, {}), base);
});
test('refresh only on a change, retry failures, and pick up changes during a read', async () => {
  let revision=1, calls=0;
  const check=watchChanges(() => revision, async () => {
    calls++;
    if(calls === 1) return false;
    if(calls === 2) revision++;
    return true;
  });
  await check(); await check(); await check(); await check();
  assert.equal(calls,3);
  revision++; await Promise.all([check(),check()]); assert.equal(calls,4);
});
