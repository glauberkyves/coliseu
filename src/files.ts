import { api, type FileDrop, type FsEntry, type Group } from "./transport";
import { icon, type IconName } from "./icons";
import { onLangChange, t } from "./i18n";
import { esc } from "./labels";
import { syncPlan, watchList } from "./files-sync";
import { MOBILE, type Recurso } from "./recursos";

export interface FilesHost {
  groups(): Group[];
  activeGroupId(): string | undefined;
  insertPath(path: string): void;
  dragPath(e: FileDrop): void;
  openFile(path: string): void;
  setFolders(groupId: string, folders: string[]): Promise<void>;
  pickFolder(start?: string): Promise<string | null>;
  newTerminalAt(groupId: string, cwd: string): void;
  contextMenu(x: number, y: number, items: [string, () => unknown, IconName?][]): void;
  toast(msg: string): void;
  onResize(): void;
}

const listings = new Map<string, FsEntry[]>();
const loading = new Set<string>();
const expanded = new Set<string>();
const openGroups = new Set<string>();
const syncing = new Set<string>();
let host: FilesHost;
let root: HTMLElement;
let seenActive: string | undefined;

const shellQuote = (p: string) => (/^[\w@%+=:,./-]+$/.test(p) ? p : `'${p.replace(/'/g, `'\\''`)}'`);

async function load(path: string) {
  if (loading.has(path)) return;
  loading.add(path);
  try {
    listings.set(path, await api.fsList(path));
  } catch (e) {
    listings.set(path, []);
    host.toast(t("Não deu para abrir {path}: {error}", { path, error: String(e) }));
  } finally {
    loading.delete(path);
    renderFiles();
  }
}

function toggleDir(path: string) {
  if (expanded.has(path)) expanded.delete(path);
  else {
    expanded.add(path);
    // Fechada ela não é vigiada: a listagem guardada aparece já e é relida por baixo.
    if (!listings.has(path)) void load(path);
    else void refreshDir(path);
  }
  renderFiles();
}

/**
 * Relê uma pasta sem piscar (a listagem antiga fica até a nova chegar). Pasta que sumiu
 * sai do painel sem aviso: a mãe dela, se estiver aberta, também é relida.
 */
async function refreshDir(path: string) {
  if (loading.has(path)) return;
  loading.add(path);
  try {
    listings.set(path, await api.fsList(path));
  } catch {
    listings.delete(path);
    expanded.delete(path);
  } finally {
    loading.delete(path);
    renderFiles();
  }
}

/** Pastas abertas (dos grupos abertos) vigiadas pelo backend; painel fechado não vigia nada. */
let watching = "";
function syncWatch() {
  if (!api.fsWatch || !root) return;
  const roots = root.hidden ? [] : host.groups().filter((g) => openGroups.has(g.id)).flatMap(foldersOf);
  const dirs = watchList(roots, expanded);
  const key = dirs.join("\n");
  if (key === watching) return;
  watching = key;
  void api.fsWatch(dirs).catch(() => {});
}

/** Aviso do backend: relê as pastas abertas que mudaram; as fechadas perdem o cache. */
function onFsChanged(dirs: string[]) {
  for (const d of dirs) {
    if (expanded.has(d)) void refreshDir(d);
    else listings.delete(d);
  }
}

const folderName = (p: string) => p.replace(/\/+$/, "").split("/").pop() || p;
const foldersOf = (g: Group) => g.folders ?? [];

function toggleGroup(g: Group) {
  if (openGroups.has(g.id)) openGroups.delete(g.id);
  else {
    openGroups.add(g.id);
    refreshOpen([g]);
  }
  renderFiles();
}

/** Recolhido (ou com o painel fechado) não é vigiado: ao reabrir, relê o que está aberto. */
function refreshOpen(groups: Group[]) {
  watchList(groups.flatMap(foldersOf), expanded)
    .filter((d) => listings.has(d))
    .forEach((d) => void refreshDir(d));
}

async function addFolder(g: Group) {
  const picked = await host.pickFolder(g.cwd);
  if (!picked) return;
  const clean = picked.replace(/\/+$/, "") || "/";
  if (foldersOf(g).includes(clean)) return host.toast(t("Essa pasta já está no grupo"));
  openGroups.add(g.id);
  expanded.add(clean);
  await host.setFolders(g.id, [...foldersOf(g), clean]);
  void load(clean);
}

async function removeFolder(g: Group, folder: string) {
  expanded.delete(folder);
  await host.setFolders(g.id, foldersOf(g).filter((f) => f !== folder));
}

function tree(path: string, gid: string, depth: number): string {
  const items = listings.get(path);
  if (!items) return `<div class="fx-note" style="--d:${depth}">${icon("loader", 12, "spin")} ${t("carregando…")}</div>`;
  if (!items.length) return `<div class="fx-note" style="--d:${depth}">${t("vazia")}</div>`;
  return items
    .map((e) => {
      const open = e.dir && expanded.has(e.path);
      const ic: IconName = e.dir ? (open ? "folder" : "folderClosed") : "fileBlank";
      const row = `<div class="fx-row ${e.dir ? "fx-dir" : "fx-file"}${e.name.startsWith(".") ? " fx-hidden" : ""}" style="--d:${depth}"
        data-path="${esc(e.path)}" data-gid="${gid}" data-dir="${e.dir ? 1 : ""}" title="${esc(e.path)}">
        <span class="fx-chev">${e.dir ? icon(open ? "chevronDown" : "chevronRight", 12) : ""}</span>
        ${icon(ic, 14)}<span class="fx-name">${esc(e.name)}</span></div>`;
      return open ? row + tree(e.path, gid, depth + 1) : row;
    })
    .join("");
}

const parentOf = (p: string) => {
  const i = p.replace(/\/+$/, "").lastIndexOf("/");
  return i > 0 ? p.slice(0, i) : "";
};

function rootRow(f: string, gid: string) {
  const open = expanded.has(f);
  if (open && !listings.has(f)) void load(f);
  return `<div class="fx-row fx-dir fx-root" style="--d:1" data-path="${esc(f)}" data-gid="${gid}" data-dir="1" data-root="1" title="${esc(f)}">
      <span class="fx-chev">${icon(open ? "chevronDown" : "chevronRight", 12)}</span>
      <span class="fx-root-ic">${icon(open ? "folder" : "folderClosed", 13)}</span>
      <span class="fx-name">${esc(folderName(f))}</span>
      <span class="fx-parent">${esc(parentOf(f))}</span>
      <button class="icon fx-remove" data-act="remove" title="${t("Remover do grupo (não apaga nada)")}">${icon("x", 12)}</button>
    </div>${open ? tree(f, gid, 2) : ""}`;
}

export function renderFiles() {
  if (!root || root.hidden) return;
  const ag = host.activeGroupId();
  if (ag && ag !== seenActive) {
    seenActive = ag;
    openGroups.add(ag);
  }
  const body = root.querySelector(".fx-body") as HTMLElement;
  const scroll = body.scrollTop;
  body.innerHTML = host
    .groups()
    .map((g) => {
      const open = openGroups.has(g.id);
      const folders = foldersOf(g);
      const content = !open
        ? ""
        : folders.length
          ? folders.map((f) => rootRow(f, g.id)).join("") +
            `<button class="fx-add-row" data-act="add" data-gid="${g.id}">${icon("plus", 12)}<span>${t("Adicionar pasta")}</span></button>`
          : `<button class="fx-empty" data-act="add" data-gid="${g.id}">
              <span class="fx-empty-ic">${icon("folderClosed", 15)}</span>
              <span class="fx-empty-txt"><b>${t("Adicionar pasta")}</b><small>${t("Escolha os projetos deste grupo")}</small></span>
            </button>`;
      return `<section class="fx-group ${g.id === ag ? "active" : ""}" style="--c:${g.color}">
        <div class="fx-ghead" data-gid="${g.id}">
          <span class="fx-chev">${icon(open ? "chevronDown" : "chevronRight", 12)}</span>
          <span class="dot"></span><span class="fx-gname">${esc(g.name)}</span>
          ${folders.length ? `<span class="fx-gcount">${folders.length}</span>` : ""}
          <button class="icon fx-gadd" data-act="add" data-gid="${g.id}" title="${t("Adicionar pasta")}">${icon("plus", 14)}</button>
        </div>
        ${content}
      </section>`;
    })
    .join("");
  body.scrollTop = scroll;
  syncWatch();
}

/** "Atualizar" do topo: sincroniza todos os grupos, sem piscar "carregando…". */
async function refreshAll() {
  const bt = root.querySelector<HTMLElement>('[data-act="refresh"] svg');
  bt?.classList.add("spin");
  try {
    await Promise.all(host.groups().filter((g) => foldersOf(g).length).map(syncGroup));
  } finally {
    bt?.classList.remove("spin");
  }
}

/**
 * Relê do disco as pastas de um grupo (raízes e subpastas abertas). A listagem antiga
 * fica na tela até a nova chegar, para a árvore não piscar "carregando…".
 *
 * @param g grupo a sincronizar (menu do botão direito do grupo, ou o "Atualizar" do topo para todos)
 */
async function syncGroup(g: Group) {
  if (syncing.has(g.id)) return;
  const { reload, drop } = syncPlan(foldersOf(g), expanded, listings.keys());
  drop.forEach((p) => listings.delete(p));
  syncing.add(g.id);
  renderFiles();
  try {
    await Promise.all(reload.map(load));
  } finally {
    syncing.delete(g.id);
    renderFiles();
  }
}

function menuFor(path: string, gid: string, dir: boolean, x: number, y: number, isRoot = false) {
  const items: [string, () => unknown, IconName?][] = [];
  const g = host.groups().find((x) => x.id === gid);
  if (dir) items.push([t("Novo terminal aqui"), () => host.newTerminalAt(gid, path), "terminal"]);
  else
    items.push(
      [t("Abrir"), () => host.openFile(path), "file"],
      [t("Abrir no app padrão"), () => api.fsOpen(path).catch((e) => host.toast(`${e}`)), "external"],
    );
  items.push(
    [t("Inserir caminho no terminal"), () => host.insertPath(shellQuote(path)), "pencil"],
    [t("Copiar caminho"), () => api.clipboardWrite(path), "copy"],
    [t("Mostrar no gerenciador de arquivos"), () => api.fsReveal(path).catch((e) => host.toast(`${e}`)), "folder"],
  );
  if (isRoot && g) items.push([t("Remover do grupo"), () => removeFolder(g, path), "trash"]);
  host.contextMenu(x, y, items);
}

const W_KEY = "coliseu-files-w";
const OPEN_KEY = "coliseu-files-open";
const W_DEFAULT = 280;

function store(k: string, v: string) {
  try {
    localStorage.setItem(k, v);
  } catch {
    return;
  }
}
function read(k: string) {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}

function applyWidth(w: number) {
  document.documentElement.style.setProperty("--files-w", `${w}px`);
}

export function bindPanelResize(handle: HTMLElement, onResize: () => void) {
  handle.addEventListener("mousedown", (ev) => {
    ev.preventDefault();
    const panel = handle.parentElement!;
    const startX = ev.clientX;
    const startW = panel.getBoundingClientRect().width;
    document.body.classList.add("resizing-sidebar");
    let w = startW;
    const move = (m: MouseEvent) => {
      w = Math.round(Math.min(640, Math.max(180, startW - (m.clientX - startX))));
      applyWidth(w);
    };
    const up = () => {
      document.body.classList.remove("resizing-sidebar");
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      store(W_KEY, String(w));
      onResize();
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  });
  handle.addEventListener("dblclick", () => {
    applyWidth(W_DEFAULT);
    store(W_KEY, "");
    onResize();
  });
}

export function filesOpen() {
  return !!root && !root.hidden;
}

export function toggleFiles(open = !filesOpen()) {
  if (open) window.dispatchEvent(new Event("coliseu:arquivos-abertos"));
  root.hidden = !open;
  document.body.classList.toggle("files-open", open);
  store(OPEN_KEY, open ? "1" : "");
  if (open) {
    renderFiles();
    refreshOpen(host.groups().filter((g) => openGroups.has(g.id)));
  } else syncWatch();
  host.onResize();
}

let justDragged = false;

function startDrag(ev: MouseEvent) {
  const row = (ev.target as HTMLElement).closest<HTMLElement>(".fx-row");
  if (ev.button !== 0 || !row || (ev.target as HTMLElement).closest("button")) return;
  const path = row.dataset.path!;
  const x0 = ev.clientX;
  const y0 = ev.clientY;
  let ghost: HTMLElement | null = null;
  const move = (e: MouseEvent) => {
    if (!ghost) {
      if (Math.hypot(e.clientX - x0, e.clientY - y0) < 6) return;
      ghost = document.createElement("div");
      ghost.className = "fx-drag-ghost";
      ghost.innerHTML = `${icon(row.dataset.dir ? "folder" : "file", 13)}<span>${esc(row.querySelector(".fx-name")?.textContent ?? path)}</span>`;
      document.body.appendChild(ghost);
      document.body.classList.add("fx-dragging");
    }
    e.preventDefault();
    ghost.style.transform = `translate(${e.clientX + 12}px, ${e.clientY + 10}px)`;
    host.dragPath({ type: "over", x: e.clientX, y: e.clientY });
  };
  const up = (e: MouseEvent) => {
    window.removeEventListener("mousemove", move);
    window.removeEventListener("mouseup", up);
    if (!ghost) return;
    ghost.remove();
    document.body.classList.remove("fx-dragging");
    justDragged = true;
    setTimeout(() => (justDragged = false), 0);
    if (!document.elementFromPoint(e.clientX, e.clientY)?.closest(".pane")) return host.dragPath({ type: "leave" });
    host.dragPath({ type: "drop", x: e.clientX, y: e.clientY, paths: [path], interno: true });
  };
  window.addEventListener("mousemove", move);
  window.addEventListener("mouseup", up);
}

function head() {
  return `<span>${t("Arquivos")}</span>
      <button class="icon" data-act="refresh" title="${t("Atualizar do disco")}">${icon("refresh", 14)}</button>
      <button class="icon" data-act="close" title="${t("Fechar (Ctrl+Shift+B)")}">${icon("x", 14)}</button>`;
}

export function initFiles(h: FilesHost) {
  host = h;
  root = document.querySelector("#files") as HTMLElement;
  root.innerHTML = `<header class="fx-head"></header>
    <div class="fx-body"></div><div class="files-resize" title="${t("Arraste para ajustar · duplo clique para o tamanho padrão")}"></div>`;
  applyWidth(Number(read(W_KEY)) || W_DEFAULT);

  root.addEventListener("mousedown", startDrag);
  api.onFsChanged?.(onFsChanged);
  root.addEventListener("click", (ev) => {
    if (justDragged) {
      justDragged = false;
      ev.stopPropagation();
      return;
    }
    const t = ev.target as HTMLElement;
    const act = t.closest<HTMLElement>("[data-act]")?.dataset.act;
    if (act === "close") return toggleFiles(false);
    if (act === "refresh") return void refreshAll();
    if (act === "remove") {
      const row = t.closest<HTMLElement>(".fx-row")!;
      const g = host.groups().find((x) => x.id === row.dataset.gid);
      if (g) void removeFolder(g, row.dataset.path!);
      return;
    }
    if (act === "add") {
      const g = host.groups().find((x) => x.id === t.closest<HTMLElement>("[data-gid]")!.dataset.gid);
      if (g) void addFolder(g);
      return;
    }
    const gh = t.closest<HTMLElement>(".fx-ghead");
    if (gh) {
      const g = host.groups().find((x) => x.id === gh.dataset.gid);
      if (g) toggleGroup(g);
      return;
    }
    const row = t.closest<HTMLElement>(".fx-row");
    if (!row) return;
    const path = row.dataset.path!;
    if (row.dataset.dir) toggleDir(path);
    else host.openFile(path);
  });

  root.addEventListener("contextmenu", (ev) => {
    const target = ev.target as HTMLElement;
    const row = target.closest<HTMLElement>(".fx-row");
    const gh = target.closest<HTMLElement>(".fx-ghead");
    if (!row && !gh) return;
    ev.preventDefault();
    if (row) return menuFor(row.dataset.path!, row.dataset.gid!, !!row.dataset.dir, ev.clientX, ev.clientY, !!row.dataset.root);
    const g = host.groups().find((x) => x.id === gh!.dataset.gid);
    if (g)
      host.contextMenu(ev.clientX, ev.clientY, [
        [t("Adicionar pasta"), () => addFolder(g), "plus"],
        [t("Sincronizar arquivos"), () => syncGroup(g), "refresh"],
      ]);
  });

  bindPanelResize(root.querySelector(".files-resize") as HTMLElement, () => host.onResize());
  const relabel = () => {
    root.querySelector(".fx-head")!.innerHTML = head();
    root.querySelector(".files-resize")!.setAttribute("title", t("Arraste para ajustar · duplo clique para o tamanho padrão"));
    renderFiles();
  };
  relabel();
  onLangChange(relabel);

}

const IS_MAC = navigator.userAgent.includes("Mac");

/** Recurso "Arquivos" (docs/RECURSOS_SPEC.md): painel de pastas e o visualizador. */
export const recursoArquivos: Recurso = {
  id: "arquivos",
  get nome() {
    return t("Arquivos");
  },
  get descricao() {
    return t("Painel com as pastas do grupo e visualizador de código e markdown.");
  },
  icone: "folder",
  disponivel: () => !MOBILE,
  nav: {
    get rotulo() {
      return t("Arquivos");
    },
    icone: "folder",
    get titulo() {
      return t("Arquivos (Ctrl+Shift+B)");
    },
    ativo: filesOpen,
    abrir: () => toggleFiles(),
  },
  botao: {
    ordem: 80,
    html: () =>
      `<button class="icon ${filesOpen() ? "on" : ""}" data-act="files" title="${t("Arquivos ({key})", { key: IS_MAC ? "⌘B" : "Ctrl+Shift+B" })}">${icon("folder", 15)}</button>`,
  },
  acao(act) {
    if (act !== "files") return false;
    toggleFiles();
    return true;
  },
  atalhos: { KeyB: () => toggleFiles(), "Meta+KeyB": () => toggleFiles() },
  tela: { id: "file" },
  ligar() {
    if (root && read(OPEN_KEY)) toggleFiles(true);
  },
  desligar() {
    if (root && filesOpen()) toggleFiles(false);
    return true;
  },
};
