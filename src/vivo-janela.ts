// Janela flutuante do modo ao vivo (docs/AO_VIVO_SPEC.md §3). Só desenha o que a
// janela principal manda ("vivo-ui") e devolve os cliques ("vivo-acao"); o nível
// do microfone chega direto do backend ("vivo-nivel") e mexe só na onda e no
// círculo, sem redesenhar.
import "./styles.css";
import "./vivo.css";
import "@fontsource-variable/inter";
import { emit, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { AudioLines, Eye, EyeOff, Hand, Mic, MicOff, Pause, Play, SkipForward, Square, SquareTerminal, TriangleAlert, Sparkles, X, createElement } from "lucide";
import type { UiVivo } from "./vivo-tipos";

const svg = (i: Parameters<typeof createElement>[0], s = 14) => {
  const el = createElement(i);
  el.setAttribute("width", String(s));
  el.setAttribute("height", String(s));
  return el.outerHTML;
};
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Barras da onda do microfone (as mais novas à direita). */
const BARRAS = 34;
let ui: UiVivo | null = null;
let nivel = 0;
const historico: number[] = Array(BARRAS).fill(0);

function tempo(desde: number) {
  const s = Math.max(0, Math.round((Date.now() - desde) / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

type Estado = {
  tom: string;
  orbe: string;
  efeito?: "gira" | "pulsa";
  titulo: string;
  sub: string;
  acao?: [string, string, string];
};

function estado(u: UiVivo): Estado {
  if (u.erro) return { tom: "erro", orbe: svg(TriangleAlert, 18), titulo: "Algo deu errado", sub: esc(u.erro) };
  if (u.pausado && (u.fase === "ouvindo" || u.fase === "entendendo"))
    return { tom: "pausado", orbe: svg(MicOff, 18), titulo: "Microfone pausado", sub: "Toque em ▶ para voltar a ouvir" };
  const cronometro = `<span class="num" data-tempo>${tempo(u.desde)}</span>`;
  switch (u.fase) {
    case "ouvindo":
      return { tom: "ouvindo", orbe: svg(Mic, 18), titulo: "Ouvindo", sub: u.voce ? "Sua vez" : "Pode falar" };
    case "entendendo":
      return { tom: "ouvindo", orbe: svg(Sparkles, 17), efeito: "gira", titulo: "Entendendo", sub: "Transcrevendo o que você disse" };
    case "enviado":
      return { tom: "trabalhando", orbe: svg(Sparkles, 17), efeito: "gira", titulo: "Enviado", sub: `Esperando o Claude começar · ${cronometro}`, acao: ["interromper", svg(Square, 11), "Parar"] };
    case "trabalhando":
      return {
        tom: "trabalhando",
        orbe: svg(Sparkles, 17),
        efeito: "gira",
        titulo: "Claude trabalhando",
        sub: `${u.pensando ? "Pensando" : "Em andamento"} · ${cronometro}`,
        acao: ["interromper", svg(Square, 11), "Parar"],
      };
    case "esperando":
      return {
        tom: "esperando",
        orbe: svg(Hand, 18),
        efeito: "pulsa",
        titulo: "Aguardando você",
        sub: u.espera ? esc(u.espera) : "O Claude precisa de uma resposta no terminal",
        acao: ["abrir", svg(SquareTerminal, 12), "Abrir"],
      };
    case "falando":
      return {
        tom: "falando",
        orbe: `<span class="vv-eq"><b></b><b></b><b></b><b></b></span>`,
        titulo: "Respondendo",
        sub: "Lendo a resposta do Claude",
        acao: ["pular", svg(SkipForward, 12), "Pular"],
      };
  }
}

function meio(u: UiVivo, ouvindo: boolean): string {
  const trabalhando = u.fase === "enviado" || u.fase === "trabalhando" || u.fase === "esperando";
  if (trabalhando && !u.erro) {
    const passos = u.passos.slice(-4);
    if (!passos.length) return "";
    return `<ul class="vv-passos">${passos
      .map((p, i) => `<li class="${i === passos.length - 1 && u.fase !== "esperando" ? "atual" : ""}"><span>${esc(p)}</span></li>`)
      .join("")}</ul>`;
  }
  if (u.fase === "falando" && u.falando) return `<p class="vv-fala">${esc(u.falando)}</p>`;
  if (u.fase === "ouvindo" || u.fase === "entendendo")
    return `<div class="vv-onda ${ouvindo ? "" : "parada"}">${historico.map((v) => `<b style="height:${altura(ouvindo ? v : 0)}px"></b>`).join("")}</div>`;
  return "";
}

const altura = (v: number) => Math.round(4 + Math.pow(Math.min(1, v), 0.7) * 40);

/** Visão: o que o Claude vê a cada fala. */
function linhaVisao(u: UiVivo) {
  if (!u.visao)
    return `<div class="vv-visao"><span class="vv-visao-ic">${svg(EyeOff, 13)}</span><span class="vv-visao-txt">Visão desligada</span>
      <button class="vv-link" data-acao="visao" title="A cada fala, o Claude recebe um print da área que você escolher">Ligar</button></div>`;
  return `<div class="vv-visao on"><span class="vv-visao-ic">${svg(Eye, 13)}</span>
    <span class="vv-visao-txt" title="${esc(u.print ?? "")}">${esc(u.visao)}${u.print ? ` · <i>${esc(u.print)}</i>` : ""}</span>
    <button class="vv-link" data-acao="visao-trocar">Trocar</button>
    <button class="vv-bt mini" data-acao="visao" title="Desligar a visão">${svg(X, 12)}</button></div>`;
}

function desenhar() {
  if (!ui) {
    document.body.innerHTML = `<div class="vv"><div class="vv-top" data-tauri-drag-region><span class="vv-marca">${svg(AudioLines, 13)} Ao vivo</span></div></div>`;
    return;
  }
  document.documentElement.dataset.theme = ui.tema;
  const e = estado(ui);
  const ouvindo = ui.fase === "ouvindo" && !ui.pausado && !ui.erro;
  document.body.innerHTML = `<div class="vv t-${e.tom}" style="--n:${ouvindo ? nivel : 0}">
    <div class="vv-top" data-tauri-drag-region>
      <span class="vv-marca" data-tauri-drag-region><i class="${ouvindo ? "on" : ""}"></i>Ao vivo</span>
      <span class="vv-chip" data-tauri-drag-region title="${esc(ui.terminal)}">${esc(ui.terminal)}</span>
      <span class="vv-esp" data-tauri-drag-region></span>
      <button class="vv-bt" data-acao="pausar" title="${ui.pausado ? "Voltar a ouvir" : "Pausar o microfone"}">${svg(ui.pausado ? Play : Pause, 14)}</button>
      <button class="vv-bt fechar" data-acao="fechar" title="Encerrar o modo ao vivo (Ctrl+Alt+Espaço)">${svg(X, 14)}</button>
    </div>
    <div class="vv-estado">
      <span class="vv-orbe ${e.efeito ?? ""}">${e.orbe}</span>
      <div class="vv-texto"><div class="vv-titulo">${e.titulo}</div><div class="vv-sub">${e.sub}</div></div>
      ${e.acao ? `<button class="vv-acao" data-acao="${e.acao[0]}">${e.acao[1]}${e.acao[2]}</button>` : ""}
    </div>
    <div class="vv-meio">${meio(ui, ouvindo)}</div>
    ${
      ui.voce
        ? `<div class="vv-voce"><em>Você</em><span>${esc(ui.voce)}</span></div>`
        : `<div class="vv-voce dica">Fale e pare ~1 s para enviar</div>`
    }
    ${linhaVisao(ui)}
  </div>`;
}

document.addEventListener("click", (ev) => {
  const a = (ev.target as HTMLElement).closest<HTMLElement>("[data-acao]")?.dataset.acao;
  if (a) void emit("vivo-acao", a);
});

void listen<UiVivo>("vivo-ui", (e) => {
  const antes = ui?.fase;
  ui = e.payload;
  if (ui.fase !== "ouvindo" && antes === "ouvindo") historico.fill(0);
  desenhar();
});
void listen<number>("vivo-nivel", (e) => {
  nivel = nivel * 0.4 + e.payload * 0.6;
  historico.push(e.payload);
  historico.shift();
  document.querySelector<HTMLElement>(".vv")?.style.setProperty("--n", nivel.toFixed(3));
  const barras = document.querySelectorAll<HTMLElement>(".vv-onda b");
  barras.forEach((b, i) => (b.style.height = `${altura(historico[i])}px`));
});
// Cronômetro sem redesenhar tudo.
setInterval(() => {
  const t = document.querySelector<HTMLElement>("[data-tempo]");
  if (t && ui) t.textContent = tempo(ui.desde);
}, 1000);

// Lembra a posição (a janela principal salva nas configurações).
let movido: ReturnType<typeof setTimeout> | undefined;
const janela = getCurrentWindow();
void janela.onMoved(async ({ payload }) => {
  clearTimeout(movido);
  const f = await janela.scaleFactor();
  movido = setTimeout(() => void emit("vivo-posicao", { x: Math.round(payload.x / f), y: Math.round(payload.y / f) }), 400);
});

desenhar();
void emit("vivo-pronta");
