# Plugins — spec

Passo 3 dos recursos opcionais (docs/RECURSOS_SPEC.md): features que **não vêm
no Coliseu**. Ficam numa pasta à parte, são instaladas por quem quer e usam o
mesmo contrato dos recursos internos. O piloto é o **Grok**: sai do Coliseu e
vira o primeiro plugin, **sem que quem usa o Grok perceba diferença**.

## O que é um plugin

Uma pasta em `~/.config/coliseu/plugins/<id>/` (Mac:
`~/Library/Application Support/coliseu/plugins/<id>/`):

```
grok/
  manifest.json
  main.js        ← um arquivo só (ES module; quem usa TypeScript compila antes)
```

```json
{
  "id": "grok",
  "nome": "Grok",
  "versao": "1.0.0",
  "descricao": "Contas do Grok Build (xAI) com o uso no rodapé e na janela de contas.",
  "autor": "Coliseu",
  "coliseu": ">=0.8.0",
  "permissoes": {
    "http": ["cli-chat-proxy.grok.com"],
    "arquivos": ["$GROK_HOME", "~/.grok", "{coliseu}/grok"],
    "comandos": ["grok"],
    "terminal": true
  }
}
```

`main.js` exporta uma função que recebe a API do Coliseu e registra o recurso:

```js
export default function ativar(coliseu) {
  coliseu.registrar({ id: "grok", nome: "Grok", /* … contrato Recurso … */ });
}
```

## Carregamento

- Na abertura, o backend lista as pastas de plugins e lê os manifests
  (`plugins_listar`). A interface pede o `main.js` (`plugin_codigo`), cria um
  `Blob` e importa com `import(blobUrl)`.
- A CSP ganha `blob:` em `script-src` (só código que já roda no app cria blobs).
  Um arquivo só evita imports relativos, que não funcionam a partir de um blob.
- Manifest inválido, `coliseu` incompatível ou erro ao ativar: o plugin aparece
  na lista com o erro e fica desligado. O resto do app segue normal.
- Só no app do PC (`api.native`). Pelo celular nada muda: hoje o Grok já não
  aparece lá.

## API que o plugin recebe

### Contrato

O mesmo `Recurso` dos recursos internos (nav, botão, atalhos, tela, `ligar`,
`desligar`), com dois pontos de encaixe novos, que o Grok precisa e que o Codex
também passa a usar por dentro:

```ts
/** Contas no rodapé (uma entrada por conta logada). */
rodape?(): {
  marca: string;            // SVG do logo (na cor do texto)
  nome: string;
  plano?: string | null;
  pico: number | null;      // maior uso (%), para o rodapé recolhido
  corpo: string;            // HTML com as barras de uso (rodapé aberto)
}[];
/** Seção na janela de Contas. */
contas?: {
  titulo: string;
  render(el: HTMLElement): void;      // desenha os cartões dentro de el
  atualizar?(forcar: boolean): void;  // botão ↻ da janela
};
```

### Ajudas de interface

`coliseu.ui`: `barra(rotulo, janela)` (a mesma barra de uso das contas),
`pico(...janelas)`, `idade(ms)` ("há 3 min"), `esc(texto)`,
`icone(nome, tamanho)`, `confirmar(html, ok)`, `avisar(texto)`, `toast(msg)`.
Assim o plugin fica igual ao resto do app.

`coliseu.redesenhar()`: o plugin tem dados novos; o Coliseu redesenha o rodapé
e a seção do plugin na janela de Contas. `coliseu.versao` e `coliseu.id` dizem a
versão do app e o id do plugin.

### Capacidades (backend)

O plugin não tem código Rust. O Coliseu oferece comandos genéricos e confere
cada chamada contra o manifest:

| Chamada | Faz | Confere |
|---|---|---|
| `http(url, {headers, metodo, corpo, timeoutMs})` | requisição pelo backend (a CSP não deixa a página sair) | host em `permissoes.http`; só https |
| `ler(caminho)` / `listar(pasta)` / `existe(caminho)` | lê arquivo, lista pasta | dentro de `permissoes.arquivos` |
| `criarPasta(caminho)` / `remover(caminho)` | cria pasta (0700) / apaga | dentro de `permissoes.arquivos`; `remover` nunca apaga a raiz declarada |
| `caminho(c)` | caminho completo (para pôr num comando, ex.: `GROK_HOME=…`) | dentro de `permissoes.arquivos` |
| `instalado(cmd)` | o comando existe no shell de login? | em `permissoes.comandos` |
| `abrirTerminal(cmd, executar)` | abre um terminal no grupo ativo e digita `cmd` (Enter só se `executar`) | `permissoes.terminal` |
| `notificar(titulo, corpo)` | notificação do sistema | — |
| `env(nome)` | lê variável de ambiente (ex.: `GROK_HOME`) | — |

