// Rodar: node --test plugins/   (ou pnpm test)
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { criarContas, dataMs, lerAuth, lerBilling, nomeDe } from "./main.js";

test("dataMs: os mesmos casos do Rust, mais fuso e fração", () => {
  assert.equal(dataMs("1970-01-01T00:00:00Z"), 0);
  assert.equal(dataMs("2026-11-26T12:00:00Z"), 1_795_694_400_000);
  assert.equal(dataMs("2026-11-26T09:00:00.123-03:00"), 1_795_694_400_000);
  assert.equal(dataMs("2026-11-26T14:30:00+02:30"), 1_795_694_400_000);
  assert.equal(dataMs("2026-11-26T12:00:00.999999Z"), 1_795_694_400_000);
  assert.equal(dataMs("ontem"), null);
  assert.equal(dataMs(undefined), null);
  assert.equal(dataMs(""), null);
});

test("lerAuth: conta normal, só chave de API, vazio, quebrado", () => {
  const normal = JSON.stringify({
    "xai::api_key": { key: "chave-api", user_id: "u0" },
    "xai::oauth": { key: "tok", user_id: "u1", email: "fulano@x.ai", expires_at: "2026-11-26T12:00:00Z" },
  });
  assert.deepEqual(lerAuth(normal), { token: "tok", uid: "u1", email: "fulano@x.ai", expira: 1_795_694_400_000 });
  assert.equal(lerAuth(JSON.stringify({ "xai::api_key": { key: "k", user_id: "u" } })), null);
  assert.equal(lerAuth("{}"), null);
  assert.equal(lerAuth(""), null);
  assert.equal(lerAuth(null), null);
  assert.equal(lerAuth("{quebrado"), null);
  assert.equal(lerAuth(JSON.stringify({ s: { key: "", user_id: "u" } })), null);
  assert.deepEqual(lerAuth(JSON.stringify({ s: { key: "k", user_id: "u" } })), { token: "k", uid: "u", email: null, expira: null });
});

test("lerBilling: formato novo, antigo, sem porcentagem, sem config", () => {
  assert.deepEqual(
    lerBilling({ subscriptionTier: "SuperGrok", config: { creditUsagePercent: 42.5, currentPeriod: { type: "PERIOD_TYPE_WEEK", end: "2026-12-01T00:00:00Z" } } }),
    { plano: "SuperGrok", uso: { percent: 42.5, resetsAt: "2026-12-01T00:00:00Z" }, periodo: "sem" },
  );
  assert.deepEqual(lerBilling({ config: { currentPeriod: { type: "PERIOD_TYPE_MONTH" }, creditUsagePercent: 10 } }).periodo, "mês");
  // Antigo: usado / limite, mensal, renova no fim do período de cobrança.
  assert.deepEqual(lerBilling({ config: { used: { val: 250 }, monthlyLimit: { val: 1000 }, billingPeriodEnd: "2026-12-31T00:00:00Z" } }), {
    plano: null,
    uso: { percent: 25, resetsAt: "2026-12-31T00:00:00Z" },
    periodo: "mês",
  });
  // proto3 omite o zero.
  assert.deepEqual(lerBilling({ config: { currentPeriod: { type: "PERIOD_TYPE_WEEK" } } }).uso, { percent: 0, resetsAt: null });
  assert.equal(lerBilling({}).uso, null);
  assert.equal(lerBilling({ config: { monthlyLimit: { val: 0 } } }).uso.percent, 0);
});

test("nomeDe", () => {
  assert.equal(nomeDe({ id: "default", email: "ana@x.ai" }), "ana");
  assert.equal(nomeDe({ id: "default" }), "Grok");
  assert.equal(nomeDe({ id: "abcd1234" }), "Grok abcd");
});

// ---------- Contas, com a API do Coliseu falsa ----------

const BOM = JSON.stringify({ s: { key: "tok", user_id: "u1", email: "ana@x.ai", expires_at: "2999-01-01T00:00:00Z" } });

function falso({ arquivos = {}, resposta = () => ({ status: 200, statusTexto: "200 OK", corpo: JSON.stringify({ config: { creditUsagePercent: 30 } }) }), env = {}, instalado = true } = {}) {
  const chamadas = { http: [], criarPasta: [], remover: [] };
  const pastas = new Set(Object.keys(arquivos).map((p) => p.split("/").slice(0, -1).join("/")));
  const api = {
    env: async (n) => env[n] ?? null,
    existe: async (p) => p in arquivos || pastas.has(p),
    ler: async (p) => arquivos[p] ?? null,
    listar: async (pasta) =>
      [...new Set([...pastas].filter((p) => p.startsWith(`${pasta}/`)).map((p) => p.slice(pasta.length + 1).split("/")[0]))].map((nome) => ({ nome, pasta: true })),
    caminho: async (p) => p.replace("~", "/home/teste").replace("{coliseu}", "/home/teste/.local/share/coliseu"),
    criarPasta: async (p) => void chamadas.criarPasta.push(p),
    remover: async (p) => void chamadas.remover.push(p),
    instalado: async () => instalado,
    http: async (url, op) => {
      chamadas.http.push({ url, op });
      const r = resposta(chamadas.http.length);
      if (r instanceof Error) throw r.message;
      return r;
    },
  };
  return { api, chamadas };
}

