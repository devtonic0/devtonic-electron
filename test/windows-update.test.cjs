const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { build } = require('../package.json');

function fixture(t) {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devtonic-win-'));
  t.after(() => fs.rmSync(outDir, { recursive: true, force: true }));
  const appOutDir = path.join(outDir, 'win-unpacked');
  fs.mkdirSync(path.join(appOutDir, 'resources', 'nested'), { recursive: true });
  for (const file of ['Devtonic.exe', 'resources/app.asar', 'resources/nested/file with spaces.txt']) {
    fs.writeFileSync(path.join(appOutDir, file), 'fixture');
  }
  return { outDir, appOutDir, electronPlatformName: 'win32' };
}

function hook() {
  assert.equal(build.afterPack, './scripts/windows-files.cjs');
  return require(path.resolve(__dirname, '..', build.afterPack));
}

test('Windows updater and uninstaller only own the exact packaged paths', async t => {
  const ctx = fixture(t);
  const pack = hook();
  await pack(ctx);
  const read = file => fs.readFileSync(path.join(ctx.outDir, file), 'utf8');
  const inventory = read('win-unpacked/resources/windows-files.txt');
  const removal = read('windows-remove.nsh');
  assert.equal(build.nsis.packElevateHelper, false, 'no late archive additions after the inventory');
  assert.deepEqual(inventory.trim().split('\n'), [
    'Devtonic.exe', 'Uninstall Devtonic.exe', 'resources\\', 'resources\\app.asar',
    'resources\\nested\\', 'resources\\nested\\file with spaces.txt', 'resources\\windows-files.txt',
  ]);
  assert.doesNotMatch(removal, /[*?]|RMDir\s+\/r/i);
  for (const entry of inventory.trim().split('\n')) {
    const command = entry.endsWith('\\') ? 'RMDir' : '!insertmacro stageOwnedFile';
    assert.ok(removal.includes(`${command} "$INSTDIR\\${entry.replace(/\\$/, '')}"`), entry);
  }
  assert.ok(removal.indexOf('RMDir "$INSTDIR\\resources\\nested"') < removal.indexOf('RMDir "$INSTDIR\\resources"'));
  await pack(ctx);
  assert.equal(read('win-unpacked/resources/windows-files.txt'), inventory);
  assert.equal(read('windows-remove.nsh'), removal);
});

const installer = fs.readFileSync(path.resolve(__dirname, '..', build.nsis.include), 'utf8');
function macro(name) {
  const body = installer.match(new RegExp(`!macro ${name}\\b([\\s\\S]*?)!macroend`));
  assert.ok(body, `missing ${name}`);
  return body[1];
}

function inOrder(source, ...steps) {
  let start = 0;
  for (const step of steps) {
    const index = source.indexOf(step, start);
    assert.ok(index >= start, `missing or misplaced: ${step}`);
    start = index + step.length;
  }
}

test('locked Windows files roll back prior moves before the builder can unregister', async t => {
  const ctx = fixture(t);
  await hook()(ctx);
  const removal = fs.readFileSync(path.join(ctx.outDir, 'windows-remove.nsh'), 'utf8');
  assert.doesNotMatch(removal, /Delete\s/i);
  inOrder(removal, 'checkOwnedDirectory "$INSTDIR\\resources\\nested"', 'beginOwnedFiles',
    'stageOwnedFile "$INSTDIR\\Devtonic.exe"', 'stageOwnedFile "$INSTDIR\\resources\\app.asar"', 'finishOwnedFiles', 'RMDir');
  // A managed directory must still be a directory, never a file or junction.
  inOrder(macro('checkOwnedDirectory'), '& 0x410', '!= 16', 'Goto removalFailed');
  assert.match(macro('beginOwnedFiles'), /CreateDirectoryW[\s\S]*removalFailed/);
  inOrder(macro('stageOwnedFile'), '& 0x411', 'Rename "$0" "$3\\$4"', 'IfErrors rollbackOwnedFiles', 'Push $0', 'IntOp $4 $4 + 1');
  inOrder(macro('finishOwnedFiles'), 'Delete "$3\\$4"', 'Goto removalCommitted', 'rollbackOwnedFiles:', 'Pop $0',
    'IntOp $4 $4 - 1', 'Rename "$3\\$4" "$0"', 'removalFailed:', 'SetErrorLevel 3', 'Quit', 'removalCommitted:');
  for (const check of ['customUnInstallCheck', 'customUnInstallCheckCurrentUser']) {
    assert.match(macro(check), /checkRemovalResult/);
  }
  assert.match(macro('checkRemovalResult'), /\$R0 != 0[\s\S]*\/SD IDOK[\s\S]*Quit/);
});

