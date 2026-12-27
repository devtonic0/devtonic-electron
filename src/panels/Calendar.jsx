import React, { useCallback, useEffect, useState } from "react";
import { bus } from "../store.js";
import { fetchUpcomingEvents, createEvent, getCalendarStatus } from "../calendar.js";
import GoogleConnect from "./GoogleConnect.jsx";
import { openInBrowser } from "../browser.js";

// Calendar panel: upcoming events across next 14 days, one-click join for
// Meet/Zoom links, quick-create for "schedule a follow-up" from Gmail/Hermes.
const POLL_MS = 90_000;
const WINDOWS = [
  { label: "today", days: 1 },
  { label: "3d", days: 3 },
  { label: "week", days: 7 },
  { label: "2w", days: 14 },
];

export default function Calendar() {
  const [connected, setConnected] = useState(getCalendarStatus().connected);
  const [events, setEvents] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [days, setDays] = useState(7);

  const refresh = useCallback(async () => {
    if (!getCalendarStatus().connected) return;
    setBusy(true); setError("");
    try {
      setEvents(await fetchUpcomingEvents({ days, limit: 60 }));
    } catch (e) { setError(String(e.message)); }
    setBusy(false);
  }, [days]);

  useEffect(() => {
    if (connected) refresh();
    const t = setInterval(refresh, POLL_MS);
    return () => clearInterval(t);
  }, [connected, refresh]);

  // Listen for cross-panel schedule requests (e.g. Gmail suggests "schedule
  // follow-up" → emit calendar-schedule, we pop the quick-create).
  useEffect(() => bus.on("calendar-schedule", ({ summary, startIso, description }) => {
    if (!getCalendarStatus().connected) return;
    createEvent({ summary, startIso, description }).then(refresh).catch(e => setError(String(e.message)));
  }), [refresh]);

  const open = url => openInBrowser(url);

  if (!connected) {
    return (
      <div className="panel-body cal-panel">
        <div className="cal-hero">
          <GoogleConnect label="Calendar" onChange={s => setConnected(s.connected)} />
        </div>
      </div>
    );
  }

  // Group events by day-of-month for a compact view
  const grouped = new Map();
  for (const e of events) {
    const key = e.start ? e.start.slice(0, 10) : "unknown";
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(e);
  }
  const now = Date.now();

  return (
    <div className="panel-body cal-panel">
      <div className="cal-head">
        <span className="cal-account">📅 {getCalendarStatus().email}</span>
        <div style={{ flex: 1 }} />
        <div className="cal-window">
          {WINDOWS.map(w => (
            <button key={w.days} className={`cal-chip ${days === w.days ? "on" : ""}`}
                    onClick={() => setDays(w.days)}>{w.label}</button>
          ))}
        </div>
        <button className="tb-btn" onClick={refresh} disabled={busy}>{busy ? "…" : "↻"}</button>
      </div>

      {error && <div className="db-error" style={{ margin: "6px 12px" }}>⚠️ {error}</div>}
      {events.length === 0 && !busy && (
        <div className="empty-hint" style={{ padding: 32, textAlign: "center" }}>
          Nothing on the calendar in the next {days} day{days > 1 ? "s" : ""}.
        </div>
      )}

      <div className="cal-list">
        {[...grouped.entries()].map(([dayKey, list]) => {
          const d = new Date(dayKey);
          const label = d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
          const isToday = dayKey === new Date().toISOString().slice(0, 10);
          return (
            <div key={dayKey}>
              <div className={`cal-day-header ${isToday ? "today" : ""}`}>
                {isToday ? "TODAY · " : ""}{label}
              </div>
              {list.map(e => {
                const startT = e.start ? new Date(e.start) : null;
                const endT = e.end ? new Date(e.end) : null;
                const isPast = endT && endT.getTime() < now;
                const conf = e.hangoutLink || e.conferenceLink;
                return (
                  <div key={e.id} className={`cal-row ${isPast ? "past" : ""}`}>
                    <div className="cal-time">
                      {e.allDay
                        ? "all-day"
                        : startT?.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
                    </div>
                    <div className="cal-body">
                      <div className="cal-summary">{e.summary}</div>
                      {(e.location || conf) && (
                        <div className="cal-loc">
                          {conf && <a onClick={ev => { ev.preventDefault(); open(conf); }} href="#">🎥 join</a>}
                          {conf && e.location && <span> · </span>}
                          {e.location && <span>{e.location}</span>}
                        </div>
                      )}
                      {e.attendees?.length > 1 && (
                        <div className="cal-attendees">
                          {e.attendees.length} attendees · {e.attendees.filter(a => a.response === "accepted").length} accepted
                        </div>
                      )}
                    </div>
                    <button className="tb-btn" onClick={() => open(e.htmlLink)} title="Open in Google Calendar">↗</button>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
