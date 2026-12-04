import DOMPurify from "dompurify";
import { marked } from "marked";
import type * as Monaco from "monaco-editor";
import { convertFileSrc } from "@tauri-apps/api/core";
import { api, type FsContent } from "./transport";
import { mediaKind, mediaSiblings, stepMedia, videoDefaults, videoViaBlob, type MediaKind } from "./media";
import { icon } from "./icons";
import { esc } from "./labels";
import { t } from "./i18n";

export interface ViewerHost {
  show(): void;
  hide(): void;
  toast(msg: string): void;
  confirm(html: string): Promise<boolean>;
}

interface OpenFile {
  path: string;
  content?: FsContent;
  error?: string;
  preview: boolean;
  model?: Monaco.editor.ITextModel;
  savedVersion: number;
  mtime: number;
  viewState?: Monaco.editor.ICodeEditorViewState | null;
  saving?: boolean;
  /** Imagem/vídeo: mostrado via protocolo midia://, sem passar pelo fsRead. */
  media?: MediaKind;
  /** Dimensões (e duração, no vídeo) lidas depois de carregar, para a barra. */
  mediaInfo?: string;
  /** Mídias da mesma pasta, para as setas; carregado sob demanda. */
  siblings?: string[];
  /** Muda no "Recarregar" para o WebView não usar a cópia em cache. */
  bust?: number;
}

type MonacoModule = typeof import("./monaco");

const files: OpenFile[] = [];
let active = -1;
let host: ViewerHost;
let root: HTMLElement;
let tabsEl: HTMLElement;
let barEl: HTMLElement;
let editorEl: HTMLElement;
let previewEl: HTMLElement;
let messageEl: HTMLElement;
let mediaEl: HTMLElement;
/** Linux: URL `blob:` do vídeo em exibição (liberada ao trocar). */
let mediaBlob: string | undefined;
let mod: MonacoModule | undefined;
let editor: Monaco.editor.IStandaloneCodeEditor | undefined;

const baseName = (p: string) => p.slice(p.lastIndexOf("/") + 1);
const ext = (p: string) => {
  const n = baseName(p).toLowerCase();
  return n.includes(".") ? n.slice(n.lastIndexOf(".") + 1) : n;
};
const isMarkdown = (p: string) => ["md", "markdown", "mdx"].includes(ext(p));
const kb = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
// O protocolo midia:// só existe no app desktop; pelo celular a mídia segue como binário.
const mediaOf = (p: string) => ("__TAURI_INTERNALS__" in window ? (mediaKind(p) ?? undefined) : undefined);
const editable = (f: OpenFile) => !!f.content && !f.content.binary && !f.content.truncated;
const dirty = (f: OpenFile) => !!f.model && f.model.getAlternativeVersionId() !== f.savedVersion;

async function monaco(): Promise<MonacoModule> {
  if (mod) return mod;
  mod = await import("./monaco");
  mod.defineTheme();
  return mod;
}

async function ensureEditor() {
  const m = await monaco();
  if (editor) return editor;
  editor = m.monaco.editor.create(editorEl, {
    theme: "coliseu",
    automaticLayout: true,
    fontFamily: "'JetBrains Mono', monospace",
    fontSize: 13,
    lineHeight: 20,
    minimap: { enabled: true },
    scrollBeyondLastLine: false,
    renderWhitespace: "selection",
    smoothScrolling: true,
    model: null,
  });
  editor.addCommand(m.monaco.KeyMod.CtrlCmd | m.monaco.KeyCode.KeyS, () => {
    const f = files[active];
    if (f) void save(f);
  });
  return editor;
}

function renderTabs() {
  tabsEl.innerHTML = files
    .map(
      (x, i) => `<div class="fv-tab ${i === active ? "active" : ""}${dirty(x) ? " dirty" : ""}" data-i="${i}" title="${esc(x.path)}">
        ${icon("fileBlank", 13)}<span>${esc(baseName(x.path))}</span>
        <button class="icon" data-act="close-tab" data-i="${i}" title="${t("Fechar")}">${dirty(x) ? '<i class="fv-dot"></i>' : ""}${icon("x", 12)}</button></div>`,
    )
    .join("");
}

