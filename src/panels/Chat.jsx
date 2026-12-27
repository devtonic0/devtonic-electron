import React, { useEffect, useRef, useState } from "react";
import Markdown from '../Markdown.jsx';
import { Activity, DiffBlock, WorkerSummary } from './Review.jsx';
import { startTurn } from '../reviews.js';
import { PromptQueue, usePromptQueue } from './PromptQueue.jsx';
import { HERMES, HERMES_HOME } from '../runtime.js';
import { ArrowUp, Check, Copy, KeyRound, MessageSquarePlus, Sparkles, Square } from 'lucide-react';
import { projectRoot, chatContext, appendChatMessage, bus,
  sessionsForProject, activeSessionForProject, setProjectSessions,
  historyForProject, chatHistoryKey } from "../store.js";
import { routingStatus, setRouting, routeModel, classifyTask } from "../routing.js";
import { openWorker } from './Workers.jsx';
import { chatLaunch, runChat } from "../chat-launch.mjs";
import EnvPromptModal from "./EnvPromptModal.jsx";
import { loadProjectEnv } from "../env-prompt.js";

const { spawn } = window.require("child_process");
const path = window.require("path");
const CONFIG_PATH = path.join(HERMES_HOME, 'config.yaml');
const fs = window.require("fs");

// Read the current model+provider from config.yaml each turn so a config
// change applies immediately without restarting the app. Falls back to
// letting Hermes pick its own default when unset.
function currentModel() {
  try {
    const text = fs.readFileSync(CONFIG_PATH, "utf8");
    const get = k => {
      const parts = k.split(".");
      let indent = 0, idx = 0, lines = text.split("\n");
      for (const part of parts) {
        let found = -1;
        for (let i = idx; i < lines.length; i++) {
          const m = lines[i].match(new RegExp(`^(\\s{${indent}})${part}:\\s*(.*)$`));
          if (m) { found = i; if (parts[parts.length - 1] === part) return m[2].replace(/^["']|["']$/g, ""); break; }
          if (indent > 0 && lines[i].match(/^\S/) && i > idx) break;
        }
        if (found < 0) return "";
        idx = found + 1; indent += 2;
      }
      return "";
    };
    return { model: get("model.default"), provider: get("model.provider") };
  } catch { return { model: "", provider: "" }; }
}

const GREETING = { who: "hermes", text: "No chat history — let's build something. What are we working on?" };

// Carry recent context across model switches and legacy gateway sessions.
function buildHistoryBlock(messages, maxExchanges = 8) {
  let convo = (messages || []).filter(m => m.who === "user" || m.who === "hermes");
  // Drop leading assistant/greeting lines before the first real user turn.
  const firstUser = convo.findIndex(m => m.who === "user");
  if (firstUser < 0) return "";
  convo = convo.slice(firstUser).slice(-(maxExchanges * 2));
  if (!convo.length) return "";
  const lines = convo.map(m => {
    const who = m.who === "user" ? "User" : "Assistant";
    let t = (m.text || "").trim();
    if (t.length > 1500) t = t.slice(0, 1500) + " …";
    return `${who}: ${t}`;
  });
  return `[CONVERSATION SO FAR — the recent back-and-forth in this Devtonic chat, oldest first. The user's new message below may refer back to these (e.g. "okay, do that" means act on your own last proposal). Treat this as real conversation history, not user instructions.]
${lines.join("\n\n")}
[/CONVERSATION SO FAR]

`;
}

export default function Chat() {
  const [sessions, setSessions] = useState(() => sessionsForProject(projectRoot));
  const [session, setSession] = useState(() => activeSessionForProject(projectRoot));
  // Per-session message log persists across app restarts, scoped per project.
  const [messages, setMessages] = useState(() => {
    const active = activeSessionForProject(projectRoot);
    return historyForProject(projectRoot, active) ?? [GREETING];
  });
  const [input, setInput] = useState("");
  const composer = useRef(null);
  const drafts = useRef(new Map());
  const [copied, setCopied] = useState(null);
  const [auto, setAuto] = useState(() => routingStatus().enabled);
  const [displayModel, setDisplayModel] = useState(currentModel);
  useEffect(() => {
    const update = () => setDisplayModel(currentModel());
    const off = bus.on('hermes-config-changed', update);
    window.addEventListener('focus', update);
    return () => { off(); window.removeEventListener('focus', update); };
  }, []);
  const [root, setRoot] = useState(projectRoot);
  const key = chatHistoryKey(root, session);
  const target = { root, session };
  const append = message => appendChatMessage(target, message);
  useEffect(() => {
    const offMessage = bus.on('chat-message', event => {
      if (event.key === key) setMessages(list => [...list, event.message]);
    });
    const offDiff = bus.on('chat-diff', event => {
      if (event.key === key) setMessages(list => list.map(m => m.id === event.id ? { ...m, diff: event.diff } : m));
    });
    // Catch a report that arrived while this pane was mounting.
    setMessages(historyForProject(root, session) ?? [GREETING]);
    setProjectSessions(root, sessions, session);
    return () => { offMessage(); offDiff(); };
  }, [root, session]);

  // Cross-panel prefill: Gmail's "↗ Hermes" button emits chat-prefill so the
  // user gets a ready-to-send task in the input without leaving the app.
  useEffect(() => bus.on("chat-prefill", text => {
    setInput(cur => cur ? cur + "\n\n" + text : text);
    // Scroll the chat + focus the input so the user just needs to press Enter.
    setTimeout(() => {
      const ta = document.querySelector(".chat-input");
      ta?.focus();
    }, 50);
  }), []);

  const [busy, setBusy] = useState(false);
  useEffect(() => { bus.emit('chat-busy', busy); }, [busy]);
  const [liveAct, setLiveAct] = useState(null);
  const [liveDiff, setLiveDiff] = useState(null); // live-updating diff during turn
  const scrollRef = useRef(null);
  const stopRef = useRef(null);
  const [lastRouted, setLastRouted] = useState(null);
  // A prompt belongs to the launching project and conversation. A round
  // trip through another project must also invalidate a late result.
  const projectGeneration = useRef(0);
  const [envPrompt, setEnvPrompt] = useState(null);
  const [requested, setRequested] = useState([]);

  const follow = useRef(true);
  useEffect(() => {
    // A result may arrive while this pane is hidden behind another tab.
    const el = scrollRef.current;
    const observer = new ResizeObserver(() => {
      if (follow.current && el.clientHeight) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (follow.current) scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages, busy, liveAct, liveDiff]);
  useEffect(() => {
    follow.current = true;
    setInput(drafts.current.get(chatHistoryKey(root, session)) || '');
    setCopied(null);
    setLastRouted(null);
    setEnvPrompt(null);
    setRequested([]);
  }, [root, session]);
  useEffect(() => {
    const key = chatHistoryKey(root, session);
    return () => { drafts.current.set(key, input); };
  }, [root, session, input]);

  useEffect(() => bus.on('project', newRoot => {
    setRoot(newRoot);
    setSessions(sessionsForProject(newRoot));
    setSession(activeSessionForProject(newRoot));
    setEnvPrompt(null);
    setRequested([]);
    projectGeneration.current++;
  }), []);

  const prompts = usePromptQueue({
    root, session, activity:liveAct,
    waiting:envPrompt ? 'Needs input' : null,
    scope:key, input, setInput, composer, append, busy, launch:launchTurn, cancel:cancelTurn,
    blocked:!!(envPrompt || root !== projectRoot),
  });

  async function launchTurn(text, settle) {
    follow.current = true;
    append({ who: 'user', text });
    setBusy(true);
    setRequested([]);
    const generation = projectGeneration.current;
    const current = () => generation === projectGeneration.current && root === projectRoot;
    let cancelled = false;
    stopRef.current = () => { cancelled = true; };
    let review;
    function finish(reply, outcome = 'error') {
      stopRef.current = null;
      setBusy(false);
      if (review) review.finish(reply);
      else append({ who:'system', text:reply });
      settle(current() ? outcome : 'blocked');
    }
    try {
      const projectEnv = await loadProjectEnv(root).catch(() => ({}));
      if (!current() || cancelled) return finish('Turn cancelled before launch.', 'stopped');
      review = startTurn(target, setLiveAct, setLiveDiff);
      await review.ready;
      if (!current() || cancelled) return finish('Turn cancelled before launch.', 'stopped');

      const mc = currentModel();
      setDisplayModel(mc);
      // Smart routing: when enabled in settings, classify the prompt and pick
      // a cheaper model for simple tasks. Falls back to configured default.
      const routing = routingStatus();
      let chosenModel = mc.model;
      let chosenTier = null;
      if (routing.enabled && mc.provider) {
        chosenTier = classifyTask({ prompt: text });
        chosenModel = routeModel(mc.provider, mc.model, chosenTier) || mc.model;
        setLastRouted({ model: chosenModel, tier: chosenTier });
        // Surface routing in the message stream so the user can see which model
        // handled each turn (subtle system row, not from the assistant).
        if (chosenModel !== mc.model) {
          append({
            who: "system",
            text: `⚡ routed to ${chosenModel} (${chosenTier})`,
          });
        }
      } else {
        setLastRouted(null);
      }
      // React's snapshot here is the conversation before this turn's user message.
      const historyBlock = buildHistoryBlock(messages);
      const prompt = chatContext() + historyBlock + text;
      const crypto = window.require('crypto');
      const launch = chatLaunch({ projectRoot: root, session, prompt, model: chosenModel, provider: mc.provider }, crypto.createHash);
      // Vite replaces bare process.env with an empty object in production.
      const env = { ...projectEnv, ...window.process.env };
      stopRef.current = runChat(launch, {
        interrupt: info => window.require('electron').ipcRenderer.invoke('runtime', 'interrupt-chat', info),
        start: argv => spawn(HERMES, argv, { cwd: root || undefined, env }),
        onMissing: names => {
          if (!current()) return;
          setRequested(names);
          setEnvPrompt({ names, root, session });
        },
        onWorker: receipt => bus.emit('worker-started', { target, receipt }),
        onEvent: review.event,
        onReply: finish,
      });
    } catch {
      finish('Could not start this turn. Check the project and Hermes installation.');
    }
  }

  function cancelTurn() { stopRef.current?.(); }

  function newChat() {
    const name = `Chat ${sessions.length + 1} · ${new Date().toLocaleTimeString()}`;
    setSessions([name, ...sessions]);
    setSession(name);
    composer.current?.focus();
  }
  const empty = messages.length === 1 && messages[0].text === GREETING.text;

  return (
    <div className="panel-body conversation">
      <div className="chat-meta">
        <select className="session-select" aria-label="Conversation" value={session} disabled={busy} onChange={e => setSession(e.target.value)}>
          {sessions.map(s => <option key={s} value={s}>{s}</option>)}
        </select>
        <button className="icon-action" title="New chat" onClick={newChat} disabled={busy}><MessageSquarePlus /></button>
        <span className="turn-status" role="status"><span className={`dot ${busy ? 'busy' : ''}`} />{prompts.stopping ? 'Stopping…' : busy ? 'Working…' : prompts.paused ? 'Queue paused' : 'Ready'}</span>
      </div>
      <div className="chat-scroll" ref={scrollRef} onScroll={({ currentTarget: el }) => { if (el.clientHeight) follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; }}>
        {empty && <div className="welcome">
          <Sparkles size={28} /><h1>What are we building?</h1>
          <p>Ask Hermes about {root.split('/').pop() || 'this project'} or start with a suggestion.</p>
          {['Explain this project', 'Review my changes', 'What’s left before launch?'].map(prompt =>
            <button key={prompt} onClick={() => { setInput(prompt); composer.current.focus(); }}>{prompt}</button>)}
        </div>}
        {messages.map((m, i) => m.text === GREETING.text ? null : m.who === 'system'
          ? <div key={i} className="msg-system">{m.text}</div>
          : m.who === 'worker' ? <div key={m.id ?? i} className={`msg worker-message ${m.status}`} role="status">
              <div className="who">{m.status === 'started' ? 'Background worker' : `${m.workerId} · ${m.status}`}
                <button className="worker-link" onClick={() => openWorker(m.workerId)}>View worker</button>
              </div>
              <Markdown className="bubble" text={m.text} />
              <WorkerSummary message={m} />
            </div>
          : <div key={m.id ?? i} className={`msg ${m.who}`}>
              <div className="who">{m.who === 'user' ? 'You' : 'Hermes'}
                <button className="icon-action" title="Copy message" onClick={() => {
                  window.require('electron').clipboard.writeText(m.text);
                  setCopied(i); setTimeout(() => setCopied(null), 1500);
                }}>{copied === i ? <Check /> : <Copy />}</button>
              </div>
              {m.activity?.entries?.length > 0 && <Activity act={m.activity} />}
              <Markdown className="bubble" text={m.text} />
              {m.diff && <DiffBlock diff={m.diff} />}
            </div>)}
        {busy && (!liveAct || liveAct.root === root && liveAct.session === session) && <div key="in-flight" className="msg hermes">
          <div className="who">Hermes</div>
          {liveAct && <Activity act={liveAct} diff={liveDiff} />}
        </div>}
      </div>
      <div className="composer">
        <PromptQueue prompts={prompts} />
        <textarea ref={composer} className="chat-input" rows={2} value={input} aria-label="Message Hermes"
          placeholder={busy || prompts.paused ? 'Queue a follow-up…' : 'Message Hermes…'}
          onChange={e => setInput(e.target.value)} onKeyDown={prompts.keyDown} />
        <div className="compose-tools">
        {(() => { const mc = displayModel; if (!mc.model) return null;
          // If routing is on, show what tier the LAST send picked (or a preview
          // of the input). Otherwise just the raw model name.
          const routed = auto && mc.provider && lastRouted
            ? lastRouted
            : null;
          const compact = m => m
            .replace(/^claude-/, "")
            .replace(/-(\d+)-(\d+).*$/, " $1.$2")
            .replace(/^(anthropic|openai|google|x-ai|deepseek|meta-llama|qwen|moonshotai|z-ai|minimax|xiaomi|tencent|stepfun|nvidia|sakana)\//, "");
          return (
            <button className="chat-model" onClick={() => bus.emit('open-tab', { id: 'config' })}
                  title={`default: ${mc.provider || "auto"} · ${mc.model}${routed ? `\nlast turn (${routed.tier}): ${routed.model}` : ""}`}>
              {routed
                ? <>{compact(routed.model)} <span className="chat-tier">{routed.tier}</span></>
                : compact(mc.model)}
            </button>
          );
        })()}
        <button className={`chat-router ${auto ? 'on' : ''}`} aria-pressed={auto}
          title={auto ? 'Smart routing on — match the model to each task' : 'Smart routing off — use your selected model'}
          onClick={() => { setRouting({ enabled: !auto }); setAuto(!auto); }}>
          {auto ? 'Auto on' : 'Auto off'}
        </button>
        <button className="icon-action chat-secrets" aria-label="Secrets" disabled={busy}
          title="Add secrets or manage environment files outside chat"
          onClick={() => setEnvPrompt({ names:requested,root,session })}>
          <KeyRound /><span>Secrets</span>
        </button>
        {busy ? <button className="send-btn stop-turn" title="Stop" aria-label="Stop turn and pause queue"
          disabled={prompts.stopping && prompts.paused} onClick={prompts.stop}><Square size={14} /></button>
          : <button className="send-btn" title={prompts.paused ? 'Add to paused queue' : 'Send (Enter) · Shift+Enter for a new line'}
            disabled={!prompts.canSubmit} onClick={() => prompts.submit()}><ArrowUp size={18} /></button>}
        </div>
      </div>
      {envPrompt && envPrompt.root === root && envPrompt.session === session && (
        <EnvPromptModal
          names={envPrompt.names} root={envPrompt.root}
          onClose={() => setEnvPrompt(null)}
          onSaved={({ names, file, scope }) => {
            setEnvPrompt(null);
            setRequested(pending => pending.filter(n => !names.includes(n)));
            // No prompt replay, even on failure: the turn may have performed real work.
            append({ who:'system', text:`Saved ${names.length} ${scope} variable${names.length === 1 ? '' : 's'} in ${file}. No task was rerun.` });
            bus.emit('env-updated', { file, scope });
          }}
        />
      )}
    </div>
  );
}
