// Snapshot the payload, never the user's destination. The x64 NSIS build adds
// its own uninstaller after packing; packElevateHelper is deliberately off.
const fs = require('node:fs');
const path = require('node:path');

module.exports = async function afterPack({ electronPlatformName, appOutDir, outDir }) {
  if (electronPlatformName !== 'win32') return;
  const files = new Set(['Uninstall Devtonic.exe', 'resources\\windows-files.txt']);
  const dirs = [];
  function visit(dir, prefix) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const relative = prefix + entry.name;
      // Names become literal NSIS instructions. Never follow links, expand
      // variables, or emit a wildcard, stream, or additional instruction.
      if (!/^[a-zA-Z0-9_.@+() -]+$/.test(entry.name) || /[. ]$/.test(entry.name) ||
          !(entry.isFile() || entry.isDirectory())) throw new Error(`Unsafe Windows payload path: ${relative}`);
      if (entry.isFile()) files.add(relative);
      else {
        dirs.push(relative);
        visit(path.join(dir, entry.name), relative + '\\');
      }
    }
  }
  visit(appOutDir, '');
  const inventory = [...files, ...dirs.map(dir => dir + '\\')].sort();
  fs.writeFileSync(path.join(appOutDir, 'resources', 'windows-files.txt'), inventory.join('\n') + '\n');

  // Compile the moves into the uninstaller rather than interpreting a writable
  // list. Keep directories intact until every file can be moved or restored.
  dirs.sort();
  const commands = [
    ...dirs.map(dir => `!insertmacro checkOwnedDirectory "$INSTDIR\\${dir}"`),
    '!insertmacro beginOwnedFiles',
    ...[...files].sort().map(file => `!insertmacro stageOwnedFile "$INSTDIR\\${file}"`),
    '!insertmacro finishOwnedFiles',
    ...dirs.reverse().map(dir => `RMDir "$INSTDIR\\${dir}"`),
  ];
  fs.writeFileSync(path.join(outDir, 'windows-remove.nsh'), commands.join('\n') + '\n');
};