function renderBar(f: OpenFile) {
  const md = isMarkdown(f.path) && editable(f);
  if (f.media) return renderMediaBar(f);
  const ro = f.content && !editable(f) ? `<span class="fv-meta">${t("somente leitura")}</span>` : "";
  barEl.innerHTML = `
    <span class="fv-path" title="${esc(f.path)}">${esc(f.path)}</span>
    ${ro}${f.content ? `<span class="fv-meta">${kb(f.content.size)}</span>` : ""}
    ${md ? `<div class="seg">
        <button class="${f.preview ? "on" : ""}" data-act="preview">${t("Visualizar")}</button>
        <button class="${f.preview ? "" : "on"}" data-act="source">${t("Editar")}</button></div>` : ""}
    ${editable(f) ? `<button class="fv-save ${dirty(f) ? "on" : ""}" data-act="save" title="${t("Salvar (Ctrl/Cmd+S)")}" ${dirty(f) && !f.saving ? "" : "disabled"}>${f.saving ? t("Salvando…") : t("Salvar")}</button>` : ""}
    <button class="icon" data-act="reload" title="${t("Recarregar do disco")}">${icon("refresh", 14)}</button>
    <button class="icon" data-act="copy" title="${t("Copiar caminho")}">${icon("copy", 14)}</button>
    <button class="icon" data-act="external" title="${t("Abrir no app padrão")}">${icon("external", 14)}</button>
    <button class="icon" data-act="close" title="${t("Voltar aos terminais")}">${icon("x", 14)}</button>`;
}

/**
 * Barra de um arquivo de mídia: caminho, dimensões, posição na pasta e setas.
 * @param f Arquivo aberto (com `media` definido).
 */
function renderMediaBar(f: OpenFile) {
  const i = f.siblings?.indexOf(f.path) ?? -1;
  const nav = f.siblings && i >= 0 && f.siblings.length > 1
    ? `<button class="icon" data-act="media-prev" title="${t("Anterior (←)")}" ${i > 0 ? "" : "disabled"}>${icon("chevronLeft", 14)}</button>
       <span class="fv-meta">${i + 1}/${f.siblings.length}</span>
       <button class="icon" data-act="media-next" title="${t("Próxima (→)")}" ${i < f.siblings.length - 1 ? "" : "disabled"}>${icon("chevronRight", 14)}</button>`
    : "";
  barEl.innerHTML = `
    <span class="fv-path" title="${esc(f.path)}">${esc(f.path)}</span>
    ${f.mediaInfo ? `<span class="fv-meta">${esc(f.mediaInfo)}</span>` : ""}${nav}
    <button class="icon" data-act="reload" title="${t("Recarregar do disco")}">${icon("refresh", 14)}</button>
    <button class="icon" data-act="copy" title="${t("Copiar caminho")}">${icon("copy", 14)}</button>
    <button class="icon" data-act="external" title="${t("Abrir no app padrão")}">${icon("external", 14)}</button>
    <button class="icon" data-act="close" title="${t("Voltar aos terminais")}">${icon("x", 14)}</button>`;
}

/**
 * Solta a mídia em exibição. Sem isso o WebView mantém o decoder do vídeo e a
 * imagem decodificada na memória mesmo depois de trocar de aba.
 */
function releaseMedia() {
  const v = mediaEl.querySelector("video");
  if (v) {
    v.pause();
    v.removeAttribute("src");
    v.load(); // força o WebView a liberar o pipeline de vídeo
  }
  mediaEl.replaceChildren();
  delete mediaEl.dataset.src;
  if (mediaBlob) URL.revokeObjectURL(mediaBlob);
  mediaBlob = undefined;
}

/**
 * Mostra a imagem ou o vídeo da aba ativa. Só recria o elemento se o arquivo mudou,
 * para re-renderizações da barra/abas não reiniciarem o vídeo.
 * @param f Arquivo aberto (com `media` definido).
 */
