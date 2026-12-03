// Modo ao vivo (docs/AO_VIVO_SPEC.md, passo 2): você fala, o Coliseu digita e
// envia no terminal, o Claude responde, o Coliseu fala a resposta e volta a
// ouvir. Por turnos (meio-duplex): o microfone só ouve quando é a sua vez.
// O backend (vivo.rs) cuida do áudio e da transcrição; aqui fica a conversa e a
// janela flutuante (vivo-janela.ts).
import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { confirmar, avisar } from "./dialogos";
import { avisoEspera, limparParaFala, LIMITE_PADRAO } from "./fala";
import { WAITING_LABEL } from "./labels";
import type { Host } from "./recursos";
import { saveSettings, settings, type AreaVisao } from "./settings";
import { api, type TermStatus } from "./transport";
import type { FaseVivo, UiVivo } from "./vivo-tipos";
import { baixarComProgresso, estadoVoz, falar, pararFala } from "./voz-ui";

/** Sem resposta do Claude (não começou a trabalhar) depois de enviar: volta a ouvir. */
const ESPERA_INICIO_MS = 20_000;

interface Sessao {
  tid: string;
  sessionId: string;
  fase: FaseVivo;
  desde: number;
  pausado: boolean;
  passos: string[];
  pensando: boolean;
  voce: string | null;
  falando: string | null;
  espera: string | null;
  erro: string | null;
  /** Visão ligada: a área que vira print a cada fala. */
  visao: AreaVisao | null;
  print: string | null;
}

/** Resposta do `vivo_print` (gravacao.rs). */
type PrintVivo = { caminho: string | null; motivo: "igual" | "sensivel" | "coliseu" | null };

const MOTIVO: Record<string, string> = {
  igual: "tela igual à anterior: sem print novo",
  sensivel: "janela com senha ou token: sem print",
  coliseu: "o Coliseu estava em foco: sem print",
};

export function descreverArea(a: AreaVisao) {
  if (a.modo === "janela") return "Janela em foco";
  return `${a.tela ? "Tela" : "Área"} ${a.w} × ${a.h}`;
}

let s: Sessao | null = null;
let h: Host | null = null;
let escutando = false;
let timerPassos: ReturnType<typeof setInterval> | undefined;
let timerEnvio: ReturnType<typeof setTimeout> | undefined;
let iniciando = false;

/** Terminal no modo ao vivo (a leitura do 🔊 não fala por cima dele). */
export const vivoTerminal = () => s?.tid ?? null;

function nomeDoTerminal(tid: string) {
  const cfg = h?.cfg();
  const t = cfg?.terminals.find((x) => x.id === tid);
  const g = cfg?.groups.find((x) => x.id === t?.groupId);
  return t ? `${t.title}${g ? ` (${g.name})` : ""}` : "terminal";
}

function ui(): UiVivo | null {
  if (!s) return null;
  return {
    tema: settings.ui.theme,
    terminal: nomeDoTerminal(s.tid),
    fase: s.fase,
    desde: s.desde,
    pausado: s.pausado,
    passos: s.passos,
    pensando: s.pensando,
    voce: s.voce,
    falando: s.falando,
    espera: s.espera,
    erro: s.erro,
    visao: s.visao ? descreverArea(s.visao) : null,
    print: s.print,
  };
}

function mostrar() {
  const u = ui();
  if (u) void emitTo("ao-vivo", "vivo-ui", u).catch(() => {});
  h?.render();
}

function fase(f: FaseVivo) {
  if (!s) return;
  if (s.fase !== f) s.desde = Date.now();
  s.fase = f;
  s.erro = null;
  const ouvindo = f === "ouvindo" && !s.pausado;
  void invoke("vivo_ouvir", { on: ouvindo });
  // Passos só com o Claude trabalhando: antes disso o arquivo ainda é do turno anterior.
  if (f === "trabalhando" || f === "esperando") comecarPassos();
  else pararPassos();
  mostrar();
}

function comecarPassos() {
  if (timerPassos || !s) return;
  const ler = async () => {
    if (!s) return;
    const p = await invoke<{ itens: string[]; pensando: boolean }>("claude_passos", { sessionId: s.sessionId }).catch(() => null);
    if (!p || !s) return;
    if (p.itens.join("\n") !== s.passos.join("\n") || p.pensando !== s.pensando) {
      s.passos = p.itens;
      s.pensando = p.pensando;
      mostrar();
    }
  };
  void ler();
  timerPassos = setInterval(() => void ler(), 1500);
}

function pararPassos() {
  clearInterval(timerPassos);
  timerPassos = undefined;
}

// ---------- Ligar e desligar ----------

