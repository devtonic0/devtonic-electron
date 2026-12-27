// Archive names are stable across operating systems. Only selected top-level
// components are mapped to destinations, never paths supplied by an archive.
export const parts = [
  { key: 'memories', label: 'Memories and profile', path: '.hermes/memories', sensitive: true },
  { key: 'skills', label: 'Skills', path: '.hermes/skills', sensitive: true },
  { key: 'config', label: 'Provider and tool configuration', path: '.hermes/config.yaml', sensitive: true },
  { key: 'env', label: 'Secrets', path: '.hermes/.env', sensitive: true },
  { key: 'sessions', label: 'Chat history', path: '.hermes/state.db', sensitive: true },
  { key: 'plugins', label: 'Plugins', path: '.hermes/plugins', sensitive: true },
  { key: 'cron', label: 'Scheduled jobs', path: '.hermes/cron', sensitive: true },
  { key: 'app', label: 'Devtonic settings and accounts', path: '.hermes-mission-control.json', sensitive: true },
  { key: 'project', label: 'Current project tracker', path: 'devtonic.config.json' },
];

export function location({ path, project, profile, home }, part) {
  if (part.key === 'app') return path.join(home, part.path);
  if (part.key === 'project') return path.join(project, part.path);
  return path.join(profile, path.basename(part.path));
}

async function copy({ fs, path }, source, destination) {
  const io = fs.promises;
  const stat = await io.lstat(source);
  if (stat.isSymbolicLink()) throw Error('Cannot copy symbolic links in a workspace.');
  if (stat.isDirectory()) {
    await io.mkdir(destination, { recursive: true, mode: 0o700 });
    for (const name of await io.readdir(source)) await copy({ fs, path }, path.join(source,name), path.join(destination,name));
  } else if (stat.isFile()) {
    await io.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
    await io.copyFile(source, destination, fs.constants.COPYFILE_EXCL);
    await io.chmod(destination, stat.mode & 0o700);
  } else throw Error('Only files and directories are supported.');
}

export async function archive(ctx, selected) {
  const { fs, tar, path, home, file } = ctx;
  const io = fs.promises;
  const dir = await io.mkdtemp(path.join(home, '.devtonic-export-'));
  try {
    const entries = [];
    for (const part of parts) {
      const source = location(ctx, part);
      if (!selected.has(part.key) || !fs.existsSync(source)) continue;
      await copy(ctx, source, path.join(dir, part.path));
      entries.push(part.path);
    }
    if (!entries.length) throw Error('No selected files found.');
    const staged = path.join(dir, 'workspace.tar.gz');
    await tar.create({ file: staged, cwd: dir, gzip: true, portable: true, strict: true }, entries);
    await io.chmod(staged, 0o600);
    await io.copyFile(staged, file, fs.constants.COPYFILE_EXCL);
    return entries;
  } finally { await io.rm(dir, {recursive:true, force:true}); }
}

export async function restore(ctx, selected) {
  const { fs, tar, path, home, file } = ctx;
  const io = fs.promises;
  const dir = await io.mkdtemp(path.join(home, '.devtonic-import-'));
  try {
    const chosen = parts.filter(part => selected.has(part.key));
    await tar.extract({ file, cwd: dir, strict: true, preservePaths: false, keep: true,
      filter(name, entry) {
        if (!['File', 'Directory'].includes(entry.type) || /[\\:]/.test(name) || name.split('/').includes('..')) return false;
        return chosen.some(p => name === p.path || name.startsWith(p.path + '/'));
      },
    });
    const found = chosen.filter(p => fs.existsSync(path.join(dir, p.path)));
    if (!found.length) throw Error('No selected files found in the archive.');
    const backup = await io.mkdtemp(path.join(home, '.devtonic-backup-'));
    for (const part of found) {
      const dest = location(ctx, part);
      if (fs.existsSync(dest)) await copy(ctx, dest, path.join(backup, part.path));
    }
    try {
      for (const part of found) {
        const source = path.join(dir, part.path);
        const dest = location(ctx, part);
        const directory = (await io.stat(source)).isDirectory();
        if (directory !== ['memories', 'skills', 'plugins', 'cron'].includes(part.key)) throw Error('Invalid component type');
        if (fs.existsSync(dest) && (await io.lstat(dest)).isDirectory() !== directory) throw Error('Destination type differs');
        // Merge directories, but never write through existing symbolic links.
        await io.cp(source, dest, { recursive: true, filter: async (_source, target) => {
          const stat = await io.lstat(target).catch(e => { if (e.code !== 'ENOENT') throw e; });
          if (stat?.isSymbolicLink()) throw Error('Refusing to overwrite a link');
          return true;
        } });
        if (!directory) await io.chmod(dest, 0o600);
      }
    } catch (err) { throw Error(`${err.message}. Backup: ${backup}`); }
    return backup;
  } finally { await io.rm(dir, {recursive:true, force:true}); }
}
