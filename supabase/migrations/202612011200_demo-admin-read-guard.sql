-- 체험 관리자가 남의 비공개 데이터를 읽지 못하게(작업 I-demo-admin-read-guard, 불변 5). 202612011100(쓰기 막기)의 짝.
-- 체험 관리자는 비밀번호가 화면 코드에 공개된 공용 계정이라, is_admin() 읽기 정책으로 다른 사람의 프로필 · 프로젝트 · 내 기술 · 알림 · 판단 ·
-- 챗봇 기록 · 감사 기록 · AI 호출 기록 · 신고가 누구에게나 열려 있었다. 관리자 화면도 같은 사용자 연결(RLS)로 읽으므로 이 정책이 화면까지 막는다.
-- 고침: 사람 데이터 읽기 정책 15개의 is_admin()을 is_admin_writer()로. 본인 줄 조건은 그대로 둔다.
-- runs · run_steps는 흐름 화면 체험을 위해 보기 전용 관리자도 읽되, 사용자가 돌린 실행(first_read · user_reread)은 뺀다:
-- 그 실행의 단계 기록에는 사용자 저장소 주소와 읽은 파일 이름이 남는다(lib/server/first-read.ts fetch_repo).
-- 정책 본문은 운영 정의(12-01 pg_policies로 읽음)를 그대로 옮기고 is_admin() 부분만 바꿨다.
-- 바꾸지 않은 것: changes · observations(카탈로그 기술의 공개 변화 · 취약점) · rule_lists · sources(설정). 사람의 비공개 데이터가 아니다.
-- 운영 적용 전에 supabase/tests/demo_admin_read_guard.sql을 예행연습으로 돌린다(끝에서 예외로 모두 되돌림).

-- ───────────────────────── 본인 줄 또는 쓰기 가능한 관리자
alter policy profiles_select on public.profiles
  using (id = (select auth.uid()) or (select public.is_admin_writer()));
alter policy projects_select on public.projects
  using (owner_id = (select auth.uid()) or (select public.is_admin_writer()));
alter policy my_tech_select on public.my_technologies
  using (owner_id = (select auth.uid()) or (select public.is_admin_writer()));
alter policy alerts_select on public.alerts
  using (user_id = (select auth.uid()) or (select public.is_admin_writer()));
alter policy judgments_select on public.judgments
  using (judged_by = (select auth.uid()) or (select public.is_admin_writer()));
alter policy scenarios_select on public.scenarios
  using (requested_by = (select auth.uid()) or (select public.is_admin_writer()));
alter policy exports_select on public.exports
  using (user_id = (select auth.uid()) or (select public.is_admin_writer()));
alter policy grade_views_select on public.grade_views
  using (user_id = (select auth.uid()) or (select public.is_admin_writer()));
alter policy audit_select on public.audit_logs
  using (actor_id = (select auth.uid()) or (select public.is_admin_writer()));
alter policy reports_select on public.reports
  using (reporter_id = (select auth.uid()) or (select public.is_admin_writer()));
alter policy template_reports_select on public.template_reports
  using (reporter_id = (select auth.uid()) or (select public.is_admin_writer()));

-- ───────────────────────── 관리자만 읽던 표
-- 관리자 챗봇은 하루 질문 수를 본인 chat_logs로 센다(lib/server/chat.ts). 보기 전용 관리자도 본인 줄은 읽어야 한도가 풀리지 않는다.
alter policy chat_logs_admin_select on public.chat_logs
  using ((select public.is_admin_writer()) or (user_id = (select auth.uid()) and (select public.is_admin())));
-- AI 호출 수 세기는 서버가 서비스 키로 한다(lib/server/ai-slot.ts · chat.ts). 사용자 연결로 읽는 곳은 관리자 화면뿐
alter policy ai_calls_admin_select on public.ai_calls
  using ((select public.is_admin_writer()));

-- ───────────────────────── 숨긴 글(관리자는 숨긴 글도 본다)
alter policy usage_notes_select on public.usage_notes
  using (hidden_at is null or public.is_note_author(id) or (select public.is_admin_writer()));
alter policy template_notes_select on public.template_notes
  using ((hidden_at is null and public.is_open_template(template_id)) or public.is_template_note_author(id)
    or ((select public.is_admin_writer()) and public.is_open_template(template_id)));

-- ───────────────────────── 실행 기록: 보기 전용 관리자는 사용자가 돌린 실행만 빼고 본다
alter policy runs_select on public.runs
  using ((started_by = (select auth.uid()) and trigger in ('user_reread', 'first_read'))
    or (select public.is_admin_writer())
    or ((select public.is_admin()) and trigger not in ('user_reread', 'first_read')));
alter policy run_steps_select on public.run_steps
  using (exists (select 1 from public.runs r where r.id = run_steps.run_id
    and ((r.started_by = (select auth.uid()) and r.trigger in ('user_reread', 'first_read'))
      or (select public.is_admin_writer())
      or ((select public.is_admin()) and r.trigger not in ('user_reread', 'first_read')))));
