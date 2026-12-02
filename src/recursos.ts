// Recursos opcionais (docs/RECURSOS_SPEC.md): features grandes que se ligam e
// desligam nas Configurações. Cada uma se registra aqui com o que põe na tela
// (item da barra lateral, botões, atalhos, tela própria) e o que faz ao ligar e
// desligar. O main.ts só percorre a lista.
import type { IconName } from "./icons";
import { settings, saveSettings } from "./settings";
import { api, type Config } from "./transport";

/** Navegador do celular (o app pelo acesso remoto): sem as features do PC. */
export const MOBILE = !api.native && (matchMedia("(pointer: coarse)").matches || innerWidth < 820);

export type RecursoId = "janelas" | "arquivos" | "gravar" | "navegador" | "prs" | "chat" | "codex" | "grok" | "docker" | "notas";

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

  /** Começa consultas e escutas (ao abrir o app ou ao ligar). */
  ligar(host: Host): void;
  /** Para tudo e limpa o que mostrou. false = o usuário cancelou. */
  desligar(host: Host): Promise<boolean> | boolean | void;
}

const lista: Recurso[] = [];
const rodando = new Set<RecursoId>();
let host: Host | null = null;

export function registrar(...rs: Recurso[]) {
  lista.push(...rs);
}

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
