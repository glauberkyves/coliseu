// Gravar etapas (docs/GRAVACAO_SPEC.md): botão na barra de abas e o atalho
// global Ctrl+Shift+G. Recurso opcional (docs/RECURSOS_SPEC.md).
import { t } from "./i18n";
import { api } from "./transport";
import { icon } from "./icons";
import type { Host, Recurso } from "./recursos";

/** O que a gravação precisa do main.ts além do Host dos recursos. */
export interface GravHost {
  /** O terminal ainda existe? */
  existe(tid: string): boolean;
  /** O terminal está em modo chat? (aí o índice vai para a área de transferência) */
  emChat(tid: string): boolean;
  renderTabs(): void;
}

let h: Host | undefined;
let g: GravHost | undefined;
let grav = { ativa: false, preparando: false, etapas: 0, limite: false };
/** Terminal que recebe o índice: o ativo quando a gravação começou. */
let gravTerm: string | null = null;
let gravOcupado = false;
let escutando = false;

export function initGravacao(gh: GravHost) {
  g = gh;
}

function gravButton() {
  if (!grav.ativa)
    return `<button class="icon ${grav.preparando ? "on" : ""}" data-act="gravar" title="${grav.preparando ? t("Cancelar") : t("Gravar etapas da tela para o Claude (Ctrl+Shift+G)")}">${icon("record", 15)}</button>`;
  const n = `${grav.etapas === 1 ? t("{n} etapa", { n: grav.etapas }) : t("{n} etapas", { n: grav.etapas })}${grav.limite ? t(" (limite)") : ""}`;
  return `<button class="grav-on" data-act="gravar" title="${t("Parar e colar o índice no terminal (Ctrl+Shift+G)")}">${t("● {n} · Parar", { n })}</button>`;
}

async function toggleGravacao() {
  if (gravOcupado) return;
  gravOcupado = true;
  try {
    if (grav.ativa) await pararGravacao();
    else if (grav.preparando) await api.gravacaoCancelar();
    else await prepararGravacao();
  } finally {
    gravOcupado = false;
  }
}

/** Congela as telas e abre o painel; a gravação começa no ● do painel. */
async function prepararGravacao() {
  const id = h?.activePaneId();
  if (!id) return h?.toast(t("Abra um terminal: é nele que o índice das etapas vai ser colado."));
  gravTerm = id;
  try {
    await api.gravacaoPreparar();
  } catch (e) {
    gravTerm = null;
    h?.toast(String(e));
  }
}

async function pararGravacao() {
  let r;
  try {
    r = await api.gravacaoParar();
  } catch (e) {
    grav = { ativa: false, preparando: false, etapas: 0, limite: false };
    g?.renderTabs();
    return h?.toast(String(e));
  }
  grav = { ativa: false, preparando: false, etapas: 0, limite: false };
  g?.renderTabs();
  if (!r.linha) return api.notify(t("Gravação parada"), t("Nada mudou na tela: nenhuma etapa gravada."), undefined, false, false);
  const alvo = gravTerm && g?.existe(gravTerm) ? gravTerm : h?.activePaneId();
  gravTerm = null;
  if (!alvo || g?.emChat(alvo)) {
    // Sem terminal (ou no modo chat): a linha vai para a área de transferência.
    await api.clipboardWrite(r.linha);
    h?.toast(t("{n} etapas gravadas. O texto foi copiado: cole onde quiser.", { n: r.etapas }));
  } else {
    // Colagem (bracketed paste): o texto entra no prompt sem enviar.
    api.termInput(alvo, `\x1b[200~${r.linha}\x1b[201~`);
  }
  api.notify(t("Etapas gravadas"), r.etapas === 1 ? t("{n} etapa. O índice foi colado no terminal: escreva o pedido e envie.", { n: r.etapas }) : t("{n} etapas. O índice foi colado no terminal: escreva o pedido e envie.", { n: r.etapas }), alvo ?? undefined, false, false);
}

/** Só no app do PC, no Linux (a captura é pelo X11). */
const noLinux = () => /Linux/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent);

export const recursoGravar: Recurso = {
  id: "gravar",
  get nome() {
    return t("Gravar etapas");
  },
  get descricao() {
    return t("Grava as etapas que você faz na tela e cola o índice no terminal (Ctrl+Shift+G de qualquer programa).");
  },
  icone: "record",
  disponivel: () => !!api.native && noLinux(),
  botao: { ordem: 10, html: gravButton },
  acao(act) {
    if (act !== "gravar") return false;
    void toggleGravacao();
    return true;
  },
  ligar(host) {
    h = host;
    // O atalho global é registrado pelo backend só com o recurso ligado.
    if (escutando) return;
    escutando = true;
    api.onGravacaoAtalho(() => void toggleGravacao());
    api.onGravacao((e) => {
      // Parou sozinha (30 min): cola o que foi gravado.
      if (e.expirou) {
        if (gravOcupado) return;
        gravOcupado = true;
        void pararGravacao().finally(() => (gravOcupado = false));
        return;
      }
      grav = { ativa: e.ativa, preparando: e.preparando, etapas: e.etapas, limite: e.limite };
      // Painel fechado sem gravar: o terminal escolhido deixa de valer.
      if (!e.ativa && !e.preparando && !e.etapas) gravTerm = null;
      g?.renderTabs();
    });
  },
  async desligar() {
    if (grav.ativa) await pararGravacao();
    else if (grav.preparando) await api.gravacaoCancelar().catch(() => {});
    return true;
  },
};
