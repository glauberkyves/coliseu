/**
 * Regras puras do preview de imagens e vídeos do visualizador de arquivos.
 * Sem DOM nem Tauri, para poder testar com `node --test`.
 */

/** Tipo de mídia que o visualizador sabe mostrar. */
export type MediaKind = "image" | "video";

// Mesma lista de `mime_for` em src-tauri/src/midia.rs: o protocolo midia:// recusa o resto.
const KINDS: Record<string, MediaKind> = {
  png: "image", jpg: "image", jpeg: "image", gif: "image", webp: "image",
  avif: "image", bmp: "image", ico: "image", svg: "image",
  mp4: "video", m4v: "video", mov: "video", webm: "video", ogv: "video",
};

/**
 * Diz se o arquivo é imagem ou vídeo, pela extensão.
 * @param path Caminho ou nome do arquivo.
 * @returns `"image"`, `"video"` ou `null` (inclusive para dotfiles como `.env`).
 */
export function mediaKind(path: string): MediaKind | null {
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  const dot = name.lastIndexOf(".");
  // dot <= 0: sem extensão ou dotfile (".png" é nome, não extensão, como no Rust).
  if (dot <= 0) return null;
  return KINDS[name.slice(dot + 1)] ?? null;
}

/**
 * Filtra, de uma listagem de pasta, os arquivos que o visualizador mostra como mídia.
 * @param entries Itens da pasta, já na ordem de exibição da árvore.
 * @returns Caminhos dos arquivos de mídia, na mesma ordem.
 */
export function mediaSiblings(entries: { path: string; dir: boolean }[]): string[] {
  return entries.filter((x) => !x.dir && mediaKind(x.path)).map((x) => x.path);
}

/**
 * Próxima (ou anterior) mídia da pasta, para navegar com as setas.
 * @param siblings Caminhos de mídia da pasta (ver {@link mediaSiblings}).
 * @param current Caminho aberto agora.
 * @param delta `1` para a próxima, `-1` para a anterior.
 * @returns O caminho de destino, ou `undefined` nas pontas ou se `current` não está na lista.
 */
export function stepMedia(siblings: string[], current: string, delta: number): string | undefined {
  const i = siblings.indexOf(current);
  if (i < 0) return undefined;
  return siblings[i + delta];
}

/** Atributos iniciais do `<video>` do preview. */
export interface VideoDefaults {
  autoplay: boolean;
  muted: boolean;
  controls: boolean;
  playsInline: boolean;
}

/**
 * Como o vídeo abre no preview: já tocando, sem som (o WebKit só permite autoplay
 * sem gesto do usuário com o vídeo mudo), com os controles para ligar o som.
 * @returns Atributos a aplicar no elemento `<video>`.
 */
export function videoDefaults(): VideoDefaults {
  return { autoplay: true, muted: true, controls: true, playsInline: true };
}

/**
 * O vídeo precisa passar por uma URL `blob:`? No Linux (WebKitGTK) o player não
 * aceita vídeo de um esquema próprio como `midia://` (dá MEDIA_ERR_SRC_NOT_SUPPORTED,
 * mesmo com os codecs instalados); imagem ele aceita. No macOS o `src` direto
 * funciona e tem a vantagem de ler aos pedaços (Range).
 * @param userAgent `navigator.userAgent`.
 */
export function videoViaBlob(userAgent: string): boolean {
  return /Linux/.test(userAgent) && !/Android/.test(userAgent);
}
