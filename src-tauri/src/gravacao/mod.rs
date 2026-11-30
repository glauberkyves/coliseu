//! Gravar etapas: prints da janela ativa quando algo muda, para o Claude abrir
//! só o que precisar. Gatilhos no modelo do Screenpipe, filtro de repetidos por
//! dHash. Ver docs/GRAVACAO_SPEC.md.
#[cfg(target_os = "linux")]
mod x11;

use parking_lot::Mutex;
use serde::Serialize;
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    thread::JoinHandle,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter};

const MAX_ETAPAS: usize = 60;
const MAX_TEMPO: Duration = Duration::from_secs(30 * 60);
const MAX_ESPERA: Duration = Duration::from_secs(2);
const OCIOSO: Duration = Duration::from_secs(5);
const ENTRE_PRINTS: Duration = Duration::from_secs(1);
const LARGURA: u32 = 1280;
/// Filtro de repetidos: compara miniaturas em cinza desta largura...
const MINI: u32 = 640;
/// ...e conta os pontos que mudaram mais que isto (0–255)...
const DIF_PONTO: u8 = 24;
/// ...guardando só se mudou mais que esta fração (por 10 mil) da imagem.
/// Cursor piscando ≈ 0,01%; uma palavra digitada ≈ 0,07%.
const DIF_TELA: usize = 3;
const GUARDAR_DIAS: u64 = 7;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Etapa {
    pub n: usize,
    pub hora: String,
    pub gatilho: &'static str,
    pub app: String,
    pub titulo: String,
    pub arquivo: String,
}

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct Estado {
    pub ativa: bool,
    pub etapas: usize,
    pub limite: bool,
    /// Parou sozinha (30 min): a interface chama `parar` e cola o índice.
    pub expirou: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Resultado {
    pub pasta: String,
    pub etapas: usize,
    /// Linha para colar no terminal ("" se não gravou nada).
    pub linha: String,
}

struct Sessao {
    parar: Arc<AtomicBool>,
    thread: JoinHandle<()>,
    pasta: PathBuf,
    inicio: chrono::DateTime<chrono::Local>,
    etapas: Arc<Mutex<Vec<Etapa>>>,
}

static SESSAO: Mutex<Option<Sessao>> = Mutex::new(None);

fn raiz() -> PathBuf {
    dirs::cache_dir().unwrap_or_else(|| crate::config::home().join(".cache")).join(crate::config::instance_name()).join("gravacoes")
}

/// Apaga gravações antigas (ao abrir o app).
pub fn limpar() {
    let Ok(rd) = std::fs::read_dir(raiz()) else { return };
    let limite = std::time::SystemTime::now() - Duration::from_secs(GUARDAR_DIAS * 86_400);
    for e in rd.flatten() {
        if e.metadata().and_then(|m| m.modified()).is_ok_and(|t| t < limite) {
            let _ = std::fs::remove_dir_all(e.path());
        }
    }
}

fn emitir(app: &AppHandle, e: Estado) {
    let _ = app.emit("gravacao", e);
}

pub fn estado() -> Estado {
    match SESSAO.lock().as_ref() {
        Some(s) => {
            let n = s.etapas.lock().len();
            Estado { ativa: !s.thread.is_finished(), etapas: n, limite: n >= MAX_ETAPAS, expirou: false }
        }
        None => Estado::default(),
    }
}

#[cfg(target_os = "linux")]
pub fn iniciar(app: AppHandle) -> Result<Estado, String> {
    let mut slot = SESSAO.lock();
    if slot.as_ref().is_some_and(|s| !s.thread.is_finished()) {
        return Err("já está gravando".into());
    }
    let tela = x11::X11::conectar()?;
    let inicio = chrono::Local::now();
    let pasta = raiz().join(inicio.format("%Y-%m-%d-%H%M%S").to_string());
    std::fs::create_dir_all(&pasta).map_err(|e| e.to_string())?;
    let parar = Arc::new(AtomicBool::new(false));
    let etapas: Arc<Mutex<Vec<Etapa>>> = Default::default();
    let (p, e, d, a) = (parar.clone(), etapas.clone(), pasta.clone(), app.clone());
    let thread = std::thread::spawn(move || {
        if let Err(err) = gravar(tela, &a, &d, &e, &p) {
            eprintln!("[coliseu] gravação: {err}");
        }
        // Parou por conta própria (tempo máximo ou erro): avisa a interface.
        if !p.load(Ordering::SeqCst) {
            let n = e.lock().len();
            emitir(&a, Estado { ativa: false, etapas: n, limite: n >= MAX_ETAPAS, expirou: true });
        }
    });
    *slot = Some(Sessao { parar, thread, pasta, inicio, etapas });
    let st = Estado { ativa: true, ..Default::default() };
    emitir(&app, st.clone());
    Ok(st)
}

#[cfg(not(target_os = "linux"))]
pub fn iniciar(_app: AppHandle) -> Result<Estado, String> {
    Err("a gravação de etapas ainda só funciona no Linux (X11)".into())
}

pub fn parar(app: &AppHandle) -> Result<Resultado, String> {
    let s = SESSAO.lock().take().ok_or("não está gravando")?;
    s.parar.store(true, Ordering::SeqCst);
    let _ = s.thread.join();
    let etapas = s.etapas.lock().clone();
    emitir(app, Estado { etapas: etapas.len(), ..Default::default() });
    let pasta = s.pasta.to_string_lossy().into_owned();
    if etapas.is_empty() {
        let _ = std::fs::remove_dir_all(&s.pasta);
        return Ok(Resultado { pasta, etapas: 0, linha: String::new() });
    }
    let indice = s.pasta.join("indice.md");
    std::fs::write(&indice, montar_indice(&s.inicio, &etapas)).map_err(|e| e.to_string())?;
    let home = crate::config::home().to_string_lossy().into_owned();
    let mostra = indice.to_string_lossy().replacen(&home, "~", 1);
    let n = etapas.len();
    let linha = format!("Gravei {n} {} da tela em {mostra} (abra só as imagens que precisar)", if n == 1 { "etapa" } else { "etapas" });
    Ok(Resultado { pasta, etapas: n, linha })
}

fn montar_indice(inicio: &chrono::DateTime<chrono::Local>, etapas: &[Etapa]) -> String {
    let fim = etapas.last().map(|e| e.hora.as_str()).unwrap_or("");
    let mut s = format!(
        "# Etapas gravadas — {} a {} ({} {})\nImagens nesta pasta. Abra só as que precisar.\n\n| # | Hora | Gatilho | App | Título da janela | Arquivo |\n|---|------|---------|-----|------------------|---------|\n",
        inicio.format("%d/%m %H:%M:%S"),
        fim,
        etapas.len(),
        if etapas.len() == 1 { "etapa" } else { "etapas" }
    );
    for e in etapas {
        let cel = |t: &str| t.replace('|', "/").replace('\n', " ");
        s += &format!("| {} | {} | {} | {} | {} | {} |\n", e.n, e.hora, e.gatilho, cel(&e.app), cel(&e.titulo), e.arquivo);
    }
    s
}

/// Miniatura em cinza para comparar prints.
fn mini(img: &image::RgbImage) -> image::GrayImage {
    let g = image::imageops::grayscale(img);
    let h = (g.height() * MINI / g.width().max(1)).max(1);
    image::imageops::resize(&g, MINI, h, image::imageops::FilterType::Triangle)
}

/// A tela mudou de verdade (não só o cursor piscando)?
fn mudou(a: &image::GrayImage, b: &image::GrayImage) -> bool {
    if a.dimensions() != b.dimensions() {
        return true;
    }
    let n = a.as_raw().iter().zip(b.as_raw()).filter(|(x, y)| x.abs_diff(**y) > DIF_PONTO).count();
    n * 10_000 > a.as_raw().len() * DIF_TELA
}

/// Print agendado: espera um pouco depois do evento; eventos seguidos
/// reagendam, mas nunca além de MAX_ESPERA desde o primeiro.
struct Agenda {
    gatilho: &'static str,
    quando: Instant,
    primeiro: Instant,
}

#[cfg(target_os = "linux")]
fn gravar(mut tela: x11::X11, app: &AppHandle, pasta: &std::path::Path, etapas: &Mutex<Vec<Etapa>>, parar: &AtomicBool) -> Result<(), String> {
    use x11::Sinal;
    let comeco = Instant::now();
    let meu_pid = std::process::id();
    let mut agenda: Option<Agenda> = Some(Agenda { gatilho: "início", quando: comeco, primeiro: comeco });
    let mut ultimo_evento = comeco;
    let mut ultima_tentativa = comeco;
    let mut ultimo_salvo: Option<(Instant, image::GrayImage)> = None;
    let agendar = |agenda: &mut Option<Agenda>, gatilho: &'static str, espera: u64| {
        let agora = Instant::now();
        let quando = agora + Duration::from_millis(espera);
        match agenda {
            Some(a) => {
                a.gatilho = gatilho;
                a.quando = quando.min(a.primeiro + MAX_ESPERA);
            }
            None => *agenda = Some(Agenda { gatilho, quando, primeiro: agora }),
        }
    };
    while !parar.load(Ordering::SeqCst) {
        if comeco.elapsed() >= MAX_TEMPO {
            return Ok(());
        }
        for s in tela.sinais()? {
            ultimo_evento = Instant::now();
            match s {
                Sinal::Janela => agendar(&mut agenda, "janela", 300),
                Sinal::Clique => agendar(&mut agenda, "clique", 400),
                Sinal::Tecla => agendar(&mut agenda, "digitação", 500),
                Sinal::Scroll => agendar(&mut agenda, "scroll", 400),
            }
        }
        let agora = Instant::now();
        if agenda.is_none() && agora.duration_since(ultimo_evento.max(ultima_tentativa)) >= OCIOSO {
            agendar(&mut agenda, "tempo", 0);
        }
        let cheio = etapas.lock().len() >= MAX_ETAPAS;
        if let Some(a) = agenda.as_mut().filter(|a| a.quando <= agora) {
            // Intervalo mínimo entre prints guardados.
            if let Some(t) = ultimo_salvo.as_ref().map(|s| s.0).filter(|t| agora.duration_since(*t) < ENTRE_PRINTS) {
                a.quando = t + ENTRE_PRINTS;
            } else {
                let gatilho = a.gatilho;
                agenda = None;
                ultima_tentativa = agora;
                if !cheio {
                    if let Some(h) = capturar(&tela, meu_pid, gatilho, pasta, etapas, ultimo_salvo.as_ref().map(|s| &s.1)) {
                        ultimo_salvo = Some((Instant::now(), h));
                        let n = etapas.lock().len();
                        emitir(app, Estado { ativa: true, etapas: n, limite: n >= MAX_ETAPAS, expirou: false });
                    }
                }
            }
        }
        std::thread::sleep(Duration::from_millis(30));
    }
    Ok(())
}

