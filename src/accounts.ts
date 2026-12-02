// Contas do Claude: rodapé com uso da conta ativa + janela de contas.
import { api, type Account, type CodexAccount, type GrokAccount, type Group, type Usage, type UsageWindow } from "./transport";
import { claudeMark, grokMark, icon, openaiMark } from "./icons";
import { esc } from "./labels";
import { ligado, type Recurso } from "./recursos";
import { avisar, confirmar } from "./dialogos";

export let accounts: Account[] = [];
export let activeId: string | null = null;
const usage: Record<string, Usage> = {};

export const shortName = (a?: Account) => (a ? a.alias || a.label.split("@")[0] : "—");
const homeTilde = (p: string) => p.replace(/^\/(Users|home)\/[^/]+/, "~");

type Projects = { groups: () => Group[]; assign: (accountId: string, groupIds: string[]) => Promise<void> };
let projects: Projects | null = null;
let projectsOpen: string | null = null;
export const setProjects = (p: Projects) => (projects = p);

function projectsBlock(a: Account, active: boolean) {
  if (!projects) return "";
  const groups = projects.groups();
  const mine = groups.filter((g) => g.account === a.id);
  const open = projectsOpen === a.id;
  const chip = (g: Group) => `<span class="proj-chip"><span class="proj-dot" style="background:${esc(g.color)}"></span>${esc(g.name)}</span>`;
  const empty = active ? "Todos os projetos sem conta própria" : a.configDir ? "Associe a um projeto para usar" : "Nenhum projeto";
  const summary = mine.length ? mine.map(chip).join("") : `<span class="proj-empty">${empty}</span>`;
  const pick = open
    ? `<div class="proj-pick">${groups
        .map((g) => {
          const on = g.account === a.id;
          const other = g.account && !on ? accountById(g.account) : undefined;
          return `<button type="button" class="proj-pill ${on ? "on" : ""}" data-group="${esc(g.id)}" aria-pressed="${on}"${other ? ` title="Hoje este projeto usa ${esc(shortName(other))}"` : ""}>
            <span class="proj-dot" style="background:${esc(g.color)}"></span><span>${esc(g.name)}</span>
            ${on ? icon("check", 12) : other ? `<small>${esc(shortName(other))}</small>` : ""}</button>`;
        })
        .join("")}</div>
      <p class="proj-hint">Os terminais desses projetos passam a usar ${esc(shortName(a))}.</p>`
    : "";
  return `<div class="proj ${open ? "open" : ""}">
    <div class="proj-row">${icon("folder", 13)}<span class="proj-label">${active ? "Global" : "Projetos"}</span>
      <div class="proj-chips">${summary}</div>
      <button class="btn sm" data-act="projects">${open ? "Concluir" : "Escolher"}</button></div>${pick}</div>`;
}
export const accountById = (id?: string | null) => accounts.find((a) => a.id === id);

let onChange: () => void = () => {};
/** Novos números de uso (o app no celular redesenha; o desktop já atualiza o rodapé). */
let onData: () => void = () => {};
export const setUsageListener = (fn: () => void) => (onData = fn);

// ---------- Codex (uma conta, só leitura: dados vêm do disco) ----------

let codex: CodexAccount | null = null;

async function refreshCodex(force = false) {
  if (!ligado("codex")) return;
  try {
    codex = await api.codexAccount(force);
  } catch {
    codex = null;
  }
  renderFooter();
  renderCodexCard();
  onData();
}

function codexBlock(verbose: boolean) {
  if (!codex?.loggedIn) return verbose ? `<div class="acc-err">Codex não está logado (rode <code>codex login</code>).</div>` : "";
  if (!codex.fiveHour && !codex.weekly) return `<div class="acc-err">sem uso registrado ainda</div>`;
  const note = codex.updatedAt ? `<div class="acc-stale">atualizado ${age(codex.updatedAt)}</div>` : "";
  return bar("5h", codex.fiveHour) + bar("sem", codex.weekly) + (verbose ? note : "");
}

function renderCodexCard() {
  const el = document.querySelector<HTMLElement>("#codex-acc");
  if (!el) return;
  el.innerHTML = codex?.loggedIn
    ? `<div class="acc codex"><div class="acc-row"><div class="acc-id">
        <b>${esc(codex.email?.split("@")[0] ?? "Codex")}</b>${codex.plan ? ` <span class="acc-plan">${esc(codex.plan)}</span>` : ""}
        <small>${esc(codex.email ?? "")} · ChatGPT</small></div></div>
        <div class="acc-bars">${codexBlock(true)}</div></div>`
    : codexBlock(true);
}

