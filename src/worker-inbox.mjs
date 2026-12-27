import { redactSecretText } from './secret-requests.mjs';

// A worker can outlive its launching turn, its panel and the whole application.
// Pair the dispatch receipt with the runner's identity; IDs alone are reusable.
export function createWorkerInbox({ directory, fs, path, load, save, deliver, notify, alive, beginReview, onActivity, now = Date.now }) {
  const initial = load();
  const pending = initial.pendingWorkers ?? {};
  const seen = initial.workerReportsSeen ?? {};
  let firstInstall = !initial.workerReportsSeen;
  const missingSince = new Map();
  // Status is transient. Do not persist process state or revive a stale
  // 'running' badge on restart before checking the worker's identity.
  const status = new WeakMap();
  function publish() {
    if (!onActivity) return;
    const rows = [];
    for (const [id, run] of Object.entries(pending)) {
      if (!status.has(run) || run.warned) continue;
      rows.push({ id, root:run.target.root, startedAt:run.start ? run.start * 1000 : null, status:status.get(run) });
    }
    onActivity(rows);
  }
  const validId = id => typeof id === 'string' && /^[\w-][\w.-]*$/.test(id) && !Object.hasOwn(Object.prototype, id);
  function read(id, file) {
    try { return fs.readFileSync(path.join(directory, id, file), 'utf8').trim(); }
    catch { return ''; }
  }
  const snapshot = () => ({ pendingWorkers: pending, workerReportsSeen: seen });
  function started(target, { id, pid }) {
    if (!validId(id) || !(pid > 0) || Number(read(id, 'worker.pid')) !== pid) return;
    const start = Number(read(id, 'started')) || null;
    if (start && seen[id]?.start === start) return;
    if (pending[id]?.pid === pid && (!pending[id].start || pending[id].start === start)) return;
    pending[id] = { target, start, pid, reviewId:beginReview?.(target.root) };
    missingSince.delete(id);
    deliver(target, { who: 'worker', workerId: id, status: 'started',
      text: `Started ${id} in the background. Its result will appear in this chat.` }, snapshot());
    status.set(pending[id], 'Starting');
    publish();
  }

  function checkMissing(id, run) {
    if (!run || run.warned) return;
    const matches = Number(read(id, 'worker.pid')) === run.pid &&
      (!run.start || run.start === Number(read(id, 'started')));
    if (matches && read(id, 'state') === 'running' && alive(run.pid)) {
      status.set(run, run.start ? 'Running' : 'Starting');
      missingSince.delete(id);
      return;
    }
    // The runner sets done before it scans git and writes the report. A late
    // report should still reach the same thread after this warning.
    if (matches) status.set(run, run.start ? 'Awaiting report' : 'Starting');
    else status.delete(run);
    if (!missingSince.has(id)) missingSince.set(id, now());
    if (now() - missingSince.get(id) < 15000) return;
    run.warned = true;
    deliver(run.target, { who: 'worker', workerId: id, status: 'missing',
      text: `${id} stopped without a report. Open Workers to check its output before retrying.` }, snapshot());
  }

  function poll() {
    let dirs;
    try { dirs = fs.readdirSync(directory, { withFileTypes: true }); }
    catch { dirs = []; }
    const ids = new Set(Object.keys(pending).filter(validId));
    for (const d of dirs) if (d.isDirectory() && d.name !== 'specs' && validId(d.name)) ids.add(d.name);
    let changed = firstInstall;
    for (const id of ids) {
      const run = pending[id];
      // On the setsid path the dispatcher can return before the runner has
      // written `started`. Only bind its timestamp while the same pid owns it.
      if (run && !run.start && Number(read(id, 'worker.pid')) === run.pid) {
        run.start = Number(read(id, 'started')) || null;
        if (run.start) changed = true;
      }
      if (run && !run.start) { checkMissing(id,run); continue; }
      const previous = seen[id];
      let stamp;
      try { stamp = fs.statSync(path.join(directory, id, 'report.json')).mtimeMs; } catch { /* No report yet. */ }
      // Older versions only stored a numeric mtime. A rewritten report can
      // have a new mtime without representing another run.
      if (!stamp || previous?.stamp === stamp || previous === stamp || previous === Math.floor(stamp)) {
        checkMissing(id, run);
        continue;
      }
      let report;
      try { report = JSON.parse(read(id, 'report.json')); } catch { checkMissing(id, run); continue; }
      if (report?.fix_id !== id || typeof report.ok !== 'boolean' || !Number.isFinite(report.started_at)) {
        checkMissing(id, run);
        continue;
      }
      if (run && report.started_at < run.start) { checkMissing(id,run); continue; }
      if (previous?.start === report.started_at) {
        previous.stamp = stamp;
        changed = true;
        checkMissing(id, run);
        continue;
      }
      const matched = run?.start === report.started_at;
      const root = report.workdir;
      // Legacy jobs have no receipt. Only deliver to a known project, never
      // to whichever project happens to be on screen when the poll fires.
      const session = !matched && !firstInstall && load().chatActiveByProject?.[root];
      const target = matched ? run.target : session ? {root, session} : null;
      seen[id] = { stamp, start: report.started_at };
      if (matched || run?.start < report.started_at) {
        delete pending[id];
        missingSince.delete(id);
      }
      if (!target) { changed = true; continue; }
      const status = report.ok ? 'finished' : 'failed';
      const summary = typeof report.summary === 'string' ? redactSecretText(report.summary) : '';
      const text = summary && !summary.startsWith('(no stdout;') ? summary : `${id} ${status} without a summary. See Workers for details.`;
      try {
        // Commit the message and its delivery marker together, before notifying.
        deliver(target, { who:'worker', workerId:id, status, text, workerStartedAt:report.started_at,
          id:matched ? run.reviewId : undefined }, snapshot());
      } catch (error) {
        seen[id] = previous;
        if (run) pending[id] = run;
        throw error;
      }
      notify(id, status, text);
    }
    if (changed) save(snapshot());
    firstInstall = false;
    publish();
  }
  return { started, poll };
}
