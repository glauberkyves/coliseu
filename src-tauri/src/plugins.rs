//! Plugins (docs/PLUGINS_SPEC.md): recursos que não vêm no Coliseu. Cada um é
//! uma pasta `<config>/plugins/<id>/` com `manifest.json` e `main.js`; a
//! interface importa o `main.js` e o plugin usa as capacidades daqui, que
//! conferem cada chamada contra as permissões do manifest.
//!
//! Plugins oficiais vêm no pacote (resource `plugins/<id>/`): instalar é copiar
//! de lá, e o Coliseu atualiza por cima quando a versão empacotada é mais nova.

use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs,
    os::unix::fs::PermissionsExt,
    path::{Component, Path, PathBuf},
    sync::Once,
};
use tauri::Manager;

#[derive(Deserialize, Serialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Permissoes {
    /// Hosts aceitos pelo `http` (só https).
    pub http: Vec<String>,
    /// Pastas que o plugin lê e escreve (`~`, `{coliseu}` e `$VAR` no começo).
    pub arquivos: Vec<String>,
    /// Comandos que o `instalado` pode procurar.
    pub comandos: Vec<String>,
    /// Pode abrir terminal com um comando.
    pub terminal: bool,
}

#[derive(Deserialize, Serialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Manifest {
    pub id: String,
    pub nome: String,
    pub versao: String,
    pub descricao: String,
    pub autor: String,
    /// Versão mínima do Coliseu (">=0.8.0").
    pub coliseu: String,
    pub permissoes: Permissoes,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PluginInfo {
    #[serde(flatten)]
    pub manifest: Manifest,
    pub instalado: bool,
    /// Vem no pacote do Coliseu.
    pub oficial: bool,
    /// Manifest inválido ou incompatível: fica desligado.
    pub erro: Option<String>,
}

pub fn plugins_dir() -> PathBuf {
    crate::config::config_dir().join("plugins")
}

/// Plugins oficiais: $COLISEU_PLUGINS_DIR, os dos recursos do pacote, os do
/// projeto (executável em target/<perfil>/coliseu) ou os do build.
fn oficiais_dir() -> PathBuf {
    if let Some(d) = std::env::var_os("COLISEU_PLUGINS_DIR") {
        return PathBuf::from(d);
    }
    if let Some(d) = crate::APP.get().and_then(|a| a.path().resource_dir().ok()).map(|r| r.join("plugins")) {
        if d.is_dir() {
            return d;
        }
    }
    if let Some(d) = std::env::current_exe().ok().and_then(|e| Some(e.parent()?.join("../../../plugins"))) {
        if d.join("grok/manifest.json").is_file() {
            return d;
        }
    }
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../plugins")
}

fn id_valido(id: &str) -> bool {
    !id.is_empty() && id.len() <= 40 && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-') && !id.starts_with('-')
}

/// "1.2.3" → (1, 2, 3); o que não for número vira 0.
fn versao(v: &str) -> (u64, u64, u64) {
    let mut p = v.trim().split(['.', '-', '+']).map(|x| x.parse().unwrap_or(0));
    (p.next().unwrap_or(0), p.next().unwrap_or(0), p.next().unwrap_or(0))
}

/// O Coliseu atende o requisito do manifest (">=x.y.z"; vazio = qualquer)?
fn compativel(req: &str, atual: &str) -> bool {
    let req = req.trim();
    if req.is_empty() || req == "*" {
        return true;
    }
    match req.strip_prefix(">=") {
        Some(min) => versao(atual) >= versao(min),
        None => versao(atual) == versao(req),
    }
}

fn ler_manifest(dir: &Path) -> Result<Manifest, String> {
    let txt = fs::read_to_string(dir.join("manifest.json")).map_err(|_| "sem manifest.json".to_string())?;
    let m: Manifest = serde_json::from_str(&txt).map_err(|e| format!("manifest.json inválido: {e}"))?;
    if !id_valido(&m.id) {
        return Err("id inválido no manifest (use letras minúsculas, números e -)".into());
    }
    if m.nome.trim().is_empty() {
        return Err("manifest sem nome".into());
    }
    if !dir.join("main.js").is_file() {
        return Err("sem main.js".into());
    }
    Ok(m)
}

fn validar(dir: &Path, pasta_id: Option<&str>) -> Result<Manifest, String> {
    let m = ler_manifest(dir)?;
    if pasta_id.is_some_and(|p| p != m.id) {
        return Err(format!("a pasta se chama {} e o manifest diz {}", pasta_id.unwrap_or(""), m.id));
    }
    if !compativel(&m.coliseu, env!("CARGO_PKG_VERSION")) {
        return Err(format!("pede o Coliseu {} (este é o {})", m.coliseu, env!("CARGO_PKG_VERSION")));
    }
    Ok(m)
}

