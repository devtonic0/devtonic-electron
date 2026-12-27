// Gmail integration via Gmail REST API + Google OAuth.
// Auth handled by google-oauth.js; this file just wraps message list/get/modify.
import { getAccessToken, getGoogleStatus } from "./google-oauth.js";
import { loadSettings, saveSettings } from "./store.js";
import { llmComplete } from "./llm.js";

const API = "https://gmail.googleapis.com/gmail/v1/users/me";

// ----- persistent triage cache & high-water mark -----
// Keyed by messageId (Gmail's immutable id). Once we triage a message, its
// tier/intent/suggestedTask are frozen in settings so re-polls don't cause
// flapping when the LLM returns slightly different output.
function loadTriageCache() { return loadSettings().gmailTriage ?? {}; }
function saveTriageCache(cache) { saveSettings({ gmailTriage: cache }); }
function pruneTriageCache(keepIds) {
  const cache = loadTriageCache();
  const kept = {};
  for (const id of keepIds) if (cache[id]) kept[id] = cache[id];
  saveTriageCache(kept);
}

// High-water mark = ISO string of the most recent email the user has marked
// read (or dismissed). We suppress every unread email dated at-or-before this
// timestamp — "ignore ancient unreads before I got serious about my inbox."
export function getHighWaterMark() { return loadSettings().gmailHighWater ?? null; }
export function setHighWaterMark(iso) {
  const cur = loadSettings().gmailHighWater;
  if (!cur || iso > cur) saveSettings({ gmailHighWater: iso });
}
export function clearHighWaterMark() { saveSettings({ gmailHighWater: null }); }

