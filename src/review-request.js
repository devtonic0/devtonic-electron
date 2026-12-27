// Keep Git errors, file contents and unsanitized patches out of the renderer.
export async function reviewRequest(payload) {
  try { return await window.require('electron').ipcRenderer.invoke('git-review', payload); }
  catch { return null; }
}
