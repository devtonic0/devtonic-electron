import { HERMES_HOME, EXEC_ENV } from './runtime.js';
import { useCallback, useEffect, useMemo, useState } from 'react';
import script from './hermes-catalog.py?raw';
import { watchChanges } from './hermes-sync.mjs';

const fs = window.require('fs');
const path = window.require('path');
const { execFile } = window.require('child_process');
const home = HERMES_HOME;
const root = path.join(home, 'hermes-agent');

function signature(cli) {
  const files = [cli, ...['config.yaml', 'provider_models_cache.json', 'models_dev_cache.json',
    'cache/openrouter_curated_catalog.json', 'plugins'].map(name => path.join(home, name)),
    ...['.git/HEAD', '.git/logs/HEAD', '.hermes/bin/hermes', 'hermes_cli', 'plugins/model-providers',
      ...['__init__', 'models', 'models_catalog_static', 'codex_models', 'provider_catalog', 'web_server_config']
        .map(name => `hermes_cli/${name}.py`)].map(name => path.join(root, name))];
  return files.map(file => {
    try { const stat = fs.statSync(file); return `${stat.mtimeMs}:${stat.size}`; }
    catch { return '-'; }
  }).join('|');
}

function probe(python, provider) {
  return new Promise(resolve => {
    execFile(python, ['-I', '-c', script, root, provider], { env: EXEC_ENV, cwd: root, timeout: 20000, maxBuffer: 4e6 }, (error, out) => {
      if (!error) {
        try {
          const data = JSON.parse(out.trim().split('\n').pop());
          if (Object.keys(data.providers).length && Object.values(data.providers).every(p => Array.isArray(p.models))) {
            return resolve(data);
          }
        } catch { /* incomplete output during an upgrade */ }
      }
      resolve(null);
    });
  });
}

export default function useHermesCatalog(cli, refresh) {
  const [snapshot, setSnapshot] = useState(null);
  const [status, setStatus] = useState('Syncing');
  const sync = useCallback(async () => {
    setStatus('Syncing');
    const provider = refresh();
    const runtime = await new Promise(resolve => {
      execFile(cli, ['--print-runtime-command'], { env: EXEC_ENV, timeout: 5000 }, (_, out) => {
        try { resolve(JSON.parse(out)[0]); } catch { resolve(null); }
      });
    });
    const candidates = [runtime, path.join(root, 'venv/bin/python3'), path.join(root, '.venv/bin/python3'),
      path.join(root, 'venv/Scripts/python.exe'), path.join(root, '.venv/Scripts/python.exe')];
    const python = candidates.find(file => typeof file === 'string' && path.isAbsolute(file) && fs.existsSync(file));
    const next = await probe(python || 'python3', provider);
    if (next) setSnapshot(next);
    setStatus(next ? 'Synced' : 'Unavailable');
    return !!next;
  }, [cli, refresh]);
  const check = useMemo(() => watchChanges(() => signature(cli), sync), [cli, sync]);
  useEffect(() => {
    const poll = () => check();
    poll();
    const timer = setInterval(poll, 30000);
    window.addEventListener('focus', poll);
    return () => { clearInterval(timer); window.removeEventListener('focus', poll); };
  }, [check]);
  return { snapshot, status, retry: () => check(true) };
}
