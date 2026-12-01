-- 수집함 2단계: 링크 읽기 + AI 뽑기 · 분류 · 지도 대조(작업 I-inbox-2-extract, docs/techradar-inbox-prd.md PRD-F53 · F55 · F56 · NF12).
-- 1) ai_calls.purpose에 'inbox'. 마지막으로 바꾼 곳은 202611240600(P-12w map_find). 옛 값 8개를 모두 두고 하나만 더한다.
-- 2) inbox_items.title: 읽은 페이지 제목(카드 머리). 본문은 저장하지 않는다(ADR 0046).
-- 3) inbox_extracts: 카드 하나에서 뽑은 도구 여러 개. inbox_items와 같은 비공개 규칙(PRD-NF9, 불변 5): 사용자 토큰은 예시 카드의 것만 읽고 쓰기는 없다.
--    서버는 주인 확인 뒤 서비스 키로만 쓴다(lib/server/inbox-process.ts).
-- 4) inbox_save_extracts: 한 카드의 뽑은 도구를 통째로 바꾸고 카드를 "확인 대기"로. 한 거래라 다시 정리해도 두 번 생기지 않고(불변 3),
--    중간에 실패하면 이전 것이 그대로다(불변 4). "정리 전 · 실패" 카드만 바꾼다(지도에 올림 · 버림은 건드리지 않음). 서비스 키만 부른다.
-- 운영 적용 전에 supabase/tests/inbox_extracts_inbox2.sql을 예행연습으로 돌린다(끝에서 예외로 모두 되돌림).

alter table public.ai_calls drop constraint ai_calls_purpose_check;
alter table public.ai_calls add constraint ai_calls_purpose_check
  check (purpose in ('draft', 'scenario', 'classify', 'chatbot', 'blueprint_check', 'translate', 'blueprint_guide', 'map_find', 'inbox'));

alter table public.inbox_items add column title text check (title is null or char_length(title) <= 300);

create table public.inbox_extracts (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  item_id uuid not null references public.inbox_items (id) on delete cascade,
  position smallint not null check (position between 0 and 19),
  name text not null check (char_length(name) between 1 and 100),
  one_liner text check (one_liner is null or char_length(one_liner) <= 200),
  clue text check (clue is null or char_length(clue) <= 300),
  type text check (type is null or type in ('mcp', 'skill', 'plugin', 'sdk', 'model', 'service', 'concept')),
  category_id uuid references public.categories (id) on delete set null,
  category_by text check (category_by is null or category_by in ('rule', 'ai')),
  check ((category_id is null) = (category_by is null)),
  tech_id uuid references public.technologies (id) on delete set null,  -- 지도에 이미 있는 기술(PRD-F56)
  map_checked boolean not null default false,  -- 지도와 대조했는지. false면 "대조 못 함"(없다고 단정하지 않음, 불변 2)
  unique (item_id, position)
);
create index inbox_extracts_tech on public.inbox_extracts (tech_id) where tech_id is not null;

alter table public.inbox_extracts enable row level security;
revoke all on public.inbox_extracts from anon, authenticated;
grant select on public.inbox_extracts to authenticated;
create policy inbox_extracts_examples_read on public.inbox_extracts for select to authenticated
  using (exists (select 1 from public.inbox_items i where i.id = inbox_extracts.item_id and i.is_example));

create function public.inbox_save_extracts(p_item uuid, p_owner uuid, p_title text, p_extracts jsonb)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  n integer;
begin
  perform 1 from public.inbox_items
    where id = p_item and owner_id = p_owner and not is_example and status in ('pending', 'failed')
    for update;
  if not found then
    raise exception 'inbox item % is not waiting to be sorted', p_item using errcode = 'P0002';
  end if;
  if jsonb_typeof(coalesce(p_extracts, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_extracts, '[]'::jsonb)) > 20 then
    raise exception 'extracts must be an array of at most 20' using errcode = '22023';
  end if;
  delete from public.inbox_extracts where item_id = p_item;
  insert into public.inbox_extracts (item_id, position, name, one_liner, clue, type, category_id, category_by, tech_id, map_checked)
    select p_item, (e.ord - 1)::smallint, e.v->>'name', e.v->>'one_liner', e.v->>'clue', e.v->>'type',
      (e.v->>'category_id')::uuid, e.v->>'category_by', (e.v->>'tech_id')::uuid, coalesce((e.v->>'map_checked')::boolean, false)
    from jsonb_array_elements(coalesce(p_extracts, '[]'::jsonb)) with ordinality as e(v, ord);
  get diagnostics n = row_count;
  update public.inbox_items set status = 'review', fail_reason = null, title = left(p_title, 300) where id = p_item;
  return n;
end;
$$;
revoke all on function public.inbox_save_extracts(uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.inbox_save_extracts(uuid, uuid, text, jsonb) to service_role;
