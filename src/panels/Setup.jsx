import React, { useEffect, useRef, useState } from 'react';
import { openInBrowser } from '../browser.js';
import logo from '../../assets/icon.png';
import './setup.css';

const { ipcRenderer } = window.require('electron');
const guide = 'https://hermes-agent.nousresearch.com/docs/getting-started/installation';

export default function Setup({ onDone }) {
  const dialog = useRef(null);
  const [runtime, setRuntime] = useState(null);
  const [busy, setBusy] = useState('Checking for Hermes Agent…');
  const [error, setError] = useState('');
  const ready = runtime?.ready;

  async function check(install = false) {
    setBusy(install ? 'Preparing installation…' : 'Checking for Hermes Agent…');
    setError('');
    try {
      if (install) await ipcRenderer.invoke('runtime', 'install');
      setRuntime(await ipcRenderer.invoke('runtime', 'check'));
    } catch (e) {
      setError(e.message.replace(/^Error invoking remote method 'runtime': Error: /, ''));
    } finally { setBusy(''); }
  }

  useEffect(() => {
    const el = dialog.current;
    el.showModal();
    const update = (_, message) => setBusy(message);
    ipcRenderer.on('runtime-progress', update);
    check();
    return () => { ipcRenderer.off('runtime-progress', update); el.close(); };
  }, []);

  return (
    <dialog className="setup-tour" aria-labelledby="tour-title" ref={dialog}
      onCancel={e => { e.preventDefault(); if (!busy) onDone(); }}>
      <div className="tour-grid">
        <aside>
          <div className="tour-brand"><img src={logo} alt="" />Devtonic</div>
          <ol>
            <li aria-current={ready ? undefined : 'step'} className={ready ? 'done' : ''}><span>{ready ? '✓' : '1'}</span>Local agent</li>
            <li aria-current={ready ? 'step' : undefined}><span>2</span>Model provider</li>
            <li><span>3</span>Open a project</li>
          </ol>
        </aside>
        <main>
          <div className="tour-kicker">Workspace setup</div>
          <h1 id="tour-title">{ready ? 'Connect a model' : 'Welcome to Devtonic'}</h1>
          <p>{ready ? 'Choose your provider and model in Config. Use a supported account or enter a key there, never in chat. Already connected? Open a trusted project to start.'
            : 'Use the editor and project tools offline, or add Hermes Agent for AI chat. Setup checks for an existing installation before downloading anything.'}</p>
          <div className="tour-state" role="status" aria-live="polite">
            <strong>{busy || (ready ? 'Hermes Agent is ready' : runtime?.existing ? 'Hermes needs repair' : runtime ? 'Hermes Agent not found' : 'Could not check your installation')}</strong>
            {busy ? <progress aria-label={busy} /> : runtime && <code>{runtime.cli}</code>}
          </div>
          {!ready && !busy && runtime && <p>{runtime.existing ? 'The launcher did not respond. Your files were left alone. Repair the installation, then check again.'
            : 'Install runs the verified Hermes v1.1.1 setup script for your account. It downloads Python and dependencies. You need Git and an internet connection. No gateway service is enabled.'}</p>}
          {error && <p role="alert">{error}</p>}
          <div className="tour-links">
            <button className="link" onClick={() => openInBrowser(guide)}>Installation guide ↗</button>
            <button className="link" disabled={!!busy} data-action="check" onClick={() => check()}>Check again</button>
          </div>
          <footer>
            {ready && <button className="primary" disabled={!!busy} data-action="provider" onClick={() => onDone('config')}>Set up provider →</button>}
            {ready && <button disabled={!!busy} onClick={() => onDone('project')}>Open project…</button>}
            {runtime && !ready && !runtime.existing && <button className="primary" data-action="install" disabled={!!busy} onClick={() => check(true)}>Install Hermes Agent</button>}
            <button disabled={!!busy} data-action="skip" onClick={() => onDone()}>{ready ? 'Finish' : 'Continue offline'}</button>
          </footer>
        </main>
      </div>
    </dialog>
  );
}
