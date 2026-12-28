// Inspect the files electron-builder will actually deliver, not just the source tree.
const { globSync, readFileSync, statSync } = require('node:fs');
const path = require('node:path');
const { listPackage } = require('@electron/asar');
const assert = require('node:assert/strict');
const archives = globSync('release/**/app.asar');
assert.ok(archives.length, 'Missing packaged desktop application');
for (const archive of archives) {
  const files = listPackage(archive).map(file => file.replaceAll('\\', '/'));
  for (const name of ['electron/main.cjs','electron/runtime.cjs','electron/chat-interrupt.cjs','electron/git-review.cjs',
    'electron/updates.cjs','electron/update-install.cjs','electron/update-lease.cjs','src/review-policy.mjs','src/secret-requests.mjs',
    'src/runtime-paths.mjs','dist/index.html','assets/icon.png']) {
    assert.ok(files.includes('/' + name), `Missing ${name}`);
  }
  for (const helper of ['install-update.ps1', 'install-update.sh']) {
    assert.deepEqual(readFileSync(path.join(path.dirname(archive), helper)), readFileSync(path.join('build', helper)));
  }
  if (process.platform !== 'win32') {
    const helper = process.platform === 'linux' ? 'install-deb' : 'install-update-mac';
    const installed = path.join(path.dirname(archive), helper);
    assert.ok(statSync(installed).mode & 0o100, 'Update helper must be executable');
    if (process.platform === 'linux') assert.deepEqual(readFileSync(installed), readFileSync('build/install-deb'));
  }
  const forbidden = /(?:^|\/)(?:\.env(?:\..*)?|\.hermes(?:-mission-control\.json)?|devtonic\.config\.json|\._.*|.*\.(?:p12|pfx|pem|sqlite|db|key)|cdp_api_key\.json|client_secret.*\.json)$/i;
  const unsafe = files.filter(file => forbidden.test(file));
  assert.deepEqual(unsafe, []);
  console.log(`${archive}: ${files.length} entries, release allowlist checks passed`);
}