/** Liga ou desliga no terminal ativo (botão e Ctrl+Alt+Espaço). */
export async function alternarVivo() {
  if (s) encerrar();
  else if (!iniciando) {
    iniciando = true;
    await iniciar().finally(() => (iniciando = false));
  }
}

async function iniciar() {
  if (!h) return;
  const tid = h.activePaneId();
  const c = tid ? h.status()[tid]?.claude : null;
  if (!tid || !c || c.kind !== "claude") {
    h.toast("Abra o Claude neste terminal para usar o modo ao vivo.", 4000);
    return;
  }
  if (!(await baixarOQueFalta())) return;
  try {
    await invoke("vivo_iniciar");
  } catch (e) {
    await avisar(`Não deu para começar o modo ao vivo: ${e}`);
    return;
  }
  s = {
    tid,
    sessionId: c.sessionId,
    fase: "ouvindo",
    desde: Date.now(),
    pausado: false,
    passos: [],
    pensando: false,
    voce: null,
    falando: null,
    espera: null,
    erro: null,
    visao: settings.voz.visaoAoIniciar && settings.voz.visao ? settings.voz.visao : null,
    print: null,
  };
  const j = settings.voz.janela;
  await invoke("vivo_janela", { abrir: true, x: j?.x ?? null, y: j?.y ?? null }).catch(() => {});
  fase(c.status === "busy" ? "trabalhando" : c.status === "waiting" ? "esperando" : "ouvindo");
}

export function encerrar() {
  if (!s) return;
  const tid = s.tid;
  s = null;
  pararPassos();
  clearTimeout(timerEnvio);
  void invoke("vivo_parar");
  void invoke("vivo_janela", { abrir: false });
  pararFala(tid);
  h?.render();
}

/** Motor (versão nova), voz e modelo de fala: pergunta antes de baixar. */
async function baixarOQueFalta(): Promise<boolean> {
  let e;
  try {
    e = await estadoVoz();
  } catch (err) {
    await avisar(`Não deu para ver a voz: ${err}`);
    return false;
  }
  const voz = settings.voz.voz;
  const faltaMotor = !e.motor;
  const faltaVoz = voz !== "sistema" && !e.vozes.some((v) => v.id === voz);
  const faltaOuvido = !e.ouvido;
  if (!faltaMotor && !faltaVoz && !faltaOuvido) return true;
  const itens = [
    faltaOuvido ? "o reconhecimento de fala (Parakeet, ~416 MB)" : "",
    faltaMotor ? `${e.motorVelho ? "a versão nova do " : "o "}motor de voz (~25 MB)` : "",
    faltaVoz ? "a voz (~63 MB)" : "",
  ].filter(Boolean);
  const ok = await confirmar(
    `<b>Baixar o modo ao vivo?</b><br>Para ouvir você, o Coliseu precisa baixar ${itens.join(", ")}. ` +
      `Roda só nesta máquina: o que você fala nunca sai daqui (só o texto vai para o Claude, como quando você digita).`,
    "Baixar",
  );
  if (!ok) return false;
  try {
    await baixarComProgresso("Baixando", [
      ...(faltaMotor ? [{ item: "motor", nome: "motor de voz", fazer: () => invoke("voz_instalar_motor") }] : []),
      ...(faltaVoz ? [{ item: voz, nome: voz, fazer: () => invoke("voz_instalar", { id: voz }) }] : []),
      ...(faltaOuvido ? [{ item: "ouvido", nome: "reconhecimento de fala", fazer: () => invoke("vivo_instalar_modelo") }] : []),
    ]);
  } catch (err) {
    await avisar(`Não deu para baixar: ${err}`);
    return false;
  }
  return true;
}

// ---------- A conversa ----------

/** Visão ligada: tira o print e devolve o que acrescentar ao texto. */
async function comPrint(texto: string): Promise<string> {
  if (!s?.visao) return texto;
  try {
    const p = await invoke<PrintVivo>("vivo_print", { area: s.visao });
    if (!s) return texto;
    s.print = p.caminho ? "print enviado" : MOTIVO[p.motivo ?? ""] ?? null;
    return p.caminho ? `${texto} [print da tela agora: ${p.caminho} — abra se precisar]` : texto;
  } catch (e) {
    if (s) s.print = `sem print: ${e}`;
    return texto;
  }
}

async function enviar(fala: string) {
  if (!s) return;
  const tid = s.tid;
  s.voce = fala;
  s.passos = [];
  s.pensando = false;
  const texto = await comPrint(fala);
  if (!s || s.tid !== tid) return;
  // Como colado (um bloco só), e o Enter depois.
  api.termInput(tid, `\x1b[200~${texto}\x1b[201~`);
  setTimeout(() => api.termInput(tid, "\r"), 150);
  fase("enviado");
  clearTimeout(timerEnvio);
  timerEnvio = setTimeout(() => {
    if (s?.fase === "enviado") fase("ouvindo");
  }, ESPERA_INICIO_MS);
}

