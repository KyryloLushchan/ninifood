-- Правки заказа из админки (владелец правит с телефона, в том числе заказы на СЕГОДНЯ):
--  • admin_change_address: правка только комментария/отеля больше не трогает координаты (точка заказа и point_diff_m сохраняются);
--    меняются дни с сегодняшнего (было — строго после сегодня); заказ без изменений пропускается (без журнала и уведомления).
--  • admin_change_point: новая точка на карте (журнал kind = 'point', сброс point_diff_m, точка в профиле клиента).
--  • admin_change_contact: ник Telegram и телефон (журнал kind = 'telegram', профиль клиента, перенос постоянных заметок курьеру/кухне).
--  • admin_set_courier_day_note: комментарий курьеру на день (как «📝» в группе Courier; журнал kind = 'courier_note').
--  • admin_change_portions: сегодняшний недоставленный день тоже можно менять; в ответе — изменённые дни.
--  • admin_client_orders: другие активные заказы того же клиента (для галочки «ко всем активным заказам клиента»).
-- Всё — security definer с is_admin() внутри; viewer и клиенты получают forbidden. «Активный» заказ: new/confirmed и есть
-- недоставленный день не раньше сегодня (Дананг). «Тот же клиент»: тот же ник Telegram (ckn_nick) или тот же аккаунт (customer_id).

alter table public.order_edits drop constraint if exists order_edits_kind_check;
alter table public.order_edits add constraint order_edits_kind_check
  check (kind = any (array['portions','address','restore','courier_note','taxi','telegram','move_day','point']));

-- Тот же клиент: ник без учёта регистра/@/t.me или общий аккаунт.
create or replace function public.same_client(a_tg text, a_cust uuid, b_tg text, b_cust uuid) returns boolean
language sql immutable as $$
  select coalesce(public.ckn_nick(a_tg) = public.ckn_nick(b_tg), false) or (a_cust is not null and a_cust = b_cust)
$$;

-- Недоставленные дни заказа с сегодняшнего (Дананг) — jsonb-массив дат.
create or replace function public.order_open_days(p_order uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(delivery_date order by delivery_date), '[]'::jsonb)
  from public.order_days where order_id = p_order and not delivered and delivery_date >= (now() at time zone 'Asia/Ho_Chi_Minh')::date
$$;
revoke all on function public.order_open_days(uuid) from public, anon, authenticated;

-- Другие активные заказы того же клиента (админка, галочка «ко всем активным заказам клиента»).
create or replace function public.admin_client_orders(p_order uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  m record;
  v jsonb;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  select id, telegram, customer_id into m from public.orders where id = p_order;
  if not found then raise exception 'not_found'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'order_number', o.order_number, 'address', o.address, 'lat', o.lat, 'lng', o.lng,
                                               'telegram', o.telegram, 'phone', o.phone, 'days', public.order_open_days(o.id)) order by o.created_at), '[]'::jsonb)
  into v
  from public.orders o
  where o.id <> m.id and o.status in ('new', 'confirmed')
    and public.same_client(o.telegram, o.customer_id, m.telegram, m.customer_id)
    and jsonb_array_length(public.order_open_days(o.id)) > 0;
  return v;
end $$;
revoke all on function public.admin_client_orders(uuid) from public, anon;
grant execute on function public.admin_client_orders(uuid) to authenticated;