fn oficiais() -> HashMap<String, Manifest> {
    let mut out = HashMap::new();
    for e in fs::read_dir(oficiais_dir()).into_iter().flatten().flatten() {
        let id = e.file_name().to_string_lossy().into_owned();
        if let Ok(m) = ler_manifest(&e.path()) {
            if m.id == id {
                out.insert(id, m);
            }
        }
    }
    out
}

/// Copia `de` para `para` (só arquivos do primeiro nível + subpastas), trocando o que havia.
fn copiar_pasta(de: &Path, para: &Path) -> std::io::Result<()> {
    let tmp = para.with_extension("novo");
    let _ = fs::remove_dir_all(&tmp);
    copiar_rec(de, &tmp)?;
    let _ = fs::remove_dir_all(para);
    fs::rename(&tmp, para)
}

fn copiar_rec(de: &Path, para: &Path) -> std::io::Result<()> {
    fs::create_dir_all(para)?;
    for e in fs::read_dir(de)?.flatten() {
        let t = e.file_type()?;
        let alvo = para.join(e.file_name());
        if t.is_dir() {
            copiar_rec(&e.path(), &alvo)?;
        } else if t.is_file() {
            fs::copy(e.path(), alvo)?;
        }
    }
    Ok(())
}

// ---------- Instalação automática e atualização dos oficiais ----------

/// Plugins oficiais já instalados sozinhos uma vez (quem remove não ganha de novo).
fn auto_marcados() -> Vec<String> {
    fs::read_to_string(plugins_dir().join(".auto")).map(|s| s.lines().map(str::to_owned).collect()).unwrap_or_default()
}

fn auto_marcar(id: &str) {
    let mut v = auto_marcados();
    if !v.iter().any(|x| x == id) {
        v.push(id.to_owned());
        let _ = fs::write(plugins_dir().join(".auto"), v.join("\n"));
    }
}

/// Quem já usava o Grok antes de ele virar plugin: tem alguma conta dele.
fn usa_grok() -> bool {
    let padrao = std::env::var_os("GROK_HOME").map(PathBuf::from).unwrap_or_else(|| crate::config::home().join(".grok"));
    padrao.join("auth.json").is_file()
        || fs::read_dir(crate::accounts::base().join("grok")).into_iter().flatten().flatten().any(|e| e.path().is_dir())
}

/// Na abertura: atualiza os oficiais instalados e instala o Grok de quem já o usava.
fn preparar() {
    let _ = fs::create_dir_all(plugins_dir());
    for (id, m) in oficiais() {
        let dir = plugins_dir().join(&id);
        let instalado = ler_manifest(&dir).ok();
        let auto = id == "grok" && instalado.is_none() && !auto_marcados().contains(&id) && usa_grok();
        let mais_novo = instalado.as_ref().is_some_and(|i| versao(&m.versao) > versao(&i.versao));
        if auto || mais_novo {
            if copiar_pasta(&oficiais_dir().join(&id), &dir).is_ok() && auto {
                auto_marcar(&id);
            }
        } else if instalado.is_some() {
            // Instalado à mão: não instala sozinho depois de removido.
            auto_marcar(&id);
        }
    }
}

static PREPARAR: Once = Once::new();

pub fn listar() -> Vec<PluginInfo> {
    PREPARAR.call_once(preparar);
    let ofs = oficiais();
    let mut out: Vec<PluginInfo> = Vec::new();
    let mut ids: Vec<String> = fs::read_dir(plugins_dir())
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.path().is_dir())
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|id| !id.starts_with('.') && !id.ends_with(".novo"))
        .collect();
    ids.sort();
    for id in ids {
        let dir = plugins_dir().join(&id);
        let (manifest, erro) = match validar(&dir, Some(&id)) {
            Ok(m) => (m, None),
            Err(e) => (ler_manifest(&dir).unwrap_or(Manifest { id: id.clone(), nome: id.clone(), ..Default::default() }), Some(e)),
        };
        out.push(PluginInfo { oficial: ofs.contains_key(&id), manifest, instalado: true, erro });
    }
    let mut faltam: Vec<_> = ofs.into_iter().filter(|(id, _)| !out.iter().any(|p| &p.manifest.id == id)).collect();
    faltam.sort_by(|a, b| a.0.cmp(&b.0));
    for (_, m) in faltam {
        out.push(PluginInfo { manifest: m, instalado: false, oficial: true, erro: None });
    }
    out
}

