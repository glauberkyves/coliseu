// Recursos opcionais (docs/RECURSOS_SPEC.md): features grandes que se ligam e
// desligam nas Configurações. Cada uma se registra aqui com o que põe na tela
// (item da barra lateral, botões, atalhos, tela própria) e o que faz ao ligar e
// desligar. O main.ts só percorre a lista.
import type { IconName } from "./icons";
import { settings, saveSettings } from "./settings";
import { api, type Config, type TermStatus } from "./transport";

/** Navegador do celular (o app pelo acesso remoto): sem as features do PC. */
export const MOBILE = !api.native && (matchMedia("(pointer: coarse)").matches || innerWidth < 820);

/** Os internos ("janelas", "prs", "codex"…) e os de plugins (o id do manifest). */
export type RecursoId = string;

/** O pedaço do main.ts que os recursos usam. */
export interface Host {
  cfg(): Config;
  setCfg(c: Config): void;
  activeGroupId(): string | undefined;
  activePaneId(): string | undefined;
  /** Tela atual ("terms" ou a `tela.id` de um recurso). */
  view(): string;
  setView(v: string): void;
  toast(msg: string, ms?: number): void;
  /** Diálogo com botões; devolve o índice escolhido ou -1 (Esc). */
  escolher(html: string, botoes: string[]): Promise<number>;
  /** Redesenha barra lateral, abas e botões. */
  render(): void;
  /** Devolve o foco ao terminal ativo. */
  focar(): void;
  /** Status dos terminais (última leitura, a cada 1,5 s). */
  status(): Record<string, TermStatus>;
  /** Chamado a cada leitura nova do status, com a anterior. Devolve o "parar de ouvir". */
  aoStatus(cb: (antes: Record<string, TermStatus>, depois: Record<string, TermStatus>) => void): () => void;
}

export interface Recurso {
  id: RecursoId;
  nome: string;
  descricao: string;
  icone: IconName;
  /** Logo próprio (SVG) no lugar do ícone, na barra e na aba Recursos. */
  marca?(tamanho: number): string;
  /** Ligado quando o usuário ainda não escolheu (padrão: true). */
  padrao?: boolean;
  /** Existe nesta plataforma? (ex.: gravar só no Linux; o app do celular não tem Janelas) */
  disponivel(): boolean;

  /** Item na barra lateral (abaixo de Pull requests). */
  nav?: { rotulo: string; icone: IconName; titulo: string; extra?(): string; ativo?(): boolean; abrir(): void; visivel?(): boolean };
  /** Botão na barra de abas; `ordem` posiciona entre os fixos (imagem 20, microfone 30, buscar 50, dividir 60/70). */
  botao?: { ordem: number; html(): string };
  /** Clique num `data-act` da barra de abas; true se tratou. */
  acao?(act: string): boolean;
  /** Atalhos: "KeyX" é Ctrl+Shift+X; "Meta+KeyX" é ⌘X. */
  atalhos?: Record<string, () => void>;
  /** Tela própria: o elemento `#<id>-view` fica visível quando ela está aberta. */
  tela?: { id: string; abrir?(): void };
  /** Contas no rodapé (uma entrada por conta logada). */
  rodape?(): EntradaRodape[];
  /** Seção na janela de Contas. */
  contas?: {
    titulo: string;
    /** Desenha os cartões dentro de `el` (chamado de novo a cada mudança). */
    render(el: HTMLElement): void;
    /** Botão ↻ da janela (forcar = ignorar o cache). */
    atualizar?(forcar: boolean): void | Promise<void>;
  };
  /** Veio de um plugin (docs/PLUGINS_SPEC.md): aparece na seção Plugins. */
  plugin?: boolean;

  /** Antes de ligar pela aba Recursos (ex.: confirmar um download). false = continua desligado. */
  antesDeLigar?(host: Host): Promise<boolean> | boolean;
  /** Começa consultas e escutas (ao abrir o app ou ao ligar). */
  ligar(host: Host): void;
  /** Para tudo e limpa o que mostrou. false = o usuário cancelou. */
  desligar(host: Host): Promise<boolean> | boolean | void;
}

export interface EntradaRodape {
  /** SVG do logo (na cor do texto). */
  marca: string;
  /** Dica do logo (padrão: o nome do recurso). */
  titulo?: string;
  nome: string;
  plano?: string | null;
  /** Maior uso (%), para o rodapé recolhido. */
  pico: number | null;
  /** HTML com as barras de uso (rodapé aberto). */
  corpo: string;
}

const lista: Recurso[] = [];
const rodando = new Set<RecursoId>();
let host: Host | null = null;

export function registrar(...rs: Recurso[]) {
  for (const r of rs) {
    if (lista.some((x) => x.id === r.id)) throw new Error(`já existe um recurso "${r.id}"`);
    lista.push(r);
    // Registrado depois da abertura (plugin): liga na hora.
    if (host && ligado(r.id) && r.disponivel()) {
      rodando.add(r.id);
      r.ligar(host);
      host.render();
    }
  }
}

/** Tira um recurso (plugin removido): desliga antes, se estava rodando. */
export async function desregistrar(id: RecursoId) {
  const i = lista.findIndex((x) => x.id === id);
  if (i < 0) return;
  const r = lista[i];
  if (rodando.has(id) && host) {
    await r.desligar(host);
    rodando.delete(id);
    if (r.tela && host.view() === r.tela.id) host.setView("terms");
  }
  lista.splice(i, 1);
  host?.render();
}

/** Já está na lista (registrado)? */
export const registrado = (id: RecursoId) => lista.some((r) => r.id === id);

/** Todos os recursos desta plataforma (para a aba Recursos). */
export const recursos = () => lista.filter((r) => r.disponivel());

/** Ligado nas configurações (sem escolha salva: o padrão do recurso, normalmente ligado). */
export const ligado = (id: RecursoId) => settings.recursos[id] ?? lista.find((r) => r.id === id)?.padrao ?? true;

/** Ligados e disponíveis aqui. */
export const ativos = () => recursos().filter((r) => ligado(r.id));

export const ativo = (id: RecursoId) => ativos().some((r) => r.id === id);

/** Liga os recursos ativos (uma vez, no boot). */
export function iniciarRecursos(h: Host) {
  host = h;
  for (const r of ativos()) {
    rodando.add(r.id);
    r.ligar(h);
  }
}

/** Liga ou desliga pela aba Recursos. false = ficou como estava (cancelado). */
export async function definir(id: RecursoId, on: boolean): Promise<boolean> {
  const r = lista.find((x) => x.id === id);
  if (!r || !host) return false;
  if (!on && rodando.has(id)) {
    if ((await r.desligar(host)) === false) return false;
    rodando.delete(id);
    if (r.tela && host.view() === r.tela.id) host.setView("terms");
  }
  if (on && !rodando.has(id) && r.antesDeLigar && !(await r.antesDeLigar(host))) return false;
  settings.recursos[id] = on;
  saveSettings();
  if (on && !rodando.has(id) && r.disponivel()) {
    rodando.add(id);
    r.ligar(host);
  }
  host.render();
  return true;
}

/** Atalho de algum recurso ativo para este evento (Ctrl+Shift+X ou ⌘X). */
export function atalhoDe(e: KeyboardEvent): (() => void) | undefined {
  const cs = e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey;
  const meta = e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
  if (!cs && !meta) return;
  const chave = meta ? `Meta+${e.code}` : e.code;
  for (const r of ativos()) {
    const f = r.atalhos?.[chave];
    if (f) return f;
  }
}
