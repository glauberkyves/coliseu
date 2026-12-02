// Texto do Claude → texto para ouvir (docs/AO_VIVO_SPEC.md §5). Sem DOM, para
// testar com node --test.

/** Limite padrão de leitura (caracteres). */
export const LIMITE_PADRAO = 600;

const AVISO_CODIGO = "(tem código no terminal)";

/** Só o nome do arquivo de um caminho longo (a/b/c/arquivo.ts → arquivo.ts). */
function nomeDoCaminho(p: string): string {
  const partes = p.split("/").filter(Boolean);
  return partes.length > 2 ? partes[partes.length - 1] : p;
}

/**
 * Limpa o markdown para a voz: código vira um aviso, links e URLs viram "link",
 * caminhos longos viram só o nome do arquivo, tabelas e marcas somem. Acima do
 * `limite`, corta no fim de uma frase e avisa que o resto está no terminal.
 */
export function limparParaFala(md: string, limite = LIMITE_PADRAO): string {
  let t = md.replace(/\r/g, "");
  // Blocos de código (``` ou ~~~), um aviso por bloco seguido.
  t = t.replace(/(^|\n)(```|~~~)[^\n]*\n[\s\S]*?(\n\2[^\n]*|$)/g, `$1${AVISO_CODIGO}\n`);
  t = t.replace(new RegExp(`(${AVISO_CODIGO.replace(/[()]/g, "\\$&")}\\s*)+`, "g"), `${AVISO_CODIGO}\n`);
  // Tabelas: linhas com | viram texto corrido; a de separação some.
  t = t
    .split("\n")
    .filter((l) => !/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(l))
    .map((l) => (/^\s*\|.*\|\s*$/.test(l) ? l.replace(/^\s*\||\|\s*$/g, "").split("|").map((c) => c.trim()).filter(Boolean).join(", ") + "." : l))
    .join("\n");
  // Links [texto](url) → texto; imagens somem.
  t = t.replace(/!\[[^\]]*\]\([^)]*\)/g, "");
  t = t.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  // URLs soltas → "link".
  t = t.replace(/\bhttps?:\/\/[^\s)>\]]+/g, (u) => "link" + (u.match(/[.,;:!?]+$/)?.[0] ?? ""));
  // Código em linha: tira as crases; caminho longo vira o nome do arquivo.
  t = t.replace(/`([^`\n]+)`/g, (_, c: string) => (/^[~.]?\/?[\w.-]+(\/[\w.-]+)+\/?$/.test(c) ? nomeDoCaminho(c) : c));
  // Caminhos soltos (com 2+ barras).
  t = t.replace(/(^|[\s(])((?:~|\.{1,2})?\/?[\w.-]+(?:\/[\w.-]+){2,})(?=$|[\s),.:;])/gm, (_, a: string, p: string) => a + nomeDoCaminho(p));
  // Marcas: títulos, citações, listas, negrito/itálico, réguas.
  t = t.replace(/^\s{0,3}#{1,6}\s+/gm, "");
  t = t.replace(/^\s*>\s?/gm, "");
  t = t.replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, "");
  t = t.replace(/^\s*([-*_])\s*(\1\s*){2,}$/gm, "");
  t = t.replace(/(\*\*|__)(.+?)\1/g, "$2");
  t = t.replace(/(^|[^\w*])[*_]([^*_\n]+)[*_](?=[^\w*]|$)/g, "$1$2");
  t = t.replace(/<[^>\n]+>/g, "");
  // Espaços.
  t = t
    .split("\n")
    .map((l) => l.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
  return cortar(t, limite);
}

/** Corta perto do limite, no fim de uma frase, e avisa. */
function cortar(t: string, limite: number): string {
  if (t.length <= limite) return t;
  const aviso = "O resto está no terminal.";
  const pedaco = t.slice(0, limite);
  // Último fim de frase (. ! ? ou fim de linha) depois da metade do limite.
  let fim = -1;
  for (const m of pedaco.matchAll(/[.!?](?=\s|$)|\n/g)) fim = m.index! + (m[0] === "\n" ? 0 : 1);
  if (fim < limite / 2) {
    // Sem fim de frase bom: corta no último espaço.
    fim = pedaco.lastIndexOf(" ");
    if (fim < limite / 2) fim = limite;
    return `${pedaco.slice(0, fim).trim()}… ${aviso}`;
  }
  return `${pedaco.slice(0, fim).trim()}\n${aviso}`;
}

/** O Claude parou esperando a pessoa (`motivo`: "pedido de permissão", "precisa de resposta"…). */
export function avisoEspera(motivo?: string | null): string {
  return motivo ? `O Claude está esperando você: ${motivo}. Responda no terminal.` : "O Claude está esperando você no terminal.";
}