fn manifest_instalado(id: &str) -> Result<Manifest, String> {
    if !id_valido(id) {
        return Err("plugin inválido".into());
    }
    validar(&plugins_dir().join(id), Some(id))
}

pub fn codigo(id: &str) -> Result<String, String> {
    manifest_instalado(id)?;
    fs::read_to_string(plugins_dir().join(id).join("main.js")).map_err(|e| e.to_string())
}

pub fn instalar_oficial(id: &str) -> Result<(), String> {
    if !oficiais().contains_key(id) {
        return Err("não há plugin oficial com esse nome".into());
    }
    fs::create_dir_all(plugins_dir()).map_err(|e| e.to_string())?;
    copiar_pasta(&oficiais_dir().join(id), &plugins_dir().join(id)).map_err(|e| e.to_string())?;
    auto_marcar(id);
    Ok(())
}

/// Lê o manifest de uma pasta qualquer (para mostrar antes de instalar).
pub fn ver_pasta(pasta: &str) -> Result<Manifest, String> {
    validar(Path::new(pasta), None)
}

pub fn instalar_pasta(pasta: &str) -> Result<Manifest, String> {
    let m = ver_pasta(pasta)?;
    fs::create_dir_all(plugins_dir()).map_err(|e| e.to_string())?;
    copiar_pasta(Path::new(pasta), &plugins_dir().join(&m.id)).map_err(|e| e.to_string())?;
    auto_marcar(&m.id);
    Ok(m)
}

/// Apaga a pasta do plugin (os dados dele, como as contas do Grok, ficam).
pub fn remover(id: &str) -> Result<(), String> {
    if !id_valido(id) {
        return Err("plugin inválido".into());
    }
    let dir = plugins_dir().join(id);
    if !dir.is_dir() {
        return Err("plugin não instalado".into());
    }
    fs::remove_dir_all(dir).map_err(|e| e.to_string())
}

// ---------- Capacidades (cada chamada conferida contra o manifest) ----------

/// `~`, `{coliseu}` e `$VAR` no começo do caminho. None: variável não definida.
fn expandir(p: &str) -> Option<PathBuf> {
    if p == "~" {
        return Some(crate::config::home());
    }
    if let Some(r) = p.strip_prefix("~/") {
        return Some(crate::config::home().join(r));
    }
    if let Some(r) = p.strip_prefix("{coliseu}") {
        return Some(crate::accounts::base().join(r.trim_start_matches('/')));
    }
    if let Some(r) = p.strip_prefix('$') {
        let (nome, resto) = r.split_once('/').unwrap_or((r, ""));
        let v = std::env::var_os(nome).filter(|v| !v.is_empty())?;
        let base = PathBuf::from(v);
        return Some(if resto.is_empty() { base } else { base.join(resto) });
    }
    Some(PathBuf::from(p))
}

fn sem_pontos(p: &Path) -> bool {
    p.is_absolute() && p.components().all(|c| !matches!(c, Component::ParentDir | Component::CurDir))
}

/// Caminho dentro de alguma pasta permitida: (caminho, raiz).
fn caminho_permitido(perm: &Permissoes, caminho: &str) -> Result<(PathBuf, PathBuf), String> {
    let p = expandir(caminho).ok_or_else(|| format!("variável não definida em {caminho}"))?;
    if !sem_pontos(&p) {
        return Err(format!("caminho recusado: {caminho}"));
    }
    for raiz in perm.arquivos.iter().filter_map(|a| expandir(a)) {
        if sem_pontos(&raiz) && p.starts_with(&raiz) {
            return Ok((p, raiz));
        }
    }
    Err(format!("fora das pastas permitidas: {caminho}"))
}

fn perm(id: &str) -> Result<Permissoes, String> {
    Ok(manifest_instalado(id)?.permissoes)
}

const LIMITE_LEITURA: u64 = 5 * 1024 * 1024;

pub fn ler(id: &str, caminho: &str) -> Result<Option<String>, String> {
    let (p, _) = caminho_permitido(&perm(id)?, caminho)?;
    match fs::metadata(&p) {
        Err(_) => Ok(None),
        Ok(m) if m.len() > LIMITE_LEITURA => Err("arquivo grande demais".into()),
        Ok(_) => fs::read_to_string(&p).map(Some).map_err(|e| e.to_string()),
    }
}

