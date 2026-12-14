import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("projectLauncher", {
  list: () => ipcRenderer.invoke("projects:list"),
  chooseFolder: () => ipcRenderer.invoke("projects:choose-folder"),
  add: (project: { path: string; command: string }) =>
    ipcRenderer.invoke("projects:add", project),
  update: (project: { id: string; command: string }) =>
    ipcRenderer.invoke("projects:update", project),
  remove: (id: string) => ipcRenderer.invoke("projects:remove", id),
  start: (id: string) => ipcRenderer.invoke("projects:start", id),
  stop: (id: string) => ipcRenderer.invoke("projects:stop", id),
  restart: (id: string) => ipcRenderer.invoke("projects:restart", id),
  clearLogs: (id: string) => ipcRenderer.invoke("projects:clear-logs", id),
  onProjectsUpdated: (callback: (projects: unknown[]) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, projects: unknown[]) =>
      callback(projects);
    ipcRenderer.on("projects:updated", listener);
    return () => ipcRenderer.removeListener("projects:updated", listener);
  },
  onLog: (callback: (id: string, text: string) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, id: string, text: string) =>
      callback(id, text);
    ipcRenderer.on("project:log", listener);
    return () => ipcRenderer.removeListener("project:log", listener);
  },
});
