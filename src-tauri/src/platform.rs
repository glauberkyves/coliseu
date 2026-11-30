//! Diferenças entre Linux e macOS que não cabem num módulo só: rodar comandos
//! com limite de tempo (o macOS não tem `timeout`), o PATH do shell de login
//! (apps abertos pelo Finder recebem só /usr/bin:/bin) e onde fica o Tailscale.

use std::{
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Output, Stdio},
    time::{Duration, Instant},
};

/// Roda `cmd` e devolve a saída; mata o processo se passar de `limit`.
pub fn output_timeout(cmd: &mut Command, limit: Duration) -> Option<Output> {
    let mut child = cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().ok()?;
    let (mut out, mut err) = (child.stdout.take()?, child.stderr.take()?);
    let out_t = std::thread::spawn(move || {
        let mut b = vec![];
        let _ = out.read_to_end(&mut b);
        b
    });
    let err_t = std::thread::spawn(move || {
        let mut b = vec![];
        let _ = err.read_to_end(&mut b);
        b
    });
    let t0 = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break st,
            Ok(None) if t0.elapsed() < limit => std::thread::sleep(Duration::from_millis(20)),
            // Estourou o tempo ou erro: encerra (as threads de leitura terminam junto).
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    };
    Some(Output { status, stdout: out_t.join().ok()?, stderr: err_t.join().ok()? })
}

const MARK: &str = "@@COLISEU@@";

/// Executa `cmd` no shell de login do usuário e devolve o valor impresso por ele.
/// A saída vem entre marcadores: mensagens que o ~/.profile imprima não contaminam o valor.
/// Linux: `bash -lc`. macOS: `$SHELL -ilc` (o zsh do Mac só lê o .zshrc, onde
/// costumam estar nvm/brew, em shell interativo).
pub fn login_shell(cmd: &str) -> Option<String> {
    let script = format!("__v=$({cmd}); printf '\\n{MARK}%s{MARK}\\n' \"$__v\"");
    let out = output_timeout(login_shell_cmd().arg(&script), Duration::from_secs(10))?;
    between_marks(&String::from_utf8_lossy(&out.stdout))
}

#[cfg(target_os = "macos")]
fn login_shell_cmd() -> Command {
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let mut c = Command::new(shell);
    c.arg("-ilc");
    c
}

#[cfg(not(target_os = "macos"))]
fn login_shell_cmd() -> Command {
    let mut c = Command::new("bash");
    c.arg("-lc");
    c
}

fn between_marks(text: &str) -> Option<String> {
    let v = text.split(MARK).nth(1)?.trim().to_owned();
    (!v.is_empty()).then_some(v)
}

/// macOS: o app aberto pelo Finder/Dock não herda o PATH do terminal (tmux, gh,
/// node e claude ficam em /opt/homebrew/bin, ~/.local/bin...). Copia o PATH do
/// shell de login para o processo. Chamar no início, antes de abrir threads.
#[cfg(target_os = "macos")]
pub fn adopt_login_path() {
    let current = std::env::var("PATH").unwrap_or_default();
    let login = login_shell("printf %s \"$PATH\"");
    let merged = merge_paths(login.as_deref(), &current, &[Path::new("/opt/homebrew/bin"), Path::new("/usr/local/bin")]);
    // SAFETY: chamado no começo do main, antes de existir qualquer outra thread.
    unsafe { std::env::set_var("PATH", merged) };
}

#[cfg(not(target_os = "macos"))]
pub fn adopt_login_path() {}

/// PATH do login primeiro, depois o atual e os extras, sem repetir.
fn merge_paths(login: Option<&str>, current: &str, extra: &[&Path]) -> String {
    let mut seen: Vec<String> = vec![];
    let all = login.unwrap_or_default().split(':').chain(current.split(':')).chain(extra.iter().filter_map(|p| p.to_str()));
    for p in all {
        if !p.is_empty() && !seen.iter().any(|s| s == p) {
            seen.push(p.to_owned());
        }
    }
    seen.join(":")
}

/// macOS: apps abertos pelo Finder não recebem LANG. Sem locale UTF-8 o tmux
/// troca o TAB dos formatos (`list-panes -F`) por `_` e os shells perdem acentos.
/// Define LANG a partir do idioma do sistema (ou en_US.UTF-8). Chamar no início.
#[cfg(target_os = "macos")]
pub fn ensure_utf8_locale() {
    let get = |k: &str| std::env::var(k).ok();
    let apple = Command::new("defaults").args(["read", "-g", "AppleLocale"]).output().ok().map(|o| String::from_utf8_lossy(&o.stdout).trim().to_owned());
    let exists = |l: &str| Path::new("/usr/share/locale").join(l).is_dir();
    if let Some(lang) = pick_utf8_locale(&get, apple.as_deref(), &exists) {
        // SAFETY: chamado no começo do main, antes de existir qualquer outra thread.
        unsafe { std::env::set_var("LANG", lang) };
    }
}

#[cfg(not(target_os = "macos"))]
pub fn ensure_utf8_locale() {}

