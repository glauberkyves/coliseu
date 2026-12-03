// Preferências do usuário + tela de Configurações.
import { api, type Group } from "./transport";
import { icon } from "./icons";
import { THEMES, TERM_FONTS, type ThemeId } from "./themes";
import qrcode from "qrcode-generator";
import type { RemoteStatus } from "./transport";
import { esc } from "./labels";
import { checkForUpdate, versionLine } from "./update";
import { ativo, definir, ligado, recursos, type RecursoId } from "./recursos";
import { paginaVoz } from "./voz-ui";
import { cliquePlugins, secaoPlugins } from "./plugins";
import { avisar, confirmar } from "./dialogos";

export interface NotifySettings {
  waiting: boolean;
  done: boolean;
  subagent: boolean;
  longCmd: boolean;
  longCmdSecs: number;
  exited: boolean;
  onlyUnfocused: boolean;
  sound: boolean;
  /** Também envia para os celulares inscritos (Web Push). */
  push: boolean;
  mutedGroups: string[];
}

export interface UiSettings {
  theme: ThemeId;
  termFont: string;
  termFontCustom: string;
  termShell: string;
  termFontSize: number;
  /** Altura da linha do terminal (múltiplo da altura da fonte). */
  termLineHeight: number;
  termCursorBlink: boolean;
  /** Traço mais grosso (peso 500), como o font-thicken do Ghostty. */
  termThicken: boolean;
}

export interface PrEvents {
  newPr: boolean;
  review: boolean;
  ciFail: boolean;
  ciPass: boolean;
  ciPending: boolean;
  comment: boolean;
  waitingMe: boolean;
  closed: boolean;
}

export interface PrSettings {
  orgs: string[];
  logins: string[];
  intervalMin: number;
  /** Interruptor geral das notificações de PR. */
  notify: boolean;
  /** Avisar mesmo com o Coliseu em foco. */
  notifyFocused: boolean;
  events: PrEvents;
}

export interface Settings {
  notify: NotifySettings;
  ui: UiSettings;
  prs: PrSettings;
  /** Primeiros passos já vistos (docs/ONBOARDING_SPEC.md). */
  onboarding: { done: boolean };
  /** Recursos opcionais ligados/desligados (docs/RECURSOS_SPEC.md). Sem valor: ligado. */
  recursos: Partial<Record<RecursoId, boolean>>;
  /** Voz (docs/AO_VIVO_SPEC.md). */
  voz: VozSettings;
}

export interface VozSettings {
  /** Id da voz do Piper ou "sistema" (spd-say). */
  voz: string;
  /** Velocidade por voz (length_scale: maior = mais lenta). */
  velocidade: Record<string, number>;
  /** Ler no máximo (caracteres). */
  limite: number;
  /** Onde a janela do modo ao vivo ficou (sem: canto inferior direito). */
  janela?: { x: number; y: number };
  /** Última área escolhida para a visão do modo ao vivo. */
  visao?: AreaVisao | null;
  /** Ligar a visão (com a última área) ao começar o modo ao vivo. */
  visaoAoIniciar?: boolean;
}

/** Área da visão (igual ao `gravacao::Area` do backend). */
export type AreaVisao = { modo: "janela" } | { modo: "retangulo"; x: number; y: number; w: number; h: number; tela: boolean };

export const DEFAULTS: Settings = {
  notify: {
    waiting: true,
    done: true,
    subagent: false,
    longCmd: false,
    longCmdSecs: 30,
    exited: false,
    onlyUnfocused: true,
    push: true,
    sound: true,
    mutedGroups: [],
  },
  ui: {
    theme: "preto",
    termFont: navigator.userAgent.includes("Mac") ? "menlo" : "ubuntu",
    termFontCustom: "",
    termShell: "",
    termFontSize: 15,
    termLineHeight: 1.1,
    termCursorBlink: true,
    termThicken: false,
  },
  onboarding: { done: false },
  recursos: {},
  voz: { voz: "pt_BR-faber-medium", velocidade: { "pt_BR-faber-medium": 1.25 }, limite: 600 },
  prs: {
    // Vazios: a conta logada no `gh`, em todas as organizações.
    orgs: [],
    logins: [],
    intervalMin: 5,
    notify: true,
    notifyFocused: false,
    events: {
      newPr: true,
      review: true,
      ciFail: true,
      ciPass: true,
      ciPending: false,
      comment: true,
      waitingMe: true,
      closed: true,
    },
  },
};

export let settings: Settings = structuredClone(DEFAULTS);