// ---------- Grok Build (várias contas: uma pasta $GROK_HOME por conta) ----------

let grok: GrokAccount[] = [];
/** Abre um terminal e digita `cmd` (Enter só se `run`). Quem sabe criar terminal é o main. */
let openCommand: (cmd: string, run: boolean) => void = () => {};
export const setCommandOpener = (fn: typeof openCommand) => (openCommand = fn);

const grokName = (g: GrokAccount) => (g.email ? g.email.split("@")[0] : g.id === "default" ? "Grok" : `Grok ${g.id.slice(0, 4)}`);

async function refreshGrok(force = false) {
  if (!api.grokAccounts || !ligado("grok")) return;
  try {
    grok = await api.grokAccounts(force);
  } catch {
    grok = [];
  }
  renderFooter();
  renderGrokCards();
}

function grokBlock(g: GrokAccount, verbose: boolean) {
  if (!g.usage) return `<div class="acc-err" title="${esc(g.error ?? "")}">${verbose ? esc(g.error ?? "sem uso registrado ainda") : g.loggedIn ? "uso indisponível" : "não logado"}</div>`;
  const note = g.error ? `<div class="acc-stale" title="${esc(g.error)}">atualizado ${age(g.fetchedAt)}${verbose ? ` · ${esc(g.error)}` : ""}</div>` : "";
  return bar(g.period ?? "sem", g.usage) + note;
}

function renderGrokCards() {
  const el = document.querySelector<HTMLElement>("#grok-acc");
  if (!el) return;
  el.innerHTML =
    grok
      .map(
        (g) => `<div class="acc grok" data-grok="${esc(g.id)}"><div class="acc-row"><div class="acc-id">
          <b>${esc(grokName(g))}</b>${g.plan ? ` <span class="acc-plan">${esc(g.plan)}</span>` : ""}
          <small>${esc(g.email ?? (g.id === "default" ? "~/.grok" : "aguardando login"))} · xAI</small></div>
          ${g.loggedIn ? "" : `<button class="btn sm" data-act="grok-login">Fazer login</button>`}
          ${g.id === "default" ? "" : `<button class="icon" data-act="grok-remove" title="Remover conta do Coliseu">${icon("trash", 14)}</button>`}</div>
          <div class="acc-bars">${grokBlock(g, true)}</div></div>`,
      )
      .join("") + `<button class="btn ghost" data-act="grok-add">${icon("plus", 15)} Adicionar conta do Grok</button>`;
}

const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** Abre um terminal com o `grok login` na pasta da conta (instala o grok antes, se faltar). */
async function grokLogin(home?: string) {
  if (!api.grokAdd) return;
  let installed = true;
  if (!home) ({ home, installed } = await api.grokAdd());
  const login = `GROK_HOME=${shq(home)} grok login`;
  // Instalar roda um script da internet: fica digitado para a pessoa conferir e dar Enter.
  if (!installed) openCommand(`curl -fsSL https://x.ai/cli/install.sh | bash && ${login}`, false);
  else openCommand(login, true);
  setTimeout(() => void refreshGrok(true), 60_000);
}

export async function initAccounts(changed: () => void) {
  onChange = changed;
  await reloadAccounts();
  void refreshUsage(true);
  // O backend faz cache (no máx. 1 consulta a cada 3 min por conta e respeita 429).
  setInterval(() => void refreshUsage(false), 3 * 60_000);
  $footer().addEventListener("click", (e) => {
    if ((e.target as HTMLElement).closest("[data-act=foot-toggle]")) {
      footCollapsed = !footCollapsed;
      try {
        localStorage.setItem(FOOT_KEY, footCollapsed ? "1" : "0");
      } catch {}
      return renderFooter();
    }
    void openAccounts();
  });
}

export async function reloadAccounts() {
  const st = await api.accountsList();
  accounts = st.accounts;
  activeId = st.active ?? null;
  renderFooter();
  onChange();
}

