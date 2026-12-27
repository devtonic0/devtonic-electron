import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { runChat } from '../src/chat-launch.mjs';

function turn() {
  const calls = [], found = [], replies = [], steps = [], diagnostics = [];
  const stop = runChat({args:['test'],createArgs:['new']}, {
    start: () => {
      const p = Object.assign(new EventEmitter(), { stdout:new PassThrough(), stderr:new PassThrough(), kill() {} });
      p.event = obj => { for (const byte of Buffer.from(JSON.stringify(obj)+'\n')) p.stdout.write(Buffer.from([byte])); };
      calls.push(p); return p;
    },
    onMissing: names => found.push(names), onReply: text => replies.push(text),
    onStep: step => steps.push(step), onOutput: raw => diagnostics.push(raw), onWorker: () => {},
  });
  return { proc:calls[0], stop, calls, found, replies, steps, diagnostics };
}

test('JSONL and split stderr report names once before close; no values, markers, or replay', () => {
  const { proc, calls, found, replies, steps, diagnostics } = turn();
  const a='FIXTURE_TOKEN', b='FIXTURE_KEY', c='FIXTURE_PASSWORD', d='OTHER_API_KEY';
  const sentinel = 'sensitive-fixture';
  proc.event({type:'tool_use',name:'terminal',input:{command:`Missing IGNORED_TOKEN ${sentinel}`}});
  proc.event({type:'tool_result',name:'read_file',output:`Missing IGNORED_TOKEN ${sentinel}`});
  proc.event({type:'tool_result',name:'terminal',output:JSON.stringify({exit_code:1,output:`Missing ${a}\n${sentinel}`})});
  proc.event({type:'error',message:`Missing ${b}`});
  proc.stderr.write('Missing FIXTU'); proc.stderr.write(`RE_PASSWORD\n${sentinel}`);
  proc.event({type:'result',error:`Missing ${b}`,text:`Need access.\n[[DEVTONIC_SECRETS: ${d}, ${a}]]\n${a}=${sentinel}`});
  assert.deepEqual(found, [[a,b,c,d]]);
  assert.ok(replies[0]?.includes('Need access.'));
  proc.emit('close',1);
  assert.equal(calls.length,1); assert.equal(replies.length,1);
  assert.ok(!JSON.stringify({steps,replies,diagnostics,found}).includes(sentinel));
  assert.doesNotMatch(replies[0],/DEVTONIC_SECRETS/);
});

test('text fragments can carry a complete explicit request when result has no text; stop discards it', () => {
  for (const cancelled of [true,false]) {
    const t = turn();
    t.proc.event({type:'text',text:'[[DEVTONIC_SEC'});
    t.proc.event({type:'text',text:'RETS: FIXTURE_TOKEN]]'});
    if (cancelled) t.stop();
    t.proc.event({type:'result',text:'',exit_code:cancelled ? 130 : 3});
    assert.deepEqual(t.found,cancelled ? [] : [['FIXTURE_TOKEN']]);
    assert.equal(t.replies.length,1);
  }
});

test('a result with actual work or a structured request is never a rejected resume', () => {
  for (const work of [{type:'missing_env',keys:['FIXTURE_TOKEN']}, null]) {
    const t = turn();
    if (work) t.proc.event(work);
    t.proc.event({type:'result', text:work ? '' : 'Done.', exit_code:1, error:"No session found matching 'test'."});
    assert.equal(t.calls.length,1);
  }
});

test('an explicit line carried by split stream text is not lost if result has a different summary', () => {
  const t=turn();
  t.proc.event({type:'text',text:'DEVTONIC_SECRET_'});
  t.proc.event({type:'text',text:'REQUEST: FIXTURE_TOKEN'});
  t.proc.event({type:'result',text:'Waiting for access.'});
  assert.deepEqual(t.found,[['FIXTURE_TOKEN']]);
});

test('any non-system accepted event prevents a missing-session replay', () => {
  const t=turn();
  t.proc.event({type:'assistant',text:'Done.'});
  t.proc.event({type:'result',exit_code:1,error:"No session found matching 'test'."});
  assert.equal(t.calls.length,1);
});
