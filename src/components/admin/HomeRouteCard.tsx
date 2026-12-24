'use client';

import { useEffect, useState } from 'react';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '@/config/supabase';
import { adminDb } from '@/lib/admin/client';
import { ruError } from '@/lib/admin/errors';
import { normNick, parsePoints } from '@/lib/admin/trips';
import { Btn, Card, Err, Label, inputCls } from './ui';
import { useReadOnly } from './role';

const KEYS = ['courier_home_lat', 'courier_home_lng', 'home_route_nicks', 'home_route_max', 'home_route_points', 'home_route_radius_m'] as const;

/**
 * Настройки → «По дороге домой»: дом курьера (точка), ники клиентов, места (отели) с радиусом и лимит порций без ящика.
 * Каждый день при одном курьере: точки таких клиентов и заказы в радиусе от мест идут в конце маршрута по пути к дому, маршрут заканчивается
 * у дома курьера (км до дома — вместо возврата на кухню). Без ящика — до лимита порций, лишние едут в ящике (тоже в конце). Нет таких точек — обычный маршрут.
 */
export function HomeRouteCard() {
  const readOnly = useReadOnly();
  const [v, setV] = useState<Record<string, string> | null>(null);
  const [link, setLink] = useState('');
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    adminDb.from('settings').select('key, value').in('key', [...KEYS]).then(({ data, error }) => {
      if (error) setError(ruError(error.message));
      else setV({ home_route_max: '4', home_route_radius_m: '100', ...Object.fromEntries((data ?? []).map((r) => [r.key, r.value])) });
    });
  }, []);

  if (!v) return null;
  const hasPoint = /^-?\d+(\.\d+)?$/.test((v.courier_home_lat ?? '').trim()) && /^-?\d+(\.\d+)?$/.test((v.courier_home_lng ?? '').trim());

  /** Ссылка Google Maps (в т.ч. короткая maps.app.goo.gl) или «lat, lng» → координаты (функция resolve-point, только Дананг). */
  const findPoint = async () => {
    setError('');
    setMsg('');
    setBusy(true);
    try {
      const { data } = await adminDb.auth.getSession();
      const res = await fetch(`${SUPABASE_URL}/functions/v1/resolve-point`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${data.session?.access_token ?? ''}` },
        body: JSON.stringify({ input: link.trim() }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.ok) setError('Точку не нашли: нужна ссылка Google Maps или «широта, долгота» в Дананге.');
      else {
        setV({ ...v, courier_home_lat: String(body.lat), courier_home_lng: String(body.lng) });
        setMsg('Точка найдена — проверьте на карте и нажмите «Сохранить».');
      }
    } catch {
      setError('Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.');
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    setError('');
    setMsg('');
    const nicks = [...new Set((v.home_route_nicks ?? '').split(/[\s,;]+/).map(normNick).filter(Boolean))];
    if (nicks.some((n) => !/^[a-z0-9_]{4,32}$/.test(n))) return setError('Проверьте ники: латиница, цифры и «_», через запятую.');
    const max = Number((v.home_route_max ?? '').trim());
    if (!Number.isInteger(max) || max < 1 || max > 50) return setError('Лимит порций без ящика — целое число 1–50.');
    const lines = (v.home_route_points ?? '').split(/[\n;]+/).map((x) => x.trim()).filter(Boolean);
    if (lines.some((x) => parsePoints(x).length !== 1)) return setError('Проверьте места: по одному на строку, в конце строки «широта, долгота».');
    const radius = Number((v.home_route_radius_m ?? '').trim());
    if (!Number.isInteger(radius) || radius < 10 || radius > 1000) return setError('Радиус места — целое число 10–1000 м.');
    const lat = (v.courier_home_lat ?? '').trim();
    const lng = (v.courier_home_lng ?? '').trim();
    if ((lat || lng) && !hasPoint) return setError('Проверьте координаты дома курьера.');
    setBusy(true);
    const { error } = await adminDb.from('settings').upsert(
      [
        { key: 'courier_home_lat', value: lat, is_public: false },
        { key: 'courier_home_lng', value: lng, is_public: false },
        { key: 'home_route_nicks', value: nicks.join(','), is_public: false },
        { key: 'home_route_max', value: String(max), is_public: false },
        { key: 'home_route_points', value: lines.join('\n'), is_public: false },
        { key: 'home_route_radius_m', value: String(radius), is_public: false },
      ],
      { onConflict: 'key' },
    );
    setBusy(false);
    if (error) setError(ruError(error.message));
    else {
      setV({ ...v, home_route_nicks: nicks.join(', ') });
      setMsg('Сохранено. Маршрут и ЗП курьера считаются по этим настройкам.');
    }
  };

  return (
    <Card className="flex flex-col gap-3">
      <div className="text-[17px] font-extrabold">По дороге домой</div>
      <div className="text-xs text-ink-muted">
        Каждый день: заказы клиентов из списка и все заказы рядом с местами из списка (в пределах радиуса) идут в конце маршрута, по пути к дому курьера, и маршрут
        заканчивается у дома (км до дома — вместо возврата на кухню). Без ящика курьер везёт не больше лимита порций, лишние едут в ящике (тоже в конце). Таких заказов нет —
        обычный маршрут с возвратом на кухню. Только при одном курьере; ручное распределение на день важнее.
      </div>
      <div>
        <Label>Дом курьера: ссылка Google Maps или «широта, долгота»</Label>
        {!readOnly && (
          <div className="flex gap-2">
            <input className={inputCls} value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://maps.app.goo.gl/…" />
            <Btn kind="ghost" onClick={findPoint} disabled={busy || !link.trim()}>Найти</Btn>
          </div>
        )}
        <div className="mt-1 text-sm">
          {hasPoint ? (
            <a href={`https://www.google.com/maps/search/?api=1&query=${v.courier_home_lat.trim()},${v.courier_home_lng.trim()}`} target="_blank" rel="noreferrer" className="font-bold">
              Точка задана — проверить на карте →
            </a>
          ) : (
            <span className="text-ink-muted">Точка не задана — правило не действует.</span>
          )}
        </div>
      </div>
      <div>
        <Label>Ники клиентов (через запятую, без @)</Label>
        <input className={inputCls} disabled={readOnly} value={v.home_route_nicks ?? ''} onChange={(e) => setV({ ...v, home_route_nicks: e.target.value })} />
      </div>
      <div>
        <Label>Места (отели): по одному на строку, в конце «широта, долгота»</Label>
        <textarea className={inputCls} rows={3} disabled={readOnly} value={v.home_route_points ?? ''} onChange={(e) => setV({ ...v, home_route_points: e.target.value })} placeholder="Wyndham Danang Golden Bay — 16.097833, 108.2244123" />
      </div>
      <div>
        <Label>Радиус места, м</Label>
        <input className={inputCls} disabled={readOnly} inputMode="numeric" value={v.home_route_radius_m ?? ''} onChange={(e) => setV({ ...v, home_route_radius_m: e.target.value.replace(/\D/g, '') })} />
      </div>
      <div>
        <Label>Без ящика курьер берёт не больше, порций</Label>
        <input className={inputCls} disabled={readOnly} inputMode="numeric" value={v.home_route_max ?? ''} onChange={(e) => setV({ ...v, home_route_max: e.target.value.replace(/\D/g, '') })} />
      </div>
      <Err>{error}</Err>
      {msg && <div className="rounded-chip bg-success-bg px-3 py-2 text-sm font-bold text-success">{msg}</div>}
      {!readOnly && <Btn onClick={save} disabled={busy}>{busy ? 'Сохраняем…' : 'Сохранить'}</Btn>}
    </Card>
  );
}
