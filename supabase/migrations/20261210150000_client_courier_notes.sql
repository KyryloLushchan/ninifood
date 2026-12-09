-- Постоянные заметки курьеру по клиенту (@ник → текст): строка «📌 …» в точке клиента каждый день, во всех его заказах
-- (отчёт Orders и точки маршрута курьера; в режиме VI — перевод на вьетнамский, settings.translate_model).
-- Аналог client_kitchen_notes, но ключ — только ник. Чтение — админ и viewer; запись — RPC (только is_admin()); перевод пишет service_role.
create table public.client_courier_notes (
  nick             text primary key check (nick = lower(nick) and nick ~ '^[a-z0-9_]{3,32}$'),
  note             text not null check (length(btrim(note)) between 1 and 300),
  note_vi          text,
  vi_src           text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  updated_by_email text
);
alter table public.client_courier_notes enable row level security;
revoke all on public.client_courier_notes from anon, authenticated;
grant select on public.client_courier_notes to authenticated;
create policy ccn_admin_read on public.client_courier_notes for select to authenticated using (public.is_admin());
create policy ccn_viewer_read on public.client_courier_notes for select to authenticated using ((select public.is_viewer()));

-- Создать/изменить (пустой текст = удалить). Новый текст сбрасывает старый перевод.
create or replace function public.admin_set_courier_client_note(p_nick text, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_nick text := public.ckn_nick(p_nick);
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_email text := coalesce(auth.jwt() ->> 'email', '');
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  if v_nick is null or v_nick !~ '^[a-z0-9_]{3,32}$' then raise exception 'bad_nick'; end if;
  if v_note is null then
    delete from public.client_courier_notes where nick = v_nick;
    return jsonb_build_object('deleted', true);
  end if;
  if length(v_note) > 300 then raise exception 'bad_note'; end if;
  insert into public.client_courier_notes (nick, note, updated_by_email) values (v_nick, v_note, v_email)
  on conflict (nick) do update set note = excluded.note, note_vi = null, vi_src = null, updated_at = now(), updated_by_email = v_email
  where public.client_courier_notes.note is distinct from excluded.note;
  return jsonb_build_object('nick', v_nick, 'note', v_note);
end $$;
revoke all on function public.admin_set_courier_client_note(text, text) from public, anon;
grant execute on function public.admin_set_courier_client_note(text, text) to authenticated;

insert into public.client_courier_notes (nick, note, updated_by_email)
values ('alexandr_poh', 'Код 0301#. Фото отправляй @kim_yanita', 'migration');
