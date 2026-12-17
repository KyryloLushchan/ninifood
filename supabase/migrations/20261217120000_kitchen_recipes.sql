-- Техкарты для повара: продукты на день в группу NiniFood Ops (00:00, отдельным сообщением после предварительного «Порции на …»).
-- kitchen_products — справочник (названия VI/RU, единица g|ml|pc, «специя» — мелкие (< 10 g за день) одной строкой);
-- kitchen_recipes — недельный шаблон: день недели 1–6 × блюдо 1–4 (суп/горячее/салат/десерт), состав на 1 порцию [{p: ключ продукта, q: количество}].
-- Менять — SQL-правкой строк (без деплоя). Запись — только админ, чтение — админ и viewer; edge-функции читают service role.
create table if not exists public.kitchen_products (
  key     text primary key check (key ~ '^[a-z0-9_]{1,40}$'),
  name_vi text not null check (length(btrim(name_vi)) between 1 and 80),
  name_ru text not null check (length(btrim(name_ru)) between 1 and 80),
  unit    text not null check (unit in ('g', 'ml', 'pc')),
  spice   boolean not null default false,
  sort    int not null default 0
);
create table if not exists public.kitchen_recipes (
  weekday    smallint not null check (weekday between 1 and 6),
  position   smallint not null check (position between 1 and 4),
  name_vi    text not null check (length(btrim(name_vi)) between 1 and 120),
  name_ru    text not null check (length(btrim(name_ru)) between 1 and 120),
  items      jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array'),
  updated_at timestamptz not null default now(),
  primary key (weekday, position)
);

alter table public.kitchen_products enable row level security;
alter table public.kitchen_recipes enable row level security;
revoke all on public.kitchen_products, public.kitchen_recipes from anon, authenticated;
grant select, insert, update, delete on public.kitchen_products, public.kitchen_recipes to authenticated;

drop policy if exists kitchen_products_admin_all on public.kitchen_products;
drop policy if exists kitchen_products_viewer_read on public.kitchen_products;
drop policy if exists kitchen_recipes_admin_all on public.kitchen_recipes;
drop policy if exists kitchen_recipes_viewer_read on public.kitchen_recipes;
create policy kitchen_products_admin_all on public.kitchen_products for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy kitchen_products_viewer_read on public.kitchen_products for select to authenticated using ((select public.is_viewer()));
create policy kitchen_recipes_admin_all on public.kitchen_recipes for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy kitchen_recipes_viewer_read on public.kitchen_recipes for select to authenticated using ((select public.is_viewer()));

