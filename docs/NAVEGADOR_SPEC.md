# Navegador — spec

O Claude controla o **Chrome do usuário** (o de sempre, logado): navegar,
clicar, preencher, testar fluxos e investigar bugs no console, na rede e na
performance. O Coliseu ajuda a ligar e a manter ligado.

| Ferramenta | Papel | Depende da conta do Claude? |
|---|---|---|
| **Chrome DevTools MCP** (`chrome-devtools-mcp --autoConnect`) | **Caminho principal.** Navega, clica, preenche, print, console, rede, performance. | **Não.** Conecta pela depuração remota do Chrome. |
| Claude in Chrome (extensão + `/chrome`) | Opcional. Trabalha num grupo de abas próprio. | **Sim.** Só conecta se a extensão estiver logada na mesma conta do `claude` daquele terminal. |

As contas do Coliseu só trocam as credenciais (`CLAUDE_SECURESTORAGE_CONFIG_DIR`);
a configuração do Claude Code (`~/.claude.json`, MCPs) é a mesma para todas.
Por isso um `claude mcp add --scope user` vale para todas as contas.

## Plano B entre a extensão e o DevTools

Com a extensão ligada, o Claude Code a prefere; quando ela não conecta (logada em
outra conta ou organização: "Browser extension is not connected"), o Claude
desistia sem tentar o DevTools. O Coliseu instala uma **regra** para o Claude em
`~/.claude/rules/coliseu-navegador.md` (regras do usuário: todos os projetos, e
todas as contas, porque o `~/.claude` é o mesmo):

- falhou por conexão num caminho → faz a mesma tarefa pelo outro, sem perguntar;
- só diz que não consegue depois de tentar os dois, e diz o que falta;
- no DevTools, vários passos na mesma página num `evaluate_script` só (a ideia
  boa do browser-use, que avaliamos e não adotamos: o MCP dele não tem segredos).

**Vem ligada:** ao abrir, se o Claude Code está instalado (`~/.claude` existe), o
Coliseu instala a regra ou a reescreve com o texto desta versão. **Remover a regra**
(Configurações → Navegador) apaga o arquivo e grava a marca
`~/.config/coliseu/sem-regra-navegador` (uma só para todas as instâncias, como a
regra), e aí o Coliseu não a põe de volta; **Ativar** ou **Ligar** tiram a marca.
Apagar o arquivo à mão não basta: volta ao abrir (o cabeçalho do arquivo avisa).
Desligar o recurso Navegador não a apaga (como o MCP). Alternativa descartada: `CLAUDE_CODE_ENABLE_CFC=0` por terminal, porque o
Coliseu não sabe em que conta a extensão está logada.

## Verificação (`navegador_check`)

| Item | Como confere |
|---|---|
| Chrome instalado e versão | `google-chrome --version` (ou `google-chrome-stable`, `chromium`). O `--autoConnect` pede **144+**. |
| Chrome aberto | processo `chrome` rodando. |
| Depuração remota ligada | `~/.config/google-chrome/DevToolsActivePort` existe **e** a porta da 1ª linha aceita conexão em 127.0.0.1 (o arquivo pode sobrar de uma sessão antiga). |
| MCP no Claude Code | `~/.claude.json` → `mcpServers["chrome-devtools"]` existe; avisa se faltar `--autoConnect` nos args. |
| Node (para o `npx`) | o mesmo teste das ferramentas dos Primeiros passos. |
| Regra do plano B | `~/.claude/rules/coliseu-navegador.md` existe. |
| Extensão (opcional) | pasta `~/.config/google-chrome/*/Extensions/fcoeoabgfenejglbffodgkkbkcdhcgfn` e o conector `NativeMessagingHosts/com.anthropic.claude_code_browser_extension.json`. |

Ações:
- `navegador_abrir_depuracao()` → `google-chrome chrome://inspect/#remote-debugging`
  (abre no Chrome já aberto; é onde se liga "Allow remote debugging").
- `navegador_mcp_add()` → `claude mcp add chrome-devtools --scope user -- npx chrome-devtools-mcp@latest --autoConnect`
  pelo shell de login (acha o `claude` e o `npx` do nvm). Se já existe, não faz nada.
- Chrome antigo: linha de terminal com `sudo apt install --only-upgrade google-chrome-stable`
  (a mesma "linha de terminal" dos Primeiros passos). Sem Chrome: link de download.

## Primeiros passos: novo passo "🌐 Navegador" (opcional)

Entre GitHub e Celular. Um item por vez, como no passo do celular (os feitos
viram ✓):
1. **Chrome 144 ou mais novo** — confere sozinho; se antigo, a linha de terminal
   para atualizar.
2. **Ligar a depuração remota** — botão "Abrir no Chrome" (abre o
   `chrome://inspect/#remote-debugging`) + "ligue *Allow remote debugging*".
   Confere a cada 3 s até ficar ✓.
3. **Ligar no Claude Code** — botão "Ligar" (roda o `claude mcp add`). ✓ quando
   aparecer no `~/.claude.json`.

Pronto: "Peça ao Claude *'abra o meu sistema e veja os erros do console'*. Na
primeira vez, o Chrome pede permissão." Uma linha sobre a extensão: opcional, e
só funciona na conta em que estiver logada.

## Configurações: nova aba "Navegador"

- A mesma lista de verificação, compacta, com ✓/✗ e o botão de cada item que
  falta ("Abrir no Chrome", "Ligar", "Atualizar o Chrome"), e "Verificar de
  novo". Para quem já usava o Coliseu antes deste passo existir.
- **Extensão Claude in Chrome (opcional)**: instalada sim/não, ligada ao
  Claude Code sim/não, e o aviso de que ela só conecta na conta do Claude em que
  estiver logada.

## Ícone nos terminais

Um 🌐 no item do terminal na sidebar **só enquanto o Claude está mexendo no
navegador**: a sessão está trabalhando (ou esperando permissão) e a última
ferramenta que ela chamou é de navegador. Some quando ele passa para outra
ferramenta ou termina.

- O Coliseu já lê o fim do arquivo da sessão (`context.rs`); `navegador::uso`
  procura, de trás para frente, a última chamada de ferramenta:
  `mcp__chrome-devtools__*` → `via: "devtools"`, `mcp__claude-in-chrome__*` →
  `via: "extensao"`, outra → nada. Vai em `ClaudeInfo.navegador {via, acao}`.
- Cor pelo caminho (DevTools roxo, extensão azul), pulsando de leve.
- O título diz o caminho e a ação: "Usando o navegador pelo Chrome DevTools:
  vendo a rede" (rede, console, performance, olhando a página, rodando script,
  interagindo, navegando, esperando; senão o nome da ferramenta).

(Versões anteriores mostravam um 🌐 por **conta** da extensão — riscado onde
ela não conecta, depois só onde conecta. Saiu: o que importa ver é o uso.)

## Fora do escopo

- Trocar o login da extensão (ela é isolada no Chrome; não há como).
- Ler a conta da extensão dos arquivos do Chrome (formato interno, sem garantia).
- Firefox e outros navegadores.
- Mac: os caminhos do Chrome são outros (`~/Library/Application Support/Google/Chrome`);
  a verificação fica para quando o Mac for testado.