async function api(path, opts = {}, retries = 3) {
  const token = await getAccessToken();
  const r = await fetch(`${API}${path}`, {
    ...opts,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(opts.headers ?? {}) },
  });
  if (r.status === 429 || (r.status >= 500 && r.status < 600)) {
    if (retries > 0) {
      // Honour Retry-After if present, otherwise exponential backoff w/ jitter.
      const retryAfter = parseInt(r.headers.get("Retry-After") || "0", 10);
      const wait = (retryAfter > 0 ? retryAfter * 1000 : (4 - retries) * 800) + Math.random() * 400;
      await new Promise(res => setTimeout(res, wait));
      return api(path, opts, retries - 1);
    }
  }
  if (!r.ok) throw new Error(`Gmail ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.json();
}

export function getGmailStatus() {
  const g = getGoogleStatus();
  return { connected: g.connected, user: g.email };
}

// Dedupe concurrent fetches: if the App-level poller and the panel refresh
// happen within a few ms of each other, they'd otherwise race — one saves
// gmailLastPolledUpTo and the other sees no "new" arrivals. This shares a
// single in-flight promise so both callers get the same result.
let inFlight = null;

// Grab N unread messages with headers only (fast). Newest first.
// - Applies the user's high-water mark to suppress ancient unreads.
// - Uses a persistent per-message triage cache so re-polls don't flap the
//   URGENT/IMPORTANT/FYI classification.
// - Rate-limit resilient via allSettled + staggered requests.
// - Dedupes concurrent callers via `inFlight` promise sharing.
//
// Returns { emails, newSinceLastPoll, triageError }.
export async function fetchUnreadEmails({ withAi = true, limit = 30 } = {}) {
  if (inFlight) return inFlight;
  inFlight = _doFetch({ withAi, limit }).finally(() => { inFlight = null; });
  return inFlight;
}

async function _doFetch({ withAi, limit }) {
  if (!getGmailStatus().connected) return { emails: [], newSinceLastPoll: [] };
  const list = await api(`/messages?q=is:unread&maxResults=${limit}`);
  const ids = (list.messages ?? []).map(m => m.id);
  if (!ids.length) {
    // Genuinely empty inbox — drop cache so it doesn't grow unbounded.
    pruneTriageCache([]);
    return { emails: [], newSinceLastPoll: [] };
  }

  // Fetch metadata with a small stagger. Gmail free tier is ~250 quota units
  // per user per second; each messages.get is 5 units, so we cap at ~40/s.
  const results = await Promise.allSettled(ids.map((id, i) =>
    new Promise(resolve => setTimeout(resolve, i * 30)).then(() =>
      api(`/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date&metadataHeaders=Message-ID`)
    )
  ));
  let messages = results
    .filter(r => r.status === "fulfilled")
    .map(r => {
      const m = r.value;
      const h = Object.fromEntries((m.payload?.headers ?? []).map(x => [x.name.toLowerCase(), x.value]));
      return {
        id: m.id,
        threadId: m.threadId,
        from: h.from || "(unknown)",
        subject: h.subject || "(no subject)",
        date: h.date || "",
        internalDate: m.internalDate ? new Date(+m.internalDate).toISOString() : "",
        messageId: h["message-id"] || null,
        snippet: m.snippet || "",
      };
    });
  if (messages.length === 0) return { emails: [], newSinceLastPoll: [] };

  // Suppress ancient unreads: only surface emails newer than the high-water mark.
  const hwm = getHighWaterMark();
  if (hwm) messages = messages.filter(m => m.internalDate > hwm);
  if (messages.length === 0) {
    pruneTriageCache([]);
    return { emails: [], newSinceLastPoll: [] };
  }

  // Detect brand-new arrivals (newer than the last time we polled). The
  // "lastPolledUpTo" mark is separate from the read-based high-water mark so
  // marking things read doesn't hide new arrivals coming in.
  //
  // Very first poll ever: treat the entire inbox as baseline (0 arrivals),
  // otherwise every unread email would incorrectly be flagged as "new"
  // whenever the app restarts.
  const lastPolledUpTo = loadSettings().gmailLastPolledUpTo ?? null;
  const newSinceLastPoll = lastPolledUpTo
    ? messages.filter(m => m.internalDate > lastPolledUpTo)
    : [];
  const newest = messages.reduce((max, m) => m.internalDate > max ? m.internalDate : max, "");
  if (newest) saveSettings({ gmailLastPolledUpTo: newest });

  // ----- triage (cached) -----
  const cache = loadTriageCache();
  const stillPresent = new Set(messages.map(m => m.id));
  const toTriage = withAi ? messages.filter(m => !cache[m.id]) : [];
  let triageError = null;

  if (toTriage.length > 0) {
    try {
      const bundle = toTriage.map((m, i) =>
        `[${i}] FROM: ${m.from}\n    SUBJECT: ${m.subject}\n    DATE: ${m.date}\n    PREVIEW: ${m.snippet.slice(0, 200)}`
      ).join("\n\n");
      const reply = await llmComplete({
        messages: [
          { role: "system", content:
`You triage emails for a technical founder. For each numbered email, output ONE line in this exact format:
[index] TIER · one-sentence intent · TASK: short actionable follow-up (omit "TASK:" clause entirely if no follow-up is warranted)

TIER options:
- URGENT: customer issue, launch blocker, dated request from client, security alert
- IMPORTANT: teammate/client/business correspondence needing a response
- FYI: newsletter, receipt, notification, marketing, automated system, unrelated

Do not use markdown. Do not add extra commentary. One line per email, ordered by index.` },
          { role: "user", content: bundle },
        ],
        maxTokens: Math.min(1500, toTriage.length * 80 + 300),
        temperature: 0.1, tier: "cheap",
      });
      let matched = 0;
      for (const line of reply.split("\n")) {
        // Accept "[0] URGENT · …" or "0 URGENT · …" or "0. URGENT · …" or "0: URGENT · …"
        const m = line.match(/^\s*\[?(\d+)\]?[\s.:]*\s*(URGENT|IMPORTANT|FYI)\s*[·:\-–—]\s*(.+?)(?:\s*[·:\-–—]\s*TASK:\s*(.+?))?\s*$/i);
        if (!m) continue;
        const idx = +m[1];
        const email = toTriage[idx];
        if (!email) continue;
        cache[email.id] = {
          tier: m[2].toUpperCase(),
          intent: (m[3] || "").trim(),
          suggestedTask: (m[4] || "").trim() || null,
        };
        matched++;
      }
      if (matched === 0) {
        // Regex parsed no lines — surface the raw reply so the user sees why.
        triageError = `Triage returned no parseable lines. Raw reply: ${reply.slice(0, 200)}`;
        console.warn("[gmail] triage parse failure. Raw reply:\n" + reply);
      }
      saveTriageCache(cache);
    } catch (e) {
      // Surface the real error message so the user knows to check API key / model.
      triageError = String(e.message);
      console.error("[gmail] triage LLM call failed:", e);
    }
  }

  // Prune cache: drop entries for messages that are no longer unread (either
  // marked read externally or archived).
  pruneTriageCache([...stillPresent]);

  const enriched = messages.map(m => ({
    ...m,
    ...(cache[m.id] ?? { tier: null, intent: "", suggestedTask: null }),
  }));
  const enrichedNew = enriched.filter(m =>
    newSinceLastPoll.some(n => n.id === m.id)
  );

  return { emails: enriched, newSinceLastPoll: enrichedNew, triageError };
}

/** Mark a message id as read (remove UNREAD label) and advance the high-water
 * mark so this and everything older stops surfacing. */
export async function markRead(id, internalDate) {
  await api(`/messages/${id}/modify`, {
    method: "POST",
    body: JSON.stringify({ removeLabelIds: ["UNREAD"] }),
  });
  if (internalDate) setHighWaterMark(internalDate);
  const cache = loadTriageCache();
  delete cache[id];
  saveTriageCache(cache);
}
