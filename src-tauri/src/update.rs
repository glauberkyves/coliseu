//! Atualização pelo git: confere se o ramo do GitHub tem commits novos, roda
//! pull + dependências + build e reinicia o app. Ver docs/UPDATE_SPEC.md.
use serde::Serialize;
use std::{
    io::{BufRead, BufReader, Write},
    path::PathBuf,
    process::{Command, Stdio},
    sync::atomic::{AtomicBool, Ordering},
};
use tauri::{AppHandle, Emitter};

/// Commit de onde este executável foi compilado ("" fora de um clone git).
const BUILT: &str = env!("COLISEU_COMMIT");
static RUNNING: AtomicBool = AtomicBool::new(false);

fn repo() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).parent().map(PathBuf::from).unwrap_or_default()
}

/// Executável atual em …/release/<nome>: devolve (pasta target, nome).
fn exe() -> Option<(PathBuf, String)> {
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?;
    if dir.file_name()? != "release" {
        return None;
    }
    // No Linux, depois de recompilar, o link de /proc vira "coliseu (deleted)".
    let name = exe.file_name()?.to_string_lossy().trim_end_matches(" (deleted)").to_owned();
    Some((dir.parent()?.to_path_buf(), name))
}

fn git(args: &[&str]) -> Option<String> {
    let o = Command::new("git")
        .arg("-C")
        .arg(repo())
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes -o ConnectTimeout=15")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    o.status.success().then(|| String::from_utf8_lossy(&o.stdout).trim().to_owned())
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    /// Commit do executável (curto).
    pub current: String,
    /// Compilado de um clone git com upstream: dá para conferir.
    pub supported: bool,
    /// Commit novo do upstream, se houver atualização.
    pub latest: Option<String>,
    /// Títulos dos commits novos (mais novo primeiro).
    pub changes: Vec<String>,
    /// Motivo para não atualizar sozinho (trabalho local que se perderia).
    pub blocked: Option<String>,
}

pub fn check(fetch: bool) -> Info {
    let mut i = Info { current: BUILT.chars().take(7).collect(), ..Default::default() };
    if BUILT.is_empty() || cfg!(debug_assertions) || exe().is_none() {
        return i;
    }
    if git(&["rev-parse", "--abbrev-ref", "@{u}"]).is_none() {
        return i;
    }
    i.supported = true;
    if fetch {
        let _ = git(&["-c", "http.lowSpeedLimit=1000", "-c", "http.lowSpeedTime=20", "fetch", "--quiet"]);
    }
    let Some(latest) = git(&["rev-parse", "@{u}"]) else { return i };
    // Só é atualização se o upstream vem depois do commit compilado.
    if latest == BUILT || git(&["merge-base", "--is-ancestor", BUILT, &latest]).is_none() {
        return i;
    }
    i.changes = git(&["log", "--no-merges", "--format=%s", &format!("{BUILT}..{latest}")])
        .map(|s| s.lines().take(30).map(str::to_owned).collect())
        .unwrap_or_default();
    if git(&["status", "--porcelain", "--untracked-files=no"]).is_some_and(|s| !s.is_empty()) {
        i.blocked = Some("O código do Coliseu tem mudanças não commitadas. Atualize pelo terminal (git status).".into());
    } else if git(&["merge-base", "--is-ancestor", "HEAD", &latest]).is_none() {
        i.blocked = Some("O código local tem commits que não estão no GitHub. Atualize pelo terminal.".into());
    }
    i.latest = Some(latest);
    i
}

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    /// pull | deps | build | ready | error
    pub stage: String,
    pub line: Option<String>,
    pub error: Option<String>,
}

/// PATH do shell de login interativo do usuário (é ele que acha pnpm, cargo, nvm).
fn user_path() -> String {
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/bash".into());
    let own = std::env::var("PATH").unwrap_or_default();
    let found = Command::new(&shell)
        .args(["-lic", "printf '@@%s\\n' \"$PATH\""])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()
        .and_then(|o| String::from_utf8_lossy(&o.stdout).lines().find_map(|l| l.strip_prefix("@@").map(str::to_owned)))
        .unwrap_or_default();
    let cargo = crate::config::home().join(".cargo/bin");
    format!("{found}:{}:{own}", cargo.display())
}

pub fn run(app: AppHandle) -> Result<(), String> {
    let (target, _) = exe().ok_or("este Coliseu não foi compilado a partir do código")?;
    if RUNNING.swap(true, Ordering::SeqCst) {
        return Err("a atualização já está rodando".into());
    }
    std::thread::spawn(move || {
        let r = build(&app, &target);
        RUNNING.store(false, Ordering::SeqCst);
        let p = match r {
            Ok(()) => Progress { stage: "ready".into(), ..Default::default() },
            Err(e) => Progress { stage: "error".into(), error: Some(e), ..Default::default() },
        };
        let _ = app.emit("update-progress", p);
    });
    Ok(())
}

fn build(app: &AppHandle, target: &std::path::Path) -> Result<(), String> {
    let script = r#"set -e
echo "@@stage pull"; git pull --ff-only
echo "@@stage deps"; pnpm install --frozen-lockfile
if [ -f sidecar/package.json ]; then pnpm --dir sidecar install --frozen-lockfile; fi
echo "@@stage build"; pnpm tauri build --no-bundle"#;
    let mut child = Command::new("bash")
        .args(["-c", &format!("{{\n{script}\n}} 2>&1")])
        .current_dir(repo())
        .env("PATH", user_path())
        .env("CARGO_TARGET_DIR", target)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes -o ConnectTimeout=15")
        .env("CI", "true")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    let mut log = std::fs::File::create(crate::config::config_dir().join("update.log")).ok();
    let mut tail: std::collections::VecDeque<String> = Default::default();
    let mut stage = String::new();
    for line in BufReader::new(child.stdout.take().unwrap()).lines().map_while(Result::ok) {
        if let Some(f) = log.as_mut() {
            let _ = writeln!(f, "{line}");
        }
        if let Some(s) = line.strip_prefix("@@stage ") {
            stage = s.to_owned();
            let _ = app.emit("update-progress", Progress { stage: stage.clone(), ..Default::default() });
            continue;
        }
        let clean = line.trim();
        if clean.is_empty() {
            continue;
        }
        tail.push_back(clean.to_owned());
        if tail.len() > 40 {
            tail.pop_front();
        }
        let _ = app.emit("update-progress", Progress { stage: stage.clone(), line: Some(clean.chars().take(160).collect()), ..Default::default() });
    }
    let ok = child.wait().map(|s| s.success()).unwrap_or(false);
    if ok {
        Ok(())
    } else {
        Err(tail.into_iter().collect::<Vec<_>>().join("\n"))
    }
}

/// Abre o executável novo (depois que este fechar e liberar a porta do celular).
pub fn restart(app: &AppHandle) -> Result<(), String> {
    use std::os::unix::process::CommandExt;
    let (target, name) = exe().ok_or("executável não encontrado")?;
    let bin = target.join("release").join(name);
    Command::new("sh")
        .args(["-c", "sleep 2; exec \"$0\"", &bin.to_string_lossy()])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .process_group(0)
        .spawn()
        .map_err(|e| e.to_string())?;
    app.exit(0);
    Ok(())
}
