// Rodar: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { mediaKind, mediaSiblings, stepMedia, videoDefaults, videoViaBlob } from "../src/media.ts";

const e = (name: string, dir = false) => ({ name, path: `/p/${name}`, dir });

test("mediaKind reconhece imagens e vídeos pela extensão, sem diferenciar maiúsculas", () => {
  assert.equal(mediaKind("/a/foto.webp"), "image");
  assert.equal(mediaKind("/a/FOTO.JPG"), "image");
  assert.equal(mediaKind("x.svg"), "image");
  assert.equal(mediaKind("x.mp4"), "video");
  assert.equal(mediaKind("x.MOV"), "video");
  assert.equal(mediaKind("x.webm"), "video");
});

test("mediaKind devolve null para o resto (o protocolo midia:// recusa os mesmos)", () => {
  for (const p of [".env", "a.txt", "semextensao", "x.png.sh", "/a/.png/arquivo", "/a.png/arquivo"]) {
    assert.equal(mediaKind(p), null, p);
  }
});

test("mediaSiblings lista só arquivos de mídia, na ordem recebida", () => {
  const list = [e("fotos", true), e("b.png"), e("leia.md"), e("a.mp4"), e("c.jpg")];
  assert.deepEqual(mediaSiblings(list), ["/p/b.png", "/p/a.mp4", "/p/c.jpg"]);
});

test("mediaSiblings ignora pastas com nome de imagem", () => {
  assert.deepEqual(mediaSiblings([e("album.png", true), e("x.png")]), ["/p/x.png"]);
});

test("stepMedia anda para a próxima e a anterior", () => {
  const s = ["/p/a.png", "/p/b.png", "/p/c.png"];
  assert.equal(stepMedia(s, "/p/b.png", 1), "/p/c.png");
  assert.equal(stepMedia(s, "/p/b.png", -1), "/p/a.png");
});

test("stepMedia para nas pontas", () => {
  const s = ["/p/a.png", "/p/b.png"];
  assert.equal(stepMedia(s, "/p/b.png", 1), undefined);
  assert.equal(stepMedia(s, "/p/a.png", -1), undefined);
});

test("stepMedia com arquivo fora da lista devolve undefined", () => {
  assert.equal(stepMedia(["/p/a.png"], "/p/z.png", 1), undefined);
});

test("videoDefaults: o vídeo toca sozinho ao abrir, sem som e com os controles visíveis", () => {
  const v = videoDefaults();
  assert.equal(v.autoplay, true);
  assert.equal(v.muted, true); // WebKit só deixa autoplay sem gesto se estiver mudo
  assert.equal(v.controls, true);
  assert.equal(v.playsInline, true);
});

test("videoViaBlob: só no Linux (WebKitGTK); macOS e celular tocam direto", () => {
  assert.equal(videoViaBlob("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)"), true);
  assert.equal(videoViaBlob("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)"), false);
  assert.equal(videoViaBlob("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120 Mobile"), false);
});
