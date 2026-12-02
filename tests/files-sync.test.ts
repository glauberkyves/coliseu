// Rodar: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { syncPlan } from "../src/files-sync.ts";

const roots = ["/p/nicho-hot"];

test("syncPlan recarrega as raízes do grupo e as subpastas abertas dentro delas", () => {
  const plan = syncPlan(roots, new Set(["/p/nicho-hot", "/p/nicho-hot/videos", "/p/outro"]), []);
  assert.deepEqual(plan.reload, ["/p/nicho-hot", "/p/nicho-hot/videos"]);
});

test("syncPlan recarrega a raiz mesmo fechada, para o grupo refletir o disco ao abrir", () => {
  assert.deepEqual(syncPlan(roots, new Set(), []).reload, ["/p/nicho-hot"]);
});

test("syncPlan descarta o cache de pastas fechadas do grupo, sem tocar nas de outros grupos", () => {
  const cached = ["/p/nicho-hot", "/p/nicho-hot/estudio", "/p/nicho-hot/videos", "/p/outro/x"];
  const plan = syncPlan(roots, new Set(["/p/nicho-hot", "/p/nicho-hot/videos"]), cached);
  assert.deepEqual(plan.drop, ["/p/nicho-hot/estudio"]);
});

test("syncPlan não confunde pasta irmã com prefixo igual (nicho-hot-2)", () => {
  const plan = syncPlan(roots, new Set(["/p/nicho-hot-2/a"]), ["/p/nicho-hot-2/b"]);
  assert.deepEqual(plan.reload, ["/p/nicho-hot"]);
  assert.deepEqual(plan.drop, []);
});