function renderMedia(f: OpenFile) {
  const src = `${convertFileSrc(f.path, "midia")}?v=${f.bust ?? 0}`;
  show("media");
  if (mediaEl.dataset.src === src) return;
  releaseMedia();
  mediaEl.dataset.src = src;
  const done = (info: string) => {
    f.mediaInfo = info;
    if (files[active] === f) renderBar(f);
  };
  const fail = (why = t("Não deu para mostrar este arquivo aqui.")) => {
    if (files[active] !== f || mediaEl.dataset.src !== src) return;
    releaseMedia();
    // Linux: H.264/AAC dependem dos plugins do GStreamer (gst-libav) instalados.
    show("message", `${esc(why)} ${t("Use \"Abrir no app padrão\".")}`);
  };
  if (f.media === "image") {
    const img = new Image();
    img.decoding = "async"; // decodifica fora da thread principal: não trava os terminais
    img.alt = "";
    img.title = t("Clique para alternar entre ajustar e tamanho real");
    img.onload = () => done(`${img.naturalWidth}×${img.naturalHeight}`);
    img.onerror = () => fail();
    img.addEventListener("click", () => mediaEl.classList.toggle("actual"));
    img.src = src;
    mediaEl.append(img);
  } else {
    const v = document.createElement("video");
    Object.assign(v, videoDefaults()); // abre já tocando, mudo
    v.onloadedmetadata = () => done(`${v.videoWidth}×${v.videoHeight} · ${duration(v.duration)}`);
    v.onerror = () => fail();
    mediaEl.append(v);
    if (!videoViaBlob(navigator.userAgent)) v.src = src;
    else void loadVideoBlob(src, v, fail);
  }
  if (!f.siblings) void loadSiblings(f);
}

/**
 * Linux: lê o vídeo pelo midia:// e toca por uma URL `blob:` (o WebKitGTK não toca
 * vídeo de esquema próprio). O arquivo vem inteiro, até o limite do midia.rs (64 MB).
 */
async function loadVideoBlob(src: string, v: HTMLVideoElement, fail: (why?: string) => void) {
  try {
    const r = await fetch(src);
    if (r.status === 413) return fail(t("Vídeo grande demais para o preview (mais de 64 MB)."));
    if (!r.ok) return fail();
    const b = await r.blob();
    // Trocou de arquivo enquanto carregava: descarta.
    if (mediaEl.dataset.src !== src) return;
    mediaBlob = URL.createObjectURL(b);
    v.src = mediaBlob;
  } catch {
    fail();
  }
}

/** Formata segundos como m:ss (ou h:mm:ss). */
function duration(sec: number) {
  if (!Number.isFinite(sec)) return "—";
  const t = Math.round(sec);
  const [h, m, s] = [Math.floor(t / 3600), Math.floor((t % 3600) / 60), t % 60];
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return `${h ? `${h}:` : ""}${mm}:${String(s).padStart(2, "0")}`;
}

/**
 * Carrega as mídias da pasta do arquivo, na ordem da árvore, para as setas.
 * Falha em silêncio: sem a lista, só não aparecem as setas.
 */
async function loadSiblings(f: OpenFile) {
  try {
    f.siblings = mediaSiblings(await api.fsList(f.path.slice(0, f.path.lastIndexOf("/")) || "/"));
  } catch {
    f.siblings = [];
  }
  if (files[active] === f) renderBar(f);
}

/**
 * Troca a mídia da aba ativa pela próxima/anterior da pasta, sem abrir aba nova.
 * Se o destino já está aberto em outra aba, só ativa essa aba.
 * @param delta `1` para a próxima, `-1` para a anterior.
 */
function stepActiveMedia(delta: number) {
  const f = files[active];
  if (!f?.media || !f.siblings) return;
  const next = stepMedia(f.siblings, f.path, delta);
  if (!next) return;
  const open = files.findIndex((x) => x.path === next);
  if (open >= 0) {
    active = open;
  } else {
    const media = mediaOf(next);
    if (!media) return;
    Object.assign(f, { path: next, media, mediaInfo: undefined, bust: 0 });
  }
  void render();
}

function show(which: "editor" | "preview" | "message" | "media", html = "") {
  editorEl.hidden = which !== "editor";
  previewEl.hidden = which !== "preview";
  messageEl.hidden = which !== "message";
  mediaEl.hidden = which !== "media";
  if (which !== "media") releaseMedia();
  if (which === "message") messageEl.innerHTML = html;
}

