'use client';

import type { Session } from '@supabase/supabase-js';
import { useEffect, useState } from 'react';
import { adminDb } from '@/lib/admin/client';
import { RoleContext, type AdminRole } from './role';
import { callGate } from '@/lib/auth-gate';
import { TurnstileBox } from '@/components/ui/TurnstileWidget';
import { AdsTab } from './AdsTab';
import { CashTab } from './CashTab';
import { CourierTab } from './CourierTab';
import { MoneyTab } from './MoneyTab';
import { OrdersTab } from './OrdersTab';
import { SettingsTab } from './SettingsTab';
import { StockTab } from './StockTab';
import { SubscriptionsTab } from './SubscriptionsTab';
import { Btn, Err, inputCls } from './ui';

const TABS = [
  ['courier', 'Курьер', '🚚'],
  ['orders', 'Заказы', '📋'],
  ['subs', 'Подписки', '🔁'],
  // «Меню» скрыта с 22.12.2026 (код MenuTab.tsx оставлен; меню сайта правится SQL-ом). Вернуть: ['menu', 'Меню', '🍲'] + рендер ниже.
  ['stock', 'Склад', '📦'],
  ['cash', 'Касса', '🧾'],
  ['money', 'Деньги', '💰'],
  ['ads', 'Реклама', '📣'],
  ['settings', 'Настройки', '⚙️'],
] as const;
type Tab = (typeof TABS)[number][0];

const LOGIN_ERRORS: Record<string, string> = {
  invalid_credentials: 'Неверная почта или пароль',
  locked: 'Слишком много неудачных попыток. Подождите 15 минут.',
  captcha_failed: 'Не пройдена проверка «я не робот». Попробуйте ещё раз.',
  network: 'Нет связи с сервером. Проверьте интернет.',
};

/** Вход: почта + пароль через auth-gate (Turnstile, пауза 15 минут после 5 неудач, уведомление в Telegram при входе). */
function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!captcha) return setError(LOGIN_ERRORS.captcha_failed);
    setBusy(true);
    setError('');
    const r = await callGate({ action: 'signin', email: email.trim(), password, captcha });
    setResetKey((k) => k + 1);
    if (!r.ok || !r.session) {
      setBusy(false);
      return setError(r.ok ? 'Не удалось войти' : (LOGIN_ERRORS[r.code] ?? 'Не удалось войти. Попробуйте ещё раз.'));
    }
    const { error } = await adminDb.auth.setSession(r.session);
    setBusy(false);
    if (error) setError('Не удалось войти. Попробуйте ещё раз.');
  };

  return (
    <form onSubmit={submit} method="post" className="mx-auto flex min-h-screen w-full max-w-sm flex-col justify-center gap-3 px-5">
      <div className="mb-2 text-center font-serif text-[26px] font-bold text-accent">NiniFood · админка</div>
      <input className={inputCls} id="email" name="email" type="email" autoComplete="username" autoCapitalize="none" placeholder="Электронная почта" value={email} onChange={(e) => setEmail(e.target.value)} required />
      <input className={inputCls} id="password" name="password" type="password" autoComplete="current-password" placeholder="Пароль" value={password} onChange={(e) => setPassword(e.target.value)} required />
      <TurnstileBox language="ru-ru" onToken={setCaptcha} resetKey={resetKey} failedText="Не удалось загрузить проверку. Обновите страницу." />
      <Err>{error}</Err>
      <Btn type="submit" disabled={busy || !captcha}>{busy ? 'Входим…' : 'Войти'}</Btn>
    </form>
  );
}

export function AdminApp() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [role, setRole] = useState<AdminRole | null | undefined>(undefined);
  const [tab, setTab] = useState<Tab>(() => {
    const q = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('tab') : null;
    return TABS.some(([id]) => id === q) ? (q as Tab) : 'courier';
  });

  useEffect(() => {
    adminDb.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = adminDb.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    setRole(undefined);
    if (!session) return;
    adminDb.rpc('my_admin_role').then(({ data, error }) => setRole(!error && (data === 'admin' || data === 'viewer') ? data : null));
  }, [session?.user.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (session === undefined) return <div className="p-10 text-center text-ink-muted">Загрузка…</div>;
  if (!session) return <Login />;

  const signOut = () => adminDb.auth.signOut();

  if (role === undefined) return <div className="p-10 text-center text-ink-muted">Проверяем доступ…</div>;
  if (!role) {
    return (
      <div className="mx-auto flex min-h-screen max-w-sm flex-col items-center justify-center gap-4 px-5 text-center">
        <div className="font-serif text-[26px] font-semibold">Нет доступа</div>
        <div className="text-sm text-ink-2">Аккаунт {session.user.email} не входит в список администраторов.</div>
        <Btn kind="ghost" onClick={signOut}>Выйти</Btn>
      </div>
    );
  }

  return (
    <RoleContext.Provider value={role}>
    <div className="mx-auto flex min-h-screen w-full max-w-[640px] flex-col md:max-w-[900px] lg:ml-[220px] lg:w-[calc(100%-220px)] lg:max-w-none">
      <header className="flex items-center justify-between px-4 py-3 lg:px-8 lg:py-5">
        <div className="font-serif text-screen font-bold text-accent">
          NiniFood · админка
          {role === 'viewer' && <span className="ml-0 mt-1 inline-block whitespace-nowrap rounded-full bg-sand px-2.5 py-1 align-middle font-sans text-xs font-extrabold text-ink-2 sm:ml-2 sm:mt-0">👁 Только просмотр</span>}
        </div>
        <button onClick={signOut} className="text-sm font-bold text-ink-muted hover:underline">Выйти</button>
      </header>
      <main className="flex-1 px-4 pb-28 pt-1 lg:px-8 lg:pb-10">
        {tab === 'courier' && <CourierTab />}
        {tab === 'orders' && <OrdersTab adminEmail={session.user.email ?? session.user.id} />}
        {tab === 'subs' && <SubscriptionsTab adminEmail={session.user.email ?? session.user.id} />}
        {tab === 'stock' && <StockTab />}
        {tab === 'cash' && <CashTab />}
        {tab === 'money' && <MoneyTab />}
        {tab === 'ads' && <AdsTab />}
        {tab === 'settings' && <SettingsTab />}
      </main>
      <nav className="fixed bottom-0 left-0 right-0 z-40 border-t border-line bg-card lg:right-auto lg:top-0 lg:w-[220px] lg:border-r lg:border-t-0">
        <div className="mx-auto grid max-w-[640px] grid-cols-8 pb-[env(safe-area-inset-bottom)] md:max-w-[900px] lg:max-w-none lg:grid-cols-1 lg:content-start lg:gap-1 lg:p-3">
          {TABS.map(([id, label, icon]) => (
            <button key={id} onClick={() => setTab(id)} aria-current={tab === id} className={`flex flex-col items-center gap-0.5 py-2 text-[9px] font-extrabold min-[420px]:text-[10px] md:text-xs lg:flex-row lg:justify-start lg:gap-3 lg:rounded-md2 lg:px-4 lg:py-3 lg:text-[15px] ${tab === id ? 'text-accent lg:bg-accent-soft' : 'text-ink-muted lg:hover:bg-sand'}`}>
              <span className="text-[18px] leading-none">{icon}</span>
              {label}
            </button>
          ))}
        </div>
      </nav>
    </div>
    </RoleContext.Provider>
  );
}
