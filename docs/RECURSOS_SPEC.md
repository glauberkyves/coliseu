# Recursos opcionais — spec

Features grandes que nem todo mundo usa passam a ser **recursos**: cada uma se
liga e desliga nas Configurações. Desligada, some da tela, solta os atalhos e
para as consultas que faz em segundo plano. O Coliseu fica leve para quem usa
pouco, sem perder nada para quem usa tudo.

Duas etapas:
1. **Aba "Recursos"** com o liga/desliga (o que o usuário vê).
2. **Contrato interno**: cada recurso se registra por uma interface única em vez
   de estar espalhado pelo `main.ts` (o que quem contribui vê). É a base para,
   no futuro, aceitar plugins de fora (fora do escopo aqui).

## 1. Aba "Recursos"

### Quais são

| Recurso | O que liga hoje | Padrão | Desligado |
|---|---|---|---|
| **Janelas** | item na barra lateral, Ctrl+Shift+L, consulta `procs_status` a cada 2 s | ligado | some o item e o atalho; a consulta para. Janelas rodando **continuam vivas** no tmux (ver "Ao desligar") |
| **Arquivos** | item na barra, botão na barra de abas, Ctrl+Shift+B / ⌘B, visualizador de código | ligado | some o painel, o botão e o atalho |
| **Gravar etapas** | botão na barra de abas, Ctrl+Shift+G **global** (vale fora do Coliseu) | ligado no Linux; não aparece no Mac (só X11) | some o botão e o atalho global é **liberado** para outros programas |
| **Navegador** | 🌐 nos terminais (lê o fim da conversa a cada consulta de status), aba Navegador, passo nos Primeiros passos | ligado | o backend para de ler a conversa; somem o 🌐, a aba e o passo. O MCP instalado no Claude Code não é mexido |
| **Pull requests** | item com contador, Ctrl+Shift+P, consulta ao `gh` a cada 60 s, avisos de PR | ligado | some o item, o atalho e os avisos; para a consulta. (Hoje é o "Acompanhar minhas PRs") |
| **Modo chat** | botão Chat ⇄ Terminal | ligado | some o botão. Chats abertos continuam até voltar para o terminal |
| **Codex** | uso do Codex no rodapé e na janela de contas, consulta a cada 3 min | ligado (só aparece com o `codex` logado) | some do rodapé e da janela; para a consulta. (Era o "Mostrar o Codex no rodapé") |
| **Grok** | contas do Grok no rodapé e na janela de contas, consulta a cada 3 min. Desde a 0.8.0 é um **plugin** (docs/PLUGINS_SPEC.md) | ligado (só aparece com uma conta logada) | some do rodapé e da janela; para a consulta |
| **Docker** | item na barra (com o nº de containers rodando), Ctrl+Shift+K, tela de containers, consulta ao `docker ps` (2,5 s com a tela aberta, 15 s fechada; 5 min sem docker instalado) | **desligado** | some o item, o atalho e a tela; para a consulta. Sem o `docker` instalado, o item não aparece mesmo ligado |
| **Notas** | botão na barra de abas, Ctrl+Shift+J / ⌘J, painel lateral (divide o espaço com Arquivos) | **desligado** | some o botão e o painel; o que estava esperando para salvar é salvo na hora |

Ficam **fora** da lista:
- Acesso pelo celular: já vem desligado e tem liga/desliga próprio.
- Ditado e botão de imagem: são botões pequenos, sem consultas.
- O que é a base: terminais, grupos, contas do Claude, notificações, atualização.

### Tela

- Aba **Recursos** nas Configurações, logo depois de Aparência.
- Um cartão por recurso: ícone, nome, uma linha do que faz e o liga/desliga.
- Recurso indisponível na plataforma não aparece (ex.: Gravar etapas no Mac;
  pelo celular só aparecem PRs, Codex e Grok).
- Vale na hora, sem reiniciar.
- As abas próprias (Pull requests, Navegador) somem quando o recurso está
  desligado; para ligar de novo, é na aba Recursos.
- A aba "Sidebar" saiu: o único item dela (Codex no rodapé) virou recurso, e a
  dica da largura da sidebar foi para a aba Recursos.
- Os Primeiros passos pulam o passo do Navegador com ele desligado, e o
  "Mostrar pull requests" do passo do GitHub liga/desliga o recurso.

### Ao desligar

- **Janelas com algo rodando:** pergunta antes: "2 janelas estão rodando
  (proj · dev, api · docker). Elas continuam rodando em segundo plano e voltam
  quando você ligar as Janelas de novo." [Desligar] [Parar e desligar]
  [Cancelar]. "Parar e desligar" manda Ctrl+C em cada uma.
- **Gravação em andamento:** para a gravação (como o botão Parar) e desliga.
- **Tela aberta do recurso** (Janelas, PRs, arquivo no visualizador): volta para
  os terminais.

### Onde fica salvo

- `settings.recursos: { [id]: boolean }`. Sem valor salvo: o padrão do recurso
  (ligado, menos Docker e Notas).
- Migração na primeira leitura:
  - `prs.enabled = false` → `recursos.prs = false`;
  - `ui.showCodex = false` → `recursos.codex = false`.

  Os campos antigos deixam de ser lidos (ficam no arquivo, sem efeito).
