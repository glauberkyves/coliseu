// Plugin Grok (docs/PLUGINS_SPEC.md): contas do Grok Build (o CLI `grok`, da xAI).
//
// Cada conta é uma pasta $GROK_HOME com o `auth.json` que o `grok login` grava:
// a padrão é $GROK_HOME ou ~/.grok; as adicionadas pelo Coliseu ficam em
// {coliseu}/grok/<id>. O uso vem do mesmo endpoint do `/usage` do CLI
// (xai-org/grok-build: crates/codegen/xai-grok-shell/src/extensions/billing.rs).
// O Coliseu não renova token: quem renova é o próprio `grok` quando roda.
//
// Um arquivo só, sem imports (é carregado por um Blob). Testes: main.test.mjs.

const BILLING_URL = "https://cli-chat-proxy.grok.com/v1/billing?format=credits";
/** Escopo do `auth.json` para login por chave de API (sem dados de uso). */
const API_KEY_SCOPE = "xai::api_key";
const PADRAO = "default";
const INTERVALO_MS = 3 * 60_000;
const ADICIONADAS = "{coliseu}/grok";

// Grok: LobeHub Icons (MIT).
const MARCA_D =
  "M9.27 15.29l7.978-5.897c.391-.29.95-.177 1.137.272.98 2.369.542 5.215-1.41 7.169-1.951 1.954-4.667 2.382-7.149 1.406l-2.711 1.257c3.889 2.661 8.611 2.003 11.562-.953 2.341-2.344 3.066-5.539 2.388-8.42l.006.007c-.983-4.232.242-5.924 2.75-9.383.06-.082.12-.164.179-.248l-3.301 3.305v-.01L9.267 15.292M7.623 16.723c-2.792-2.67-2.31-6.801.071-9.184 1.761-1.763 4.647-2.483 7.166-1.425l2.705-1.25a7.808 7.808 0 00-1.829-1A8.975 8.975 0 005.984 5.83c-2.533 2.536-3.33 6.436-1.962 9.764 1.022 2.487-.653 4.246-2.34 6.022-.599.63-1.199 1.259-1.682 1.925l7.62-6.815";
export const marca = (t = 14) =>
  `<svg class="i mark-grok" viewBox="0 0 24 24" width="${t}" height="${t}" fill="currentColor" fill-rule="evenodd" aria-hidden="true"><path d="${MARCA_D}"/></svg>`;

// ---------- Leitura (sem rede nem disco: testada em main.test.mjs) ----------

/** RFC 3339 → epoch ms, sem a fração de segundo (como a versão em Rust). null se inválida. */
export function dataMs(s) {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return null;
  const ms = Date.parse(s);
  if (!Number.isFinite(ms) || ms < 0) return null;
  return Math.floor(ms / 1000) * 1000;
}

