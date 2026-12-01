-- 수집함 본문 글 붙여 넣기(작업 I-inbox-2-text, PRD-F53 · ADR 0047): 서버가 못 읽는 링크(노션 공개 페이지 등)는
-- 주인이 그 카드에 본문 글을 직접 붙여 넣어 정리한다. 글은 정리될 때까지만 두고, 정리에 성공하면 지운다(ADR 0046 "본문은 저장하지 않음"과 같은 뜻).
-- 1) inbox_items.body: 붙여 넣은 글(2만 자까지). inbox_items의 RLS 그대로라 사용자 토큰은 읽지 못하고(예시 줄만), 서버가 주인 확인 뒤 서비스 키로만 쓴다.
-- 2) inbox_save_extracts: 정리 결과를 저장하는 같은 거래에서 body를 비운다(성공했을 때만. 실패 · 한도면 글이 남아 [다시 시도]가 그 글로 다시 정리).
--    인자 · 권한은 그대로(service_role만). 202612011400의 map_by는 그대로 넣는다.
-- 운영 적용 전에 supabase/tests/inbox_items_text_body.sql을 예행연습으로 돌린다(끝에서 예외로 모두 되돌림).

alter table public.inbox_items add column body text check (body is null or char_length(body) between 1 and 20000);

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
  update public.inbox_items set status = 'review', fail_reason = null, title = left(p_title, 300), body = null where id = p_item;
  return n;
end;
$$;
revoke all on function public.inbox_save_extracts(uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.inbox_save_extracts(uuid, uuid, text, jsonb) to service_role;
