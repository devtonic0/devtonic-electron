# Desktop architecture

```text
OS shortcut → Electron main → local Vite/React renderer → docked panels
                    │                       │
                    │ runtime & dialogs     ├─ project tracker + private GUI state
                    │                       ├─ CLI turns → chat, tools and receipts
                    └─ bootstrap            └─ optional integrations and local processes
```

## Code guide

- `electron/main.cjs` owns the single-instance window, folder and file pickers, external link policy and restart. `electron/navigation.cjs` checks protocols. Only the trusted local renderer gets Node access. Remote content is not loaded into the main window.
- `electron/runtime.cjs` owns bootstrap and checks the IPC sender. Only a pinned install script is accepted. It uses an argument array, a temporary installer and a final launcher probe; raw installation output is not sent into chat. `src/runtime-paths.mjs` centralizes platform-specific resolution without searching a relative working directory.
- `src/App.jsx` owns the dock and global subscriptions. Drop previews distinguish a tab insertion from a pane split. A pane grip moves a group. `src/store.js` binds the selected project to the tracker and differentiates chat histories by both root and session. An inactive tab is not a reliable owner for a background task.
- `src/panels/Chat.jsx` consumes Hermes output. A confirmed launch and a completed worker are different events. Project and session identity must be captured at launch, not looked up in the foreground when the worker finishes. Detached status integration depends on a compatible local dispatcher; the app does not install or grant permissions to arbitrary worker scripts.
- `src/chat-launch.mjs` retries creation only when the initial resume explicitly rejects an unknown session before accepting any work. A nonempty session ID in an initialization event rules out retry, even if the final result omits that ID.
- `src/prompt-queue.mjs` owns one active foreground slot and a memory-only list scoped to project and conversation. `PromptQueue.jsx` drains after the previous reply renders, preserving both history and any unsent draft. An explicit interrupt inserts the replacement first; a manual stop or failed turn pauses pending messages. Only a terminal result (or the exit of a standalone, non-gateway CLI) releases an interrupted turn automatically. When the CLI is a gateway viewer, `src/cli-stop.mjs` keeps it attached while the main process (`runtime` IPC) requests `prompt.cancel` for one matching admission. The host checks the Devtonic route, session ID and exact prompt before cancelling. A missing or ambiguous match pauses the queue. Gateway attach credentials stay on the host.
- `src/panels/Setup.jsx` guides first use; provider configuration and project initialization are separate. Setup never needs a key in a prompt.
- `src/workspace-archive.mjs` maps stable archive names to explicitly selected destinations. No raw archive is extracted directly into the user's home.
- `Navigation.jsx` stores each group's collapsed boolean separately from the dock tree. Hiding links does not unmount a tab or filter the finder. Chat follows content growth inside the scrollable transcript, not the document. Reading earlier messages pauses following; Latest, scrolling back down or starting a new turn resumes it.
- Code checks the file name first, then looks for a shebang or other clues in the first 4,096 characters. Local suggestions and parser markers use the active document, not a model request or a project scan. Syntax checks are limited to supported grammars, 262,144 UTF-16 code units and 20 errors. The Problems drawer still runs project checks on request.

## Live Agents

`plan` is the separate **Tasks** tab. Its foreground checklist belongs to the current prompt. The chat context asks for a fresh `todo_list` on multi-step requests, including worker chains. A read of the runtime’s session-wide list cannot seed this view. Only IDs from a matched, successful write in this turn are admitted; merge responses can contain unrelated earlier IDs. Reject stale revisions. For a CLI result capped at 5,000 characters, use only the paired, validated input with an explicit success flag. A finished turn does not save the plan in the activity history.

Worker steps are a separate, project-scoped view in Tasks and Workers, not part of the prompt plan. Only an explicit checklist from a verified run counts; never derive one from logs, commands or report prose. Checking off every step is not a successful run result.

A compatible dispatcher can replace `tasks.json` (up to 128 KiB) in the worker directory with a complete public snapshot. Include `fix_id`, `started_at` (integer seconds), `workdir` and `todos`. Each of up to 256 rows needs a unique string `id`, plain `content` and a `status` of `pending`, `in_progress`, `completed` or `cancelled`. The same fields on `report.json` supply the final snapshot. The inbox matches the dispatch, PID, start and project and keeps the last valid rows if a write is partial. Display text is redacted and limited to 240 characters. Up to 24 completed runs stay in window memory, not chat or settings. Reloading recovers live checklists, not finished ones.

The saved dock ID `tasks` now opens `Agents.jsx`. The old schedule controls have their own `schedules` ID. `src/agent-monitor.mjs` exposes a renderer-local snapshot via `useSyncExternalStore`, so opening the panel during a turn or moving it doesn’t start a second queue or poller. `PromptQueue.jsx` publishes the active slot and pending prompts for the selected conversation, never the composer draft. `worker-inbox.mjs` publishes only verified dispatches; the monitor filters them by project, not by chat. A worker awaiting its report is not shown as running. The panel does not inspect OS command lines or stop processes.

`src/turn-activity.mjs` accepts public `todo_list` steps on successful tool completion. A structured result supplies the list; on streams without an output field the matching call’s validated labels and statuses are used, including merge-by-ID updates. Cancelled items are omitted. This is a count of reported steps, not an estimate. If no plan is available, show the recent public actions and an indeterminate indicator. Plan labels and timers are transient; neither the project checklist nor saved history receives a copy of the plan.

## Activity and Git diff

`src/turn-activity.mjs` pairs tool calls and outcomes by call ID. Complete public text before a CLI tool boundary becomes commentary. The answer is delivered independently, without waiting for Git. Private channels, raw inputs and output logs do not belong in the activity history.

`src/reviews.js` starts a comparison per turn and per verified worker receipt. `electron/git-review.cjs` compares the initial checkout with the workspace as it exists when the reply or report is observed. This captures staged changes, commits made during the interval, deletions and untracked files in the project or its immediate child repositories. It does not identify the author: concurrent edits can be included. Before-images of dirty files stay in memory. A restarted worker can still use the original commit and file metadata, but may have no patch for an initially dirty file.

`src/panels/Review.jsx` renders the collapsible activity, file summary and docked **Git diff** tab. Cached reviews are scoped to the project and run ID. A missing or expired review is never replaced by the current checkout; **Working tree** is a separate action. See [local data](data.md).

## Usage pricing

`src/panels/usage-prices.mjs` downloads the public models.dev index on demand without credentials, referrer, usage data or model IDs. `usageCatalog` in local settings stores only matching USD-per-million rates and their retrieval time. A failed request keeps prior rates. `usage-data.mjs` applies explicit `usageRates` fields over catalog fields without altering recorded amounts. It requires rates for all used buckets and separates subscription equivalents from spend. No inferred per-call context tiers, private discounts or request fees are included.

## Extending the app

Give a panel a stable tab ID in `App.jsx`. Make project changes invalidate old state, cancel subscriptions on unmount and keep long-running delivery outside ephemeral components. Separate parsing and state transitions into testable modules. Send tool arguments as arrays rather than shell strings. Do not put secrets into bus notifications, terminal command arguments, logs or tracker fields.

The [web client](https://github.com/devtonic0/devtonic-web) has a different trust boundary: a local backend mediates filesystem and process access. Keep UI behavior and data contracts aligned, not Electron-specific APIs. [Suite](https://github.com/devtonic0/devtonic-suite) explores an agent embedded directly in a native GUI. It does not yet replace the desktop application.
