-- 수집함 캡처 시험(202612011600, ADR 0048 · PRD-NF9 · 불변 3 · 5). inbox_items_text_body.sql과 같은 방식: 끝에서 일부러 예외를 내 모두 되돌린다.
-- 기대: 마지막 ROLLBACK_OK 줄이 파일 끝 주석과 같다. 202612011000 · 1300 · 1400 · 1500 · 1600을 적용한 뒤(또는 같은 호출에서 본문을 먼저) 돌린다.
-- 실행 기록: 2026-12-01 운영(techradar) 적용 전 예행연습, 마이그레이션 본문과 한 거래로 → 12개 항목 기대값 일치, 되돌림 확인(버킷 · 칸 · 시험 사용자 · 파일 없음).
do $$
declare
  owner uuid := gen_random_uuid();
  other uuid := gen_random_uuid();
  sha text := repeat('a', 64);
  item uuid; n int; msg text := '';
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at) values
    (owner, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'capture-owner@example.test', '{"provider":"email"}', '{}', now(), now()),
    (other, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'capture-other@example.test', '{"provider":"email"}', '{}', now(), now());

  -- 버킷: 비공개, 사진 형식만
  select count(*) into n from storage.buckets where id = 'inbox-captures' and not public and file_size_limit = 4194304
    and allowed_mime_types @> array['image/jpeg', 'image/png', 'image/webp'] and cardinality(allowed_mime_types) = 3;
  msg := msg || 'bucket_private=' || n || '(1);';

  -- 서버(서비스 키 = 이 시험의 기본 역할): 캡처 카드
  insert into public.inbox_items (owner_id, kind, image_path, image_sha256) values (owner, 'image', owner || '/' || sha || '.jpg', sha) returning id into item;
  msg := msg || 'added=1(1);';
  -- 같은 주인 · 같은 사진은 한 장(서버는 ignoreDuplicates로 건너뜀)
  begin insert into public.inbox_items (owner_id, kind, image_path, image_sha256) values (owner, 'image', owner || '/' || sha || '.jpg', sha); msg := msg || 'dup=OPEN;';
  exception when unique_violation then msg := msg || 'dup=blocked;'; end;
  -- 다른 주인은 같은 사진이라도 따로
  insert into public.inbox_items (owner_id, kind, image_path, image_sha256) values (other, 'image', other || '/' || sha || '.jpg', sha);
  msg := msg || 'other_owner=1(1);';
  begin insert into public.inbox_items (owner_id, kind, image_path) values (owner, 'image', owner || '/x.jpg'); msg := msg || 'no_sha=OPEN;';
  exception when check_violation then msg := msg || 'no_sha=blocked;'; end;
  begin insert into public.inbox_items (owner_id, kind, image_path, image_sha256) values (owner, 'image', owner || '/y.jpg', 'XYZ'); msg := msg || 'bad_sha=OPEN;';
  exception when check_violation then msg := msg || 'bad_sha=blocked;'; end;
  -- 링크 카드는 해시 없이 그대로
  insert into public.inbox_items (owner_id, kind, url) values (owner, 'link', 'https://a.example/capture-test');
  msg := msg || 'link_ok=1(1);';

  -- 파일 한 개(서버가 올린 것처럼)
  insert into storage.objects (bucket_id, name, owner_id, metadata) values ('inbox-captures', owner || '/' || sha || '.jpg', null, '{"mimetype":"image/jpeg","size":10}');

  -- 사용자 토큰(주인 본인이라도)은 파일 · 카드를 읽지도 올리지도 못한다
  perform set_config('request.jwt.claims', json_build_object('sub', owner, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from storage.objects where bucket_id = 'inbox-captures'; msg := msg || 'owner_token_files=' || n || '(0);';
  select count(*) into n from storage.buckets where id = 'inbox-captures'; msg := msg || 'owner_token_bucket=' || n || '(0);';
  begin insert into storage.objects (bucket_id, name) values ('inbox-captures', owner || '/z.jpg'); msg := msg || 'owner_token_upload=OPEN;';
  exception when insufficient_privilege then msg := msg || 'owner_token_upload=blocked;'; end;
  select count(*) into n from public.inbox_items where kind = 'image'; msg := msg || 'owner_token_cards=' || n || '(0);';
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  execute 'set local role anon';
  select count(*) into n from storage.objects where bucket_id = 'inbox-captures'; msg := msg || 'anon_files=' || n || '(0);';
  execute 'reset role';

  raise exception 'ROLLBACK_OK %', msg;
  -- 기대: bucket_private=1(1);added=1(1);dup=blocked;other_owner=1(1);no_sha=blocked;bad_sha=blocked;link_ok=1(1);owner_token_files=0(0);owner_token_bucket=0(0);owner_token_upload=blocked;owner_token_cards=0(0);anon_files=0(0);
end $$;
