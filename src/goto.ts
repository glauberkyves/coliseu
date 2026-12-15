// "Ir para arquivo" (⇧⌘O / Ctrl+Shift+O), como o Go to File do WebStorm: procura pelo
// nome em todas as pastas dos grupos e abre o escolhido direto no visualizador.
import { api, type FsIndexed } from "./transport";
import { icon } from "./icons";
import { t } from "./i18n";
import { esc } from "./labels";
import { matchFile, type FileHit } from "./fuzzy";

const MAX_ROWS = 80;
const RECENT_KEY = "coliseu.goto.recent";
const MAC = /Mac/i.test(navigator.platform);

let openFile: (path: string) => void;
let index: FsIndexed[] | null = null;
let loading: Promise<void> | null = null;
let root: HTMLElement | null = null;

const recent = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
  } catch {
    return [];
  }
};
const touch = (path: string) =>
  localStorage.setItem(RECENT_KEY, JSON.stringify([path, ...recent().filter((p) => p !== path)].slice(0, 30)));

/** Relê a lista de arquivos (a anterior continua valendo até a nova chegar). */
function reindex(): Promise<void> {
  loading ??= api
    .fsIndex()
    .then((l) => void (index = l))
    .catch(() => void (index ??= []))
    .finally(() => (loading = null));
  return loading;
}

/** Texto com as letras de `pos` (a partir de `from`) em negrito. */
function marked(text: string, pos: number[], from: number): string {
  if (!pos.length) return esc(text);
  const set = new Set(pos.map((p) => p - from));
  let out = "";
  for (let i = 0; i < text.length; i++) out += set.has(i) ? `<b>${esc(text[i])}</b>` : esc(text[i]);
  return out;
}

interface Row {
  f: FsIndexed;
  hit: FileHit;
}

function search(q: string): Row[] {
  const all = index ?? [];
  if (!q.trim()) {
    const byPath = new Map(all.map((f) => [f.path, f]));
    return recent()
      .map((p) => byPath.get(p))
      .filter((f): f is FsIndexed => !!f)
      .map((f) => ({ f, hit: { in: "name", score: 0, pos: [] } }));
  }
  const rows: Row[] = [];
  for (const f of all) {
    const hit = matchFile(q, f.rel);
    if (hit) rows.push({ f, hit });
  }
  rows.sort((a, b) => b.hit.score - a.hit.score || a.f.rel.length - b.f.rel.length);
  return rows.slice(0, MAX_ROWS);
}

function close(restore?: Element | null) {
  root?.remove();
  root = null;
  if (restore instanceof HTMLElement) restore.focus();
}

export function openGoto() {
  if (root) return close();
  const before = document.activeElement;
  root = document.createElement("div");
  root.className = "backdrop goto-backdrop";
  const key = MAC ? "⇧⌘O" : "Ctrl+Shift+O";
  root.innerHTML = `<div class="modal goto" role="dialog" aria-label="${esc(t("Ir para arquivo"))}">
    <div class="goto-head"><span class="goto-tab">${esc(t("Arquivos"))}</span><span class="goto-key">${key}</span></div>
    <div class="goto-field">${icon("search", 15)}<input type="text" spellcheck="false" autocomplete="off" placeholder="${esc(t("Digite o nome do arquivo"))}"></div>
    <div class="goto-list" role="listbox"></div>
    <div class="goto-foot">${esc(t("↑↓ para escolher · Enter abre · Esc fecha · use / para buscar no caminho"))}</div>
  </div>`;
  document.body.appendChild(root);
  const box = root;
  const input = box.querySelector("input")!;
  const list = box.querySelector<HTMLElement>(".goto-list")!;
  let rows: Row[] = [];
  let sel = 0;

  const paint = () => {
    const q = input.value;
    if (!index) {
      list.innerHTML = `<div class="goto-empty">${icon("loader", 14, "spin")} ${esc(t("Lendo os arquivos…"))}</div>`;
      return;
    }
    if (!index.length) {
      list.innerHTML = `<div class="goto-empty">${esc(t("Nenhuma pasta nos grupos. Adicione uma no painel Arquivos."))}</div>`;
      return;
    }
    if (!rows.length) {
      list.innerHTML = q.trim() ? `<div class="goto-empty">${esc(t("Nada encontrado"))}</div>` : "";
      return;
    }
    list.innerHTML = rows
      .map(({ f, hit }, i) => {
        const cut = f.rel.lastIndexOf("/") + 1;
        const name = f.rel.slice(cut);
        const dir = f.rel.slice(0, Math.max(0, cut - 1));
        const nameHtml = marked(name, hit.pos.filter((p) => p >= cut), cut);
        const dirHtml = hit.in === "rel" ? marked(dir, hit.pos.filter((p) => p < cut - 1), 0) : esc(dir);
        return `<div class="goto-row${i === sel ? " sel" : ""}" role="option" data-i="${i}" title="${esc(f.path)}">
          ${icon("fileBlank", 14)}<span class="goto-name">${nameHtml}</span><span class="goto-dir">${dirHtml}</span></div>`;
      })
      .join("");
    list.querySelector(".sel")?.scrollIntoView({ block: "nearest" });
  };
  const refresh = () => {
    rows = search(input.value);
    sel = 0;
    paint();
  };
  const move = (d: number) => {
    if (!rows.length) return;
    sel = (sel + d + rows.length) % rows.length;
    paint();
  };
  const choose = (i: number) => {
    const r = rows[i];
    if (!r) return;
    touch(r.f.path);
    close();
    openFile(r.f.path);
  };

  input.oninput = refresh;
  input.onkeydown = (e) => {
    if (e.key === "ArrowDown") move(1);
    else if (e.key === "ArrowUp") move(-1);
    else if (e.key === "PageDown") move(Math.min(10, rows.length - 1 - sel) || 0);
    else if (e.key === "PageUp") move(-Math.min(10, sel));
    else if (e.key === "Enter") choose(sel);
    else if (e.key === "Escape") close(before);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  list.onmousemove = (e) => {
    const i = Number((e.target as HTMLElement).closest<HTMLElement>(".goto-row")?.dataset.i ?? -1);
    if (i >= 0 && i !== sel) {
      sel = i;
      paint();
    }
  };
  list.onclick = (e) => {
    const i = Number((e.target as HTMLElement).closest<HTMLElement>(".goto-row")?.dataset.i ?? -1);
    if (i >= 0) choose(i);
  };
  box.onmousedown = (e) => {
    if (e.target === box) close(before);
  };

  refresh();
  input.focus();
  // Lista sempre fresca: mostra a guardada já e troca quando a nova chegar.
  void reindex().then(() => {
    if (root === box) refresh();
  });
}

export function initGoto(open: (path: string) => void) {
  openFile = open;
  // Captura: vale também dentro do editor (o Monaco usaria o ⇧⌘O para outra coisa) e do terminal.
  window.addEventListener(
    "keydown",
    (e) => {
      const mod = MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (mod && e.shiftKey && !e.altKey && e.code === "KeyO") {
        e.preventDefault();
        e.stopPropagation();
        openGoto();
      }
    },
    true,
  );
}
