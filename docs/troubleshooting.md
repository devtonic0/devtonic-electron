# Troubleshooting

| Symptom | First check | Next step |
| --- | --- | --- |
| The installer is blocked | Verify the source and checksum. Windows is unsigned; Mac is not notarized. | Use an approved source build. Do not bypass OS security controls. |
| Setup cannot find Hermes | Check the path it shows against `hermes --version` in your own shell. | Set an absolute `DEVTONIC_HERMES`, restart, then choose **Check again**. GUI launchers often have a different PATH. |
| Setup detects a broken installation | Check Git, network, free space, PowerShell policy or Bash, and whether another installation is active. | Repair using upstream instructions. Devtonic avoids overwriting a detected checkout. |
| Provider lists are missing | Confirm the active profile, model and authentication. Some catalogs depend on a compatible Hermes checkout. | Retry Config, or configure Hermes in an external interactive terminal. The built-in terminal uses pipes rather than a full TTY. |
| A tab disappeared | Look for a maximized pane or collapsed tab group. | Use Undo immediately after moving it or find **Reset workspace**. A layout reset is not a credentials reset. |
| A worker launched but has not finished | Return to the originating chat and inspect Workers. A launch receipt is not a successful outcome. | Check whether the dispatcher writes terminal state and a result in the active profile. Do not re-run a write operation just because a result is delayed. |
| A key still appears missing | Check the variable name, exact file, project and active agent profile, without printing values. | Restart the consuming process. Check whether the application loads that environment file or expects provider login. |
| A process list is blank | Several monitors use Linux command-line tools. | Check with the host's own Task Manager or Activity Monitor. Not every panel is portable. |
| A workspace restore is partial | Stop writers. Check the reported backup and selected destinations. | Keep both the archive and backup private. Restore the original files before retrying. |

If you can reproduce an issue, [open a ticket](https://github.com/devtonic0/devtonic-electron/issues/new/choose) with the app and runtime versions, OS, steps, actual and expected results. Use synthetic data. Do not attach logs, profiles or archives without reviewing them. For security problems use [private reporting](../SECURITY.md).
