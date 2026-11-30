//! Navegador: deixa o Claude controlar o Chrome do usuário pelo Chrome DevTools
//! MCP (caminho principal, independe da conta) e confere a extensão Claude in
//! Chrome (opcional). Ver docs/NAVEGADOR_SPEC.md.
use crate::config::home;
use serde::Serialize;
use serde_json::Value;
use std::{
    fs,
    net::{SocketAddr, TcpStream},
    path::PathBuf,
    process::{Command, Stdio},
    time::Duration,
};

/// Versão mínima para o `--autoConnect` (conectar ao Chrome já aberto).
const VERSAO_MIN: u32 = 144;
const EXTENSAO: &str = "fcoeoabgfenejglbffodgkkbkcdhcgfn";
const MCP_NOME: &str = "chrome-devtools";
const MCP_CMD: &str = "claude mcp add chrome-devtools --scope user -- npx chrome-devtools-mcp@latest --autoConnect";
/// Binários do Chrome e a pasta de dados de cada um.
const CHROMES: &[(&str, &str)] = &[
    ("google-chrome", "google-chrome"),
    ("google-chrome-stable", "google-chrome"),
    ("chromium", "chromium"),
    ("chromium-browser", "chromium"),
];

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Check {
    /// Binário do Chrome encontrado (None: não instalado).
    pub chrome: Option<String>,
    pub versao: Option<String>,
    /// 144 ou mais novo.
    pub versao_ok: bool,
    pub aberto: bool,
    /// Depuração remota ligada (chrome://inspect/#remote-debugging).
    pub depuracao: bool,
    /// chrome-devtools no ~/.claude.json.
    pub mcp: bool,
    /// O MCP está com --autoConnect (usa o Chrome já aberto).
    pub mcp_auto: bool,
    pub node: bool,
    /// Extensão Claude in Chrome instalada (opcional).
    pub extensao: bool,
    /// Conector da extensão com o Claude Code (criado pelo /chrome).
    pub conector: bool,
    /// Comando para ligar o MCP (para copiar).
    pub comando: String,
}

fn chrome() -> Option<(&'static str, &'static str, String)> {
    CHROMES.iter().find_map(|(bin, pasta)| {
        let o = Command::new(bin).arg("--version").stdin(Stdio::null()).stderr(Stdio::null()).output().ok()?;
        o.status.success().then(|| (*bin, *pasta, String::from_utf8_lossy(&o.stdout).trim().to_owned()))
    })
}

/// "Google Chrome 158.0.8127.88" → 158
fn maior(versao: &str) -> Option<u32> {
    versao.split_whitespace().find(|p| p.chars().next().is_some_and(|c| c.is_ascii_digit()))?.split('.').next()?.parse().ok()
}

fn dados(pasta: &str) -> PathBuf {
    home().join(".config").join(pasta)
}

/// O Chrome grava a porta em DevToolsActivePort; o arquivo pode sobrar, então confere a porta.
fn depuracao(pasta: &str) -> bool {
    let Ok(s) = fs::read_to_string(dados(pasta).join("DevToolsActivePort")) else { return false };
    let Some(porta) = s.lines().next().and_then(|l| l.trim().parse::<u16>().ok()) else { return false };
    TcpStream::connect_timeout(&SocketAddr::from(([127, 0, 0, 1], porta)), Duration::from_millis(400)).is_ok()
}

fn mcp() -> (bool, bool) {
    let v: Value = fs::read_to_string(home().join(".claude.json")).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
    let s = &v["mcpServers"][MCP_NOME];
    if s.is_null() {
        return (false, false);
    }
    let auto = s["args"].as_array().is_some_and(|a| a.iter().any(|x| x == "--autoConnect"));
    (true, auto)
}

fn extensao(pasta: &str) -> bool {
    let Ok(rd) = fs::read_dir(dados(pasta)) else { return false };
    rd.flatten().any(|p| p.path().join("Extensions").join(EXTENSAO).is_dir())
}

pub fn check() -> Check {
    let mut c = Check { comando: MCP_CMD.into(), ..Default::default() };
    let pasta = match chrome() {
        Some((bin, pasta, versao)) => {
            c.versao_ok = maior(&versao).is_some_and(|m| m >= VERSAO_MIN);
            c.chrome = Some(bin.into());
            c.versao = Some(versao);
            pasta
        }
        None => "google-chrome",
    };
    c.aberto = ["chrome", "chromium"]
        .iter()
        .any(|n| Command::new("pgrep").args(["-x", n]).stdout(Stdio::null()).status().is_ok_and(|s| s.success()));
    c.depuracao = depuracao(pasta);
    (c.mcp, c.mcp_auto) = mcp();
    c.node = crate::onboard::tem("npx");
    c.extensao = extensao(pasta);
    c.conector = dados(pasta).join("NativeMessagingHosts/com.anthropic.claude_code_browser_extension.json").is_file();
    c
}