export function loadSettings(raw: unknown) {
  const r = (raw ?? {}) as Partial<Settings> & { prs?: { enabled?: boolean }; ui?: { showCodex?: boolean } };
  const recursos: Settings["recursos"] = { ...(r.recursos ?? {}) };
  // Antes dos recursos: "Acompanhar minhas PRs" e "Mostrar o Codex no rodapé".
  if (recursos.prs === undefined && r.prs?.enabled === false) recursos.prs = false;
  if (recursos.codex === undefined && r.ui?.showCodex === false) recursos.codex = false;
  settings = {
    recursos,
    notify: { ...DEFAULTS.notify, ...(r.notify ?? {}) },
    ui: { ...DEFAULTS.ui, ...(r.ui ?? {}) },
    onboarding: { ...DEFAULTS.onboarding, ...(r.onboarding ?? {}) },
    voz: { ...DEFAULTS.voz, ...(r.voz ?? {}), velocidade: { ...DEFAULTS.voz.velocidade, ...(r.voz?.velocidade ?? {}) } },
    prs: { ...DEFAULTS.prs, ...(r.prs ?? {}), events: { ...DEFAULTS.prs.events, ...(r.prs?.events ?? {}) } },
  };
}

export function saveSettings() {
  api.settingsSave(settings);
}
const save = saveSettings;

type BoolKey = { [K in keyof NotifySettings]: NotifySettings[K] extends boolean ? K : never }[keyof NotifySettings];

const EVENTS: [BoolKey, string, string][] = [
  ["waiting", "Aguardando você", "O Claude ou o Codex pediu permissão ou fez uma pergunta."],
  ["done", "Agente concluiu", "O Claude ou o Codex terminou de processar."],
  ["subagent", "Subagent concluído", "Um subagent terminou o trabalho."],
  ["longCmd", "Comando longo terminou", "Build, testes, deploy… que rodaram por muito tempo."],
  ["exited", "Terminal encerrado", "O shell de um terminal fechou."],
];

const PR_EVENTS: [keyof PrEvents, string, string][] = [
  ["newPr", "PR nova", "Uma PR sua foi aberta."],
  ["review", "Review mudou", "Aprovada ou mudanças pedidas."],
  ["ciFail", "CI falhou", "Algum check falhou."],
  ["ciPass", "CI passou", "Todos os checks passaram."],
  ["ciPending", "CI começou a rodar", "Checks em execução (avisa bastante)."],
  ["comment", "Comentário ou review novo", "De outra pessoa (os seus e os de bots não contam)."],
  ["waitingMe", "Passou a aguardar você", "A vez de agir na PR é sua."],
  ["closed", "Mesclada ou fechada", "A PR saiu da lista."],
];

const toggle = (key: string, label: string, desc: string, on: boolean) => `
  <label class="row toggle">
    <span class="tl"><b>${esc(label)}</b><small>${esc(desc)}</small></span>
    <input type="checkbox" data-key="${key}" ${on ? "checked" : ""} />
    <span class="sw"></span>
  </label>`;

type Tab = "look" | "notify" | "recursos" | "prs" | "browser" | "voz" | "remote";
let lastTab: Tab = "look";

