# Atualização — spec

Quando sai uma versão nova, o app do PC mostra um cartão no canto oferecendo
atualizar. Há dois modos, escolhidos sozinhos pelo jeito que o Coliseu foi
instalado:

| Modo | Quem | De onde vem a versão nova | Atualizar = |
|------|------|---------------------------|-------------|
| **release** | instalou pelo `.deb`, AppImage ou `.app` (Mac) | GitHub Releases (`latest.json`), versões marcadas com tag `v*` | baixar o pacote assinado e instalar (no `.deb` o sistema pede a senha via `pkexec`) |
| **git** | compilou a partir do código (`git clone` + `pnpm tauri build`) | commits novos no ramo que o código segue (`@{u}`) | `git pull` + dependências + build |

Nos dois, depois de instalar: "Reiniciar agora" abre a versão nova e fecha a
atual; as sessões do tmux continuam.

## Quando oferece

- Só no app do PC, nunca no celular nem no `tauri dev`.
- 20 s depois de abrir e a cada 6 h. "Depois" esconde aquela versão; o cartão
  volta quando chegar outra mais nova.
- Configurações → Aparência → "Versão": mostra a versão/commit e tem "Procurar
  atualização".
- **git**: o executável guarda o commit de onde foi compilado (`build.rs` →
  `COLISEU_COMMIT`). `git fetch` sem pedir senha (`GIT_TERMINAL_PROMPT=0`, ssh
  em `BatchMode`). Há atualização quando o upstream é diferente do commit
  compilado e descende dele. Com mudanças não commitadas ou commits locais fora
  do GitHub, o cartão explica e não oferece o botão.
- **release**: o plugin `tauri-plugin-updater` lê
  `https://github.com/kaleben/coliseu/releases/latest/download/latest.json`,
  confere a assinatura com a chave pública do `tauri.conf.json` e escolhe o
  pacote pelo tipo instalado (`linux-x86_64-deb`, `linux-x86_64-appimage`,
  `darwin-aarch64-app`…).

## O cartão

1. **Nova versão** (com o número, no modo release) — até 5 mudanças (+ "e mais
   N"), [Atualizar] [Depois].
2. **Atualizando** — git: Baixando → Instalando dependências → Compilando;
   release: Baixando (MB) → Instalando. Os terminais continuam usáveis.
3. **Pronto** — [Reiniciar agora] [Depois].
4. **Erro** — final do log, [Copiar log] [Fechar]. No modo git, log completo em
   `<config>/update.log`.

## Publicar uma versão

```bash
./scripts/release.sh 0.2.0
```

Ajusta a versão em `package.json`, `tauri.conf.json` e `Cargo.toml`, cria a tag
`v0.2.0` com os commits desde a versão anterior como notas e envia. O workflow
`.github/workflows/release.yml` compila no GitHub (Ubuntu 22.04: `.deb` +
AppImage; Mac: aarch64 e x86_64), assina com o segredo
`TAURI_SIGNING_PRIVATE_KEY` e publica o Release com o `latest.json`.

A chave privada fica em `~/.tauri/coliseu.key` (e no segredo do GitHub). Sem
ela não há como publicar atualizações para quem já instalou: guarde uma cópia.

## Backend (`update.rs`)

- `update_check(fetch)` → `{ mode, current, supported, latest, changes, blocked }`.
- `update_run()` → git: script com o PATH do shell de login (pnpm/cargo/nvm);
  release: `download_and_install` do plugin. Emite `update-progress {stage,
  line, error}`.
- `update_restart()` → abre o executável novo após 2 s (libera a porta do
  celular) e fecha o app. AppImage: relança `$APPIMAGE`.

## Fora do escopo

Windows e assinatura/notarização da Apple (o Mac mostra o aviso de app não
verificado na primeira abertura).

## Modo chat nos pacotes

O `sidecar/agent.mjs` e o Agent SDK viram um arquivo só (`pnpm build:sidecar`,
esbuild, ~1,5 MB) que vai como recurso do pacote (`tauri.release.conf.json`).
O `chat.rs` procura na pasta de recursos do app instalado. Usa o `claude` e o
Node do PC (o SDK não leva a própria cópia do Claude Code).
