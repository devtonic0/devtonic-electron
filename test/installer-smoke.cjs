// Deliberately not a *.test.*: this installs real software on a fresh hosted runner.
const { existsSync } = require('node:fs');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');
const { installRuntime, installSpec, resolveRuntime, probe, run } = require('../electron/runtime.cjs');

async function smoke() {
  if (process.env.GITHUB_ACTIONS !== 'true' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted' ||
      !['push','workflow_dispatch'].includes(process.env.GITHUB_EVENT_NAME)) {
    throw Error('Only install on a disposable GitHub-hosted runner.');
  }
  const { home, cli } = await resolveRuntime();
  const checkout = join(home, 'hermes-agent');
  if (existsSync(cli) || existsSync(checkout)) throw Error('Expected a clean runner without Hermes.');
  const spec = installSpec(process.platform);
  await installRuntime({ spec, notify: console.log, fetch, probe, run });
  const head = spawnSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], {
    encoding: 'utf8', timeout: 10000, stdio: ['ignore','pipe','ignore'],
  });
  if (!existsSync(cli) || head.status !== 0 || head.stdout.trim() !== spec.revision) {
    throw Error('Expected the default launcher and pinned Hermes checkout.');
  }
  console.log('Verified installed Hermes CLI with --version and the pinned source revision.');
}
smoke().catch(err => { console.error(err.message); process.exitCode = 1; });
