import { redactSecretText } from './secret-requests.mjs';
import { publicEvent } from './turn-activity.mjs';

// Worker publications can mark the envelope, a row or a nested data payload.
function visible(value) {
  if (!value) return false;
  for (let part = value; part != null; part = part.data) {
    if (typeof part !== 'object' || Array.isArray(part) || !publicEvent(part) || part.public === false ||
        part._thinking || (part.visibility != null && part.visibility !== 'public')) return false;
  }
  return true;
}

// Accept only whole public snapshots. A partially written list must not turn
// into an apparently complete checklist or clear a previously verified list.
function publicRows(document, id, run) {
  if (!visible(document) || document.fix_id !== id || document.started_at !== run.start ||
      document.workdir !== run.target.root || !Array.isArray(document.todos) || document.todos.length > 256) return null;
  const byId = new Map();
  for (const item of document.todos) {
    if (!visible(item)) return null;
    const { id:key, content, status } = item;
    if (typeof key !== 'string' || !key.trim() || key.length > 128 || byId.has(key) ||
        typeof content !== 'string' || content.length > 4096 ||
        /<\/?(?:_?think(?:ing)?|analysis|reasoning|private|hidden)\b|<\|channel\|>/i.test(content.normalize('NFKC')) ||
        !['pending','in_progress','completed','cancelled'].includes(status)) return null;
    const text = redactSecretText(content).replace(/\s+/g, ' ').trim().slice(0, 240);
    if (!text) return null;
    byId.set(key, {text, status});
  }
  return [...byId.values()];
}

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
  // These snapshots are renderer-only. Never add task text to the pending
  // worker, a review, a notification, or a chat/settings write.
  const tasks = new WeakMap(), completed = new Map();
  const empty = [];
  const projectRun = (id, run, status) => ({ id, root:run.target.root, pid:run.pid,
    start:run.start, status, tasks:tasks.get(run) ?? empty });
  function publish() {
    if (!onActivity) return;
    const rows = [], runs = [];
    for (const [id, run] of Object.entries(pending)) {
      if (!status.has(run)) continue;
      runs.push(projectRun(id, run, run.warned ? 'Report overdue' : status.get(run)));
      if (run.warned) continue;
      rows.push({ id, root:run.target.root, startedAt:run.start ? run.start * 1000 : null, status:status.get(run) });
    }
    onActivity(rows, runs.concat([...completed.values()].reverse()));
  }
  const validId = id => typeof id === 'string' && /^[\w-][\w.-]*$/.test(id) && !Object.hasOwn(Object.prototype, id);
  function read(id, file) {
    try { return fs.readFileSync(path.join(directory, id, file), 'utf8').trim(); }
    catch { return ''; }
  }
  function readSidecar(dir) {
    let fd;
    try {
      const file = path.join(dir, 'tasks.json');
      if (!fs.lstatSync(file).isFile()) return null;
      fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
      const stat = fs.fstatSync(fd);
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > 128 * 1024) return null;
      const bytes = Buffer.alloc(stat.size + 1);
      if (fs.readSync(fd, bytes, 0, bytes.length, 0) !== stat.size) return null;
      return JSON.parse(bytes.toString('utf8', 0, stat.size));
    } catch { return null; }
    finally { if (fd !== undefined) fs.closeSync(fd); }
  }
  function readChecklist(id, run, report) {
    if (!onActivity || !Number.isSafeInteger(run.start) || run.start <= 0 || run.start >= 1e11) return;
    try {
      const dir = path.join(directory, id);
      const regular = file => fs.lstatSync(path.join(dir, file)).isFile();
      if (!fs.lstatSync(dir).isDirectory() || !regular('worker.pid') || !regular('started') ||
          (report && !regular('report.json'))) return;
      const rows = publicRows(report, id, run) ?? publicRows(readSidecar(dir), id, run);
      if (read(id, 'worker.pid') !== String(run.pid) || read(id, 'started') !== String(run.start)) return false;
      const last = tasks.get(run) ?? empty;
      if (rows && (last.length !== rows.length || rows.some((r, i) => r.text !== last[i].text || r.status !== last[i].status))) {
        tasks.set(run, rows);
      }
      if (report) {
        completed.set(id, projectRun(id, run, report.ok ? 'Finished' : 'Failed'));
        if (completed.size > 24) completed.delete(completed.keys().next().value);
      }
    } catch { /* Optional progress must never block report delivery. */ }
  }
  const snapshot = () => ({ pendingWorkers: pending, workerReportsSeen: seen });
  function started(target, { id, pid }) {
    if (!validId(id) || !(pid > 0) || Number(read(id, 'worker.pid')) !== pid) return;
    const start = Number(read(id, 'started')) || null;
    if (start && seen[id]?.start === start) return;
    if (pending[id]?.pid === pid && (!pending[id].start || pending[id].start === start)) return;
    pending[id] = { target, start, pid, reviewId:beginReview?.(target.root) };
    completed.delete(id);
    missingSince.delete(id);
    deliver(target, { who: 'worker', workerId: id, status: 'started',
      text: `Started ${id} in the background. Its result will appear in this chat.` }, snapshot());
    status.set(pending[id], 'Starting');
    publish();
  }

  function checkMissing(id, run) {
    if (!run) return;
    const matches = Number(read(id, 'worker.pid')) === run.pid &&
      (!run.start || run.start === Number(read(id, 'started')));
    if (matches && readChecklist(id, run) === false) {
      status.delete(run);
      return;
    }
    if (run.warned) {
      if (matches) status.set(run, 'Report overdue');
      else status.delete(run);
      return;
    }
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
        const start = Number(read(id, 'started'));
        if (start && start !== seen[id]?.start) { run.start = start; changed = true; }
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
      // A conflicting project must not consume the receipt or its review.
      if (run?.start === report.started_at && report.workdir != null && report.workdir !== run.target.root) {
        checkMissing(id, run);
        continue;
      }
      if (previous?.start === report.started_at) {
        previous.stamp = stamp;
        changed = true;
        checkMissing(id, run);
        continue;
      }
      const matched = run?.start === report.started_at;
      if (!matched) completed.delete(id);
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
      if (matched) readChecklist(id, run, report);
    }
    if (changed) save(snapshot());
    firstInstall = false;
    publish();
  }
  return { started, poll };
}
