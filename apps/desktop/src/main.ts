import { app, BrowserWindow, ipcMain, dialog, nativeImage } from "electron";
import * as path from "node:path";
import * as fs from "node:fs";
import {
  analyzeRepository,
  applyCleanup,
  makeCleanupBranchName,
  restoreToBranch,
  type AnalysisResult,
} from "@orphic/core";

let mainWindow: BrowserWindow | null = null;
let lastResult: AnalysisResult | null = null;
let lastRepoPath: string | null = null;

function orphicDir(repoRoot: string) {
  return path.join(repoRoot, ".orphic");
}

function saveResult(repoRoot: string, result: AnalysisResult) {
  const dir = orphicDir(repoRoot);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "latest.json"), JSON.stringify(result, null, 2));
}

function loadPersistedResult(repoRoot: string): AnalysisResult | null {
  const p = path.join(orphicDir(repoRoot), "latest.json");
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}

// Windows expects a .ico for the window/taskbar icon; Linux window managers
// expect a raster image (.png). macOS ignores BrowserWindow's `icon` option
// entirely — its app/dock icon comes from the app bundle (or app.dock.setIcon
// below, for running unpackaged during development).
function windowIconPath(): string | undefined {
  const renderer = path.join(__dirname, "..", "renderer");
  if (process.platform === "win32") return path.join(renderer, "icon.ico");
  if (process.platform === "linux") return path.join(renderer, "icon.png");
  return undefined;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    backgroundColor: "#0b141c",
    autoHideMenuBar: true,
    icon: windowIconPath(),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.loadFile(path.join(__dirname, "..", "renderer", "index.html"));
}

app.whenReady().then(() => {
  if (process.platform === "darwin" && !app.isPackaged) {
    const icon = nativeImage.createFromPath(
      path.join(__dirname, "..", "renderer", "icon.png")
    );
    if (!icon.isEmpty()) app.dock?.setIcon(icon);
  }

  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

ipcMain.handle("orphic:pick-folder", async () => {
  const win = mainWindow;
  if (!win) return null;
  const result = await dialog.showOpenDialog(win, {
    properties: ["openDirectory"],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0];
});

ipcMain.handle("orphic:load-last-result", async (_evt, repoPath: string) => {
  return loadPersistedResult(repoPath);
});

ipcMain.handle("orphic:scan", async (evt, repoPath: string) => {
  const result = analyzeRepository({
    repoPath,
    onProgress: (progress) => {
      evt.sender.send("orphic:scan-progress", progress);
    },
  });
  lastResult = result;
  lastRepoPath = repoPath;
  saveResult(repoPath, result);
  return result;
});

ipcMain.handle(
  "orphic:apply-cleanup",
  async (_evt, args: { repoPath: string; filePaths: string[] }) => {
    const branchName = makeCleanupBranchName();
    const result = applyCleanup({
      repoRoot: args.repoPath,
      branchName,
      filePaths: args.filePaths,
    });
    return result;
  }
);

ipcMain.handle(
  "orphic:restore-branch",
  async (_evt, args: { repoPath: string; branchName: string }) => {
    restoreToBranch(args.repoPath, args.branchName);
    return { ok: true };
  }
);

ipcMain.handle("orphic:compute-impact", async (_evt, args: { fileId: string }) => {
  if (!lastResult) return null;
  const candidate = lastResult.candidates.find((c) => c.file.id === args.fileId);
  return candidate?.transitiveImpact ?? null;
});
