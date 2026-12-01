// No generic IPC, command, process or filesystem API is exposed to the page.
{
  const { contextBridge, ipcRenderer } = require("electron");
  contextBridge.exposeInMainWorld("__ocFiles", {
    menu: target => ipcRenderer.invoke("oc-mod:files", "menu", target),
  });
}
