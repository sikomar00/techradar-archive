import assert from "node:assert/strict";
import test from "node:test";
import { linkKindOf } from "./inbox-link.ts";

test("인스타그램(하위 도메인 · 짧은 주소 포함)은 읽지 않는 링크", () => {
  for (const u of ["https://www.instagram.com/reel/abc/", "https://instagram.com/p/x", "https://instagr.am/p/x", "https://m.instagram.com/reel/y"]) {
    assert.deepEqual(linkKindOf(u), { kind: "instagram" }, u);
  }
  assert.deepEqual(linkKindOf("https://notinstagram.com/x"), { kind: "page" });
});

test("GitHub 저장소 주소(하위 경로 · .git 포함)는 저장소로", () => {
  assert.deepEqual(linkKindOf("https://github.com/anthropics/claude-code"), { kind: "github_repo", repo: { owner: "anthropics", repo: "claude-code" } });
  assert.deepEqual(linkKindOf("https://github.com/a-b/c.d_e/tree/main/src"), { kind: "github_repo", repo: { owner: "a-b", repo: "c.d_e" } });
  assert.deepEqual(linkKindOf("https://www.github.com/x/y.git"), { kind: "github_repo", repo: { owner: "x", repo: "y" } });
});

test("GitHub 자체 화면 · 주인만 있는 주소 · 이상한 이름은 그냥 페이지", () => {
  for (const u of ["https://github.com/topics/mcp", "https://github.com/anthropics", "https://github.com/marketplace/actions/x", "https://github.com/x/..", "https://gist.github.com/x/y"]) {
    assert.deepEqual(linkKindOf(u), { kind: "page" }, u);
  }
});

test("주소가 아니면 페이지(읽기 단계에서 실패로 남는다)", () => {
  assert.deepEqual(linkKindOf("not a url"), { kind: "page" });
});