/** Login da conta a partir do `auth.json`: { token, uid, email, expira } ou null. */
export function lerAuth(texto) {
  let v;
  try {
    v = JSON.parse(texto ?? "");
  } catch {
    return null;
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  for (const [escopo, a] of Object.entries(v)) {
    if (escopo === API_KEY_SCOPE || !a || typeof a !== "object") continue;
    const token = typeof a.key === "string" && a.key ? a.key : null;
    const uid = typeof a.user_id === "string" && a.user_id ? a.user_id : null;
    if (!token || !uid) continue;
    return { token, uid, email: typeof a.email === "string" ? a.email : null, expira: dataMs(a.expires_at) };
  }
  return null;
}

/** Resposta do billing → { plano, uso: {percent, resetsAt} | null, periodo: "sem" | "mês" }. */
export function lerBilling(v) {
  const num = (x) => (typeof x === "number" && Number.isFinite(x) ? x : null);
  const str = (x) => (typeof x === "string" ? x : null);
  const obj = (x) => !!x && typeof x === "object" && !Array.isArray(x);
  const c = v?.config ?? null;
  const periodo = c?.currentPeriod ?? null;
  let percent = num(c?.creditUsagePercent);
  if (percent == null) {
    // Formato antigo: usado / limite (em centavos).
    const lim = num(c?.monthlyLimit?.val);
    if (lim != null && lim > 0) percent = ((num(c?.used?.val) ?? 0) / lim) * 100;
  }
  // proto3 omite zero: com o config presente e sem porcentagem, o uso é 0%.
  if (percent == null && c != null) percent = 0;
  const mensal = (str(periodo?.type) ?? "").includes("MONTH") || (periodo == null && obj(c?.monthlyLimit));
  const renova = str(periodo?.end) ?? str(c?.billingPeriodEnd);
  return {
    plano: str(v?.subscriptionTier),
    uso: percent == null ? null : { percent, resetsAt: renova },
    periodo: mensal ? "mês" : "sem",
  };
}

export const nomeDe = (g) => (g.email ? g.email.split("@")[0] : g.id === PADRAO ? "Grok" : `Grok ${g.id.slice(0, 4)}`);

const shq = (s) => `'${s.replace(/'/g, `'\\''`)}'`;

/** 8 caracteres hex (o nome da pasta de uma conta nova). */
const novoId = () => Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, "0")).join("");

// ---------- Contas (usa as capacidades do Coliseu) ----------

/** Lógica das contas, separada da tela para os testes. */
export function criarContas(coliseu) {
  /** id → { proxima, conta } */
  const cache = new Map();

  async function pastaPadrao() {
    return (await coliseu.env("GROK_HOME")) || "~/.grok";
  }

  async function pastaDe(id) {
    return id === PADRAO ? pastaPadrao() : `${ADICIONADAS}/${id}`;
  }

  async function ids() {
    const v = [];
    if (await coliseu.existe(`${await pastaPadrao()}/auth.json`)) v.push(PADRAO);
    const add = (await coliseu.listar(ADICIONADAS).catch(() => [])).filter((e) => e.pasta).map((e) => e.nome);
    add.sort();
    return v.concat(add);
  }

  async function consultar(id) {
    const pasta = await pastaDe(id);
    const conta = {
      id,
      home: await coliseu.caminho(pasta).catch(() => pasta),
      loggedIn: false,
      email: null,
      plan: null,
      usage: null,
      period: null,
      error: null,
      fetchedAt: Date.now(),
    };
    const auth = lerAuth(await coliseu.ler(`${pasta}/auth.json`).catch(() => null));
    if (!auth) {
      conta.error = "não logado — rode o login desta conta";
      return conta;
    }
    conta.loggedIn = true;
    conta.email = auth.email;
    if (auth.expira != null && auth.expira < Date.now()) {
      conta.error = "token expirado — abra o grok nesta conta para renovar";
      return conta;
    }
    let r;
    try {
      r = await coliseu.http((await coliseu.env("COLISEU_GROK_BILLING_URL")) || BILLING_URL, {
        headers: {
          Authorization: `Bearer ${auth.token}`,
          "X-XAI-Token-Auth": "xai-grok-cli",
          "x-userid": auth.uid,
          "User-Agent": "coliseu/0.1",
        },
        timeoutMs: 15_000,
      });
    } catch (e) {
      conta.error = String(e);
      return conta;
    }
    if (r.status < 200 || r.status > 299) {
      conta.error = `HTTP ${r.statusTexto}`;
      return conta;
    }
    let v;
    try {
      v = JSON.parse(r.corpo);
    } catch (e) {
      conta.error = `resposta inválida: ${e.message}`;
      return conta;
    }
    const b = lerBilling(v);
    conta.plan = b.plano;
    conta.usage = b.uso;
    conta.period = b.periodo;
    return conta;
  }

  /** Contas com uso (no máximo uma consulta a cada 3 min por conta, salvo `forcar`). */
  async function listar(forcar = false) {
    const out = [];
    for (const id of await ids()) {
      const c = cache.get(id);
      if (c && !forcar && Date.now() < c.proxima) {
        out.push(c.conta);
        continue;
      }
      const conta = await consultar(id);
      // Falhou a consulta: mantém o último número bom.
      if (!conta.usage && conta.loggedIn && c?.conta.usage) {
        conta.usage = c.conta.usage;
        conta.period = c.conta.period;
        conta.plan = conta.plan ?? c.conta.plan;
      }
      cache.set(id, { proxima: Date.now() + INTERVALO_MS, conta });
      out.push(conta);
    }
    return out;
  }

  /** Pasta nova para o `grok login` de outra conta: { home, installed }. */
  async function adicionar() {
    const pasta = `${ADICIONADAS}/${novoId()}`;
    await coliseu.criarPasta(pasta);
    return { home: await coliseu.caminho(pasta), installed: await coliseu.instalado("grok") };
  }

  async function remover(id) {
    if (id === PADRAO) throw new Error("a conta padrão (~/.grok) sai com `grok logout`");
    if (!id || id.includes("/") || id.includes("..")) throw new Error("id inválido");
    await coliseu.remover(`${ADICIONADAS}/${id}`);
    cache.delete(id);
  }

  return { listar, adicionar, remover };
}

// ---------- Tela ----------

export default function ativar(coliseu) {
  const { ui } = coliseu;
  const contas = criarContas(coliseu);
  let grok = [];
  let ligado = false;
  let timer = 0;

  async function atualizar(forcar = false) {
    if (!ligado) return;
    try {
      grok = await contas.listar(forcar);
    } catch (e) {
      console.error("grok:", e);
      grok = [];
    }
    if (ligado) coliseu.redesenhar();
  }

  function bloco(g, detalhado) {
    if (!g.usage)
      return `<div class="acc-err" title="${ui.esc(g.error ?? "")}">${detalhado ? ui.esc(g.error ?? "sem uso registrado ainda") : g.loggedIn ? "uso indisponível" : "não logado"}</div>`;
    const nota = g.error
      ? `<div class="acc-stale" title="${ui.esc(g.error)}">atualizado ${ui.idade(g.fetchedAt)}${detalhado ? ` · ${ui.esc(g.error)}` : ""}</div>`
      : "";
    return ui.barra(g.period ?? "sem", g.usage) + nota;
  }

  /** Abre um terminal com o `grok login` na pasta da conta (instala o grok antes, se faltar). */
  async function login(home) {
    let installed = true;
    if (!home) ({ home, installed } = await contas.adicionar());
    const cmd = `GROK_HOME=${shq(home)} grok login`;
    // Instalar roda um script da internet: fica digitado para a pessoa conferir e dar Enter.
    if (!installed) coliseu.abrirTerminal(`curl -fsSL https://x.ai/cli/install.sh | bash && ${cmd}`, false);
    else coliseu.abrirTerminal(cmd, true);
    setTimeout(() => void atualizar(true), 60_000);
  }

  function cartoes(el) {
    el.innerHTML =
      grok
        .map(
          (g) => `<div class="acc grok" data-grok="${ui.esc(g.id)}"><div class="acc-row"><div class="acc-id">
          <b>${ui.esc(nomeDe(g))}</b>${g.plan ? ` <span class="acc-plan">${ui.esc(g.plan)}</span>` : ""}
          <small>${ui.esc(g.email ?? (g.id === PADRAO ? "~/.grok" : "aguardando login"))} · xAI</small></div>
          ${g.loggedIn ? "" : `<button class="btn sm" data-act="grok-login">Fazer login</button>`}
          ${g.id === PADRAO ? "" : `<button class="icon" data-act="grok-remove" title="Remover conta do Coliseu">${ui.icone("trash", 14)}</button>`}</div>
          <div class="acc-bars">${bloco(g, true)}</div></div>`,
        )
        .join("") + `<button class="btn ghost" data-act="grok-add">${ui.icone("plus", 15)} Adicionar conta do Grok</button>`;
    el.onclick = async (e) => {
      const alvo = e.target;
      const act = alvo.closest("[data-act]")?.dataset.act;
      const id = alvo.closest("[data-grok]")?.dataset.grok;
      try {
        if (act === "grok-add") await login();
        else if (act === "grok-login" && id) await login(grok.find((g) => g.id === id)?.home);
        else if (act === "grok-remove" && id) {
          const g = grok.find((x) => x.id === id);
          const ok = await ui.confirmar(
            `Remover <b>${ui.esc(g ? nomeDe(g) : "esta conta")}</b> do Coliseu?\n\nO login salvo desta conta do Grok será apagado.`,
            "Remover",
          );
          if (!ok) return;
          await contas.remover(id);
          await atualizar(true);
        }
      } catch (err) {
        void ui.avisar(String(err instanceof Error ? err.message : err));
      }
    };
  }

  coliseu.registrar({
    nome: "Grok",
    descricao: "Contas do Grok Build (xAI) com o uso no rodapé e na janela de contas.",
    icone: "sparkles",
    marca,
    rodape: () =>
      grok
        .filter((g) => g.loggedIn)
        .map((g) => ({ marca: marca(13), titulo: "Grok (xAI)", nome: nomeDe(g), plano: g.plan, pico: ui.pico(g.usage), corpo: bloco(g, false) })),
    contas: { titulo: "Grok", render: cartoes, atualizar: (forcar) => atualizar(forcar) },
    ligar() {
      ligado = true;
      void atualizar();
      clearInterval(timer);
      // 5 s depois do cache vencer (o cache conta do fim da consulta): no tempo exato,
      // o cache ainda vale e a consulta só sairia no tique seguinte (6 min).
      timer = setInterval(() => void atualizar(), INTERVALO_MS + 5_000);
    },
    desligar() {
      ligado = false;
      clearInterval(timer);
      grok = [];
      coliseu.redesenhar();
      return true;
    },
  });
}
