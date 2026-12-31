## Devtonic Desktop

Open **Settings → App updates** to check for a new release, view the installed version or opt out. Updates download in the background, verify against a signed manifest, and install on normal quit. Linux DEB upgrades require system authorization. Earlier versions without the updater need this one manual installation.

The desktop workspace brings chat, the editor, Git and project tools together. First launch offers a verified Hermes installation or a local workspace without AI.

- Queue follow-ups with Enter. To interrupt the foreground turn and run a priority prompt first, use Ctrl+Enter (⌘+Enter on Mac). The queue waits for the running turn to end. Stop pauses pending messages. Detached workers are separate.
- Follow edits in the activity list. Open **Git diff** on a reply or worker report to inspect its saved changes by file.
- Move a tab, a whole pane or a sidebar tool using the drop preview. You can undo a move without losing an unsent draft.
- Collapse **Workspace**, **Google** or **Project** independently. Open a hidden tool with Ctrl/⌘+K without changing your saved groups.
- Scroll up in chat to pause automatic scrolling. Select **Latest** to follow replies, activity and worker reports again.
- In **Code**, select the syntax error count to jump to an error. Press Tab to accept a local suggestion or Escape to dismiss it. Typing doesn't send a model request.
- **Tasks** clears the current prompt's steps at the end of the turn. Verified background workers can now report their own steps separately in **Tasks** and **Workers**. **Progress** keeps the project backlog.
- In **Usage**, choose **Find prices** to refresh public rates and recalculate locally. Manual rates take precedence over discovered prices. Subscription API equivalents are separate from spend.
- First launch handles Windows PowerShell environments and allows more time for a newly installed Hermes launcher to respond.

When upgrading, save your work, quit Devtonic and open it again after installing. Existing dock layouts keep their agent view. The separate Tasks panel is available in the sidebar and through Ctrl/⌘+K.

## Packages

- **Windows x64** — use Setup.exe and a dedicated per-user folder. If Setup detects an older installation without a file inventory, **move any personal files out of that installation folder first**, then uninstall the old copy manually and run Setup again. Older uninstallers can delete the whole directory. Automatic upgrades refuse a mismatched installation or unrelated files.
- **Linux x64** — choose the Debian package or portable AppImage. Keep the AppImage in a directory only you can write to.
- **macOS** — use arm64 on Apple silicon or x64 on Intel.

If an upgrade is interrupted, the old version will not keep launching the same installer on quit. Choose **Check now** to try again. Close all copies first, including ones open in other user accounts on a shared installation.

The Windows binary has no publisher certificate. Mac builds are ad-hoc signed, not Developer ID signed or notarized. Check `SHA256SUMS` before opening. If your operating system blocks an installer, use the [source instructions](https://github.com/devtonic0/devtonic-electron/blob/main/docs/setup.md) instead of disabling security protections.

The installers include the app, not a model subscription. Runtime setup needs network access and Git; provider access is configured separately. Open only projects you trust. Command-line utilities and some monitoring panels vary by OS.
