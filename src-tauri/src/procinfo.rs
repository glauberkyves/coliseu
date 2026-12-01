//! Informações de processos: Linux lê /proc; macOS usa o sysinfo (libproc).

use std::collections::HashMap;

#[cfg(target_os = "linux")]
mod imp {
    use std::{collections::HashMap, fs};

    /// pid → ppid de todos os processos.
    pub fn parent_map() -> HashMap<u32, u32> {
        let mut m = HashMap::new();
        let Ok(rd) = fs::read_dir("/proc") else { return m };
        for e in rd.flatten() {
            let Some(pid) = e.file_name().to_str().and_then(|s| s.parse::<u32>().ok()) else { continue };
            let Ok(stat) = fs::read_to_string(e.path().join("stat")) else { continue };
            // formato: pid (comm) state ppid ...  — comm pode ter espaços/parênteses
            if let Some(rest) = stat.rfind(')').map(|i| &stat[i + 2..]) {
                if let Some(ppid) = rest.split(' ').nth(1).and_then(|s| s.parse().ok()) {
                    m.insert(pid, ppid);
                }
            }
        }
        m
    }

    pub fn cmdline(pid: u32) -> Vec<String> {
        let Ok(raw) = fs::read(format!("/proc/{pid}/cmdline")) else { return vec![] };
        raw.split(|b| *b == 0).filter(|a| !a.is_empty()).map(|a| String::from_utf8_lossy(a).into_owned()).collect()
    }

    pub fn comm(pid: u32) -> Option<String> {
        fs::read_to_string(format!("/proc/{pid}/comm")).ok().map(|c| c.trim().to_owned())
    }

    pub fn alive(pid: u32) -> bool {
        std::path::Path::new(&format!("/proc/{pid}")).exists()
    }
}

#[cfg(target_os = "macos")]
mod imp {
    use std::collections::HashMap;
    use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

    fn system(pids: ProcessesToUpdate, cmd: bool) -> Option<System> {
        let mut s = System::new().ok()?;
        let kind = if cmd { ProcessRefreshKind::nothing().with_cmd(UpdateKind::Always) } else { ProcessRefreshKind::nothing() };
        s.refresh_processes_specifics(pids, true, kind);
        Some(s)
    }

    pub fn parent_map() -> HashMap<u32, u32> {
        let Some(s) = system(ProcessesToUpdate::All, false) else { return HashMap::new() };
        s.processes().iter().filter_map(|(pid, p)| Some((pid.as_u32(), p.parent()?.as_u32()))).collect()
    }

    pub fn cmdline(pid: u32) -> Vec<String> {
        let p = Pid::from_u32(pid);
        system(ProcessesToUpdate::Some(&[p]), true)
            .and_then(|s| s.process(p).map(|p| p.cmd().iter().map(|a| a.to_string_lossy().into_owned()).collect()))
            .unwrap_or_default()
    }

    pub fn comm(pid: u32) -> Option<String> {
        let p = Pid::from_u32(pid);
        system(ProcessesToUpdate::Some(&[p]), false)?.process(p).map(|p| p.name().to_string_lossy().into_owned())
    }

    pub fn alive(pid: u32) -> bool {
        // pid 0 ou fora de i32 viraria "grupo de processos" no kill().
        if pid == 0 || pid > i32::MAX as u32 {
            return false;
        }
        // kill(pid, 0): existe se não deu ESRCH (EPERM = existe, de outro usuário).
        let r = unsafe { libc_kill(pid as i32, 0) };
        r == 0 || std::io::Error::last_os_error().raw_os_error() != Some(3)
    }

    unsafe extern "C" {
        #[link_name = "kill"]
        fn libc_kill(pid: i32, sig: i32) -> i32;
    }
}

pub use imp::{alive, cmdline, comm, parent_map};

/// Filhos diretos de `pid`.
pub fn children(pid: u32) -> Vec<u32> {
    children_in(&parent_map(), pid)
}

fn children_in(parents: &HashMap<u32, u32>, pid: u32) -> Vec<u32> {
    let mut v: Vec<u32> = parents.iter().filter(|&(_, &pp)| pp == pid).map(|(&c, _)| c).collect();
    v.sort_unstable();
    v
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::{Child, Command};

    fn spawn_sleep() -> Child {
        Command::new("sleep").arg("30").spawn().expect("sleep")
    }

    #[test]
    fn parent_map_has_own_child() {
        let mut c = spawn_sleep();
        let m = parent_map();
        assert_eq!(m.get(&c.id()), Some(&std::process::id()));
        c.kill().unwrap();
        c.wait().unwrap();
    }

    #[test]
    fn children_lists_spawned_process() {
        let mut c = spawn_sleep();
        assert!(children(std::process::id()).contains(&c.id()));
        c.kill().unwrap();
        c.wait().unwrap();
    }

    #[test]
    fn children_in_filters_by_parent() {
        let m = HashMap::from([(10, 1), (11, 10), (12, 10), (13, 11)]);
        assert_eq!(children_in(&m, 10), vec![11, 12]);
        assert!(children_in(&m, 99).is_empty());
    }

    #[test]
    fn cmdline_and_comm_of_child() {
        let mut c = spawn_sleep();
        // Logo após o spawn o /proc ainda pode estar vazio (o exec não terminou): espera um pouco.
        let mut argv = cmdline(c.id());
        for _ in 0..50 {
            if argv.last().map(String::as_str) == Some("30") {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
            argv = cmdline(c.id());
        }
        assert_eq!(argv.last().map(String::as_str), Some("30"));
        assert!(argv[0].ends_with("sleep"), "{argv:?}");
        assert_eq!(comm(c.id()).as_deref(), Some("sleep"));
        c.kill().unwrap();
        c.wait().unwrap();
    }

    #[test]
    fn alive_tracks_process_lifetime() {
        let mut c = spawn_sleep();
        let pid = c.id();
        assert!(alive(pid));
        c.kill().unwrap();
        c.wait().unwrap();
        assert!(!alive(pid));
    }

    #[test]
    fn missing_pid_is_empty() {
        let pid = u32::MAX - 7;
        assert!(cmdline(pid).is_empty());
        assert!(comm(pid).is_none());
        assert!(!alive(pid));
    }
}