async function falarResposta() {
  if (!s) return;
  const tid = s.tid;
  const texto = await invoke<string | null>("claude_ultima_resposta", { sessionId: s.sessionId }).catch(() => null);
  if (!s || s.tid !== tid) return;
  if (!texto) {
    fase("ouvindo");
    return;
  }
  const limpo = limparParaFala(texto, settings.voz.limite || LIMITE_PADRAO);
  s.falando = limpo;
  fase("falando");
  void falar(limpo, tid);
}

function aoStatus(antes: Record<string, TermStatus>, depois: Record<string, TermStatus>) {
  if (!s) return;
  const a = antes[s.tid]?.claude, b = depois[s.tid]?.claude;
  if (!depois[s.tid] || !b) {
    h?.toast("O Claude fechou neste terminal: modo ao vivo encerrado.", 4000);
    encerrar();
    return;
  }
  if (b.sessionId && b.sessionId !== s.sessionId) s.sessionId = b.sessionId; // /clear
  if (b.status === "busy" && a?.status !== "busy") {
    clearTimeout(timerEnvio);
    // Voltou a trabalhar (também se você digitou no terminal): para de ouvir e de falar.
    if (s.fase === "falando") pararFala(s.tid);
    fase("trabalhando");
    return;
  }
  if (b.status === "waiting" && a?.status !== "waiting") {
    const motivo = b.waitingFor ? (WAITING_LABEL[b.waitingFor] ?? b.waitingFor) : null;
    s.espera = motivo;
    fase("esperando");
    void falar(avisoEspera(motivo), s.tid);
    return;
  }
  const parou = b.status === "idle" || b.status === "shell";
  if (parou && (a?.status === "busy" || a?.status === "waiting") && !b.subagents.some((x) => !x.finished)) {
    s.espera = null;
    void falarResposta();
  }
}

function acao(a: string) {
  if (!s) return;
  switch (a) {
    case "pausar":
      s.pausado = !s.pausado;
      fase(s.fase);
      break;
    case "interromper":
      api.termInput(s.tid, "\x1b");
      break;
    case "abrir":
      void invoke("janela_principal", { term: s.tid });
      break;
    case "pular":
      pararFala(s.tid);
      if (s.fase === "falando") {
        s.falando = null;
        fase("ouvindo");
      }
      break;
    case "fechar":
      encerrar();
      break;
    case "visao":
      // Ligada: desliga. Desligada: escolhe a área (painel da gravação).
      if (s.visao) {
        s.visao = null;
        s.print = null;
        mostrar();
      } else escolherArea();
      break;
    case "visao-trocar":
      escolherArea();
      break;
  }
}

function escolherArea() {
  void invoke("gravacao_preparar", { escolher: true }).catch((e) => h?.toast(String(e), 5000));
}

/** Liga as escutas (uma vez, quando o recurso Voz liga). */
export function ligarVivo(host: Host) {
  h = host;
  const parar = host.aoStatus(aoStatus);
  if (!escutando) {
    escutando = true;
    void listen<{ texto: string }>("vivo-frase", (e) => {
      if (!s) return;
      const t = e.payload.texto.trim();
      if (t) void enviar(t);
      else fase("ouvindo");
    });
    void listen<{ fase: string; erro: string | null }>("vivo", (e) => {
      if (!s) return;
      if (e.payload.fase === "entendendo") fase("entendendo");
      else if (e.payload.fase === "erro") {
        s.erro = e.payload.erro ?? "erro";
        mostrar();
        if (/microfone/.test(s.erro)) h?.toast(`Modo ao vivo: ${s.erro}`, 6000);
        else setTimeout(() => s?.erro && fase("ouvindo"), 2500);
      }
    });
    // A voz terminou de falar a resposta: sua vez.
    void listen<{ falando: boolean; term: string | null }>("voz", (e) => {
      if (s && !e.payload.falando && e.payload.term === s.tid && s.fase === "falando") {
        s.falando = null;
        fase("ouvindo");
      }
    });
    void listen<string>("vivo-acao", (e) => acao(e.payload));
    void listen("vivo-pronta", () => mostrar());
    void listen<{ x: number; y: number }>("vivo-posicao", (e) => {
      settings.voz.janela = e.payload;
      saveSettings();
    });
    void listen("vivo-atalho", () => void alternarVivo());
    // Área escolhida no painel (gravar.ts, modo escolher).
    void listen<AreaVisao>("vivo-area", (e) => {
      settings.voz.visao = e.payload;
      saveSettings();
      if (!s) return;
      s.visao = e.payload;
      s.print = null;
      mostrar();
    });
  }
  return () => {
    parar();
    encerrar();
  };
}
