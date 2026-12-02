// Janela flutuante do modo ao vivo (docs/AO_VIVO_SPEC.md §3). Só desenha o que a
// janela principal manda ("vivo-ui") e devolve os cliques ("vivo-acao"); o nível
// do microfone chega direto do backend ("vivo-nivel").
import "./styles.css";
import "./vivo.css";
import "@fontsource-variable/inter";
import { emit, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { AudioLines, Hand, Loader, Mic, Pause, Play, SkipForward, Square, SquareTerminal, Volume2, X, createElement } from "lucide";
import type { UiVivo } from "./vivo-tipos";

const svg = (i: Parameters<typeof createElement>[0], s = 14) => {
  const el = createElement(i);
  el.setAttribute("width", String(s));
  el.setAttribute("height", String(s));
  return el.outerHTML;
};
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

let ui: UiVivo | null = null;
let nivel = 0;

function tempo(desde: number) {
  const s = Math.max(0, Math.round((Date.now() - desde) / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

function linhaEstado(u: UiVivo): { ic: string; txt: string; acao?: [string, string, string] } {
  if (u.erro) return { ic: svg(X), txt: u.erro };
  if (u.pausado && (u.fase === "ouvindo" || u.fase === "entendendo")) return { ic: svg(Pause), txt: "Microfone pausado" };
  switch (u.fase) {
    case "ouvindo":
      return { ic: svg(Mic), txt: "Ouvindo…" };
    case "entendendo":
      return { ic: `<span class="gira">${svg(Loader)}</span>`, txt: "Entendendo…" };
    case "enviado":
    case "trabalhando":
      return {
        ic: `<span class="gira">${svg(Loader)}</span>`,
        txt: `Claude trabalhando · <span data-tempo>${tempo(u.desde)}</span>`,
        acao: ["interromper", svg(Square, 12), "Interromper"],
      };
    case "esperando":
      return { ic: svg(Hand), txt: `Aguardando você${u.espera ? `: ${esc(u.espera)}` : ""}`, acao: ["abrir", svg(SquareTerminal, 12), "Abrir terminal"] };
    case "falando":
      return { ic: svg(Volume2), txt: "Falando", acao: ["pular", svg(SkipForward, 12), "Pular"] };
  }
}

function desenhar() {
  if (!ui) {
    document.body.innerHTML = `<div class="vv"><div class="vv-top" data-tauri-drag-region>${svg(AudioLines)} Ao vivo</div></div>`;
    return;
  }
  document.documentElement.dataset.theme = ui.tema;
  const e = linhaEstado(ui);
  const ouvindo = ui.fase === "ouvindo" && !ui.pausado && !ui.erro;
  const trabalhando = ui.fase === "enviado" || ui.fase === "trabalhando" || ui.fase === "esperando";
  const passos = ui.passos.slice(-4);
  document.body.innerHTML = `<div class="vv ${ui.erro ? "erro" : ""}">
    <div class="vv-top" data-tauri-drag-region>
      <span class="vv-ponto ${ouvindo ? "on" : ""}" data-tauri-drag-region></span>
      <span class="vv-titulo" data-tauri-drag-region>Ao vivo · ${esc(ui.terminal)}</span>
      <button data-acao="pausar" title="${ui.pausado ? "Voltar a ouvir" : "Pausar o microfone"}">${svg(ui.pausado ? Play : Pause, 13)}</button>
      <button data-acao="fechar" title="Encerrar o modo ao vivo (Ctrl+Alt+Espaço)">${svg(X, 13)}</button>
    </div>
    <div class="vv-estado">
      <span class="vv-ic">${e.ic}</span><span class="vv-txt">${e.txt}</span>
      ${e.acao ? `<button class="vv-acao" data-acao="${e.acao[0]}">${e.acao[1]} ${e.acao[2]}</button>` : ""}
    </div>
    ${ouvindo ? `<div class="vv-nivel"><i style="width:${Math.round(nivel * 100)}%"></i></div>` : ""}
    ${
      trabalhando && (passos.length || ui.pensando)
        ? `<ul class="vv-passos">${passos
            .map((p, i) => `<li class="${i === passos.length - 1 && !ui!.pensando ? "atual" : ""}">${i === passos.length - 1 && !ui!.pensando ? "▸" : "✓"} ${esc(p)}</li>`)
            .join("")}${ui.pensando ? `<li class="atual">▸ Pensando…</li>` : ""}</ul>`
        : ui.fase === "falando" && ui.falando
          ? `<p class="vv-fala">${esc(ui.falando)}</p>`
          : `<div class="vv-vazio"></div>`
    }
    <div class="vv-voce">${ui.voce ? `Você: “${esc(ui.voce)}”` : `<span class="vv-dica">Fale com o Claude. ~1 s de silêncio envia.</span>`}</div>
  </div>`;
}

document.addEventListener("click", (ev) => {
  const a = (ev.target as HTMLElement).closest<HTMLElement>("[data-acao]")?.dataset.acao;
  if (a) void emit("vivo-acao", a);
});

void listen<UiVivo>("vivo-ui", (e) => {
  ui = e.payload;
  desenhar();
});
void listen<number>("vivo-nivel", (e) => {
  nivel = nivel * 0.4 + e.payload * 0.6;
  const b = document.querySelector<HTMLElement>(".vv-nivel i");
  if (b) b.style.width = `${Math.round(nivel * 100)}%`;
});
// Tempo do "Claude trabalhando" sem redesenhar tudo.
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
