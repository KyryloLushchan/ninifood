-- Кухня переехала: новая точка старта маршрута (54 Nguyễn Công Trứ, An Hải). Применено вручную 01.12.2026; миграция фиксирует значения.
update public.settings set value = '54 Nguyễn Công Trứ, An Hải, Đà Nẵng 550000' where key = 'kitchen_address';
update public.settings set value = '16.067889' where key = 'kitchen_lat';
update public.settings set value = '108.2302282' where key = 'kitchen_lng';
