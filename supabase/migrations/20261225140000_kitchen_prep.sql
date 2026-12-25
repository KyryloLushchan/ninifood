-- Заготовки повару в Ops каждый день в 12:00 Дананг (edge-функция kitchen-prep). Списки правятся SQL-ом без PR.
-- kind = 'prep': заготовка на следующий рабочий день (weekday — день, ДЛЯ которого); 'ahead': поставить за lead_days дней,
-- продукты — из техкарты kitchen_recipes (weekday, recipe_position) на N порций той даты.
create table if not exists public.kitchen_prep (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('prep', 'ahead')),
  weekday smallint not null check (weekday between 1 and 6),
  sort smallint not null default 1,
  text_vi text not null check (length(text_vi) between 1 and 300),
  text_ru text not null check (length(text_ru) between 1 and 300),
  recipe_position smallint check (recipe_position between 1 and 4),
  lead_days smallint not null default 1 check (lead_days between 1 and 7),
  check (kind = 'prep' or recipe_position is not null)
);
alter table public.kitchen_prep enable row level security;
revoke all on public.kitchen_prep from anon, authenticated;
grant select, insert, update, delete on public.kitchen_prep to authenticated;
drop policy if exists kitchen_prep_admin_all on public.kitchen_prep;
drop policy if exists kitchen_prep_viewer_read on public.kitchen_prep;
create policy kitchen_prep_admin_all on public.kitchen_prep for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy kitchen_prep_viewer_read on public.kitchen_prep for select to authenticated using ((select public.is_viewer()));

insert into public.kitchen_prep (kind, weekday, sort, text_vi, text_ru, recipe_position, lead_days)
select * from (values
  ('prep', 1, 1, 'Phi sẵn cho súp + cắt khoai tây', 'Зажарка + нарезанный картофель', null, 1),
  ('prep', 1, 2, 'Rã đông thịt bê', 'Разморозить мясо', null, 1),
  ('prep', 2, 1, 'Luộc, cắt tất cả rau củ cho okroshka', 'Отварить и нарезать все овощи на окрошку', null, 1),
  ('prep', 2, 2, 'Gọt và cắt khoai tây làm khoai nghiền', 'Картошка на пюре — почистить и нарезать', null, 1),
  ('prep', 2, 3, 'Chuẩn bị ức gà sous-vide', 'Подготовить курицу сувид', null, 1),
  ('prep', 3, 1, 'Phi sẵn cho súp + khoai tây', 'Зажарка на суп + картошка', null, 1),
  ('prep', 3, 2, 'Bắp cải muối chua', 'Квашеная капуста', null, 1),
  ('prep', 3, 3, 'Cắt khoai tây và rau củ cho món hầm', 'Картофель и овощи на рагу', null, 1),
  ('prep', 4, 1, 'Phi sẵn cho súp', 'Зажарка на суп', null, 1),
  ('prep', 4, 2, 'Cắt khoai tây cho súp', 'Картошка — нарезка на суп', null, 1),
  ('prep', 4, 3, 'Luộc tất cả rau củ cho salad Olivier', 'Отварить все овощи на оливье', null, 1),
  ('prep', 4, 4, 'Chuẩn bị gà sous-vide', 'Подготовить курицу сувид', null, 1),
  ('prep', 5, 1, 'Phi sẵn cho súp + gà cho súp', 'Зажарка на суп + курица на суп', null, 1),
  ('prep', 5, 2, 'Sơ chế khoai tây sẵn để luộc', 'Картошка, подготовленная к варке', null, 1),
  ('prep', 5, 3, 'Luộc rau củ cho salad Vinegret', 'Отварить овощи на винегрет', null, 1),
  ('prep', 6, 1, 'Luộc, cắt tất cả rau củ cho okroshka', 'Отварить и нарезать все овощи на окрошку', null, 1),
  ('prep', 6, 2, 'Chuẩn bị ức gà sous-vide', 'Подготовить курицу сувид', null, 1),
  ('prep', 6, 3, 'Cà rốt trộn kiểu Hàn — làm trước', 'Морковь по-корейски — готова заранее', null, 1),
  ('ahead', 3, 1, 'Bắp cải muối chua', 'квашеная капуста', 3, 2),
  ('ahead', 6, 2, 'Cà rốt trộn kiểu Hàn', 'морковь по-корейски', 3, 2)
) v(kind, weekday, sort, text_vi, text_ru, recipe_position, lead_days)
where not exists (select 1 from public.kitchen_prep);

-- 12:00 Дананг = 05:00 UTC.
select cron.schedule(
  'daily-kitchen-prep',
  '0 5 * * *',
  $$select net.http_post(
      url := 'https://jeeaairmlcpueghttnky.supabase.co/functions/v1/kitchen-prep',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
      body := '{}'::jsonb,
      timeout_milliseconds := 60000
    )$$
);
