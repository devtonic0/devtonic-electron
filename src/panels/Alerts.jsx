import React, { useCallback, useEffect, useState } from "react";
import { projectRoot, bus, loadSettings, saveSettings } from "../store.js";
import { pollForAlerts, getNotionStatus } from "../notion.js";
import { openInBrowser } from "../browser.js";

// Alerts: polls Notion for changes to shared phases/features/todos, surfaces
// anything new since last-seen. Team members can annotate rows in Notion and
// the reviewer sees them here without leaving Devtonic.
const POLL_MS = 20_000;
const projectKey = () => projectRoot.replace(/[^\w]/g, "_");

function seenKey() { return `notionAlertsSeen_${projectKey()}`; }
function dismissedKey() { return `notionAlertsDismissed_${projectKey()}`; }

export default function Alerts() {
  const [alerts, setAlerts] = useState([]);
  const [gmailArrivals, setGmailArrivals] = useState([]);        // new emails since last poll
  const [gmailUrgent, setGmailUrgent] = useState([]);            // all urgent/important unread
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [connected, setConnected] = useState(getNotionStatus().connected);
  const [dismissed, setDismissed] = useState(() => new Set(loadSettings()[dismissedKey()] ?? []));

  const poll = useCallback(async () => {
    setBusy(true); setError("");
    try {
      const seen = loadSettings()[seenKey()] ?? null;
      const a = await pollForAlerts(projectRoot, seen);
      const active = a.filter(x => !dismissed.has(x.id));
      setAlerts(a);
      bus.emit("notion-alerts", { count: active.length, alerts: a });
    } catch (e) { setError(String(e.message)); }
    setBusy(false);
  }, [dismissed]);

  useEffect(() => {
    setConnected(getNotionStatus().connected);
    poll();
    const t = setInterval(poll, POLL_MS);
    const off = bus.on("project", () => {
      setDismissed(new Set(loadSettings()[dismissedKey()] ?? []));
      poll();
    });
    // Listen for Gmail events: `newSinceLastPoll` is fresh arrivals, `emails`
    // is the full unread set — we surface urgent/important ones as persistent
    // alert rows so the bell count matches the panel contents.
    const offGmail = bus.on("gmail-alerts", ({ emails, newSinceLastPoll }) => {
      if (Array.isArray(newSinceLastPoll)) setGmailArrivals(newSinceLastPoll);
      if (Array.isArray(emails)) {
        setGmailUrgent(emails.filter(m => m.tier === "URGENT" || m.tier === "IMPORTANT"));
      }
    });
    return () => { clearInterval(t); off(); offGmail?.(); };
  }, [poll]);

  function markSeen() {
    saveSettings({ [seenKey()]: new Date().toISOString() });
    setAlerts([]);
    bus.emit("notion-alerts", { count: 0, alerts: [] });
  }

  function dismiss(id) {
    const next = new Set(dismissed); next.add(id);
    setDismissed(next);
    saveSettings({ [dismissedKey()]: [...next] });
    bus.emit("notion-alerts", { count: alerts.filter(x => !next.has(x.id)).length, alerts });
  }

  function open(url) {
    openInBrowser(url);
  }

  const active = alerts.filter(a => !dismissed.has(a.id));
  const totalCount = active.length + gmailUrgent.length;

  // Both Notion and Gmail alerts flow through here. Only show the connect
  // prompt when nothing is producing anything AND Notion isn't connected.
  if (!connected && gmailUrgent.length === 0 && gmailArrivals.length === 0) {
    return (
      <div className="panel-body alerts-panel">
        <div className="empty-hint" style={{ padding: 24 }}>
          Alerts pull from Notion (workspace changes) and Gmail (new/important emails). Connect at least one:
          <br /><br />
          📓 Notion in the Notion tab · 📧 Gmail in the Gmail tab.
        </div>
      </div>
    );
  }

  return (
    <div className="panel-body alerts-panel">
      <div className="alerts-head">
        <div className="alerts-title">
          🔔 Alerts <span className="alerts-count">{totalCount}</span>
        </div>
        <div style={{ flex: 1 }} />
        <button className="tb-btn" onClick={poll} disabled={busy}>
          {busy ? "…" : "↻ refresh"}
        </button>
        {active.length > 0 && (
          <button className="tb-btn" onClick={markSeen}>mark all seen</button>
        )}
      </div>

      {error && <div className="db-error" style={{ margin: "6px 12px" }}>⚠️ {error}</div>}

      {/* Gmail new-arrivals banner — collapses when there are none */}
      {gmailArrivals.length > 0 && (
        <div className="alert-row new gmail-banner">
          <div className="alert-kind">📧 Gmail</div>
          <div className="alert-body">
            <div className="alert-name">
              <span className="alert-badge">NEW</span>
              You have {gmailArrivals.length} new email{gmailArrivals.length > 1 ? "s" : ""}
            </div>
            <div className="alert-meta">
              {gmailArrivals.slice(0, 3).map(m => (
                <span key={m.id} className="gmail-preview">
                  {m.tier && <span className={`alert-status status-${m.tier.toLowerCase()}`}>{m.tier}</span>}
                  {" "}{m.subject.slice(0, 60)}{m.subject.length > 60 ? "…" : ""}
                </span>
              ))}
              {gmailArrivals.length > 3 && <span className="alert-time">+{gmailArrivals.length - 3} more</span>}
            </div>
          </div>
          <button className="tb-btn" onClick={() => bus.emit("open-tab", { id: "gmail" })}>open</button>
          <button className="tb-btn" onClick={() => setGmailArrivals([])} title="dismiss">✕</button>
        </div>
      )}

      {/* Urgent + Important unread emails — persistent rows (survive across polls) */}
      {gmailUrgent.map(m => (
        <div key={`gmail-${m.id}`} className={`alert-row ${m.tier === "URGENT" ? "urgent" : "important"}`}>
          <div className="alert-kind">📧 {m.tier}</div>
          <div className="alert-body">
            <div className="alert-name">{m.subject}</div>
            <div className="alert-meta">
              <span className="gmail-preview">{m.from}</span>
              {m.suggestedTask && <span className="gmail-preview">📌 {m.suggestedTask.slice(0, 80)}</span>}
            </div>
          </div>
          <button className="tb-btn" onClick={() => bus.emit("open-tab", { id: "gmail" })}>open</button>
        </div>
      ))}

      {active.length === 0 && gmailUrgent.length === 0 && gmailArrivals.length === 0 && !busy && (
        <div className="empty-hint" style={{ padding: 32, textAlign: "center" }}>
          Nothing new.<br />
          <span className="cfg-hint">Notion edits and urgent/important Gmail arrivals surface here automatically.</span>
        </div>
      )}

      <div className="alerts-list">
        {active.map(a => (
          <div key={a.id} className={`alert-row ${a.isNew ? "new" : ""}`}>
            <div className="alert-kind">{a.dbLabel}</div>
            <div className="alert-body">
              <div className="alert-name">
                {a.isNew && <span className="alert-badge">NEW</span>}
                {a.name}
              </div>
              <div className="alert-meta">
                {a.status && <span className={`alert-status status-${a.status}`}>{a.status}</span>}
                {a.done !== null && <span className="alert-done">{a.done ? "✓ done" : "○ open"}</span>}
                <span className="alert-time">{timeAgo(a.editedAt)}</span>
              </div>
            </div>
            <button className="tb-btn" onClick={() => open(a.url)}>open</button>
            <button className="tb-btn" onClick={() => dismiss(a.id)} title="dismiss">✕</button>
          </div>
        ))}
      </div>
    </div>
  );
}

function timeAgo(iso) {
  const t = Date.now() - new Date(iso).getTime();
  const m = Math.floor(t / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return new Date(iso).toLocaleDateString();
}