insert into public.kitchen_products (key, name_vi, name_ru, unit, spice, sort) values
  ('nuoc_dung_ga', 'Nước dùng gà', 'Бульон куриный', 'ml', false, 10),
  ('nuoc_dung_ga_lanh', 'Nước dùng gà để lạnh', 'Бульон охл.', 'ml', false, 20),
  ('nuoc_dung_ca', 'Nước dùng cá', 'Бульон рыбный', 'ml', false, 30),
  ('ga_sous_vide', 'Gà sous-vide', 'Курица бедро/филе', 'g', false, 40),
  ('ga_phi_le', 'Ức gà phi lê', 'Куриное филе', 'g', false, 50),
  ('thit_ga_xay', 'Thịt gà xay', 'Фарш куриный', 'g', false, 60),
  ('thit_be', 'Thịt bê', 'Телятина', 'g', false, 70),
  ('ca_tra', 'Cá tra phi lê', 'Пангасиус', 'g', false, 80),
  ('ca_trang', 'Cá trắng phi lê', 'Рыба белая', 'g', false, 90),
  ('kieu_mach', 'Kiều mạch', 'Гречка', 'g', false, 100),
  ('gao', 'Gạo', 'Рис', 'g', false, 110),
  ('mi', 'Mì', 'Лапша', 'g', false, 120),
  ('khoai_tay', 'Khoai tây', 'Картофель', 'g', false, 130),
  ('cu_den', 'Củ dền', 'Свёкла', 'g', false, 140),
  ('bap_cai', 'Bắp cải trắng', 'Капуста', 'g', false, 150),
  ('bap_cai_muoi', 'Bắp cải muối', 'Квашеная капуста', 'g', false, 160),
  ('ca_rot', 'Cà rốt', 'Морковь', 'g', false, 170),
  ('hanh_tay', 'Hành tây', 'Лук репчатый', 'g', false, 180),
  ('hanh_tim', 'Hành tím', 'Лук красный', 'g', false, 190),
  ('hanh_la', 'Hành lá', 'Лук зелёный', 'g', false, 200),
  ('toi', 'Tỏi', 'Чеснок', 'g', false, 210),
  ('bi_ngoi', 'Bí ngòi', 'Кабачок', 'g', false, 220),
  ('nam', 'Nấm', 'Грибы', 'g', false, 230),
  ('dua_leo', 'Dưa leo', 'Огурец', 'g', false, 240),
  ('dua_leo_muoi', 'Dưa leo muối', 'Огурец солёный', 'g', false, 250),
  ('ca_chua', 'Cà chua', 'Помидоры', 'g', false, 260),
  ('cu_cai_do', 'Củ cải đỏ', 'Редис', 'g', false, 270),
  ('dau_ha_lan', 'Đậu Hà Lan hộp', 'Горошек', 'g', false, 280),
  ('ca_chua_co_dac', 'Cà chua cô đặc', 'Томатная паста', 'g', false, 290),
  ('thi_la', 'Thì là', 'Укроп', 'g', false, 300),
  ('bac_ha', 'Bạc hà', 'Мята', 'g', false, 310),
  ('trung', 'Trứng', 'Яйцо', 'pc', false, 320),
  ('sua_tuoi', 'Sữa tươi', 'Молоко', 'ml', false, 330),
  ('sua_chua', 'Sữa chua', 'Йогурт', 'g', false, 340),
  ('sua_dac', 'Sữa đặc', 'Сгущёнка', 'g', false, 350),
  ('bo_lat', 'Bơ lạt', 'Масло сливочное', 'g', false, 360),
  ('dau', 'Dầu hướng dương', 'Масло подсолнечное', 'ml', false, 370),
  ('mayonnaise', 'Mayonnaise', 'Майонез', 'g', false, 380),
  ('mu_tat', 'Mù tạt', 'Горчица', 'g', false, 390),
  ('giam', 'Giấm', 'Уксус', 'ml', false, 400),
  ('bot_mi', 'Bột mì', 'Мука', 'g', false, 410),
  ('bot_no', 'Bột nở', 'Разрыхлитель', 'g', true, 420),
  ('dua_soi', 'Dừa sợi', 'Кокосовая стружка', 'g', false, 430),
  ('chuoi', 'Chuối', 'Банан', 'g', false, 440),
  ('thom', 'Thơm', 'Ананас', 'g', false, 450),
  ('thanh_long', 'Thanh long', 'Питахайя', 'g', false, 460),
  ('chanh', 'Chanh vàng', 'Лимон', 'g', false, 470),
  ('duong', 'Đường', 'Сахар', 'g', true, 480),
  ('muoi', 'Muối', 'Соль', 'g', true, 490),
  ('tieu_den', 'Tiêu đen', 'Перец чёрный', 'g', true, 500),
  ('paprika', 'Bột paprika', 'Паприка', 'g', true, 510),
  ('nguyet_que', 'Lá nguyệt quế', 'Лавровый лист', 'g', true, 520),
  ('bot_ngo', 'Bột ngò', 'Кориандр', 'g', true, 530)
on conflict (key) do nothing;

