# Modo ao vivo — spec

> Branch: `ao-vivo`. Conversar por voz com o Claude Code de um terminal: você
> fala, o Coliseu digita e envia, o Claude responde, o Coliseu fala a resposta.
> Uma janelinha flutuante mostra o que está acontecendo. **Sem custo**: voz e
> transcrição rodam na máquina; o Claude gasta da assinatura como sempre.

## 1. Objetivo

Usar o Claude "de mãos livres", olhando para outro programa, sem perder de vista
o que ele está fazendo. Não precisa ser instantâneo: é por turnos (fala → envia →
responde → fala).

**Não-objetivos (agora):** ligação de voz contínua estilo Gemini Live, falar por
cima do Claude enquanto ele trabalha, responder permissões por voz, Codex, Mac e
Wayland (ver §10).

## 2. Decisões

| Tema | Decisão | Motivo |
|---|---|---|
| Forma | **Recurso nativo** do Coliseu (registro de `recursos.ts`), **não plugin**. O usuário só liga ou desliga | Precisa de microfone, processos, janela própria e terminal já aberto — capacidades que não vale abrir para plugins |
| Voz (falar) | **Vozes do Piper** pelo **motor de voz**: o programa do Piper 1.8 (`libpiper`, código oficial) compilado no nosso CI e publicado como pacote (`scripts/voz-motor.sh`, workflow `voz-motor`, release `voz-motor-N`, pré-release). O Coliseu baixa ao ligar a Voz e o chama **por fora**: processo aberto que recebe uma frase por linha e devolve um WAV | Grátis, offline, voz natural. Piper e espeak-ng são GPL-3 e o Coliseu é MIT: nada GPL é ligado ao Coliseu. Sem Python. O binário pronto do Piper (2023) não roda as vozes atuais (pedem Piper 1.5+) |
| Pacote do motor | `piper_exe` + `libpiper.so` + `libonnxruntime.so.1` (NuGet oficial da Microsoft, SHA-256 conferido; o link das releases do GitHub não existe mais) + `espeak-ng-data` + licenças (~17 MB). Código-fonte correspondente publicado junto (`coliseu-voz-motor-fontes.tar.gz`). O Coliseu confere o SHA-256 fixo no código antes de extrair; o tar recusa caminho ou link para fora | Download verificável e reproduzível (mesmo SHA-256 em duas montagens) |
| Igual ao Piper em Python | O Python é a referência das vozes. O motor usa um commit do `main` do Piper com a correção dos fonemas de vários caracteres (`vowel_clusters`: eɪ, aɪ, oʊ — a 1.8.0 os quebrava) e o **mesmo espeak-ng** do Python (o libpiper ainda aponta para um de 2025, que pronuncia diferente). O Coliseu normaliza cada frase como o Python (pico em 1,0, PCM 16) e só corta o texto no fim das frases. Conferido: ids de fonema idênticos aos do Python e a mesma duração | Sem isso a voz saiu bem diferente da amostra aprovada (24% mais lenta, metade do volume, vogais erradas) |
| Tocar o áudio | Fora do WebKitGTK, pelo servidor de som **que está ativo** (ver Áudio abaixo) | Evita os limites de mídia do WebKitGTK |
| Voz reserva | `spd-say` (speech-dispatcher) | Já vem no Ubuntu; robótica, mas funciona sem baixar nada |
| Transcrição | **Parakeet TDT 0.6B v3** (NVIDIA, 25 línguas europeias, conversão oficial `ggml-org/parakeet-GGUF`, `q4_k`, ~416 MB, MIT) pelo `parakeet-cli` do **whisper.cpp v1.9.6**, que vai no pacote do motor (versão 2) e é chamado por fora, uma vez por fala, com o áudio pela entrada padrão (`-f -`) | Medido com frases faladas pela faber: Parakeet ~0,6 s por frase e o melhor acerto ("commit", "frete", "Branch"); whisper `base` ~0,8 s e `small` ~2,6 s, ambos errando mais. O `whisper-rs` exigiria `libclang` para compilar e pesaria no app |
| Microfone | `parec` / `pw-record` / `arecord` (do servidor ativo) como processo filho, PCM 16 kHz mono no stdout, aberto só enquanto o modo ao vivo está ligado | O WebKitGTK não dá microfone; evita dependência de áudio nativa no Rust |
| Áudio | Descobre o servidor ativo ao iniciar: `pactl info` responde → PulseAudio (ou PipeWire com camada Pulse) → `paplay`/`parec`; senão PipeWire puro → `pw-play`/`pw-record`; senão ALSA → `aplay`/`arecord` | **Ter o programa instalado não basta**: numa máquina com PulseAudio o `pw-play` existe e falha ("no node available") |
| Fim da fala | Detector de silêncio por energia (RMS): ~1 s de silêncio depois de fala encerra a frase | Simples; o Parakeet devolve vazio para trechos sem fala |
| Eco | **Meio-duplex**: microfone pausado enquanto o Coliseu fala e enquanto o Claude trabalha | Sem eco nem frases soltas no meio do trabalho; dispensa fone |
| Envio | O texto vai para o terminal como digitado + Enter (mesmo caminho do índice da gravação) | Tudo fica visível no terminal; mesma sessão, mesma conta |
| Saber o que o Claude faz | `~/.claude/sessions/<pid>.json` (busy / idle / waiting, já lido em `agents.rs`) + o `.jsonl` da conversa (já achado em `context.rs`) | Sem hooks; mesmo dado que as notificações usam |
| Visão | Print da área escolhida (seleção / tela / janela — o painel da gravação, no modo **escolher**: o botão vira "Ver esta área" e nada é gravado) a cada fala, com o caminho no texto enviado: `<fala> [print da tela agora: ~/.cache/coliseu/vivo/…/03.png — abra se precisar]`. Sem print novo quando a tela não mudou (mesmo filtro da gravação), quando a janela em foco parece ter senha/token, ou, no modo Janela, quando o Coliseu está em foco; a janela flutuante diz o motivo | Reaproveita `gravacao/x11.rs`; o Claude abre só se precisar |
| Downloads | Motor (~25 MB, SHA-256 fixo, com `VERSAO`: o Coliseu baixa de novo quando o dele é mais novo) + voz (~63 MB, do repositório oficial de vozes, tamanho conferido com o catálogo) em `{coliseu}/voz/`; o modelo do Parakeet (~416 MB, SHA-256 fixo) só na primeira vez que o modo ao vivo começa. Tudo só com confirmação | Nada é baixado sem o usuário ver |