let lastAll = 0;
/** Ativa a cada minuto; todas a cada 5 min (ou quando forçado). */
async function refreshUsage(all: boolean, force = false) {
  const doAll = all || Date.now() - lastAll > 5 * 60_000;
  if (doAll) lastAll = Date.now();
  const ids = doAll ? accounts.map((a) => a.id) : activeId ? [activeId] : [];
  await Promise.all(
    ids.map(async (id) => {
      try {
        usage[id] = await api.accountUsage(id, force);
      } catch (e) {
        usage[id] = { ...(usage[id] ?? {}), error: String(e), stale: true, fetchedAt: usage[id]?.fetchedAt ?? 0 };
      }
    }),
  );
  renderFooter();
  renderModalBody();
  onData();
}

const $footer = () => document.querySelector<HTMLElement>("#account-bar")!;

function level(p: number) {
  return p >= 85 ? "hi" : p >= 60 ? "mid" : "lo";
}

export function resetIn(iso?: string | number | null) {
  if (!iso) return "";
  const ms = new Date(iso).getTime() - Date.now();
  if (!(ms > 0)) return "";
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m}min`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h${String(m % 60).padStart(2, "0")}`;
  return `${Math.round(h / 24)}d`;
}

function bar(label: string, w?: UsageWindow | null) {
  if (!w) return `<div class="ubar empty"><span class="ul">${label}</span><span class="track"><i></i></span><span class="up">—</span></div>`;
  const p = Math.round(w.percent);
  const r = resetIn(w.resetsAt);
  return `<div class="ubar ${level(p)}" title="${label}: ${p}% usado${r ? ` · renova em ${r}` : ""}">
    <span class="ul">${label}</span>
    <span class="track"><i style="width:${Math.min(100, p)}%"></i></span>
    <span class="up">${p}%</span>${r ? `<span class="ur">${r}</span>` : ""}</div>`;
}

export function age(ms: number) {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return "agora";
  if (m < 60) return `há ${m}min`;
  return `há ${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}`;
}

/** Barras sempre que houver números (mesmo antigos); erro só se nunca houve dado. */
function usageBlock(u?: Usage, verbose = false) {
  const hasData = !!(u?.fiveHour || u?.sevenDay);
  if (!hasData) {
    if (!u) return `<div class="acc-err">carregando uso…</div>`;
    return `<div class="acc-err" title="${esc(u.error ?? "")}">${verbose ? esc(u.error ?? "uso indisponível") : "uso indisponível"}</div>`;
  }
  const note = u!.stale
    ? `<div class="acc-stale" title="${esc(u!.error ?? "dado em cache")}">atualizado ${age(u!.fetchedAt)}${verbose && u!.error ? ` · ${esc(u!.error)}` : ""}</div>`
    : "";
  return bar("5h", u!.fiveHour) + bar("7d", u!.sevenDay) + note;
}

export function rerenderFooter() {
  renderFooter();
}

const FOOT_KEY = "coliseu-accounts-collapsed";
let footCollapsed = (() => {
  try {
    return localStorage.getItem(FOOT_KEY) === "1";
  } catch {
    return false;
  }
})();

/** O maior uso entre 5h e 7d: é o que acaba primeiro (resumo do painel recolhido). */
function peak(...ws: (UsageWindow | null | undefined)[]) {
  const ps = ws.filter((w): w is UsageWindow => !!w).map((w) => Math.round(w.percent));
  return ps.length ? Math.max(...ps) : null;
}

const MARKS = {
  claude: () => `<span class="acc-mark m-claude" title="Claude">${claudeMark(13)}</span>`,
  codex: () => `<span class="acc-mark m-codex" title="Codex (OpenAI)">${openaiMark(13)}</span>`,
  grok: () => `<span class="acc-mark m-grok" title="Grok (xAI)">${grokMark(13)}</span>`,
};

function footHead(kind: keyof typeof MARKS, name: string, plan: string | null | undefined, active: boolean, p: number | null) {
  return `<div class="acc-head">${MARKS[kind]()}<span class="acc-name">${esc(name)}</span>${active ? `<span class="acc-dot" title="Conta ativa"></span>` : ""}
    ${plan ? `<span class="acc-plan">${esc(plan)}</span>` : ""}
    ${footCollapsed ? `<span class="acc-peak ${p == null ? "" : level(p)}">${p == null ? "—" : `${p}%`}</span>` : ""}</div>`;
}

