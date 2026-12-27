// Inspect the files electron-builder will actually deliver, not just the source tree.
const { globSync } = require('node:fs');
const { listPackage } = require('@electron/asar');
const assert = require('node:assert/strict');
const archives = globSync('release/**/app.asar');
assert.ok(archives.length, 'Missing packaged desktop application');
for (const archive of archives) {
  const files = listPackage(archive).map(file => file.replaceAll('\\', '/'));
  for (const name of ['electron/main.cjs','electron/runtime.cjs','electron/chat-interrupt.cjs','electron/git-review.cjs',
    'src/review-policy.mjs','src/secret-requests.mjs','src/runtime-paths.mjs','dist/index.html','assets/icon.png']) {
    assert.ok(files.includes('/' + name), `Missing ${name}`);
  }
  const forbidden = /(?:^|\/)(?:\.env(?:\..*)?|\.hermes(?:-mission-control\.json)?|devtonic\.config\.json|\._.*|.*\.(?:p12|pfx|pem|sqlite|db|key)|cdp_api_key\.json|client_secret.*\.json)$/i;
  const unsafe = files.filter(file => forbidden.test(file));
  assert.deepEqual(unsafe, []);
  console.log(`${archive}: ${files.length} entries, release allowlist checks passed`);
}
