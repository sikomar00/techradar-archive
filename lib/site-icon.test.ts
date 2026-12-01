// 탭 · 홈 화면 아이콘(app/icon.svg · app/apple-icon.tsx). 브라우저는 SVG를 엄격한 XML로 읽어 한 군데만 틀려도 아이콘 전체를 버린다
// (처음 만들 때 주석 안의 "--"로 깨졌다). 빌드는 이것을 잡지 못해 소스로 본다.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const svg = readFileSync("app/icon.svg", "utf8");

test("탭 아이콘 SVG: 주석 안에 -- 가 없고, 하나의 svg 요소로 끝난다", () => {
  for (const [, body] of svg.matchAll(/<!--([\s\S]*?)-->/g)) assert.ok(!body.includes("--"), `주석 안에 -- : ${body.trim().slice(0, 40)}`);
  assert.match(svg.trim(), /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 64 64">[\s\S]*<\/svg>$/);
  assert.equal(svg.match(/<svg\b/g)?.length, 1);
});

test("탭 아이콘과 홈 화면 · 설치 아이콘은 같은 색(관측소 테마)을 쓴다", () => {
  const apple = readFileSync("app/apple-icon.tsx", "utf8");
  const radar = readFileSync("lib/domain/radar-icon.ts", "utf8");
  for (const color of ["#0b1020", "#3de0c8", "#7fd4ff"]) {
    assert.ok(svg.includes(color), `icon.svg에 ${color}`);
    assert.ok(radar.includes(color), `radar-icon.ts에 ${color}`);
  }
  assert.match(apple, /RADAR_DATA_URL/);
  assert.match(readFileSync("app/pwa-icon/[size]/route.tsx", "utf8"), /RADAR_DATA_URL/);
  assert.match(apple, /export const size = \{ width: 180, height: 180 \}/);
});
