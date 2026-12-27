// Shared by the desktop main process and the renderer. Do not search the
// current project: Windows and GUI shells may put '.' first on the PATH.
export function runtimePaths({ platform, home, env, path, available }) {
  const windows = platform === 'win32';
  const local = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const profile = env.HERMES_HOME && path.isAbsolute(env.HERMES_HOME)
    ? env.HERMES_HOME : windows ? path.join(local, 'hermes') : path.join(home, '.hermes');
  const bins = windows ? [path.join(profile, 'bin'), path.join(home, '.hermes', 'bin')]
    : [path.join(home, '.local', 'bin'), path.join(profile, 'bin'), path.join(home, '.nvm', 'current', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'];
  const system = (env.PATH || env.Path || '').split(path.delimiter).filter(p => path.isAbsolute(p));
  const paths = [...new Set([...bins, ...system])];
  const candidates = paths.map(dir => path.join(dir, windows ? 'hermes.exe' : 'hermes'));
  if (env.DEVTONIC_HERMES && path.isAbsolute(env.DEVTONIC_HERMES)) candidates.unshift(env.DEVTONIC_HERMES);
  return { home: profile, cli: candidates.find(available) || candidates[0], searchPath: paths.join(path.delimiter) };
}
