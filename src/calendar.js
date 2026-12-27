// Google Calendar via REST API + shared Google OAuth.
import { getAccessToken, getGoogleStatus } from "./google-oauth.js";

const API = "https://www.googleapis.com/calendar/v3";

async function api(path, opts = {}, retries = 3) {
  const token = await getAccessToken();
  const r = await fetch(`${API}${path}`, {
    ...opts,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(opts.headers ?? {}) },
  });
  if (r.status === 429 || (r.status >= 500 && r.status < 600)) {
    if (retries > 0) {
      const retryAfter = parseInt(r.headers.get("Retry-After") || "0", 10);
      const wait = (retryAfter > 0 ? retryAfter * 1000 : (4 - retries) * 800) + Math.random() * 400;
      await new Promise(res => setTimeout(res, wait));
      return api(path, opts, retries - 1);
    }
  }
  if (!r.ok) throw new Error(`Calendar ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.json();
}

export function getCalendarStatus() {
  const g = getGoogleStatus();
  return { connected: g.connected, email: g.email };
}

/**
 * Return upcoming events across the primary calendar for the next `days` days,
 * sorted by start time.
 */
export async function fetchUpcomingEvents({ days = 14, limit = 50 } = {}) {
  if (!getCalendarStatus().connected) return [];
  const timeMin = new Date().toISOString();
  const timeMax = new Date(Date.now() + days * 86400 * 1000).toISOString();
  const q = new URLSearchParams({
    timeMin, timeMax, maxResults: String(limit),
    singleEvents: "true", orderBy: "startTime",
  });
  const r = await api(`/calendars/primary/events?${q}`);
  return (r.items ?? []).map(e => ({
    id: e.id,
    summary: e.summary || "(no title)",
    description: e.description || "",
    location: e.location || "",
    htmlLink: e.htmlLink,
    start: e.start?.dateTime || e.start?.date || null,
    end: e.end?.dateTime || e.end?.date || null,
    allDay: !e.start?.dateTime,
    attendees: (e.attendees ?? []).map(a => ({
      email: a.email, name: a.displayName, response: a.responseStatus,
    })),
    organizer: e.organizer?.email,
    hangoutLink: e.hangoutLink,
    conferenceLink: e.conferenceData?.entryPoints?.find(p => p.entryPointType === "video")?.uri,
    status: e.status,
    updated: e.updated,
  }));
}

/**
 * Create a calendar event. Handy for "suggested task" → "schedule follow-up".
 * `startIso` and `endIso` are ISO strings; if end is omitted, defaults to +30min.
 */
export async function createEvent({ summary, description, startIso, endIso, attendees = [] }) {
  if (!summary) throw new Error("summary required");
  if (!startIso) throw new Error("startIso required");
  const end = endIso || new Date(new Date(startIso).getTime() + 30 * 60_000).toISOString();
  const body = {
    summary, description: description || "",
    start: { dateTime: startIso },
    end: { dateTime: end },
  };
  if (attendees.length) body.attendees = attendees.map(email => ({ email }));
  return api(`/calendars/primary/events?sendUpdates=all`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}
