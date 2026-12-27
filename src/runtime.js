import { runtimePaths } from './runtime-paths.mjs';

const fs = window.require('fs');
const os = window.require('os');
const path = window.require('path');
const resolved = runtimePaths({ platform: window.process.platform, home: os.homedir(), env: window.process.env, path,
  available(file) { try { fs.accessSync(file, fs.constants.X_OK); return fs.statSync(file).isFile(); } catch { return false; } },
});
export const HERMES = resolved.cli;
export const HERMES_HOME = resolved.home;
export const EXEC_ENV = { ...window.process.env, PATH: resolved.searchPath };