insert into public.kitchen_recipes (weekday, position, name_vi, name_ru, items) values
  (1, 1, 'Súp borscht gà', 'Борщ с курицей', '[{"p":"nuoc_dung_ga","q":300},{"p":"ga_sous_vide","q":70},{"p":"cu_den","q":60},{"p":"khoai_tay","q":60},{"p":"bap_cai","q":50},{"p":"ca_rot","q":20},{"p":"hanh_tay","q":20},{"p":"ca_chua_co_dac","q":10},{"p":"dau","q":5},{"p":"toi","q":3},{"p":"thi_la","q":2},{"p":"duong","q":2},{"p":"muoi","q":3}]'::jsonb),
  (1, 2, 'Kiều mạch với bò bê hầm', 'Гречка с гуляшом', '[{"p":"kieu_mach","q":70},{"p":"thit_be","q":120},{"p":"hanh_tay","q":25},{"p":"ca_rot","q":20},{"p":"ca_chua_co_dac","q":10},{"p":"bot_mi","q":5},{"p":"dau","q":8},{"p":"paprika","q":1},{"p":"muoi","q":3}]'::jsonb),
  (1, 3, 'Salad bắp cải dưa leo', 'Салат капуста-огурец', '[{"p":"bap_cai","q":70},{"p":"dua_leo","q":40},{"p":"thi_la","q":3},{"p":"giam","q":3},{"p":"duong","q":1}]'::jsonb),
  (1, 4, 'Bánh crepe chuối sữa đặc', 'Блинчики с бананом', '[{"p":"bot_mi","q":40},{"p":"sua_tuoi","q":80},{"p":"trung","q":0.5},{"p":"duong","q":8},{"p":"dau","q":5},{"p":"chuoi","q":60},{"p":"sua_dac","q":20},{"p":"muoi","q":0.5}]'::jsonb),
  (2, 1, 'Okroshka', 'Окрошка', '[{"p":"nuoc_dung_ga_lanh","q":200},{"p":"sua_chua","q":50},{"p":"khoai_tay","q":60},{"p":"dua_leo","q":50},{"p":"trung","q":1},{"p":"ga_phi_le","q":50},{"p":"cu_cai_do","q":25},{"p":"hanh_la","q":5},{"p":"thi_la","q":3},{"p":"mu_tat","q":3},{"p":"muoi","q":2}]'::jsonb),
  (2, 2, 'Ức gà với khoai tây nghiền', 'Грудка с пюре', '[{"p":"ga_phi_le","q":160},{"p":"khoai_tay","q":200},{"p":"sua_tuoi","q":30},{"p":"bo_lat","q":10},{"p":"dau","q":5},{"p":"tieu_den","q":0.5},{"p":"muoi","q":3}]'::jsonb),
  (2, 3, 'Salad cà chua dưa leo hành', 'Салат томаты-огурцы', '[{"p":"ca_chua","q":60},{"p":"dua_leo","q":45},{"p":"hanh_tim","q":15},{"p":"thi_la","q":2}]'::jsonb),
  (2, 4, 'Trái cây tươi', 'Фрукты', '[{"p":"thom","q":60},{"p":"chuoi","q":50},{"p":"thanh_long","q":40},{"p":"bac_ha","q":1}]'::jsonb),
  (3, 1, 'Súp thịt viên gà', 'Суп с фрикадельками', '[{"p":"nuoc_dung_ga","q":300},{"p":"thit_ga_xay","q":80},{"p":"khoai_tay","q":70},{"p":"ca_rot","q":20},{"p":"hanh_tay","q":20},{"p":"gao","q":15},{"p":"trung","q":0.2},{"p":"dau","q":3},{"p":"thi_la","q":2},{"p":"nguyet_que","q":0.2},{"p":"muoi","q":3}]'::jsonb),
  (3, 2, 'Thịt bê hầm khoai tây', 'Рагу из телятины', '[{"p":"thit_be","q":110},{"p":"khoai_tay","q":150},{"p":"ca_rot","q":30},{"p":"hanh_tay","q":25},{"p":"bi_ngoi","q":30},{"p":"ca_chua_co_dac","q":10},{"p":"dau","q":8},{"p":"toi","q":3},{"p":"muoi","q":3}]'::jsonb),
  (3, 3, 'Bắp cải muối chua', 'Квашеная капуста', '[{"p":"bap_cai","q":110},{"p":"ca_rot","q":10},{"p":"hanh_tay","q":5},{"p":"dau","q":5},{"p":"duong","q":1},{"p":"muoi","q":3}]'::jsonb),
  (3, 4, 'Bánh chuối chiên', 'Банановые оладьи', '[{"p":"chuoi","q":70},{"p":"bot_mi","q":30},{"p":"trung","q":0.5},{"p":"sua_chua","q":30},{"p":"duong","q":5},{"p":"bot_no","q":1},{"p":"dau","q":5},{"p":"sua_dac","q":20},{"p":"dua_soi","q":3}]'::jsonb),
  (4, 1, 'Súp cá kiểu Na Uy', 'Норвежская уха', '[{"p":"nuoc_dung_ca","q":300},{"p":"ca_tra","q":50},{"p":"khoai_tay","q":70},{"p":"ca_rot","q":20},{"p":"hanh_tay","q":20},{"p":"bo_lat","q":5},{"p":"thi_la","q":2},{"p":"muoi","q":3}]'::jsonb),
  (4, 2, 'Kiều mạch nấu kem với gà', 'Гречотто', '[{"p":"kieu_mach","q":70},{"p":"ga_phi_le","q":120},{"p":"nam","q":40},{"p":"hanh_tay","q":20},{"p":"dau","q":8},{"p":"toi","q":3},{"p":"muoi","q":3}]'::jsonb),
  (4, 3, 'Salad Olivier', 'Оливье', '[{"p":"khoai_tay","q":35},{"p":"ca_rot","q":12},{"p":"trung","q":0.5},{"p":"ga_phi_le","q":25},{"p":"dua_leo_muoi","q":15},{"p":"dau_ha_lan","q":15},{"p":"mayonnaise","q":20},{"p":"hanh_la","q":2},{"p":"muoi","q":0.5}]'::jsonb),
  (4, 4, 'Bánh crepe chuối sữa đặc', 'Блинчики с бананом', '[{"p":"bot_mi","q":40},{"p":"sua_tuoi","q":80},{"p":"trung","q":0.5},{"p":"duong","q":8},{"p":"dau","q":5},{"p":"chuoi","q":60},{"p":"sua_dac","q":20},{"p":"muoi","q":0.5}]'::jsonb),
  (5, 1, 'Súp gà nấu mì', 'Суп с лапшой', '[{"p":"nuoc_dung_ga","q":300},{"p":"ga_sous_vide","q":80},{"p":"mi","q":25},{"p":"khoai_tay","q":50},{"p":"ca_rot","q":20},{"p":"hanh_tay","q":15},{"p":"thi_la","q":2},{"p":"nguyet_que","q":0.2},{"p":"muoi","q":3}]'::jsonb),
  (5, 2, 'Cá trắng phi lê với khoai tây nghiền', 'Рыба с пюре', '[{"p":"ca_trang","q":150},{"p":"khoai_tay","q":200},{"p":"sua_tuoi","q":30},{"p":"bo_lat","q":10},{"p":"bot_mi","q":5},{"p":"dau","q":6},{"p":"chanh","q":5},{"p":"muoi","q":3}]'::jsonb),
  (5, 3, 'Salad Vinegret', 'Винегрет', '[{"p":"cu_den","q":40},{"p":"khoai_tay","q":25},{"p":"ca_rot","q":15},{"p":"dua_leo_muoi","q":15},{"p":"bap_cai_muoi","q":15},{"p":"dau_ha_lan","q":10},{"p":"hanh_tay","q":5},{"p":"dau","q":6}]'::jsonb),
  (5, 4, 'Trái cây tươi', 'Фрукты', '[{"p":"thom","q":60},{"p":"chuoi","q":50},{"p":"thanh_long","q":40},{"p":"bac_ha","q":1}]'::jsonb),
  (6, 1, 'Okroshka', 'Окрошка', '[{"p":"nuoc_dung_ga_lanh","q":200},{"p":"sua_chua","q":50},{"p":"khoai_tay","q":60},{"p":"dua_leo","q":50},{"p":"trung","q":1},{"p":"ga_phi_le","q":50},{"p":"cu_cai_do","q":25},{"p":"hanh_la","q":5},{"p":"thi_la","q":3},{"p":"mu_tat","q":3},{"p":"muoi","q":2}]'::jsonb),
  (6, 2, 'Cơm gà sốt kem nấm', 'Рис с курицей в сливочно-грибном', '[{"p":"gao","q":70},{"p":"ga_phi_le","q":120},{"p":"nam","q":50},{"p":"sua_tuoi","q":60},{"p":"bot_mi","q":5},{"p":"hanh_tay","q":20},{"p":"dau","q":6},{"p":"toi","q":3},{"p":"muoi","q":3}]'::jsonb),
  (6, 3, 'Cà rốt trộn kiểu Hàn', 'Морковь по-корейски', '[{"p":"ca_rot","q":110},{"p":"dau","q":10},{"p":"toi","q":3},{"p":"giam","q":4},{"p":"duong","q":3},{"p":"bot_ngo","q":1},{"p":"tieu_den","q":0.5},{"p":"muoi","q":1}]'::jsonb),
  (6, 4, 'Bánh chuối chiên', 'Банановые оладьи', '[{"p":"chuoi","q":70},{"p":"bot_mi","q":30},{"p":"trung","q":0.5},{"p":"sua_chua","q":30},{"p":"duong","q":5},{"p":"bot_no","q":1},{"p":"dau","q":5},{"p":"sua_dac","q":20},{"p":"dua_soi","q":3}]'::jsonb)
on conflict (weekday, position) do nothing;
