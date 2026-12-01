// 수집함 비공개(PRD-NF9, 불변 5): 화면 · 서버 동작이 주인 확인 뒤에만 서비스 키를 부르는지 소스 순서로 본다.
// 화면 컴포넌트는 서버 · Next에 묶여 가짜 DB 시험이 어려워 guest-pages.test.ts와 같은 방식을 쓴다.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" || entry.name === ".next" ? [] : sourceFiles(path);
    return /\.(ts|tsx)$/.test(entry.name) && !/\.test\.ts$/.test(entry.name) ? [path] : [];
  });
}

test("수집함 화면 · 서버 동작은 주인 확인(isOwner) 뒤에만 서비스 키 클라이언트를 만든다", () => {
  for (const f of ["app/inbox/page.tsx", "app/inbox/actions.ts"]) {
    const s = readFileSync(f, "utf8");
    const guard = s.search(/if \(!isOwner\(user\.id\)\)/), db = s.indexOf("getServiceSupabase()");
    assert.ok(guard > 0, `${f}: 주인 확인이 있다`);
    assert.ok(db > guard, `${f}: 서비스 키는 주인 확인 뒤에`);
  }
});

test("inbox_items를 직접 부르는 곳은 inbox-store.ts 하나뿐이다(주인 id 거름망을 건너뛰지 않게)", () => {
  const touching = ["app", "lib"].flatMap(sourceFiles)
    .filter((path) => /from\(\s*["'`]inbox_items["'`]\s*\)/.test(readFileSync(path, "utf8")))
    .map((path) => path.replaceAll("\\", "/"));
  assert.deepEqual(touching, ["lib/server/inbox-store.ts"]);
});

test("수집함을 읽고 쓰는 함수를 부르는 app 파일은 모두 주인 확인을 한다", () => {
  const callers = sourceFiles("app").filter((path) => /\b(addPastedLinks|listInboxItems|countPendingItems|retryInboxItem|processNextInboxItem|attachInboxText|addCapture|readCapture|addSharedLinks|setInboxNote|discardInboxItem|restoreInboxItem|deleteInboxItemForever|promoteInboxTool|markInboxToolInterest)\(/.test(readFileSync(path, "utf8")));
  assert.ok(callers.length > 0);
  for (const path of callers) assert.match(readFileSync(path, "utf8"), /isOwner\(user\.id\)/, `${path}: 주인 확인이 없다`);
});

test("수집함 서버 동작은 함수마다 주인 확인 뒤에만 서비스 키를 만든다(2단계 정리 · 다시 시도 · 본문 붙이기 · 3단계 캡처 올리기 · 5단계 올리기 · 관심 · 버리기 · 되살리기 · 지우기 · 4단계 공유 받기 · 메모 포함)", () => {
  const s = readFileSync("app/inbox/actions.ts", "utf8");
  const bodies = s.split(/\nexport async function /).slice(1);
  assert.equal(bodies.length, 13);
  for (const body of bodies) {
    const guard = body.search(/if \(!isOwner\(user\.id\)\)/), db = body.indexOf("getServiceSupabase()");
    assert.ok(guard > 0 && db > guard, `${body.slice(0, 40)}: 주인 확인 뒤에 서비스 키`);
  }
});

test("inbox_extracts · 저장 함수를 부르는 곳도 inbox-store.ts · inbox-process.ts뿐이다", () => {
  const touching = ["app", "lib"].flatMap(sourceFiles)
    .filter((path) => /from\(\s*["'`]inbox_extracts["'`]\s*\)|inbox_save_extracts/.test(readFileSync(path, "utf8")))
    .map((path) => path.replaceAll("\\", "/")).sort();
  assert.deepEqual(touching, ["lib/server/inbox-process.ts", "lib/server/inbox-store.ts"]);
});

test("캡처 저장소(inbox-captures)를 부르는 곳은 inbox-store.ts 하나뿐이다(주인 폴더 거름망을 건너뛰지 않게, ADR 0048)", () => {
  const touching = ["app", "lib"].flatMap(sourceFiles)
    .filter((path) => /\.storage\b|inbox-captures/.test(readFileSync(path, "utf8")))
    .map((path) => path.replaceAll("\\", "/"));
  assert.deepEqual(touching, ["lib/server/inbox-store.ts"]);
});
