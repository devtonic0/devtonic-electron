# Roadmap

**Desktop now:** keep a stable Electron application for dockable project work, guided setup, chat, navigation, task tracking and integrations. The priority is dependable communication: starting a worker, finishing a worker and verifying its output are different states.

- [x] Find provider prices in Usage, recalculate estimates locally and separate subscription comparisons from spend.
- [x] Replace Tasks with live Agents: show the current prompt, reported plan steps, pending follow-ups and verified project workers. Keep cron controls in Schedules.
- [x] Clear the prompt checklist at turn end. Show verified worker checklists separately in Tasks and Workers when the runner publishes them.
- [x] Remember folded sidebar groups. Follow chat activity until the reader scrolls up, with a shortcut back to Latest.
- [x] Detect extensionless scripts, mark syntax errors and offer local completions in Code.
- [x] Queue follow-ups, interrupt with a priority prompt, remove queued items and resume after a stop.
- [x] Stream public progress and edits, then collapse the activity. Open file-by-file Git diffs from replies and worker reports.

**Next:** isolate privileged renderer APIs behind a narrow preload bridge, add publisher signing and notarization, improve Windows and Mac process inspection, and cover more platform-specific interactive workflows. Keep local data private by default.

**Web:** maintain [the browser workspace](https://github.com/devtonic0/devtonic-web) with equivalent interactions where the local server can enforce the same trust boundaries.

**Native research:** [Devtonic Suite](https://github.com/devtonic0/devtonic-suite) tests a single-process GUI with [Devtonic Agent](https://github.com/devtonic0/devtonic-agent). Before considering a replacement, validate cancellation, approvals, credentials, project isolation, packaging, accessible navigation and feature parity. No migration is required today.