export function openSettings(groups: Group[], onClose: () => void, onChange: () => void = () => {}) {
  const root = document.querySelector<HTMLElement>("#modal-root")!;
  const n = settings.notify;
  const ui = settings.ui;

  const pages = (): Record<Tab, string> => ({
    look: `
      <h3>Aparência</h3>
      <div class="field">
        <div class="label">Tema</div>
        <div class="themes">
          ${THEMES.map(
            (t) => `<button class="theme-card ${ui.theme === t.id ? "on" : ""}" data-theme-pick="${t.id}">
              <span class="swatch sw-${t.id}"><i></i><i></i><i></i></span>
              <b>${esc(t.label)}</b><small>${esc(t.desc)}</small></button>`,
          ).join("")}
        </div>
      </div>
      <div class="field two">
        <label><span class="label">Fonte do terminal</span>
          <select data-key="ui:termFont">${TERM_FONTS.map(
            (f) => `<option value="${f.id}" ${ui.termFont === f.id ? "selected" : ""}>${esc(f.label)}</option>`,
          ).join("")}</select></label>
        <label><span class="label">Tamanho</span>
          <input type="number" min="9" max="28" step="1" data-key="ui:termFontSize" value="${ui.termFontSize}" /></label>
      </div>
      <div class="field" id="font-custom" ${ui.termFont === "custom" ? "" : "hidden"}>
        <label><span class="label">Nome da fonte</span>
          <input type="text" data-key="ui:termFontCustom" value="${esc(ui.termFontCustom)}" placeholder="ex.: Fira Code, Hack Nerd Font" spellcheck="false" /></label>
        <p class="hint">A fonte precisa estar instalada no sistema. Se não existir, o terminal usa a fonte padrão.</p>
      </div>
      ${api.native ? `<div class="field">
        <label><span class="label">Shell dos terminais</span>
          <select data-key="ui:termShell" id="term-shell"><option value="">Padrão do sistema</option></select></label>
        <p class="hint">Vale para os terminais novos. Os abertos continuam no shell em que nasceram.</p>
      </div>` : ""}
      <div class="field two">
        <label><span class="label">Altura da linha</span>
          <input type="number" min="1" max="2" step="0.01" data-key="ui:termLineHeight" value="${ui.termLineHeight}" /></label>
      </div>
      <div class="group-box">
        ${toggle("ui:termThicken", "Traço mais grosso", "Letras um pouco mais pesadas, como o font-thicken do Ghostty.", ui.termThicken)}
        ${toggle("ui:termCursorBlink", "Cursor piscando", "Desligado, o cursor fica fixo.", ui.termCursorBlink)}
      </div>
      ${api.native ? `<div class="field"><div class="label">Primeiros passos</div>
        <p class="hint" style="margin:0 0 8px">Ferramentas, conta, grupos, GitHub, navegador, celular e avisos, um passo de cada vez.</p>
        <button class="btn" data-act="onboarding" style="align-self:flex-start">Refazer os primeiros passos</button></div>
      <div class="field"><div class="label">Versão</div>
        <p class="hint" style="margin:0 0 8px" data-version>${esc(versionLine())}</p>
        <button class="btn" data-act="update-check" style="align-self:flex-start">Procurar atualização</button></div>` : ""}`,
    notify: `
      <h3>Notificações</h3>
      <div class="group-box">
        ${EVENTS.map(([k, l, d]) => toggle(k, l, d, n[k])).join("")}
        <label class="row inline ${n.longCmd ? "" : "off"}" id="long-secs">
          <span class="tl"><small>Considerar “longo” a partir de</small></span>
          <input type="number" min="5" max="3600" step="5" data-key="longCmdSecs" value="${n.longCmdSecs}" /><small>s</small>
        </label>
      </div>
      <div class="group-box">
        ${toggle("onlyUnfocused", "Só com o Coliseu em segundo plano", "Com a janela em foco, nenhuma notificação aparece.", n.onlyUnfocused)}
        ${toggle("sound", "Som", "Toca o som de mensagem do sistema.", n.sound)}
      </div>
      <div class="field">
        <div class="label">Grupos notificados</div>
        <div class="groups-mute">
          ${groups
            .map(
              (g) => `<label class="chip" style="--c:${g.color}">
                <input type="checkbox" data-group="${esc(g.id)}" ${n.mutedGroups.includes(g.id) ? "" : "checked"} />
                <span>${esc(g.name)}</span></label>`,
            )
            .join("")}
        </div>
      </div>
      <div class="group-box">
        ${toggle("push", "Enviar também para o celular", "Os mesmos avisos chegam no celular, mesmo com o app fechado. Ative no próprio celular: home do app → Receber notificações.", n.push)}
        <div id="push-devices" class="push-devices"><small>Carregando aparelhos…</small></div>
      </div>
      <button class="btn" data-act="test">${icon("bell", 14)} Testar notificação</button>`,
    recursos: `
      <h3>Recursos</h3>
      <p class="hint" style="margin:0 0 8px">Ligue só o que você usa. Desligado, o recurso some da tela, solta o atalho e para de consultar em segundo plano.</p>
      <div class="group-box">
        ${recursos()
          .filter((r) => !r.plugin)
          .map((r) => `<label class="row toggle rec-row">
            <span class="rec-ic">${r.marca ? r.marca(16) : icon(r.icone, 16)}</span>
            <span class="tl"><b>${esc(r.nome)}</b><small>${esc(r.descricao)}</small></span>
            <input type="checkbox" data-recurso="${r.id}" ${ligado(r.id) ? "checked" : ""} />
            <span class="sw"></span>
          </label>`)
          .join("")}
      </div>
      ${secaoPlugins()}
      <p class="hint">Dica: arraste a borda direita da sidebar para mudar a largura; duplo clique volta ao padrão.</p>`,
    prs: `
      <h3>Pull requests</h3>
      <div class="group-box">
      </div>
      <div class="field">
        <div class="label">Notificações</div>
        <div class="group-box">
          ${toggle("prs:notify", "Notificar mudanças nas PRs", "Interruptor geral — os itens abaixo escolhem o quê.", settings.prs.notify)}
        </div>
        <div class="group-box ${settings.prs.notify ? "" : "off"}" id="pr-events">
          ${PR_EVENTS.map(([k, l, d]) => toggle(`prev:${k}`, l, d, settings.prs.events[k])).join("")}
        </div>
        <div class="group-box ${settings.prs.notify ? "" : "off"}" id="pr-events-2">
          ${toggle("prs:notifyFocused", "Avisar mesmo com o Coliseu em foco", "Por padrão segue a regra geral (só em segundo plano).", settings.prs.notifyFocused)}
        </div>
      </div>
      <div class="field"><div class="label">Conta do GitHub</div><p class="hint" id="gh-who">Verificando o <code>gh</code>…</p></div>
      <label><span class="label">Organizações (opcional, separadas por vírgula)</span>
        <input data-key="prs:orgs" value="${esc(settings.prs.orgs.join(", "))}" placeholder="vazio = todas" /></label>
      <label><span class="label">Logins (opcional, separados por vírgula)</span>
        <input data-key="prs:logins" value="${esc(settings.prs.logins.join(", "))}" placeholder="vazio = a conta logada no gh" /></label>
      <label style="width: 220px"><span class="label">Atualizar a cada (minutos)</span>
        <input type="number" min="1" max="120" data-key="prs:intervalMin" value="${settings.prs.intervalMin}" /></label>
      <p class="hint">Usa o <code>gh</code> CLI com a conta logada nele. Busca as suas PRs abertas; com organizações, só nelas. Mais de uma conta do GitHub? Informe os logins.</p>`,
    browser: `
      <h3>Navegador</h3>
      <p class="hint" style="margin:0">O Claude usa o seu Chrome (o de sempre, logado) para testar fluxos, preencher e investigar o console e a rede. O caminho principal é o <b>Chrome DevTools</b>, que funciona com qualquer conta do Claude.</p>
      <div id="nav-box"><div class="hint">verificando…</div></div>`,
    voz: `<div id="voz-box"><div class="hint">carregando…</div></div>`,
    remote: `
      <h3>Acesso remoto</h3>
      <p class="hint" style="margin:0">Abra o Coliseu no navegador do celular pela sua rede Tailscale: mesma sidebar, mesmos terminais.</p>
      <div id="remote-box"><div class="hint">carregando…</div></div>`,
  });

  // As abas de um recurso somem com ele desligado (liga de novo na aba Recursos).
  const nav = (): [Tab, string, Parameters<typeof icon>[0]][] => [
    ["look", "Aparência", "palette"],
    ["recursos", "Recursos", "blocks"],
    ["notify", "Notificações", "bell"],
    ...(ligado("prs") ? ([["prs", "Pull requests", "pr"]] as [Tab, string, Parameters<typeof icon>[0]][]) : []),
    ...(api.native && ligado("navegador") ? ([["browser", "Navegador", "globe"]] as [Tab, string, Parameters<typeof icon>[0]][]) : []),
    ...(api.native && ativo("voz") ? ([["voz", "Voz", "volume"]] as [Tab, string, Parameters<typeof icon>[0]][]) : []),
    ...(api.native ? ([["remote", "Acesso remoto", "phone"]] as [Tab, string, Parameters<typeof icon>[0]][]) : []),
  ];
  if (!nav().some(([id]) => id === lastTab)) lastTab = "look";
  const navHtml = () =>
    nav().map(([id, label, ic]) => `<button data-tab="${id}" class="${lastTab === id ? "on" : ""}">${icon(ic, 15)}<span>${label}</span></button>`).join("");

  root.innerHTML = `<div class="backdrop"><div class="modal settings" tabindex="-1">
    <nav class="snav">
      <div class="snav-title">Configurações</div>
      <div class="snav-tabs">${navHtml()}</div>
    </nav>
    <div class="spage">
      <button class="icon-btn close" data-act="close" title="Fechar (Esc)">${icon("x", 16)}</button>
      <div class="spage-body">${pages()[lastTab]}</div>
    </div>
  </div></div>`;

  const m = root.querySelector<HTMLElement>(".modal")!;
  const body = m.querySelector<HTMLElement>(".spage-body")!;
  const close = () => {
    pararNavegador();
    root.innerHTML = "";
    onClose();
  };

  // Salva e aplica a cada mudança.
  m.addEventListener("change", (e) => {
    const el = e.target as HTMLInputElement;
    // Recurso: liga/desliga (salva sozinho; pode ser cancelado num diálogo).
    if (el.dataset.recurso) {
      void definir(el.dataset.recurso as RecursoId, el.checked).then((ok) => {
        if (!ok) el.checked = !el.checked;
        m.querySelector(".snav-tabs")!.innerHTML = navHtml();
        onChange();
      });
      return;
    }
    const key = el.dataset.key;
    if (el.dataset.group) {
      const id = el.dataset.group;
      n.mutedGroups = el.checked ? n.mutedGroups.filter((g) => g !== id) : [...new Set([...n.mutedGroups, id])];
    } else if (key === "longCmdSecs") {
      n.longCmdSecs = Math.max(5, Number(el.value) || DEFAULTS.notify.longCmdSecs);
    } else if (key === "ui:termFontSize") {
      ui.termFontSize = Math.min(28, Math.max(9, Number(el.value) || DEFAULTS.ui.termFontSize));
    } else if (key === "ui:termLineHeight") {
      ui.termLineHeight = Math.min(2, Math.max(1, Number(el.value) || DEFAULTS.ui.termLineHeight));
    } else if (key === "ui:termFont") {
      ui.termFont = el.value;
      m.querySelector<HTMLElement>("#font-custom")?.toggleAttribute("hidden", el.value !== "custom");
    } else if (key === "ui:termFontCustom") {
      ui.termFontCustom = el.value.trim();
    } else if (key === "ui:termShell") {
      ui.termShell = el.value;
    } else if (key === "prs:orgs" || key === "prs:logins") {
      const list = el.value.split(",").map((x) => x.trim()).filter(Boolean);
      if (key === "prs:orgs") settings.prs.orgs = list;
      else settings.prs.logins = list;
    } else if (key === "prs:intervalMin") {
      settings.prs.intervalMin = Math.min(120, Math.max(1, Number(el.value) || DEFAULTS.prs.intervalMin));
    } else if (key === "prs:notify" || key === "prs:notifyFocused") {
      settings.prs[key.slice(4) as "notify" | "notifyFocused"] = el.checked;
      m.querySelectorAll("#pr-events, #pr-events-2").forEach((b) => b.classList.toggle("off", !settings.prs.notify));
    } else if (key?.startsWith("prev:")) {
      settings.prs.events[key.slice(5) as keyof PrEvents] = el.checked;
    } else if (key?.startsWith("ui:")) {
      (ui as unknown as Record<string, boolean>)[key.slice(3)] = el.checked;
    } else if (key) {
      (n as unknown as Record<string, boolean>)[key] = el.checked;
    }
    m.querySelector("#long-secs")?.classList.toggle("off", !n.longCmd);
    save();
    onChange();
  });
  m.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    if (t.closest("[data-plug]")) {
      void cliquePlugins(t, () => {
        if (lastTab !== "recursos") return;
        body.innerHTML = pages().recursos;
        m.querySelector(".snav-tabs")!.innerHTML = navHtml();
        onChange();
      });
      return;
    }
    const tab = t.closest<HTMLElement>("[data-tab]")?.dataset.tab as Tab | undefined;
    if (tab) {
      lastTab = tab;
      pararNavegador();
      body.innerHTML = pages()[tab];
      if (tab === "browser") void loadNavegador(m);
      if (tab === "voz")
        void paginaVoz(m.querySelector<HTMLElement>("#voz-box")!, () => {
          lastTab = "recursos";
          body.innerHTML = pages().recursos;
          m.querySelector(".snav-tabs")!.innerHTML = navHtml();
          onChange();
        });
      if (tab === "look") void loadShells(m);
      if (tab === "remote") void loadRemote(m);
      if (tab === "notify") void loadPushDevices(m);
      if (tab === "prs") void loadGhUser(m);
      m.querySelectorAll(".snav [data-tab]").forEach((b) => b.classList.toggle("on", (b as HTMLElement).dataset.tab === tab));
      return;
    }
    const pick = t.closest<HTMLElement>("[data-theme-pick]")?.dataset.themePick as ThemeId | undefined;
    if (pick) {
      ui.theme = pick;
      m.querySelectorAll(".theme-card").forEach((c) => c.classList.toggle("on", (c as HTMLElement).dataset.themePick === pick));
      save();
      onChange();
      return;
    }
    const act = t.closest<HTMLElement>("[data-act]")?.dataset.act;
    if (act === "close") close();
    if (act === "update-check") {
      const b = t.closest<HTMLButtonElement>("[data-act]")!;
      const hint = m.querySelector<HTMLElement>("[data-version]");
      b.disabled = true;
      b.textContent = "Procurando…";
      void checkForUpdate(true).then((i) => {
        b.disabled = false;
        b.textContent = "Procurar atualização";
        if (!hint) return;
        if (!i) hint.textContent = "Não deu para conferir agora.";
        else if (i.latest) hint.textContent = `${versionLine()} Há versão nova (veja o aviso no canto).`;
        else hint.textContent = i.supported ? `${versionLine()} Você está na versão mais recente.` : versionLine();
      });
    }
    if (act === "nav-check") void loadNavegador(m);
    if (act === "nav-depuracao") void api.navegadorAbrirDepuracao().catch((err) => navErro(m, String(err)));
    if (act === "nav-copiar") void api.clipboardWrite(t.closest<HTMLElement>("[data-cmd]")!.dataset.cmd!);
    if (act === "nav-baixar") api.openUrl("https://www.google.com/chrome/");
    if (act === "nav-regra") {
      const on = t.closest<HTMLElement>("[data-act]")!.dataset.on === "1";
      void api
        .navegadorRegra(on)
        .then(() => loadNavegador(m))
        .catch((err) => navErro(m, String(err)));
    }
    if (act === "nav-mcp") {
      const b = t.closest<HTMLButtonElement>("[data-act]")!;
      b.disabled = true;
      b.textContent = "Ligando…";
      void api
        .navegadorMcpAdd()
        .then(() => loadNavegador(m))
        .catch((err) => {
          navErro(m, String(err));
          b.disabled = false;
          b.textContent = "Ligar";
        });
    }
    if (act === "onboarding") {
      close();
      window.dispatchEvent(new Event("coliseu:onboarding"));
    }
    // Teste: desktop e, se ligado, também os celulares (mesmo com a janela em foco).
    if (act === "test") api.notify("Coliseu", "Notificações funcionando ✔", undefined, n.sound, n.push);
    const dev = t.closest<HTMLElement>("[data-push]");
    if (dev) void pushDeviceAction(m, dev.dataset.push!, dev.dataset.endpoint!);
  });
  m.onkeydown = (e) => {
    if (e.key === "Escape") close();
  };
  root.querySelector<HTMLElement>(".backdrop")!.addEventListener("mousedown", (e) => {
    if (e.target === e.currentTarget) close();
  });
  if (lastTab === "remote") void loadRemote(m);
  if (lastTab === "notify") void loadPushDevices(m);
  if (lastTab === "prs") void loadGhUser(m);
  if (lastTab === "browser") void loadNavegador(m);
  if (lastTab === "look") void loadShells(m);
  m.focus();
}

