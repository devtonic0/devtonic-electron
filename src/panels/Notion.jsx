import React, { useCallback, useEffect, useState } from "react";
import { projectRoot, bus, loadMission } from "../store.js";
import { openInBrowser } from "../browser.js";
import {
  getNotionStatus, connectNotion, disconnectNotion,
  listSharedPages, provisionDatabases, syncToNotion,
} from "../notion.js";

// Notion sync panel: connect via integration token, pick a parent page, then
// devtonic auto-creates 3 databases (phases, features, todos) and syncs on
// every mission-config change.

export default function Notion() {
  const [status, setStatus] = useState(getNotionStatus());
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [pages, setPages] = useState(null);
  const [projectName, setProjectName] = useState(() => projectRoot.split("/").pop() || "project");
  const [lastSync, setLastSync] = useState(null);
  const [autoSync, setAutoSync] = useState(true);

  const refresh = useCallback(() => setStatus(getNotionStatus()), []);

  useEffect(() => bus.on("project", () => {
    setProjectName(projectRoot.split("/").pop() || "project");
    setLastSync(null);
    refresh();
  }), [refresh]);

  // Auto-sync on every devtonic.config.json change (debounced by the store's
  // 250ms watcher). Only fires when connected AND this project has DB IDs.
  useEffect(() => {
    if (!autoSync) return;
    return bus.on("mission", async m => {
      const st = getNotionStatus();
      const key = projectRoot.replace(/[^\w]/g, "_");
      if (!st.connected || !st.projects?.[key]) return;
      try {
        const r = await syncToNotion(m, projectRoot);
        if (r) setLastSync(r);
      } catch (e) {
        setError(String(e.message));
      }
    });
  }, [autoSync]);

  async function connect() {
    if (!token.trim()) return;
    setBusy("connecting…"); setError("");
    try {
      await connectNotion(token.trim());
      setToken("");
      refresh();
    } catch (e) { setError(String(e.message)); }
    setBusy("");
  }

  async function loadPages() {
    setBusy("loading pages…"); setError("");
    try {
      const p = await listSharedPages();
      setPages(p);
    } catch (e) { setError(String(e.message)); }
    setBusy("");
  }

  async function provision(pageId) {
    setBusy("creating databases…"); setError("");
    try {
      await provisionDatabases(projectRoot, pageId, projectName);
      // Immediate first sync so the databases populate right away.
      const r = await syncToNotion(loadMission(), projectRoot);
      if (r) setLastSync(r);
      refresh();
      setPages(null);
    } catch (e) { setError(String(e.message)); }
    setBusy("");
  }

  async function manualSync() {
    setBusy("syncing…"); setError("");
    try {
      const r = await syncToNotion(loadMission(), projectRoot);
      if (r) setLastSync(r);
      else setError("no databases provisioned for this project yet");
    } catch (e) { setError(String(e.message)); }
    setBusy("");
  }

  const projectDbs = status.projects?.[projectRoot.replace(/[^\w]/g, "_")];

  // ---- render ----
  if (!status.connected) {
    return (
      <div className="panel-body notion-panel">
        <div className="notion-hero">
          <div className="notion-title">📓 Notion sync</div>
          <div className="cfg-hint" style={{ margin: "8px 0 12px" }}>
            Push phases, features, and todos into a Notion database — auto-updates every time <code>devtonic.config.json</code> changes.
          </div>
          <ol className="notion-steps">
            <li>Create an integration at <a href="https://www.notion.so/profile/integrations" onClick={e => { e.preventDefault(); openInBrowser("https://www.notion.so/profile/integrations"); }}>notion.so/profile/integrations</a> → get a token starting with <code>ntn_</code>.</li>
            <li>Share the parent page (where databases should live) with your integration in Notion.</li>
            <li>Paste the token here.</li>
          </ol>
          <div className="notion-connect">
            <input type="password" value={token} onChange={e => setToken(e.target.value)}
                   placeholder="ntn_… integration token"
                   onKeyDown={e => e.key === "Enter" && connect()} />
            <button className="send-btn" onClick={connect} disabled={!token.trim() || !!busy}>
              {busy || "connect"}
            </button>
          </div>
          {error && <div className="db-error">⚠️ {error}</div>}
        </div>
      </div>
    );
  }

  return (
    <div className="panel-body notion-panel">
      <div className="notion-connected">
        <div className="notion-badge">
          <span className="notion-avatar">📓</span>
          <div>
            <div className="notion-workspace">{status.workspace}</div>
            <div className="cfg-hint">Notion integration connected</div>
          </div>
          <div style={{ flex: 1 }} />
          <button className="tb-btn" onClick={() => { disconnectNotion(); refresh(); setPages(null); }}
                  style={{ color: "var(--red)" }}>disconnect</button>
        </div>

        <div className="notion-project">
          <div className="notion-project-title">Current project · {projectName}</div>
          {projectDbs ? (
            <>
              <div className="notion-dbs">
                <a onClick={e => { e.preventDefault(); openInBrowser(`https://www.notion.so/${projectDbs.phases.replace(/-/g, "")}`); }} href="#">📅 Phases</a>
                <a onClick={e => { e.preventDefault(); openInBrowser(`https://www.notion.so/${projectDbs.features.replace(/-/g, "")}`); }} href="#">🧩 Features</a>
                <a onClick={e => { e.preventDefault(); openInBrowser(`https://www.notion.so/${projectDbs.todos.replace(/-/g, "")}`); }} href="#">✓ Todos</a>
              </div>
              <div className="notion-sync-row">
                <label className="notion-auto">
                  <input type="checkbox" checked={autoSync} onChange={e => setAutoSync(e.target.checked)} />
                  auto-sync on save
                </label>
                <div style={{ flex: 1 }} />
                <button className="tb-btn" onClick={manualSync} disabled={!!busy}>
                  {busy || "↻ sync now"}
                </button>
              </div>
              {lastSync && (
                <div className="notion-last">
                  ✓ synced {lastSync.phases} phases · {lastSync.features} features · {lastSync.todos} todos at {new Date(lastSync.syncedAt).toLocaleTimeString()}
                </div>
              )}
            </>
          ) : (
            <>
              <div className="cfg-hint" style={{ marginBottom: 8 }}>
                No databases yet for this project. Pick a Notion page to create them in — the page must be <b>shared with your integration</b> first.
              </div>
              {!pages ? (
                <button className="send-btn" onClick={loadPages} disabled={!!busy}>
                  {busy || "load shared pages"}
                </button>
              ) : pages.length === 0 ? (
                <div className="db-error">
                  ⚠️ No shared pages found. Go to a Notion page → click <b>…</b> → <b>Add connections</b> → pick your integration, then reload.
                  <button className="tb-btn" onClick={loadPages} style={{ marginLeft: 8 }}>↻ reload</button>
                </div>
              ) : (
                <div className="notion-page-list">
                  <div className="cfg-hint">Choose a parent page:</div>
                  {pages.map(p => (
                    <button key={p.id} className="notion-page" onClick={() => provision(p.id)} disabled={!!busy}>
                      <span>{p.icon}</span> {p.title}
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        {error && <div className="db-error">⚠️ {error}</div>}
      </div>
    </div>
  );
}
