import React, { useState } from "react";
import { projectRoot } from "../store.js";

import { HERMES_HOME } from '../runtime.js';
import { archive, restore, location, parts as PARTS } from '../workspace-archive.mjs';

const tar = window.require('tar');
const { ipcRenderer } = window.require("electron");
const fs = window.require("fs");
const path = window.require("path");
const os = window.require("os");

const HOME = os.homedir();
function context(file) {
  return { file, project: projectRoot, profile: HERMES_HOME, home: HOME, path, fs, tar };
}

export default function Workspace() {
  const [selected, setSelected] = useState(new Set(PARTS.filter(p => !p.sensitive).map(p => p.key)));
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState("");

  const toggle = k => setSelected(s => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });

  async function exportImage() {
    const dir = await ipcRenderer.invoke("pick-folder");
    if (!dir) return;
    setBusy(true);
    const out = path.join(dir, `devtonic-workspace-${Date.now()}.tar.gz`);
    try {
      const names = await archive(context(out), selected);
      setLog(`Workspace saved to ${out}\nIncluded: ${names.join(', ')}`);
    } catch (err) { setLog(err.message); } finally { setBusy(false); }
  }

  async function importImage() {
    const file = await ipcRenderer.invoke('pick-file', [{ name: 'Devtonic workspace', extensions: ['gz', 'tgz'] }]);
    const ctx = context(file);
    const targets = PARTS.filter(p => selected.has(p.key)).map(p => location(ctx, p));
    if (!file || !window.confirm(`Only restore files you trust. Importing can replace settings, credentials or executable code. Overwrite selected items?\n\n${targets.join('\n')}`)) return;
    setBusy(true);
    try {
      const backup = await restore(ctx, selected);
      setLog(`Imported selected items. Backup: ${backup}\nRestart Devtonic to refresh your workspace.`);
    } catch (err) { setLog(err.message); } finally { setBusy(false); }
  }

  return (
    <div className="panel-body">
      <div className="usage-scroll">
        <div className="git-section">workspace image — select items to export or restore</div>
        {PARTS.map(p => (
          <label key={p.key} className="ws-part">
            <input type="checkbox" checked={selected.has(p.key)} onChange={() => toggle(p.key)} />
            <span className="ws-label">{p.label}</span>
            <span className="ws-path">{location(context(), p)}</span>
            {p.sensitive && <span className="ws-warn">private</span>}
          </label>
        ))}
        <div className="cfg-hint" style={{ margin: "10px 0" }}>
          Archives are not encrypted. Only check the items you need. Close active agents before restoring.
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button className="send-btn" onClick={exportImage} disabled={busy || !selected.size}>⇪ export image…</button>
          <button className="tb-btn" onClick={importImage} disabled={busy || !selected.size}>⇩ import image…</button>
        </div>
        {(busy || log) && <pre className="git-output" style={{ marginTop: 12 }}>{busy ? "working…" : log}</pre>}
      </div>
    </div>
  );
}