test("conta padrão e adicionadas, com os headers do CLI", async () => {
  const { api, chamadas } = falso({ arquivos: { "~/.grok/auth.json": BOM, "{coliseu}/grok/bbbb2222/auth.json": BOM, "{coliseu}/grok/aaaa1111/x": "" } });
  const v = await criarContas(api).listar();
  assert.deepEqual(v.map((c) => c.id), ["default", "aaaa1111", "bbbb2222"]);
  assert.equal(v[0].home, "/home/teste/.grok");
  assert.equal(v[0].usage.percent, 30);
  assert.equal(v[1].loggedIn, false);
  assert.equal(v[1].error, "não logado — rode o login desta conta");
  assert.equal(chamadas.http.length, 2);
  const { url, op } = chamadas.http[0];
  assert.equal(url, "https://cli-chat-proxy.grok.com/v1/billing?format=credits");
  assert.deepEqual(op.headers, { Authorization: "Bearer tok", "X-XAI-Token-Auth": "xai-grok-cli", "x-userid": "u1", "User-Agent": "coliseu/0.1" });
});

test("GROK_HOME muda a conta padrão", async () => {
  const { api } = falso({ arquivos: { "/outro/auth.json": BOM }, env: { GROK_HOME: "/outro" } });
  const v = await criarContas(api).listar();
  assert.equal(v[0].id, "default");
  assert.equal(v[0].home, "/outro");
});

test("token expirado não consulta", async () => {
  const exp = JSON.stringify({ s: { key: "t", user_id: "u", expires_at: "2000-01-01T00:00:00Z" } });
  const { api, chamadas } = falso({ arquivos: { "~/.grok/auth.json": exp } });
  const [c] = await criarContas(api).listar();
  assert.equal(c.error, "token expirado — abra o grok nesta conta para renovar");
  assert.equal(c.loggedIn, true);
  assert.equal(chamadas.http.length, 0);
});

test("erro HTTP mantém o último número bom; cache de 3 min e o forçar", async () => {
  mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  try {
    const { api, chamadas } = falso({
      arquivos: { "~/.grok/auth.json": BOM },
      resposta: (n) =>
        n === 1
          ? { status: 200, statusTexto: "200 OK", corpo: JSON.stringify({ subscriptionTier: "SuperGrok", config: { creditUsagePercent: 55 } }) }
          : n === 2
            ? { status: 401, statusTexto: "401 Unauthorized", corpo: "" }
            : new Error("falha de rede"),
    });
    const contas = criarContas(api);
    assert.equal((await contas.listar())[0].usage.percent, 55);
    // Dentro dos 3 min: não consulta de novo.
    mock.timers.tick(60_000);
    await contas.listar();
    assert.equal(chamadas.http.length, 1);
    // Forçado: consulta; deu 401, fica o número de antes com o erro.
    const [c] = await contas.listar(true);
    assert.equal(chamadas.http.length, 2);
    assert.equal(c.error, "HTTP 401 Unauthorized");
    assert.equal(c.usage.percent, 55);
    assert.equal(c.plan, "SuperGrok");
    // Passados 3 min: consulta sozinho; erro de rede também mantém.
    mock.timers.tick(3 * 60_000);
    const [d] = await contas.listar();
    assert.equal(chamadas.http.length, 3);
    assert.equal(d.error, "falha de rede");
    assert.equal(d.usage.percent, 55);
  } finally {
    mock.timers.reset();
  }
});

test("resposta que não é JSON", async () => {
  const { api } = falso({ arquivos: { "~/.grok/auth.json": BOM }, resposta: () => ({ status: 200, statusTexto: "200 OK", corpo: "<html>" }) });
  const [c] = await criarContas(api).listar();
  assert.match(c.error, /^resposta inválida/);
});

test("URL do billing trocável por variável (só para o teste no Xvfb)", async () => {
  const { api, chamadas } = falso({ arquivos: { "~/.grok/auth.json": BOM }, env: { COLISEU_GROK_BILLING_URL: "http://127.0.0.1:9/b" } });
  await criarContas(api).listar();
  assert.equal(chamadas.http[0].url, "http://127.0.0.1:9/b");
});

test("adicionar e remover: caminhos certos, a padrão não remove", async () => {
  const { api, chamadas } = falso({ instalado: false });
  const contas = criarContas(api);
  const r = await contas.adicionar();
  assert.match(chamadas.criarPasta[0], /^\{coliseu\}\/grok\/[0-9a-f]{8}$/);
  assert.equal(r.home, chamadas.criarPasta[0].replace("{coliseu}", "/home/teste/.local/share/coliseu"));
  assert.equal(r.installed, false);
  await contas.remover("abcd1234");
  assert.deepEqual(chamadas.remover, ["{coliseu}/grok/abcd1234"]);
  await assert.rejects(contas.remover("default"), /grok logout/);
  await assert.rejects(contas.remover("../x"), /id inválido/);
  await assert.rejects(contas.remover(""), /id inválido/);
  assert.equal(chamadas.remover.length, 1);
});
