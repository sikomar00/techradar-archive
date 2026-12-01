-- 수집함 캡처(작업 I-inbox-3-capture, PRD-F52 · NF9 · NF11 · ADR 0048): 릴스 · DM 화면 캡처를 올리면 비공개 저장소에 두고 AI가 사진을 읽어 정리한다.
-- 1) inbox_items.image_sha256: 사진 내용의 해시. (주인, 해시)가 같으면 카드 한 장(불변 3, 링크의 (주인, 주소)와 같은 뜻). 캡처 카드는 해시가 꼭 있다.
--    image_path · kind = 'image'는 1단계(202612011000)에 이미 있다. 운영에 캡처 카드는 0장(2026-12-01 확인)이라 새 검사가 걸리는 줄이 없다.
-- 2) 저장소 버킷 inbox-captures: 비공개(public = false), 4MB · jpg · png · webp만. storage.objects에 사용자 정책을 만들지 않는다:
--    사용자 토큰(주인 본인 포함)은 올리기 · 읽기 · 목록 모두 막히고, 서버가 주인 확인 뒤 서비스 키로만 다룬다(inbox_items와 같은 방식).
--    화면은 서버가 만든 10분짜리 서명 주소로만 사진을 본다. 파일 경로는 "<주인 id>/<해시>.<확장자>".
-- 카드를 지울 때 파일도 지우는 일은 5단계(버리기)에서. 운영 적용 전에 supabase/tests/inbox_items_captures.sql을 예행연습으로 돌린다.

alter table public.inbox_items
  add column image_sha256 text check (image_sha256 is null or image_sha256 ~ '^[0-9a-f]{64}$'),
  add constraint inbox_items_owner_image_sha256_key unique (owner_id, image_sha256),
  add constraint inbox_items_image_has_sha256 check (kind <> 'image' or image_sha256 is not null);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('inbox-captures', 'inbox-captures', false, 4194304, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
