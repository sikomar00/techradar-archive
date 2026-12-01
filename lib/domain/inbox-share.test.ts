import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import test from "node:test";
import { cleanNote, readSharedLinks, SHARE_DB_NAME, SHARE_DB_VERSION, SHARE_FILE_FIELD, SHARE_MAX_FILE_BYTES, SHARE_MAX_FILES, SHARE_RECEIVE_PATH, SHARE_STORE } from "./inbox-share.ts";

test("공유로 온 링크: url 칸 · 글 안 · 제목 어디에 와도 뽑고, 추적 꼬리표는 떼고 한 번만", () => {
  assert.deepEqual(readSharedLinks({ url: "https://github.com/mem0ai/mem0" }), { ok: true, urls: ["https://github.com/mem0ai/mem0"] });
  // 인스타그램 앱은 글 칸에 주소를 넣어 보낸다(꼬리표 igsh 포함)
  const ig = readSharedLinks({ text: "https://www.instagram.com/reel/ABC123/?igsh=xyz" });
  assert.equal(ig.ok, true);
  assert.equal(ig.ok && ig.urls.length, 1);
  // url 칸과 글 안에 같은 링크가 함께 오면 하나만
  const both = readSharedLinks({ title: "Mem0", text: "이거 봐 https://mem0.ai 좋아", url: "https://mem0.ai" });
  assert.deepEqual(both, readSharedLinks({ url: "https://mem0.ai" }));
  assert.equal(both.ok && both.urls.length, 1);
});

test("링크 없는 글은 noLinks(사진과 함께면 부르는 쪽이 무시), 빈 공유도 noLinks", () => {
  assert.deepEqual(readSharedLinks({ text: "좋은 도구 메모" }), { ok: false, noLinks: true, error: "공유한 글에 링크가 없어요. 링크나 캡처 사진을 공유해 주세요." });
  assert.equal(readSharedLinks({}).ok, false);
  const blank = readSharedLinks({ title: "  " });
  assert.equal(!blank.ok && blank.noLinks, true);
});

test("메모: 줄바꿈은 띄어쓰기로, 비면 null(지우기), 200자 넘으면 자르지 않고 오류", () => {
  assert.deepEqual(cleanNote("  릴스에서 본 것\n나중에 써 보기 "), { ok: true, note: "릴스에서 본 것 나중에 써 보기" });
  assert.deepEqual(cleanNote("   "), { ok: true, note: null });
  assert.deepEqual(cleanNote("가".repeat(200)), { ok: true, note: "가".repeat(200) });
  assert.equal(cleanNote("가".repeat(201)).ok, false);
});

test("서비스 워커(public/sw.js)는 이 파일과 같은 주소 · 칸 · 저장소 이름 · 한도를 쓴다(묶음을 거치지 않아 불러올 수 없음)", () => {
  const sw = readFileSync("public/sw.js", "utf8");
  for (const [name, value] of Object.entries({ SHARE_RECEIVE_PATH, SHARE_FILE_FIELD, SHARE_DB_NAME, SHARE_STORE, SHARE_DB_VERSION, SHARE_MAX_FILES })) {
    const re = new RegExp(`const ${name} = ${typeof value === "string" ? JSON.stringify(value).replace(/[/]/g, "\\/") : value};`);
    assert.match(sw, re, `sw.js의 ${name}`);
  }
  assert.match(sw, /const SHARE_MAX_FILE_BYTES = 20 \* 1024 \* 1024;/);
  assert.equal(SHARE_MAX_FILE_BYTES, 20 * 1024 * 1024);
});

test("서비스 워커는 공유 받기(같은 출처 · POST · 그 주소)만 가로채고, 나머지 요청은 건드리지 않는다", () => {
  const sw = readFileSync("public/sw.js", "utf8");
  const handler = sw.slice(sw.indexOf('addEventListener("fetch"'));
  assert.match(handler, /request\.method !== "POST"\) return;/);
  assert.match(handler, /url\.origin !== self\.location\.origin \|\| url\.pathname !== SHARE_RECEIVE_PATH\) return;/);
  assert.equal((sw.match(/respondWith\(/g) ?? []).length, 1, "respondWith는 공유 받기 한 곳");
  assert.doesNotMatch(sw, /caches\.|cache\.put|fetch\(/, "캐시 · 다른 요청은 하지 않는다(개인 화면이 캐시에 남지 않게)");
});

test("앱 설명서의 공유 대상은 같은 주소 · 사진 칸으로 POST multipart, 그 주소에는 서비스 워커가 없을 때 안내하는 서버 경로가 있다", () => {
  const manifest = readFileSync("app/manifest.ts", "utf8");
  assert.match(manifest, /action: SHARE_RECEIVE_PATH/);
  assert.match(manifest, /method: "POST"/);
  assert.match(manifest, /enctype: "multipart\/form-data"/);
  assert.match(manifest, /files: \[\{ name: SHARE_FILE_FIELD/);
  // 안드로이드는 적은 형식마다 공유 목록 조건을 만든다: 글(text/plain)이 없으면 링크 공유에 TechRadar가 안 뜬다(12-02 사용자 보고)
  const accept = manifest.match(/accept: \[([^\]]*)\]/)?.[1] ?? "";
  for (const type of ["image/jpeg", "image/png", "image/webp", "text/plain"]) assert.ok(accept.includes(`"${type}"`), `공유 대상 accept에 ${type}`);
  // 확장자를 넣으면 삼성 인터넷에서 웹 앱 설치가 안 된다(12-02): 형식(MIME)만
  for (const item of accept.split(",").map((x) => x.trim()).filter(Boolean)) assert.match(item, /^"[a-z]+\/[a-z0-9.+*-]+"$/, `accept는 MIME 형식만: ${item}`);
  assert.match(manifest, /\/pwa-icon\/192[\s\S]*\/pwa-icon\/512/);
  const route = readFileSync(`app${SHARE_RECEIVE_PATH}/route.ts`, "utf8");
  assert.match(route, /error=no-worker/);
  assert.doesNotMatch(route, /formData\(|\.text\(\)|\.arrayBuffer\(/, "서비스 워커 없이 온 공유의 본문은 서버가 읽지 않는다");
});

test("공유 받기 서비스 워커는 수집함 · 공유 화면에서만 등록한다(다른 방문자에게는 깔지 않음)", () => {
  const users: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = `${dir}/${name}`;
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.tsx?$/.test(name) && /<ShareWorker \/>/.test(readFileSync(p, "utf8"))) users.push(p);
    }
  };
  walk("app");
  assert.deepEqual(users.sort(), ["app/inbox/page.tsx", "app/share/page.tsx"]);
});

test("서비스 워커: 글 파일(text/plain · .txt)은 사진으로 두지 않고 글 칸에 붙인다(링크 공유가 파일로 오는 앱)", () => {
  const sw = readFileSync("public/sw.js", "utf8");
  assert.match(sw, /const isText = \(f\) => f\.type === "text\/plain" \|\| \/\\\.txt\$\/i\.test/);
  assert.match(sw, /const all = parts\.filter\(\(f\) => !isText\(f\)\);/);
  assert.match(sw, /text: shared,/);
  assert.match(sw, /dropped: all\.length - files\.length \+ tooBigText/, "너무 큰 글 파일도 받지 않은 수에");
  assert.match(sw, /entry\.dropped > 0 \? "\/share\?error=too-big"/);
});
