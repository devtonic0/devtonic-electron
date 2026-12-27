const { ipcRenderer } = window.require("electron");

export function openInBrowser(url) {
  return ipcRenderer.invoke("open-external", url);
}