async function renderPreview(f: OpenFile) {
  const text = f.model?.getValue() ?? f.content?.text ?? "";
  previewEl.innerHTML = `<article class="md fv-md">${DOMPurify.sanitize(marked.parse(text, { async: false, gfm: true }) as string)}</article>`;
  show("preview");
  const m = await monaco();
  previewEl.querySelectorAll<HTMLElement>("pre code[class*='language-']").forEach((el) => {
    el.dataset.lang = /language-(\S+)/.exec(el.className)?.[1] ?? "";
    void m.monaco.editor.colorizeElement(el, { theme: "coliseu" });
  });
}

async function render() {
  const f = files[active];
  if (!f) return;
  renderTabs();
  renderBar(f);
  if (f.media) return renderMedia(f);
  if (f.error) return show("message", esc(f.error));
  if (!f.content) return show("message", `${icon("loader", 14, "spin")} ${t("carregando…")}`);
  if (f.content.binary) return show("message", t("Arquivo binário ({size}). Use \"Abrir no app padrão\".", { size: kb(f.content.size) }));
  if (f.preview && isMarkdown(f.path)) return renderPreview(f);
  const ed = await ensureEditor();
  if (files[active] !== f) return;
  const m = await monaco();
  if (!f.model) {
    f.model = m.monaco.editor.createModel(f.content.text, undefined, m.monaco.Uri.file(f.path));
    f.savedVersion = f.model.getAlternativeVersionId();
    f.model.onDidChangeContent(() => {
      renderTabs();
      if (files[active] === f) renderBar(f);
    });
  }
  if (ed.getModel() !== f.model) {
    const prev = files.find((x) => x.model === ed.getModel());
    if (prev) prev.viewState = ed.saveViewState();
    ed.setModel(f.model);
    if (f.viewState) ed.restoreViewState(f.viewState);
  }
  ed.updateOptions({ readOnly: !editable(f) });
  show("editor");
  if (f.content.truncated) {
    host.toast(t("Mostrando os primeiros 2 MB de {size} (somente leitura).", { size: kb(f.content.size) }));
  }
  ed.focus();
}

async function load(f: OpenFile) {
  f.error = undefined;
  try {
    f.content = await api.fsRead(f.path);
    f.mtime = f.content.mtime;
  } catch (e) {
    f.error = t("Não deu para abrir: {error}", { error: String(e) });
  }
  if (files[active] === f) void render();
}

async function syncFromDisk(f: OpenFile, force = false) {
  if (f.media) return;
  if (!f.content || !f.model || (dirty(f) && !force)) return;
  let fresh: FsContent;
  try {
    fresh = await api.fsRead(f.path);
  } catch {
    return;
  }
  if (!force && fresh.mtime === f.mtime) return;
  f.content = fresh;
  f.mtime = fresh.mtime;
  if (fresh.binary) return void render();
  if (f.model.getValue() !== fresh.text) {
    f.model.pushEditOperations([], [{ range: f.model.getFullModelRange(), text: fresh.text }], () => null);
  }
  f.savedVersion = f.model.getAlternativeVersionId();
  if (files[active] === f) void render();
}

async function save(f: OpenFile, overwrite = false) {
  if (!f.model || !editable(f) || f.saving) return;
  const version = f.model.getAlternativeVersionId();
  f.saving = true;
  renderBar(f);
  try {
    f.mtime = await api.fsWrite(f.path, f.model.getValue(), overwrite ? undefined : f.mtime);
    f.savedVersion = version;
  } catch (e) {
    if (e === "changed-on-disk") {
      f.saving = false;
      const ok = await host.confirm(
        t("<b>{name}</b> mudou no disco depois que você abriu.<br>Sobrescrever com a sua versão?", { name: esc(baseName(f.path)) }),
      );
      if (ok) return save(f, true);
    } else host.toast(t("Não deu para salvar: {error}", { error: String(e) }));
  } finally {
    f.saving = false;
    renderTabs();
    if (files[active] === f) renderBar(f);
  }
}

