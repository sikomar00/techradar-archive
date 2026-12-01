import { test } from "node:test";
import assert from "node:assert/strict";
import { isOwner } from "./owner.ts";

const OWNER = "11111111-2222-3333-4444-555555555555";
const DEMO = "99999999-8888-7777-6666-555555555555";

test("OWNER_USER_ID와 같은 계정만 주인으로 본다(앞뒤 빈칸 · 줄바꿈은 무시)", () => {
  assert.equal(isOwner(OWNER, { OWNER_USER_ID: OWNER }), true);
  assert.equal(isOwner(OWNER, { OWNER_USER_ID: ` ${OWNER}\n` }), true);
  assert.equal(isOwner(DEMO, { OWNER_USER_ID: OWNER }), false);
});

test("환경변수가 없거나 비었으면 아무도 주인이 아니다(닫힌 쪽이 기본, PRD-F51)", () => {
  for (const env of [{}, { OWNER_USER_ID: "" }, { OWNER_USER_ID: "   " }]) {
    assert.equal(isOwner(OWNER, env), false);
    assert.equal(isOwner(undefined, env), false);
    assert.equal(isOwner("", env), false);
    assert.equal(isOwner(null, env), false);
  }
});

test("주인 id를 체험 관리자 id와 같게 잘못 넣어도 주인으로 보지 않는다(공용 계정에 수집함이 열리면 안 됨, PRD-NF9)", () => {
  assert.equal(isOwner(DEMO, { OWNER_USER_ID: DEMO, PORTFOLIO_DEMO_ADMIN_ID: DEMO }), false);
  assert.equal(isOwner(OWNER, { OWNER_USER_ID: OWNER, PORTFOLIO_DEMO_ADMIN_ID: DEMO }), true);
});
