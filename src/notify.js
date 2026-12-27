// OS-level desktop notifications via the renderer's native Notification API.
// Dedupes so we don't re-notify the same message every poll.
import { loadSettings, saveSettings } from "./store.js";

function notifiedIds() { return new Set(loadSettings().notifiedGmailIds ?? []); }
function saveNotifiedIds(set) { saveSettings({ notifiedGmailIds: [...set].slice(-500) }); }

// Fire a desktop notification. Returns true if actually shown, false if
// permission denied or duplicate.
export function notify({ title, body, tag, onClick }) {
  try {
    if (typeof Notification === "undefined") return false;
    if (Notification.permission === "denied") return false;
    if (Notification.permission !== "granted") {
      // Ask once; the promise never blocks. If user denies, subsequent calls
      // will just no-op.
      Notification.requestPermission();
      return false;
    }
    const n = new Notification(title, { body, tag, silent: false });
    if (onClick) n.onclick = () => { window.focus(); onClick(); };
    return true;
  } catch { return false; }
}

/**
 * Fire OS notifications for urgent/important emails that haven't been notified
 * before. Called on each Gmail poll — dedupes via a persisted ID set.
 */
export function notifyImportantEmails(emails, onOpen) {
  if (!Array.isArray(emails) || emails.length === 0) return;
  const already = notifiedIds();
  const fresh = emails.filter(m =>
    (m.tier === "URGENT" || m.tier === "IMPORTANT") && !already.has(m.id)
  );
  if (fresh.length === 0) return;

  if (fresh.length === 1) {
    const m = fresh[0];
    const from = m.from.replace(/<[^>]+>/, "").trim() || m.from;
    notify({
      title: `${m.tier === "URGENT" ? "🚨" : "📧"} ${m.tier} email from ${from}`,
      body: m.subject.slice(0, 200),
      tag: `gmail-${m.id}`,
      onClick: onOpen,
    });
  } else {
    // Batch — one summary notification instead of spamming N.
    const urgent = fresh.filter(m => m.tier === "URGENT").length;
    const important = fresh.length - urgent;
    const parts = [];
    if (urgent) parts.push(`${urgent} urgent`);
    if (important) parts.push(`${important} important`);
    notify({
      title: `📧 ${fresh.length} new important email${fresh.length > 1 ? "s" : ""}`,
      body: parts.join(" · ") + "\n" + fresh.slice(0, 3).map(m => `• ${m.subject.slice(0, 60)}`).join("\n"),
      tag: `gmail-batch-${Date.now()}`,
      onClick: onOpen,
    });
  }

  for (const m of fresh) already.add(m.id);
  saveNotifiedIds(already);
}

export function clearNotifiedIds() { saveSettings({ notifiedGmailIds: [] }); }
