// Plugins (docs/PLUGINS_SPEC.md): recursos que não vêm no Coliseu. O backend
// lista as pastas e confere as permissões; aqui o main.js de cada plugin é
// importado (por um Blob) e recebe a API `coliseu` para se registrar como recurso.
import { invoke } from "@tauri-apps/api/core";
import { getVersion } from "@tauri-apps/api/app";
import { age, bar, fecharContas, peak, redesenharContas } from "./accounts";
import { avisar, confirmar } from "./dialogos";
import { t } from "./i18n";
import { icon, type IconName } from "./icons";
import { esc } from "./labels";
import { desregistrar, ligado, recursos, registrado, registrar, type Host, type Recurso } from "./recursos";
import { api } from "./transport";

export interface Permissoes {
  http: string[];
  arquivos: string[];
  comandos: string[];
  terminal: boolean;
}

export interface PluginInfo {
  id: string;
  nome: string;
  versao: string;
  descricao: string;
  autor: string;
  coliseu: string;
  permissoes: Permissoes;
  instalado: boolean;
  oficial: boolean;
  erro?: string | null;
}

let infos: PluginInfo[] = [];
/** Erro ao carregar ou ativar (o manifest estava certo, o código não). */
const errosJs = new Map<string, string>();
let host: Host | null = null;
let abrirTerminal: (cmd: string, executar: boolean) => void = () => {};

/** Na abertura do app do PC: lista, importa e ativa os plugins instalados. */
export async function carregarPlugins(h: Host, terminal: typeof abrirTerminal) {
  if (!api.native) return;
  host = h;
  abrirTerminal = terminal;
  await recarregarLista();
  for (const p of infos.filter((p) => p.instalado && !p.erro && !registrado(p.id))) await carregar(p);
}

async function recarregarLista() {
  infos = await invoke<PluginInfo[]>("plugins_listar").catch((e) => {
    console.error("plugins:", e);
    return [];
  });
}

async function carregar(p: PluginInfo) {
  errosJs.delete(p.id);
  let url = "";
  try {
    const codigo = await invoke<string>("plugin_codigo", { id: p.id });
    url = URL.createObjectURL(new Blob([codigo], { type: "text/javascript" }));
    const mod = await import(/* @vite-ignore */ url);
    if (typeof mod.default !== "function") throw new Error("o main.js não exporta uma função (export default)");
    await mod.default(criarApi(p, await getVersion().catch(() => "")));
    if (!registrado(p.id)) throw new Error("o plugin não chamou coliseu.registrar()");
  } catch (e) {
    console.error(`plugin ${p.id}:`, e);
    errosJs.set(p.id, String(e instanceof Error ? e.message : e));
  } finally {
    if (url) URL.revokeObjectURL(url);
  }
}

/** Erros dentro do plugin não derrubam o app: ficam no console e na aba Recursos. */
function blindar<A extends unknown[], R>(id: string, nome: string, f: ((...a: A) => R) | undefined, padrao: R) {
  if (!f) return undefined;
  return (...a: A): R => {
    try {
      return f(...a);
    } catch (e) {
      console.error(`plugin ${id} (${nome}):`, e);
      return padrao;
    }
  };
}

