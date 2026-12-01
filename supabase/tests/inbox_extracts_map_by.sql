-- 수집함 지도 대조 방법 칸 시험(202612011400, PRD-F56 · 불변 4 · 5). inbox_extracts_inbox2.sql과 같은 방식: 끝에서 일부러 예외를 내 모두 되돌린다.
-- 기대: 마지막 ROLLBACK_OK 줄이 파일 끝 주석과 같다. 202612011300 · 202612011400을 적용한 뒤(또는 같은 호출에서 본문을 먼저) 돌린다.
-- 실행 기록: 2026-12-01 운영(techradar) 적용 전 예행연습, 마이그레이션 본문과 한 거래로 → 8개 항목 기대값 일치, 되돌림 확인(칸 · 함수 변경 · 시험 사용자 없음, 뽑은 도구 7줄 그대로).
do $$
declare
  owner uuid := gen_random_uuid();
  item uuid; tech uuid; n int; msg text := '';
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at) values
    (owner, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'mapby-owner@example.test', '{"provider":"email"}', '{}', now(), now());
  select id into tech from public.technologies limit 1;
  insert into public.inbox_items (owner_id, kind, url) values (owner, 'link', 'https://github.com/mapby/test') returning id into item;

  -- 이미 있던 줄(마이그레이션 전): 맞춘 기술이 있으면 name으로 채워져 있다
  select count(*) into n from public.inbox_extracts where tech_id is not null and map_by is null; msg := msg || 'old_unfilled=' || n || '(0);';

  -- 저장 함수가 map_by를 넣는다
  n := public.inbox_save_extracts(item, owner, '제목', jsonb_build_array(
    jsonb_build_object('name', 'Git', 'tech_id', tech, 'map_checked', true, 'map_by', 'repo'),
    jsonb_build_object('name', 'Filesystem', 'tech_id', tech, 'map_checked', true, 'map_by', 'name'),
    jsonb_build_object('name', 'Time', 'map_checked', true)));
  msg := msg || 'saved=' || n || '(3);';
  select count(*) into n from public.inbox_extracts where item_id = item and position = 0 and map_by = 'repo'; msg := msg || 'repo=' || n || '(1);';
  select count(*) into n from public.inbox_extracts where item_id = item and position = 1 and map_by = 'name'; msg := msg || 'name=' || n || '(1);';
  select count(*) into n from public.inbox_extracts where item_id = item and position = 2 and map_by is null; msg := msg || 'none=' || n || '(1);';

  -- 이상한 값은 막히고 이전 것이 그대로(불변 4)
  update public.inbox_items set status = 'failed', fail_reason = '시험' where id = item;
  begin perform public.inbox_save_extracts(item, owner, null, jsonb_build_array(jsonb_build_object('name', 'x', 'map_by', 'guess')));
    msg := msg || 'bad_map_by=OPEN;';
  exception when check_violation then msg := msg || 'bad_map_by=blocked;'; end;
  select count(*) into n from public.inbox_extracts where item_id = item; msg := msg || 'kept=' || n || '(3);';

  -- 권한은 그대로: 사용자 토큰은 저장 함수를 못 부른다
  perform set_config('request.jwt.claims', json_build_object('sub', owner, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin perform public.inbox_save_extracts(item, owner, null, '[]'::jsonb); msg := msg || 'owner_token_rpc=OPEN;';
  exception when insufficient_privilege then msg := msg || 'owner_token_rpc=blocked;'; end;
  execute 'reset role';

  raise exception 'ROLLBACK_OK %', msg;
  -- 기대: old_unfilled=0(0);saved=3(3);repo=1(1);name=1(1);none=1(1);bad_map_by=blocked;kept=3(3);owner_token_rpc=blocked;
end $$;