## 3. Janela flutuante

Abre ao ligar o modo e fecha ao desligar. Pequena (≈ 340 × 220), sempre por cima,
sem bordas, fora da barra de tarefas, arrastável; lembra a posição (padrão: canto
inferior direito do monitor do mouse). Mesmo tema do Coliseu.

```
┌─ ● Ao vivo · api-pedidos (Loja) ───────── ⏸ ✕ ┐
│                                          │
│  ◌ Claude trabalhando · 14 s             │
│    ✓ Leu src/pedidos.ts                  │
│    ✓ Procurou "calcularFrete"            │
│    ▸ Rodando: npm test                   │
│                                          │
│  Você: "por que o teste de frete falha?" │
│  [print: janela Chrome]           trocar │
└──────────────────────────────────────────┘
```

**Estado (linha principal), um de cada vez:**

| Estado | Mostra | Ação na janela |
|---|---|---|
| Ouvindo | 🎙 + barra de nível do microfone | ⏸ pausa o microfone |
| Transcrevendo | "Entendendo…" | — |
| Enviado / Claude trabalhando | tempo desde o envio + passos (abaixo) | **Interromper** (manda Esc ao terminal) |
| Aguardando você | "O Claude pede permissão: Bash `rm …`" | **Abrir terminal** (traz o Coliseu para a frente, no terminal certo) |
| Falando | 🔊 + o texto que está sendo lido | **Pular** (para a leitura e volta a ouvir) |
| Erro | mensagem curta (ex.: "microfone não encontrado") | — |

**Passos do Claude** (o "pensando"): lidos do `.jsonl` da conversa enquanto ele
trabalha, um por ferramenta, em português curto: "Leu `x`", "Editou `x`",
"Rodando: `cmd`", "Procurou "…"", "Abriu o navegador", "Subagent: …". Mostra os
últimos 4; o atual com ▸. Texto intermediário do Claude aparece como "Pensando…"
(o conteúdo do raciocínio não é mostrado — nem sempre vem no arquivo).

**Rodapé:** a última fala transcrita (para conferir se entendeu certo) e, com a
a linha da visão: desligada (**Ligar**) ou a área e o que aconteceu com o último print, com **Trocar** e ✕ (desliga).

✕ encerra o modo ao vivo. Fechar o Coliseu também encerra.

## 4. Fluxo

```
ligar → [Ouvindo] —fala + 1 s de silêncio→ [Transcrevendo]
      → (texto vazio ou só ruído? volta a Ouvindo)
      → (visão ligada? tira o print) → digita + Enter → [Claude trabalhando]
      → status waiting → [Aguardando você] (fala o aviso uma vez) → status busy de novo → [Claude trabalhando]
      → status idle → [Falando] a resposta → [Ouvindo]
```

- O modo liga **num terminal** (o ativo) que tenha Claude aberto. Sem Claude no
  terminal: avisa e não liga.
- Se o Claude já estiver trabalhando ao ligar, começa em "Claude trabalhando".
- Trocar de aba no Coliseu não muda o terminal do modo ao vivo.
- Fala com menos de ~0,4 s ou que o Parakeet devolve vazia é ignorada.

