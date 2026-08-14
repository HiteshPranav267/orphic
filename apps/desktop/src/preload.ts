import { contextBridge, ipcRenderer } from "electron";

const api = {
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke("orphic:pick-folder"),
  loadLastResult: (repoPath: string) => ipcRenderer.invoke("orphic:load-last-result", repoPath),
  scan: (repoPath: string) => ipcRenderer.invoke("orphic:scan", repoPath),
  onScanProgress: (callback: (progress: unknown) => void) => {
    const listener = (_evt: unknown, progress: unknown) => callback(progress);
    ipcRenderer.on("orphic:scan-progress", listener);
    return () => ipcRenderer.removeListener("orphic:scan-progress", listener);
  },
  applyCleanup: (repoPath: string, filePaths: string[]) =>
    ipcRenderer.invoke("orphic:apply-cleanup", { repoPath, filePaths }),
  restoreBranch: (repoPath: string, branchName: string) =>
    ipcRenderer.invoke("orphic:restore-branch", { repoPath, branchName }),
};

contextBridge.exposeInMainWorld("orphic", api);

export type OrphicApi = typeof api;