function renderFooter() {
  const a = accountById(activeId);
  // A ativa primeiro, as outras na ordem da lista.
  const list = [...accounts].sort((x, y) => Number(y.id === activeId) - Number(x.id === activeId));
  const claude = list
    .map((acc) => {
      const u = usage[acc.id];
      return `<div class="foot-acc">${footHead("claude", shortName(acc), acc.plan, acc.id === activeId, peak(u?.fiveHour, u?.sevenDay))}
        ${footCollapsed ? "" : usageBlock(u)}</div>`;
    })
    .join("");
  const gk = grok
    .filter((g) => g.loggedIn && ligado("grok"))
    .map(
      (g) => `<div class="foot-acc codex">${footHead("grok", grokName(g), g.plan, false, peak(g.usage))}
        ${footCollapsed ? "" : grokBlock(g, false)}</div>`,
    )
    .join("");
  const cx =
    codex?.loggedIn && ligado("codex")
      ? `<div class="foot-acc codex">${footHead("codex", "Codex", codex.plan, false, peak(codex.fiveHour, codex.weekly))}
          ${footCollapsed ? "" : codexBlock(false)}</div>`
      : "";
  $footer().classList.toggle("collapsed", footCollapsed);
  $footer().innerHTML = `
    <div class="foot-top"><span>Contas</span><span class="acc-switch">${icon("swap", 13)}</span>
      <button class="icon foot-toggle" data-act="foot-toggle" title="${footCollapsed ? "Mostrar o uso" : "Recolher"}">${icon(footCollapsed ? "chevronRight" : "chevronDown", 14)}</button></div>
    <div class="foot-list">${claude || `<div class="acc-err">nenhuma conta</div>`}${cx}${gk}</div>`;
  $footer().title = a ? `${a.label} — clique para gerenciar contas` : "Contas";
}

// ---------- Leitura/ações para outras telas (app no celular) ----------

/** Último uso conhecido da conta (sem consultar a rede). */
export const usageOf = (id: string): Usage | undefined => usage[id];
/** Último estado conhecido do Codex (sem consultar a rede). */
export const codexState = () => codex;

/** Recarregar manual (o mesmo do botão da janela de contas): ignora o cache e consulta agora. */
export async function refreshAccountsNow() {
  await Promise.all([refreshCodex(true), refreshUsage(true, true), refreshGrok(true)]);
}

/** Troca a conta global (o mesmo do "Usar" da janela de contas). Lança em caso de falha. */
export async function switchAccount(id: string) {
  const st = await api.accountSwitch(id);
  accounts = st.accounts;
  activeId = st.active ?? null;
  renderFooter();
  renderModalBody();
  onChange();
  void refreshUsage(false);
}

// ---------- Janela de contas ----------

let modalOpen = false;

function renderModalBody() {
  if (!modalOpen) return;
  const list = document.querySelector<HTMLElement>("#acc-list");
  if (!list) return;
  list.innerHTML = accounts
    .map((a) => {
      const u = usage[a.id];
      const active = a.id === activeId;
      return `<div class="acc ${active ? "active" : ""}" data-id="${esc(a.id)}">
        <div class="acc-row">
          <div class="acc-id">
            <b>${esc(shortName(a))}</b>${a.plan ? ` <span class="acc-plan">${esc(a.plan)}</span>` : ""}
            <small>${esc(a.label)}${a.orgName ? ` · ${esc(a.orgName)}` : ""}</small>
          </div>
          <button class="icon" data-act="alias" title="Apelido">${icon("pencil", 14)}</button>
          ${active ? "" : `<button class="icon" data-act="remove" title="Remover conta do Coliseu">${icon("trash", 14)}</button>`}
          ${active
            ? `<span class="acc-active">${icon("check", 13)} Ativa</span>`
            : a.configDir
              ? `<span class="acc-dir" title="Pasta própria do Claude: escolha por grupo ou por terminal">${esc(homeTilde(a.configDir))}</span>`
              : `<button class="btn sm" data-act="use">Usar</button>`}
        </div>
        <div class="acc-bars">${usageBlock(u, true)}</div>
        ${projectsBlock(a, active)}
      </div>`;
    })
    .join("");
}

// ---------- Adicionar conta (OAuth com código colado) ----------

let flowId: string | null = null;

function renderAddIdle() {
  flowId = null;
  const box = document.querySelector<HTMLElement>("#acc-add");
  if (box) box.innerHTML = `<button class="btn ghost" data-act="add">${icon("plus", 15)} Adicionar conta</button>`;
}

