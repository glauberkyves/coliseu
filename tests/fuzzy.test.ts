import { test } from "node:test";
import assert from "node:assert/strict";
import { fuzzy, matchFile } from "../src/fuzzy.ts";

const rank = (q: string, files: string[]) =>
  files
    .map((f) => ({ f, m: matchFile(q, f) }))
    .filter((x) => x.m)
    .sort((a, b) => b.m!.score - a.m!.score)
    .map((x) => x.f);

test("letras fora de ordem não casam", () => {
  assert.equal(fuzzy("tm", "main.ts"), null);
  assert.ok(fuzzy("mts", "main.ts"));
});

test("nome exato vem antes de quem só contém as letras", () => {
  assert.deepEqual(rank("main", ["app/domain-utils.ts", "app/src/main.ts"])[0], "app/src/main.ts");
});

test("iniciais de camelCase acham o arquivo", () => {
  assert.deepEqual(rank("vk", ["x/voiceKit.ts", "x/vivo.ts"]), ["x/voiceKit.ts"]);
  assert.equal(rank("uC", ["x/userController.ts", "x/useCases.ts", "x/sum.c"])[0].startsWith("x/use"), true);
});

test("com barra compara o caminho", () => {
  assert.deepEqual(rank("src/ma", ["app/src/main.ts", "app/tests/main.ts"]), ["app/src/main.ts"]);
  assert.equal(matchFile("src/ma", "app/src/main.ts")!.in, "rel");
});

test("posições apontam para o caminho inteiro", () => {
  const m = matchFile("mai", "app/src/main.ts")!;
  assert.equal(m.in, "name");
  assert.deepEqual(m.pos, [8, 9, 10]);
});

test("espaços são ignorados", () => {
  assert.ok(matchFile("main ts", "a/main.ts"));
});
