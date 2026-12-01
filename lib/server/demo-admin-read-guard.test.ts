// 체험 관리자 읽기 막기(I-demo-admin-read-guard, 불변 5). 사람 데이터 읽기 정책이 하나도 빠지지 않고, 본인 줄 조건은 그대로인 채
// is_admin()만 바뀌었는지 소스로 본다. 원래 정의는 12-01 운영 pg_policies. 실제 동작은 supabase/tests/demo_admin_read_guard.sql.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const MIGRATION = readFileSync("supabase/migrations/202612011200_demo-admin-read-guard.sql", "utf8");
const UID = "(select auth.uid())";
const WRITER = "(select public.is_admin_writer())";
const USER_RUNS = "('user_reread', 'first_read')";

// 정책 이름 → [표, 바뀐 뒤 using 본문]. 본인 줄 조건은 운영 정의 그대로다.
const EXPECTED: Record<string, [string, string]> = {
  profiles_select: ["profiles", `id = ${UID} or ${WRITER}`],
  projects_select: ["projects", `owner_id = ${UID} or ${WRITER}`],
  my_tech_select: ["my_technologies", `owner_id = ${UID} or ${WRITER}`],
  alerts_select: ["alerts", `user_id = ${UID} or ${WRITER}`],
  judgments_select: ["judgments", `judged_by = ${UID} or ${WRITER}`],
  scenarios_select: ["scenarios", `requested_by = ${UID} or ${WRITER}`],
  exports_select: ["exports", `user_id = ${UID} or ${WRITER}`],
  grade_views_select: ["grade_views", `user_id = ${UID} or ${WRITER}`],
  audit_select: ["audit_logs", `actor_id = ${UID} or ${WRITER}`],
  reports_select: ["reports", `reporter_id = ${UID} or ${WRITER}`],
  template_reports_select: ["template_reports", `reporter_id = ${UID} or ${WRITER}`],
  // 관리자 챗봇은 하루 질문 수를 본인 chat_logs로 센다: 보기 전용 관리자도 본인 줄은 읽는다
  chat_logs_admin_select: ["chat_logs", `${WRITER} or (user_id = ${UID} and (select public.is_admin()))`],
  ai_calls_admin_select: ["ai_calls", WRITER],
  usage_notes_select: ["usage_notes", `hidden_at is null or public.is_note_author(id) or ${WRITER}`],
  template_notes_select: ["template_notes", `(hidden_at is null and public.is_open_template(template_id)) or public.is_template_note_author(id) or (${WRITER} and public.is_open_template(template_id))`],
  // 흐름 화면: 보기 전용 관리자는 사용자가 돌린 실행(저장소 주소가 남음)만 빼고 본다
  runs_select: ["runs", `(started_by = ${UID} and trigger in ${USER_RUNS}) or ${WRITER} or ((select public.is_admin()) and trigger not in ${USER_RUNS})`],
  run_steps_select: ["run_steps", `exists (select 1 from public.runs r where r.id = run_steps.run_id and ((r.started_by = ${UID} and r.trigger in ${USER_RUNS}) or ${WRITER} or ((select public.is_admin()) and r.trigger not in ${USER_RUNS})))`],
};

const squash = (text: string) => text.replace(/\s+/g, " ").trim();

function usingOf(name: string): string {
  const at = MIGRATION.search(new RegExp(`alter policy ${name} on `));
  assert.ok(at >= 0, `찾지 못함: ${name}`);
  const statement = squash(MIGRATION.slice(at, MIGRATION.indexOf(";", at)));
  const match = /^alter policy \w+ on public\.(\w+) using \((.*)\)$/.exec(statement);
  assert.ok(match, `모양이 다름: ${statement}`);
  return `${match[1]}|${match[2]}`;
}

test("읽기 정책 17개는 본인 줄 조건을 그대로 두고 관리자 확인만 바뀐다", () => {
  for (const [name, [table, body]] of Object.entries(EXPECTED)) {
    assert.equal(usingOf(name), `${table}|${body}`, name);
  }
});

test("마이그레이션의 alter policy는 모두 위 목록에 있다(목록 밖 정책을 몰래 바꾸지 않음)", () => {
  const altered = [...MIGRATION.matchAll(/alter policy (\w+) on /g)].map((m) => m[1]).sort();
  assert.deepEqual(altered, Object.keys(EXPECTED).sort());
});

test("나중 마이그레이션이 이 표들에 is_admin()만 보는 읽기 정책을 다시 만들지 않는다", () => {
  const stamp = (f: string) => Number(f.slice(0, 12));
  const tables = new Set(Object.values(EXPECTED).map(([table]) => table));
  for (const f of readdirSync("supabase/migrations").filter((f) => stamp(f) > 202612011200)) {
    const s = readFileSync(`supabase/migrations/${f}`, "utf8");
    for (const m of s.matchAll(/(alter|create) policy (\w+) on public\.(\w+)([\s\S]*?);/g)) {
      const [, , name, table, rest] = m;
      if (!tables.has(table) || !(name in EXPECTED || /for select/.test(rest))) continue;
      assert.ok(!/is_admin\(\)/.test(rest) || /is_admin_writer\(\)/.test(rest), `${f}: ${name}이 is_admin()만으로 읽기를 연다`);
    }
  }
});
