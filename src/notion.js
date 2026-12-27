// Notion API client — syncs devtonic.config.json to Notion databases.
// Uses the Notion REST API (v2022-06-28). One integration token, three
// databases (phases, features, todos) per project. Upsert-by-name so re-syncs
// don't duplicate rows.
import { loadSettings, saveSettings } from "./store.js";

const NOTION_VERSION = "2022-06-28";
const API = "https://api.notion.com/v1";

function notionConfig() {
  const s = loadSettings();
  return s.notion ?? {};
}

function saveNotionConfig(patch) {
  const s = loadSettings();
  saveSettings({ notion: { ...(s.notion ?? {}), ...patch } });
}

function projectKey(projectRoot) {
  // stable per-project key so different repos can point at different DBs
  return projectRoot.replace(/[^\w]/g, "_");
}

async function api(token, path, opts = {}) {
  const r = await fetch(`${API}${path}`, {
    ...opts,
    headers: {
      "Authorization": `Bearer ${token}`,
      "Notion-Version": NOTION_VERSION,
      "Content-Type": "application/json",
      ...(opts.headers ?? {}),
    },
  });
  const body = await r.json().catch(() => null);
  if (!r.ok) throw new Error(body?.message ?? `HTTP ${r.status}`);
  return body;
}

// ---------- token / status ----------
export function getNotionStatus() {
  const c = notionConfig();
  return {
    connected: !!c.token,
    workspace: c.workspace || null,
    projects: c.projects ?? {},
  };
}

export async function connectNotion(token) {
  if (!token?.trim()) throw new Error("token required");
  // Verify by hitting /users/me
  const me = await api(token.trim(), "/users/me");
  saveNotionConfig({
    token: token.trim(),
    workspace: me?.bot?.workspace_name || me?.name || "Notion workspace",
  });
  return me;
}

export function disconnectNotion() {
  const s = loadSettings();
  saveSettings({ notion: null });
}

// ---------- database provisioning ----------
// Search for a page the user has shared with the integration, so we can create
// child databases inside it. Returns [{ id, title }].
export async function listSharedPages() {
  const c = notionConfig();
  if (!c.token) throw new Error("Not connected");
  const r = await api(c.token, "/search", {
    method: "POST",
    body: JSON.stringify({
      filter: { value: "page", property: "object" },
      page_size: 50,
    }),
  });
  return (r.results ?? []).map(p => ({
    id: p.id,
    title: p.properties?.title?.title?.[0]?.plain_text
        ?? p.properties?.Name?.title?.[0]?.plain_text
        ?? "(untitled)",
    icon: p.icon?.emoji || "📄",
  }));
}

// Create the three tracking databases as children of `parentPageId`.
// Idempotent: if IDs are already saved for this project, does nothing.
export async function provisionDatabases(projectRoot, parentPageId, projectName) {
  const c = notionConfig();
  if (!c.token) throw new Error("Not connected");
  const key = projectKey(projectRoot);
  const existing = c.projects?.[key];
  if (existing?.phases && existing?.features && existing?.todos) return existing;

  const parent = { type: "page_id", page_id: parentPageId };
  const dbSpec = (title, extra) => ({
    parent, title: [{ text: { content: title } }],
    properties: {
      Name: { title: {} },
      Status: {
        select: {
          options: [
            { name: "done", color: "green" },
            { name: "active", color: "yellow" },
            { name: "pending", color: "default" },
            { name: "live", color: "green" },
            { name: "building", color: "yellow" },
            { name: "planned", color: "default" },
            { name: "open", color: "red" },
          ],
        },
      },
      ...extra,
    },
  });

  const phases = await api(c.token, "/databases", {
    method: "POST",
    body: JSON.stringify(dbSpec(`${projectName} · Phases`, {})),
  });
  const features = await api(c.token, "/databases", {
    method: "POST",
    body: JSON.stringify(dbSpec(`${projectName} · Features`, {
      Description: { rich_text: {} },
      Stack: { multi_select: {} },
    })),
  });
  const todos = await api(c.token, "/databases", {
    method: "POST",
    body: JSON.stringify(dbSpec(`${projectName} · Todos`, {
      Done: { checkbox: {} },
    })),
  });

  const ids = { phases: phases.id, features: features.id, todos: todos.id };
  saveNotionConfig({
    projects: { ...(c.projects ?? {}), [key]: ids },
  });
  return ids;
}

// ---------- sync ----------
async function queryAll(dbId, token) {
  const rows = [];
  let cursor;
  do {
    const r = await api(token, `/databases/${dbId}/query`, {
      method: "POST",
      body: JSON.stringify({ page_size: 100, start_cursor: cursor }),
    });
    rows.push(...(r.results ?? []));
    cursor = r.has_more ? r.next_cursor : null;
  } while (cursor);
  return rows;
}

function nameOf(row) {
  return row.properties?.Name?.title?.[0]?.plain_text ?? "";
}

