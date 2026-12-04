// Diálogos do próprio app. O confirm()/alert() nativo não aparece no app do
// Linux (WebKitGTK): o confirm() devolve "sim" sem perguntar nada.
import { t } from "./i18n";
import { esc } from "./labels";

/** Diálogo com botões (o primeiro é o principal); devolve o índice escolhido ou -1 (Esc). */
export function escolher(html: string, botoes: string[]): Promise<number> {
  return new Promise((resolve) => {
    const root = document.createElement("div");
    const bs = botoes
      .map((b, i) => `<button data-v="${i}" class="${i === 0 ? "primary" : ""}">${esc(b)}</button>`)
      .reverse()
      .join("");
    // Por cima do que estiver aberto (ex.: as Configurações), sem substituir.
    root.innerHTML = `<div class="backdrop over"><div class="modal confirm" tabindex="-1"><p>${html}</p>
      <div class="actions"><span class="spacer"></span>${bs}</div></div></div>`;
    document.body.appendChild(root);
    const m = root.querySelector<HTMLElement>(".modal")!;
    const done = (v: number) => {
      root.remove();
      resolve(v);
    };
    m.querySelectorAll<HTMLElement>("[data-v]").forEach((b) => (b.onclick = () => done(Number(b.dataset.v))));
    m.onkeydown = (e) => {
      if (e.key === "Escape") done(-1);
    };
    m.querySelector<HTMLElement>(".primary")?.focus();
  });
}

/** Pergunta sim/não. `html` já escapado; quebras de linha viram parágrafos. */
export async function confirmar(html: string, ok = t("Confirmar")): Promise<boolean> {
  return (await escolher(html.replace(/\n\n/g, "</p><p>"), [ok, t("Cancelar")])) === 0;
}

/** Aviso com um botão OK (no lugar do alert()). `texto` sem HTML. */
export async function avisar(texto: string): Promise<void> {
  await escolher(esc(texto).replace(/\n/g, "<br>"), ["OK"]);
}