// ---------- Celulares inscritos (Web Push) ----------

async function loadPushDevices(m: HTMLElement) {
  const box = m.querySelector<HTMLElement>("#push-devices");
  if (!box) return;
  try {
    const list = await api.pushDevices();
    box.innerHTML = list.length
      ? list
          .map(
            (d) => `<div class="push-dev"><span>${icon("phone", 14)} ${esc(d.label)} <small>desde ${new Date(d.createdAt).toLocaleDateString("pt-BR")}</small></span>
              <span><button class="btn sm" data-push="test" data-endpoint="${esc(d.endpoint)}">Testar</button>
              <button class="btn sm danger" data-push="remove" data-endpoint="${esc(d.endpoint)}">Remover</button></span></div>`,
          )
          .join("")
      : `<small>Nenhum celular inscrito ainda.</small>`;
  } catch (e) {
    box.innerHTML = `<small>Não deu para listar os aparelhos: ${esc(String(e))}</small>`;
  }
}

async function pushDeviceAction(m: HTMLElement, act: string, endpoint: string) {
  try {
    if (act === "test") await api.pushTest(endpoint);
    if (act === "remove") await api.pushUnsubscribe(endpoint);
  } catch (e) {
    void avisar(String(e));
  }
  void loadPushDevices(m);
}

