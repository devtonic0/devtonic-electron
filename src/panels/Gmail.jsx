import React, { useCallback, useEffect, useState } from "react";
import { bus, loadSettings } from "../store.js";
import { fetchUnreadEmails, markRead, getGmailStatus, setHighWaterMark, getHighWaterMark, clearHighWaterMark } from "../gmail.js";
import GoogleConnect from "./GoogleConnect.jsx";

// Gmail panel: read unread, LLM-triage into URGENT / IMPORTANT / FYI with
// suggested follow-up tasks. Auth via shared Google OAuth (google-oauth.js).
const POLL_MS = 60_000;

export default function Gmail() {
  const [connected, setConnected] = useState(getGmailStatus().connected);
  const [emails, setEmails] = useState([]);
  const [newCount, setNewCount] = useState(0);   // # of arrivals since last poll
  const [busyMsg, setBusyMsg] = useState("");
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("all");
  const [hwm, setHwm] = useState(getHighWaterMark());

  const refresh = useCallback(async (force = false) => {
    if (!getGmailStatus().connected) return;
    setBusyMsg("checking Gmail…"); setError("");
    try {
      const { emails: list, newSinceLastPoll, triageError } = await fetchUnreadEmails({ withAi: true, limit: 30 });
      setEmails(prev => list.length > 0 ? list : prev);
      setNewCount(newSinceLastPoll?.length ?? 0);
      if (triageError) setError(`Triage: ${triageError}`);
      const count = list.filter(e => e.tier === "URGENT" || e.tier === "IMPORTANT").length;
      if (list.length > 0) bus.emit("gmail-alerts", {
        count, emails: list, newSinceLastPoll: newSinceLastPoll ?? [],
      });
    } catch (e) { setError(String(e.message)); }
    setBusyMsg("");
  }, []);

  useEffect(() => {
    // First-mount: only fetch if we've never polled yet. Otherwise wait for
    // the App-level poller to broadcast on the bus — avoids double-fetching
    // Gmail on every tab open.
    if (connected && !loadSettings().gmailLastPolledUpTo) refresh(true);
    const off = bus.on("gmail-alerts", ({ emails: list, newSinceLastPoll }) => {
      if (list && list.length > 0) setEmails(list);
      if (typeof newSinceLastPoll?.length === "number") setNewCount(newSinceLastPoll.length);
    });
    return () => { off?.(); };
  }, [connected, refresh]);

  async function markSeen(email) {
    try {
      await markRead(email.id, email.internalDate);
      setEmails(es => es.filter(e => e.id !== email.id));
      setHwm(getHighWaterMark());
    } catch (e) { setError(String(e.message)); }
  }

  // "Start fresh here" — sets the high-water mark to the newest email in view,
  // making all currently-visible unreads (and everything older) disappear.
  // Only future arrivals surface after this.
  function startFresh() {
    if (!emails.length) return;
    if (!window.confirm(`Ignore ${emails.length} unread email${emails.length > 1 ? "s" : ""} at or older than the newest currently shown? Only emails that arrive after this moment will surface. (Doesn't touch Gmail; nothing gets marked read.)`)) return;
    const newest = emails.reduce((max, m) => m.internalDate > max ? m.internalDate : max, "");
    if (newest) {
      setHighWaterMark(newest);
      setHwm(newest);
      setEmails([]);
      setNewCount(0);
      bus.emit("gmail-alerts", { count: 0, emails: [], newSinceLastPoll: [] });
    }
  }

  function clearBaseline() {
    if (!window.confirm("Show all unread emails again, ignoring the baseline?")) return;
    clearHighWaterMark();
    setHwm(null);
    refresh();
  }

  function sendToHermes(email) {
    const task = email.suggestedTask
      ? `Email from ${email.from} (subject: "${email.subject}") — please handle: ${email.suggestedTask}`
      : `Email from ${email.from} (subject: "${email.subject}") — ${email.intent || "please review and take appropriate action"}.`;
    bus.emit("chat-prefill", task);
  }

  if (!connected) {
    return (
      <div className="panel-body gmail-panel">
        <div className="gmail-hero">
          <GoogleConnect label="Gmail" onChange={s => setConnected(s.connected)} />
        </div>
      </div>
    );
  }

  const shown = filter === "all" ? emails : emails.filter(e => e.tier === filter);
  const counts = {
    URGENT: emails.filter(e => e.tier === "URGENT").length,
    IMPORTANT: emails.filter(e => e.tier === "IMPORTANT").length,
    FYI: emails.filter(e => e.tier === "FYI").length,
  };

  return (
    <div className="panel-body gmail-panel">
      <div className="gmail-head">
        <span className="gmail-account">📧 {getGmailStatus().user}</span>
        <div style={{ flex: 1 }} />
        <div className="gmail-filter">
          {["all", "URGENT", "IMPORTANT", "FYI"].map(f => (
            <button key={f}
                    className={`gmail-chip ${filter === f ? "on" : ""} ${f !== "all" ? f.toLowerCase() : ""}`}
                    onClick={() => setFilter(f)}>
              {f === "all" ? `all (${emails.length})` : `${f.toLowerCase()} · ${counts[f]}`}
            </button>
          ))}
        </div>
        <button className="tb-btn" onClick={() => refresh(true)} disabled={!!busyMsg}>
          {busyMsg ? "…" : "↻"}
        </button>
        <button className="tb-btn" onClick={startFresh}
                title="Ignore all currently-visible unread emails. Only surface arrivals from this moment forward.">
          🎯 start fresh
        </button>
        {hwm && (
          <button className="tb-btn" onClick={clearBaseline}
                  title="Remove the baseline — surface every unread again.">
            ↺ clear baseline
          </button>
        )}
      </div>
      {newCount > 0 && (
        <div className="gmail-new-banner">
          <b>🔔 {newCount} new email{newCount > 1 ? "s" : ""}</b> since last poll — highlighted below.
        </div>
      )}
      {error && <div className="db-error" style={{ margin: "6px 12px" }}>⚠️ {error}</div>}
      {shown.length === 0 && !busyMsg && (
        <div className="empty-hint" style={{ padding: 32, textAlign: "center" }}>
          {emails.length === 0 ? "Inbox zero. Nothing unread." : "No emails match this filter."}
        </div>
      )}
      <div className="gmail-list">
        {shown.map(e => (
          <div key={e.id} className={`gmail-row ${e.tier?.toLowerCase() ?? "fyi"}`}>
            <div className="gmail-tier">{e.tier ?? "FYI"}</div>
            <div className="gmail-body">
              <div className="gmail-subject">{e.subject}</div>
              <div className="gmail-from">{e.from}</div>
              {e.intent && <div className="gmail-intent">{e.intent}</div>}
              {e.suggestedTask && (
                <div className="gmail-task">
                  <span className="gmail-task-label">📌 suggested</span>{e.suggestedTask}
                </div>
              )}
              <div className="gmail-date">{e.date}</div>
            </div>
            <div className="gmail-actions">
              {e.suggestedTask && (
                <button className="tb-btn primary" onClick={() => sendToHermes(e)}
                        title="Prefill Hermes chat with this task">↗ Hermes</button>
              )}
              <button className="tb-btn" onClick={() => markSeen(e)} title="Mark as read">✓</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
