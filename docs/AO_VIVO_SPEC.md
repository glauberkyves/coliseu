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
| Voz (falar) | **Vozes do Piper** (modelo ONNX + fonemas do espeak-ng) rodadas **dentro do Coliseu**, em Rust (`ort` + espeak-ng), sem o programa do Piper | Grátis, offline, voz natural. O binário pronto do Piper (2023) travou com as vozes atuais (1.5) e o Piper atual (1.8) é pacote Python GPL-3 — o Coliseu não deve depender de Python |
| Tocar o áudio | Fora do WebKitGTK, pelo servidor de som **que está ativo** (ver Áudio abaixo) | Evita os limites de mídia do WebKitGTK |
| Voz reserva | `spd-say` (speech-dispatcher) | Já vem no Ubuntu; robótica, mas funciona sem baixar nada |
| Transcrição | **whisper.cpp** pelo crate `whisper-rs`, modelo `small` quantizado (~190 MB), idioma `pt` | Grátis, offline, bom em português; sem programa externo para instalar |
| Microfone | `parec` ou `pw-record` (do servidor ativo) como processo filho, PCM 16 kHz mono no stdout | O WebKitGTK não dá microfone; evita dependência de áudio nativa no Rust |
| Áudio | Descobre o servidor ativo ao iniciar: `pactl info` responde → PulseAudio (ou PipeWire com camada Pulse) → `paplay`/`parec`; senão PipeWire puro → `pw-play`/`pw-record`; senão ALSA → `aplay`/`arecord` | **Ter o programa instalado não basta**: numa máquina com PulseAudio o `pw-play` existe e falha ("no node available") |
| Fim da fala | Detector de silêncio por energia (RMS): ~1 s de silêncio depois de fala encerra a frase | Simples; o whisper descarta trechos sem fala |
| Eco | **Meio-duplex**: microfone pausado enquanto o Coliseu fala e enquanto o Claude trabalha | Sem eco nem frases soltas no meio do trabalho; dispensa fone |
| Envio | O texto vai para o terminal como digitado + Enter (mesmo caminho do índice da gravação) | Tudo fica visível no terminal; mesma sessão, mesma conta |
| Saber o que o Claude faz | `~/.claude/sessions/<pid>.json` (busy / idle / waiting, já lido em `agents.rs`) + o `.jsonl` da conversa (já achado em `context.rs`) | Sem hooks; mesmo dado que as notificações usam |
| Visão | Print da área escolhida (seleção / tela / janela — o painel da gravação) a cada fala, com o caminho no texto enviado | Reaproveita `gravacao/x11.rs`; o Claude abre só se precisar |
| Downloads | voz + espeak-ng-data + modelo do whisper (~0,3 GB) em `{coliseu}/voz/`, só com confirmação, conferindo SHA-256 | Nada é baixado sem o usuário ver |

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
visão ligada, a área escolhida com **trocar** (abre o painel da gravação).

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
- Fala com menos de ~0,4 s ou que o whisper devolve vazia é ignorada.

## 5. O que é falado

A **última resposta de texto** do turno (do `.jsonl`), limpa para ouvir:

- blocos de código → "(tem código no terminal)";
- markdown (`**`, `#`, tabelas, links) → só o texto; URLs → "link";
- caminhos longos → só o nome do arquivo;
- mais de ~600 caracteres → lê até o fim da frase perto disso e diz "o resto está
  no terminal".

Aguardando permissão: "O Claude está pedindo permissão para <ferramenta>.
Responda no terminal." — uma vez por pedido.

## 6. Ligar, desligar e onde aparece

**Configurações → Recursos → Modo ao vivo**: um interruptor, como os outros
recursos. **Vem desligado.** É a única escolha obrigatória do usuário.

- **Ao ligar pela primeira vez:** mostra o que será baixado (voz pt-BR,
  modelo do whisper; ~0,3 GB) e baixa só se confirmar. Sem confirmar, o
  interruptor volta para desligado.
- **Ligado:** aparecem o botão na barra de abas (ao lado do microfone do ditado,
  só no app do PC) e o atalho global (§11) que inicia/encerra o modo ao vivo no
  terminal ativo.
- **Desligado:** some botão e atalho, o atalho global é liberado, nada roda
  (nenhum microfone, nenhum processo) e o whisper nem é carregado na memória.
  Os modelos baixados ficam; **Remover arquivos baixados** apaga `{coliseu}/voz/`.