/** "Conectado como @login" (conta do `gh`) nas configurações de PRs. */
async function loadShells(m: HTMLElement) {
  const sel = m.querySelector<HTMLSelectElement>("#term-shell");
  if (!sel || !api.shellsList) return;
  const list = await api.shellsList().catch(() => [] as string[]);
  const cur = settings.ui.termShell;
  const opts = cur && !list.includes(cur) ? [...list, cur] : list;
  sel.innerHTML = `<option value="">Padrão do sistema</option>${opts
    .map((s) => `<option value="${esc(s)}" ${s === cur ? "selected" : ""}>${esc(s.split("/").pop() ?? s)} (${esc(s)})</option>`)
    .join("")}`;
}

async function loadGhUser(m: HTMLElement) {
  const who = await api.prsWhoami().catch(() => null);
  const el = m.querySelector("#gh-who");
  if (!el) return;
  el.innerHTML = who
    ? `Conectado como <b>@${esc(who)}</b> (a conta logada no <code>gh</code>).`
    : `O <code>gh</code> não está instalado ou não tem login. Rode <code>gh auth login</code> no terminal, ou informe seus logins abaixo.`;
}

// ---------- Navegador (docs/NAVEGADOR_SPEC.md) ----------

let navTimer = 0;

function pararNavegador() {
  window.clearInterval(navTimer);
  navTimer = 0;
}

