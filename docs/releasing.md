# Building releases

Use a fresh checkout with the committed npm lockfile. `npm ci` and `npx --no-install install-electron` install the tools. Never build from a folder with user data or a live profile. Review the publication allowlist in `package.json`, not only `.gitignore`.

| Native host | Command | Expected output under `release/` |
| --- | --- | --- |
| Linux x64 | `npm run dist:linux` | Debian package and AppImage |
| Windows x64 | `npm run dist:windows` | Assisted NSIS Setup executable |
| macOS | `npm run dist:mac` | Apple silicon and Intel disk images |

The NSIS welcome page and banner graphics are in `build/`. The app installer never requests model credentials; Hermes setup is a separate first-launch choice. Windows has no publisher signature and macOS uses ad-hoc signing only. Do not represent either build as publisher-verified. Publishing signed releases will require certificates, protected CI secrets and notarization.

## Checklist for maintainers

1. Update the version, lockfile and `docs/release.md`. Verify parser tests, a clean build, the isolated renderer tests, dependency audit and `git diff --check`. Inspect the staged file list for local profiles, hidden files, paths, accounts, worker records, secrets and generated output.
2. For an upstream update, verify the source tag and commit, review **both** scripts and options, and calculate the SHA-256 of the exact bytes. Update `electron/runtime.cjs`, the consent text, tests and docs together. The hashes cover bootstrap scripts, not all remote packages they install.
3. Let `.github/workflows/desktop.yml` build on the three native hosts. Hosted runners perform a separate clean installation of Hermes before a tagged release can publish. `node test/package-contents.cjs` examines packaged ASAR paths. Review the platform logs and run interactive smoke checks with new OS accounts before recommending a release broadly.
4. With approval to release, tag the reviewed commit `v<package version>` and push the tag. Only the release job has write access. The job checks the version and required filenames and attaches five binaries plus `SHA256SUMS`. Confirm the release points to the intended commit and compare uploaded asset digests with the manifest. If the checks fail, fix the root cause before publishing.
5. To roll back, point users to the last known good release. Do not retarget a published version. A different desktop binary does not reverse Hermes installation or profile changes.
