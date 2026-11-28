import { test } from "node:test";
import assert from "node:assert/strict";
import { isPortfolioDemoAdmin } from "./portfolio-demo.ts";

const ID = "11111111-2222-3333-4444-555555555555";

test("PORTFOLIO_DEMO_ADMIN_ID와 같은 계정만 체험 관리자로 본다", () => {
  assert.equal(isPortfolioDemoAdmin(ID, { PORTFOLIO_DEMO_ADMIN_ID: ID }), true);
  assert.equal(isPortfolioDemoAdmin(ID, { PORTFOLIO_DEMO_ADMIN_ID: ` ${ID}\n` }), true);
  assert.equal(isPortfolioDemoAdmin("다른-id", { PORTFOLIO_DEMO_ADMIN_ID: ID }), false);
});

test("환경변수가 없거나 비었으면 아무도 막지 않는다(팀 운영 때와 같다)", () => {
  for (const env of [{}, { PORTFOLIO_DEMO_ADMIN_ID: "" }, { PORTFOLIO_DEMO_ADMIN_ID: "  " }]) {
    assert.equal(isPortfolioDemoAdmin(ID, env), false);
    assert.equal(isPortfolioDemoAdmin(undefined, env), false);
    assert.equal(isPortfolioDemoAdmin("", env), false);
  }
});