`~`, `{coliseu}` (a pasta de dados do Coliseu: `~/.local/share/coliseu`) e
`$VAR` no começo do caminho são expandidos pelo backend (uma permissão com
variável não definida não vale nada); caminhos com `..` ou relativos são
recusados. `ler` devolve `null` se o arquivo não existe.

Só no build de testes (debug) e com `COLISEU_TESTE_HTTP=1`, o `http` aceita
`http://127.0.0.1` (o servidor falso da paridade). O plugin Grok lê a URL de
`COLISEU_GROK_BILLING_URL`; num build normal, ela continua presa ao host do
manifest.

### Segurança, sem ilusão

O plugin roda **na mesma página** do Coliseu. As permissões valem para as
capacidades acima, mas um plugin mal-intencionado pode chamar o app por outros
caminhos. É o modelo do VS Code: **plugin só de quem você confia**. A instalação
mostra o autor e as permissões e avisa isso. Isolar plugins (iframe com
postMessage) fica para depois, se aparecerem plugins de terceiros.

## Gerenciar

Configurações → Recursos ganha a seção **Plugins**, abaixo dos recursos:

- cada plugin com nome, versão, autor, etiqueta "plugin" e o liga/desliga (é um
  recurso como os outros: `settings.recursos.<id>`);
- "Permissões" mostra o que o manifest pede; "Remover" apaga a pasta, com
  confirmação, sem mexer nos dados do plugin (ex.: as contas do Grok);
- **Plugins oficiais**: os que vêm com o Coliseu, com o botão "Instalar";
- "Instalar de uma pasta…": copia uma pasta com manifest para a pasta de
  plugins. Instalar por link do GitHub fica para depois.

## Plugins oficiais

Ficam no repositório em `plugins/<id>/` e vão **dentro do pacote** (resource do
Tauri, como o sidecar do chat). Instalar um oficial é copiar do pacote, sem
internet.

- **Atualização:** se a versão empacotada for mais nova que a instalada, o
  Coliseu copia por cima ao abrir. O plugin oficial acompanha o app.
- **Instalação automática do Grok** (para ninguém perder nada na atualização):
  na primeira abertura da versão nova, se existir `~/.grok/auth.json` (ou
  `$GROK_HOME/auth.json`) ou alguma conta em `{coliseu}/grok/`, o plugin Grok é
  instalado sozinho. Quem desligou o Grok nos Recursos continua com ele
  desligado (a chave `recursos.grok` é a mesma). Cada oficial instalado (sozinho
  ou à mão) fica anotado em `plugins/.auto`: quem remove não ganha de novo.

## Piloto: o Grok vira plugin

### O que sai do Coliseu

- `src-tauri/src/grok.rs` e os comandos `grok_accounts`, `grok_add` e
  `grok_remove`.
- Em `accounts.ts`: `refreshGrok`, `grokBlock`, `renderGrokCards`, `grokLogin`,
  o `recursoGrok` e as partes do rodapé e da janela de Contas que são do Grok.
  O rodapé e a janela passam a montar as entradas a partir de `rodape()` e
  `contas` dos recursos ativos. O Codex também passa a usar esses pontos, para
  não ficar caminho duplicado.
- `GrokAccount` e os métodos `grok*` de `transport.ts`; o `grokMark` vai para o
  plugin.

### O que o plugin faz (o mesmo de hoje)

- **Contas:** a padrão (`$GROK_HOME` ou `~/.grok`) e as adicionadas pelo
  Coliseu em `{coliseu}/grok/<id>/`. É a **mesma pasta de hoje**: nada é movido.
- **Login:** lê o `auth.json`, ignora o escopo de chave de API e entende
  `expires_at` em RFC 3339 (a conversão de data vai de Rust para JS).
- **Uso:** `GET https://cli-chat-proxy.grok.com/v1/billing?format=credits`, com
  `Authorization: Bearer`, `X-XAI-Token-Auth: xai-grok-cli`, `x-userid` e o
  mesmo User-Agent. Entende o formato novo (`creditUsagePercent`, período) e o
  antigo (`used`/`monthlyLimit`); proto3 sem porcentagem = 0%.