async function startLogin() {
  const box = document.querySelector<HTMLElement>("#acc-add");
  if (!box) return;
  const { flowId: id, url } = await api.accountLoginBegin();
  flowId = id;
  api.openUrl(url);
  box.innerHTML = `<div class="login-box">
    <b>Adicionar conta</b>
    <ol>
      <li>No navegador, entre na conta do Claude que quer adicionar e clique em <b>Autorizar</b>.
        <button class="link" data-act="reopen">Abrir de novo</button></li>
      <li>Copie o código que a página mostrar e cole aqui:</li>
    </ol>
    <input id="login-code" class="code" placeholder="Cole o código aqui" autocomplete="off" spellcheck="false" />
    <div class="login-err"></div>
    <div class="actions"><button data-act="cancel-add">Cancelar</button><span class="spacer"></span>
      <button class="primary" data-act="finish">Concluir</button></div>
  </div>`;
  const input = box.querySelector<HTMLInputElement>("#login-code")!;
  input.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === "Enter") void finishLogin();
    if (e.key === "Escape") renderAddIdle();
  };
  input.focus();
}

async function finishLogin() {
  const input = document.querySelector<HTMLInputElement>("#login-code");
  const errEl = document.querySelector<HTMLElement>("#acc-add .login-err");
  const btn = document.querySelector<HTMLButtonElement>("#acc-add [data-act=finish]");
  if (!input || !flowId) return;
  const code = input.value.trim();
  if (!code) return void input.focus();
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Concluindo…";
  }
  try {
    const acc = await api.accountLoginFinish(flowId, code);
    renderAddIdle();
    await reloadAccounts();
    usage[acc.id] = await api.accountUsage(acc.id).catch((e) => ({ error: String(e), fetchedAt: 0 }));
    renderModalBody();
    document.querySelector<HTMLElement>(`.acc[data-id="${acc.id}"]`)?.classList.add("just-added");
  } catch (e) {
    if (errEl) errEl.textContent = String(e);
    if (btn) {
      btn.disabled = false;
      btn.textContent = "Concluir";
    }
  }
}