- **Ajustes** (dentro do item, só com ele ligado; todos com padrão bom):
  voz (Piper / voz do sistema), visão ligada ao iniciar (padrão: não), limite de
  leitura (padrão: ~600 caracteres).

O whisper entra compilado no Coliseu (`whisper-rs`), mas o modelo só é lido do
disco quando o modo ao vivo começa e é liberado quando termina.

### Vozes

Uma voz do Piper são dois arquivos (`.onnx` + `.onnx.json`, ~63 MB). Em
**Ajustes → Voz**, a lista das vozes instaladas, com a ativa marcada:

- **Catálogo do Piper** (`voices.json` do repositório oficial de vozes): 190
  vozes em 63 idiomas; em português: `pt_BR-faber`, `pt_BR-cadu`, `pt_BR-jeff`,
  `pt_BR-edresson` (qualidade baixa) e `pt_PT-tugão`. Filtra pelo idioma, mostra a
  licença de cada uma, **ouvir amostra** (frase curta gerada depois de baixar, ou
  a amostra pública antes) e **baixar**. A primeira voz vem no download inicial: **`pt_BR-faber`, sem efeito,
  velocidade 1,12** (um pouco mais lenta que o normal) — escolhida ouvindo as
  amostras.
- **Adicionar de arquivo**: escolher um `.onnx` (o `.onnx.json` ao lado é
  obrigatório). Para vozes da comunidade ou treinadas pelo usuário — inclusive
  com a própria voz; o treino é feito fora do Coliseu. O Coliseu só confere que
  o Coliseu consegue carregar e gerar uma frase de teste.
- **Voz do sistema** (`spd-say`): sempre na lista, sem download.
- Por voz: **velocidade** (o `length_scale` da voz) e **remover**. Não dá para
  remover a voz ativa sem escolher outra.

Ficam em `{coliseu}/voz/vozes/<nome>/`. Voz de arquivo é copiada para lá (o
original pode ser apagado).

## 7. Entrega em passos

1. **Resposta falada.** O recurso "Modo ao vivo" nas Configurações (ligar com
   download confirmado, desligar, remover arquivos), voz rodando em Rust,
   limpeza do texto (§5), botão de alto-falante por terminal: quando o Claude daquele terminal termina, fala a
   resposta. Pular / parar. `spd-say` como reserva. Vozes (§6): catálogo,
   adicionar de arquivo, velocidade, remover.
2. **Ao vivo.** Microfone + detector de silêncio + whisper + envio + a janela
   flutuante com estados e passos (§3, §4). Download do modelo do whisper.
3. **Visão.** Escolher a área (painel da gravação), print a cada fala, caminho
   no texto enviado, não repetir print igual ao anterior.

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
- **Xvfb (:99):** sem microfone real — `COLISEU_TESTE_MIC=<arquivo.wav>` entra no
  lugar do microfone; `COLISEU_TESTE_VOZ=<pasta>` grava o que seria falado em
  WAV em vez de tocar. Sessão do Claude falsa (o teste escreve o
  `sessions/<pid>.json` e o `.jsonl`) e uma com o `claude` real.
- **Manual na máquina do usuário:** microfone e alto-falante de verdade, tempo
  de transcrição com o modelo `small`, qualidade da voz.

## 10. Depois (fora desta entrega)

- Mac: `say` como voz, `whisper-rs` com Metal, microfone por `ffmpeg -f avfoundation`
  ou nativo; captura de tela do Mac (falta também na gravação).
- Wayland: microfone igual; print pelo portal (como a gravação fará).
- Responder permissões por voz ("pode", "não").
- Falar por cima: interromper o Claude ou enfileirar a próxima mensagem.
- Celular: a página do chat já tem leitura em voz do navegador; dá para ligar
  lá a mesma leitura (§5).

## 11. Em aberto

- Atalho global: precisa ser livre no GNOME e não brigar com terminais
  (Ctrl+Shift+letra é usado por eles). Proposta: **Ctrl+Alt+Espaço**.
- Licença de cada voz do Piper (vem no cartão de cada uma): oferecer só vozes
  que permitam uso e redistribuição do download. `pt_BR-cadu`, `faber` e `jeff`
  foram treinadas com dados CC0.

- Modelo do whisper: `small` (melhor) × `base` (mais rápido) — decidir medindo no
  passo 2.
