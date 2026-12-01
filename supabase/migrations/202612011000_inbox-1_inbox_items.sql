-- 수집함 1단계: inbox_items(PRD-F51 · PRD-F59 · PRD-NF9, docs/techradar-inbox-prd.md). 작업 I-inbox-1-paste.
-- 주인 1명의 개인 자료다. 일반 로그인 사용자 · 익명 방문자(둘러보기) · 체험 관리자(is_admin) 모두 사용자 토큰으로는 읽지도 쓰지도 못한다.
-- 서버가 주인 확인(lib/server/owner.ts, 환경변수 OWNER_USER_ID) 뒤에만 서비스 키로 읽고 쓴다. 예시 줄(is_example)만 로그인한 사람이 읽는다(PRD-F60, 6단계).
-- 캡처(kind = 'image')는 3단계에서 비공개 저장소와 함께 쓴다. 칸은 지금 두어 그때 표를 다시 만들지 않게 한다.
-- 운영 적용 전에 supabase/tests/inbox_items_inbox1.sql을 한 번 돌린다(끝에서 예외로 모두 되돌림).
create table public.inbox_items (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  owner_id uuid references public.profiles (id) on delete cascade,  -- 예시 줄은 비움
  is_example boolean not null default false,
  kind text not null check (kind in ('link', 'image')),
  url text check (url is null or (url ~ '^https?://' and char_length(url) <= 2000)),
  image_path text check (image_path is null or char_length(image_path) <= 300),  -- 비공개 저장소 안 경로(3단계)
  note text check (note is null or char_length(note) <= 200),  -- 한 줄 메모(PRD-F54, 4단계)
  -- pending 정리 중 · review 확인 대기 · promoted 지도에 올림 · discarded 버림 · failed 실패(IA-28 상태 필터)
  status text not null default 'pending' check (status in ('pending', 'review', 'promoted', 'discarded', 'failed')),
  fail_reason text check (fail_reason is null or char_length(fail_reason) <= 300),
  check (is_example = (owner_id is null)),
  check (kind <> 'link' or url is not null),
  check (kind <> 'image' or image_path is not null),
  check (status <> 'failed' or fail_reason is not null),  -- 실패 카드는 이유를 보여 준다(PRD-F58)
  unique (owner_id, url)  -- 같은 링크는 한 번만(불변 3). 캡처는 url이 비어 있어 서로 겹치지 않는다
);
create index inbox_items_owner_created on public.inbox_items (owner_id, created_at desc);

alter table public.inbox_items enable row level security;
revoke all on public.inbox_items from anon, authenticated;
grant select on public.inbox_items to authenticated;
create policy inbox_items_examples_read on public.inbox_items for select to authenticated
  using (is_example);
