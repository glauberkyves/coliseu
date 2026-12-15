// Busca aproximada do "Ir para arquivo" (como o Go to File do WebStorm): as letras
// digitadas aparecem em ordem no nome, com bônus para início de palavra e sequências.

export interface Match {
  score: number;
  /** Posições (no texto comparado) das letras encontradas, para destacar. */
  pos: number[];
}

const SEP = /[\/\\._\-\s]/;

function boundary(text: string, i: number): boolean {
  if (i === 0) return true;
  const prev = text[i - 1];
  if (SEP.test(prev)) return true;
  // camelCase: minúscula seguida de maiúscula.
  return prev === prev.toLowerCase() && text[i] !== text[i].toLowerCase();
}

/** Pontua uma tentativa que começa em `start` (índice da primeira letra). */
function attempt(q: string, text: string, lower: string, start: number): Match | null {
  const pos = [start];
  let score = boundary(text, start) ? 8 : 0;
  if (start === 0) score += 6;
  let ti = start + 1;
  for (let qi = 1; qi < q.length; qi++) {
    const c = q[qi];
    // Prefere a próxima letra colada; senão, um início de palavra; senão, a primeira que aparecer.
    let found = -1;
    if (lower[ti] === c) found = ti;
    else {
      let first = -1;
      for (let j = ti; j < lower.length; j++) {
        if (lower[j] !== c) continue;
        if (first < 0) first = j;
        if (boundary(text, j)) {
          found = j;
          break;
        }
      }
      if (found < 0) found = first;
    }
    if (found < 0) return null;
    const prev = pos[pos.length - 1];
    if (found === prev + 1) score += 5;
    else score -= Math.min(3, (found - prev - 1) * 0.2);
    if (boundary(text, found)) score += 6;
    pos.push(found);
    ti = found + 1;
  }
  score += q.length;
  if (pos[pos.length - 1] - pos[0] === q.length - 1 && pos[0] === 0) score += 10; // prefixo exato
  if (q.length === text.length && pos[0] === 0) score += 15; // nome inteiro
  return { score: score - text.length * 0.05, pos };
}

/**
 * Procura `query` (já em minúsculas, sem espaços) em `text`.
 * @returns a melhor combinação, ou null se as letras não aparecem em ordem
 */
export function fuzzy(query: string, text: string): Match | null {
  if (!query) return { score: 0, pos: [] };
  const lower = text.toLowerCase();
  // Corte rápido: todas as letras aparecem em ordem?
  let k = 0;
  for (let i = 0; i < lower.length && k < query.length; i++) if (lower[i] === query[k]) k++;
  if (k < query.length) return null;
  let best: Match | null = null;
  for (let s = lower.indexOf(query[0]); s >= 0; s = lower.indexOf(query[0], s + 1)) {
    const m = attempt(query, text, lower, s);
    if (m && (!best || m.score > best.score)) best = m;
  }
  return best;
}

export interface FileHit {
  /** Onde as letras foram achadas: no nome (`name`) ou no caminho inteiro (`rel`). */
  in: "name" | "rel";
  score: number;
  pos: number[];
}

/**
 * Compara a busca com um arquivo. Sem "/" na busca, o nome vale mais que o caminho;
 * com "/", compara com o caminho inteiro (ex.: `src/ma` acha `src/main.ts`).
 * @param query texto digitado
 * @param rel caminho do arquivo com a pasta do grupo na frente
 */
export function matchFile(query: string, rel: string): FileHit | null {
  const q = query.toLowerCase().replace(/\s+/g, "");
  if (!q) return { in: "name", score: 0, pos: [] };
  const cut = rel.lastIndexOf("/") + 1;
  if (!q.includes("/")) {
    const m = fuzzy(q, rel.slice(cut));
    if (m) return { in: "name", score: m.score + 20, pos: m.pos.map((p) => p + cut) };
  }
  const m = fuzzy(q, rel);
  return m && { in: "rel", score: m.score, pos: m.pos };
}