function navErro(m: HTMLElement, msg: string) {
  const el = m.querySelector<HTMLElement>("#nav-erro");
  if (el) el.textContent = msg;
}

const navItem = (ok: boolean, titulo: string, detalhe: string, acao = "") => `
  <div class="navc-item ${ok ? "ok" : ""}">
    <span class="navc-ic">${ok ? icon("check", 14) : "○"}</span>
    <div class="navc-txt"><b>${titulo}</b><small>${detalhe}</small></div>
    ${ok ? "" : acao}
  </div>`;

async function loadNavegador(m: HTMLElement) {
  const c = await api.navegadorCheck().catch(() => null);
  const box = m.querySelector<HTMLElement>("#nav-box");
  if (!box) return;
  if (!c) {
    box.innerHTML = `<p class="hint">Não deu para verificar agora.</p>`;
    return;
  }
  const atualizar = "sudo apt install --only-upgrade google-chrome-stable";
  const copiar = (cmd: string) =>
    `<span class="navc-cmd" data-cmd="${esc(cmd)}"><code>${esc(cmd)}</code><button class="btn sm" data-act="nav-copiar">Copiar</button></span>`;
  const pronto = c.versaoOk && c.depuracao && c.mcp && c.mcpAuto && c.node;
  box.innerHTML = `
    <div class="field">
      <div class="label">Chrome DevTools ${pronto ? `<span class="rs on">${icon("check", 13)} Pronto</span>` : ""}</div>
      <div class="group-box navc-list">
        ${navItem(
          c.versaoOk,
          "Chrome 144 ou mais novo",
          c.versao ? esc(c.versao) : "Chrome não encontrado.",
          c.chrome ? copiar(atualizar) : `<button class="btn sm" data-act="nav-baixar">Baixar o Chrome</button>`,
        )}
        ${navItem(
          c.depuracao,
          "Depuração remota ligada",
          c.aberto ? "No Chrome, ligue <b>Allow remote debugging</b>. É o que deixa o Claude usar o Chrome já aberto." : "Abra o Chrome primeiro.",
          c.aberto ? `<button class="btn sm" data-act="nav-depuracao">Abrir no Chrome</button>` : "",
        )}
        ${navItem(c.node, "Node.js", c.node ? "Encontrado." : "Necessário para rodar o DevTools (npx). Veja os Primeiros passos.")}
        ${navItem(
          c.mcp && c.mcpAuto,
          "Ligado no Claude Code",
          c.mcp && !c.mcpAuto
            ? "Está sem <code>--autoConnect</code>: o Claude abre um Chrome separado, sem os seus logins."
            : "Vale para todas as contas do Claude. As sessões novas já enxergam.",
          c.mcp ? copiar(c.comando) : `<button class="btn sm primary" data-act="nav-mcp">Ligar</button>`,
        )}
      </div>
      <p class="hint" id="nav-erro"></p>
      <button class="btn" data-act="nav-check" style="align-self:flex-start">Verificar de novo</button>
    </div>
    <div class="field">
      <div class="label">Extensão Claude in Chrome (opcional)</div>
      <p class="hint" style="margin:0">${c.extensao ? (c.conector ? "Instalada e ligada ao Claude Code." : "Instalada. Rode <code>/chrome</code> num <code>claude</code> para ligar.") : "Não instalada. O DevTools já faz o mesmo."}
        Ela só conecta quando está logada na <b>mesma conta</b> do <code>claude</code> do terminal.</p>
      <p class="hint navc-hint" style="margin:0">Quando o Claude está mexendo no navegador, o terminal mostra <span class="nav-on via-devtools">${icon("globe", 12)}</span> (DevTools) ou <span class="nav-on via-extensao">${icon("globe", 12)}</span> (extensão).</p>
    </div>
    <div class="field">
      <div class="label">Se um caminho falhar, tentar o outro ${c.regra ? `<span class="rs on">${icon("check", 13)} Ativo</span>` : ""}</div>
      <p class="hint" style="margin:0 0 8px">Uma regra para o Claude: se a extensão não conectar (logada em outra conta, por exemplo), ele faz a mesma tarefa pelo DevTools em vez de desistir, e vice-versa.
        Vem ligada: fica em <code>~/.claude/rules/coliseu-navegador.md</code> e vale para todas as contas e projetos. Se você remover, o Coliseu não põe de volta.</p>
      <button class="btn ${c.regra ? "" : "primary"}" data-act="nav-regra" data-on="${c.regra ? "0" : "1"}" style="align-self:flex-start">${c.regra ? "Remover a regra" : "Ativar"}</button>
    </div>`;
  // Enquanto falta algo que se resolve fora do app (Chrome, depuração), confere sozinho.
  pararNavegador();
  if (!pronto) navTimer = window.setInterval(() => void loadNavegador(m), 3000);
}

