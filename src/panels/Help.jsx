import React, { useState } from "react";

// Help: guide for every panel + core workflows.
const SECTIONS = [
  { title: "Getting started", body: `1. Pick or create a project with the project dropdown (top-left).
2. Ask Hermes about the project. Press Enter to send or Shift+Enter for a new line. Web links open in your default browser.
3. Paste project docs into a fresh session and Hermes scaffolds the trackers: phases, features, architecture — all live in <project>/devtonic.config.json and every panel updates in real time as it's edited (by you or by Hermes).` },
  { title: "⚡ Hermes chat", body: `Scroll up to pause automatic scrolling. Select Latest to follow the conversation again. Switch conversations in the session dropdown or start one with ＋. Expand the step counter to see tool activity and timing. Confirmed background jobs appear in the chat that started them. Select View worker for details. The worker’s result returns here even if you switch projects or restart Devtonic.` },
  { title: "Agents", body: `See what Hermes is working on now, which steps are done, and what’s queued in this chat. Open chat to stop or resume, or select a background worker to inspect it. Schedules opens recurring jobs. Use Progress for the project checklist.` },
  { title: "Tasks", body: `Follow the current prompt’s checklist until the turn ends or stops. Background work appears separately. Select a run in Workers to see its status and any steps the runner reports. Agents shows queued follow-ups; Progress keeps the project backlog.` },
  { title: "🌐 Map", body: `Your codebase as 3D clusters — one color per top-level folder. Thick colored links are real imports (colored by the source cluster: a blue thread into a red page means "page imports from lib"). The key (left) explains each cluster — click a color to hide/show that section. Click any file node to open it in Code. Drag to orbit, scroll to zoom.` },
  { title: "🏛 Architecture & 🧩 Features", body: `Living diagrams driven by devtonic.config.json. Architecture: layered stack map — click any node for its purpose and code references. Features: every feature grouped LIVE / BUILDING / PLANNED with its stack; click one for overview, start-to-finish flow (each step links into the code), and references. Hermes maintains these as you build.` },
  { title: "⌥ Code", body: `Check the detected language and select the syntax error count to jump to an error. Tab accepts a local suggestion; Esc dismisses it. Use ⌕ for text or AI search and ⇄ for search and replace. The separate Problems drawer runs tsc/eslint on demand. Select an error to jump to it or drag the drawer edge to resize.` },
  { title: "Git diff", body: `Activity shows public progress notes, tool steps and live code edits. It folds when the reply arrives. Expand the file count below a reply or worker report to choose a file, or click Git diff to review all changes in a docked tab. Filter by path or collapse a file to focus. The saved view compares the workspace at the start and end of the run, so simultaneous edits may also appear. Working tree shows the current checkout instead.` },
  { title: "⎇ Git", body: `Branch status, ahead/behind, one-click ⇅ sync (pull --rebase + push), stage-all commits, PR list. ✨ draft with AI has Hermes read the branch diff and write the PR title/body for your review; create normal or draft PRs; squash-merge with branch deletion.` },
  { title: "❯ Terminal", body: `Persistent bash bound to the project root (follows project switches). For full-screen TUI apps use your system terminal — this one is line-based.` },
  { title: "🗄 Database", body: `Auto-connects using SUPABASE_URL + service key found in your project's env files. Browse tables, page through rows, filter, insert/delete rows. Destructive actions confirm first.` },
  { title: "◔ Usage", body: `Select Find prices to download the public models.dev catalog and recalculate estimates locally. Recorded charges and valid manual prices take priority. Missing prices are unknown, not zero. Subscription comparisons don’t count toward spend or alerts. Daily warnings do not stop calls.` },
  { title: "🔑 Secrets & ⚙ Config", body: `Secrets: every env file as its own tab, values masked, click to reveal, copy per key, add new keys. Config: the actual Hermes agent — switch model/provider, toggle toolsets, install/enable plugins from git repos.` },
  { title: "⇪ Workspace (machine image)", body: `Export your entire setup — memory, skills, config, chat history, plugins, app settings, project trackers — as one .tar.gz. On a new machine: install Devtonic, run the setup wizard (installs Hermes), then Import the image. Identical brain, new hardware. Secrets export is opt-in.` },
  { title: "Layout", body: `Fold Workspace, Google or Project with its heading. This hides links, not open panels. Click a sidebar item to open it, or drag it directly to a pane. Drop in the center to add a tab, near an edge to split, or between tabs to reorder. Drag the dotted grip to move the entire pane. Press Esc to cancel or select Undo just after a move. Your layout is saved automatically. To restore the two-pane view, press Ctrl+K (⌘K on Mac) and choose Reset workspace layout. This keeps your open tabs.` },
];

export default function Help() {
  const [open, setOpen] = useState(0);
  return (
    <div className="panel-body">
      <div className="usage-scroll">
        {SECTIONS.map((s, i) => (
          <div key={s.title} className="help-sec">
            <button className="help-head" onClick={() => setOpen(o => (o === i ? -1 : i))}>
              <span className={`chev ${open === i ? "open" : ""}`}>▸</span> {s.title}
            </button>
            {open === i && <div className="help-body">{s.body}</div>}
          </div>
        ))}
      </div>
    </div>
  );
}
