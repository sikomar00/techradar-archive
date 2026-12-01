-- 체험 관리자 보기 전용 시험(202612011100, 불변 5). usage_notes_p24.sql과 같은 방식: 끝에서 일부러 예외를 내 모두 되돌린다.
-- 기대: 마지막 ROLLBACK_OK 줄이 파일 끝 주석과 같다. 막힘은 insufficient_privilege(42501) · 함수가 낸 오류만 "막힘"으로 센다.
-- 실행: 운영 MCP execute_sql로, 마이그레이션 적용 전 예행연습(같은 호출에서 마이그레이션 본문을 먼저) 또는 적용 뒤(사용자 승인 뒤).
-- 실행 기록: 2026-12-01 운영(techradar) 적용 전 예행연습(사용자 승인): 마이그레이션 본문 + 이 시험 + 실제 체험 계정 표시 확인 한 줄을 한 번에 → 18개 항목 모두 기대값, real_demo_flagged=1. 뒤이어 SELECT로 칸 · 함수 · 시험 줄이 남지 않음을 확인.
do $$
declare
  w1 uuid := gen_random_uuid(); w2 uuid := gen_random_uuid(); d uuid := gen_random_uuid(); g uuid := gen_random_uuid();
  t1 uuid; n1 uuid; n int; r text; b boolean; msg text := '';
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at) values
    (w1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'dg-w1@example.test', '{"provider":"email"}', '{}', now(), now()),
    (w2, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'dg-w2@example.test', '{"provider":"email"}', '{}', now(), now()),
    (d, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'dg-d@example.test', '{"provider":"email"}', '{}', now(), now()),
    (g, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'dg-g@example.test', '{"provider":"email"}', '{}', now(), now());
  update public.profiles set role = 'admin' where id in (w1, w2, d);
  update public.profiles set admin_read_only = true where id = d;
  insert into public.technologies (tech_key, display_name, type) values ('npm:dg-test-pkg', 'dg', 'mcp') returning id into t1;
  insert into public.usage_notes (author_id, tech_id, used_for, result, tip) values (g, t1, '용도', '결과', '팁') returning id into n1;

  -- 체험 관리자(보기 전용)
  perform set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select public.is_admin() into b; msg := msg || 'd_is_admin=' || b || '(true);';
  select public.is_admin_writer() into b; msg := msg || 'd_is_writer=' || b || '(false);';
  select count(*) into n from public.profiles where id in (w1, w2, g); msg := msg || 'd_reads_profiles=' || n || '(3);';
  begin r := public.admin_grant_admin(g, '체험 계정이 올림'); msg := msg || 'd_grant=' || r || ';';
  exception when insufficient_privilege then msg := msg || 'd_grant=blocked;'; end;
  begin r := public.admin_revoke_admin(w1, '체험 계정이 내림'); msg := msg || 'd_revoke=' || r || ';';
  exception when insufficient_privilege then msg := msg || 'd_revoke=blocked;'; end;
  begin b := public.hide_blueprint_template(gen_random_uuid(), true); msg := msg || 'd_hide_template=OPEN;';
  exception when raise_exception then msg := msg || 'd_hide_template=' || case when sqlerrm like '관리자만%' then 'blocked' else sqlerrm end || ';'; end;
  update public.usage_notes set hidden_at = now(), hidden_by = d where id = n1;
  get diagnostics n = row_count; msg := msg || 'd_hide_note=' || n || '(0);';
  begin insert into public.rule_lists (kind, value, updated_by) values ('hn_keyword', 'dg-test', d); msg := msg || 'd_rule_insert=OPEN;';
  exception when insufficient_privilege then msg := msg || 'd_rule_insert=blocked;'; end;
  begin update public.profiles set admin_read_only = false where id = d; msg := msg || 'd_unset_flag=OPEN;';
  exception when insufficient_privilege then msg := msg || 'd_unset_flag=blocked;'; end;
  execute 'reset role';
  select role into r from public.profiles where id = g; msg := msg || 'g_role=' || r || '(user);';
  select role into r from public.profiles where id = w1; msg := msg || 'w1_role=' || r || '(admin);';

  -- 쓰기 가능한 관리자: 그대로 된다
  perform set_config('request.jwt.claims', json_build_object('sub', w1, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select public.is_admin_writer() into b; msg := msg || 'w1_is_writer=' || b || '(true);';
  update public.usage_notes set hidden_at = now(), hidden_by = w1 where id = n1;
  get diagnostics n = row_count; msg := msg || 'w1_hide_note=' || n || '(1);';
  begin b := public.hide_blueprint_template(gen_random_uuid(), true); msg := msg || 'w1_hide_template=OPEN;';
  exception when raise_exception then msg := msg || 'w1_hide_template=' || case when sqlerrm like '공개 템플릿%' then 'passed_check' else sqlerrm end || ';'; end;
  r := public.admin_grant_admin(g, '시험으로 지정'); msg := msg || 'w1_grant=' || r || '(granted);';
  r := public.admin_revoke_admin(g, '시험으로 되돌림'); msg := msg || 'w1_revoke=' || r || '(revoked);';
  r := public.admin_revoke_admin(d, '보기 전용 회수'); msg := msg || 'w1_revoke_read_only=' || r || '(revoked);';
  r := public.admin_revoke_admin(w2, '쓰기 관리자 회수'); msg := msg || 'w1_revoke_writer=' || r || '(revoked);';
  execute 'reset role';

  raise exception 'ROLLBACK_OK %', msg;
  -- 기대: d_is_admin=true(true);d_is_writer=false(false);d_reads_profiles=3(3);d_grant=blocked;d_revoke=blocked;d_hide_template=blocked;d_hide_note=0(0);d_rule_insert=blocked;d_unset_flag=blocked;g_role=user(user);w1_role=admin(admin);w1_is_writer=true(true);w1_hide_note=1(1);w1_hide_template=passed_check;w1_grant=granted(granted);w1_revoke=revoked(revoked);w1_revoke_read_only=revoked(revoked);w1_revoke_writer=revoked(revoked);
end $$;