function criarApi(p: PluginInfo, versaoColiseu: string) {
  const id = p.id;
  const chamar = <T>(cmd: string, args: Record<string, unknown> = {}) => invoke<T>(cmd, { id, ...args });
  return {
    id,
    versao: versaoColiseu,
    plataforma: navigator.platform.toLowerCase().includes("mac") ? "mac" : "linux",

    /** Registra o recurso do plugin (o mesmo contrato dos internos; o id é o do manifest). */
    registrar(r: Partial<Recurso> & { ligar(h: Host): void }) {
      if (registrado(id)) throw new Error("o plugin já se registrou");
      const rec: Recurso = {
        ...r,
        id,
        nome: r.nome ?? p.nome,
        descricao: r.descricao ?? p.descricao,
        icone: (r.icone ?? "blocks") as IconName,
        plugin: true,
        disponivel: blindar(id, "disponivel", r.disponivel, false) ?? (() => true),
        ligar: blindar(id, "ligar", r.ligar, undefined)!,
        desligar: blindar(id, "desligar", r.desligar ?? (() => true), true)!,
        rodape: blindar(id, "rodape", r.rodape, []),
        marca: blindar(id, "marca", r.marca, ""),
      };
      registrar(rec);
    },
    /** Dados novos: redesenha o rodapé e a seção do plugin na janela de Contas. */
    redesenhar: redesenharContas,

    ui: {
      barra: bar,
      pico: peak,
      idade: age,
      esc,
      icone: (nome: IconName, tamanho?: number) => icon(nome, tamanho),
      confirmar,
      avisar,
      toast: (msg: string, ms?: number) => host?.toast(msg, ms),
    },

    http: (url: string, opcoes?: { metodo?: string; headers?: Record<string, string>; corpo?: string; timeoutMs?: number }) =>
      chamar<{ status: number; statusTexto: string; corpo: string }>("plugin_http", { url, opcoes }),
    /** Conteúdo do arquivo ou null se não existe. */
    ler: (caminho: string) => chamar<string | null>("plugin_ler", { caminho }),
    listar: (pasta: string) => chamar<{ nome: string; pasta: boolean }[]>("plugin_listar_pasta", { caminho: pasta }),
    existe: (caminho: string) => chamar<boolean>("plugin_existe", { caminho }),
    /** Caminho completo (`~`, `{coliseu}` e `$VAR` expandidos), dentro das pastas permitidas. */
    caminho: (caminho: string) => chamar<string>("plugin_caminho", { caminho }),
    criarPasta: (caminho: string) => chamar<void>("plugin_criar_pasta", { caminho }),
    remover: (caminho: string) => chamar<void>("plugin_remover_caminho", { caminho }),
    instalado: (cmd: string) => chamar<boolean>("plugin_instalado", { cmd }),
    /** Abre um terminal no grupo ativo e digita `cmd` (Enter só se `executar`). */
    abrirTerminal(cmd: string, executar: boolean) {
      if (!p.permissoes.terminal) throw new Error("o manifest não pede permissão de terminal");
      fecharContas();
      abrirTerminal(cmd, executar);
    },
    notificar: (titulo: string, corpo: string) => api.notify(titulo, corpo, undefined, false),
    env: (nome: string) => invoke<string | null>("plugin_env", { nome }),
  };
}

// ---------- Configurações → Recursos → Plugins ----------

const lista = (v: string[]) => v.map((x) => `<code>${esc(x)}</code>`).join(", ");

function permissoesHtml(pm: Permissoes) {
  const itens = [
    pm.http.length ? t("Internet: {list}", { list: lista(pm.http) }) : "",
    pm.arquivos.length ? t("Arquivos: {list}", { list: lista(pm.arquivos) }) : "",
    pm.comandos.length ? t("Procura os comandos: {list}", { list: lista(pm.comandos) }) : "",
    pm.terminal ? t("Abre terminais com comandos") : "",
  ].filter(Boolean);
  return itens.length ? `<ul class="plug-perm">${itens.map((i) => `<li>${i}</li>`).join("")}</ul>` : `<p class="hint">${t("Não pede nenhuma permissão.")}</p>`;
}

let abertoPerm: string | null = null;

