# Gravar etapas — spec

Quando você precisa mostrar ao Claude algo que acontece fora do terminal
(navegador, outro app, várias telas seguidas), o Coliseu grava as etapas
sozinho: tira print da janela ativa sempre que algo muda e, ao parar, cola no
terminal um índice. O Claude abre só as imagens que precisar.

**Por que economiza tokens:** gravar não gasta nada (tudo fica no PC). Só
gasta o que entra na conversa: o índice (~150 tokens) e cada imagem que o
Claude abrir (~800–1.200 tokens, janela reduzida a 1.280 px de largura).

Primeira versão: **Linux com X11**. Mac e Wayland ficam para depois (ver o
fim). A captura fica isolada (`gravacao/x11.rs`) para outra plataforma entrar
sem mexer no resto.

## Como se usa

1. **Gravar**: botão ⏺ na barra de abas ou o atalho global **Ctrl+Shift+G**
   (funciona com o Coliseu em segundo plano). O terminal ativo no momento é o
   que vai receber o índice. As telas congelam (um print de cada monitor,
   escurecido) e aparece o **painel**, no monitor onde está o mouse — no jeito
   do print do GNOME:
   - **Seleção** — arrasta um retângulo em qualquer monitor; grava só ali.
   - **Tela** — clica no monitor que quer gravar.
   - **Janela** — acompanha a janela ativa (a que estiver em foco).
   - **●** começa (ou Enter); **✕** ou Esc cancela. O modo fica lembrado.
2. Você faz o que precisa em qualquer programa. Aviso do sistema ao começar:
   "Gravando etapas — Ctrl+Shift+G para parar". No Coliseu, o botão vira
   "● 7 etapas · Parar".
3. **Parar**: o mesmo botão ou atalho. O Coliseu cola no terminal, **sem
   Enter**, uma linha:
   `Gravei 7 etapas da tela em ~/.cache/coliseu/gravacoes/2026-11-30-1412/indice.md (abra só as imagens que precisar)`
   Você escreve o pedido e envia. Aviso: "7 etapas gravadas".
4. Sem nenhuma etapa (nada mudou), não cola nada e avisa.

## O índice (`indice.md`)

```markdown
# Etapas gravadas — 30/11 14:12 a 14:14 (7 etapas)
Modo: Seleção — 2560×76 em 0,0. Imagens nesta pasta. Abra só as que precisar.

| # | Hora | Gatilho | App | Título da janela | Arquivo |
|---|------|---------|-----|------------------|---------|
| 1 | 14:12:03 | início | Google-chrome | Login · acme | 01.png |
| 2 | 14:12:19 | clique | Google-chrome | Pedido #889 · acme | 02.png |
| 3 | 14:12:40 | tempo | Google-chrome | Erro 500 · acme | 03.png |
```

App = `WM_CLASS`; título = `_NET_WM_NAME`. Só a hora das teclas é usada
(gatilho "digitação"), **nunca qual tecla** — nada do que você digita é gravado.

## Gatilhos (modelo do Screenpipe)

Um evento **agenda** um print; o print acontece depois de um tempo de espera
(para pegar o resultado da ação, não o meio dela). Eventos seguidos reagendam
(debounce), mas nunca passam de 2 s de espera desde o primeiro.

| Gatilho | Sinal no X11 | Print após |
|---------|--------------|------------|
| início | ao começar a gravar | na hora |
| janela | `_NET_ACTIVE_WINDOW` mudou na raiz, ou o `_NET_WM_NAME` da janela ativa mudou (o navegador troca o título ao navegar) | 300 ms |
| clique | XInput2 `RawButtonPress` (botões 1–3) | 400 ms |
| digitação | XInput2 `RawKeyPress` | 500 ms sem teclas |
| scroll | XInput2 `RawButtonPress` (botões 4–7) | 400 ms sem scroll |
| tempo | nenhum evento há 5 s | a cada 5 s |

Os eventos XInput2 "raw" chegam de todas as janelas sem precisar de root nem
de foco. Biblioteca: `x11rb` (Rust puro).

## Filtro de repetidos

- O print é da **área escolhida**: no modo Janela, o retângulo da janela ativa
  (com a moldura); em Seleção e Tela, o retângulo fixo. Reduzido para no
  máximo 1.280 px de largura, salvo em PNG. O índice guarda o app e o título
  da janela ativa em todos os modos.
- Antes de guardar, compara com o **último print guardado**: miniaturas em
  cinza de 640 px de largura, contando os pontos que mudaram mais de 24 (de
  0–255). Guarda só se mudou mais de 0,03% da imagem: um cursor piscando fica
  abaixo (~0,01%), uma palavra digitada fica acima (~0,07%). (O dHash de 64
  bits, que os projetos tipo Recall usam, foi testado e é grosso demais para
  telas de sistema: páginas com o mesmo layout e textos diferentes davam
  "iguais".)