/// Tira o print da janela ativa e guarda se mudou. Devolve a miniatura guardada.
#[cfg(target_os = "linux")]
fn capturar(tela: &x11::X11, meu_pid: u32, gatilho: &'static str, pasta: &std::path::Path, etapas: &Mutex<Vec<Etapa>>, anterior: Option<&image::GrayImage>) -> Option<image::GrayImage> {
    let j = tela.janela()?;
    // A janela do Coliseu é onde você escreve o pedido: não entra.
    if j.pid == meu_pid {
        return None;
    }
    let mut img = tela.print(j.id).ok()?;
    if img.width() > LARGURA {
        let h = img.height() * LARGURA / img.width();
        img = image::imageops::resize(&img, LARGURA, h, image::imageops::FilterType::Triangle);
    }
    let h = mini(&img);
    if anterior.is_some_and(|a| !mudou(a, &h)) {
        return None;
    }
    let mut lista = etapas.lock();
    let n = lista.len() + 1;
    let arquivo = format!("{n:02}.png");
    img.save(pasta.join(&arquivo)).ok()?;
    lista.push(Etapa { n, hora: chrono::Local::now().format("%H:%M:%S").to_string(), gatilho, app: j.app, titulo: j.titulo, arquivo });
    Some(h)
}

#[cfg(test)]
mod testes {
    use super::*;

