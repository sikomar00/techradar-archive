// 체험 관리자 안내(I-demo-admin-notice). 읽기 막기(202612011200) 뒤 비어 보이는 관리자 화면에, 체험 관리자에게만 이유를 한 줄로 알린다.
// .tsx는 node --test로 못 불러와 틀은 소스 글자로 본다. 문구는 portfolio-demo.ts에서 직접 확인한다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PORTFOLIO_DEMO_READ_NOTE } from "../server/portfolio-demo.ts";

const shell = readFileSync("app/admin/admin-shell.tsx", "utf8");

test("안내 문구: 남의 데이터는 안 보이고, 수집 기록 · 흐름 · 규칙은 볼 수 있다고 말한다", () => {
  assert.match(PORTFOLIO_DEMO_READ_NOTE, /체험 관리자/);
  assert.match(PORTFOLIO_DEMO_READ_NOTE, /다른 사용자/);
  assert.match(PORTFOLIO_DEMO_READ_NOTE, /보이지 않아요/);
  for (const w of ["수집 기록", "흐름", "규칙"]) assert.ok(PORTFOLIO_DEMO_READ_NOTE.includes(w), w);
});

test("틀이 체험 관리자일 때만, 막히지 않은 화면에서, 공용 알림 목록으로 안내한다", () => {
  assert.match(shell, /import \{ getCurrentUser \} from "@\/lib\/server\/current-user"/);
  assert.match(shell, /if \(!blocked && isPortfolioDemoAdmin\(\(await getCurrentUser\(\)\)\?\.id\)\) shellNotes\.push\(\{ tone: "info", text: PORTFOLIO_DEMO_READ_NOTE \}\)/);
  // 알림 줄을 직접 그리지 않는다(admin-ui.test의 문법): 같은 목록에 넣을 뿐
  assert.doesNotMatch(shell, /PORTFOLIO_DEMO_READ_NOTE\}?<\/p>/);
});