#[derive(Serialize)]
pub struct Entrada {
    nome: String,
    pasta: bool,
}

pub fn listar_pasta(id: &str, caminho: &str) -> Result<Vec<Entrada>, String> {
    let (p, _) = caminho_permitido(&perm(id)?, caminho)?;
    let mut v: Vec<Entrada> = fs::read_dir(&p)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| Entrada { nome: e.file_name().to_string_lossy().into_owned(), pasta: e.path().is_dir() })
        .collect();
    v.sort_by(|a, b| a.nome.cmp(&b.nome));
    Ok(v)
}

/// Caminho completo (ex.: para pôr numa variável de ambiente de um comando).
pub fn caminho(id: &str, caminho: &str) -> Result<String, String> {
    Ok(caminho_permitido(&perm(id)?, caminho)?.0.to_string_lossy().into_owned())
}

pub fn existe(id: &str, caminho: &str) -> Result<bool, String> {
    let (p, _) = caminho_permitido(&perm(id)?, caminho)?;
    Ok(p.exists())
}

pub fn criar_pasta(id: &str, caminho: &str) -> Result<(), String> {
    let (p, _) = caminho_permitido(&perm(id)?, caminho)?;
    fs::create_dir_all(&p).map_err(|e| e.to_string())?;
    fs::set_permissions(&p, fs::Permissions::from_mode(0o700)).map_err(|e| e.to_string())
}

pub fn remover_caminho(id: &str, caminho: &str) -> Result<(), String> {
    let (p, raiz) = caminho_permitido(&perm(id)?, caminho)?;
    if p == raiz {
        return Err("a pasta declarada no manifest não pode ser apagada".into());
    }
    if p.is_dir() {
        fs::remove_dir_all(&p)
    } else {
        fs::remove_file(&p)
    }
    .map_err(|e| e.to_string())
}

pub fn instalado(id: &str, cmd: &str) -> Result<bool, String> {
    if !perm(id)?.comandos.iter().any(|c| c == cmd) {
        return Err(format!("comando não declarado no manifest: {cmd}"));
    }
    let home = crate::config::home();
    Ok(std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).any(|d| d.join(cmd).is_file() && !d.to_string_lossy().contains("cmux.app")))
        .unwrap_or(false)
        || home.join(format!(".{cmd}/bin/{cmd}")).is_file()
        || home.join(".local/bin").join(cmd).is_file())
}

/// Só no build de testes: COLISEU_TESTE_HTTP=1 deixa usar http://127.0.0.1 (servidor falso).
fn http_teste(url: &reqwest::Url) -> bool {
    cfg!(debug_assertions) && std::env::var_os("COLISEU_TESTE_HTTP").is_some() && url.scheme() == "http" && url.host_str() == Some("127.0.0.1")
}

