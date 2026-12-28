import { HERMES_HOME } from './runtime.js';
import React, { useEffect, useRef, useState } from "react";
import DockLayout, { isDragging } from "rc-dock";
import { GripVertical, Maximize2, Minimize2, Undo2 } from 'lucide-react';
import { defaultLayout, restoreLayout } from './dock-layout.mjs';
import "rc-dock/dist/rc-dock.css";
import Chat from "./panels/Chat.jsx";
import Review from './panels/Review.jsx';
import { beginWorkerReview, deliverWorker } from './reviews.js';
import Map3D from "./panels/Map3D.jsx";
import Flow from "./panels/Flow.jsx";
import Progress from "./panels/Progress.jsx";
import Notes from "./panels/Notes.jsx";
import Code from "./panels/Code.jsx";
import Browser from "./panels/Browser.jsx";
import Terminal from "./panels/Terminal.jsx";
import Git from "./panels/Git.jsx";
import Architecture from "./panels/Architecture.jsx";
import FeatureMap from "./panels/FeatureMap.jsx";
import Config from "./panels/Config.jsx";
import Secrets from "./panels/Secrets.jsx";
import Usage from "./panels/Usage.jsx";
import Workspace from "./panels/Workspace.jsx";
import Setup from "./panels/Setup.jsx";
import Database from "./panels/Database.jsx";
import Settings from "./panels/Settings.jsx";
import Help from "./panels/Help.jsx";
import Processes from "./panels/Processes.jsx";
import Workers, { openWorker } from "./panels/Workers.jsx";
import Servers from "./panels/Servers.jsx";
import Agents, { CurrentTasks } from './panels/Agents.jsx';
import Schedules from './panels/Schedules.jsx';
import { agentMonitor } from './agent-monitor.mjs';
import Autosetup from "./panels/Autosetup.jsx";
import Notion from "./panels/Notion.jsx";
import Alerts from "./panels/Alerts.jsx";
import Gmail from "./panels/Gmail.jsx";
import Calendar from "./panels/Calendar.jsx";
import { syncToNotion, pollForAlerts } from "./notion.js";
import { fetchUnreadEmails, getGmailStatus } from "./gmail.js";
import { notify, notifyImportantEmails } from "./notify.js";
import { createWorkerInbox } from "./worker-inbox.mjs";
import { bus, projectRoot, setProject, loadSettings, saveSettings } from "./store.js";
import Navigation, { PanelLabel } from './Navigation.jsx';
import { UpdateProvider } from './AppUpdates.jsx';

const { ipcRenderer } = window.require("electron");

const TABS = {
  chat: { id: "chat", title: "⚡ Hermes", content: <Chat />, closable: true },
  usage: { id: "usage", title: "◔ Usage", content: <Usage />, closable: true },
  // Keep the saved dock ID so existing split layouts reopen in place.
  tasks: { id: "tasks", title: "⚡ Agents", content: <Agents />, closable: true },
  plan: { id: "plan", title: "✓ Tasks", content: <CurrentTasks />, closable: true },
  schedules: { id: "schedules", title: "📅 Schedules", content: <Schedules />, closable: true },
  workers: { id: "workers", title: "⚙ Workers", content: <Workers />, closable: true },
  procs: { id: "procs", title: "⚙ Processes", content: <Processes />, closable: true },
  servers: { id: "servers", title: "🚀 Servers", content: <Servers />, closable: true },
  map: { id: "map", title: "🌐 Map", content: <Map3D />, closable: true },
  browser: { id: "browser", title: "◎ Browser", content: <Browser />, closable: true },
  arch: { id: "arch", title: "🏛 Architecture", content: <Architecture />, closable: true },
  features: { id: "features", title: "🧩 Features", content: <FeatureMap />, closable: true },
  flow: { id: "flow", title: "🗺 Flow", content: <Flow />, closable: true },
  progress: { id: "progress", title: "▣ Progress", content: <Progress />, closable: true },
  terminal: { id: "terminal", title: "❯ Terminal", content: <Terminal />, closable: true },
  git: { id: "git", title: "⎇ Git", content: <Git />, closable: true },
  review: { id: "review", title: "⎇ Git diff", content: <Review />, closable: true },
  notes: { id: "notes", title: "✎ Notes", content: <Notes />, closable: true },
  code: { id: "code", title: "⌥ Code", content: <Code />, closable: true },
  config: { id: "config", title: "⚙ Config", content: <Config />, closable: true },
  secrets: { id: "secrets", title: "🔑 Secrets", content: <Secrets />, closable: true },
  workspace: { id: "workspace", title: "⇪ Workspace", content: <Workspace />, closable: true },
  database: { id: "database", title: "🗄 Database", content: <Database />, closable: true },
  notion: { id: "notion", title: "📓 Notion", content: <Notion />, closable: true },
  alerts: { id: "alerts", title: "🔔 Alerts", content: <Alerts />, closable: true },
  gmail: { id: "gmail", title: "📧 Gmail", content: <Gmail />, closable: true },
  calendar: { id: "calendar", title: "📅 Calendar", content: <Calendar />, closable: true },
  settings: { id: "settings", title: "⚙ Settings", content: <Settings />, closable: true },
  help: { id: "help", title: "? Help", content: <Help />, closable: true },
};

