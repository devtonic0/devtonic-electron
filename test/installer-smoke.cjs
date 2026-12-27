// Deliberately not a *.test.*: this installs real software on a fresh hosted runner.
const { installRuntime, installSpec, probe, run } = require('../electron/runtime.cjs');

async function smoke() {
  if (process.env.GITHUB_ACTIONS !== 'true' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted') {
    throw Error('Only install on a disposable GitHub-hosted runner.');
  }
  if (await probe()) throw Error('Expected a clean runner without Hermes.');
  await installRuntime({ spec: installSpec(process.platform), notify: console.log, fetch, probe, run });
  console.log('Verified installed Hermes CLI with --version.');
}
smoke().catch(err => { console.error(err.message); process.exitCode = 1; });