## 5. O que é falado

A **última resposta de texto** do turno (do `.jsonl`), limpa para ouvir:

- blocos de código → "(tem código no terminal)";
- markdown (`**`, `#`, tabelas, links) → só o texto; URLs → "link";
- caminhos longos → só o nome do arquivo;
- mais de ~600 caracteres → lê até o fim da frase perto disso e diz "o resto está
  no terminal".

Parou esperando a pessoa: "O Claude está esperando você: <motivo>. Responda no
terminal." (motivo: o mesmo texto das notificações, ex.: "pedido de permissão") —
uma vez por pedido.

## 6. Ligar, desligar e onde aparece

**Configurações → Recursos → Voz**: um interruptor, como os outros recursos.
**Vem desligado.** É a única escolha obrigatória do usuário. (No passo 2 o mesmo
recurso ganha o modo ao vivo.)

- **Ao ligar pela primeira vez:** mostra o que será baixado (motor de voz
  ~25 MB e a voz pt-BR ~63 MB; o modelo do Parakeet na primeira vez do modo ao vivo) e baixa só se
  confirmar, com o progresso no canto da tela. Sem confirmar, ou se o download
  falhar, o interruptor volta para desligado.
- **Ligado:** aparecem o botão na barra de abas (ao lado do microfone do ditado,
  só no app do PC) e o atalho global (§11) que inicia/encerra o modo ao vivo no
  terminal ativo.
- **Desligado:** some botão e atalho, o atalho global é liberado, nada roda
  (nenhum microfone, nenhum processo).
  Os modelos baixados ficam; **Remover arquivos baixados** apaga `{coliseu}/voz/`.
- **Ajustes** (dentro do item, só com ele ligado; todos com padrão bom):
  voz (Piper / voz do sistema), visão ligada ao iniciar (padrão: não), limite de
  leitura (padrão: ~600 caracteres).

O Parakeet só roda enquanto transcreve uma fala (um processo por fala), então
nada fica na memória fora do modo ao vivo.

### Vozes

Uma voz do Piper são dois arquivos (`.onnx` + `.onnx.json`, ~63 MB). Em
**Ajustes → Voz**, a lista das vozes instaladas, com a ativa marcada:

- **Catálogo do Piper** (`voices.json` do repositório oficial de vozes): 190
  vozes em 63 idiomas; em português: `pt_BR-faber`, `pt_BR-cadu`, `pt_BR-jeff`,
  `pt_BR-edresson` (qualidade baixa) e `pt_PT-tugão`. Filtra pelo idioma, mostra a
  licença de cada uma (**Ficha**: o `MODEL_CARD`, baixado junto), **ouvir** (frase
  de teste, depois de baixar) e **baixar**. A primeira voz vem no download inicial: **`pt_BR-faber`, sem efeito,
  velocidade 1,12** (um pouco mais lenta que o normal) — escolhida ouvindo as
  amostras.
- **Adicionar de arquivo**: escolher um `.onnx` (o `.onnx.json` ao lado é
  obrigatório). Para vozes da comunidade ou treinadas pelo usuário — inclusive
  com a própria voz; o treino é feito fora do Coliseu. O Coliseu só confere que
  o motor consegue carregar e gerar uma frase de teste.
- **Voz do sistema** (`spd-say`): sempre na lista, sem download.
- Por voz: **velocidade** (Rápida 0,9 · Normal 1,0 · Calma 1,12 · Lenta 1,25 — o
  `length_scale` da voz) e **remover**. Não dá para remover a voz ativa sem
  escolher outra.
- **Remover arquivos baixados** apaga o motor e todas as vozes e desliga o
  recurso (ligar de novo baixa outra vez).

Ficam em `{coliseu}/voz/vozes/<nome>/`. Voz de arquivo é copiada para lá (o
original pode ser apagado).

## 7. Entrega em passos

1. **Resposta falada.** O recurso "Voz" nas Configurações (ligar com download
   confirmado, desligar, remover arquivos), motor de voz por fora, limpeza do
   texto (§5), botão 🔊 por terminal (na barra de abas, só com Claude no
   terminal; vale até fechar o app): quando o Claude daquele terminal termina,
   fala a resposta; clicar enquanto fala para; o Claude voltar a trabalhar
   também para. `spd-say` como reserva. Vozes (§6): catálogo, adicionar de
   arquivo, velocidade, remover. A primeira frase toca enquanto a próxima é
   gerada.
2. **Ao vivo.** Microfone + detector de silêncio + Parakeet + envio + a janela
   flutuante com estados e passos (§3, §4) + atalho global. Download do modelo
   do Parakeet e do motor versão 2.
