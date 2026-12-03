// Rodar: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { avisoEspera, limparParaFala } from "../src/fala.ts";

test("código vira um aviso só, mesmo com blocos seguidos", () => {
  const md = "Troquei a função:\n\n```ts\nconst a = 1;\n```\n\n```ts\nconst b = 2;\n```\n\nPronto.";
  assert.equal(limparParaFala(md), "Troquei a função:\n(tem código no terminal)\nPronto.");
});

test("bloco de código sem fechar não vaza", () => {
  assert.equal(limparParaFala("Veja:\n```\nrm -rf x"), "Veja:\n(tem código no terminal)");
});

test("markdown: títulos, listas, negrito, itálico, citação, régua", () => {
  const md = "## Resumo\n\n- **dois** testes falharam\n- um é *frete*\n1. corrigir\n> nota\n\n---\nfim";
  assert.equal(limparParaFala(md), "Resumo\ndois testes falharam\num é frete\ncorrigir\nnota\nfim");
});

test("links e URLs", () => {
  assert.equal(limparParaFala("Abri a [PR 12](https://github.com/o/r/pull/12). Veja https://x.dev/a?b=1."), "Abri a PR 12. Veja link.");
  assert.equal(limparParaFala("![print](a.png) feito"), "feito");
});

test("caminhos longos viram o nome do arquivo; curtos ficam", () => {
  assert.equal(limparParaFala("Editei `src/pedidos/frete.ts` e src-tauri/src/voz.rs."), "Editei frete.ts e voz.rs.");
  assert.equal(limparParaFala("Rode `pnpm test` em src/a.ts"), "Rode pnpm test em src/a.ts");
});

test("tabela vira texto corrido", () => {
  const md = "| teste | resultado |\n|---|:---:|\n| frete | falhou |";
  assert.equal(limparParaFala(md), "teste, resultado.\nfrete, falhou.");
});

test("snake_case e asteriscos soltos não viram itálico errado", () => {
  assert.equal(limparParaFala("a variável user_id e 2 * 3"), "a variável user_id e 2 * 3");
});

test("acima do limite: corta no fim de uma frase e avisa", () => {
  const frase = "Esta é uma frase de teste. ";
  const t = limparParaFala(frase.repeat(40), 100);
  assert.ok(t.endsWith("\nO resto está no terminal."), t);
  assert.ok(t.length < 140, String(t.length));
  assert.match(t.split("\n")[0], /teste\.$/);
});

test("acima do limite sem pontuação: corta no espaço com reticências", () => {
  const t = limparParaFala("palavra ".repeat(50), 60);
  assert.match(t, /^palavra( palavra)*… O resto está no terminal\.$/);
});

test("aviso de espera", () => {
  assert.equal(avisoEspera("pedido de permissão"), "O Claude está esperando você: pedido de permissão. Responda no terminal.");
  assert.equal(avisoEspera(null), "O Claude está esperando você no terminal.");
});
