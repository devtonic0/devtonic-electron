// Google OAuth 2.0 for desktop apps — loopback IP redirect flow with PKCE.
// One shared token across Gmail + Calendar (scoped for both).
//
// Setup (one-time per Devtonic install):
//   1. Google Cloud Console → APIs & Services → Credentials
//   2. Create OAuth client ID → type: "Desktop app" → name "Devtonic"
//   3. Enable Gmail API + Google Calendar API on the same project
//   4. Paste client_id + client_secret into Devtonic's settings on first use
//
// Google explicitly permits shipping the desktop-app client secret in code
// (see the RFC 8252 note in Google's docs). No proxy or Devtonic server needed.
import { loadSettings, saveSettings } from "./store.js";
import { openInBrowser } from "./browser.js";

const http = window.require("http");
const crypto = window.require("crypto");
const os = window.require("os");

const SCOPES = [
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.modify",         // mark as read
  "https://www.googleapis.com/auth/calendar.readonly",
  "https://www.googleapis.com/auth/calendar.events",      // create events for suggested tasks later
  "openid", "email", "profile",
];

function googleConfig() { return loadSettings().google ?? {}; }
function saveGoogleConfig(patch) {
  const s = loadSettings();
  saveSettings({ google: { ...(s.google ?? {}), ...patch } });
}

export function getGoogleStatus() {
  const c = googleConfig();
  return {
    configured: !!(c.clientId && c.clientSecret),
    connected: !!c.refreshToken,
    email: c.email || null,
    clientId: c.clientId || null,
  };
}

export function saveOAuthClient({ clientId, clientSecret }) {
  if (!clientId?.trim() || !clientSecret?.trim()) throw new Error("both clientId and clientSecret required");
  saveGoogleConfig({ clientId: clientId.trim(), clientSecret: clientSecret.trim() });
}

export function disconnectGoogle() {
  const s = loadSettings();
  // Keep the OAuth client credentials; drop the tokens.
  saveSettings({
    google: { ...(s.google ?? {}), refreshToken: null, accessToken: null, expiresAt: null, email: null },
  });
}

// ---------- PKCE ----------
function b64url(buf) {
  return buf.toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
function makePkce() {
  const verifier = b64url(crypto.randomBytes(32));
  const challenge = b64url(crypto.createHash("sha256").update(verifier).digest());
  return { verifier, challenge };
}

/**
 * Kick off the browser OAuth flow. Spins up a temporary localhost HTTP server
 * to receive the redirect, opens the consent page in the user's default browser,
 * then swaps the auth code for tokens. Resolves once tokens are saved.
 *
 * @param {(url: string) => void} [onUrl]  optional — called with the auth URL
 *        before the browser launches, so the UI can display it as a fallback
 *        the user can copy/paste if xdg-open silently fails.
 */
export async function signInWithGoogle(onUrl) {
  const c = googleConfig();
  if (!c.clientId || !c.clientSecret) throw new Error("OAuth client not configured");
  const { verifier, challenge } = makePkce();

  // Find a free port, start listening, then build the redirect URI from the
  // port we actually got. Google's desktop-app flow allows any loopback port.
  const { port, server, waitForCode } = await startLoopbackServer();
  // Google's desktop-app loopback flow accepts either 127.0.0.1 OR localhost.
  // The generated client.json lists `http://localhost` so match that scheme.
  const redirectUri = `http://localhost:${port}/oauth/callback`;

  const params = new URLSearchParams({
    client_id: c.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: SCOPES.join(" "),
    code_challenge: challenge,
    code_challenge_method: "S256",
    access_type: "offline",
    prompt: "consent",
  });
  const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
  onUrl?.(authUrl);
  openInBrowser(authUrl);
  const code = await waitForCode(120_000);   // 2 min timeout
  server.close();

  // Exchange code for tokens
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code, client_id: c.clientId, client_secret: c.clientSecret,
      redirect_uri: redirectUri, grant_type: "authorization_code",
      code_verifier: verifier,
    }),
  });
  const tokens = await tokenRes.json();
  if (!tokenRes.ok) throw new Error(`Token exchange failed: ${tokens.error_description || tokens.error || tokenRes.status}`);

  // Fetch profile to know which account signed in
  const meRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { authorization: `Bearer ${tokens.access_token}` },
  });
  const me = await meRes.json();

  saveGoogleConfig({
    refreshToken: tokens.refresh_token,
    accessToken: tokens.access_token,
    expiresAt: Date.now() + (tokens.expires_in - 30) * 1000,
    email: me.email,
    name: me.name,
  });
  return { email: me.email, name: me.name };
}

function startLoopbackServer() {
  return new Promise((resolve, reject) => {
    let waiters = [];
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, `http://127.0.0.1`);
      if (url.pathname !== "/oauth/callback") { res.writeHead(404); res.end(); return; }
      const code = url.searchParams.get("code");
      const err = url.searchParams.get("error");
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`
        <!doctype html><html><body style="font-family:system-ui;background:#0b0e14;color:#e6edf3;padding:60px;text-align:center">
          <h2>${code ? "✓ Signed in to Devtonic" : "⚠️ Sign-in failed"}</h2>
          <p style="opacity:.7">${code ? "You can close this tab and return to Devtonic." : err || "no code returned"}</p>
        </body></html>
      `);
      for (const [ok, fail] of waiters) code ? ok(code) : fail(new Error(err || "no code"));
      waiters = [];
    });
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      const waitForCode = timeoutMs => new Promise((ok, fail) => {
        waiters.push([ok, fail]);
        setTimeout(() => fail(new Error("Auth timed out — no callback received")), timeoutMs);
      });
      resolve({ port, server, waitForCode });
    });
    server.on("error", reject);
  });
}

/**
 * Return a valid access token, refreshing via refresh_token when expired.
 * Throws if not connected.
 */
export async function getAccessToken() {
  const c = googleConfig();
  if (!c.refreshToken) throw new Error("Not signed in");
  if (c.accessToken && c.expiresAt && Date.now() < c.expiresAt) return c.accessToken;
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: c.clientId, client_secret: c.clientSecret,
      refresh_token: c.refreshToken, grant_type: "refresh_token",
    }),
  });
  const t = await r.json();
  if (!r.ok) throw new Error(`Token refresh failed: ${t.error_description || t.error || r.status}`);
  saveGoogleConfig({
    accessToken: t.access_token,
    expiresAt: Date.now() + (t.expires_in - 30) * 1000,
  });
  return t.access_token;
}
