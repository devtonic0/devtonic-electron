const { app, BrowserWindow, dialog, ipcMain, shell } = require("electron");
const path = require("path");
const { externalURL, protectNavigation } = require('./navigation.cjs');

async function openExternal(value) {
  const url = externalURL(value);
  if (!url) return false;
  try {
    await shell.openExternal(url);
    return true;
  } catch {
    dialog.showErrorBox('Could not open link', 'Check your default browser in system settings.');
    return false;
  }
}

const { registerRuntime } = require('./runtime.cjs');
let win;
registerRuntime(ipcMain, () => win);
const review = require('./git-review.cjs').createReviews();
ipcMain.handle('git-review', (event, payload) => {
  const main = win?.webContents;
  if (!main || event.sender !== main || event.senderFrame !== main.mainFrame) return null;
  return review(payload).catch(() => null);
});

function createWindow() {
  win = new BrowserWindow({
    width: 1720,
    height: 1000,
    minWidth: 1100,
    minHeight: 640,
    backgroundColor: "#0b0e14",
    icon: path.join(__dirname, "..", "assets", "icon.png"),
    title: "Devtonic",
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
      webviewTag: true,
    },
    autoHideMenuBar: true,
  });

  protectNavigation(win.webContents, openExternal);
  win.webContents.on('will-attach-webview', (event, prefs, params) => {
    if (!/^https?:\/\//i.test(externalURL(params.src) || '')) return event.preventDefault();
    delete prefs.preload;
    Object.assign(prefs, { nodeIntegration: false, nodeIntegrationInSubFrames: false,
      webSecurity: true, contextIsolation: true, sandbox: true, webviewTag: false });
  });
  win.webContents.on('did-attach-webview', (_, guest) => protectNavigation(guest, openExternal));
  win.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  win.on("closed", () => (win = null));
}

// Folder picker for "Open Project"
ipcMain.handle("pick-folder", async () => {
  const r = await dialog.showOpenDialog(win, { properties: ["openDirectory"] });
  return r.canceled ? null : r.filePaths[0];
});

// File picker (workspace import etc.)
ipcMain.handle("pick-file", async (_e, filters) => {
  const r = await dialog.showOpenDialog(win, { properties: ["openFile"], filters: filters ?? [] });
  return r.canceled ? null : r.filePaths[0];
});

ipcMain.handle("open-external", (_e, url) => openExternal(url));

// Restart the whole Devtonic process. Used after config/secrets changes that
// need a fresh boot (env vars re-read, config.yaml re-parsed, panels re-init).
ipcMain.handle("app-restart", () => {
  app.relaunch();
  app.exit(0);
});

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  app.whenReady().then(createWindow);
}

app.on("window-all-closed", () => app.quit());