- A borda direita (1,5% da largura) fica fora da comparação: a barra de
  rolagem aparece ao rolar e some depois.
- Lembra as **últimas 8 imagens**: voltar a uma tela já gravada não gera
  imagem nova, só uma linha "igual à etapa N" no índice (sem custo de imagem).
- Intervalo mínimo de 1 s entre etapas.
- No modo Janela, nenhuma janela do Coliseu é gravada (nem desta instância nem
  de outra): é onde você escreve o pedido. Em Seleção e Tela vale a área que
  você escolheu.
- O título só conta como gatilho se o texto mudar (o Chrome regrava o título
  sem mudar). Com vários eventos no mesmo print, o rótulo é o mais
  informativo: início > janela > clique > digitação > scroll > tempo.

## Janelas sensíveis

Se o título ou o app da janela ativa tiver "token", "senha", "password",
"secret", "credencial", "api key", "2fa", "código de recuperação" ou for um
gerenciador de senhas (1Password, Bitwarden, KeePass, LastPass), **nem o
print é tirado**: o índice ganha só a linha "— (não gravada: a janela parece
ter senha ou token)". (Achado no primeiro teste real: a página de tokens do
GitHub, com o token novo à mostra, entrou na gravação.) Não cobre dado
sensível em página de título comum.

## Limites

- Até **60 etapas** por gravação. Ao chegar no limite, para de guardar e o
  botão mostra "60 etapas (limite)".
- Para sozinha depois de **30 minutos**.
- Gravações com mais de 7 dias são apagadas ao abrir o Coliseu.
- Pasta: `~/.cache/coliseu/gravacoes/<data-hora>/` (perfil separado:
  `~/.cache/coliseu-<perfil>/…`).

## Backend

- `gravacao/mod.rs`: estado (gravando, pasta, etapas, terminal alvo), agenda
  dos gatilhos, filtro, limites, índice. Emite `gravacao` `{ ativa, etapas,
  limite }` para a interface.
- `gravacao/x11.rs`: conexão X11 própria numa thread: janela ativa e título,
  eventos XInput2 raw, captura (`GetImage` na raiz no retângulo da janela).
- Comandos: `gravacao_iniciar(termId)`, `gravacao_parar()` → `{ pasta,
  etapas, linha }`, `gravacao_estado()`.
- Atalho global: `tauri-plugin-global-shortcut` (Ctrl+Shift+G). No app, o
  front chama iniciar/parar com o terminal ativo e, ao parar, cola a linha no
  terminal com bracketed paste (`ESC[200~ … ESC[201~`), sem Enter.

## Painel

- Uma janela sem moldura por monitor (`gravar-N`, página `gravar.html`), em
  tela cheia e sempre por cima, fundo preto, que só aparece depois de desenhar
  o print congelado daquele monitor (`gravacao_mostrar`; senão pisca cinza)
  (`gravacao_fundo`, PNG em binário) escurecido. O painel só aparece na do
  monitor do mouse; o estado (modo, retângulo) vai entre elas por evento
  (`gravacao-painel`).
- Comandos: `gravacao_preparar()` (congela e abre as janelas),
  `gravacao_painel(monitor)`, `gravacao_fundo(monitor)`,
  `gravacao_iniciar(area)` (fecha o painel e grava) e `gravacao_cancelar()`.
- Teste com vários monitores numa tela virtual: `COLISEU_TESTE_MONITORES="0,0,800,900;800,0,800,900"`
  substitui a lista de monitores do sistema.

## Interface

- Botão ⏺ na barra de abas (só no app do PC). Gravando: vermelho, "● N etapas ·
  Parar".
- Sem X11 (Wayland) ou sem terminal ativo: o botão explica num toast e não
  grava.
- Avisos do sistema ao começar e ao parar (o usuário está em outro app).

## Fora do escopo (por enquanto)

- **Mac**: mesmos gatilhos com `CGEventTap` + ScreenCaptureKit; pede as
  permissões "Gravação de Tela" e "Monitoramento de Entrada". Sem assinatura
  da Apple, o Mac pode pedir de novo a cada atualização.
- **Wayland**: não deixa ouvir cliques de outros apps; print só pelo portal
  (com pedido de permissão). Seria só o gatilho "tempo" + filtro.
- Texto da tela (acessibilidade/OCR) junto com cada print.
- Lista de apps que nunca são gravados (ex.: gerenciador de senhas).
- O Claude pedir um print sozinho ("ver a tela agora").
