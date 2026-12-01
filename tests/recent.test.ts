// Rodar: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { previousTerm, touchRecent } from "../src/recent.ts";

const alive = (ids: string[]) => (id: string) => ids.includes(id);

test("touchRecent põe o terminal no fim, sem repetir", () => {
  assert.deepEqual(touchRecent(["a", "b", "c"], "a"), ["b", "c", "a"]);
  assert.deepEqual(touchRecent([], "a"), ["a"]);
});

test("touchRecent não altera a lista quando o terminal já é o último", () => {
  const list = ["a", "b"];
  assert.equal(touchRecent(list, "b"), list);
});

test("touchRecent guarda no máximo `max` terminais, descartando os mais antigos", () => {
  assert.deepEqual(touchRecent(["a", "b", "c"], "d", 3), ["b", "c", "d"]);
});

test("previousTerm devolve o terminal usado antes do atual", () => {
  assert.equal(previousTerm(["a", "b", "c"], "c", alive(["a", "b", "c"])), "b");
});

test("previousTerm pula terminais fechados", () => {
  assert.equal(previousTerm(["a", "b", "c"], "c", alive(["a", "c"])), "a");
});

test("previousTerm sem outro terminal aberto devolve undefined", () => {
  assert.equal(previousTerm(["c"], "c", alive(["c"])), undefined);
  assert.equal(previousTerm([], undefined, alive([])), undefined);
});

test("previousTerm com o atual fora do histórico devolve o mais recente", () => {
  assert.equal(previousTerm(["a", "b"], "x", alive(["a", "b", "x"])), "b");
});