fn url_permitida(perm: &Permissoes, url: &str) -> Result<reqwest::Url, String> {
    let u = reqwest::Url::parse(url).map_err(|_| format!("URL inválida: {url}"))?;
    if http_teste(&u) {
        return Ok(u);
    }
    if u.scheme() != "https" {
        return Err("só https".into());
    }
    let host = u.host_str().unwrap_or("");
    if !perm.http.iter().any(|h| h.eq_ignore_ascii_case(host)) {
        return Err(format!("host não declarado no manifest: {host}"));
    }
    Ok(u)
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct HttpOpcoes {
    metodo: Option<String>,
    headers: HashMap<String, String>,
    corpo: Option<String>,
    timeout_ms: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpResposta {
    status: u16,
    /// "401 Unauthorized"
    status_texto: String,
    corpo: String,
}

pub async fn http(id: &str, url: &str, op: HttpOpcoes) -> Result<HttpResposta, String> {
    let u = url_permitida(&perm(id)?, url)?;
    let metodo = reqwest::Method::from_bytes(op.metodo.as_deref().unwrap_or("GET").to_ascii_uppercase().as_bytes()).map_err(|_| "método inválido".to_string())?;
    let mut req = reqwest::Client::new()
        .request(metodo, u)
        .timeout(std::time::Duration::from_millis(op.timeout_ms.unwrap_or(15_000).clamp(1_000, 60_000)));
    for (k, v) in op.headers {
        req = req.header(k, v);
    }
    if let Some(c) = op.corpo {
        req = req.body(c);
    }
    let r = req.send().await.map_err(|e| e.to_string())?;
    let status = r.status();
    let corpo = r.text().await.map_err(|e| e.to_string())?;
    Ok(HttpResposta { status: status.as_u16(), status_texto: status.to_string(), corpo })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn perm() -> Permissoes {
        Permissoes {
            http: vec!["api.exemplo.com".into()],
            arquivos: vec!["~/.exemplo".into(), "{coliseu}/exemplo".into(), "$COLISEU_TESTE_NAO_EXISTE".into()],
            comandos: vec!["exemplo".into()],
            terminal: false,
        }
    }

    #[test]
    fn caminhos() {
        let p = perm();
        let home = crate::config::home();
        assert_eq!(caminho_permitido(&p, "~/.exemplo/auth.json").unwrap().0, home.join(".exemplo/auth.json"));
        assert_eq!(caminho_permitido(&p, "~/.exemplo").unwrap().1, home.join(".exemplo"));
        assert!(caminho_permitido(&p, "{coliseu}/exemplo/abc").is_ok());
        // Fora das pastas, com .., relativo, prefixo parecido, variável sem valor.
        assert!(caminho_permitido(&p, "~/.ssh/id_rsa").is_err());
        assert!(caminho_permitido(&p, "~/.exemplo/../.ssh/id_rsa").is_err());
        assert!(caminho_permitido(&p, "~/.exemplo/x/../../.ssh").is_err());
        assert!(caminho_permitido(&p, ".exemplo/x").is_err());
        assert!(caminho_permitido(&p, "~/.exemplo-outro/x").is_err());
        assert!(caminho_permitido(&p, "$COLISEU_TESTE_NAO_EXISTE/x").is_err());
        assert!(caminho_permitido(&p, "/etc/passwd").is_err());
    }

    #[test]
    fn urls() {
        let p = perm();
        assert!(url_permitida(&p, "https://api.exemplo.com/v1/x?y=1").is_ok());
        assert!(url_permitida(&p, "https://API.exemplo.com/").is_ok());
        assert!(url_permitida(&p, "http://api.exemplo.com/").is_err());
        assert!(url_permitida(&p, "https://outro.com/").is_err());
        assert!(url_permitida(&p, "https://api.exemplo.com.outro.com/").is_err());
        assert!(url_permitida(&p, "https://x@outro.com/").is_err());
        assert!(url_permitida(&p, "file:///etc/passwd").is_err());
        assert!(url_permitida(&p, "nada").is_err());
    }

    #[test]
    fn versoes() {
        assert!(compativel(">=0.7.0", "0.8.0"));
        assert!(compativel(">=0.8.0", "0.8.0"));
        assert!(!compativel(">=0.9.0", "0.8.1"));
        assert!(compativel(">=0.10.0", "0.10.2"));
        assert!(!compativel(">=0.10.0", "0.9.9"));
        assert!(compativel("", "0.1.0"));
        assert!(versao("1.0.10") > versao("1.0.9"));
    }

    #[test]
    fn ids() {
        assert!(id_valido("grok"));
        assert!(id_valido("meu-plugin2"));
        assert!(!id_valido("../x"));
        assert!(!id_valido("Grok"));
        assert!(!id_valido(""));
        assert!(!id_valido("-x"));
        assert!(!id_valido("a/b"));
    }

    #[test]
    fn manifest_e_copia() {
        let tmp = std::env::temp_dir().join(format!("coliseu-plugin-teste-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        let de = tmp.join("origem");
        fs::create_dir_all(&de).unwrap();
        fs::write(de.join("manifest.json"), r#"{"id":"exemplo","nome":"Exemplo","versao":"1.0.0","coliseu":">=0.1.0"}"#).unwrap();
        assert_eq!(validar(&de, None).unwrap_err(), "sem main.js");
        fs::write(de.join("main.js"), "export default () => {}").unwrap();
        assert_eq!(validar(&de, None).unwrap().id, "exemplo");
        assert!(validar(&de, Some("outro")).is_err());
        fs::write(de.join("manifest.json"), r#"{"id":"exemplo","nome":"Exemplo","coliseu":">=99.0.0"}"#).unwrap();
        assert!(validar(&de, None).unwrap_err().contains("pede o Coliseu"));
        fs::write(de.join("manifest.json"), "{").unwrap();
        assert!(validar(&de, None).unwrap_err().contains("inválido"));
        let para = tmp.join("destino");
        fs::create_dir_all(&para).unwrap();
        fs::write(para.join("velho.js"), "x").unwrap();
        copiar_pasta(&de, &para).unwrap();
        assert!(para.join("main.js").is_file() && !para.join("velho.js").exists());
        let _ = fs::remove_dir_all(&tmp);
    }
}
