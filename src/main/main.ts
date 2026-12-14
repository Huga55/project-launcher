import { app, BrowserWindow, dialog, ipcMain } from "electron";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

type Project = {
  id: string;
  name: string;
  path: string;
  command: string;
};

type ProjectStatus = "stopped" | "running" | "error";
type RuntimeProject = {
  process: ChildProcess | null;
  status: ProjectStatus;
  logs: string;
};

const MAX_LOG_LENGTH = 120_000;
let mainWindow: BrowserWindow | null = null;
let isQuitting = false;
let projects: Project[] = [];
const runtimes = new Map<string, RuntimeProject>();

function getProjectsFile(): string {
  return join(app.getPath("userData"), "projects.json");
}

function loadProjects(): Project[] {
  const file = getProjectsFile();
  if (!existsSync(file)) return [];

  try {
    const saved: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!Array.isArray(saved)) throw new Error("Файл проектов должен содержать список.");
    return saved.filter(
      (item): item is Project =>
        item !== null &&
        typeof item === "object" &&
        typeof item.id === "string" &&
        typeof item.name === "string" &&
        typeof item.path === "string" &&
        typeof item.command === "string",
    );
  } catch (error) {
    console.error("Не удалось прочитать список проектов:", error);
    return [];
  }
}

function saveProjects(): void {
  const file = getProjectsFile();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(projects, null, 2), "utf8");
}

function send(channel: string, ...args: unknown[]): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, ...args);
}

function appendLog(id: string, text: string): void {
  const runtime = runtimes.get(id);
  if (!runtime) return;
  runtime.logs = (runtime.logs + text).slice(-MAX_LOG_LENGTH);
  send("project:log", id, text);
}

function getProjectState(project: Project) {
  const runtime = runtimes.get(project.id);
  return {
    ...project,
    status: runtime?.status ?? "stopped",
    logs: runtime?.logs ?? "",
  };
}

function broadcastProjects(): void {
  send("projects:updated", projects.map(getProjectState));
}

function findProject(id: string): Project {
  const project = projects.find((item) => item.id === id);
  if (!project) throw new Error("Проект не найден.");
  return project;
}

function startProject(id: string): void {
  const project = findProject(id);
  if (!existsSync(project.path)) {
    const runtime = runtimes.get(id);
    if (runtime) runtime.status = "error";
    appendLog(id, `\n[Ошибка] Папка не найдена: ${project.path}\n`);
    broadcastProjects();
    return;
  }

  const existing = runtimes.get(id);
  if (existing?.status === "running") return;

  const child = spawn(project.command, {
    cwd: project.path,
    shell: true,
    windowsHide: true,
    detached: process.platform !== "win32",
    env: process.env,
  });
  const runtime: RuntimeProject = {
    process: child,
    status: "running",
    logs: existing?.logs ?? "",
  };
  runtimes.set(id, runtime);
  appendLog(id, `\n$ ${project.command}\n`);
  broadcastProjects();

  child.stdout?.on("data", (chunk: Buffer) => appendLog(id, chunk.toString()));
  child.stderr?.on("data", (chunk: Buffer) => appendLog(id, chunk.toString()));
  child.on("error", (error) => {
    runtime.status = "error";
    appendLog(id, `\n[Ошибка запуска] ${error.message}\n`);
    broadcastProjects();
  });
  child.on("close", (code) => {
    runtime.status = code === 0 || code === null ? "stopped" : "error";
    appendLog(id, `\n[Процесс завершен: ${code === null ? "остановлен" : `код ${code}`}]\n`);
    broadcastProjects();
  });
}

function stopProject(id: string): Promise<void> {
  const runtime = runtimes.get(id);
  if (!runtime || runtime.status !== "running" || !runtime.process?.pid) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const pid = runtime.process!.pid!;
    if (process.platform === "win32") {
      execFile("taskkill", ["/pid", String(pid), "/t", "/f"], (error, _stdout, stderr) => {
        if (error) reject(new Error(stderr.trim() || error.message));
        else resolve();
      });
      return;
    }

    try {
      process.kill(-pid, "SIGTERM");
      resolve();
    } catch (error) {
      reject(error);
    }
  });
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 860,
    minHeight: 600,
    backgroundColor: "#0c0f14",
    title: "Project Launcher",
    webPreferences: {
      preload: join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    void mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    void mainWindow.loadFile(join(__dirname, "../renderer/index.html"));
  }
}

ipcMain.handle("projects:list", () => projects.map(getProjectState));

ipcMain.handle("projects:choose-folder", async () => {
  const result = await dialog.showOpenDialog(mainWindow!, {
    title: "Выберите папку проекта",
    properties: ["openDirectory"],
  });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle("projects:add", (_event, input: { path: string; command: string }) => {
  if (!input || typeof input.path !== "string" || typeof input.command !== "string") {
    throw new Error("Укажите папку и команду запуска.");
  }
  const path = input.path.trim();
  const command = input.command.trim();
  if (!existsSync(path)) throw new Error("Выбранная папка не существует.");
  if (!command) throw new Error("Укажите команду запуска.");
  if (projects.some((project) => project.path.toLowerCase() === path.toLowerCase())) {
    throw new Error("Эта папка уже добавлена.");
  }

  const project = { id: crypto.randomUUID(), name: basename(path), path, command };
  projects.push(project);
  runtimes.set(project.id, { process: null, status: "stopped", logs: "" });
  saveProjects();
  broadcastProjects();
  return getProjectState(project);
});

ipcMain.handle("projects:update", (_event, input: { id: string; command: string }) => {
  const project = findProject(input.id);
  const command = input.command.trim();
  if (!command) throw new Error("Укажите команду запуска.");
  if (runtimes.get(project.id)?.status === "running") {
    throw new Error("Сначала остановите проект, чтобы изменить команду.");
  }
  project.command = command;
  saveProjects();
  broadcastProjects();
  return getProjectState(project);
});

ipcMain.handle("projects:remove", async (_event, id: string) => {
  await stopProject(id);
  projects = projects.filter((project) => project.id !== id);
  runtimes.delete(id);
  saveProjects();
  broadcastProjects();
});

ipcMain.handle("projects:start", (_event, id: string) => startProject(id));
ipcMain.handle("projects:stop", (_event, id: string) => stopProject(id));
ipcMain.handle("projects:restart", async (_event, id: string) => {
  await stopProject(id);
  const runtime = runtimes.get(id);
  if (runtime?.status === "running" && runtime.process) {
    await new Promise<void>((resolve) => runtime.process!.once("close", () => resolve()));
  }
  startProject(id);
});
ipcMain.handle("projects:clear-logs", (_event, id: string) => {
  const runtime = runtimes.get(id);
  if (runtime) runtime.logs = "";
});

app.whenReady().then(() => {
  projects = loadProjects();
  for (const project of projects) {
    runtimes.set(project.id, {
      process: null,
      status: "stopped",
      logs: "",
    });
  }
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("before-quit", (event) => {
  if (isQuitting) return;
  const active = [...runtimes.entries()].filter(([, runtime]) => runtime.status === "running");
  if (active.length === 0) return;
  event.preventDefault();
  isQuitting = true;
  void Promise.all(active.map(([id]) => stopProject(id)))
    .catch((error) => console.error("Не удалось остановить дочерние процессы:", error))
    .finally(() => app.exit(0));
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