3. **Visão.** Escolher a área (painel da gravação), print a cada fala, caminho
   no texto enviado, não repetir print igual ao anterior. A última área fica
   salva; "Ligar a visão ao começar" (Configurações → Voz) já começa com ela.
4. **Mac.** O mesmo modo ao vivo no macOS (Apple Silicon e Intel), sem nada
   para o usuário instalar:

   | Peça | Linux (hoje) | Mac |
   |---|---|---|
   | Voz | Piper (motor do CI) | **Piper** também: o CI compila o motor para macOS (arm64 e x86_64) na mesma tag `voz-motor-N`; mesma voz e pronúncia. Reserva: `say` (vem no Mac) |
   | Tocar | `paplay` / `pw-play` / `aplay` | `afplay` (vem no Mac) |
   | Microfone | `parec` / `pw-record` / `arecord` | Nativo, pelo crate `cpal` (CoreAudio), só no build do Mac; 16 kHz mono como hoje. Permissão de microfone do macOS (`NSMicrophoneUsageDescription` no bundle) |
   | Transcrição | `parakeet-cli` (CPU) | `parakeet-cli` com **Metal**, no motor do Mac |
   | Visão | X11 (`gravacao/x11.rs`) | `screencapture -x -R x,y,w,h` (vem no Mac); permissão de Gravação de Tela. Painel com Tela e Seleção primeiro; Janela depois (precisa do id da janela em foco) |
   | Janela flutuante | transparente | transparente exige `macos-private-api` no Tauri; sem ele, fundo sólido |
   | Atalho | Ctrl+Alt+Espaço | Ctrl+Option+Espaço (o Cmd+Espaço é do Spotlight) |

   **Mexer no computador** já existe no Mac pelo próprio Claude Code (o MCP
   embutido `computer-use`, ligado em `/mcp`; Pro, Max e Ultra): o modo ao vivo
   só conversa, e os pedidos de permissão dele aparecem como "Aguardando você".
   Testes: CI do macOS (build e unitários) e teste manual num Mac (não há Xvfb).

Cada passo é testado no Xvfb e aprovado antes do próximo.

## 8. Privacidade

- Áudio do microfone fica só na memória, até virar texto; nunca é gravado em
  disco.
- Os prints ficam numa pasta temporária do Coliseu, apagada ao encerrar o modo
  (o Claude pode já tê-los lido — vai na conversa dele como qualquer imagem).
- Logs guardam só estados e tempos, nunca o texto falado.
- Nada sai da máquina além do que já sai hoje (o texto enviado ao Claude).

## 9. Testes

- **Unitários:** limpeza do texto para fala (§5); detector de silêncio com PCM
  sintético (fala, pausa curta, pausa longa, ruído baixo); `.jsonl` → passos
  da janela; máquina de estados com status falso.
- **Xvfb (:99):** sem microfone real — `COLISEU_TESTE_MIC=<pasta>` entra no lugar do
  microfone (os `.raw` da pasta, 16 kHz mono, um por vez que volta a ouvir, em
  tempo real; só no build de teste); `COLISEU_TESTE_VOZ=<pasta>` grava o que seria falado em
  WAV em vez de tocar. Sessão do Claude falsa (o teste escreve o
  `sessions/<pid>.json` e o `.jsonl`) e uma com o `claude` real.
- **Manual na máquina do usuário:** microfone e alto-falante de verdade, tempo
  de transcrição com o modelo `small`, qualidade da voz.

## 10. Depois (fora desta entrega)

- Mexer no computador no Linux (clicar e digitar onde precisar): o Claude Code
  só tem isso no Mac. Candidato: o MCP `agent-sh/computer-use-linux` (MIT, Rust,
  X11 e Wayland), testado no Xvfb em 03/12/2026: clica pelos botões da árvore de
  acessibilidade (AT-SPI) em ~0,25 s, digita pelo XTEST e **recusa agir quando não
  confirma a janela-alvo**. No GNOME X11 precisa do `wmctrl` ou da extensão do
  GNOME Shell dele. Pontos a ver: teclado ABNT2 (avisa que acentos/símbolos podem
  sair trocados) e o indicador na tela (só no GNOME). Precisa de spec própria.
- Wayland: microfone igual; print pelo portal (como a gravação fará).
- Responder permissões por voz ("pode", "não").
- Falar por cima: interromper o Claude ou enfileirar a próxima mensagem.
- Celular: a página do chat já tem leitura em voz do navegador; dá para ligar
  lá a mesma leitura (§5).

## 11. Em aberto

- Atalho global: **Ctrl+Alt+Espaço** (livre no GNOME, não briga com terminais).
- Licença de cada voz do Piper (vem no cartão de cada uma): oferecer só vozes
  que permitam uso e redistribuição do download. `pt_BR-cadu`, `faber` e `jeff`
  foram treinadas com dados CC0.
- ~~Modelo do whisper~~: decidido, Parakeet (ver §2).
