-- 체험 관리자를 DB에서도 "보기만" 하게(작업 I-demo-admin-db-guard, 불변 5).
-- 체험 관리자(demo-admin@example.com)는 비밀번호가 화면 코드에 공개된 공용 계정이다. 서버 동작은 isPortfolioDemoAdmin으로 막지만,
-- 같은 토큰으로 Supabase에 직접 부르면 is_admin()만 보는 쓰기 정책 · 함수를 통과해 관리자 지정 · 회수, 규칙 · 분류 · 숨김을 바꿀 수 있었다.
-- 고침: profiles.admin_read_only 칸 + is_admin_writer() 함수. 관리자 "쓰기"는 is_admin_writer()로, "읽기"는 is_admin() 그대로(화면은 다 보이는 체험 유지).
-- 정책 · 함수 본문은 운영 정의(12-01 pg_policies · pg_get_functiondef로 읽음)를 그대로 옮기고 is_admin()만 바꿨다.
-- 바꾸지 않은 것: chat_logs_admin_insert(본인 줄만 쓴다. 관리자 챗봇이 하루 질문 수를 chat_logs로 세므로 막으면 오히려 한도가 풀린다).
-- 운영 적용 전에 supabase/tests/demo_admin_db_guard.sql을 예행연습으로 돌린다(끝에서 예외로 모두 되돌림).

-- ───────────────────────── 칸과 함수
-- 사용자가 고칠 수 있는 profiles 칸은 nickname · is_public뿐이라(grant update, 202611181400) 본인이 이 칸을 풀 수 없다.
alter table public.profiles add column admin_read_only boolean not null default false;

create function public.is_admin_writer() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = (select auth.uid()) and role = 'admin' and not admin_read_only);
$$;
revoke execute on function public.is_admin_writer() from public, anon;
grant execute on function public.is_admin_writer() to authenticated, service_role;

-- ───────────────────────── 쓰기 정책 8개: is_admin() → is_admin_writer()
alter policy reports_admin_handle on public.reports
  using ((select public.is_admin_writer()))
  with check ((select public.is_admin_writer()) and handled_by = (select auth.uid()));
alter policy rule_lists_admin_insert on public.rule_lists
  with check ((select public.is_admin_writer()) and updated_by = (select auth.uid()));
alter policy rule_lists_admin_update on public.rule_lists
  using ((select public.is_admin_writer()))
  with check ((select public.is_admin_writer()) and updated_by = (select auth.uid()));
alter policy tech_relations_admin_confirm on public.tech_relations
  using ((select public.is_admin_writer()))
  with check ((select public.is_admin_writer()) and confirmed_by = (select auth.uid()));
alter policy technologies_admin_set_category on public.technologies
  using ((select public.is_admin_writer()))
  with check ((select public.is_admin_writer()) and category_set_by = (select auth.uid()) and category_id is not null
    and exists (select 1 from public.categories c where c.id = technologies.category_id and c.parent_id is not null));
alter policy template_notes_admin_hide on public.template_notes
  using ((select public.is_admin_writer()))
  with check ((select public.is_admin_writer()) and (hidden_by is null or hidden_by = (select auth.uid())));
alter policy template_reports_admin_handle on public.template_reports
  using ((select public.is_admin_writer()))
  with check ((select public.is_admin_writer()) and handled_by = (select auth.uid()));
alter policy usage_notes_admin_hide on public.usage_notes
  using ((select public.is_admin_writer()))
  with check ((select public.is_admin_writer()) and (hidden_by is null or hidden_by = (select auth.uid())));

