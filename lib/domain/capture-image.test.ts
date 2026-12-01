import assert from "node:assert/strict";
import test from "node:test";
import { CAPTURE_MAX_BYTES, checkCapture, fitWithin, sniffImageType } from "./capture-image.ts";

const bytes = (...v: number[]) => new Uint8Array(v);
const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0x10);
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0);
const WEBP = bytes(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50, 0x56);

test("파일 앞부분으로 jpg · png · webp만 알아본다(이름 · 보낸 형식은 믿지 않음)", () => {
  assert.equal(sniffImageType(JPEG), "image/jpeg");
  assert.equal(sniffImageType(PNG), "image/png");
  assert.equal(sniffImageType(WEBP), "image/webp");
  assert.equal(sniffImageType(new TextEncoder().encode("<svg xmlns=…>")), null); // SVG(스크립트가 들어갈 수 있음)는 받지 않는다
  assert.equal(sniffImageType(bytes(0x47, 0x49, 0x46, 0x38)), null); // GIF
  assert.equal(sniffImageType(bytes(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x41, 0x56, 0x49, 0x20)), null); // RIFF지만 AVI
});

test("빈 파일 · 너무 큰 파일 · 사진이 아닌 파일은 이유와 함께 거절, 맞으면 형식과 확장자", () => {
  assert.deepEqual(checkCapture(JPEG), { ok: true, mimeType: "image/jpeg", ext: "jpg" });
  assert.deepEqual(checkCapture(WEBP), { ok: true, mimeType: "image/webp", ext: "webp" });
  assert.equal(checkCapture(new Uint8Array()).ok, false);
  const big = new Uint8Array(CAPTURE_MAX_BYTES + 1); big.set(JPEG);
  const r = checkCapture(big);
  assert.ok(!r.ok && /1MB/.test(r.error));
  assert.equal(checkCapture(bytes(1, 2, 3, 4)).ok, false);
});

test("긴 변 1280px로 비율을 지켜 줄이고, 작은 사진은 그대로", () => {
  assert.deepEqual(fitWithin(1170, 2532), { width: 591, height: 1280 }); // 아이폰 세로 캡처
  assert.deepEqual(fitWithin(2560, 1440), { width: 1280, height: 720 });
  assert.deepEqual(fitWithin(800, 600), { width: 800, height: 600 });
});