/// Abre a tela da depuração remota no Chrome já aberto (é onde se liga).
pub fn abrir_depuracao() -> Result<(), String> {
    let (bin, _, _) = chrome().ok_or("Chrome não encontrado")?;
    Command::new(bin)
        .arg("chrome://inspect/#remote-debugging")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Liga o Chrome DevTools MCP no Claude Code (vale para todas as contas).
pub fn mcp_add() -> Result<(), String> {
    if mcp().0 {
        return Ok(());
    }
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/bash".into());
    let o = Command::new("timeout")
        .args(["60", &shell, "-lic", &format!("{MCP_CMD} 2>&1")])
        .stdin(Stdio::null())
        .output()
        .map_err(|e| e.to_string())?;
    if mcp().0 {
        return Ok(());
    }
    let saida = String::from_utf8_lossy(&o.stdout);
    let ultima = saida.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("o claude não respondeu");
    Err(format!("não deu para ligar: {ultima}"))
}

// ---------- a extensão não conectou nesta sessão? ----------

/// O que a ferramenta da extensão devolve quando não conecta (conta diferente,
/// extensão fechada ou Chrome sem reiniciar).
const NAO_CONECTADA: &str = "Browser extension is not connected";
const FERRAMENTA: &str = "mcp__claude-in-chrome__";

/// Cache por arquivo: (tamanho lido, resultado).
static CACHE: parking_lot::Mutex<Option<std::collections::HashMap<String, (u64, bool)>>> = parking_lot::Mutex::new(None);

/// O último uso de uma ferramenta da extensão nesta sessão falhou por não conectar.
/// Lê só o fim do arquivo da conversa, e só quando ele muda.
pub fn extensao_desconectada(session_id: &str) -> bool {
    use std::io::{Read, Seek, SeekFrom};
    if session_id.is_empty() {
        return false;
    }
    let Some(path) = crate::context::transcript_status(session_id) else { return false };
    let Ok(tam) = fs::metadata(&path).map(|m| m.len()) else { return false };
    let chave = path.to_string_lossy().into_owned();
    if let Some((lido, r)) = CACHE.lock().get_or_insert_with(Default::default).get(&chave) {
        if *lido == tam {
            return *r;
        }
    }
    let inicio = tam.saturating_sub(512 * 1024);
    let mut texto = String::new();
    if let Ok(mut f) = fs::File::open(&path) {
        if f.seek(SeekFrom::Start(inicio)).is_ok() {
            let mut buf = vec![];
            let _ = f.take(tam - inicio).read_to_end(&mut buf);
            texto = String::from_utf8_lossy(&buf).into_owned();
        }
    }
    let r = desconectada_em(&texto);
    let mut c = CACHE.lock();
    let c = c.get_or_insert_with(Default::default);
    if c.len() > 500 {
        c.clear();
    }
    c.insert(chave, (tam, r));
    r
}

/// Segue a conversa em ordem: guarda os ids das chamadas da extensão e olha o
/// resultado de cada uma; vale o último.
fn desconectada_em(texto: &str) -> bool {
    let mut ids: Vec<String> = vec![];
    let mut off = false;
    let blocos = |linha: &str| -> Vec<Value> {
        serde_json::from_str::<Value>(linha).ok().and_then(|v| v["message"]["content"].as_array().cloned()).unwrap_or_default()
    };
    for linha in texto.lines() {
        if linha.contains(FERRAMENTA) {
            for b in blocos(linha) {
                if b["type"] == "tool_use" && b["name"].as_str().is_some_and(|n| n.starts_with(FERRAMENTA)) {
                    if let Some(id) = b["id"].as_str() {
                        ids.push(id.to_owned());
                    }
                }
            }
        }
        if linha.contains("tool_result") && ids.iter().any(|id| linha.contains(id.as_str())) {
            for b in blocos(linha) {
                if b["type"] == "tool_result" && b["tool_use_id"].as_str().is_some_and(|id| ids.iter().any(|x| x == id)) {
                    off = b["content"].to_string().contains(NAO_CONECTADA);
                }
            }
        }
    }
    off
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn versao_do_chrome() {
        assert_eq!(maior("Google Chrome 158.0.8127.88"), Some(158));
        assert_eq!(maior("Chromium 143.0.1 snap"), Some(143));
        assert_eq!(maior("sem versão"), None);
    }

    fn uso(id: &str) -> String {
        format!(r#"{{"message":{{"content":[{{"type":"tool_use","id":"{id}","name":"mcp__claude-in-chrome__tabs_context_mcp","input":{{}}}}]}}}}"#)
    }
    fn resultado(id: &str, texto: &str) -> String {
        format!(r#"{{"message":{{"content":[{{"type":"tool_result","tool_use_id":"{id}","content":[{{"type":"text","text":"{texto}"}}]}}]}}}}"#)
    }

    #[test]
    fn extensao_nao_conectada_e_depois_conectada() {
        let falhou = format!("{}\n{}\n", uso("a1"), resultado("a1", "Browser extension is not connected. Please ensure..."));
        assert!(desconectada_em(&falhou));
        let voltou = format!("{falhou}{}\n{}\n", uso("a2"), resultado("a2", "Tab group: 1 tab"));
        assert!(!desconectada_em(&voltou));
        // Outras ferramentas não mexem no estado.
        let outra = r#"{"message":{"content":[{"type":"tool_result","tool_use_id":"x9","content":"Browser extension is not connected"}]}}"#;
        assert!(!desconectada_em(outra));
    }
}

/// Manual: `cargo test --lib navegador::real -- --ignored --nocapture [COLISEU_SESSAO=<id>]`.
#[cfg(test)]
mod real {
    #[test]
    #[ignore]
    fn nesta_maquina() {
        let c = super::check();
        println!("{}", serde_json::to_string_pretty(&c).unwrap());
        if let Ok(s) = std::env::var("COLISEU_SESSAO") {
            println!("extensão desconectada em {s}: {}", super::extensao_desconectada(&s));
        }
    }
}
