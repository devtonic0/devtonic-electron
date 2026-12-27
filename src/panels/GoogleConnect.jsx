import React from "react";
import { getGoogleStatus, saveOAuthClient, signInWithGoogle, disconnectGoogle } from "../google-oauth.js";
import { loadSettings, saveSettings } from "../store.js";
import { openInBrowser } from "../browser.js";

// Shared "Connect Google" UI used by both Gmail + Calendar panels.
// Handles: (1) OAuth client credentials paste (one-time), (2) browser sign-in,
// (3) signed-in badge with disconnect.
export default function GoogleConnect({ label = "Gmail + Calendar", onChange }) {
  const [status, setStatus] = React.useState(getGoogleStatus());
  const [clientId, setClientId] = React.useState("");
  const [clientSecret, setClientSecret] = React.useState("");
  const [busy, setBusy] = React.useState("");
  const [error, setError] = React.useState("");
  const [authUrl, setAuthUrl] = React.useState("");

  const refresh = React.useCallback(() => {
    const s = getGoogleStatus();
    setStatus(s);
    onChange?.(s);
  }, [onChange]);

  function saveClient() {
    try {
      saveOAuthClient({ clientId: clientId.trim(), clientSecret: clientSecret.trim() });
      setClientId(""); setClientSecret("");
      refresh();
    } catch (e) { setError(String(e.message)); }
  }

  async function signIn() {
    setBusy("waiting for browser…"); setError(""); setAuthUrl("");
    try {
      await signInWithGoogle(url => setAuthUrl(url));
      refresh();
      setAuthUrl("");
    } catch (e) { setError(String(e.message)); }
    setBusy("");
  }

  function copyAuthUrl() {
    if (!authUrl) return;
    navigator.clipboard?.writeText(authUrl).catch(() => {});
  }

  const open = url => openInBrowser(url);

  if (!status.configured) {
    return (
      <div className="google-connect-hero">
        <div className="google-title">🔗 Connect Google for {label}</div>
        <div className="cfg-hint" style={{ marginBottom: 12 }}>
          One-time setup — create a Google OAuth Desktop client so Devtonic can access Gmail + Calendar on your behalf.
        </div>
        <ol className="google-steps">
          <li><a onClick={e => { e.preventDefault(); open("https://console.cloud.google.com/apis/credentials"); }} href="#">Open Google Cloud Console → Credentials</a></li>
          <li>Create Credentials → OAuth client ID → application type <b>Desktop app</b> → name "Devtonic"</li>
          <li>Enable APIs (one click each): <a onClick={e => { e.preventDefault(); open("https://console.cloud.google.com/apis/library/gmail.googleapis.com"); }} href="#">Gmail API</a> · <a onClick={e => { e.preventDefault(); open("https://console.cloud.google.com/apis/library/calendar-json.googleapis.com"); }} href="#">Calendar API</a></li>
          <li>Paste the client ID and client secret below</li>
        </ol>
        <div className="google-inputs">
          <input value={clientId} onChange={e => setClientId(e.target.value)}
                 placeholder="123-abc.apps.googleusercontent.com" />
          <input type="password" value={clientSecret} onChange={e => setClientSecret(e.target.value)}
                 placeholder="GOCSPX-… client secret" />
          <button className="send-btn" onClick={saveClient}
                  disabled={!clientId.trim() || !clientSecret.trim()}>save</button>
        </div>
        {error && <div className="db-error" style={{ marginTop: 8 }}>⚠️ {error}</div>}
        <div className="cfg-hint" style={{ marginTop: 12 }}>
          Google explicitly permits shipping desktop-app client secrets in code (RFC 8252). Stored in <code>~/.hermes-mission-control.json</code>, never sent anywhere but Google.
        </div>
      </div>
    );
  }

  if (!status.connected) {
    return (
      <div className="google-connect-hero">
        <div className="google-title">🔗 Sign in with Google</div>
        <div className="cfg-hint" style={{ marginBottom: 12 }}>
          OAuth client configured. Click sign-in — your browser opens, you consent, and you're back here signed in.
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button className="send-btn" onClick={signIn} disabled={!!busy}>
            {busy || "🌐 sign in with Google"}
          </button>
          <button className="tb-btn"
                  onClick={() => { saveSettings({ google: null }); refresh(); }}
                  title="Clear the saved OAuth client (start over)">↺ reset client</button>
        </div>
        {busy && authUrl && (
          <div className="google-auth-fallback">
            <div className="cfg-hint" style={{ marginBottom: 6 }}>
              Browser didn't open? Copy this URL into any browser to complete sign-in:
            </div>
            <div className="google-auth-url">
              <code>{authUrl.slice(0, 90)}…</code>
              <button className="tb-btn" onClick={copyAuthUrl}>📋 copy</button>
              <button className="tb-btn" onClick={() => openInBrowser(authUrl)}>↗ retry</button>
            </div>
          </div>
        )}
        {error && <div className="db-error" style={{ marginTop: 8 }}>⚠️ {error}</div>}
      </div>
    );
  }

  return (
    <div className="google-signed">
      <span className="google-avatar">✓</span>
      <div>
        <div className="google-email">{status.email}</div>
        <div className="cfg-hint">Signed in — {label} enabled</div>
      </div>
      <div style={{ flex: 1 }} />
      <button className="tb-btn" style={{ color: "var(--red)" }}
              onClick={() => { disconnectGoogle(); refresh(); }}>
        sign out
      </button>
    </div>
  );
}
