// Rodar: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { syncPlan } from "../src/files-sync.ts";

const roots = ["/p/projeto"];

test("syncPlan recarrega as raízes do grupo e as subpastas abertas dentro delas", () => {
  const plan = syncPlan(roots, new Set(["/p/projeto", "/p/projeto/videos", "/p/outro"]), []);
  assert.deepEqual(plan.reload, ["/p/projeto", "/p/projeto/videos"]);
});

test("syncPlan recarrega a raiz mesmo fechada, para o grupo refletir o disco ao abrir", () => {
  assert.deepEqual(syncPlan(roots, new Set(), []).reload, ["/p/projeto"]);
});

test("syncPlan descarta o cache de pastas fechadas do grupo, sem tocar nas de outros grupos", () => {
  const cached = ["/p/projeto", "/p/projeto/estudio", "/p/projeto/videos", "/p/outro/x"];
  const plan = syncPlan(roots, new Set(["/p/projeto", "/p/projeto/videos"]), cached);
  assert.deepEqual(plan.drop, ["/p/projeto/estudio"]);
});

test("syncPlan não confunde pasta irmã com prefixo igual (projeto-2)", () => {
  const plan = syncPlan(roots, new Set(["/p/projeto-2/a"]), ["/p/projeto-2/b"]);
  assert.deepEqual(plan.reload, ["/p/projeto"]);
  assert.deepEqual(plan.drop, []);
});
