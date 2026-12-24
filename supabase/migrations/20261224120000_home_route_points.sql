-- «По дороге домой» каждый день: места (отели) с радиусом — в конце маршрута вместе с никами из home_route_nicks.
-- Значения — только если ключей ещё нет (правятся в Админке → Настройки → «По дороге домой»).
insert into public.settings (key, value, is_public) values
  ('home_route_points', 'Wyndham Danang Golden Bay — 16.097833, 108.2244123', false),
  ('home_route_radius_m', '100', false)
on conflict (key) do nothing;