    /// Página clara de 1200×800 com "texto" (blocos escuros), como um print real.
    fn pagina() -> image::RgbImage {
        let mut img = image::RgbImage::from_pixel(1200, 800, image::Rgb([235, 245, 230]));
        for (x, y, w, h) in [(48, 70, 460, 40), (48, 150, 200, 20), (48, 260, 250, 28)] {
            for yy in y..y + h {
                for xx in x..x + w {
                    img.put_pixel(xx, yy, image::Rgb([20, 20, 20]));
                }
            }
        }
        img
    }

    fn pinta(img: &mut image::RgbImage, x: u32, y: u32, w: u32, h: u32) {
        for yy in y..y + h {
            for xx in x..x + w {
                img.put_pixel(xx, yy, image::Rgb([10, 10, 10]));
            }
        }
    }

    #[test]
    fn cursor_piscando_nao_e_etapa() {
        let a = pagina();
        let mut b = a.clone();
        pinta(&mut b, 380, 120, 2, 24); // cursor de texto
        assert!(!mudou(&mini(&a), &mini(&b)));
    }

    #[test]
    fn palavra_digitada_e_etapa() {
        let a = pagina();
        let mut b = a.clone();
        // "pedido 889" num campo: ~10 letras de 12×18 px.
        for i in 0..10 {
            pinta(&mut b, 380 + i * 14, 124, 10, 18);
        }
        assert!(mudou(&mini(&a), &mini(&b)));
    }

    #[test]
    fn indice_escapa_barras_do_titulo() {
        let inicio = chrono::Local::now();
        let e = Etapa { n: 1, hora: "14:12:03".into(), gatilho: "clique", app: "Google-chrome".into(), titulo: "A | B".into(), arquivo: "01.png".into() };
        let s = montar_indice(&inicio, &[e]);
        assert!(s.contains("| 1 | 14:12:03 | clique | Google-chrome | A / B | 01.png |"));
        assert!(s.contains("(1 etapa)"));
    }
}
