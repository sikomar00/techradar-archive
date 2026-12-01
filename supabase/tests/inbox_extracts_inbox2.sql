-- 수집함 2단계 시험(202612011300, PRD-NF9 · NF12 · 불변 3 · 4 · 5). inbox_items_inbox1.sql과 같은 방식: 끝에서 일부러 예외를 내 모두 되돌린다.
-- 기대: 마지막 ROLLBACK_OK 줄이 파일 끝 주석과 같다. 202612011000 · 202612011300을 적용한 뒤(또는 같은 호출에서 본문을 먼저) 돌린다.
-- 실행 기록: 2026-12-01 운영(techradar) 적용 전 예행연습, 마이그레이션 본문과 한 거래로 → 26개 항목 기대값 일치, 되돌림 확인(표 · 칸 · 함수 · 시험 사용자 없음).
do $$
declare
  owner uuid := gen_random_uuid(); other uuid := gen_random_uuid(); ad uuid := gen_random_uuid();
  item uuid; ex uuid; cat uuid; n int; msg text := '';
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at) values
    (owner, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'inbox2-owner@example.test', '{"provider":"email"}', '{}', now(), now()),
    (other, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'inbox2-other@example.test', '{"provider":"email"}', '{}', now(), now()),
    (ad, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'inbox2-ad@example.test', '{"provider":"email"}', '{}', now(), now());
  update public.profiles set role = 'admin' where id = ad;
  select id into cat from public.categories where parent_id is not null order by name limit 1;
  insert into public.inbox_items (owner_id, kind, url) values (owner, 'link', 'https://github.com/inbox2/test') returning id into item;
  insert into public.inbox_items (is_example, kind, url) values (true, 'link', 'https://example.com/inbox2-sample') returning id into ex;

  -- 서버(서비스 키 = 이 시험의 기본 역할): 저장 함수
  n := public.inbox_save_extracts(item, owner, '제목', jsonb_build_array(
    jsonb_build_object('name', 'pg-mcp', 'one_liner', '설명', 'clue', 'https://github.com/inbox2/test', 'type', 'mcp', 'category_id', cat, 'category_by', 'ai', 'map_checked', true),
    jsonb_build_object('name', 'mem0')));
  msg := msg || 'saved=' || n || '(2);';
  select count(*) into n from public.inbox_items where id = item and status = 'review' and title = '제목' and fail_reason is null; msg := msg || 'item_review=' || n || '(1);';
  select count(*) into n from public.inbox_extracts where item_id = item and position = 0 and category_by = 'ai' and map_checked; msg := msg || 'first_extract=' || n || '(1);';
  begin perform public.inbox_save_extracts(item, owner, '제목', '[]'::jsonb); msg := msg || 'resave_review=OPEN;';
  exception when no_data_found then msg := msg || 'resave_review=blocked;'; end;
  begin perform public.inbox_save_extracts(item, other, '제목', '[]'::jsonb); msg := msg || 'wrong_owner=OPEN;';
  exception when no_data_found then msg := msg || 'wrong_owner=blocked;'; end;
  -- 실패 → 다시 정리: 통째로 바뀌고 두 번 생기지 않는다(불변 3)
  update public.inbox_items set status = 'failed', fail_reason = '시험' where id = item;
  n := public.inbox_save_extracts(item, owner, null, jsonb_build_array(jsonb_build_object('name', 'only-one')));
  select count(*) into n from public.inbox_extracts where item_id = item; msg := msg || 'replaced=' || n || '(1);';
  -- 저장 중 실패하면 이전 것이 그대로(불변 4): 분류 칸 짝이 안 맞는 줄
  update public.inbox_items set status = 'failed', fail_reason = '시험' where id = item;
  begin perform public.inbox_save_extracts(item, owner, '새 제목', jsonb_build_array(jsonb_build_object('name', 'x', 'category_id', cat)));
    msg := msg || 'bad_row=OPEN;';
  exception when check_violation then msg := msg || 'bad_row=blocked;'; end;
  select count(*) into n from public.inbox_extracts where item_id = item and name = 'only-one'; msg := msg || 'kept_after_fail=' || n || '(1);';
  select count(*) into n from public.inbox_items where id = item and status = 'failed'; msg := msg || 'status_kept=' || n || '(1);';
  begin perform public.inbox_save_extracts(item, owner, null, '{"name":"x"}'::jsonb); msg := msg || 'not_array=OPEN;';
  exception when invalid_parameter_value then msg := msg || 'not_array=blocked;'; end;
  begin insert into public.inbox_extracts (item_id, position, name, type) values (item, 5, 'x', 'framework'); msg := msg || 'bad_type=OPEN;';
  exception when check_violation then msg := msg || 'bad_type=blocked;'; end;
  insert into public.inbox_extracts (item_id, position, name) values (ex, 0, '예시 도구');
  -- AI 호출 용도
  insert into public.ai_calls (purpose, user_id, input_hash, status) values ('inbox', owner, 'inbox2', 'succeeded');
  msg := msg || 'ai_inbox=ok;';
  begin insert into public.ai_calls (purpose, user_id, input_hash, status) values ('bogus', owner, 'inbox2', 'succeeded'); msg := msg || 'ai_bogus=OPEN;';
  exception when check_violation then msg := msg || 'ai_bogus=blocked;'; end;

  -- 다른 사용자 · 주인 토큰 · 관리자: 예시 카드의 도구만 읽고, 쓰기 · 저장 함수는 막힘
  foreach n in array array[1, 2, 3] loop
    perform set_config('request.jwt.claims', json_build_object('sub', (array[other, owner, ad])[n], 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
    declare who text := (array['other', 'owner_token', 'admin'])[n]; c int;
    begin
      select count(*) into c from public.inbox_extracts where item_id = item; msg := msg || who || '_private=' || c || '(0);';
      select count(*) into c from public.inbox_extracts where item_id = ex; msg := msg || who || '_example=' || c || '(1);';
      begin insert into public.inbox_extracts (item_id, position, name) values (item, 9, 'x'); msg := msg || who || '_insert=OPEN;';
      exception when insufficient_privilege then msg := msg || who || '_insert=blocked;'; end;
      begin perform public.inbox_save_extracts(item, owner, null, '[]'::jsonb); msg := msg || who || '_rpc=OPEN;';
      exception when insufficient_privilege then msg := msg || who || '_rpc=blocked;'; end;
    end;
    execute 'reset role';
  end loop;

  -- 로그인 안 한 사람
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  execute 'set local role anon';
  begin select count(*) into n from public.inbox_extracts; msg := msg || 'anon_read=' || n || ';';
  exception when insufficient_privilege then msg := msg || 'anon_read=blocked;'; end;
  execute 'reset role';

  raise exception 'ROLLBACK_OK %', msg;
  -- 기대: saved=2(2);item_review=1(1);first_extract=1(1);resave_review=blocked;wrong_owner=blocked;replaced=1(1);bad_row=blocked;kept_after_fail=1(1);status_kept=1(1);not_array=blocked;bad_type=blocked;ai_inbox=ok;ai_bogus=blocked;other_private=0(0);other_example=1(1);other_insert=blocked;other_rpc=blocked;owner_token_private=0(0);owner_token_example=1(1);owner_token_insert=blocked;owner_token_rpc=blocked;admin_private=0(0);admin_example=1(1);admin_insert=blocked;admin_rpc=blocked;anon_read=blocked;
end $$;
