# Project files, secrets and backups

| Data | Location | Sharing guidance |
| --- | --- | --- |
| Tracker, notes, phases and map annotations | `devtonic.config.json` at the project root | Review for private content before intentionally sharing. Old `.hermes/mission.json` trackers are migrated. |
| GUI settings, chat history, layout and integrations | `~/.hermes-mission-control.json` | Private. The application creates new settings with owner-only permissions on POSIX. Protect existing copies and backups. |
| Hermes configuration | `<profile>/config.yaml` | Private. This is not the project tracker. |
| Provider credentials | `<profile>/.env` or the provider's auth store | Private. Configure through Config or provider authentication. |
| Project environment | The exact file displayed in Secrets | Private. Add environment files to your project's ignore rules separately. |
| Hermes sessions, logs and usage | Agent profile | May contain prompts, local paths and provider information. |
| Optional detached worker state | `<profile>/fix-workers/` | Can include private instructions and results. Do not publish. |

`~/.devtonic/reviews/` holds up to 100 local patches and worker baselines outside chat history. Patches are limited to 1 MiB per file and 4 MiB per review. Known credential files are excluded and common secret patterns are redacted, but source and filenames can still be sensitive. You can delete this cache while Devtonic and workers are stopped; older reports then lose their patches.

`~` means your user home. For profile defaults and overrides see [setup](setup.md). A new install starts in a Welcome folder under `Devtonic Projects`, not the entire home directory. Changing the selected project does **not** change the agent profile or automatically rotate credentials.

## Before saving a secret

- Check the project, absolute destination path and variable name. Two files may define the same name. Do not put an API key into the project if the intention is to configure a shared model provider.
- Verify why the value is needed. A model request is a suggestion, not permission to disclose a key. Cancel an unexpected request. Never include the value in a chat message or a command line.
- A running server may need to be restarted to pick up new environment variables. Verify the affected feature without printing the key. If a credential leaks, revoke it with the provider.

## Move a workspace

The Workspace panel writes an **unencrypted** tar.gz archive. By default only the current project's tracker is selected. Check the paths for both export and restore. Use a private destination outside all selected directories. App settings, profiles, credentials, skills, plugins, schedules and chats are opt-in. Stop active writers and back up important data first; a live database may have changes outside its main file.

Use only your own trusted archives. On import, select the intended project and profile, choose only the components to restore and review the confirmation. Existing selected items are backed up before copying; folders merge rather than deleting unrelated files. A backup may itself contain secrets. Protect or securely dispose of it after verification. Restart Devtonic and verify connections. This is not a full disk or repository backup.
