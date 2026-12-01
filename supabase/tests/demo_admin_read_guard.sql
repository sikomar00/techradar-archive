-- 체험 관리자 읽기 막기 시험(202612011200, 불변 5). demo_admin_db_guard.sql과 같은 방식: 끝에서 일부러 예외를 내 모두 되돌린다.
-- usage_notes.author_id는 사용자 연결로 읽을 수 없어(202611201100 글쓴이 숨김) 글 id로 거른다.
-- 기대: 마지막 ROLLBACK_OK 줄이 파일 끝 주석과 같다. 202612011100 · 202612011200을 적용한 뒤(또는 같은 호출에서 본문을 먼저) 돌린다.
-- 실행 기록: 2026-12-01 운영(techradar) 예행연습, 마이그레이션 본문과 한 거래로 → 32개 항목 기대값 일치, 되돌림 확인
do $$
declare
  w uuid := gen_random_uuid(); d uuid := gen_random_uuid(); u uuid := gen_random_uuid();
  t1 uuid; n1 uuid; p1 uuid; ru uuid; rs uuid; n int; msg text := '';
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at) values
    (w, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'rg-w@example.test', '{"provider":"email"}', '{}', now(), now()),
    (d, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'rg-d@example.test', '{"provider":"email"}', '{}', now(), now()),
    (u, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'rg-u@example.test', '{"provider":"email"}', '{}', now(), now());
  update public.profiles set role = 'admin' where id in (w, d);
  update public.profiles set admin_read_only = true where id = d;
  -- 일반 사용자 u의 비공개 데이터와 각자의 챗봇 기록(서비스 키 = 이 시험의 기본 역할로 넣음)
  insert into public.projects (owner_id, kind, name, repo_url, memo) values (u, 'repo', 'rg 비공개 프로젝트', 'https://github.com/rg/private', '메모') returning id into p1;
  insert into public.audit_logs (actor_id, actor_role, action, target_table, target_id, reason) values (u, 'user', 'rg_test', 'projects', 'x', '시험');
  insert into public.ai_calls (purpose, user_id, input_hash, status) values ('chatbot', u, 'rg-u', 'succeeded');
  insert into public.chat_logs (user_id, question, answer) values (d, 'd 질문', 'd 답'), (w, 'w 질문', 'w 답');
  insert into public.technologies (tech_key, display_name, type) values ('npm:rg-test-pkg', 'rg', 'mcp') returning id into t1;
  insert into public.usage_notes (author_id, tech_id, used_for, result, tip, hidden_at, hidden_by) values (u, t1, '용도', '결과', '팁', now(), w) returning id into n1;
  insert into public.my_technologies (owner_id, project_id, tech_id, origin, added_by) values (u, p1, t1, 'manual', u);
  insert into public.exports (user_id, kind, tech_count) values (u, 'install_prompt', 1);
  insert into public.grade_views (user_id, tech_id) values (u, t1);
  -- 사용자 첫 읽기(저장소 주소가 단계 기록에 남음)와 정기 수집
  insert into public.runs (trigger, started_by, project_id, status) values ('first_read', u, p1, 'succeeded') returning id into ru;
  insert into public.run_steps (run_id, step_name, status, input_summary) values (ru, 'fetch_repo', 'succeeded', 'https://github.com/rg/private');
  insert into public.runs (trigger, status) values ('schedule', 'succeeded') returning id into rs;
  insert into public.run_steps (run_id, step_name, status) values (rs, 'rg_step', 'succeeded');

  -- 체험 관리자(보기 전용): 남의 것은 0, 본인 것은 그대로
  perform set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.profiles where id in (w, u); msg := msg || 'd_other_profiles=' || n || '(0);';
  select count(*) into n from public.profiles where id = d; msg := msg || 'd_own_profile=' || n || '(1);';
  select count(*) into n from public.projects where owner_id = u; msg := msg || 'd_projects=' || n || '(0);';
  select count(*) into n from public.audit_logs where actor_id = u; msg := msg || 'd_audit=' || n || '(0);';
  select count(*) into n from public.ai_calls where user_id = u; msg := msg || 'd_ai_calls=' || n || '(0);';
  select count(*) into n from public.chat_logs where user_id = w; msg := msg || 'd_other_chat=' || n || '(0);';
  select count(*) into n from public.chat_logs where user_id = d; msg := msg || 'd_own_chat=' || n || '(1);';
  select count(*) into n from public.usage_notes where id = n1; msg := msg || 'd_hidden_note=' || n || '(0);';
  select count(*) into n from public.rule_lists; msg := msg || 'd_rules_visible=' || (n > 0) || '(true);';
  select count(*) into n from public.my_technologies where owner_id = u; msg := msg || 'd_my_tech=' || n || '(0);';
  select count(*) into n from public.exports where user_id = u; msg := msg || 'd_exports=' || n || '(0);';
  select count(*) into n from public.grade_views where user_id = u; msg := msg || 'd_grade_views=' || n || '(0);';
  select count(*) into n from public.runs where id = ru; msg := msg || 'd_user_run=' || n || '(0);';
  select count(*) into n from public.run_steps where run_id = ru; msg := msg || 'd_user_run_steps=' || n || '(0);';
  select count(*) into n from public.runs where id = rs; msg := msg || 'd_schedule_run=' || n || '(1);';
  select count(*) into n from public.run_steps where run_id = rs; msg := msg || 'd_schedule_steps=' || n || '(1);';
  execute 'reset role';

  -- 쓰기 가능한 관리자: 예전과 같이 모두 읽는다
  perform set_config('request.jwt.claims', json_build_object('sub', w, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.profiles where id in (d, u); msg := msg || 'w_other_profiles=' || n || '(2);';
  select count(*) into n from public.projects where owner_id = u; msg := msg || 'w_projects=' || n || '(1);';
  select count(*) into n from public.audit_logs where actor_id = u; msg := msg || 'w_audit=' || n || '(1);';
  select count(*) into n from public.ai_calls where user_id = u; msg := msg || 'w_ai_calls=' || n || '(1);';
  select count(*) into n from public.chat_logs where user_id in (w, d); msg := msg || 'w_chat=' || n || '(2);';
  select count(*) into n from public.usage_notes where id = n1; msg := msg || 'w_hidden_note=' || n || '(1);';
  select count(*) into n from public.my_technologies where owner_id = u; msg := msg || 'w_my_tech=' || n || '(1);';
  select count(*) into n from public.runs where id in (ru, rs); msg := msg || 'w_runs=' || n || '(2);';
  select count(*) into n from public.run_steps where run_id in (ru, rs); msg := msg || 'w_run_steps=' || n || '(2);';
  execute 'reset role';

  -- 일반 사용자: 본인 것만(바뀌기 전과 같음)
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.projects where owner_id = u; msg := msg || 'u_own_projects=' || n || '(1);';
  select count(*) into n from public.usage_notes where id = n1; msg := msg || 'u_own_hidden_note=' || n || '(1);';
  select count(*) into n from public.profiles where id in (w, d); msg := msg || 'u_other_profiles=' || n || '(0);';
  select count(*) into n from public.my_technologies where owner_id = u; msg := msg || 'u_own_my_tech=' || n || '(1);';
  select count(*) into n from public.exports where user_id = u; msg := msg || 'u_own_exports=' || n || '(1);';
  select count(*) into n from public.run_steps where run_id = ru; msg := msg || 'u_own_run_steps=' || n || '(1);';
  select count(*) into n from public.runs where id = rs; msg := msg || 'u_schedule_run=' || n || '(0);';
  execute 'reset role';

  raise exception 'ROLLBACK_OK %', msg;
  -- 기대: d_other_profiles=0(0);d_own_profile=1(1);d_projects=0(0);d_audit=0(0);d_ai_calls=0(0);d_other_chat=0(0);d_own_chat=1(1);d_hidden_note=0(0);d_rules_visible=true(true);d_my_tech=0(0);d_exports=0(0);d_grade_views=0(0);d_user_run=0(0);d_user_run_steps=0(0);d_schedule_run=1(1);d_schedule_steps=1(1);w_other_profiles=2(2);w_projects=1(1);w_audit=1(1);w_ai_calls=1(1);w_chat=2(2);w_hidden_note=1(1);w_my_tech=1(1);w_runs=2(2);w_run_steps=2(2);u_own_projects=1(1);u_own_hidden_note=1(1);u_other_profiles=0(0);u_own_my_tech=1(1);u_own_exports=1(1);u_own_run_steps=1(1);u_schedule_run=0(0);
end $$;