async function upsertPage(token, dbId, byName, name, props) {
  const existing = byName.get(name);
  if (existing) {
    await api(token, `/pages/${existing.id}`, {
      method: "PATCH",
      body: JSON.stringify({ properties: props }),
    });
  } else {
    await api(token, "/pages", {
      method: "POST",
      body: JSON.stringify({ parent: { database_id: dbId }, properties: props }),
    });
  }
}

/**
 * Poll ALL databases the integration has access to (via /search) for pages
 * edited since `sinceIso`. Returns a flat list of alerts sorted newest-first.
 * This catches Tasks / Meetings / Projects created by teammates in the shared
 * workspace, not just Devtonic's own tracking databases.
 */
export async function pollForAlerts(projectRoot, sinceIso) {
  const c = notionConfig();
  if (!c.token) return [];

  // Discover every database the integration can see.
  const search = await api(c.token, "/search", {
    method: "POST",
    body: JSON.stringify({ filter: { value: "database", property: "object" }, page_size: 100 }),
  });
  const databases = (search.results ?? []).map(d => ({
    id: d.id,
    title: (d.title ?? []).map(t => t.plain_text).join("") || "(untitled)",
  }));
  if (databases.length === 0) return [];

  // Emoji per DB name — falls back to a generic icon.
  const emojiFor = t => {
    const s = t.toLowerCase();
    if (s.includes("task")) return "✓";
    if (s.includes("meeting")) return "🎙";
    if (s.includes("project")) return "📁";
    if (s.includes("phase")) return "📅";
    if (s.includes("feature")) return "🧩";
    if (s.includes("todo")) return "✓";
    return "📄";
  };

  const queryEdited = async db => {
    try {
      const r = await api(c.token, `/databases/${db.id}/query`, {
        method: "POST",
        body: JSON.stringify({
          filter: sinceIso ? {
            timestamp: "last_edited_time",
            last_edited_time: { after: sinceIso },
          } : undefined,
          sorts: [{ timestamp: "last_edited_time", direction: "descending" }],
          page_size: 25,
        }),
      });
      return (r.results ?? []).map(p => ({
        kind: db.title.toLowerCase(),
        dbLabel: `${emojiFor(db.title)} ${db.title}`,
        id: p.id,
        name: nameOf(p) || "(untitled)",
        status: p.properties?.Status?.select?.name
             ?? p.properties?.Status?.status?.name
             ?? null,
        done: p.properties?.Done?.checkbox ?? null,
        url: p.url,
        editedAt: p.last_edited_time,
        createdAt: p.created_time,
        isNew: !sinceIso || p.created_time > sinceIso,
      }));
    } catch { return []; }
  };

  const results = await Promise.all(databases.map(queryEdited));
  return results.flat().sort((a, b) => b.editedAt.localeCompare(a.editedAt));
}

/**
 * Sync devtonic.config.json → Notion. Returns { phases, features, todos } counts.
 * Silently no-ops when Notion isn't connected or the project has no DB mapping
 * (so we can safely call this on every save).
 */
export async function syncToNotion(mission, projectRoot) {
  const c = notionConfig();
  if (!c.token) return null;
  const key = projectKey(projectRoot);
  const ids = c.projects?.[key];
  if (!ids) return null;

  const [phaseRows, featureRows, todoRows] = await Promise.all([
    queryAll(ids.phases, c.token),
    queryAll(ids.features, c.token),
    queryAll(ids.todos, c.token),
  ]);
  const phaseByName = new Map(phaseRows.map(r => [nameOf(r), r]));
  const featureByName = new Map(featureRows.map(r => [nameOf(r), r]));
  const todoByName = new Map(todoRows.map(r => [nameOf(r), r]));

  const rich = s => [{ text: { content: String(s ?? "").slice(0, 1900) } }];
  const title = s => [{ text: { content: String(s ?? "").slice(0, 200) } }];
  const sel = s => (s ? { name: String(s) } : null);

  for (const ph of mission.phases ?? []) {
    await upsertPage(c.token, ids.phases, phaseByName, ph.name, {
      Name: { title: title(ph.name) },
      Status: { select: sel(ph.status) },
    });
  }
  for (const f of mission.features ?? []) {
    await upsertPage(c.token, ids.features, featureByName, f.name, {
      Name: { title: title(f.name) },
      Status: { select: sel(f.status) },
      Description: { rich_text: rich(f.desc) },
      Stack: { multi_select: (f.stack ?? []).slice(0, 10).map(s => ({ name: String(s).slice(0, 100) })) },
    });
  }
  for (const t of mission.todos ?? []) {
    await upsertPage(c.token, ids.todos, todoByName, t.text, {
      Name: { title: title(t.text) },
      Done: { checkbox: !!t.done },
      Status: { select: sel(t.done ? "done" : "open") },
    });
  }

  return {
    phases: (mission.phases ?? []).length,
    features: (mission.features ?? []).length,
    todos: (mission.todos ?? []).length,
    syncedAt: new Date().toISOString(),
  };
}
