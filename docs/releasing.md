# Building releases

Use a fresh checkout with the committed npm lockfile. `npm ci` and `npx --no-install install-electron` install the tools. Never build from a folder with user data or a live profile. Review the publication allowlist in `package.json`, not only `.gitignore`.

| Native host | Command | Expected output under `release/` |
| --- | --- | --- |
| Linux x64 | `npm run dist:linux` | Debian package and AppImage |
| Windows x64 | `npm run dist:windows` | Assisted NSIS Setup executable |
| macOS | `npm run dist:mac` | Apple silicon and Intel disk images |

The NSIS welcome page and banner graphics are in `build/`. The app installer never requests model credentials; Hermes setup is a separate first-launch choice. Windows has no publisher signature and macOS uses ad-hoc signing only. Do not represent either build as publisher-verified. Publishing signed releases will require certificates, protected CI secrets and notarization.

## Checklist for maintainers

1. Keep `docs/release.md` current. In CI `node scripts/release.cjs stamp` gives the package a unique version: 1.1.3 plus one patch for every first-parent commit after the anchor. This requires full history. It changes only the disposable checkout; a rerun gets the same version. For a new release line, advance the anchor, formula, tests and source version together. Verify the build, isolated renderer, dependency audit and `git diff --check`. Inspect the staged file list for private data and generated output.
2. For an upstream update, verify the source tag and commit, review **both** scripts and options, and calculate the SHA-256 of the exact bytes. Update `electron/runtime.cjs`, the consent text, tests and docs together. The hashes cover bootstrap scripts, not all remote packages they install.
3. `.github/workflows/desktop.yml` checks the workspace and packages on three native hosts. A push to `main` also tests real Hermes installation. PRs and manual runs cannot publish. Only the release job has write permission, only after all gates pass and the commit is still the current `main`.
4. The main-only `desktop-updates` GitHub environment holds `DEVTONIC_UPDATE_SIGNING_KEY` (base64 PKCS#8 Ed25519). The public key is pinned in the host and publisher. Never put the private key in a build. CI signs `update.json`, uploads it with five exact installers and `SHA256SUMS`, compares the draft's asset digests to the build, then publishes `v<version>` as latest. Do not move published tags. Investigate a failed draft before retrying. Key rotation requires a transition release signed by the old key or a manual upgrade. Manifest signatures do not replace OS code signing.
5. To roll back, point users to the last known good release. Do not retarget a published version. A different desktop binary does not reverse Hermes installation or profile changes.
