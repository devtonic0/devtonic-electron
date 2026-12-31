# Devtonic Desktop

An Electron workspace for working with [Hermes Agent](https://github.com/NousResearch/hermes-agent) on a local project. Keep the conversation, editor, terminal and Git review side by side. The [browser edition](https://github.com/devtonic0/devtonic-web) is a separate app.

![A foreground reply and a completed worker each have a Git diff. The worker’s two files are open beside chat.](docs/images/worker-diff.png)

## Get started

Download the [latest installer](https://github.com/devtonic0/devtonic-electron/releases/latest) for your platform. See [Setup](docs/setup.md) for Windows, macOS and Linux requirements, signing status and first launch.

**Settings → App updates** shows the installed version, **Check now** and the automatic update switch. From 1.1.4, packaged apps check GitHub at launch and every six hours, download a verified newer installer and apply it when you quit normally. Save your work, quit and wait for the installation to finish before reopening. Debian packages need system authorization. A check never restarts your workspace or updates your separate Hermes installation. Older versions need one manual upgrade.

From a checkout with Node 22.12+ and npm (use the version in `.nvmrc`):

```sh
npm ci
npx --no-install install-electron
npm test
npm run app
```

Select a project you trust. Use an existing Hermes installation, opt in to the guided installer, or continue offline to try the editor and tracker. Configure model access separately. Devtonic runs with your account's filesystem permissions and is not a sandbox. Review [Security](SECURITY.md) and [Local data and backups](docs/data.md) before opening a project or connecting accounts.

## Work in a project

- **Arrange the workspace.** Use Ctrl/⌘+K to find a tool. Drag a tab to move one tool, the pane grip to move the group, or a sidebar item to place it. Preview a split at an edge, merge in the center, or reorder along a tab strip. Cancel with Escape or undo the move.
- **Simplify the sidebar.** Select Workspace, Google or Project to fold just that group. Google and Project start folded. Both sidebar widths remember your choices, and the finder can still open hidden tools. [Compare the layouts](docs/images/sidebar.png).
- **Edit locally.** Code looks at the filename and contents to identify the language, including scripts without an extension. Select the syntax error count to jump to an error. **Tab** accepts a displayed local suggestion and **Esc** dismisses it. Suggestions use the open document and its language, not a model. Run **Problems** separately for project checks.
- **Read earlier messages.** Chat follows new replies, activity and worker reports. Scroll up to read without losing your place. Select **Latest** or scroll to the bottom to follow again.
- **Follow a turn.** Public progress messages, tool results and file edits appear in a live activity list. Completed activity folds away; expand it again to review the steps. A worker's launch notice and final report are separate from the foreground reply.
- **Review changes.** Expand a file summary or select **Git diff** on a reply or worker report. The review tab can show all files or filter to one. A review compares the workspace at two points in time; other edits made during that interval can appear too. **Working tree** shows current changes separately.
- **Explore and track.** Search the import map and open files in Code. Filter or sort Progress without changing the saved order. Usage reads the selected profile's recorded activity. Secrets shows the destination before you save; saving does not resubmit a prompt.

## Find model prices

Open **Usage → Find prices**. The app downloads the public models.dev catalog and matches provider and model IDs locally. It refreshes estimates for the last 30 days, including separate cache reads and writes. Choose a period to see totals, daily values and individual models.

Manual fields take **USD per million tokens**, not token counts. For example, enter `0.40` for a cache read price of $0.40 per million. Blank uses the listed price; `0` means free. The app ignores saved manual prices outside $0–$10,000 per million and uses listed prices when available. **Reset manual rates** clears only that model’s overrides.

Hermes amounts win over estimates. Subscription usage such as OpenAI Codex stays **Included**. Its **API equivalent** is a comparison, not a bill, and does not count toward daily alerts. List prices are current base rates, not historical invoices or long-context tiers. Missing amounts remain unknown, not free.

## Follow live work in Agents

Open **Workspace → Tasks** or choose **View tasks** on a running plan. The current prompt's checklist clears when the turn ends, including after a confirmed stop. Background work appears separately. Select a run in **Workers** to inspect its reported steps. A runner that doesn't publish a checklist still shows its status; Devtonic doesn't guess steps from logs. Use **Agents** for queued prompts and **Progress** for the saved project backlog.

Open **Agents** next to Hermes in the sidebar. The top card follows the current chat: the prompt, elapsed time, what Hermes is doing and which messages are waiting. A check marks a finished step, a spinning ring marks work in progress and a dotted ring marks a pending step. With a reported plan, the bar counts completed steps. Without one, the panel shows recent activity without guessing a percentage. Motion respects your system’s reduced-motion setting.

- **Open chat** returns to the composer to stop the turn or manage queued prompts. A paused queue stays put until you resume it.
- **Background workers** lists verified dispatches for this project, even from another chat. Select a worker for details. Finished runs leave the panel; their reports stay in the original chat.
- **Schedules** opens recurring jobs. **Progress** still holds the project checklist. Existing layouts keep the former Tasks tab in place under its new name.

![Agents showing a live three-step plan and one queued follow-up in an isolated test project](docs/images/agents.png)

## Send a follow-up

| Action | Control |
| --- | --- |
| Send, or queue behind a running turn | Enter or **Queue** |
| Insert a line break | Shift+Enter |
| Stop the current turn and put a prompt first | Ctrl+Enter or ⌘+Enter, **Interrupt & send** |
| Remove an unsent prompt | × on its queue row |
| Stop without draining the queue | **Stop**, then **Resume queue** when ready |

![An active turn with one queued follow-up, a separate draft and the interrupt and queue controls](docs/images/queue.png)

The queue belongs to one project and conversation. Queued prompts are kept in memory, not sent until their turn, and discarded on exit. If a stop cannot be confirmed, check the session before resuming. Interrupting does not undo changes or stop detached workers. The screenshots use a test project and a scripted worker.

## Documentation

[Setup](docs/setup.md) · [Troubleshooting](docs/troubleshooting.md) · [Architecture](docs/architecture.md) · [Roadmap](docs/roadmap.md) · [Build installers](docs/releasing.md) · [Contributing](CONTRIBUTING.md) · [MIT license](LICENSE)
