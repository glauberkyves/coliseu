/**
 * O que o sync de um grupo do painel Arquivos recarrega e o que descarta do cache.
 * Fica fora de files.ts (que importa o transporte do Tauri) para dar para testar no node.
 *
 * @param roots    pastas raiz do grupo
 * @param expanded pastas abertas no painel (de todos os grupos)
 * @param cached   pastas com listagem em cache (de todos os grupos)
 * @returns `reload`: raízes + subpastas abertas do grupo; `drop`: cache de pastas fechadas do grupo,
 *          que voltam a ser lidas do disco quando forem abertas
 */
export function syncPlan(roots: string[], expanded: Set<string>, cached: Iterable<string>) {
  // Compara com "/" no fim para "/p/a" não pegar a irmã "/p/a-2".
  const inGroup = (p: string) => roots.some((r) => p === r || p.startsWith(r.replace(/\/+$/, "") + "/"));
  const reload = [...new Set([...roots, ...[...expanded].filter(inGroup)])];
  const drop = [...cached].filter((p) => inGroup(p) && !reload.includes(p));
  return { reload, drop };
}

/**
 * Pastas que o painel vigia (docs: src-tauri/src/vigia.rs): as abertas dentro das raízes
 * dos grupos abertos no painel. Fechadas não entram: voltam a ser lidas quando abrirem.
 *
 * @param roots    pastas raiz dos grupos abertos no painel
 * @param expanded pastas abertas no painel (de todos os grupos)
 * @returns lista ordenada, para comparar com a anterior e só avisar o backend quando mudar
 */
export function watchList(roots: string[], expanded: Set<string>) {
  const inside = (p: string) => roots.some((r) => p === r || p.startsWith(r.replace(/\/+$/, "") + "/"));
  return [...expanded].filter(inside).sort();
}