- O backend lê do mesmo `settings` por `config::recurso(&settings, "id")`, com
  os mesmos padrões:
  - `terms_status` só chama `navegador::uso` com o Navegador ligado;
  - o atalho global Ctrl+Shift+G é registrado só com Gravar etapas ligado.
    `settings_save` registra ou libera quando o valor muda.
  - Os demais (Janelas, PRs, Codex, Grok) já são consultados pela interface:
    parar a consulta lá basta.

## 2. Contrato interno

Hoje cada feature encosta no `main.ts` (~1.950 linhas) em vários pontos: um
item no `index.html`, um `case` no atalho, um botão no `renderTabs`, um
`setInterval`, um `if` no `setView`. Cada PR novo mexe nesses mesmos lugares.

A proposta: uma interface única em `src/recursos.ts`, e o `main.ts` só percorre
a lista.

```ts
export interface Recurso {
  id: RecursoId;
  nome: string;
  descricao: string;
  icone: IconName;
  marca?(tamanho: number): string;          // logo próprio (ex.: Docker) no lugar do ícone
  padrao?: boolean;                          // sem escolha salva (padrão: ligado)
  /** Existe nesta plataforma? (ex.: gravar só no Linux; nada nativo no celular) */
  disponivel(): boolean;

  // Pontos de encaixe (todos opcionais)
  nav?: { rotulo: string; icone: IconName; titulo: string; extra?(): string; ativo?(): boolean; abrir(): void; visivel?(): boolean };
  botao?: { ordem: number; html(): string }; // barra de abas; fixos: imagem 20, microfone 30, buscar 50, dividir 60/70
  acao?(act: string): boolean;               // clique num data-act da barra de abas
  atalhos?: Record<string, () => void>;      // "KeyX" = Ctrl+Shift+X; "Meta+KeyX" = ⌘X
  tela?: { id: string; abrir?(): void };     // mostra #<id>-view

  /** Começa consultas e escutas (ao abrir o app ou ao ligar). */
  ligar(host: Host): void;
  /** Para tudo e limpa o que mostrou. false = o usuário cancelou. */
  desligar(host: Host): Promise<boolean> | boolean | void;
}
```

`Host` é o pedaço do `main.ts` que os recursos usam: `cfg()`, `setCfg()`,
`activeGroupId()`, `activePaneId()`, `view()`, `setView()`, `toast()`,
`escolher()` (diálogo com botões, por cima do que estiver aberto), `render()`
e `focar()`. Nada além disso.

O `main.ts` passa a:
- montar os itens da barra lateral a partir de `nav` (sai do `index.html`);
- juntar os `botoes()` no `renderTabs`;
- consultar os `atalhos` no `handleKey`;
- mostrar a `tela` certa no `setView`.

As abas das Configurações de cada recurso (Pull requests, Navegador) continuam
no `settings.ts`, que só as esconde com o recurso desligado: mover a página
inteira para o recurso não deixaria nada mais simples.

### Onde ficou cada um

| Recurso | Arquivo | Usa |
|---|---|---|
| Pull requests | `prs.ts` | nav, atalho P, tela `prs` |
| Arquivos | `files.ts` | nav, botão (80), atalhos B e ⌘B, tela `file` (visualizador) |
| Janelas | `run.ts` | nav, atalho L, tela `run`, diálogo ao desligar |
| Gravar etapas | `gravacao-ui.ts` (saiu do `main.ts`) | botão (10); o atalho global é do backend |
| Navegador | `main.ts` | só liga/desliga (o 🌐 e a aba consultam `ligado`) |
| Modo chat | `main.ts` | botão (40) e o item do menu; chats abertos seguem |
| Codex | `accounts.ts` | só as consultas e o rodapé |
| Grok | `plugins/grok/main.js` (plugin) | só as consultas e o rodapé |
| Docker | `docker.ts` (+ `logviewer.ts`) | nav (com logo e `visivel`), atalho K, tela `docker`; padrão desligado |
| Notas | `notes.ts` | botão (75), atalhos J e ⌘J; padrão desligado |

O backend Rust não ganha sistema de plugins: cada módulo continua com os
próprios comandos, e o `config::recurso` decide o que roda em segundo plano.

## Testes

- **Rust:** `config::recurso` (padrão, valor salvo, migração de `prs.enabled` e
  `ui.showCodex`).
- **Xvfb**, para cada recurso:
  - ao desligar, somem o item, o botão, o atalho e a aba;
  - ao religar, tudo volta sem reiniciar o app.
- **Consultas:** com tudo desligado, nenhuma chamada a `procs_status`,
  `prs_get`, `codex_account` ou `plugin_http` do Grok, e nenhuma leitura de conversa
  pelo `navegador::uso` (contar no log de depuração).
- **Ctrl+Shift+G liberado:** com Gravar etapas desligado, apertar o atalho não
  abre nada.
- **Janelas:** com uma janela rodando, desligar e religar as Janelas; ela segue
  viva e volta com o histórico.
- **Configurações antigas:** quem tinha PRs ou Codex desligado continua com eles
  desligados depois da atualização.

## Fora do escopo

- **Plugins de fora** (passo 3): pasta `~/.config/coliseu/plugins/<nome>` com
  `manifest.json`, script servido por protocolo próprio (a CSP bloqueia script
  de fora), processo à parte para o backend e instalação pela interface. Fica
  para quando houver quem queira escrever um. O contrato do passo 2 é a API que
  eles usariam.
- Desligar recursos por grupo (ex.: Janelas só no projeto X).