- **Cache:** no máximo uma consulta a cada 3 min por conta; o ↻ força; falhou,
  mantém o último número bom.
- **Rodapé:** uma entrada por conta logada, com plano e barra (sem ou mês);
  recolhido, mostra o pico.
- **Janela de Contas:** seção Grok com os cartões, "Fazer login" (conta sem
  login), lixeira (menos na padrão, com confirmação) e "Adicionar conta do
  Grok".
- **Adicionar conta:** cria `{coliseu}/grok/<8 hex>/` (0700) e abre um terminal
  com `GROK_HOME='<pasta>' grok login`. Sem o `grok` instalado, digita o
  instalador + login **sem dar Enter** (é script da internet). Atualiza após 60 s.
- **Mensagens iguais:** "não logado — rode o login desta conta", "token
  expirado — abra o grok nesta conta para renovar", "HTTP 401" etc.

## Garantia de que continua funcionando

1. **Testes automáticos do plugin** (`pnpm test`, `node --test`), com a API do
   Coliseu falsa:
   - data RFC 3339 → ms (os mesmos casos do teste Rust atual, mais fuso e fração);
   - `auth.json`: conta normal, só chave de API, vazio, quebrado;
   - resposta de billing: formato novo, antigo, sem porcentagem, erro HTTP
     (mantém o último bom), token expirado (não consulta);
   - cache de 3 min e o forçar;
   - adicionar e remover: caminhos certos, a padrão não remove.
2. **Testes Rust** das capacidades: caminho fora das permissões é recusado,
   `..` é recusado, host fora da lista é recusado, `http://` é recusado.
3. **Paridade no Xvfb**, com uma pasta de teste fazendo papel do `~/.grok` (via
   `GROK_HOME`) e um servidor local respondendo o billing (a URL é configurável
   só no teste):
   - [x] conta padrão logada aparece no rodapé e na janela, com plano e uso;
   - [x] conta adicionada (pasta já existente de antes) aparece igual;
   - [x] rodapé recolhido mostra o pico;
   - [x] "Adicionar conta" cria a pasta e abre o terminal com o comando certo;
   - [x] sem `grok` instalado, o comando fica digitado sem Enter;
   - [x] "Fazer login" numa conta sem login;
   - [x] remover conta adicionada (com confirmação); a padrão não tem lixeira;
   - [x] token expirado e HTTP 401 mostram a mensagem; erro mantém o número;
   - [x] ↻ força a consulta; sem ↻, no máximo uma a cada 3 min;
   - [x] desligar e ligar o Grok em Recursos;
   - [x] **atualização:** um perfil com contas do Grok da versão anterior abre a
     versão nova e o Grok aparece sozinho, sem clicar em nada;
   - [x] perfil sem Grok: o plugin não é instalado e aparece em "Plugins
     oficiais".
   Feito (02/12/2026), com o pacote `.deb` montado e o Grok já fora do núcleo.
   Achado no caminho: o timer de 3 min disparava junto com o vencimento do
   cache e a consulta só saía no tique seguinte (6 min; o núcleo antigo fazia o
   mesmo). O plugin agora dispara 5 s depois do vencimento.
4. **Antes de publicar:** a mesma checagem com uma conta Grok de verdade
   (o Glauber ou o Rodrigo, que trouxeram o Grok no #3), porque aqui não há uma.

## Ordem de implementação

1. Backend: pasta de plugins, `plugins_listar`, `plugin_codigo`, as
   capacidades com as conferências e os testes Rust.
2. Interface: carregar plugins, `coliseu.registrar`, `rodape` e `contas` no
   contrato (o Codex passa a usá-los), seção Plugins nas Configurações.
3. Plugin Grok em `plugins/grok/`, com os testes; empacotamento (resource) e a
   instalação automática.
4. Tirar o Grok do núcleo (Rust e TS) só depois que a paridade passar.

## Fora do escopo

- Instalar por link do GitHub ou por uma "loja".
- Isolar plugins (iframe + postMessage).
- Plugins com processo próprio (o caminho do sidecar). Fica documentado como
  extensão futura; o Grok não precisa.
- Plugins no celular.
- Codex e Navegador como plugins: candidatos depois do Grok.