-- ───────────────────────── 쓰는 함수 3개
-- 관리자 지정: 운영 정의 그대로, 확인만 is_admin_writer()
create or replace function public.admin_grant_admin(p_target uuid, p_reason text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := (select auth.uid());
  v_reason text := btrim(coalesce(p_reason, ''));
  v_role text;
  v_demo boolean;
begin
  if v_actor is null then raise exception '관리자만 할 수 있다' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('techradar_admin_role_change'));
  if not public.is_admin_writer() then raise exception '관리자만 할 수 있다' using errcode = '42501'; end if;
  if char_length(v_reason) not between 5 and 300 then return 'reason'; end if;
  select role, is_demo into v_role, v_demo from public.profiles where id = p_target for update;
  if not found then return 'not_found'; end if;
  if v_demo then return 'demo'; end if;
  if v_role = 'admin' then return 'already'; end if;
  update public.profiles set role = 'admin' where id = p_target;
  insert into public.audit_logs (actor_id, actor_role, action, target_table, target_id, reason)
  values (v_actor, 'admin', 'grant_admin', 'profiles', p_target::text, v_reason);
  return 'granted';
end $$;

-- 관리자 되돌리기: 확인은 is_admin_writer(). "마지막 관리자"는 쓰기 가능한 관리자만 센다.
-- 지금 구조에서는 부른 사람(쓰기 관리자)과 대상이 달라 이 줄에 걸리는 입력은 없다. 옛 정의에도 있던 방어 줄이라 남기고, 보기 전용 관리자를 세지 않게만 맞췄다.
create or replace function public.admin_revoke_admin(p_target uuid, p_reason text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := (select auth.uid());
  v_reason text := btrim(coalesce(p_reason, ''));
  v_role text;
  v_read_only boolean;
  v_writers int;
begin
  if v_actor is null then raise exception '관리자만 할 수 있다' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('techradar_admin_role_change'));
  -- 잠금을 기다리는 사이 다른 관리자가 나를 되돌렸을 수 있다: 잠근 뒤 새로 확인한다
  if not public.is_admin_writer() then raise exception '관리자만 할 수 있다' using errcode = '42501'; end if;
  if char_length(v_reason) not between 5 and 300 then return 'reason'; end if;
  if p_target = v_actor then return 'self'; end if;
  select role, admin_read_only into v_role, v_read_only from public.profiles where id = p_target for update;
  if not found then return 'not_found'; end if;
  if v_role <> 'admin' then return 'not_admin'; end if;
  select count(*) into v_writers from public.profiles where role = 'admin' and not admin_read_only;
  if not v_read_only and v_writers <= 1 then return 'last_admin'; end if;
  update public.profiles set role = 'user' where id = p_target;
  insert into public.audit_logs (actor_id, actor_role, action, target_table, target_id, reason)
  values (v_actor, 'admin', 'revoke_admin', 'profiles', p_target::text, v_reason);
  return 'revoked';
end $$;

-- 템플릿 숨기기: 운영 정의 그대로, 확인만 is_admin_writer()
create or replace function public.hide_blueprint_template(p_id uuid, p_hidden boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null or not (select public.is_admin_writer()) then raise exception '관리자만 숨길 수 있다'; end if;
  if p_hidden is null then raise exception '숨김 여부가 없다'; end if;
  update public.blueprint_templates set hidden_at = case when p_hidden then now() else null end, hidden_by = case when p_hidden then v_uid else null end
   where id = p_id and case when p_hidden then is_public else hidden_at is not null end;
  if not found and p_hidden then raise exception '공개 템플릿을 찾지 못했다'; end if;
  if not found then raise exception '숨긴 템플릿을 찾지 못했다'; end if;
  return p_hidden;
end $$;

-- ───────────────────────── 체험 관리자를 보기 전용으로
-- 이메일은 app/login/demo-login-buttons.tsx에 이미 공개된 값. 계정이 없는 DB(로컬 · 새 프로젝트)에서는 0줄로 지나간다.
-- 0줄이면 조용히 지나가지 않고 알린다: 운영에서 0줄이면 체험 관리자가 여전히 쓰기 관리자다(docs/운영-점검표.md S5로 확인).
do $$
declare n int;
begin
  update public.profiles set admin_read_only = true
   where id in (select id from auth.users where email = 'demo-admin@example.com');
  get diagnostics n = row_count;
  if n = 0 then raise warning '체험 관리자 계정(demo-admin@example.com)을 찾지 못해 보기 전용으로 바꾸지 못했다. 운영이면 운영-점검표 S5를 확인할 것'; end if;
end $$;
