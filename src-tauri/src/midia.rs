//! Protocolo `midia://` para o visualizador de arquivos mostrar imagens e vídeos.
//!
//! O frontend monta a URL com `convertFileSrc(caminho, "midia")`. Cada requisição
//! passa pela mesma checagem de `files::inside_groups` usada no resto do viewer,
//! então só arquivos dentro das pastas dos grupos são servidos (OWASP A01 / CWE-22).
//! Só extensões de imagem e vídeo conhecidas são aceitas: o protocolo não serve
//! como canal para ler `.env`, chaves etc.

use std::{
    fs,
    io::{Read, Seek, SeekFrom},
    path::Path,
};

use tauri::http::{header, Response, StatusCode};

use crate::config::Group;

/// Nome do esquema registrado no WebView (`midia://localhost/...`).
pub const SCHEME: &str = "midia";

/// Origem da página do app (Linux e macOS), a única que pode ler as respostas.
const APP_ORIGIN: &str = "tauri://localhost";

/// Maior trecho enviado por resposta parcial. O WebView pede o resto em seguida;
/// limitar evita carregar um vídeo inteiro na memória de uma vez.
const CHUNK: u64 = 4 * 1024 * 1024;

/// Maior arquivo servido inteiro (requisição sem `Range`), para não estourar memória.
const WHOLE_LIMIT: u64 = 64 * 1024 * 1024;

/// Tipo MIME de um arquivo de imagem ou vídeo, pela extensão (sem diferenciar maiúsculas).
///
/// # Parâmetros
/// - `path`: caminho ou nome do arquivo.
///
/// # Retorno
/// `Some(mime)` para extensões suportadas; `None` para qualquer outra (inclusive sem extensão).
pub fn mime_for(path: &str) -> Option<&'static str> {
    // `Path::extension` ignora dotfiles (".env" não tem extensão) e olha só o último ponto.
    let ext = Path::new(path).extension()?.to_str()?.to_ascii_lowercase();
    Some(match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "svg" => "image/svg+xml",
        "mp4" | "m4v" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "ogv" => "video/ogg",
        _ => return None,
    })
}

/// Intervalo de bytes pedido no cabeçalho `Range`, já limitado ao tamanho do arquivo.
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub struct ByteRange {
    /// Primeiro byte (inclusive).
    pub start: u64,
    /// Último byte (inclusive).
    pub end: u64,
}

/// Interpreta um cabeçalho `Range: bytes=...` (só um intervalo, RFC 9110 §14.1.2).
///
/// # Parâmetros
/// - `header`: valor do cabeçalho.
/// - `size`: tamanho do arquivo em bytes.
///
/// # Retorno
/// `Ok(range)` com o fim limitado a `size - 1` e a no máximo `CHUNK` bytes;
/// `Err(())` se o intervalo for inválido ou não satisfazível (vira 416).
pub fn parse_range(header: &str, size: u64) -> Result<ByteRange, ()> {
    let spec = header.trim().strip_prefix("bytes=").ok_or(())?;
    // Vários intervalos exigiriam multipart/byteranges; o WebView nunca pede isso para mídia.
    if spec.contains(',') || size == 0 {
        return Err(());
    }
    let (a, b) = spec.split_once('-').ok_or(())?;
    let num = |s: &str| s.trim().parse::<u64>().map_err(|_| ());
    let (start, end) = match (a.trim().is_empty(), b.trim().is_empty()) {
        // "bytes=-N": os últimos N bytes.
        (true, false) => {
            let n = num(b)?;
            if n == 0 {
                return Err(());
            }
            (size.saturating_sub(n), size - 1)
        }
        (false, true) => (num(a)?, size - 1),
        (false, false) => (num(a)?, num(b)?.min(size - 1)),
        (true, true) => return Err(()),
    };
    if start >= size || start > end {
        return Err(());
    }
    // Resposta parcial menor que o pedido é válida (RFC 9110 §14.4): o player pede o resto.
    Ok(ByteRange { start, end: end.min(start + CHUNK - 1) })
}