// ---------- Acesso remoto ----------

function qrSvg(text: string) {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 4, margin: 3, scalable: true });
}

function remoteHtml(st: RemoteStatus) {
  const phoneUrl = st.urls.find((u) => !u.includes("127.0.0.1"));
  const statusLine = st.running
    ? `<span class="rs on">${icon("check", 13)} Ligado</span>`
    : st.enabled
      ? `<span class="rs warn">Ligado, mas não está escutando</span>`
      : `<span class="rs">Desligado</span>`;
  return `
    <div class="group-box">
      <label class="row toggle">
        <span class="tl"><b>Permitir acesso pelo celular</b><small>Servidor só no IP do Tailscale (${esc(st.tailscaleIp ?? "não encontrado")}) e em 127.0.0.1.</small></span>
        <input type="checkbox" data-remote="toggle" ${st.enabled ? "checked" : ""} />
        <span class="sw"></span>
      </label>
      <div class="row inline">
        <span class="tl"><small>Porta</small></span>
        <input type="number" min="1024" max="65535" data-remote="port" value="${st.port}" />
        ${statusLine}
      </div>
    </div>
    ${st.error ? `<div class="pr-errors" style="margin:0">${esc(st.error)}</div>` : ""}
    ${
      st.enabled && phoneUrl
        ? `<div class="remote-share">
            <div class="qr">${qrSvg(phoneUrl)}</div>
            <div class="remote-info">
              <b>No celular</b>
              <ol>
                <li>Abra o app do <b>Tailscale</b> e conecte.</li>
                <li>Escaneie o QR code com a câmera (ou abra o link abaixo).</li>
                <li>No navegador: menu → <b>Adicionar à tela inicial</b>, para abrir como app.</li>
              </ol>
              <div class="url-row"><code>${esc(phoneUrl.replace(/t=.*/, "t=•••"))}</code>
                <button class="btn sm" data-remote="copy" data-url="${esc(phoneUrl)}">${icon("copy", 13)} Copiar link</button></div>
            </div>
          </div>
          <div class="group-box">
            <div class="row inline">
              <span class="tl"><b>Token de acesso</b><small>Gerar um novo invalida o link/QR atual e desconecta celulares já logados.</small></span>
              <button class="btn sm" data-remote="token">${icon("refresh", 13)} Gerar novo</button>
            </div>
          </div>`
        : ""
    }`;
}