/// LANG a definir, ou None se o ambiente já tem um locale UTF-8 efetivo.
fn pick_utf8_locale(get: &dyn Fn(&str) -> Option<String>, apple: Option<&str>, exists: &dyn Fn(&str) -> bool) -> Option<String> {
    // Precedência do POSIX: LC_ALL > LC_CTYPE > LANG.
    let effective = ["LC_ALL", "LC_CTYPE", "LANG"].iter().find_map(|k| get(k).filter(|v| !v.is_empty()));
    if effective.is_some_and(|v| v.to_ascii_uppercase().replace('-', "").contains("UTF8")) {
        return None;
    }
    let from_apple = apple.map(|a| format!("{}.UTF-8", a.split('@').next().unwrap_or(a))).filter(|l| exists(l));
    Some(from_apple.unwrap_or_else(|| "en_US.UTF-8".into()))
}

/// App do Tailscale para macOS: o CLI fica dentro do pacote.
const TAILSCALE_APP: &str = "/Applications/Tailscale.app/Contents/MacOS/Tailscale";

/// Binário do Tailscale: o do PATH (`tailscale`) ou, no macOS, o de dentro do app.
pub fn tailscale_bin() -> PathBuf {
    pick_tailscale(&std::env::var("PATH").unwrap_or_default(), Path::new(TAILSCALE_APP))
}

fn pick_tailscale(path: &str, app: &Path) -> PathBuf {
    if let Some(p) = std::env::split_paths(path).map(|d| d.join("tailscale")).find(|p| p.is_file()) {
        return p;
    }
    if cfg!(target_os = "macos") && app.is_file() {
        return app.to_owned();
    }
    PathBuf::from("tailscale")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn output_timeout_returns_output() {
        let o = output_timeout(Command::new("sh").args(["-c", "echo oi; echo erro >&2"]), Duration::from_secs(5)).unwrap();
        assert!(o.status.success());
        assert_eq!(String::from_utf8_lossy(&o.stdout), "oi\n");
        assert_eq!(String::from_utf8_lossy(&o.stderr), "erro\n");
    }

    #[test]
    fn output_timeout_kills_slow_command() {
        let t0 = Instant::now();
        assert!(output_timeout(Command::new("sleep").arg("5"), Duration::from_millis(200)).is_none());
        assert!(t0.elapsed() < Duration::from_secs(2));
    }

    #[test]
    fn output_timeout_missing_binary() {
        assert!(output_timeout(&mut Command::new("coliseu-nao-existe-xyz"), Duration::from_secs(1)).is_none());
    }

    #[test]
    fn between_marks_ignores_profile_noise() {
        assert_eq!(between_marks("bem-vindo!\n@@COLISEU@@/usr/bin:/bin@@COLISEU@@\n").as_deref(), Some("/usr/bin:/bin"));
        assert_eq!(between_marks("@@COLISEU@@@@COLISEU@@"), None);
        assert_eq!(between_marks("sem marcadores"), None);
    }

    #[test]
    fn login_shell_runs_command() {
        assert_eq!(login_shell("echo coliseu").as_deref(), Some("coliseu"));
    }

    #[test]
    fn merge_paths_dedups_and_keeps_order() {
        let extra = [Path::new("/opt/homebrew/bin")];
        assert_eq!(merge_paths(Some("/a:/b"), "/usr/bin:/a", &extra), "/a:/b:/usr/bin:/opt/homebrew/bin");
        assert_eq!(merge_paths(None, "/usr/bin::/bin", &[]), "/usr/bin:/bin");
    }

    fn env(pairs: &'static [(&'static str, &'static str)]) -> impl Fn(&str) -> Option<String> {
        move |k| pairs.iter().find(|(n, _)| *n == k).map(|(_, v)| v.to_string())
    }

    #[test]
    fn utf8_locale_kept_when_already_set() {
        let any = |_: &str| true;
        assert_eq!(pick_utf8_locale(&env(&[("LANG", "pt_BR.UTF-8")]), Some("pt_BR"), &any), None);
        assert_eq!(pick_utf8_locale(&env(&[("LC_ALL", "en_US.utf8")]), None, &any), None);
        assert_eq!(pick_utf8_locale(&env(&[("LC_CTYPE", "UTF-8")]), None, &any), None);
    }

    #[test]
    fn utf8_locale_from_system_language() {
        let only_pt = |l: &str| l == "pt_BR.UTF-8";
        assert_eq!(pick_utf8_locale(&env(&[]), Some("pt_BR"), &only_pt).as_deref(), Some("pt_BR.UTF-8"));
        assert_eq!(pick_utf8_locale(&env(&[]), Some("pt_BR@rg=brzzzz"), &only_pt).as_deref(), Some("pt_BR.UTF-8"));
    }

    #[test]
    fn utf8_locale_falls_back_to_en_us() {
        let none = |_: &str| false;
        assert_eq!(pick_utf8_locale(&env(&[]), Some("en_BR"), &none).as_deref(), Some("en_US.UTF-8"));
        // LANG=C (não UTF-8) também precisa de correção.
        assert_eq!(pick_utf8_locale(&env(&[("LANG", "C")]), None, &none).as_deref(), Some("en_US.UTF-8"));
    }

    #[test]
    fn pick_tailscale_prefers_path() {
        let d = std::env::temp_dir().join(format!("coliseu-ts-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let bin = d.join("tailscale");
        std::fs::write(&bin, "").unwrap();
        assert_eq!(pick_tailscale(d.to_str().unwrap(), Path::new("/nao/existe")), bin);
        assert_eq!(pick_tailscale("/nao/existe", Path::new("/nao/existe")), PathBuf::from("tailscale"));
        if cfg!(target_os = "macos") {
            assert_eq!(pick_tailscale("/nao/existe", &bin), bin);
        }
        std::fs::remove_dir_all(&d).unwrap();
    }
}
