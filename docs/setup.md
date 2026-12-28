# Install Devtonic

## Choose an installer

Use the [release page](https://github.com/devtonic0/devtonic-electron/releases/latest), not an executable from a ticket, mirror or chat. Match the CPU architecture. Compare the exact filename and SHA-256 digest to `SHA256SUMS` using `Get-FileHash -Algorithm SHA256 <file>` in PowerShell, `shasum -a 256 <file>` on macOS or `sha256sum <file>` on Linux. A matching digest checks integrity, not publisher identity.

| System | Install | Open |
| --- | --- | --- |
| Windows x64 | Start the assisted `Setup.exe`. Choose the installation folder, review the shortcuts and finish. | Start menu → Devtonic |
| macOS Apple silicon | Open the `arm64.dmg` and drag the app into Applications. | Applications → Devtonic |
| macOS Intel | Choose `x64.dmg`, not the Apple silicon build. | Applications → Devtonic |
| Debian / Ubuntu x64 | Open the `.deb` with your software installer. For the command line, `sudo apt install ./<filename>.deb`. | Applications → Development → Devtonic |
| Other Linux x64 | Mark the `.AppImage` executable in the file properties. Your distribution may require FUSE. | Open it directly as a regular user. |

Windows packages are unsigned; macOS uses local ad-hoc signatures, not Apple notarization. If policy prevents launching the package, use the source build or consult your administrator. Do not turn off SmartScreen, Gatekeeper or sandboxing.

## First launch

1. **Local agent.** Setup checks `hermes --version`. If you already have a working installation, Devtonic reuses it. An unresponsive installation is not automatically replaced. Use **Check again** after repairing it. **Continue offline** leaves AI features unavailable without blocking the editor or tracker.
2. **Install Hermes Agent** is optional. The app fetches the specific upstream installer for [Hermes v1.1.1](https://github.com/NousResearch/hermes-agent/tree/4f19896848cf7d09d934ec99c12f1c2e6c7de6ec), checks its SHA-256 before execution, requests that same source revision and verifies the resulting launcher. The upstream installer manages Python and dependencies and can update your user PATH or shell startup files. This is a network install, not an offline bundle. It skips browser automation, computer use and the gateway service. Allow the installer to finish. Git and a working Bash or PowerShell are prerequisites; on macOS you may need Apple Command Line Tools. See the [Hermes installation guide](https://hermes-agent.nousresearch.com/docs/getting-started/installation) for platform requirements.
3. **Set up provider.** In Config, choose a provider, choose a model, then configure the provider's account or API key. Use a separate model provider account or a compatible local setup. Read the provider's terms and costs. Never paste credentials into the chat composer. Follow any restart prompt.
4. **Open project.** Select a trusted folder, not your home directory. For a new project you can skip the AI scan and start with an empty tracker. If you run the scan, the agent can read code and send relevant content to the selected provider. Open Progress to add a task, or start a small chat to check connectivity.

The first launcher check after installation can take up to 90 seconds because `hermes --version` also checks for updates. If verification times out, use **Check again** before attempting a repair. On Windows, setup lets Windows PowerShell load its own modules even when launched from PowerShell 7. You don't need to change your shell settings.

To revisit setup: **Settings → re-run setup wizard**. Installing Devtonic does not require a GitHub account. Git and the GitHub CLI are separate tools for repository workflows.

### Non-default installations

Set `DEVTONIC_HERMES` to the absolute launcher path if the graphical desktop does not inherit your shell PATH. Set `HERMES_HOME` to an absolute profile folder to use a separate agent profile. Restart Devtonic after changing the environment. Default profiles are `~/.hermes` on Linux and macOS and `%LOCALAPPDATA%\hermes` on Windows. A profile is not a sandbox: the app and tools run as your OS user.

## Queue and interrupt prompts

- Press **Enter** to send, or **Shift+Enter** for a new line. While a turn is running, **Enter** or **Queue** adds a follow-up. Prompts run in order. Remove any pending prompt before it starts.
- **Interrupt & send** (**Ctrl+Enter**, or **⌘+Enter** on Mac) stops the current turn and puts your new prompt ahead of earlier follow-ups. It waits for the current turn to end. It cannot undo actions already taken.
- **Stop** leaves any remaining queue paused. Use **Resume queue** to continue. Failures also pause the queue. A request for secrets or an uncertain connection pauses automatic sending; check the session before resuming. This controls foreground chat, not detached workers. Queues belong to one project and conversation, stay in memory and clear on reload or exit.

## Build from source

Use Node 22.12 or later in the Node 22 line and npm. With nvm, run `nvm install` after entering the repository to use the same Node version as the CI builds. Node 20 does not support this version of Electron.

```sh
git clone https://github.com/devtonic0/devtonic-electron.git
cd devtonic-electron
npm ci
npx --no-install install-electron
npm test
npm run app
```

`npm run app` builds the local renderer and opens Electron. A plain browser cannot run this renderer: for a browser client use [devtonic-web](https://github.com/devtonic0/devtonic-web). Native packaging commands are in [Building releases](releasing.md).

## Upgrade or uninstall

Packaged versions from 1.1.4 download the matching update from GitHub Releases in the background. Open **Settings → App updates** to see the installed version, run a check or turn off automatic downloads and installation. Turning it off cancels a pending install. A manual check may still download an update but will not install it until you re-enable automatic updates. No provider account or GitHub login is needed. Source checkouts do not self-update.

**Update ready** means the signed release manifest, platform and installer hash have been verified. Save and quit normally; a settings restart is not a quit. On Debian/Ubuntu, approve the system package prompt if you want to proceed. Windows uses Setup; the Mac app must be in a writable Applications folder. Keep portable Linux builds in a user-owned `.AppImage` file. If the OS blocks installation, the machine lacks a graphical authorization agent, or an installation is read-only, install manually from [Releases](https://github.com/devtonic0/devtonic-electron/releases/latest). Check the installed version in Settings after reopening.

Close running work first. Install a newer package over the same app; for an AppImage, replace the executable. Uninstall via Windows Apps, remove the Mac app from Applications, remove the Debian `devtonic` package, or remove the AppImage. This does not delete Hermes, project files, secrets, application settings or history. Back up what you need before following upstream removal instructions. Do not remove a shared Hermes profile just to reset the GUI.
