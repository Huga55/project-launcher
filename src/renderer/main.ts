import "./style.css";

type Status = "stopped" | "running" | "error";
type Project = {
  id: string;
  name: string;
  path: string;
  command: string;
  status: Status;
  logs: string;
};

declare global {
  interface Window {
    projectLauncher: {
      list: () => Promise<Project[]>;
      chooseFolder: () => Promise<string | null>;
      add: (input: { path: string; command: string }) => Promise<Project>;
      update: (input: { id: string; command: string }) => Promise<Project>;
      remove: (id: string) => Promise<void>;
      start: (id: string) => Promise<void>;
      stop: (id: string) => Promise<void>;
      restart: (id: string) => Promise<void>;
      clearLogs: (id: string) => Promise<void>;
      onProjectsUpdated: (callback: (projects: Project[]) => void) => () => void;
      onLog: (callback: (id: string, text: string) => void) => () => void;
    };
  }
}

const app = document.querySelector<HTMLDivElement>("#app")!;
let projects: Project[] = [];
let selectedId: string | null = null;
let modalPath = "";
let modalError = "";
let actionError = "";
let isAdding = false;

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[char];
  });
}

function statusLabel(status: Status): string {
  return status === "running" ? "Работает" : status === "error" ? "Ошибка" : "Остановлен";
}

function selectedProject(): Project | undefined {
  return projects.find((project) => project.id === selectedId);
}

function render(): void {
  const current = selectedProject();
  app.innerHTML = `
    <aside class="sidebar">
      <div class="brand"><div class="brand-mark">P</div><span>project<span class="brand-muted">desk</span></span></div>
      <div class="sidebar-heading"><span>МОИ ПРОЕКТЫ</span><span class="project-count">${projects.length}</span></div>
      <div class="project-list">
        ${projects.length ? projects.map((project) => `
          <button class="project-item ${project.id === selectedId ? "selected" : ""}" data-select="${escapeHtml(project.id)}">
            <span class="project-icon">${escapeHtml(project.name.slice(0, 1).toUpperCase())}</span>
            <span class="project-item-copy"><strong>${escapeHtml(project.name)}</strong><small>${escapeHtml(project.path)}</small></span>
            <span class="status-dot ${project.status}"></span>
          </button>
        `).join("") : `<div class="sidebar-empty">Здесь появятся ваши проекты</div>`}
      </div>
      <button class="add-project" data-action="add"><span class="plus">+</span> Добавить проект</button>
      <div class="sidebar-footer"><span class="footer-dot"></span> Локальные проекты</div>
    </aside>
    <main class="main">
      ${current ? renderProject(current) : renderWelcome()}
    </main>
    ${isAdding ? renderModal() : ""}
    <div class="toast ${actionError ? "visible" : ""}">${escapeHtml(actionError)}</div>
  `;
  bindEvents();
  if (current) scrollLogsToBottom();
}

function renderWelcome(): string {
  return `
    <div class="welcome">
      <div class="welcome-orbit"><span class="orbit-center">P</span><span class="orbit-node node-one"></span><span class="orbit-node node-two"></span><span class="orbit-node node-three"></span></div>
      <div class="eyebrow"><span class="eyebrow-line"></span> WORKSPACE</div>
      <h1>Все проекты.<br /><span>В одном месте.</span></h1>
      <p>Запускайте локальные проекты, следите за статусом и смотрите логи — без лишних окон терминала.</p>
      <button class="primary-button" data-action="add"><span>+</span> Добавить первый проект</button>
      <div class="welcome-hint"><span class="hint-key">TIP</span> Выберите папку и укажите команду — например, <code>npm run dev</code></div>
    </div>
  `;
}

function renderProject(project: Project): string {
  const running = project.status === "running";
  const statusClass = project.status;
  return `
    <header class="topbar"><div class="breadcrumb">Проекты <span>/</span> <strong>${escapeHtml(project.name)}</strong></div><div class="topbar-badge"><span></span> LOCAL WORKSPACE</div></header>
    <section class="project-content">
      <div class="project-heading">
        <div class="project-avatar">${escapeHtml(project.name.slice(0, 1).toUpperCase())}</div>
        <div class="heading-copy"><div class="eyebrow"><span class="eyebrow-line"></span> DEV PROJECT</div><h1>${escapeHtml(project.name)}</h1></div>
        <button class="text-button remove-button" data-action="remove">Удалить проект</button>
      </div>
      <div class="info-grid">
        <div class="info-card"><div class="info-label">СТАТУС</div><div class="status-value"><span class="status-dot ${statusClass}"></span>${statusLabel(project.status)}</div></div>
        <div class="info-card path-card"><div class="info-label">ПАПКА ПРОЕКТА</div><div class="path-value" title="${escapeHtml(project.path)}">${escapeHtml(project.path)}</div></div>
      </div>
      <div class="command-section">
        <div class="section-title"><div><h2>Команда запуска</h2><p>Команда выполняется в папке проекта</p></div><span class="command-tag">SHELL</span></div>
        <div class="command-input-wrap"><span class="terminal-prompt">$</span><input id="command-input" value="${escapeHtml(project.command)}" ${running ? "disabled" : ""} aria-label="Команда запуска" /><button class="save-command" data-action="save-command" ${running ? "disabled" : ""}>Сохранить</button></div>
      </div>
      <div class="controls">
        <button class="primary-button start-button" data-action="start" ${running ? "disabled" : ""}><span class="play-icon">▶</span> Запустить</button>
        <button class="secondary-button" data-action="stop" ${running ? "" : "disabled"}><span class="stop-icon"></span> Остановить</button>
        <button class="secondary-button restart-button" data-action="restart"><span class="restart-icon">↻</span> Перезапустить</button>
      </div>
      <section class="logs-section">
        <div class="logs-heading"><div><h2>Вывод консоли</h2><p>Логи обновляются в реальном времени</p></div><div class="logs-actions"><span class="live-indicator ${running ? "active" : ""}"><span></span>${running ? "LIVE" : "CONSOLE"}</span><button class="clear-logs" data-action="clear-logs" title="Очистить отображение логов">Очистить</button></div></div>
        <div class="terminal">
          <div class="terminal-bar"><div class="traffic-lights"><i></i><i></i><i></i></div><span>${escapeHtml(project.name)} — console</span><span class="terminal-spacer"></span><span class="terminal-shell">zsh</span></div>
          <pre id="log-output">${escapeHtml(project.logs || "Здесь появится вывод команды. Запустите проект, чтобы начать.")}</pre>
        </div>
      </section>
    </section>
  `;
}

