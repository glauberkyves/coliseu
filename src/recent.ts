// Histórico dos terminais focados (o mais recente por último): o Ctrl+Tab num grupo
// de uma aba só volta para o terminal usado antes, mesmo que seja de outro grupo.

/**
 * Marca `id` como o terminal mais recente.
 * @param list histórico atual (o mais recente por último)
 * @param id terminal que acabou de ganhar o foco
 * @param max tamanho máximo do histórico; os mais antigos saem primeiro
 * @returns o histórico novo, ou o mesmo array se `id` já era o último
 */
export function touchRecent(list: string[], id: string, max = 50): string[] {
  if (list[list.length - 1] === id) return list;
  return [...list.filter((t) => t !== id), id].slice(-max);
}

/**
 * Terminal usado antes do atual.
 * @param list histórico (o mais recente por último)
 * @param current terminal ativo agora, que não conta
 * @param alive diz se o terminal ainda existe (os fechados são pulados)
 * @returns o id do terminal, ou `undefined` se não há outro aberto no histórico
 */
export function previousTerm(list: string[], current: string | undefined, alive: (id: string) => boolean): string | undefined {
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i] !== current && alive(list[i])) return list[i];
  }
  return undefined;
}