async function loadRemote(m: HTMLElement) {
  const box = m.querySelector<HTMLElement>("#remote-box");
  if (!box) return;
  const show = (st: RemoteStatus) => (box.innerHTML = remoteHtml(st));
  try {
    show(await api.remoteStatus());
  } catch (e) {
    box.innerHTML = `<div class="pr-errors" style="margin:0">${esc(String(e))}</div>`;
    return;
  }
  if (box.dataset.bound) return;
  box.dataset.bound = "1";
  box.addEventListener("change", async (e) => {
    const el = e.target as HTMLInputElement;
    const enabled = box.querySelector<HTMLInputElement>("[data-remote=toggle]")!.checked;
    const port = Number(box.querySelector<HTMLInputElement>("[data-remote=port]")?.value) || undefined;
    if (el.dataset.remote === "toggle" || el.dataset.remote === "port") show(await api.remoteSet(enabled, port));
  });
  box.addEventListener("click", async (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-remote]");
    if (!b) return;
    if (b.dataset.remote === "token" && (await confirmar("Gerar um novo token? O link/QR atual para de funcionar.", "Gerar"))) show(await api.remoteNewToken());
    if (b.dataset.remote === "copy") {
      await api.clipboardWrite(b.dataset.url!);
      b.innerHTML = `${icon("check", 13)} Copiado`;
    }
  });
}
