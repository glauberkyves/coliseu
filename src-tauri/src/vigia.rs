//! Vigia das pastas abertas no painel Arquivos: o sistema avisa (inotify no Linux,
//! FSEvents no macOS) e o painel relê só a pasta que mudou, sem botão "Atualizar".
//!
//! Só as pastas que o painel mostra abertas, sem descer subpastas: parado não custa
//! nada, e um `npm install` numa pasta fechada não gera aviso nenhum. Os avisos de
//! uma rajada são juntados em `JANELA` e viram um evento `fs-changed` só.
use ::notify::{
    event::{EventKind, ModifyKind},
    Event, RecommendedWatcher, RecursiveMode, Watcher,
};
use parking_lot::Mutex;
use std::{
    collections::{BTreeSet, HashMap},
    path::{Path, PathBuf},
    sync::{mpsc, LazyLock},
    time::Duration,
};
use tauri::{AppHandle, Emitter};

use crate::{config::Group, files::inside_groups};

const JANELA: Duration = Duration::from_millis(300);

/// Pasta vigiada (caminho real) → como o painel a chama (a chave da listagem).
static PASTAS: LazyLock<Mutex<HashMap<PathBuf, String>>> = LazyLock::new(Default::default);
static VIGIA: Mutex<Option<RecommendedWatcher>> = Mutex::new(None);

/// Troca o conjunto de pastas vigiadas. Lista vazia: para tudo (painel fechado).
/// Pastas fora das adicionadas aos grupos são ignoradas.
pub fn definir(app: &AppHandle, groups: &[Group], pastas: &[String]) {
    let novas: HashMap<PathBuf, String> = pastas
        .iter()
        .filter_map(|p| Some((inside_groups(groups, p).ok().filter(|c| c.is_dir())?, p.clone())))
        .collect();
    let mut vigia = VIGIA.lock();
    if novas.is_empty() {
        *vigia = None;
        PASTAS.lock().clear();
        return;
    }
    if vigia.is_none() {
        match criar(app.clone()) {
            Ok(w) => *vigia = Some(w),
            Err(e) => return eprintln!("vigia de arquivos: {e}"),
        }
    }
    let w = vigia.as_mut().expect("criada acima");
    let mut atuais = PASTAS.lock();
    for p in atuais.keys().filter(|p| !novas.contains_key(*p)) {
        let _ = w.unwatch(p);
    }
    for p in novas.keys().filter(|p| !atuais.contains_key(*p)) {
        // Falha (ex.: limite de inotify do sistema): a pasta só fica sem tempo real.
        if let Err(e) = w.watch(p, RecursiveMode::NonRecursive) {
            eprintln!("vigia de arquivos: {}: {e}", p.display());
        }
    }
    *atuais = novas;
}

fn criar(app: AppHandle) -> ::notify::Result<RecommendedWatcher> {
    let (tx, rx) = mpsc::channel::<Event>();
    let w = ::notify::recommended_watcher(move |r: ::notify::Result<Event>| {
        if let Ok(ev) = r {
            let _ = tx.send(ev);
        }
    })?;
    // Termina sozinha quando a vigia é desligada (o canal fecha).
    std::thread::spawn(move || {
        while let Ok(ev) = rx.recv() {
            let mut mudou = BTreeSet::new();
            juntar(&ev, &mut mudou);
            while let Ok(ev) = rx.recv_timeout(JANELA) {
                juntar(&ev, &mut mudou);
            }
            if !mudou.is_empty() {
                let _ = app.emit("fs-changed", mudou.into_iter().collect::<Vec<_>>());
            }
        }
    });
    Ok(w)
}

fn juntar(ev: &Event, mudou: &mut BTreeSet<String>) {
    if ev.need_rescan() {
        mudou.extend(PASTAS.lock().values().cloned());
        return;
    }
    if !muda_listagem(&ev.kind) {
        return;
    }
    let pastas = PASTAS.lock();
    for p in &ev.paths {
        mudou.extend(pasta_do_evento(&pastas, p));
    }
}

/// Só o que muda a lista de nomes. Ler a pasta gera "acesso" no inotify: contar isso
/// faria o painel reler, gerar outro acesso e ficar em ciclo.
fn muda_listagem(k: &EventKind) -> bool {
    matches!(k, EventKind::Create(_) | EventKind::Remove(_) | EventKind::Modify(ModifyKind::Name(_)) | EventKind::Any)
}

/// A pasta vigiada afetada: a mãe do item (criado, apagado, renomeado) ou a própria
/// pasta (apagada ou renomeada).
fn pasta_do_evento(pastas: &HashMap<PathBuf, String>, p: &Path) -> Vec<String> {
    [p.parent(), Some(p)].into_iter().flatten().filter_map(|d| pastas.get(d).cloned()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use ::notify::event::{AccessKind, CreateKind, DataChange, RemoveKind, RenameMode};

    #[test]
    fn so_conta_o_que_muda_a_lista_de_nomes() {
        assert!(muda_listagem(&EventKind::Create(CreateKind::File)));
        assert!(muda_listagem(&EventKind::Remove(RemoveKind::Folder)));
        assert!(muda_listagem(&EventKind::Modify(ModifyKind::Name(RenameMode::Both))));
        // Ler a pasta (o próprio painel) e salvar um arquivo não mudam a lista.
        assert!(!muda_listagem(&EventKind::Access(AccessKind::Any)));
        assert!(!muda_listagem(&EventKind::Modify(ModifyKind::Data(DataChange::Any))));
    }

    #[test]
    fn evento_vai_para_a_pasta_vigiada_certa() {
        let pastas = HashMap::from([(PathBuf::from("/p"), "~/p".to_owned()), (PathBuf::from("/p/sub"), "/p/sub".to_owned())]);
        assert_eq!(pasta_do_evento(&pastas, Path::new("/p/novo.txt")), ["~/p"]);
        // A subpasta apagada avisa as duas: a mãe (sumiu um item) e ela mesma.
        assert_eq!(pasta_do_evento(&pastas, Path::new("/p/sub")), ["~/p", "/p/sub"]);
        assert!(pasta_do_evento(&pastas, Path::new("/outra/x")).is_empty());
    }
}