export async function openAccounts() {
  const root = document.querySelector<HTMLElement>("#modal-root")!;
  modalOpen = true;
  root.innerHTML = `<div class="backdrop"><div class="modal accounts" tabindex="-1">
    <div class="shead"><h3>Contas</h3>
      <span class="mtools"><button class="icon" data-act="refresh" title="Atualizar uso agora">${icon("refresh", 15)}</button>
      <button class="icon" data-act="close" title="Fechar (Esc)">${icon("x", 16)}</button></span></div>
    <p class="hint">“Usar” troca a conta global: vale para todo <code>claude</code> novo, dentro e fora do Coliseu.
      Em “Projetos”, associe uma conta a grupos: os terminais deles passam a usar essa conta (os fixados em outra conta não mudam).
      Contas com pasta própria (como <code>~/.claude-trabalho</code>) só valem associadas.</p>
    <h4 class="sec">Claude</h4>
    <div id="acc-list"></div>
    <div id="acc-add"><button class="btn ghost" data-act="add">${icon("plus", 15)} Adicionar conta</button></div>
    ${ligado("codex") ? `<h4 class="sec">Codex</h4><div id="codex-acc"></div>` : ""}
    ${api.grokAccounts && ligado("grok") ? `<h4 class="sec">Grok</h4><div id="grok-acc"></div>` : ""}
  </div></div>`;
  const m = root.querySelector<HTMLElement>(".modal")!;
  const close = () => {
    modalOpen = false;
    root.innerHTML = "";
    onChange();
  };
  m.addEventListener("click", async (e) => {
    const el = e.target as HTMLElement;
    const act = el.closest<HTMLElement>("[data-act]")?.dataset.act;
    const id = el.closest<HTMLElement>("[data-id]")?.dataset.id;
    if (act === "close") return close();
    const gid = el.closest<HTMLElement>("[data-grok]")?.dataset.grok;
    if (act === "grok-add") return void grokLogin().then(close);
    if (act === "grok-login" && gid) return void grokLogin(grok.find((g) => g.id === gid)?.home).then(close);
    if (act === "grok-remove" && gid) {
      const g = grok.find((x) => x.id === gid);
      if (!(await confirmar(`Remover <b>${esc(g ? grokName(g) : "esta conta")}</b> do Coliseu?\n\nO login salvo desta conta do Grok será apagado.`, "Remover"))) return;
      try {
        await api.grokRemove?.(gid);
      } catch (err) {
        void avisar(String(err));
      }
      return void refreshGrok(true);
    }
    if (act === "refresh") {
      void refreshCodex(true);
      void refreshGrok(true);
      // Recarregar manual: ignora o cache e consulta agora.
      el.closest<HTMLElement>("[data-act]")!.classList.add("spinning");
      return void refreshUsage(true, true).finally(() =>
        document.querySelector("[data-act=refresh]")?.classList.remove("spinning"),
      );
    }
    const pill = el.closest<HTMLElement>("[data-group]");
    if (pill && id && projects) {
      const gid = pill.dataset.group!;
      const current = projects.groups().filter((g) => g.account === id).map((g) => g.id);
      const next = current.includes(gid) ? current.filter((x) => x !== gid) : [...current, gid];
      try {
        await projects.assign(id, next);
      } catch (err) {
        void avisar(String(err));
      }
      return renderModalBody();
    }
    if (act === "projects" && id) {
      projectsOpen = projectsOpen === id ? null : id;
      return renderModalBody();
    }
    if (act === "add" || act === "reopen") return void startLogin();
    if (act === "cancel-add") return renderAddIdle();
    if (act === "finish") return void finishLogin();
    if (act === "remove" && id) {
      const a = accountById(id);
      if (!(await confirmar(`Remover <b>${esc(a?.label ?? "esta conta")}</b> do Coliseu?\n\nAs credenciais salvas desta conta serão apagadas (a conta em si não é afetada; dá para adicionar de novo depois).`, "Remover"))) return;
      try {
        const st = await api.accountRemove(id);
        accounts = st.accounts;
        activeId = st.active ?? null;
        renderFooter();
        renderModalBody();
        onChange();
      } catch (err) {
        void avisar(String(err));
      }
      return;
    }
    if (act === "use" && id) {
      try {
        await switchAccount(id);
      } catch (err) {
        void avisar(`Falha ao trocar conta: ${err}`);
      }
    }
    if (act === "alias" && id) {
      const row = el.closest<HTMLElement>(".acc")!.querySelector<HTMLElement>(".acc-id b")!;
      const a = accountById(id)!;
      const input = document.createElement("input");
      input.className = "rename";
      input.value = a.alias ?? "";
      input.placeholder = a.label.split("@")[0];
      row.replaceWith(input);
      input.focus();
      const save = async () => {
        const st = await api.accountAlias(id, input.value.trim() || null);
        accounts = st.accounts;
        renderFooter();
        renderModalBody();
        onChange();
      };
      input.onkeydown = (ev) => {
        ev.stopPropagation();
        if (ev.key === "Enter") void save();
        if (ev.key === "Escape") renderModalBody();
      };
      input.onblur = () => void save();
    }
  });
  // Corpo em bloco: devolver false num on* cancelaria toda tecla dos campos da janela.
  m.onkeydown = (e) => {
    if (e.key === "Escape") close();
  };
  root.querySelector<HTMLElement>(".backdrop")!.addEventListener("mousedown", (e) => {
    if (e.target === e.currentTarget) close();
  });
  renderModalBody();
  renderCodexCard();
  renderGrokCards();
  m.focus();
  void reloadAccounts().then(() => refreshUsage(true));
}

// ---------- Recursos "Codex" e "Grok" (docs/RECURSOS_SPEC.md) ----------

let codexTimer = 0;
let grokTimer = 0;

export const recursoCodex: Recurso = {
  id: "codex",
  nome: "Codex",
  descricao: "Plano e uso (5h e semanal) do Codex no rodapé e na janela de contas.",
  icone: "code",
  disponivel: () => true,
  ligar() {
    void refreshCodex();
    clearInterval(codexTimer);
    codexTimer = window.setInterval(() => void refreshCodex(), 3 * 60_000); // backend faz cache e respeita 429
  },
  desligar() {
    clearInterval(codexTimer);
    codex = null;
    renderFooter();
    return true;
  },
};

export const recursoGrok: Recurso = {
  id: "grok",
  nome: "Grok",
  descricao: "Contas do Grok Build (xAI) com o uso no rodapé e na janela de contas.",
  icone: "sparkles",
  disponivel: () => !!api.grokAccounts,
  ligar() {
    void refreshGrok();
    clearInterval(grokTimer);
    grokTimer = window.setInterval(() => void refreshGrok(), 3 * 60_000);
  },
  desligar() {
    clearInterval(grokTimer);
    grok = [];
    renderFooter();
    return true;
  },
};
