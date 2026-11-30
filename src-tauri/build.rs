use std::{path::Path, process::Command};

fn main() {
    // Commit de onde o executável foi compilado (para saber se há versão nova). Ver docs/UPDATE_SPEC.md.
    let commit = Command::new("git")
        .args(["rev-parse", "HEAD"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_owned())
        .unwrap_or_default();
    println!("cargo:rustc-env=COLISEU_COMMIT={commit}");
    // logs/HEAD muda a cada commit, pull ou checkout.
    for f in ["../.git/HEAD", "../.git/logs/HEAD"] {
        if Path::new(f).exists() {
            println!("cargo:rerun-if-changed={f}");
        }
    }
    tauri_build::build()
}
