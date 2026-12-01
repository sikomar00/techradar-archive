// 체험 관리자 보기 전용(I-demo-admin-db-guard, 불변 5). 마이그레이션이 운영의 관리자 쓰기 정책 · 함수를 하나도 빠뜨리지 않았는지 소스로 본다.
// 목록은 12-01 운영 pg_policies · pg_proc에서 is_admin()을 쓰는 쓰기(INSERT · UPDATE) 정책과 security definer 쓰기 함수를 읽은 것이다.
// 실제 권한 동작은 supabase/tests/demo_admin_db_guard.sql이 본다(가짜 DB로는 RLS를 시험할 수 없다).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const MIGRATION = readFileSync("supabase/migrations/202612011100_demo-admin-db-guard.sql", "utf8");
const WRITE_POLICIES = [
  "reports_admin_handle", "rule_lists_admin_insert", "rule_lists_admin_update", "tech_relations_admin_confirm",
  "technologies_admin_set_category", "template_notes_admin_hide", "template_reports_admin_handle", "usage_notes_admin_hide",
];
const WRITE_FUNCTIONS = ["admin_grant_admin", "admin_revoke_admin", "hide_blueprint_template"];

// "alter policy X …;" 또는 "create or replace function public.X … end $$;" 한 덩어리
function block(start: RegExp, end: string): string {
  const at = MIGRATION.search(start);
  assert.ok(at >= 0, `찾지 못함: ${start}`);
  return MIGRATION.slice(at, MIGRATION.indexOf(end, at) + end.length);
}

test("관리자 쓰기 정책 8개는 모두 is_admin_writer()로 바뀌고 is_admin()이 남지 않는다", () => {
  for (const name of WRITE_POLICIES) {
    const body = block(new RegExp(`alter policy ${name} on `), ";");
    assert.match(body, /is_admin_writer\(\)/, name);
    assert.doesNotMatch(body, /is_admin\(\)/, name);
  }
});

test("관리자 쓰기 함수 3개는 모두 is_admin_writer()로 확인하고 is_admin()이 남지 않는다", () => {
  for (const name of WRITE_FUNCTIONS) {
    const body = block(new RegExp(`create or replace function public\\.${name}\\(`), "end $$;");
    assert.match(body, /is_admin_writer\(\)/, name);
    assert.doesNotMatch(body, /is_admin\(\)/, name);
  }
});

test("관리자 되돌리기의 '마지막 관리자'는 쓰기 가능한 관리자만 센다", () => {
  const body = block(/create or replace function public\.admin_revoke_admin\(/, "end $$;");
  assert.match(body, /where role = 'admin' and not admin_read_only/);
});

test("is_admin_writer는 로그인한 사람만 부를 수 있다(anon 막음)", () => {
  assert.match(MIGRATION, /revoke execute on function public\.is_admin_writer\(\) from public, anon;/);
});

test("나중 마이그레이션이 같은 쓰기 정책 · 함수를 다시 만들 때 is_admin()으로 되돌리지 않는다", () => {
  const stamp = (f: string) => Number(f.slice(0, 12));
  const later = readdirSync("supabase/migrations").filter((f) => stamp(f) > 202612011100);
  for (const f of later) {
    const s = readFileSync(`supabase/migrations/${f}`, "utf8");
    const redefined = [
      ...WRITE_POLICIES.map((n) => new RegExp(`(alter|create) policy ${n} on [\\s\\S]*?;`, "g")),
      ...WRITE_FUNCTIONS.map((n) => new RegExp(`create (or replace )?function public\\.${n}\\([\\s\\S]*?end \\$\\$;`, "g")),
    ].flatMap((re) => s.match(re) ?? []);
    for (const body of redefined) assert.doesNotMatch(body, /is_admin\(\)/, `${f}: 쓰기 정책 · 함수는 is_admin_writer()로`);
  }
});

test("템플릿 숨기기 서버 동작은 체험 관리자를 먼저 막는다", () => {
  const s = readFileSync("app/blueprint/actions.ts", "utf8");
  const fn = s.slice(s.indexOf("export async function hideTemplateAction"));
  const guard = fn.indexOf("isPortfolioDemoAdmin("), call = fn.indexOf("hideTemplate(c.db");
  assert.ok(guard > 0 && call > guard);
});