export function openFile(path: string) {
  let i = files.findIndex((f) => f.path === path);
  if (i < 0) {
    const media = mediaOf(path);
    files.push({ path, preview: isMarkdown(path), savedVersion: 0, mtime: 0, media });
    i = files.length - 1;
    if (!media) void load(files[i]);
  } else void syncFromDisk(files[i]);
  active = i;
  host.show();
  void render();
}

export function viewerHasUnsaved() {
  return files.some(dirty);
}

async function closeTab(i: number) {
  const f = files[i];
  if (dirty(f) && !(await host.confirm(t("Descartar as alterações em <b>{name}</b>?", { name: esc(baseName(f.path)) })))) return;
  if (editor?.getModel() === f.model) editor?.setModel(null);
  f.model?.dispose();
  files.splice(i, 1);
  if (f.media) releaseMedia();
  if (!files.length) {
    active = -1;
    host.hide();
    return;
  }
  if (active >= files.length || active > i) active = Math.max(0, active - 1);
  void render();
}

export function initViewer(h: ViewerHost) {
  host = h;
  root = document.querySelector("#file-view") as HTMLElement;
  root.innerHTML = `<div class="fv-tabs"></div><div class="fv-bar"></div>
    <div class="fv-body"><div class="fv-editor" hidden></div><div class="fv-preview" hidden></div><div class="fv-empty" hidden></div><div class="fv-media" hidden></div></div>`;
  tabsEl = root.querySelector(".fv-tabs")!;
  barEl = root.querySelector(".fv-bar")!;
  editorEl = root.querySelector(".fv-editor")!;
  previewEl = root.querySelector(".fv-preview")!;
  messageEl = root.querySelector(".fv-empty")!;
  mediaEl = root.querySelector(".fv-media")!;
  // Voltou aos terminais com um vídeo tocando: pausa (a posição fica, para quando voltar).
  new MutationObserver(() => {
    if (root.hidden) mediaEl.querySelector("video")?.pause();
  }).observe(root, { attributes: true, attributeFilter: ["hidden"] });

  root.addEventListener("click", async (ev) => {
    const target = ev.target as HTMLElement;
    const btn = target.closest<HTMLElement>("[data-act]");
    const f = files[active];
    if (btn) {
      ev.stopPropagation();
      switch (btn.dataset.act) {
        case "close-tab": return closeTab(Number(btn.dataset.i));
        case "close": return host.hide();
        case "preview": f.preview = true; return render();
        case "source": f.preview = false; return render();
        case "save": return save(f);
        case "media-prev": return stepActiveMedia(-1);
        case "media-next": return stepActiveMedia(1);
        case "reload":
          if (f.media) {
            f.bust = Date.now();
            f.siblings = undefined;
            return void render();
          }
          if (dirty(f) && !(await host.confirm(t("Descartar as alterações e recarregar <b>{name}</b>?", { name: esc(baseName(f.path)) })))) return;
          return syncFromDisk(f, true);
        case "copy": return void api.clipboardWrite(f.path).then(() => host.toast(t("Caminho copiado")));
        case "external": return void api.fsOpen(f.path).catch((e) => host.toast(`${e}`));
      }
      return;
    }
    const tab = target.closest<HTMLElement>(".fv-tab");
    if (tab) {
      active = Number(tab.dataset.i);
      void syncFromDisk(files[active]);
      void render();
    }
  });
  root.addEventListener("auxclick", (ev) => {
    const tab = (ev.target as HTMLElement).closest<HTMLElement>(".fv-tab");
    if (tab && ev.button === 1) void closeTab(Number(tab.dataset.i));
  });
  // Setas navegam entre as mídias da pasta. Com o foco no vídeo, as setas são do player (avançar/voltar).
  window.addEventListener("keydown", (ev) => {
    if (root.hidden || !files[active]?.media || ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
    const t = ev.target as HTMLElement;
    if (t.closest("input, textarea, [contenteditable], video")) return;
    if (ev.key === "ArrowLeft" || ev.key === "ArrowRight") {
      ev.preventDefault();
      stepActiveMedia(ev.key === "ArrowLeft" ? -1 : 1);
    }
  });
  window.addEventListener("focus", () => {
    if (!root.hidden && files[active]) void syncFromDisk(files[active]);
  });
}