/** HTML da seção Plugins (só no app do PC). */
export function secaoPlugins(): string {
  if (!api.native) return "";
  const instalados = infos.filter((p) => p.instalado);
  const oficiais = infos.filter((p) => !p.instalado && p.oficial);
  const linha = (p: PluginInfo) => {
    const erro = p.erro ?? errosJs.get(p.id);
    const rodando = registrado(p.id);
    const rec = recursos().find((r) => r.id === p.id);
    return `<div class="row rec-row plug-row" data-plugin="${esc(p.id)}">
      <span class="rec-ic">${rec?.marca?.(16) || icon(rec?.icone ?? "blocks", 16)}</span>
      <span class="tl"><b>${esc(p.nome)} <span class="plug-tag">plugin</span></b>
        <small>${esc(p.descricao)}</small>
        <small class="plug-meta">v${esc(p.versao)}${p.autor ? ` · ${esc(p.autor)}` : ""}
          · <button class="link" data-plug="perm">${t("Permissões")}</button> · <button class="link" data-plug="remover">${t("Remover")}</button></small>
        ${erro ? `<small class="plug-erro">${esc(erro)}</small>` : ""}
        ${abertoPerm === p.id ? permissoesHtml(p.permissoes) : ""}</span>
      ${rodando ? `<label class="toggle plug-sw"><input type="checkbox" data-recurso="${esc(p.id)}" ${ligado(p.id) ? "checked" : ""} /><span class="sw"></span></label>` : ""}
    </div>`;
  };
  const oficial = (p: PluginInfo) => `<div class="row rec-row plug-row" data-plugin="${esc(p.id)}">
      <span class="rec-ic">${icon("blocks", 16)}</span>
      <span class="tl"><b>${esc(p.nome)}</b><small>${esc(p.descricao)}</small></span>
      <button class="btn sm" data-plug="instalar">${t("Instalar")}</button>
    </div>`;
  return `<div id="plugins-sec">
    <h4 class="sec">Plugins</h4>
    <p class="hint" style="margin:0 0 8px">${t("Recursos que não vêm no Coliseu. Instale só plugins de quem você confia: eles rodam junto com o app.")}</p>
    ${instalados.length ? `<div class="group-box">${instalados.map(linha).join("")}</div>` : `<p class="hint">${t("Nenhum plugin instalado.")}</p>`}
    ${oficiais.length ? `<div class="label" style="margin-top:12px">${t("Plugins oficiais")}</div><div class="group-box">${oficiais.map(oficial).join("")}</div>` : ""}
    <button class="btn ghost" data-plug="pasta" style="margin-top:10px">${icon("folder", 14)} ${t("Instalar de uma pasta…")}</button>
  </div>`;
}

/** Cliques da seção Plugins; `redesenhar` refaz a página das Configurações. */
export async function cliquePlugins(alvo: HTMLElement, redesenhar: () => void): Promise<boolean> {
  const act = alvo.closest<HTMLElement>("[data-plug]")?.dataset.plug;
  if (!act) return false;
  const id = alvo.closest<HTMLElement>("[data-plugin]")?.dataset.plugin;
  const p = infos.find((x) => x.id === id);
  if (act === "perm" && id) {
    abertoPerm = abertoPerm === id ? null : id;
    redesenhar();
  } else if (act === "instalar" && p) {
    try {
      await invoke("plugin_instalar_oficial", { id: p.id });
      await recarregarLista();
      const novo = infos.find((x) => x.id === p.id);
      if (novo && !novo.erro) await carregar(novo);
    } catch (e) {
      void avisar(String(e));
    }
    redesenhar();
  } else if (act === "remover" && p) {
    if (!(await confirmar(t("Remover o plugin <b>{name}</b>?\n\nOs dados dele ficam (dá para instalar de novo depois sem perder nada).", { name: esc(p.nome) }), t("Remover")))) return true;
    try {
      await desregistrar(p.id);
      await invoke("plugin_remover", { id: p.id });
    } catch (e) {
      void avisar(String(e));
    }
    await recarregarLista();
    redesenhar();
  } else if (act === "pasta") {
    const pasta = await api.pickFolder();
    if (!pasta) return true;
    try {
      const m = await invoke<PluginInfo>("plugin_ver_pasta", { pasta });
      const ja = infos.find((x) => x.id === m.id && x.instalado);
      const ok = await confirmar(
        t("Instalar <b>{name}</b> v{version}", { name: esc(m.nome), version: esc(m.versao) }) +
          (m.autor ? t(" de <b>{author}</b>", { author: esc(m.autor) }) : "") +
          "?" +
          (ja ? t(" (substitui o instalado)") : "") +
          `\n\n${permissoesHtml(m.permissoes)}` +
          `\n\n${t("O plugin roda junto com o Coliseu: instale só se confia em quem fez.")}`,
        t("Instalar"),
      );
      if (!ok) return true;
      if (ja) await desregistrar(m.id);
      await invoke("plugin_instalar_pasta", { pasta });
      await recarregarLista();
      const novo = infos.find((x) => x.id === m.id);
      if (novo && !novo.erro) await carregar(novo);
    } catch (e) {
      void avisar(String(e));
    }
    redesenhar();
  }
  return true;
}
