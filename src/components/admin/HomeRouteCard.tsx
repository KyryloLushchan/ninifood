'use client';

import { useEffect, useState } from 'react';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '@/config/supabase';
import { adminDb } from '@/lib/admin/client';
import { ruError } from '@/lib/admin/errors';
import { normNick } from '@/lib/admin/trips';
import { Btn, Card, Err, Label, inputCls } from './ui';
import { useReadOnly } from './role';

const KEYS = ['courier_home_lat', 'courier_home_lng', 'home_route_nicks', 'home_route_max'] as const;

/**
 * Настройки → «По дороге домой»: дом курьера (точка), ники клиентов и лимит порций без ящика.
 * Если порций за день больше вместимости рейса, заказ такого клиента (≤ лимита порций) не занимает место в ящике, идёт последней точкой,
 * и маршрут заканчивается у дома курьера (км до дома — вместо возврата на кухню, по ним ЗП). Только при одном курьере.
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
      else setV({ home_route_max: '4', ...Object.fromEntries((data ?? []).map((r) => [r.key, r.value])) });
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
        Если порций за день больше «Порций за рейс», заказ клиента из списка (не больше лимита порций) едет без ящика: не занимает место в рейсе, ставится последней точкой, и маршрут
        заканчивается у дома курьера (км до дома считаются вместо возврата на кухню, по ним ЗП). Порций не больше вместимости — обычный маршрут. Только при одном курьере.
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
        <Label>Без ящика курьер берёт не больше, порций</Label>
        <input className={inputCls} disabled={readOnly} inputMode="numeric" value={v.home_route_max ?? ''} onChange={(e) => setV({ ...v, home_route_max: e.target.value.replace(/\D/g, '') })} />
      </div>
      <Err>{error}</Err>
      {msg && <div className="rounded-chip bg-success-bg px-3 py-2 text-sm font-bold text-success">{msg}</div>}
      {!readOnly && <Btn onClick={save} disabled={busy}>{busy ? 'Сохраняем…' : 'Сохранить'}</Btn>}
    </Card>
  );
}
