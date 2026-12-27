import { cliStop } from './cli-stop.mjs';
import { publicEvent } from './turn-activity.mjs';
import { detectMissingEnvVars, eventSecretNames, redactSecretText } from './secret-requests.mjs';

export function chatLaunch({ projectRoot, session, prompt, model, provider }, createHash) {
  // Hermes freezes the route and cwd at creation. Keep one gateway session
  // per route behind the same visible chat, even when auto-routing changes.
  const key = JSON.stringify([projectRoot, session, provider, model]);
  const title = "devtonic-" + createHash("sha256").update(key).digest("hex").slice(0, 24);
  // The same per-turn event stream on resume and create. Only creation may
  // override the route and cwd. Plain -z hides dispatches until the turn ends.
  const args = ["--cli", "chat", "--format", "stream-json", "-Q", "-q", prompt, "--continue", title];
  const createArgs = [...args, "--create-if-missing"];
  if (projectRoot) createArgs.push("--in", projectRoot);
  if (model) createArgs.push("-m", model);
  if (provider) createArgs.push("--provider", provider);
  return { args, createArgs };
}

// Read the CLI's JSONL protocol, never the shared agent.log. Tool arguments,
// output and partial deltas are not messages and must not enter chat history.
export function runChat({ args, createArgs }, { start, interrupt, onWorker, onStep, onReply, onMissing, onEvent }) {
  let current, control, stopped = false;
  function launch(argv) {
    let proc;
    try { proc = start(argv); }
    catch { onReply('Could not start Hermes. Check the installation and project folder.', 'error'); return; }
    current = proc;
    control = cliStop(proc, args, interrupt, finish);
    const dispatches = new Set();
    const missing = new Set();
    const collect = names => { for (const name of names) if (missing.size < 16) missing.add(name); };
    let stderr = '', fragments = '';
    let buffer = '', accepted = false;
    function finish(text, outcome = 'error') {
      if (current !== proc) return;
      control.dispose();
      current = null;
      if (!stopped && outcome !== 'stopped') {
        collect(detectMissingEnvVars(stderr));
        if (missing.size) onMissing?.([...missing]);
      }
      onReply(redactSecretText(text) || 'Check Secrets for the requested environment variables.',
        missing.size && !stopped ? 'blocked' : outcome);
    }
    function line(raw) {
      if (current !== proc) return;
      let event;
      try { event = JSON.parse(raw); } catch { return; }
      if (!publicEvent(event)) return;
      onEvent?.(event);
      if (event?.type === 'result') {
        const error = typeof event.error === 'string' ? event.error : '';
        if (argv === args && !stopped && !accepted && !event.text && !event.session_id && event.exit_code === 1 &&
            error.startsWith(`No session found matching '${args.at(-1)}'.`)) {
          control.dispose();
          current = null;
          launch(createArgs);
          return;
        }
        const text = typeof event.text === 'string' ? event.text.trim() : '';
        collect(detectMissingEnvVars(fragments,{ explicitOnly:!!text }));
        collect(eventSecretNames(event));
        if (control.detached) finish('Hermes detached. Check the running task before resuming.');
        else if (event.exit_code === 130 || (stopped && !control.gateway)) finish('Chat interrupted. Background work may still be running.', 'stopped');
        else if (text) finish(text, event.exit_code === 0 && !error ? 'success' : 'error');
        else if (event.exit_code === 3) finish('Hermes needs input before it can continue. Check the task before retrying.');
        else if (event.exit_code) finish(`Hermes could not finish this turn (exit ${event.exit_code}). Check Workers before retrying.`);
        else finish('Hermes ended the turn without a summary. Check Workers for any background tasks.');
        return;
      }
      const names = eventSecretNames(event);
      collect(names);
      if (event?.session_id || (event?.type && event.type !== 'system')) accepted = true;
      if (event?.type === 'text') {
        const delta = event.text ?? event.delta;
        if (typeof delta === 'string') fragments = (fragments + delta).slice(-16000);
      }
      if (event?.type === 'tool_use' && event.tool_call_id && event.name === 'terminal' && /\bdispatch-fix\.sh\b/.test(event.input?.command)) {
        dispatches.add(event.tool_call_id);
      }
      if (event?.type !== 'tool_result') return;
      const output = typeof event.output === 'string' ? event.output : '';
      let result = event.output;
      if (output) try { result = JSON.parse(output); } catch { /* Truncated terminal output. */ }
      const failed = !!(event.is_error || result?.exit_code || result?.error);
      const tool = /^[a-zA-Z][\w.-]{0,63}$/.test(event.name ?? '') ? event.name : 'Tool';
      onStep?.({ icon: failed ? '✕' : '✓', kind: failed ? 'error' : 'tool',
        text: `${tool} · ${((event.duration_ms || 0) / 1000).toFixed(1)}s` });
      if (event.name !== 'terminal') return;
      const stdout = typeof result?.output === 'string' ? result.output : output;
      if (!dispatches.delete(event.tool_call_id)) return;
      for (const match of stdout.matchAll(/(?:^|\n)DISPATCHED ([\w.-]+) pid=([1-9]\d*) state=.+/g)) {
        onWorker({ id: match[1], pid: Number(match[2]) });
      }
    }
    proc.stdout.setEncoding('utf8').on('data', chunk => {
      const lines = (buffer + chunk).split('\n');
      buffer = lines.pop();
      for (const raw of lines) line(raw);
    });
    proc.stderr.setEncoding('utf8').on('data', chunk => {
      if (current !== proc) return;
      const lines = (stderr + chunk).split('\n');
      stderr = lines.pop().slice(-4096);
      for (const line of lines) collect(detectMissingEnvVars(line));
    });
    proc.once('error', () => finish('Could not start Hermes. Check the installation and project folder.'));
    proc.once('close', (code, signal) => {
      if (buffer) line(buffer);
      // A lost WebSocket has neither a code nor a signal: don't start the
      // next turn on an unconfirmed stop.
      if (!control.gateway && (signal === 'SIGINT' || (stopped && (signal || code != null)))) {
        finish('Chat interrupted. Background work may still be running.', 'stopped');
      }
      else finish(`Hermes disconnected before sending a reply${signal ? ` (${signal})` : ''}. Check Workers before retrying.`);
    });
  }
  launch(args);
  return () => {
    if (!current || stopped) return;
    stopped = true;
    control.stop();
  };
}
