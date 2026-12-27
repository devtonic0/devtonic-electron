import { HERMES_HOME } from '../runtime.js';
import React, { useEffect, useRef, useState } from "react";
import { bus } from "../store.js";
import { LiveWorkerDiff, WorkerDiff } from './Review.jsx';
import { redactSecretText } from '../secret-requests.mjs';

// Detached workers can outlive their chat. Never read shared agent logs here:
// an unrelated session can write to those while this job is running.
const fs = window.require("fs");
const path = window.require("path");
const { execFile } = window.require("child_process");

const ROOT = path.join(HERMES_HOME, "fix-workers");

// The first open mounts the panel after the event, subsequent opens reuse it.
let requestedWorker = null;
export function openWorker(id) {
  requestedWorker = id;
  bus.emit('open-tab', { id: 'workers' });
  bus.emit('select-worker', id);
}

function readText(p, tailBytes) {
  try {
    if (tailBytes) {
      const stat = fs.statSync(p);
      const start = Math.max(0, stat.size - tailBytes);
      const fd = fs.openSync(p, "r");
      const len = stat.size - start;
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, start);
      fs.closeSync(fd);
      return buf.toString("utf8");
    }
    return fs.readFileSync(p, "utf8");
  } catch { return ""; }
}

function readJSON(p) {
  try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; }
}

// Enumerate worker state dirs and read their status without blocking.
function scanWorkers() {
  let names = [];
  try {
    names = fs.readdirSync(ROOT, { withFileTypes: true })
      .filter(d => d.isDirectory() && d.name !== "specs")
      .map(d => d.name);
  } catch { return []; }
  return names.map(id => {
    const dir = path.join(ROOT, id);
    const state = (readText(path.join(dir, "state")) || "").trim();
    const pid = (readText(path.join(dir, "worker.pid")) || "").trim();
    const started = parseInt((readText(path.join(dir, "started")) || "0").trim(), 10) || 0;
    const report = readJSON(path.join(dir, "report.json"));
    // Alive check: state says running AND the pid is live.
    let alive = false;
    if (state === "running" && pid) {
      try { process.kill(+pid, 0); alive = true; } catch { alive = false; }
    }
    return { id, dir, state, pid, started, report, alive };
  }).sort((a, b) => (b.started || 0) - (a.started || 0));
}

function fmtAgo(epoch) {
  if (!epoch) return "";
  const s = Math.max(0, Math.floor(Date.now() / 1000) - epoch);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

// Only display this worker's own public output; stderr is diagnostic data.
function WorkerTail({ dir, live }) {
  const [text, setText] = useState("");
  const preRef = useRef(null);
  useEffect(() => {
    const load = () => {
      setText(redactSecretText(readText(path.join(dir, "worker.out"), 24000)));
    };
    load();
    const iv = setInterval(load, live ? 1500 : 10000);
    return () => clearInterval(iv);
  }, [dir, live]);
  useEffect(() => {
    if (preRef.current) preRef.current.scrollTop = preRef.current.scrollHeight;
  }, [text]);
  return (
    <pre className="worker-tail" ref={preRef}>
      {text.trim() || (live ? 'Running. The summary will appear here when ready.' : 'No output recorded.')}
    </pre>
  );
}

export default function Workers() {
  const [workers, setWorkers] = useState([]);
  const [openId, setOpenId] = useState(requestedWorker);
  const [, tick] = useState(0);

  useEffect(() => {
    const refresh = () => setWorkers(scanWorkers());
    const off = bus.on('select-worker', id => { refresh(); setOpenId(id); });
    refresh();
    const iv = setInterval(() => { refresh(); tick(x => x + 1); }, 2000);
    return () => { clearInterval(iv); off(); };
  }, []);

  function kill(pid) {
    if (!pid) return;
    execFile("kill", ["-15", String(pid)], () => setTimeout(() => setWorkers(scanWorkers()), 600));
  }

  const open = workers.find(w => w.id === openId);

  return (
    <div className="panel-body">
      <div className="db-head">
        <span style={{ fontWeight: 600 }}>⚙ Background workers</span>
        <span style={{ marginLeft: "auto", opacity: 0.6, fontSize: 11 }}>
          {workers.filter(w => w.alive).length} running · {workers.length} total · auto-refresh 2s
        </span>
      </div>
      <div className="worker-layout">
        <div className="worker-list">
          {workers.length === 0 && (
            <div className="empty-hint">
              No workers yet. Dispatch one from chat:<br />
              <code>~/.hermes/scripts/dispatch-fix.sh FIX-6 &lt;workdir&gt; &lt;spec.md&gt;</code>
            </div>
          )}
          {workers.map(w => {
            const ok = w.report?.ok;
            const badge = w.alive ? "run" : w.report ? (ok ? "ok" : "fail") : "?";
            return (
              <button
                key={w.id}
                className={`worker-row ${w.id === openId ? "sel" : ""} ${w.alive ? "alive" : ""}`}
                onClick={() => setOpenId(w.id)}
              >
                <span className={`worker-badge ${badge}`}>
                  {w.alive ? <span className="dot busy" /> : <span className="dot" />}
                  {badge}
                </span>
                <span className="worker-id">{w.id}</span>
                <span className="worker-meta">
                  {w.alive ? `running ${fmtAgo(w.started)}` : w.report ? `${w.report.duration_s}s` : w.state}
                </span>
              </button>
            );
          })}
        </div>
        <div className="worker-detail">
          {!open && <div className="empty-hint">select a worker to see live output + report</div>}
          {open && (
            <>
              <div className="worker-detail-head">
                <b>{open.id}</b>
                <span className={`worker-badge ${open.alive ? "run" : open.report?.ok ? "ok" : open.report ? "fail" : "?"}`}>
                  {open.alive ? "running" : open.report ? (open.report.ok ? "done ✓" : `exit ${open.report.rc}`) : open.state}
                </span>
                {open.alive && (
                  <>
                    <span className="worker-meta">pid {open.pid} · {fmtAgo(open.started)}</span>
                    <button className="tb-btn" style={{ marginLeft: "auto", color: "var(--red)" }}
                            onClick={() => kill(open.pid)}>stop</button>
                  </>
                )}
              </div>

              {open.alive && <LiveWorkerDiff key={`${open.id}:${open.started}`} worker={open} />}
              {!open.alive && open.report && (
                <div className="worker-report">
                  <WorkerDiff key={`${open.id}:${open.report.started_at}`} worker={open} />
                  <div className="worker-report-title">Git state at completion</div>
                  {(Array.isArray(open.report.git) ? open.report.git : []).map(g => (
                    <div key={g.repo} className={`worker-git ${g.dirty > 0 ? "dirty" : ""}`}>
                      <span className="worker-git-repo">{g.repo}</span>
                      <span className="worker-git-branch">{g.branch}</span>
                      <span className="worker-git-dirty">{g.dirty > 0 ? `${g.dirty} uncommitted` : "clean"}</span>
                      <span className="worker-git-head" title={g.head}>{g.head}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="worker-report-title">
                {open.alive ? "worker output" : "final output"}
              </div>
              <WorkerTail key={open.dir} dir={open.dir} live={open.alive} />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
