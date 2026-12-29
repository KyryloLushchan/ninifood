-- Заготовки «заранее»: вторая дата той же партией. Пн 12:00 — квашеная капуста на среду + на пятничный винегрет.
-- Пятничная часть = готовая капуста на порцию (из техкарт Пт) × N / extra_yield порций техкарты «Квашеная капуста», без extra_skip (лук, масло — при подаче).
alter table public.kitchen_prep add column if not exists extra_weekday smallint check (extra_weekday between 1 and 6);
alter table public.kitchen_prep add column if not exists extra_product text;
alter table public.kitchen_prep add column if not exists extra_yield numeric check (extra_yield > 0);
alter table public.kitchen_prep add column if not exists extra_skip text[];

update public.kitchen_prep
set extra_weekday = 5, extra_product = 'bap_cai_muoi', extra_yield = 120, extra_skip = array['hanh_tay', 'dau']
where kind = 'ahead' and weekday = 3 and recipe_position = 3;
