import { EXEC_ENV } from '../runtime.js';
import React, { useEffect, useRef, useState } from "react";
import { projectRoot, bus } from "../store.js";

const windows = process.platform === 'win32';
const shell = windows ? 'powershell.exe' : 'bash';
const { spawn } = window.require("child_process");

export default function Terminal() {
  const [lines, setLines] = useState([`— ${shell} @ ${projectRoot} —`]);
  const [cmd, setCmd] = useState("");
  const [cwd, setCwd] = useState(projectRoot);
  const shellRef = useRef(null);
  const scrollRef = useRef(null);

  useEffect(() => bus.on('project', setCwd), []);
  useEffect(() => {
    // Pass the directory as a spawn option, never as shell code.
    const args = windows ? ['-NoLogo', '-NoProfile', '-Command', '-'] : ['--noprofile', '--norc'];
    const sh = spawn(shell, args, { cwd, windowsHide: true,
      env: { ...EXEC_ENV, PS1: '', PS2: '', TERM: 'dumb' } });
    setLines([`— ${shell} @ ${cwd} —`]);
    setCmd('');
    shellRef.current = sh;
    const push = d => setLines(l => [...l.slice(-2000), ...d.toString().split("\n").filter(Boolean)]);
    sh.stdout.on("data", push);
    sh.stderr.on("data", push);
    sh.on('error', push);
    sh.stdin.on('error', push);
    sh.on('close', () => {
      if (shellRef.current !== sh) return;
      shellRef.current = null;
      push('— shell exited —');
    });
    return () => {
      shellRef.current = null;
      sh.stdout.off('data', push);
      sh.stderr.off('data', push);
      sh.kill();
    };
  }, [cwd]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [lines]);

  function run() {
    const c = cmd.trim();
    if (!c || !shellRef.current) return;
    setLines(l => [...l, `$ ${c}`]);
    shellRef.current.stdin.write(c + "\n");
    setCmd("");
  }

  return (
    <div className="panel-body">
      <div className="code-path">{shell} · {cwd}</div>
      <div className="term-scroll" ref={scrollRef}>
        {lines.map((l, i) => (
          <div key={i} className={`term-line ${l.startsWith("$ ") ? "cmd" : ""}`}>{l}</div>
        ))}
      </div>
      <div className="term-input-row">
        <span className="term-prompt">$</span>
        <input
          className="term-input"
          value={cmd}
          onChange={e => setCmd(e.target.value)}
          onKeyDown={e => e.key === "Enter" && run()}
          placeholder="command…"
          spellCheck={false}
        />
      </div>
    </div>
  );
}
