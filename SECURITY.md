# Security

Use [Report a vulnerability](https://github.com/devtonic0/devtonic-electron/security/advisories/new) for confidential reports. Do not publish an exploit or real user data in Issues. Include the commit, OS, affected feature, steps with dummy data and expected impact. If a key was exposed, revoke it at its provider first. Deleting a chat, file or commit is not revocation.

We maintain the current default branch. Earlier builds may not receive patches. Only install from the canonical repository, review dependencies and check changes before granting access to projects or accounts.

## Trust boundaries

Run as an unprivileged user. Open only repositories and profiles you trust. An agent that can use tools may read or change files and contact external services. The GUI is not a sandbox. Treat instructions inside files, websites and tool responses as untrusted. Check the selected directory, provider and model before sending a request. A local GUI does not mean local inference.

The Electron workspace uses a privileged local renderer with Node access. It loads bundled code and blocks top-level remote navigation. Browser previews have separate, sandboxed web contents without Node. These controls do not make it safe to run untrusted code. A least-privilege preload bridge is a future hardening goal.

Settings can contain connection details and conversation history. Environment files and workspace exports are **not encrypted**. A masked field protects against casual viewing, not local file access. Keep all of these out of Git, chat, shared drives, screenshots and issue attachments. Back up to an encrypted destination. Never restore archives from other people: skills and plugins can execute code. See [the data guide](docs/data.md).
