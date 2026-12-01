-- 수집함 본문 글 칸 시험(202612011500, ADR 0047 · PRD-NF9 · 불변 4 · 5). inbox_extracts_inbox2.sql과 같은 방식: 끝에서 일부러 예외를 내 모두 되돌린다.
-- 기대: 마지막 ROLLBACK_OK 줄이 파일 끝 주석과 같다. 202612011000 · 1300 · 1400 · 1500을 적용한 뒤(또는 같은 호출에서 본문을 먼저) 돌린다.
-- 실행 기록: 2026-12-01 운영(techradar) 적용 전 예행연습, 마이그레이션 본문과 한 거래로 → 10개 항목 기대값 일치, 되돌림 확인(칸 · 함수 변경 · 시험 사용자 없음).
do $$
declare
  owner uuid := gen_random_uuid();
  item uuid; n int; msg text := '';
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at) values
    (owner, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'textbody-owner@example.test', '{"provider":"email"}', '{}', now(), now());
  insert into public.inbox_items (owner_id, kind, url, status, fail_reason) values (owner, 'link', 'https://acme.notion.site/tools', 'failed', '본문을 거의 읽지 못했어요')
    returning id into item;

  -- 서버(서비스 키 = 이 시험의 기본 역할): 실패 카드에 글을 붙여 "정리 전"으로
  update public.inbox_items set body = '노션 본문 mem0ai', status = 'pending', fail_reason = null where id = item;
  select count(*) into n from public.inbox_items where id = item and body = '노션 본문 mem0ai' and status = 'pending'; msg := msg || 'attached=' || n || '(1);';
  begin update public.inbox_items set body = '' where id = item; msg := msg || 'empty=OPEN;';
  exception when check_violation then msg := msg || 'empty=blocked;'; end;
  begin update public.inbox_items set body = repeat('가', 20001) where id = item; msg := msg || 'too_long=OPEN;';
  exception when check_violation then msg := msg || 'too_long=blocked;'; end;
  select count(*) into n from public.inbox_items where id = item and body = '노션 본문 mem0ai'; msg := msg || 'kept=' || n || '(1);';

  -- 사용자 토큰(주인 본인이라도)은 카드 · 글을 읽지 못한다(서버만)
  perform set_config('request.jwt.claims', json_build_object('sub', owner, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.inbox_items where id = item; msg := msg || 'owner_token_read=' || n || '(0);';
  begin update public.inbox_items set body = 'x' where id = item; msg := msg || 'owner_token_write=OPEN;';
  exception when insufficient_privilege then msg := msg || 'owner_token_write=blocked;'; end;
  execute 'reset role';

  -- 저장 실패(이상한 줄)면 글이 그대로 남는다(불변 4, [다시 시도]가 같은 글로)
  begin perform public.inbox_save_extracts(item, owner, null, jsonb_build_array(jsonb_build_object('name', 'x', 'map_by', 'guess')));
    msg := msg || 'bad_save=OPEN;';
  exception when check_violation then msg := msg || 'bad_save=blocked;'; end;
  select count(*) into n from public.inbox_items where id = item and body is not null and status = 'pending'; msg := msg || 'body_after_fail=' || n || '(1);';

  -- 정리에 성공하면 같은 거래에서 글을 지운다
  n := public.inbox_save_extracts(item, owner, null, jsonb_build_array(jsonb_build_object('name', 'Mem0', 'clue', 'mem0ai')));
  msg := msg || 'saved=' || n || '(1);';
  select count(*) into n from public.inbox_items where id = item and body is null and status = 'review'; msg := msg || 'body_cleared=' || n || '(1);';

  raise exception 'ROLLBACK_OK %', msg;
  -- 기대: attached=1(1);empty=blocked;too_long=blocked;kept=1(1);owner_token_read=0(0);owner_token_write=blocked;bad_save=blocked;body_after_fail=1(1);saved=1(1);body_cleared=1(1);
end $$;