function renderModal(): string {
  return `
    <div class="modal-backdrop" data-action="close-modal">
      <section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <button class="modal-close" data-action="close-modal" aria-label="Закрыть">×</button>
        <div class="modal-icon">+</div><div class="eyebrow"><span class="eyebrow-line"></span> НОВЫЙ WORKSPACE</div>
        <h2 id="modal-title">Добавить проект</h2><p class="modal-description">Выберите локальную папку и задайте команду для запуска.</p>
        <label class="field-label" for="folder-path">Папка проекта</label>
        <div class="folder-picker"><input id="folder-path" value="${escapeHtml(modalPath)}" placeholder="Выберите папку проекта" readonly /><button data-action="choose-folder">Обзор</button></div>
        <label class="field-label" for="new-command">Команда запуска</label>
        <div class="command-input-wrap modal-command"><span class="terminal-prompt">$</span><input id="new-command" value="npm run dev" placeholder="например, yarn dev" /></div>
        ${modalError ? `<div class="form-error">${escapeHtml(modalError)}</div>` : ""}
        <div class="modal-footer"><button class="secondary-button" data-action="close-modal">Отмена</button><button class="primary-button" data-action="create-project">Добавить проект <span>→</span></button></div>
      </section>
    </div>
  `;
}

function scrollLogsToBottom(): void {
  const output = document.querySelector<HTMLPreElement>("#log-output");
  if (output) output.scrollTop = output.scrollHeight;
}

function showActionError(error: unknown): void {
  actionError = error instanceof Error ? error.message : String(error);
  render();
  window.setTimeout(() => {
    actionError = "";
    render();
  }, 3500);
}

function bindEvents(): void {
  app.querySelectorAll<HTMLElement>("[data-select]").forEach((item) => {
    item.addEventListener("click", () => {
      selectedId = item.dataset.select ?? null;
      actionError = "";
      render();
    });
  });

  app.querySelectorAll<HTMLElement>("[data-action]").forEach((button) => {
    button.addEventListener("click", async (event) => {
      const action = button.dataset.action;
      if (action === "close-modal" && event.target !== button && !button.classList.contains("modal-close")) return;
      try {
        if (action === "add") {
          modalPath = "";
          modalError = "";
          isAdding = true;
          render();
          document.querySelector<HTMLInputElement>("#new-command")?.focus();
        } else if (action === "close-modal") {
          isAdding = false;
          render();
        } else if (action === "choose-folder") {
          const path = await window.projectLauncher.chooseFolder();
          if (path) modalPath = path;
          render();
        } else if (action === "create-project") {
          const command = document.querySelector<HTMLInputElement>("#new-command")?.value ?? "";
          if (!modalPath) {
            modalError = "Сначала выберите папку проекта.";
            render();
            return;
          }
          const project = await window.projectLauncher.add({ path: modalPath, command });
          selectedId = project.id;
          isAdding = false;
          render();
        } else if (action === "start" && selectedId) {
          await window.projectLauncher.start(selectedId);
        } else if (action === "stop" && selectedId) {
          await window.projectLauncher.stop(selectedId);
        } else if (action === "restart" && selectedId) {
          await window.projectLauncher.restart(selectedId);
        } else if (action === "save-command" && selectedId) {
          const command = document.querySelector<HTMLInputElement>("#command-input")?.value ?? "";
          await window.projectLauncher.update({ id: selectedId, command });
        } else if (action === "remove" && selectedId) {
          if (!window.confirm("Удалить проект из списка? Папка на диске не будет затронута.")) return;
          const id = selectedId;
          await window.projectLauncher.remove(id);
          selectedId = projects[0]?.id ?? null;
        } else if (action === "clear-logs" && selectedId) {
          await window.projectLauncher.clearLogs(selectedId);
          const project = selectedProject();
          if (project) project.logs = "";
          render();
        }
      } catch (error) {
        if (action === "create-project") {
          modalError = error instanceof Error ? error.message : String(error);
          render();
        } else {
          showActionError(error);
        }
      }
    });
  });
}

window.projectLauncher.onProjectsUpdated((updated) => {
  projects = updated;
  if (!selectedId || !projects.some((project) => project.id === selectedId)) {
    selectedId = projects[0]?.id ?? null;
  }
  render();
});

window.projectLauncher.onLog((id, text) => {
  const project = projects.find((item) => item.id === id);
  if (project) project.logs = (project.logs + text).slice(-120_000);
  if (selectedId === id) {
    const output = document.querySelector<HTMLPreElement>("#log-output");
    if (output) {
      if (output.textContent === "Здесь появится вывод команды. Запустите проект, чтобы начать.") output.textContent = "";
      output.textContent += text;
      output.scrollTop = output.scrollHeight;
    }
  }
});

void window.projectLauncher.list().then((items) => {
  projects = items;
  selectedId = items[0]?.id ?? null;
  render();
}).catch(showActionError);
