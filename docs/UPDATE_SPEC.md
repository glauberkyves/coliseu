# Atualização pelo git — spec

O Coliseu é instalado clonando o repositório e compilando. Quando chega um commit
novo no ramo do GitHub que o código local segue, o app do PC mostra um cartão no
canto oferecendo atualizar. Atualizar = `git pull` + dependências + build, e
reiniciar o app (os terminais continuam no tmux).

## Quando oferece

- Só no app do PC compilado em release (`…/target/release/coliseu`), nunca no
  celular nem no `tauri dev`.
- O executável guarda o commit de onde foi compilado (`build.rs` →
  `COLISEU_COMMIT`).
- 20 s depois de abrir e a cada 6 h: `git fetch` no código (sem pedir senha:
  `GIT_TERMINAL_PROMPT=0`, ssh em `BatchMode`). Há atualização quando o upstream
  do ramo atual (`@{u}`, ex.: `origin/main`) é diferente do commit compilado e
  descende dele.
- "Depois" esconde aquela versão; o cartão volta quando chegar outra mais nova.
- Configurações → Aparência → "Versão": mostra o commit e tem "Procurar
  atualização".

## O cartão

1. **Nova versão** — até 5 títulos de commits novos (+ "e mais N"),
   [Atualizar] [Depois].
2. **Atualizando** — Baixando → Instalando dependências → Compilando (uns
   minutos), com a última linha do log. Dá para continuar usando os terminais.
3. **Pronto** — [Reiniciar agora] [Depois]. Reiniciar abre o executável novo e
   fecha o atual; as sessões do tmux continuam.
4. **Erro** — as últimas linhas do log, [Copiar log] [Fechar]. Log completo em
   `<config>/update.log`.

## Quando não atualiza sozinho

Se o código tem mudanças não commitadas ou commits que não estão no GitHub, o
cartão explica e não oferece o botão (para não perder trabalho local).

## Backend (`update.rs`)

- `update_check(fetch)` → `{ current, supported, latest, changes, blocked }`.
- `update_run()` → roda em segundo plano, com o PATH do shell de login do
  usuário (pnpm/cargo/nvm): `git pull --ff-only`, `pnpm install
  --frozen-lockfile` (e do `sidecar/`), `CARGO_TARGET_DIR=<target do executável>
  pnpm tauri build --no-bundle`. Emite `update-progress {stage, line, error}`.
- `update_restart()` → abre o executável novo (após 2 s, para liberar a porta do
  celular) e fecha o app.

## Fora do escopo

Instalação pelo `.deb`/AppImage (não há como recompilar sem o código) e
atualização assinada pelo plugin updater do Tauri.