-- Адрес / отель / комментарий к адресу. Координаты меняются только у заказа, у которого меняется текст адреса.
create or replace function public.admin_change_address(
  p_order uuid, p_address text, p_place_id text, p_lat double precision, p_lng double precision, p_comment text, p_hotel text, p_also uuid[]
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_email text := coalesce(auth.jwt() ->> 'email', '');
  v_addr text := trim(coalesce(p_address, ''));
  v_main record;
  o record;
  v_id uuid;
  v_days jsonb;
  v_res jsonb := '[]'::jsonb;
  v_new_comment text;
  v_new_hotel text;
  v_addr_changed boolean;
  v_lat double precision;
  v_lng double precision;
  v_pid text;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  if length(v_addr) < 5 or length(v_addr) > 300 then raise exception 'bad_address'; end if;
  if p_comment is not null and length(p_comment) > 500 then raise exception 'bad_comment'; end if;
  if p_hotel is not null and length(p_hotel) > 200 then raise exception 'bad_comment'; end if;
  if (p_lat is null) <> (p_lng is null) then raise exception 'bad_address'; end if;
  if p_lat is not null and not (p_lat between 15.94 and 16.14 and p_lng between 108.08 and 108.32) then
    p_lat := null; p_lng := null; p_place_id := null;
  end if;
  select id, telegram, customer_id, address, lat, lng, place_id into v_main from public.orders where id = p_order;
  if not found then raise exception 'not_found'; end if;
  -- Адрес основного заказа не менялся, а точки не передали — у остальных заказов (с другим адресом) ставим точку основного.
  if p_lat is null and trim(v_main.address) = v_addr then
    p_lat := v_main.lat; p_lng := v_main.lng; p_place_id := v_main.place_id;
  end if;

  for v_id in select u.x from unnest(array[p_order] || coalesce(p_also, '{}')) with ordinality u(x, n) group by u.x order by min(u.n) loop -- основной заказ первым
    select id, order_number, telegram, customer_id, status, address, comment, hotel, lat, lng, place_id, tg_message_id into o from public.orders where id = v_id for update;
    if not found then raise exception 'not_found'; end if;
    if v_id <> p_order and not public.same_client(o.telegram, o.customer_id, v_main.telegram, v_main.customer_id) then
      raise exception 'other_client';
    end if;
    if o.status not in ('new', 'confirmed') then
      if v_id = p_order then raise exception 'order_not_active'; end if;
      continue;
    end if;
    v_days := public.order_open_days(v_id);
    if jsonb_array_length(v_days) = 0 then
      if v_id = p_order then raise exception 'no_future_days'; end if;
      continue;
    end if;
    v_new_comment := case when p_comment is null then o.comment else nullif(trim(p_comment), '') end;
    v_new_hotel := case when p_hotel is null then o.hotel else nullif(trim(p_hotel), '') end;
    v_addr_changed := trim(o.address) <> v_addr;
    if not v_addr_changed and v_new_comment is not distinct from o.comment and v_new_hotel is not distinct from o.hotel then
      if v_id = p_order then raise exception 'no_changes'; end if;
      continue;
    end if;
    if v_addr_changed then
      v_lat := p_lat; v_lng := p_lng; v_pid := p_place_id;
      update public.orders set address = v_addr, place_id = v_pid, lat = v_lat, lng = v_lng, point_diff_m = null, comment = v_new_comment, hotel = v_new_hotel where id = v_id;
      -- Сохранённый адрес клиента в профиле (если заказ привязан к аккаунту). Отеля в профиле нет.
      update public.customers set address = v_addr, place_id = v_pid, lat = v_lat, lng = v_lng where user_id = o.customer_id;
    else
      v_lat := o.lat; v_lng := o.lng;
      update public.orders set comment = v_new_comment, hotel = v_new_hotel where id = v_id; -- точка и point_diff_m не меняются
    end if;
    insert into public.order_edits (order_id, created_by, created_by_email, old_total, new_total, old_portions, new_portions, changes, kind)
    select v_id, auth.uid(), v_email, ord.total, ord.total, coalesce(s.q, 0), coalesce(s.q, 0),
           jsonb_build_object('address_from', o.address, 'address_to', v_addr, 'comment_from', o.comment, 'comment_to', v_new_comment,
                              'hotel_from', o.hotel, 'hotel_to', v_new_hotel, 'address_changed', v_addr_changed, 'days', v_days), 'address'
    from public.orders ord left join lateral (select sum(qty)::int q from public.order_days where order_id = v_id) s on true where ord.id = v_id;
    v_res := v_res || jsonb_build_object('id', v_id, 'order_number', o.order_number, 'tg_message_id', o.tg_message_id, 'old_address', o.address,
      'address_changed', v_addr_changed, 'comment_from', o.comment, 'comment_to', v_new_comment, 'hotel_from', o.hotel, 'hotel_to', v_new_hotel,
      'point', v_lat is not null, 'days', v_days);
  end loop;
  return jsonb_build_object('address', v_addr, 'orders', v_res);
end;
$$;
revoke all on function public.admin_change_address(uuid, text, text, double precision, double precision, text, text, uuid[]) from public, anon;
grant execute on function public.admin_change_address(uuid, text, text, double precision, double precision, text, text, uuid[]) to authenticated;

-- Точка на карте (координаты внутри Дананга). p_also — другие активные заказы клиента с ТЕМ ЖЕ адресом.
create or replace function public.admin_change_point(p_order uuid, p_lat double precision, p_lng double precision, p_also uuid[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_email text := coalesce(auth.jwt() ->> 'email', '');
  v_main record;
  o record;
  v_id uuid;
  v_days jsonb;
  v_res jsonb := '[]'::jsonb;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  if p_lat is null or p_lng is null or not (p_lat between 15.94 and 16.14 and p_lng between 108.08 and 108.32) then raise exception 'bad_point'; end if;
  select id, telegram, customer_id, address into v_main from public.orders where id = p_order;
  if not found then raise exception 'not_found'; end if;

  for v_id in select u.x from unnest(array[p_order] || coalesce(p_also, '{}')) with ordinality u(x, n) group by u.x order by min(u.n) loop -- основной заказ первым
    select id, order_number, telegram, customer_id, status, address, lat, lng, point_diff_m, tg_message_id into o from public.orders where id = v_id for update;
    if not found then raise exception 'not_found'; end if;
    if v_id <> p_order then
      if not public.same_client(o.telegram, o.customer_id, v_main.telegram, v_main.customer_id) then raise exception 'other_client'; end if;
      if trim(o.address) <> trim(v_main.address) then raise exception 'other_address'; end if;
    end if;
    if o.status not in ('new', 'confirmed') then
      if v_id = p_order then raise exception 'order_not_active'; end if;
      continue;
    end if;
    v_days := public.order_open_days(v_id);
    if jsonb_array_length(v_days) = 0 then
      if v_id = p_order then raise exception 'no_future_days'; end if;
      continue;
    end if;
    if o.lat is not null and abs(o.lat - p_lat) < 0.000001 and abs(o.lng - p_lng) < 0.000001 and o.point_diff_m is null then
      if v_id = p_order then raise exception 'no_changes'; end if;
      continue;
    end if;
    update public.orders set lat = p_lat, lng = p_lng, place_id = null, point_diff_m = null where id = v_id;
    update public.customers set address = o.address, lat = p_lat, lng = p_lng, place_id = null where user_id = o.customer_id;
    insert into public.order_edits (order_id, created_by, created_by_email, old_total, new_total, old_portions, new_portions, changes, kind)
    select v_id, auth.uid(), v_email, ord.total, ord.total, coalesce(s.q, 0), coalesce(s.q, 0),
           jsonb_build_object('lat_from', o.lat, 'lng_from', o.lng, 'lat_to', p_lat, 'lng_to', p_lng, 'address', o.address, 'days', v_days), 'point'
    from public.orders ord left join lateral (select sum(qty)::int q from public.order_days where order_id = v_id) s on true where ord.id = v_id;
    v_res := v_res || jsonb_build_object('id', v_id, 'order_number', o.order_number, 'tg_message_id', o.tg_message_id, 'had_point', o.lat is not null, 'days', v_days);
  end loop;
  return jsonb_build_object('lat', p_lat, 'lng', p_lng, 'orders', v_res);
end;
$$;
revoke all on function public.admin_change_point(uuid, double precision, double precision, uuid[]) from public, anon;
grant execute on function public.admin_change_point(uuid, double precision, double precision, uuid[]) to authenticated;

-- Ник Telegram и/или телефон (null — не менять). Ник хранится как «@ник», телефон — «+84XXXXXXXXX».
-- Постоянные заметки (курьеру — по нику, кухне — по нику/телефону) переносятся на новые ключи, если у старых не осталось
-- активных заказов; если у нового ника/телефона уже есть своя заметка — не трогаем (в ответе 'conflict').
create or replace function public.admin_change_contact(p_order uuid, p_telegram text, p_phone text, p_also uuid[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_email text := coalesce(auth.jwt() ->> 'email', '');
  v_raw text;
  v_tg text;
  v_phone text;
  v_main record;
  o record;
  v_id uuid;
  v_days jsonb;
  v_res jsonb := '[]'::jsonb;
  v_new_tg text;
  v_new_phone text;
  v_old_nick text;
  v_new_nick text;
  v_old_ph text;
  v_new_ph text;
  v_courier text;
  v_kitchen_tg text;
  v_kitchen_ph text;
  v_left boolean;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  if p_telegram is not null then
    v_raw := regexp_replace(regexp_replace(btrim(p_telegram), '^(https?://)?(www\.)?t\.me/', '', 'i'), '^@', '');
    if v_raw !~ '^[A-Za-z0-9_]{4,32}$' then raise exception 'bad_nick'; end if;
    v_tg := '@' || v_raw;
  end if;
  if p_phone is not null then
    v_phone := regexp_replace(p_phone, '[\s\-().]', '', 'g');
    if v_phone !~ '^\+84\d{9}$' then raise exception 'bad_phone'; end if;
  end if;
  if v_tg is null and v_phone is null then raise exception 'no_changes'; end if;
  select id, telegram, phone, customer_id into v_main from public.orders where id = p_order;
  if not found then raise exception 'not_found'; end if;

  for v_id in select u.x from unnest(array[p_order] || coalesce(p_also, '{}')) with ordinality u(x, n) group by u.x order by min(u.n) loop -- основной заказ первым
    select id, order_number, telegram, phone, customer_id, status, tg_message_id into o from public.orders where id = v_id for update;
    if not found then raise exception 'not_found'; end if;
    if v_id <> p_order and not public.same_client(o.telegram, o.customer_id, v_main.telegram, v_main.customer_id) then raise exception 'other_client'; end if;
    if o.status not in ('new', 'confirmed') then
      if v_id = p_order then raise exception 'order_not_active'; end if;
      continue;
    end if;
    v_days := public.order_open_days(v_id);
    if jsonb_array_length(v_days) = 0 then
      if v_id = p_order then raise exception 'no_future_days'; end if;
      continue;
    end if;
    v_new_tg := coalesce(v_tg, o.telegram);
    v_new_phone := coalesce(v_phone, o.phone);
    if v_new_tg is not distinct from o.telegram and v_new_phone is not distinct from o.phone then
      if v_id = p_order then raise exception 'no_changes'; end if;
      continue;
    end if;
    update public.orders set telegram = v_new_tg, phone = v_new_phone where id = v_id;
    update public.customers set telegram = v_new_tg, phone = v_new_phone where user_id = o.customer_id;
    insert into public.order_edits (order_id, created_by, created_by_email, old_total, new_total, old_portions, new_portions, changes, kind)
    select v_id, auth.uid(), v_email, ord.total, ord.total, coalesce(s.q, 0), coalesce(s.q, 0),
           jsonb_build_object('telegram_from', o.telegram, 'telegram_to', v_new_tg, 'phone_from', o.phone, 'phone_to', v_new_phone, 'days', v_days), 'telegram'
    from public.orders ord left join lateral (select sum(qty)::int q from public.order_days where order_id = v_id) s on true where ord.id = v_id;
    v_res := v_res || jsonb_build_object('id', v_id, 'order_number', o.order_number, 'tg_message_id', o.tg_message_id,
      'telegram_from', o.telegram, 'telegram_to', v_new_tg, 'phone_from', o.phone, 'phone_to', v_new_phone, 'days', v_days);
  end loop;

  -- Перенос постоянных заметок (ключи основного заказа «было → стало»).
  v_old_nick := public.ckn_nick(v_main.telegram);
  v_new_nick := public.ckn_nick(coalesce(v_tg, v_main.telegram));
  v_old_ph := public.ckn_phone(v_main.phone);
  v_new_ph := public.ckn_phone(coalesce(v_phone, v_main.phone));
  if v_tg is not null and v_old_nick is not null and v_new_nick is distinct from v_old_nick then
    -- у старого ника остались активные заказы (галочку сняли) — заметки остаются на нём
    select exists (select 1 from public.orders x where public.ckn_nick(x.telegram) = v_old_nick and x.status in ('new', 'confirmed')
                   and jsonb_array_length(public.order_open_days(x.id)) > 0) into v_left;
    if exists (select 1 from public.client_courier_notes where nick = v_old_nick) then
      if v_left then v_courier := 'kept';
      elsif exists (select 1 from public.client_courier_notes where nick = v_new_nick) then v_courier := 'conflict';
      elsif v_new_nick !~ '^[a-z0-9_]{3,32}$' then v_courier := 'kept';
      else
        update public.client_courier_notes set nick = v_new_nick, updated_at = now(), updated_by_email = v_email where nick = v_old_nick;
        v_courier := 'moved';
      end if;
    end if;
    if exists (select 1 from public.client_kitchen_notes where telegram = v_old_nick) then
      if v_left then v_kitchen_tg := 'kept';
      elsif exists (select 1 from public.client_kitchen_notes where telegram = v_new_nick) then v_kitchen_tg := 'conflict';
      else
        update public.client_kitchen_notes set telegram = v_new_nick, updated_at = now(), updated_by_email = v_email where telegram = v_old_nick;
        v_kitchen_tg := 'moved';
      end if;
    end if;
  end if;
  if v_phone is not null and v_old_ph is not null and v_new_ph is distinct from v_old_ph then
    select exists (select 1 from public.orders x where public.ckn_phone(x.phone) = v_old_ph and x.status in ('new', 'confirmed')
                   and jsonb_array_length(public.order_open_days(x.id)) > 0) into v_left;
    if exists (select 1 from public.client_kitchen_notes where phone = v_old_ph) then
      if v_left then v_kitchen_ph := 'kept';
      elsif exists (select 1 from public.client_kitchen_notes where phone = v_new_ph) then v_kitchen_ph := 'conflict';
      else
        update public.client_kitchen_notes set phone = v_new_ph, updated_at = now(), updated_by_email = v_email where phone = v_old_ph;
        v_kitchen_ph := 'moved';
      end if;
    end if;
  end if;
  return jsonb_build_object('orders', v_res, 'notes', jsonb_build_object(
    'courier', v_courier,
    'kitchen', case when 'conflict' in (v_kitchen_tg, v_kitchen_ph) then 'conflict' when 'moved' in (v_kitchen_tg, v_kitchen_ph) then 'moved' else coalesce(v_kitchen_tg, v_kitchen_ph) end));
end;
$$;
revoke all on function public.admin_change_contact(uuid, text, text, uuid[]) from public, anon;
grant execute on function public.admin_change_contact(uuid, text, text, uuid[]) to authenticated;

-- Комментарий курьеру на один день доставки (пусто — удалить). Перевод на вьетнамский и правку точки в группе Courier делает edge-функция courier-note.
create or replace function public.admin_set_courier_day_note(p_day bigint, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
  v_email text := coalesce(auth.jwt() ->> 'email', '');
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  d record;
  o record;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  if v_note is not null and length(v_note) > 500 then raise exception 'bad_note'; end if;
  select id, order_id, delivery_date, delivered, courier_note into d from public.order_days where id = p_day for update;
  if not found then raise exception 'not_found'; end if;
  select id, order_number, status, total, tg_message_id into o from public.orders where id = d.order_id;
  if o.status not in ('new', 'confirmed') then raise exception 'order_not_active'; end if;
  if d.delivered or d.delivery_date < v_today then raise exception 'day_locked'; end if;
  if v_note is not distinct from d.courier_note then raise exception 'no_changes'; end if;
  update public.order_days set courier_note = v_note, courier_note_vi = null where id = p_day;
  insert into public.order_edits (order_id, created_by, created_by_email, old_total, new_total, old_portions, new_portions, changes, kind)
  select o.id, auth.uid(), v_email, o.total, o.total, coalesce(s.q, 0), coalesce(s.q, 0),
         jsonb_build_object('note_from', d.courier_note, 'note_to', v_note, 'date', d.delivery_date, 'day_id', d.id), 'courier_note'
  from (select sum(qty)::int q from public.order_days where order_id = o.id) s;
  return jsonb_build_object('order_id', o.id, 'order_number', o.order_number, 'tg_message_id', o.tg_message_id, 'day_id', d.id,
                            'date', d.delivery_date, 'note_from', d.courier_note, 'note_to', v_note);
end;
$$;
revoke all on function public.admin_set_courier_day_note(bigint, text) from public, anon;
grant execute on function public.admin_set_courier_day_note(bigint, text) to authenticated;

-- Порции: сегодняшний недоставленный день тоже можно менять (было — только строго после сегодня). Остальное — как в 20261101150000;
-- в ответ добавлены изменённые дни (changes: day_id, date, old, new) — по ним edge-функция решает, писать ли в Ops (сегодня после 09:00).
create or replace function public.admin_change_portions(p_order uuid, p_days jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  o record;
  v_today date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
  v_email text := coalesce(auth.jwt() ->> 'email', '');
  it jsonb;
  d record;
  v_qty int;
  v_old_portions int;
  v_new_portions int := 0;
  v_unit bigint;
  v_old_meals bigint;
  v_new_meals bigint;
  v_new_disc bigint := 0;
  v_new_total bigint;
  v_diff bigint;
  v_changes jsonb := '[]'::jsonb;
  v_edit bigint;
  v_sur bigint;
  v_first date;
  v_first_done boolean;
  v_status text;
  v_max int := 1;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  if jsonb_typeof(p_days) <> 'array' then raise exception 'bad_request'; end if;
  select * into o from public.orders where id = p_order for update;
  if not found then raise exception 'not_found'; end if;
  if o.status = 'cancelled' then raise exception 'order_cancelled'; end if;

  select coalesce(sum(qty), 0) into v_old_portions from public.order_days where order_id = p_order;
  if v_old_portions = 0 then raise exception 'bad_request'; end if;

  for d in select id, delivery_date, qty, delivered from public.order_days where order_id = p_order order by delivery_date, id loop
    v_qty := d.qty;
    for it in select * from jsonb_array_elements(p_days) loop
      if (it ->> 'id')::bigint = d.id then
        if jsonb_typeof(it -> 'qty') <> 'number' or (it ->> 'qty')::numeric <> trunc((it ->> 'qty')::numeric) then raise exception 'bad_qty'; end if;
        v_qty := (it ->> 'qty')::int;
      end if;
    end loop;
    if v_qty < 1 or v_qty > 10 then raise exception 'bad_qty'; end if;
    if v_qty <> d.qty then
      if d.delivered or d.delivery_date < v_today then raise exception 'day_locked'; end if;
      v_changes := v_changes || jsonb_build_object('day_id', d.id, 'date', d.delivery_date, 'old', d.qty, 'new', v_qty);
    end if;
    v_new_portions := v_new_portions + v_qty;
    v_max := greatest(v_max, v_qty);
  end loop;
  for it in select * from jsonb_array_elements(p_days) loop
    if not exists (select 1 from public.order_days where order_id = p_order and id = (it ->> 'id')::bigint) then raise exception 'bad_request'; end if;
  end loop;
  if jsonb_array_length(v_changes) = 0 then raise exception 'no_changes'; end if;

  v_old_meals := o.total - o.delivery_total + o.discount_amount;
  if v_old_meals % v_old_portions = 0 and v_old_meals > 0 then
    v_unit := v_old_meals / v_old_portions;
  elsif o.type = 'subscription' then
    select (value::bigint) / 5 into v_unit from public.settings where key = 'price_subscription';
  else
    select value::bigint into v_unit from public.settings where key = 'price_single';
  end if;
  v_new_meals := v_new_portions * v_unit;
  if o.discount_percent > 0 then
    v_new_disc := least(v_new_meals, ceil(v_new_meals * o.discount_percent / 100.0 / 1000)::bigint * 1000);
  end if;
  v_new_total := v_new_meals - v_new_disc + o.delivery_total;
  v_diff := v_new_total - o.total;

  for it in select * from jsonb_array_elements(v_changes) loop
    update public.order_days set qty = (it ->> 'new')::int where id = (it ->> 'day_id')::bigint;
  end loop;
  update public.orders set qty = v_max, total = v_new_total, discount_amount = v_new_disc where id = p_order;

  insert into public.order_edits (order_id, created_by, created_by_email, old_total, new_total, old_portions, new_portions, changes)
  values (p_order, auth.uid(), v_email, o.total, v_new_total, v_old_portions, v_new_portions, v_changes)
  returning id into v_edit;

  if v_diff <> 0 then
    select delivery_date, delivered into v_first, v_first_done from public.order_days where order_id = p_order order by delivery_date, id limit 1;
    v_status := case when o.payment_method = 'cash' and v_first_done is not true then 'cash' else 'pending' end;
    insert into public.order_surcharges (order_id, edit_id, amount, status) values (p_order, v_edit, v_diff, v_status) returning id into v_sur;
  end if;
  perform public.cash_sync_order(p_order);

  return jsonb_build_object(
    'order_number', o.order_number, 'telegram', o.telegram, 'tg_message_id', o.tg_message_id, 'payment_method', o.payment_method,
    'old_total', o.total, 'new_total', v_new_total, 'diff', v_diff,
    'old_portions', v_old_portions, 'new_portions', v_new_portions, 'surcharge_id', v_sur, 'surcharge_status', v_status,
    'changes', v_changes
  );
end;
$$;
revoke all on function public.admin_change_portions(uuid, jsonb) from public, anon;
grant execute on function public.admin_change_portions(uuid, jsonb) to authenticated;