const layoutKey = 'devtonic.workspace.v1';
const VisibleTabs = React.createContext([]);

// Keep a mounted module alive when it changes panes, without initializing
// hidden modules (e.g. a terminal) just because they're in a saved layout.
function VisitedPanel({ id, children }) {
  const active = React.useContext(VisibleTabs).includes(id);
  const [visited, setVisited] = useState(false);
  useEffect(() => { if (active) setVisited(true); }, [active]);
  return active || visited ? children : null;
}

for (const tab of Object.values(TABS)) {
  tab.label = tab.title.slice(tab.title.indexOf(' ') + 1);
  tab.title = <PanelLabel id={tab.id} label={tab.label} />;
  tab.cached = true;
  tab.group = 'workspace';
  tab.minWidth = 200;
  tab.minHeight = 150;
  if (tab.id === 'chat' || tab.id === 'code') tab.closable = false;
  else tab.content = <VisitedPanel id={tab.id}>{tab.content}</VisitedPanel>;
}
const loadTab = ({ id }) => ({ ...TABS[id] });
const groups = {
  workspace: {
    floatable: false, animated: false, maximizable: true,
    panelExtra(panel, dock) {
      const full = panel.parent.mode === 'maximize';
      return <div className="pane-tools">
        {!full && <span className="pane-grip" title="Drag to move this entire pane"><GripVertical size={16} /></span>}
        <button title={full ? 'Restore pane' : 'Maximize pane'} onMouseDown={e => e.stopPropagation()}
          onClick={() => dock.dockMove(panel, null, 'maximize')}>
          {full ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
        </button>
      </div>;
    },
  },
};

// Global restart banner — surfaces whenever any panel emits `config-dirty`.
// Config panel emits it after `hermes config set`; Secrets emits it after
// any env-file edit; extend anywhere else you save state that requires re-init.
function RestartBanner() {
  const [reason, setReason] = React.useState("");
  React.useEffect(() => bus.on("config-dirty", ({ reason }) => setReason(reason || "settings changed")), []);
  if (!reason) return null;
  return (
    <div style={{
      display: "flex", alignItems: "center", gap: 10,
      padding: "8px 14px", background: "rgba(125,211,252,0.10)",
      borderBottom: "1px solid var(--accent)", color: "var(--text)", fontSize: 12,
    }}>
      <span style={{ color: "var(--accent)" }}>↻</span>
      <span style={{ flex: 1 }}>{reason} — restart Devtonic to apply everywhere.</span>
      <button className="send-btn" onClick={() => window.require("electron").ipcRenderer.invoke("app-restart")}>Restart now</button>
      <button className="tb-btn" onClick={() => setReason("")}>Later</button>
    </div>
  );
}

export default function App() {
  const dockRef = useRef(null);
  const previousLayout = useRef(null);
  const [initialLayout] = useState(() => restoreLayout(localStorage.getItem(layoutKey), Object.keys(TABS)));
  const [undo, setUndo] = useState(null);
  useEffect(() => { trackPanels(dockRef.current.saveLayout()); }, []);
  useEffect(() => {
    if (!undo) return;
    const timer = setTimeout(() => setUndo(null), 8000);
    return () => clearTimeout(timer);
  }, [undo]);
  useEffect(() => {
    const z = loadSettings().uiScale;
    if (z && z !== 100) window.require("electron").webFrame.setZoomFactor(z / 100);
    // Ask for OS notification permission once at startup so urgent-email
    // notifications can fire without the user having to trigger the request.
    if (typeof Notification !== "undefined" && Notification.permission === "default") {
      try { Notification.requestPermission(); } catch {}
    }
  }, []);

  // Global Notion auto-sync — fires on every mission change regardless of
  // whether the Notion tab is open. No-ops when Notion isn't connected.
  useEffect(() => bus.on("mission", async m => {
    try { await syncToNotion(m, projectRoot); }
    catch { /* silent — user sees errors in the Notion panel */ }
  }), []);

  // Global Notion alerts poller — runs even when the Alerts tab isn't open,
  // so the bell badge stays current. Uses last-seen from settings.
  useEffect(() => {
    let stopped = false;
    const tick = async () => {
      if (stopped) return;
      try {
        const key = projectRoot.replace(/[^\w]/g, "_");
        const seen = loadSettings()[`notionAlertsSeen_${key}`] ?? null;
        const dismissed = new Set(loadSettings()[`notionAlertsDismissed_${key}`] ?? []);
        const a = await pollForAlerts(projectRoot, seen);
        if (stopped) return;
        const count = a.filter(x => !dismissed.has(x.id)).length;
        // Broadcast so the tab title updates too (setAlertCount alone won't do it).
        bus.emit("notion-alerts", { count, alerts: a });
      } catch { /* silent */ }
    };
    tick();
    const t = setInterval(tick, 30_000);   // 30s in the background (tab-open panel polls at 20s)
    return () => { stopped = true; clearInterval(t); };
  }, []);

  // Global Gmail poller — same idea as Notion but on a longer interval since
  // IMAP + LLM triage is heavier. Skips silently when Gmail isn't connected.
  useEffect(() => {
    let stopped = false;
    const tick = async () => {
      if (stopped) return;
      if (!getGmailStatus().connected) return;
      try {
        const { emails: list, newSinceLastPoll } = await fetchUnreadEmails({ withAi: true, limit: 30 });
        if (stopped) return;
        if (list.length === 0) return;
        const count = list.filter(m => m.tier === "URGENT" || m.tier === "IMPORTANT").length;
        bus.emit("gmail-alerts", {
          count, emails: list,
          newSinceLastPoll: newSinceLastPoll ?? [],
        });
        // Fire OS notifications for urgent/important arrivals we haven't
        // notified about yet. Deduped by message id — no re-notify on later polls.
        notifyImportantEmails(newSinceLastPoll ?? [], () => bus.emit("open-tab", { id: "gmail" }));
      } catch { /* silent — user sees errors in the Gmail panel */ }
    };
    tick();
    const t = setInterval(tick, 2 * 60_000);   // every 2 minutes (only Gmail poller now — panel piggybacks on this)
    return () => { stopped = true; clearInterval(t); };
  }, []);

  useEffect(() => {
    const path = window.require('path');
    const inbox = createWorkerInbox({
      fs: window.require('fs'), path,
      directory: path.join(HERMES_HOME, 'fix-workers'),
      onActivity: agentMonitor.publishWorkers,
      load: loadSettings, save: saveSettings, deliver: deliverWorker, beginReview: beginWorkerReview,
      alive(pid) { try { process.kill(pid, 0); return true; } catch { return false; } },
      notify: (id, status, text) => notify({ title: `${id} ${status}`, body: text.slice(0, 140),
        tag: `worker-${id}`, onClick: () => openWorker(id) }),
    });
    const off = bus.on('worker-started', ({ target, receipt }) => inbox.started(target, receipt));
    inbox.poll();
    const timer = setInterval(inbox.poll, 3000);
    return () => { off(); clearInterval(timer); };
  }, []);

  const [proj, setProj] = useState(projectRoot);
  const [theme, setTheme] = useState(loadSettings().theme ?? "dark");
  const [active, setActive] = useState(['chat', 'code']);
  const [busy, setBusy] = useState(false);
  useEffect(() => bus.on('chat-busy', setBusy), []);
  const [needsSetup, setNeedsSetup] = useState(() => !loadSettings().setupDone);
  useEffect(() => bus.on('show-setup', () => setNeedsSetup(true)), []);
  const [ask, setAsk] = useState(null); // { title, value, cb }
  const [setupRoot, setSetupRoot] = useState(null); // trigger auto-setup modal
  const [notionCount, setNotionCount] = useState(0);
  const [gmailCount, setGmailCount] = useState(0);

  // Bell = Notion alerts + urgent/important Gmail. Updates when either bus event fires.
  useEffect(() => bus.on("notion-alerts", ({ count }) => {
    setNotionCount(count);
  }), []);
  useEffect(() => bus.on("gmail-alerts", ({ count }) => {
    setGmailCount(count);
  }), []);

  // Check if project needs setup; show modal or open it as-is.
  // A project is "set up" if it has devtonic.config.json at root OR the legacy
  // .hermes/mission.json (which we'll migrate on first load).
  function openProject(root) {
    const fsn = window.require("fs");
    const p = window.require("path");
    const nu = p.join(root, "devtonic.config.json");
    const legacy = p.join(root, ".hermes", "mission.json");
    if (!fsn.existsSync(nu) && !fsn.existsSync(legacy)) {
      setSetupRoot(root);
    } else {
      switchProject(root);
    }
  }

  function switchProject(root) {
    setProject(root);
    setProj(root);
  }

  // New project: create folder + git init + starter mission.json, then focus
  // the chat — Hermes sets everything else up from the docs you paste.
  async function newProject() {
    const base = await ipcRenderer.invoke("pick-folder");
    if (!base) return;
    setAsk({
      title: "Project name",
      value: "new-project",
      cb: name => createProject(base, name),
    });
  }

  function createProject(base, name) {
    if (!name?.trim()) return;
    const fs = window.require("fs");
    const path = window.require("path");
    const { execFileSync } = window.require("child_process");
    const root = path.join(base, name.trim());
    fs.mkdirSync(root, { recursive: true });
    try { execFileSync("git", ["init"], { cwd: root }); } catch {}
    // Empty project → open the auto-setup modal so Hermes scans and populates.
    openProject(root);
  }

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    saveSettings({ theme });
  }, [theme]);

  async function pickProject() {
    const folder = await ipcRenderer.invoke("pick-folder");
    if (folder) openProject(folder);
  }

  function openTab(key) {
    const dock = dockRef.current;
    if (!dock || !TABS[key]) return;
    const existing = dock.find(key);
    const full = dock.getLayout().maxbox?.children[0];
    const target = existing || dock.find('code');
    if (full && target.parent !== full) {
      dock.dockMove(full, null, 'maximize');
      requestAnimationFrame(() => openTab(key));
      return;
    }
    if (existing) {
      dock.updateTab(key, null, true);
    } else {
      dock.dockMove({ ...TABS[key] }, target.parent, 'middle');
    }
    if (key === 'chat') requestAnimationFrame(() => document.querySelector('.chat-input')?.focus());
  }

  // Cross-panel navigation: e.g. Alerts panel's "open" button on a Gmail
  // arrival broadcasts `open-tab` → this bridges to openTab().
  useEffect(() => bus.on("open-tab", ({ id }) => id && openTab(id)), []);

  useEffect(() => bus.on('open-file', () => openTab('code')), []);
  useEffect(() => bus.on('chat-prefill', () => openTab('chat')), []);

  function dragModule(id, event) {
    const dock = dockRef.current;
    const full = dock.getLayout().maxbox?.children[0];
    if (full) dock.dockMove(full, null, 'maximize');
    const tab = dock.find(id) || loadTab({ id });
    event.setData({ tab, tabGroup: tab.group }, dock.getDockId());
    const source = event.component.element;
    event.startDrag(source, source.querySelector('.panel-label'));
  }

  function applyLayout(layout, reset = false) {
    setUndo(reset ? previousLayout.current : null);
    dockRef.current.loadLayout(layout);
    trackPanels(layout);
  }

  function resetLayout() {
    const open = Object.keys(TABS).filter(id => dockRef.current.find(id));
    applyLayout(defaultLayout(open), true);
  }

  function trackPanels(layout, id, direction) {
    if (direction === 'remove') bus.emit('tab-closed', id);
    const visible = [];
    function visit(node) {
      if (node.activeId) visible.push(node.activeId);
      node.children?.forEach(visit);
    }
    if (layout.maxbox?.children.length) visit(layout.maxbox);
    else {
      visit(layout.dockbox);
      if (isDragging() && ['before-tab', 'after-tab', 'middle', 'left', 'right', 'top', 'bottom'].includes(direction)) {
        setUndo(previousLayout.current);
      } else if (['middle', 'remove', 'move'].includes(direction)) setUndo(null);
      // A maximized layout contains a temporary placeholder, not the actual pane.
      previousLayout.current = layout;
      try { localStorage.setItem(layoutKey, JSON.stringify({ dockbox: layout.dockbox })); } catch { /* storage full */ }
    }
    setActive(visible);
  }

  return <UpdateProvider settingsOpen={active.includes('settings')}>
    <div className="studio">
      <Navigation tabs={TABS} open={openTab} drag={dragModule} project={proj} active={active} busy={busy}
        count={notionCount + gmailCount} theme={theme} toggleTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
        actions={{ reset: resetLayout, pick: pickProject, create: newProject, switch: openProject, scan: () => setSetupRoot(proj),
          restart: () => { if (confirm('Restart Devtonic now?')) ipcRenderer.invoke('app-restart'); } }} />
      <main className="workbench">
      {needsSetup && <Setup onDone={next => {
        saveSettings({ setupDone: true });
        setNeedsSetup(false);
        if (next === 'config') openTab('config');
        if (next === 'project') pickProject();
      }} />}
      <RestartBanner />
      {setupRoot && (
        <Autosetup
          root={setupRoot}
          onDone={() => { const r = setupRoot; setSetupRoot(null); switchProject(r); }}
          onCancel={() => setSetupRoot(null)}
        />
      )}
      {ask && (
        <div className="modal-back" onClick={() => setAsk(null)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-title">{ask.title}</div>
            <input
              autoFocus
              defaultValue={ask.value}
              onKeyDown={e => {
                if (e.key === "Enter") { ask.cb(e.target.value); setAsk(null); }
                if (e.key === "Escape") setAsk(null);
              }}
            />
            <div className="modal-hint">Enter to confirm · Esc to cancel</div>
          </div>
        </div>
      )}
      <div style={{ flex: 1, position: "relative" }}>
        <VisibleTabs.Provider value={active}>
          <DockLayout
            ref={dockRef}
            defaultLayout={initialLayout}
            groups={groups}
            loadTab={loadTab}
            onLayoutChange={trackPanels}
            style={{ position: "absolute", inset: 0 }}
          />
        </VisibleTabs.Provider>
        {undo && <div className="layout-toast" role="status">Layout changed
          <button title="Undo layout change" onClick={() => applyLayout(undo)}><Undo2 size={14} /> Undo</button>
        </div>}
      </div>
      </main>
    </div>
  </UpdateProvider>;
}