/// Decodifica o caminho da URL (`/%2FUsers%2F...`) para o caminho no disco.
///
/// # Retorno
/// `Some(caminho)` em UTF-8 válido; `None` se o percent-encoding estiver malformado.
pub fn decode_path(uri_path: &str) -> Option<String> {
    let raw = uri_path.strip_prefix('/').unwrap_or(uri_path).as_bytes();
    let mut out = Vec::with_capacity(raw.len());
    let mut i = 0;
    while i < raw.len() {
        if raw[i] == b'%' {
            let hex = std::str::from_utf8(raw.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(raw[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// Atende uma requisição do protocolo `midia://`.
///
/// # Parâmetros
/// - `groups`: grupos atuais (definem as pastas permitidas).
/// - `method`: método HTTP; só `GET` e `HEAD` são aceitos.
/// - `uri_path`: caminho da URL, ainda com percent-encoding.
/// - `range`: valor do cabeçalho `Range`, se houver.
///
/// # Retorno
/// Resposta HTTP pronta: 200/206 com o conteúdo, ou 400/403/404/405/413/415/416 sem corpo.
pub fn serve(groups: &[Group], method: &str, uri_path: &str, range: Option<&str>) -> Response<Vec<u8>> {
    let head = match method {
        "GET" => false,
        "HEAD" => true,
        _ => return status(StatusCode::METHOD_NOT_ALLOWED),
    };
    let Some(path) = decode_path(uri_path) else {
        return status(StatusCode::BAD_REQUEST);
    };
    // Checa o tipo pelo caminho canônico também: um symlink "foto.png" -> ".env" não passa.
    let file = match locate(groups, &path) {
        Ok(p) => p,
        Err(code) => return status(code),
    };
    let (Some(mime), Some(_)) = (mime_for(&path), mime_for(&file.to_string_lossy())) else {
        return status(StatusCode::UNSUPPORTED_MEDIA_TYPE);
    };
    match respond(&file, mime, range, head) {
        Ok(r) => r,
        Err(e) => {
            eprintln!("[coliseu] midia: falha ao ler arquivo: {}", e.kind());
            status(StatusCode::INTERNAL_SERVER_ERROR)
        }
    }
}

/// Resolve o caminho pedido para um arquivo regular dentro das pastas dos grupos.
///
/// # Retorno
/// O caminho canônico, ou o status de erro: 404 se não existe / não é arquivo, 403 se está fora.
fn locate(groups: &[Group], path: &str) -> Result<std::path::PathBuf, StatusCode> {
    let meta = fs::metadata(path).map_err(|_| StatusCode::NOT_FOUND)?;
    if !meta.is_file() {
        return Err(StatusCode::NOT_FOUND);
    }
    // `inside_groups` canonicaliza (resolve `..` e symlinks) antes de comparar: CWE-22.
    crate::files::inside_groups(groups, path).map_err(|_| StatusCode::FORBIDDEN)
}

/// Lê o arquivo (inteiro ou o trecho pedido) e monta a resposta 200/206/413/416.
///
/// # Erros
/// Propaga falhas de E/S ao abrir, posicionar ou ler o arquivo.
fn respond(file: &Path, mime: &str, range: Option<&str>, head: bool) -> std::io::Result<Response<Vec<u8>>> {
    let size = fs::metadata(file)?.len();
    let (code, start, len) = match range {
        Some(h) => match parse_range(h, size) {
            Ok(r) => (StatusCode::PARTIAL_CONTENT, r.start, r.end - r.start + 1),
            Err(()) => {
                return Ok(base(StatusCode::RANGE_NOT_SATISFIABLE, mime)
                    .header(header::CONTENT_RANGE, format!("bytes */{size}"))
                    .body(Vec::new())
                    .expect("cabeçalhos válidos"));
            }
        },
        None if size > WHOLE_LIMIT => return Ok(status(StatusCode::PAYLOAD_TOO_LARGE)),
        None => (StatusCode::OK, 0, size),
    };
    let mut body = Vec::new();
    if !head {
        let mut f = fs::File::open(file)?;
        f.seek(SeekFrom::Start(start))?;
        f.take(len).read_to_end(&mut body)?;
    }
    let mut b = base(code, mime).header(header::CONTENT_LENGTH, len.to_string());
    if code == StatusCode::PARTIAL_CONTENT {
        b = b.header(header::CONTENT_RANGE, format!("bytes {start}-{}/{size}", start + len - 1));
    }
    Ok(b.body(body).expect("cabeçalhos válidos"))
}

/// Cabeçalhos comuns a toda resposta de mídia.
fn base(code: StatusCode, mime: &str) -> tauri::http::response::Builder {
    Response::builder()
        .status(code)
        .header(header::CONTENT_TYPE, mime)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        // SVG aberto direto na URL executaria scripts embutidos; com isso, nada roda.
        .header(header::CONTENT_SECURITY_POLICY, "default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'none'")
        .header(header::CACHE_CONTROL, "no-cache")
        // A página (tauri://localhost) é outra origem: o Linux lê o vídeo com fetch()
        // para tocar por blob: (o WebKitGTK não toca vídeo de esquema próprio).
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, APP_ORIGIN)
}

/// Resposta de erro sem corpo.
fn status(code: StatusCode) -> Response<Vec<u8>> {
    // Com a origem liberada também no erro, o fetch() do Linux lê o status (ex.: 413).
    Response::builder()
        .status(code)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, APP_ORIGIN)
        .body(Vec::new())
        .expect("status válido")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    /// Pasta temporária com um grupo apontando para ela; apagada no `Drop`.
    struct Sandbox {
        root: PathBuf,
        groups: Vec<Group>,
    }

    impl Sandbox {
        fn new() -> Self {
            let root = std::env::temp_dir().join(format!("coliseu-midia-{}", uuid::Uuid::new_v4()));
            fs::create_dir_all(root.join("grupo")).unwrap();
            let groups = vec![Group {
                id: "g".into(),
                name: "g".into(),
                color: "#000".into(),
                cwd: root.join("grupo").to_string_lossy().into_owned(),
                account: None,
                accounts: vec![],
                folders: vec![root.join("grupo").to_string_lossy().into_owned()],
            }];
            Self { root, groups }
        }

        fn file(&self, rel: &str, bytes: &[u8]) -> String {
            let p = self.root.join(rel);
            fs::write(&p, bytes).unwrap();
            p.to_string_lossy().into_owned()
        }
    }

    impl Drop for Sandbox {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    /// Codifica como o `convertFileSrc` do Tauri faz (`encodeURIComponent`).
    fn url(path: &str) -> String {
        let mut out = String::from("/");
        for b in path.bytes() {
            if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
                out.push(b as char);
            } else {
                out.push_str(&format!("%{b:02X}"));
            }
        }
        out
    }

    fn header<'a>(r: &'a Response<Vec<u8>>, name: header::HeaderName) -> &'a str {
        r.headers().get(name).and_then(|v| v.to_str().ok()).unwrap_or("")
    }

    #[test]
    fn mime_por_extensao() {
        assert_eq!(mime_for("/a/foto.webp"), Some("image/webp"));
        assert_eq!(mime_for("/a/FOTO.JPG"), Some("image/jpeg"));
        assert_eq!(mime_for("x.png"), Some("image/png"));
        assert_eq!(mime_for("x.svg"), Some("image/svg+xml"));
        assert_eq!(mime_for("x.mp4"), Some("video/mp4"));
        assert_eq!(mime_for("x.mov"), Some("video/quicktime"));
        assert_eq!(mime_for("x.webm"), Some("video/webm"));
    }

    #[test]
    fn mime_recusa_o_que_nao_e_midia() {
        for p in [".env", "chave.pem", "a.txt", "semextensao", "x.png.sh", "/a/.png/arquivo"] {
            assert_eq!(mime_for(p), None, "{p}");
        }
    }

    #[test]
    fn range_completo_e_aberto() {
        assert_eq!(parse_range("bytes=0-99", 1000), Ok(ByteRange { start: 0, end: 99 }));
        assert_eq!(parse_range("bytes=10-", 100), Ok(ByteRange { start: 10, end: 99 }));
        assert_eq!(parse_range("bytes=0-5000", 100), Ok(ByteRange { start: 0, end: 99 }));
    }

    #[test]
    fn range_sufixo_pega_o_final() {
        assert_eq!(parse_range("bytes=-10", 100), Ok(ByteRange { start: 90, end: 99 }));
        assert_eq!(parse_range("bytes=-500", 100), Ok(ByteRange { start: 0, end: 99 }));
    }

    #[test]
    fn range_aberto_e_limitado_ao_chunk() {
        let size = CHUNK * 3;
        assert_eq!(parse_range("bytes=0-", size), Ok(ByteRange { start: 0, end: CHUNK - 1 }));
    }

    #[test]
    fn range_invalido() {
        for h in ["bytes=100-", "bytes=50-10", "bytes=a-b", "items=0-1", "bytes=0-1,5-6", "bytes=-0", "bytes=-"] {
            assert_eq!(parse_range(h, 100), Err(()), "{h}");
        }
        assert_eq!(parse_range("bytes=0-", 0), Err(()));
    }

    #[test]
    fn decodifica_caminho_utf8() {
        assert_eq!(decode_path("/%2FUsers%2Fa%2Fcl%C3%A1%20b.png").as_deref(), Some("/Users/a/clá b.png"));
        assert_eq!(decode_path("/%ZZ"), None);
        assert_eq!(decode_path("/%C3"), None);
    }

    #[test]
    fn serve_imagem_inteira() {
        let s = Sandbox::new();
        let p = s.file("grupo/foto.webp", b"RIFF1234WEBP");
        let r = serve(&s.groups, "GET", &url(&p), None);
        assert_eq!(r.status(), StatusCode::OK);
        assert_eq!(r.body(), b"RIFF1234WEBP");
        assert_eq!(header(&r, header::CONTENT_TYPE), "image/webp");
        assert_eq!(header(&r, header::ACCEPT_RANGES), "bytes");
        assert_eq!(header(&r, header::X_CONTENT_TYPE_OPTIONS), "nosniff");
    }

    #[test]
    fn serve_trecho_de_video() {
        let s = Sandbox::new();
        let p = s.file("grupo/v.mp4", b"0123456789");
        let r = serve(&s.groups, "GET", &url(&p), Some("bytes=2-5"));
        assert_eq!(r.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(r.body(), b"2345");
        assert_eq!(header(&r, header::CONTENT_RANGE), "bytes 2-5/10");
        assert_eq!(header(&r, header::CONTENT_LENGTH), "4");
    }

    #[test]
    fn range_fora_do_arquivo_da_416() {
        let s = Sandbox::new();
        let p = s.file("grupo/v.mp4", b"0123456789");
        let r = serve(&s.groups, "GET", &url(&p), Some("bytes=50-"));
        assert_eq!(r.status(), StatusCode::RANGE_NOT_SATISFIABLE);
        assert_eq!(header(&r, header::CONTENT_RANGE), "bytes */10");
    }

    #[test]
    fn head_nao_manda_corpo() {
        let s = Sandbox::new();
        let p = s.file("grupo/foto.png", b"PNGDATA");
        let r = serve(&s.groups, "HEAD", &url(&p), None);
        assert_eq!(r.status(), StatusCode::OK);
        assert!(r.body().is_empty());
        assert_eq!(header(&r, header::CONTENT_LENGTH), "7");
    }

    #[test]
    fn fora_das_pastas_dos_grupos_da_403() {
        let s = Sandbox::new();
        let p = s.file("fora.png", b"x");
        assert_eq!(serve(&s.groups, "GET", &url(&p), None).status(), StatusCode::FORBIDDEN);
    }

    #[test]
    fn path_traversal_da_403() {
        let s = Sandbox::new();
        s.file("fora.png", b"x");
        let p = format!("{}/grupo/../fora.png", s.root.to_string_lossy());
        assert_eq!(serve(&s.groups, "GET", &url(&p), None).status(), StatusCode::FORBIDDEN);
    }

    #[cfg(unix)]
    #[test]
    fn symlink_para_fora_da_403() {
        let s = Sandbox::new();
        let alvo = s.file("fora.png", b"x");
        let link = s.root.join("grupo/link.png");
        std::os::unix::fs::symlink(&alvo, &link).unwrap();
        assert_eq!(serve(&s.groups, "GET", &url(&link.to_string_lossy()), None).status(), StatusCode::FORBIDDEN);
    }

    #[cfg(unix)]
    #[test]
    fn symlink_com_extensao_de_imagem_para_env_da_415() {
        let s = Sandbox::new();
        let alvo = s.file("grupo/.env", b"SEGREDO=1");
        let link = s.root.join("grupo/foto.png");
        std::os::unix::fs::symlink(&alvo, &link).unwrap();
        let r = serve(&s.groups, "GET", &url(&link.to_string_lossy()), None);
        assert_eq!(r.status(), StatusCode::UNSUPPORTED_MEDIA_TYPE);
        assert!(r.body().is_empty());
    }

    #[test]
    fn extensao_nao_suportada_da_415() {
        let s = Sandbox::new();
        let p = s.file("grupo/.env", b"SEGREDO=1");
        let r = serve(&s.groups, "GET", &url(&p), None);
        assert_eq!(r.status(), StatusCode::UNSUPPORTED_MEDIA_TYPE);
        assert!(r.body().is_empty());
    }

    #[test]
    fn arquivo_inexistente_da_404() {
        let s = Sandbox::new();
        let p = format!("{}/grupo/nao-existe.png", s.root.to_string_lossy());
        assert_eq!(serve(&s.groups, "GET", &url(&p), None).status(), StatusCode::NOT_FOUND);
    }

    #[test]
    fn pasta_com_extensao_de_imagem_da_404() {
        let s = Sandbox::new();
        fs::create_dir_all(s.root.join("grupo/album.png")).unwrap();
        let p = format!("{}/grupo/album.png", s.root.to_string_lossy());
        assert_eq!(serve(&s.groups, "GET", &url(&p), None).status(), StatusCode::NOT_FOUND);
    }

    #[test]
    fn metodo_nao_permitido_da_405() {
        let s = Sandbox::new();
        let p = s.file("grupo/foto.png", b"x");
        assert_eq!(serve(&s.groups, "POST", &url(&p), None).status(), StatusCode::METHOD_NOT_ALLOWED);
    }

    #[test]
    fn url_malformada_da_400() {
        let s = Sandbox::new();
        assert_eq!(serve(&s.groups, "GET", "/%ZZ.png", None).status(), StatusCode::BAD_REQUEST);
    }

    #[test]
    fn libera_so_a_origem_do_app() {
        let s = Sandbox::new();
        let p = s.file("grupo/v.webm", b"x");
        let r = serve(&s.groups, "GET", &url(&p), None);
        assert_eq!(header(&r, header::ACCESS_CONTROL_ALLOW_ORIGIN), "tauri://localhost");
        // Também no erro, para o fetch() ler o status.
        let fora = s.file("fora.png", b"x");
        let r = serve(&s.groups, "GET", &url(&fora), None);
        assert_eq!(r.status(), StatusCode::FORBIDDEN);
        assert_eq!(header(&r, header::ACCESS_CONTROL_ALLOW_ORIGIN), "tauri://localhost");
    }

    #[test]
    fn svg_vem_com_csp_que_bloqueia_script() {
        let s = Sandbox::new();
        let p = s.file("grupo/i.svg", b"<svg xmlns='http://www.w3.org/2000/svg'/>");
        let r = serve(&s.groups, "GET", &url(&p), None);
        assert!(header(&r, header::CONTENT_SECURITY_POLICY).contains("script-src 'none'"));
    }
}
