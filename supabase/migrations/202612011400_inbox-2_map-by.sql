-- 수집함 2단계 지도 대조 고치기(작업 I-inbox-2-match, PRD-F56): 뽑은 도구가 지도와 "어떻게" 맞았는지 남긴다.
-- 운영 확인(2026-12-01)에서 이름만 같은 다른 사람 프로젝트가 "지도에 있음"으로 이어졌다(Filesystem). 맞춘 방법을 남겨
-- 정확한 키 · 저장소 주소(key · repo)는 "지도에 있음", 이름만 같음(name)은 "이름이 같은 기술"로 약하게 보여 준다.
-- 1) inbox_extracts.map_by: key · repo · name. 맞춘 기술이 없으면 비움. tech_id가 기술 삭제로 비워져도(on delete set null) 남을 수 있어 짝 검사는 두지 않는다(화면은 tech_id가 있을 때만 읽음).
-- 2) 이미 있는 줄: 맞춘 방법을 모르니 가장 약한 name으로 채운다(지금 운영의 줄은 모두 이름으로 맞춘 것).
-- 3) inbox_save_extracts가 map_by도 넣는다. 인자 · 권한은 그대로(service_role만).
-- 운영 적용 전에 supabase/tests/inbox_extracts_map_by.sql을 예행연습으로 돌린다(끝에서 예외로 모두 되돌림).

alter table public.inbox_extracts add column map_by text check (map_by is null or map_by in ('key', 'repo', 'name'));
update public.inbox_extracts set map_by = 'name' where tech_id is not null and map_by is null;

create or replace function public.inbox_save_extracts(p_item uuid, p_owner uuid, p_title text, p_extracts jsonb)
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
  insert into public.inbox_extracts (item_id, position, name, one_liner, clue, type, category_id, category_by, tech_id, map_checked, map_by)
    select p_item, (e.ord - 1)::smallint, e.v->>'name', e.v->>'one_liner', e.v->>'clue', e.v->>'type',
      (e.v->>'category_id')::uuid, e.v->>'category_by', (e.v->>'tech_id')::uuid, coalesce((e.v->>'map_checked')::boolean, false), e.v->>'map_by'
    from jsonb_array_elements(coalesce(p_extracts, '[]'::jsonb)) with ordinality as e(v, ord);
  get diagnostics n = row_count;
  update public.inbox_items set status = 'review', fail_reason = null, title = left(p_title, 300) where id = p_item;
  return n;
end;
$$;
revoke all on function public.inbox_save_extracts(uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.inbox_save_extracts(uuid, uuid, text, jsonb) to service_role;
