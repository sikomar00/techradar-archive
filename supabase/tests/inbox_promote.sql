-- 수집함 지도로 올리기 시험(202612011700, ADR 0049 · PRD-F57 · 불변 3 · 4 · 5). inbox_items_captures.sql과 같은 방식: 끝에서 일부러 예외를 내 모두 되돌린다.
-- 기대: 마지막 ROLLBACK_OK 줄이 파일 끝 주석과 같다. 202612011000 · 1300 · 1400 · 1500 · 1600 · 1700을 적용한 뒤(또는 같은 호출에서 본문을 먼저) 돌린다.
-- 세부 갈래(parent_id 있음)가 하나 이상 있는 DB에서 돌린다.
-- 실행 기록: 2026-12-01 운영(techradar) 적용 전 예행연습, 마이그레이션 본문과 한 거래로 → 23개 항목 기대값 일치, 되돌림 확인(칸 · 함수 · 시험 사용자 · 시험 기술 없음). 첫 시도는 정규식 반복 한도(255)로 실패 → `\S+` + 길이 검사로 고침.
do $$
declare
  owner uuid := gen_random_uuid();
  other uuid := gen_random_uuid();
  item uuid; item2 uuid; e1 uuid; e2 uuid; e3 uuid; e4 uuid;
  small uuid := (select id from public.categories where parent_id is not null order by id limit 1);
  big uuid := (select id from public.categories where parent_id is null order by id limit 1);
  r jsonb; t uuid; n int; msg text := '';
  key text := 'github:inbox-promote-test/' || replace(gen_random_uuid()::text, '-', '');
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at) values
    (owner, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'promote-owner@example.test', '{"provider":"email"}', '{}', now(), now()),
    (other, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'promote-other@example.test', '{"provider":"email"}', '{}', now(), now());
  insert into public.inbox_items (owner_id, kind, url, status) values (owner, 'link', 'https://www.instagram.com/reel/promote-test', 'review') returning id into item;
  insert into public.inbox_extracts (item_id, position, name, one_liner) values (item, 0, 'Promo', '수집함 AI 요약') returning id into e1;
  insert into public.inbox_extracts (item_id, position, name) values (item, 1, 'Second') returning id into e2;
  insert into public.inbox_extracts (item_id, position, name) values (item, 2, 'Third') returning id into e3;
  insert into public.inbox_items (owner_id, kind, url, status) values (owner, 'link', 'https://a.example/pending', 'pending') returning id into item2;
  insert into public.inbox_extracts (item_id, position, name) values (item2, 0, 'Pending') returning id into e4;

  -- 새 기술: 공개 칸만 들어가고 카드는 "지도에 올림"
  r := public.inbox_promote_extract(e1, owner, null, jsonb_build_object('tech_key', key, 'display_name', ' Promo ', 'type', 'sdk', 'category_id', small,
    'one_liner', 'Official description', 'one_liner_source', 'https://github.com/inbox-promote-test/x', 'repo_url', 'https://github.com/inbox-promote-test/x', 'summary_ko', '수집함 AI 요약'));
  t := (r ->> 'tech_id')::uuid;
  msg := msg || 'created=' || (r ->> 'created') || '(true);';
  select count(*) into n from public.technologies where id = t and tech_key = key and display_name = 'Promo' and type = 'sdk' and category_id = small
    and category_set_by = owner and one_liner = 'Official description' and summary_ko = '수집함 AI 요약' and one_liner_source like 'https://github.com/%' and status = 'active';
  msg := msg || 'tech_row=' || n || '(1);';
  select count(*) into n from public.technologies where id = t and (one_liner_source like '%instagram%' or repo_url like '%instagram%'); msg := msg || 'card_link_leak=' || n || '(0);';
  select count(*) into n from public.inbox_extracts where id = e1 and tech_id = t and promoted = 'new' and promoted_at is not null and map_by = 'key'; msg := msg || 'line_new=' || n || '(1);';
  select count(*) into n from public.inbox_items where id = item and status = 'promoted'; msg := msg || 'card_promoted=' || n || '(1);';

  -- 두 번 누름: 아무것도 바꾸지 않는다
  r := public.inbox_promote_extract(e1, owner, null, jsonb_build_object('tech_key', key || 'x', 'display_name', 'Again', 'type', 'sdk', 'one_liner_source', 'https://example.com'));
  msg := msg || 'again_already=' || (r ->> 'already') || '(true);';
  select count(*) into n from public.technologies where tech_key in (key, key || 'x'); msg := msg || 'techs_after_again=' || n || '(1);';

  -- 같은 키를 다른 줄에서: 새로 만들지 않고 그 기술(interest)
  r := public.inbox_promote_extract(e2, owner, null, jsonb_build_object('tech_key', key, 'display_name', 'Dup', 'type', 'sdk', 'one_liner_source', 'https://github.com/inbox-promote-test/x'));
  msg := msg || 'dup_created=' || (r ->> 'created') || '(false);';
  select count(*) into n from public.inbox_extracts where id = e2 and tech_id = t and promoted = 'interest'; msg := msg || 'dup_line=' || n || '(1);';
  select count(*) into n from public.technologies where id = t and display_name = 'Promo'; msg := msg || 'dup_kept_name=' || n || '(1);';

  -- 있던 기술에 관심(새 기술 없음)
  r := public.inbox_promote_extract(e3, owner, t, null);
  select count(*) into n from public.inbox_extracts where id = e3 and tech_id = t and promoted = 'interest'; msg := msg || 'interest_line=' || n || '(1);';

  -- 막히는 것: 남의 줄, 정리 전 카드, 이상한 키 · 출처 · 분류, 둘 다 / 둘 다 없음
  begin perform public.inbox_promote_extract(e1, other, t, null); msg := msg || 'other_owner=OPEN;';
  exception when sqlstate 'P0002' then msg := msg || 'other_owner=blocked;'; end;
  begin perform public.inbox_promote_extract(e4, owner, t, null); msg := msg || 'pending_card=OPEN;';
  exception when sqlstate 'P0002' then msg := msg || 'pending_card=blocked;'; end;
  update public.inbox_items set status = 'review' where id = item2;
  begin perform public.inbox_promote_extract(e4, owner, null, jsonb_build_object('tech_key', 'mcp:x', 'display_name', 'X', 'type', 'sdk', 'one_liner_source', 'https://x.example')); msg := msg || 'bad_key=OPEN;';
  exception when sqlstate '22023' then msg := msg || 'bad_key=blocked;'; end;
  begin perform public.inbox_promote_extract(e4, owner, null, jsonb_build_object('tech_key', 'site:x.example', 'display_name', 'X', 'type', 'sdk', 'one_liner_source', 'http://x.example')); msg := msg || 'http_source=OPEN;';
  exception when sqlstate '22023' then msg := msg || 'http_source=blocked;'; end;
  begin perform public.inbox_promote_extract(e4, owner, null, jsonb_build_object('tech_key', 'site:x.example', 'display_name', 'X', 'type', 'sdk', 'category_id', big, 'one_liner_source', 'https://x.example')); msg := msg || 'big_category=OPEN;';
  exception when sqlstate '22023' then msg := msg || 'big_category=blocked;'; end;
  begin perform public.inbox_promote_extract(e4, owner, null, jsonb_build_object('tech_key', 'site:x.example', 'display_name', 'X', 'type', 'tool', 'one_liner_source', 'https://x.example')); msg := msg || 'bad_type=OPEN;';
  exception when check_violation then msg := msg || 'bad_type=blocked;'; end;
  begin perform public.inbox_promote_extract(e4, owner, null, jsonb_build_object('tech_key', 'site:x.example', 'display_name', 'X', 'type', 'sdk', 'one_liner_source', 'https://x.example', 'summary_ko', repeat('가', 201))); msg := msg || 'long_summary=OPEN;';
  exception when check_violation then msg := msg || 'long_summary=blocked;'; end;
  begin perform public.inbox_promote_extract(e4, owner, null, null); msg := msg || 'neither=OPEN;';
  exception when sqlstate '22023' then msg := msg || 'neither=blocked;'; end;
  select count(*) into n from public.technologies where tech_key = 'site:x.example'; msg := msg || 'no_partial_tech=' || n || '(0);';
  select count(*) into n from public.inbox_extracts where id = e4 and promoted is null; msg := msg || 'e4_untouched=' || n || '(1);';

  -- 사용자 토큰(주인 본인이라도)은 함수를 부를 수 없다(서버만)
  perform set_config('request.jwt.claims', json_build_object('sub', owner, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin perform public.inbox_promote_extract(e4, owner, t, null); msg := msg || 'owner_token_call=OPEN;';
  exception when insufficient_privilege then msg := msg || 'owner_token_call=blocked;'; end;
  -- 공개 칸 summary_ko는 로그인 사용자가 읽는다(지도 공개 칸)
  select count(*) into n from public.technologies where id = t and summary_ko is not null; msg := msg || 'summary_readable=' || n || '(1);';
  execute 'reset role';

  raise exception 'ROLLBACK_OK %', msg;
  -- 기대: created=true(true);tech_row=1(1);card_link_leak=0(0);line_new=1(1);card_promoted=1(1);again_already=true(true);techs_after_again=1(1);dup_created=false(false);dup_line=1(1);dup_kept_name=1(1);interest_line=1(1);other_owner=blocked;pending_card=blocked;bad_key=blocked;http_source=blocked;big_category=blocked;bad_type=blocked;long_summary=blocked;neither=blocked;no_partial_tech=0(0);e4_untouched=1(1);owner_token_call=blocked;summary_readable=1(1);
end $$;
