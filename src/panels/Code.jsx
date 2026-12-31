import { HERMES, EXEC_ENV } from '../runtime.js';
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import CodeEditor from "./CodeEditor.jsx";
import { FileCode2, PanelLeft, Search, Sparkles, Terminal } from 'lucide-react';
import { fixProblem } from "../llm.js";
import { projectRoot, bus, scanTree, readFileSafe } from "../store.js";

// Typing and parser feedback are local. Only explicit AI search and fix
// actions call out to the user's configured tools/provider.
const { execFile, spawn } = window.require("child_process");
const fsn = window.require("fs");
const pathMod = window.require("path");

export default function Code() {
  const [root, setRoot] = useState(projectRoot);
  const [tree, setTree] = useState(() => scanTree(projectRoot, 6, 2000));
  const [open, setOpen] = useState(() => new Set([projectRoot]));
  const [sel, setSel] = useState(null);
  const [content, setContent] = useState("");
  const [savedContent, setSavedContent] = useState("");   // last on-disk version — dirty check
  const [treeOpen, setTreeOpen] = useState(true);
  const searchInput = useRef(null);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState(null);
  const [goLine, setGoLine] = useState(0);
  const [replaceVal, setReplaceVal] = useState("");
  const [showReplace, setShowReplace] = useState(false);
  const [aiMode, setAiMode] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [problems, setProblems] = useState(null);
  const [probBusy, setProbBusy] = useState(false);
  const [probH, setProbH] = useState(180);
  const [aiStatus, setAiStatus] = useState("");           // last AI action feedback

  const dirty = content !== savedContent;
  // The tree uses native paths; rg and problem reports can use either slash on Windows.
  const projectFile = file => pathMod.join(root, file);
  const isSelected = file => sel && pathMod.relative(sel, file) === "";
  function problemFile(file) {
    if (!pathMod.isAbsolute(file)) return pathMod.normalize(file);
    const rel = pathMod.relative(root, file);
    // Do not turn an external absolute report into a ../ edit target.
    return rel.startsWith(".." + pathMod.sep) ? file : rel;
  }
  const editGen = useRef(0);
  const searchGen = useRef(0);
  const checkGen = useRef(0);
  const changeContent = useCallback(text => {
    editGen.current++;
    setContent(text);
    setAiStatus("");
  }, []);
  const invalidate = useCallback(() => {
    editGen.current++; searchGen.current++; checkGen.current++;
  }, []);

  useEffect(() => invalidate, [invalidate]);
  useEffect(() => bus.on("project", r => {
    invalidate();
    setAiBusy(false); setAiStatus("");
    setProblems(null); setProbBusy(false);
    setRoot(r);
    setTree(scanTree(r, 6, 2000));
    setOpen(new Set([r]));
    setSel(null);
    setContent(""); setSavedContent("");
    setHits(null); setQuery("");
  }), [invalidate]);

  useEffect(() => bus.on("open-file", p => {
    const [file, line] = String(p).split("::");
    selectFile(file, line ? Number(line) : 0);
  }), [dirty]);

  function selectFile(p, line = 0) {
    if (dirty && !window.confirm("Discard unsaved changes?")) return;
    editGen.current++;
    p = pathMod.normalize(p);
    setSel(p);
    const txt = readFileSafe(p);
    setContent(txt);
    setSavedContent(txt);
    setGoLine(line);
    setAiStatus("");
  }

  function save() {
    if (!sel || !dirty) return;
    try {
      fsn.writeFileSync(sel, content);
      setSavedContent(content);
      setAiStatus("✓ saved");
      setTimeout(() => setAiStatus(s => s === "✓ saved" ? "" : s), 1500);
    } catch (e) {
      setAiStatus(`⚠️ ${e.message}`);
    }
  }

  // Ctrl+S / Cmd+S saves — bound at panel scope so it works from anywhere.
  useEffect(() => {
    const onKey = e => {
      if ((e.ctrlKey || e.metaKey) && e.key === "s") { e.preventDefault(); save(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  function search(q) {
    const gen = ++searchGen.current;
    setAiBusy(false);
    setQuery(q);
    if (aiMode || !q.trim()) { setHits(null); return; }
    execFile("rg", ["-n", "--max-count", "4", "--max-columns", "160", "-g", "!node_modules", "-g", "!dist", "-g", "!.next", q, "."],
      { cwd: root, maxBuffer: 4e6, env: EXEC_ENV }, (err, out) => {
        if (gen !== searchGen.current) return;
        if (err && !out) { setHits([]); return; }
        setHits(out.trim().split("\n").filter(Boolean).slice(0, 120).map(l => {
          const m = l.match(/^(.+?):(\d+):(.*)$/);
          return m ? { file: m[1], line: Number(m[2]), text: m[3].trim() } : null;
        }).filter(Boolean));
      });
  }

  function replaceAll() {
    if (!query.trim() || !hits?.length) return;
    const files = [...new Set(hits.map(h => projectFile(h.file)))];
    const includesEditor = files.some(isSelected);
    if (includesEditor && dirty) return setAiStatus("Save or discard changes before using Replace All.");
    editGen.current++;
    let count = 0;
    for (const f of files) {
      try {
        const txt = fsn.readFileSync(f, "utf8");
        const next = txt.split(query).join(replaceVal);
        if (next !== txt) { count += txt.split(query).length - 1; fsn.writeFileSync(f, next); }
      } catch { /* skip unreadable */ }
    }
    search(query);
    if (includesEditor) { const t = readFileSafe(sel); setContent(t); setSavedContent(t); }
    alert(`Replaced ${count} occurrence(s) across ${files.length} file(s).`);
  }

  function aiSearch() {
    if (!query.trim() || aiBusy) return;
    const gen = ++searchGen.current;
    setAiBusy(true); setHits([]);
    const prompt = `You are a code-location service. In the repo at ${root}, find what the user asks for using your search/file tools. USER QUESTION: "${query}". Reply with ONLY matching locations, one per line, exact format: relative/path/to/file:LINE — short note. Max 10 lines, no other text.`;
    let out = "";
    const p = spawn(HERMES, ["--cli", "-z", prompt], { env: EXEC_ENV, cwd: root });
    p.stdout.on("data", d => (out += d.toString()));
    p.on("close", () => {
      if (gen !== searchGen.current) return;
      setAiBusy(false);
      const parsed = out.trim().split("\n")
        .map(l => l.match(/^([\w./~-]+):(\d+)\s*[—-]?\s*(.*)$/))
        .filter(Boolean)
        .map(m => ({ file: m[1], line: Number(m[2]), text: m[3] || "AI match" }));
      setHits(parsed);
    });
    p.on("error", () => { if (gen === searchGen.current) setAiBusy(false); });
  }

  function checkProblems() {
    const gen = ++checkGen.current;
    setProbBusy(true); setProblems([]);
    const found = [];
    let toolsRun = 0;
    const finish = () => {
      if (gen !== checkGen.current) return;
      setProbBusy(false);
      if (!toolsRun) {
        setProblems([{
          file: "(no linter)", line: 1, sev: "warn",
          text: "No tsconfig.json / eslint / package.json — install eslint or add tsconfig.json to run checks.",
        }]);
      } else {
        setProblems([...found]);
      }
    };
    const hasTs = fsn.existsSync(root + "/tsconfig.json");
    const hasEslint = fsn.existsSync(root + "/node_modules/.bin/eslint");
    const hasPkg = fsn.existsSync(root + "/package.json");
    const runEslint = () => {
      if (gen !== checkGen.current) return;
      if (!hasEslint) return finish();
      toolsRun++;
      execFile(root + "/node_modules/.bin/eslint",
        [".", "--format", "json", "--ext", ".js,.jsx,.ts,.tsx"],
        { cwd: root, maxBuffer: 8e6, env: EXEC_ENV }, (_e, out) => {
          try {
            for (const f of JSON.parse(out || "[]")) {
              for (const msg of f.messages) {
                found.push({
                  file: problemFile(f.filePath), line: msg.line ?? 1,
                  sev: msg.severity === 2 ? "error" : "warn",
                  text: `${msg.message} (${msg.ruleId ?? "eslint"})`,
                });
              }
            }
          } catch { /* eslint output unparsable */ }
          finish();
        });
    };
    if (hasTs) {
      toolsRun++;
      const tsc = fsn.existsSync(root + "/node_modules/.bin/tsc") ? root + "/node_modules/.bin/tsc" : "npx";
      const args = tsc === "npx" ? ["tsc", "--noEmit", "--pretty", "false"] : ["--noEmit", "--pretty", "false"];
      execFile(tsc, args, { cwd: root, maxBuffer: 8e6, timeout: 60000, env: EXEC_ENV }, (_e, out) => {
        for (const line of (out || "").split("\n")) {
          const m = line.match(/^(.+?)\((\d+),\d+\): (error|warning) (TS\d+: .*)$/);
          if (m) found.push({ file: problemFile(m[1]), line: +m[2], sev: m[3] === "error" ? "error" : "warn", text: m[4] });
        }
        runEslint();
      });
    } else if (hasEslint) {
      runEslint();
    } else if (hasPkg) {
      // No tsconfig, no eslint bin — try `node --check` on the currently-open file
      // so we at least get syntax errors for the file being edited.
      if (sel && /\.(js|mjs|cjs)$/.test(sel)) {
        toolsRun++;
        execFile("node", ["--check", sel], { cwd: root, maxBuffer: 1e6, env: EXEC_ENV }, (_e, _o, err) => {
          const m = (err || "").match(/^(.+?):(\d+)/m);
          if (m) found.push({ file: problemFile(m[1]), line: +m[2], sev: "error", text: err.trim().slice(0, 500) });
          finish();
        });
      } else {
        finish();
      }
    } else {
      finish();
    }
  }

  async function fixWithAi(p) {
    if (!p) return;
    const full = projectFile(p.file);
    if (isSelected(full) && dirty) return setAiStatus("Save changes before requesting a fix.");
    const gen = ++editGen.current;
    setAiStatus(`✨ fixing ${p.file}:${p.line}…`);
    try {
      const src = fsn.readFileSync(full, "utf8");
      const fixed = await fixProblem({ path: full, content: src, problem: p });
      if (gen !== editGen.current) return;
      if (!fixed || fixed === src) { setAiStatus("no changes suggested"); return; }
      if (fsn.readFileSync(full, "utf8") !== src) return setAiStatus("File changed. Request a new fix.");
      fsn.writeFileSync(full, fixed);
      if (isSelected(full)) { setContent(fixed); setSavedContent(fixed); }
      setAiStatus(`✓ patched ${p.file}`);
      checkProblems();
    } catch (e) {
      if (gen === editGen.current) setAiStatus(`⚠️ ${e.message.slice(0, 120)}`);
    }
  }

  // The editor maps these lines against its current document alongside parser errors.
  const fileProblems = useMemo(() => {
    if (!sel || !problems) return null;
    return problems.filter(p => isSelected(projectFile(p.file)));
  }, [problems, sel, root]);

  function dragProblems(e) {
    e.preventDefault();
    const startY = e.clientY, startH = probH;
    const move = ev => setProbH(Math.min(500, Math.max(80, startH + (startY - ev.clientY))));
    const up = () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  }

  const byParent = useMemo(() => {
    const m = new Map();
    for (const l of tree.links) {
      if (!m.has(l.source)) m.set(l.source, []);
      m.get(l.source).push(tree.nodes.find(n => n.id === l.target));
    }
    for (const kids of m.values()) kids.sort((a, b) => (b.dir - a.dir) || a.name.localeCompare(b.name));
    return m;
  }, [tree]);

  function renderDir(id, depth = 0) {
    const kids = byParent.get(id) ?? [];
    return kids.map(k => (
      <React.Fragment key={k.id}>
        <div
          className={`ft-item ${sel === k.id ? "sel" : ""}`}
          style={{ paddingLeft: 10 + depth * 14 }}
          onClick={() => (k.dir ? setOpen(o => { const n = new Set(o); n.has(k.id) ? n.delete(k.id) : n.add(k.id); return n; }) : selectFile(k.id))}
        >
          <span style={{ opacity: .6, width: 10 }}>{k.dir ? (open.has(k.id) ? "▾" : "▸") : ""}</span>
          {k.name}
        </div>
        {k.dir && open.has(k.id) && renderDir(k.id, depth + 1)}
      </React.Fragment>
    ));
  }

  return (
    <div className="panel-body">
      <div className="code-path">
        <button className="tree-toggle" title={treeOpen ? "Collapse tree" : "Expand tree"} onClick={() => setTreeOpen(o => !o)}>
          <PanelLeft size={14} />
        </button>
        <span className="code-path-text">{sel ?? root}{dirty && <span className="dirty-dot" title="unsaved changes">●</span>}</span>
        {sel && (
          <button className={`tb-btn ${dirty ? "primary" : ""}`} onClick={save} disabled={!dirty} title="Ctrl+S">
            💾 save
          </button>
        )}
        {aiStatus && <span className="ai-status">{aiStatus}</span>}
      </div>
      <div className="code-wrap">
        {treeOpen && (
          <div className="file-tree">
            <div className="tree-search">
              <button
                className={`tree-mode ${aiMode ? "ai" : ""}`}
                title={aiMode ? "AI search (ask in plain English)" : "Text search (ripgrep)"}
                onClick={() => { searchGen.current++; setAiBusy(false); setAiMode(m => !m); setHits(null); }}
              >{aiMode ? <Sparkles size={14} /> : <Search size={14} />}</button>
              <input
                ref={searchInput}
                value={query}
                placeholder={aiMode ? "Ask about code…" : "Search code…"}
                onChange={e => search(e.target.value)}
                onKeyDown={e => aiMode && e.key === "Enter" && aiSearch()}
                spellCheck={false}
              />
              {!aiMode && hits !== null && (
                <button className="tb-btn" title="search & replace" onClick={() => setShowReplace(s => !s)}>⇄</button>
              )}
              {hits !== null && <button className="tb-btn" onClick={() => { search(""); setShowReplace(false); }}>✕</button>}
            </div>
            {showReplace && hits !== null && !aiMode && (
              <div className="tree-search replace-row">
                <input value={replaceVal} placeholder="replace with…" onChange={e => setReplaceVal(e.target.value)} spellCheck={false} />
                <button className="send-btn replace-btn" onClick={replaceAll} disabled={!hits?.length}>
                  replace {hits?.length ?? 0}
                </button>
              </div>
            )}
            {aiMode && aiBusy && <div className="hits-count">✨ Hermes is searching…</div>}
            {hits === null ? renderDir(root) : (
              <>
                <div className="hits-count">{hits.length} matches</div>
                {hits.map((h, i) => (
                  <div key={i} className="ft-item hit-item" onClick={() => selectFile(projectFile(h.file), h.line)}>
                    <div className="hit-file">{h.file}:{h.line}</div>
                    <div className="hit-text">{h.text}</div>
                  </div>
                ))}
              </>
            )}
          </div>
        )}
        <div className="code-view editable">
          {sel
            ? <CodeEditor key={sel} path={sel} value={content} onChange={changeContent}
                          problems={fileProblems} scrollLine={goLine} />
            : <div className="editor-start">
                <FileCode2 size={30} strokeWidth={1.4} />
                <h2>Open a file</h2>
                <p>Select a file in the project tree to start editing.</p>
                <button className="tb-btn" onClick={() => {
                  setTreeOpen(true); requestAnimationFrame(() => searchInput.current?.focus());
                }}><Search size={14} />Search code</button>
                <button className="tb-btn" onClick={() => bus.emit('open-tab', { id: 'terminal' })}><Terminal size={14} />Terminal</button>
              </div>}
        </div>
      </div>
      <div className="prob-bar">
        <button className="tb-btn" onClick={() => {
          if (problems === null) return checkProblems();
          checkGen.current++; setProblems(null); setProbBusy(false);
        }}>
          {problems === null ? "▲ problems" : "▼ hide"}
        </button>
        {problems !== null && (
          <span className="prob-summary">
            {probBusy ? "checking…" : `${problems.filter(p => p.sev === "error").length} errors · ${problems.filter(p => p.sev === "warn").length} warnings`}
          </span>
        )}
        {problems !== null && !probBusy && <button className="tb-btn" onClick={checkProblems}>↻ re-run</button>}
      </div>
      {problems !== null && (
        <div className="prob-drawer" style={{ height: probH }}>
          <div className="prob-grip" onMouseDown={dragProblems} />
          {probBusy && <div className="empty-hint">running tsc / eslint…</div>}
          {!probBusy && problems.length === 0 && <div className="empty-hint">✓ no problems found</div>}
          {problems.map((p, i) => (
            <div key={i} className={`prob-row ${p.sev}`}>
              <span className="prob-sev" onClick={() => selectFile(projectFile(p.file), p.line)}>{p.sev === "error" ? "✕" : "⚠"}</span>
              <span className="prob-file" onClick={() => selectFile(projectFile(p.file), p.line)}>{p.file}:{p.line}</span>
              <span className="prob-text" onClick={() => selectFile(projectFile(p.file), p.line)}>{p.text}</span>
              <button className="tb-btn ai-fix-btn" title="Fix with AI" onClick={() => fixWithAi(p)}>✨ fix</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
