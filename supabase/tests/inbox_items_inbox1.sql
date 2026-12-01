-- 수집함 1단계 inbox_items 권한 · 제약 시험(202612011000, PRD-NF9 · 불변 3 · 5). usage_notes_p24.sql과 같은 방식: 끝에서 일부러 예외를 내 모두 되돌린다.
-- 기대: 마지막 ROLLBACK_OK 줄이 파일 끝 주석과 같다. 막힘은 insufficient_privilege · check · unique 위반만 "막힘"으로 센다(다른 오류는 시험을 멈춰 눈에 띄게 한다).
-- 실행: 마이그레이션 적용 전 예행연습(같은 트랜잭션에서 마이그레이션을 먼저 돌린 뒤) 또는 적용 뒤 운영 MCP execute_sql로 1번(사용자 승인 뒤).
-- 실행 기록: 2026-12-01 운영(techradar) 적용 전 예행연습(사용자 승인): 마이그레이션 본문 + 이 시험 + 서비스 키 읽기 · 쓰기 권한 한 줄 → 17개 항목 모두 기대값, 되돌림 확인 뒤 적용.
do $$
declare
  owner uuid := gen_random_uuid(); other uuid := gen_random_uuid(); ad uuid := gen_random_uuid();
  n int; msg text := '';
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at) values
    (owner, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'inbox1-owner@example.test', '{"provider":"email"}', '{}', now(), now()),
    (other, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'inbox1-other@example.test', '{"provider":"email"}', '{}', now(), now()),
    (ad, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'inbox1-ad@example.test', '{"provider":"email"}', '{}', now(), now());
  update public.profiles set role = 'admin' where id = ad;

  -- 서버(서비스 키 = 이 시험의 기본 역할): 주인 줄 · 예시 줄 넣기, 같은 링크는 한 번만
  insert into public.inbox_items (owner_id, kind, url) values (owner, 'link', 'https://github.com/a/b');
  insert into public.inbox_items (is_example, kind, url) values (true, 'link', 'https://example.com/sample');
  insert into public.inbox_items (owner_id, kind, url) values (owner, 'link', 'https://github.com/a/b') on conflict (owner_id, url) do nothing;
  get diagnostics n = row_count; msg := msg || 'same_url_again=' || n || '(0);';
  begin insert into public.inbox_items (owner_id, kind, url) values (owner, 'link', 'https://github.com/a/b'); msg := msg || 'duplicate=OPEN;';
  exception when unique_violation then msg := msg || 'duplicate=blocked;'; end;
  begin insert into public.inbox_items (owner_id, kind, url) values (owner, 'link', 'javascript:alert(1)'); msg := msg || 'bad_scheme=OPEN;';
  exception when check_violation then msg := msg || 'bad_scheme=blocked;'; end;
  begin insert into public.inbox_items (owner_id, kind) values (owner, 'link'); msg := msg || 'link_without_url=OPEN;';
  exception when check_violation then msg := msg || 'link_without_url=blocked;'; end;
  begin insert into public.inbox_items (kind, url) values ('link', 'https://example.com/orphan'); msg := msg || 'no_owner_not_example=OPEN;';
  exception when check_violation then msg := msg || 'no_owner_not_example=blocked;'; end;
  begin insert into public.inbox_items (owner_id, kind, url, status) values (owner, 'link', 'https://example.com/f', 'failed'); msg := msg || 'failed_without_reason=OPEN;';
  exception when check_violation then msg := msg || 'failed_without_reason=blocked;'; end;
  select count(*) into n from public.inbox_items where owner_id = owner or is_example; msg := msg || 'server_rows=' || n || '(2);';

  -- 다른 로그인 사용자(둘러보기 익명 계정도 같은 authenticated 역할): 예시만 읽고 아무것도 못 쓴다
  perform set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.inbox_items; msg := msg || 'other_sees=' || n || '(1);';
  select count(*) into n from public.inbox_items where not is_example; msg := msg || 'other_sees_private=' || n || '(0);';
  begin insert into public.inbox_items (owner_id, kind, url) values (other, 'link', 'https://example.com/mine'); msg := msg || 'other_insert=OPEN;';
  exception when insufficient_privilege then msg := msg || 'other_insert=blocked;'; end;
  begin update public.inbox_items set note = '바꿈'; msg := msg || 'other_update=OPEN;';
  exception when insufficient_privilege then msg := msg || 'other_update=blocked;'; end;
  begin delete from public.inbox_items; msg := msg || 'other_delete=OPEN;';
  exception when insufficient_privilege then msg := msg || 'other_delete=blocked;'; end;
  execute 'reset role';

  -- 주인도 사용자 토큰으로는 자기 줄을 못 읽는다(읽기 · 쓰기는 서버가 주인 확인 뒤 서비스 키로만)
  perform set_config('request.jwt.claims', json_build_object('sub', owner, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.inbox_items where not is_example; msg := msg || 'owner_token_sees_private=' || n || '(0);';
  execute 'reset role';

  -- 관리자(체험 관리자 포함, is_admin)도 예시만
  perform set_config('request.jwt.claims', json_build_object('sub', ad, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.inbox_items where not is_example; msg := msg || 'admin_sees_private=' || n || '(0);';
  begin update public.inbox_items set status = 'discarded'; msg := msg || 'admin_update=OPEN;';
  exception when insufficient_privilege then msg := msg || 'admin_update=blocked;'; end;
  execute 'reset role';

  -- 로그인 안 한 사람: 예시도 못 읽는다
  perform set_config('request.jwt.claims', '{}', true);
  execute 'set local role anon';
  begin perform 1 from public.inbox_items; msg := msg || 'anon_read=OPEN;';
  exception when insufficient_privilege then msg := msg || 'anon_read=blocked;'; end;
  execute 'reset role';

  raise exception 'ROLLBACK_OK %', msg;
  -- 기대: same_url_again=0(0);duplicate=blocked;bad_scheme=blocked;link_without_url=blocked;no_owner_not_example=blocked;failed_without_reason=blocked;server_rows=2(2);other_sees=1(1);other_sees_private=0(0);other_insert=blocked;other_update=blocked;other_delete=blocked;owner_token_sees_private=0(0);admin_sees_private=0(0);admin_update=blocked;anon_read=blocked;
end $$;