test('manual and silent Setup both refuse legacy uninstallers before invoking them', () => {
  for (const name of ['customInit', 'customCheckAppRunning']) {
    assert.match(macro(name), /!insertmacro checkPreviousInstalls\s+\$\{If\} \$\{isUpdated\}/);
  }
  assert.match(macro('checkPreviousInstalls'), /checkPreviousInstall HKCU \/currentuser/);
  assert.match(macro('checkPreviousInstalls'), /checkPreviousInstall HKLM \/allusers/);
  const guard = macro('checkPreviousInstall');
  assert.match(guard, /InstallLocation[\s\S]*UninstallString/);
  for (const key of ['InventorySHA256', 'UninstallerSHA256']) {
    assert.ok(guard.includes(`"\${INSTALL_REGISTRY_KEY}" ${key}`));
  }
  inOrder(guard, '$R5 != 64', '$R6 != 64', 'Goto unsafePreviousInstall', 'HashFile', 'windows-files.txt',
    'HashFile', 'UNINSTALL_FILENAME', '$R3 != $R5', '$R4 != $R6', 'Goto unsafePreviousInstall');
  assert.match(macro('checkPreviousInstalls'), /back up.*uninstall.*manually.*install.*\/SD IDOK[\s\S]*SetErrorLevel [1-9]\d*\s+Quit/i);
});

test('Windows packaging rejects NSIS expansion and links; other platforms are untouched', async t => {
  const ctx = fixture(t);
  const pack = hook();
  await pack({ ...ctx, electronPlatformName: 'linux' });
  assert.deepEqual(fs.readdirSync(ctx.outDir), ['win-unpacked']);
  const unsafe = path.join(ctx.appOutDir, '$INSTDIR');
  fs.writeFileSync(unsafe, 'not a literal');
  await assert.rejects(pack(ctx), /Unsafe/);
  fs.unlinkSync(unsafe);
  fs.symlinkSync(ctx.outDir, path.join(ctx.appOutDir, 'junction'), 'junction');
  await assert.rejects(pack(ctx), /Unsafe/);
});

test('Windows registration and compiled removal list match the builder configuration', () => {
  const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
  const helper = read('build/install-update.ps1');
  const nsis = read(build.nsis.include);
  assert.ok(helper.includes(`$guid = '${build.nsis.guid}'`));
  assert.equal(build.nsis.perMachine, false);
  assert.equal(build.nsis.oneClick, false);
  const include = nsis.match(/!include "([^"]*windows-remove\.nsh)"/)[1];
  const project = 'D:\\a\\Devtonic Desktop';
  assert.equal(include.replace('${PROJECT_DIR}', project),
    path.win32.join(project, build.directories.output, 'windows-remove.nsh'));
  assert.doesNotMatch(nsis, /RMDir\s+\/r|KillProcess|taskkill/i);
  for (const key of ['InventorySHA256', 'UninstallerSHA256']) {
    assert.ok(nsis.includes(`\"\${INSTALL_REGISTRY_KEY}\" ${key} `));
    assert.ok(helper.includes(`Read-Registration $install '${key}'`));
  }
});
