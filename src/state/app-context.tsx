'use client';

import { telegramNick } from '@/lib/telegram';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { BOOKABLE_DAYS, SUB_MIN_DAYS, SUB_WINDOW_DAYS } from '@/config/site';
import { fetchMenu, type Menu } from '@/data/menu';
import { useI18n, type Lang } from '@/i18n';
import { addDays, isSunday, todayISO, todayOrderable } from '@/lib/dates';
import { onceTotals, subTotals, type OrderType, type Totals } from '@/lib/pricing';
import { DEFAULT_SETTINGS, fetchSiteSettings, type SiteSettings } from '@/lib/site-settings';
import { compressToJpeg } from '@/lib/compress-image';
import { clearRequestId, diagnoseFailure, fingerprint, flushNetworkReports, reportNetworkError, requestIdFor } from '@/lib/order-request';
import type { PlaceInfo } from '@/lib/places';
import { OrderError, submitOrder } from '@/lib/submit-order';
import type { GateSession } from '@/lib/auth-gate';
import { customerDb, fetchProfile, signOutCustomer, type CustomerProfile } from '@/lib/customer-auth';
import { phoneDigits } from '@/lib/phone';
import { DRAFT_ID_RE, fetchDraft } from '@/lib/order-draft';
import { fetchRenewal, RENEWAL_RE } from '@/lib/renewal';
import { clearOrderState, loadOrderState, saveOrderState } from '@/lib/order-state';
import { clearMyDetails as clearMyDetailsStore, loadMyDetails, saveMyDetails, type MyDetails } from '@/lib/my-details';
import { captureSource, trackCheckoutOpen } from '@/lib/ad-source';

export type Screen = 'home' | 'order' | 'checkout' | 'payment' | 'thanks' | 'orders' | 'auth';
export type Payment = 'qr' | 'cash' | 'other';

export interface Contact {
  telegram: string;
  /** Только национальные цифры без +84 (до 9). */
  phone: string;
  address: string;
  hotel: string;
  comment: string;
}
const EMPTY_CONTACT: Contact = { telegram: '', phone: '', address: '', hotel: '', comment: '' };
/** Внутри Telegram (Mini App) поле Telegram заполняется ником пользователя; вне Telegram — пустое. */
const withTgNick = (c: Contact): Contact => (c.telegram ? c : { ...c, telegram: telegramNick() });

function prefillContact(c: Contact, cust: CustomerProfile): Contact {
  return {
    ...c,
    telegram: c.telegram || cust.telegram || '',
    phone: c.phone || (cust.phone ? phoneDigits(cust.phone) : ''),
    address: c.address || cust.address || '',
  };
}
const prefillPlace = (cust: CustomerProfile): PlaceInfo | null =>
  cust.placeId && cust.lat != null && cust.lng != null && cust.address ? { placeId: cust.placeId, text: cust.address, lat: cust.lat, lng: cust.lng } : null;

/** Данные с устройства (прошлый заказ) — в пустые поля; ник с устройства важнее ника из Telegram Mini App. */
function deviceContact(c: Contact, d: MyDetails, tgNick: string): Contact {
  return {
    telegram: d.telegram && (!c.telegram || c.telegram === tgNick) ? d.telegram : c.telegram,
    phone: c.phone || d.phone,
    address: c.address || d.address,
    hotel: c.hotel || d.hotel,
    comment: c.comment || d.comment,
  };
}

/** Новое оформление: устройство → профиль (только пустые поля) → ник из Telegram. */
function freshForm(d: MyDetails | null, cust: CustomerProfile | null): { contact: Contact; place: PlaceInfo | null; cutlery: boolean } {
  let contact = d ? deviceContact(EMPTY_CONTACT, d, '') : EMPTY_CONTACT;
  if (cust) contact = prefillContact(contact, cust);
  contact = withTgNick(contact);
  const place = d?.place && d.place.text === contact.address ? d.place : cust && contact.address === cust.address ? prefillPlace(cust) : null;
  return { contact, place, cutlery: d ? d.cutlery : cust ? cust.cutlery : false };
}

export interface PlacedOrder {
  orderId: string;
  type: OrderType;
  days: string[];
  portions: number;
  total: number;
  payment: Payment;
}

interface AppValue {
  screen: Screen;
  go: (s: Screen) => void;

  /** Вошёл по email (необязательно); null — гость. */
  customer: CustomerProfile | null;
  /** Персональная скидка клиента на обеды, % (0 — нет; только для показа — сервер считает сам по email из JWT). */
  discount: number;
  /** VIP (только для показа календаря; право на сегодняшний день проверяет send-order по JWT). */
  isVip: boolean;
  /** Сегодняшний день доступен для заказа: до 09:00 по Дананг-времени (или VIP). Дальше сегодня — серая ячейка. */
  todayOpen: boolean;
  /** Для заголовка Главной: сейчас до 09:00 (Дананг) и сегодня рабочий день (не Вс, не закрытый, не позже последнего дня). VIP не учитывается. */
  todayBeforeCutoff: boolean;
  /** Открыть экран входа/регистрации; после успеха или «назад» вернёмся на текущий экран. */
  openAuth: () => void;
  closeAuth: () => void;
  /** Сессия, выданная auth-gate: кладём в клиент и грузим профиль. */
  acceptSession: (s: GateSession) => Promise<void>;
  logout: () => Promise<void>;

  today: string | null;
  menu: Menu;
  menuLoaded: boolean;
  /** Цены и ссылка Telegram из settings (до загрузки — значения из config/site.ts). */
  settings: SiteSettings;
  /** Доступные для заказа дни: есть меню, не сегодня, не воскресенье. */
  availableDays: string[];
  /** Ближайшие BOOKABLE_DAYS дней: их видно в меню и можно выбрать в разовом заказе. */
  bookableDays: string[];
  nearestDay: string | null;
  /** Дни Пн–Сб ближайших 2 недель (кроме сегодня) — кандидаты для подписки, независимо от наличия меню. */
  subscriptionDays: string[];
  /** Минимум дней подписки: 5, а в конце срока доставки (до «последнего дня» осталось меньше) — сколько осталось. */
  subMinDays: number;

  orderType: OrderType;
  setOrderType: (t: OrderType) => void;
  /** Разовый заказ автоматически переключён на подписку (выбрано 5+ дней) — показываем подсказку. */
  autoSub: boolean;
  onceDays: string[];
  toggleOnceDay: (iso: string) => void;
  subDays: string[];
  toggleSubDay: (iso: string) => void;
  portions: number;
  setPortions: (n: number) => void;

  days: string[];
  total: number;
  /** Разбивка итога: обеды / доставка / всего. */
  sum: Totals;

  /** «Закрытые дни» в окне заказа (с завтра / с сегодня у VIP, кроме воскресений): в календарях стоят серыми и не выбираются. */
  closedInWindow: string[];
  startOnce: (iso: string) => void;
  startSub: () => void;

  contact: Contact;
  setContactField: (k: keyof Contact, v: string) => void;
  /** Выбранное в подсказках место (place_id + координаты); null — адрес введён вручную. */
  /** Токен Cloudflare Turnstile для текущей отправки (null — проверка не пройдена). */
  captcha: string | null;
  setCaptcha: (t: string | null) => void;
  /** Счётчик запросов нового токена Turnstile (виджет сбрасывается при каждом изменении). */
  captchaReset: number;
  /** На устройстве есть сохранённые «мои данные» (после прошлого заказа) — на оформлении видна ссылка «Очистить мои данные». */
  hasMyDetails: boolean;
  /** Удалить «мои данные» с устройства и очистить поля, которые из них подставлены. */
  clearMyDetails: () => void;
  /** Одноразовые приборы (по умолчанию выключено; у вошедшего — последнее значение из профиля). */
  cutlery: boolean;
  setCutlery: (v: boolean) => void;
  place: PlaceInfo | null;
  /** Подставляет выбранное место в поле адреса и запоминает координаты. */
  selectPlace: (p: PlaceInfo) => void;
  payment: Payment;
  setPayment: (p: Payment) => void;
  screenshot: File | null;
  setScreenshot: (f: File | null) => void;
  sending: boolean;
  /** Ключ i18n последней ошибки отправки (error.*) или null. */
  submitError: string | null;
  clearSubmitError: () => void;
  placeOrder: () => Promise<void>;
  placed: PlacedOrder | null;
  /** Ссылка «Продолжить на телефоне» (?d=) устарела или не найдена — показать уведомление. */
  draftStale: boolean;
  /** Продление подписки по ссылке (?r=КОД): код и маска телефона; phoneKept — телефон остаётся из прошлого заказа (полный номер подставит сервер). */
  renewal: { code: string; phoneHint: string | null } | null;
  phoneKept: boolean;
  setPhoneKept: (v: boolean) => void;
  dismissDraftStale: () => void;
  reset: () => void;
}

const AppContext = createContext<AppValue | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const { lang, confirmLang } = useI18n();
  const langRef = useRef({ lang, confirmLang });
  langRef.current = { lang, confirmLang };
  const draftIdRef = useRef<string | null>(null);
  const [draftStale, setDraftStale] = useState(false);
  const [renewal, setRenewal] = useState<{ code: string; phoneHint: string | null } | null>(null);
  const [phoneKept, setPhoneKept] = useState(false);
  const [screen, setScreen] = useState<Screen>('home');
  const [today, setToday] = useState<string | null>(null);
  const [cutoffOpen, setCutoffOpen] = useState(() => todayOrderable()); // до 09:00 (Дананг) сегодня можно заказать; проверяется раз в 30 с
  const [menu, setMenu] = useState<Menu>({});
  const [menuLoaded, setMenuLoaded] = useState(false);
  const [siteSettings, setSiteSettings] = useState<SiteSettings>(DEFAULT_SETTINGS);

  useEffect(() => {
    fetchSiteSettings().then(setSiteSettings);
  }, []);

  const [orderType, setOrderType] = useState<OrderType>('once');
  const [autoSub, setAutoSub] = useState(false);
  const [onceDaysRaw, setOnceDays] = useState<string[]>([]);
  const [subDaysRaw, setSubDays] = useState<string[] | null>(null);
  const [portions, setPortionsState] = useState(1);

  const [contact, setContact] = useState<Contact>(EMPTY_CONTACT);
  const [place, setPlace] = useState<PlaceInfo | null>(null);
  const contactRef = useRef(contact);
  contactRef.current = contact;
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [captchaReset, setCaptchaReset] = useState(0);
  const captchaRef = useRef<string | null>(null);
  const transportRef = useRef<'form' | 'json'>('form'); // после первого сетевого сбоя переходим на запасной JSON-канал
  captchaRef.current = captcha;
  const [cutlery, setCutlery] = useState(false);
  const [myDetails, setMyDetails] = useState<MyDetails | null>(null);
  const myDetailsRef = useRef<MyDetails | null>(null);
  myDetailsRef.current = myDetails;
  const [payment, setPayment] = useState<Payment>('qr');
  const [screenshot, setScreenshot] = useState<File | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [placed, setPlaced] = useState<PlacedOrder | null>(null);
  const [customer, setCustomer] = useState<CustomerProfile | null>(null);
  const [isVip, setIsVip] = useState(false);
  const [discount, setDiscount] = useState(0);
  const [authFrom, setAuthFrom] = useState<Screen>('home');

  const loadProfile = useCallback(async () => {
    try {
      const r = await fetchProfile();
      setCustomer(r?.profile ?? null);
      setIsVip(r?.vip ?? false);
      setDiscount(r?.discount ?? 0);
    } catch {
      setCustomer(null);
      setIsVip(false);
      setDiscount(0);
    }
  }, []);

  // Сессия клиента (если входил раньше) и её изменения (вход/выход/истечение).
  useEffect(() => {
    void loadProfile();
    const { data } = customerDb.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') {
        setCustomer(null);
        setIsVip(false);
        setDiscount(0);
      }
    });
    return () => data.subscription.unsubscribe();
  }, [loadProfile]);

  // Mini App: Telegram-ник из Telegram.WebApp.initDataUnsafe.user подставляется в оформление (клиент может изменить); вне Telegram ничего не происходит.
  useEffect(() => {
    const nick = telegramNick();
    if (nick) setContact((c) => (c.telegram ? c : { ...c, telegram: nick }));
  }, []);

  // Автозаполнение: Telegram, телефон и адрес из профиля — только в пустые поля.
  useEffect(() => {
    if (!customer) return;
    const typed = contactRef.current.address.trim();
    setContact((c) => prefillContact(c, customer));
    if (!myDetailsRef.current) setCutlery(customer.cutlery); // приборы с устройства важнее профиля
    // Координаты профиля подходят, только если адрес не вводили руками (или это тот же адрес).
    if (!typed || typed === customer.address) setPlace((pl) => pl ?? prefillPlace(customer));
  }, [customer]);

  const logout = useCallback(async () => {
    await signOutCustomer();
    setCustomer(null);
    setIsVip(false);
    setDiscount(0);
    const f = freshForm(myDetailsRef.current, null); // данные с устройства остаются
    setContact(f.contact);
    setPlace(f.place);
    setCutlery(f.cutlery);
    setScreen((s) => (s === 'orders' ? 'home' : s));
  }, []);

  // Рекламная ссылка (?s=код): источник в localStorage на 30 дней + визит в ad_visits. Адрес и остальные параметры не трогаем.
  useEffect(() => {
    captureSource();
  }, []);
  useEffect(() => {
    if (screen === 'checkout') trackCheckoutOpen(); // открыта форма заказа (раз за сессию на код)
  }, [screen]);

  // Незавершённое оформление (localStorage, моложе 2 часов): клиент уходил в банк/галерею, вкладку перезагрузили — возвращаем на тот же шаг. Ссылки ?d=, ?r= и #subscription приоритетнее.
  const [stateReady, setStateReady] = useState(false);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const snap = q.has('d') || q.has('r') || window.location.hash === '#subscription' ? null : loadOrderState();
    if (snap) {
      const firstDay = addDays(todayISO(), todayOrderable() ? 0 : 1); // до 09:00 сегодня ещё можно
      const keep = (xs: string[]) => xs.filter((x) => x >= firstDay && !isSunday(x)); // прошедшие дни убираем
      const once = keep(snap.onceDays);
      const sub = snap.subDays ? keep(snap.subDays) : null;
      const daysOk = snap.orderType === 'sub' ? (sub ?? []).length >= SUB_MIN_DAYS || sub === null : once.length >= 1;
      setOrderType(snap.orderType);
      setAutoSub(snap.autoSub);
      setOnceDays(once);
      setSubDays(sub && sub.length >= SUB_MIN_DAYS ? sub : null);
      setPortionsState(Math.max(1, Math.round(snap.portions)));
      setContact({ ...EMPTY_CONTACT, ...snap.contact });
      setPlace(snap.place && typeof snap.place.lat === 'number' && typeof snap.place.lng === 'number' ? snap.place : null);
      setCutlery(snap.cutlery === true);
      setPayment(snap.payment);
      setRenewal(snap.renewal);
      setPhoneKept(snap.phoneKept === true);
      draftIdRef.current = snap.draftId && DRAFT_ID_RE.test(snap.draftId) ? snap.draftId : null;
      // дней не осталось — только выбор дней, дальше по шагам
      setScreen(daysOk ? snap.screen : 'order');
    }
    const mine = loadMyDetails();
    setMyDetails(mine);
    myDetailsRef.current = mine;
    // Данные прошлого заказа с этого устройства — в пустые поля (незавершённое оформление и ссылки ?d=/?r= важнее).
    if (mine && !snap && !q.has('d') && !q.has('r')) {
      const nick = telegramNick();
      setContact((c) => deviceContact(c, mine, nick));
      setPlace((pl) => pl ?? mine.place);
      setCutlery(mine.cutlery);
    }
    setStateReady(true);
  }, []);

  // Ссылка «Продолжить на телефоне»: ?d=ID → черновик → заполняем заказ и открываем экран оплаты.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('d');
    if (id === null) return;
    const clean = () => {
      const u = new URL(window.location.href);
      u.searchParams.delete('d');
      window.history.replaceState(null, '', u.pathname + u.search + u.hash);
    };
    const stale = () => {
      setDraftStale(true);
      clean();
    };
    if (!DRAFT_ID_RE.test(id)) return stale();
    void fetchDraft(id).then((d) => {
      const firstDay = addDays(todayISO(), todayOrderable() ? 0 : 1);
      const days = d ? d.days.filter((x) => x >= firstDay && !isSunday(x)) : [];
      if (!d || days.length < (d.type === 'subscription' ? SUB_MIN_DAYS : 1)) return stale();
      draftIdRef.current = id;
      if (d.type === 'subscription') {
        setOrderType('sub');
        setSubDays(days);
      } else {
        setOrderType('once');
        setOnceDays(days);
      }
      setPortionsState(d.portions);
      setContact({ telegram: d.telegram, phone: phoneDigits(d.phone), address: d.address, hotel: d.hotel, comment: d.comment });
      setPlace(d.place_id && d.lat != null && d.lng != null ? { placeId: d.place_id, text: d.address, lat: d.lat, lng: d.lng } : null);
      setPayment(d.payment);
      setCutlery(d.cutlery === true);
      // Язык клиента с компьютера — только если на телефоне язык ещё не выбирали.
      if (d.lang && ['ua', 'ru', 'en', 'vi'].includes(d.lang) && !localStorage.getItem('ninifood.lang')) langRef.current.confirmLang((d.lang === 'vi' ? 'en' : d.lang) as Lang);
      setScreen(d.payment === 'cash' ? 'checkout' : 'payment');
      clean();
    });
  }, []);

  // Ссылка продления подписки: ?r=КОД → данные последнего заказа клиента с сервера → оформление «Подписка» (дни — ближайшие 5 рабочих, можно поменять).
  // Неверный/просроченный/использованный код — обычный пустой сайт без ошибок.
  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get('r');
    if (code === null) return;
    const u = new URL(window.location.href);
    u.searchParams.delete('r');
    window.history.replaceState(null, '', u.pathname + u.search + u.hash);
    if (!RENEWAL_RE.test(code)) return;
    void fetchRenewal(code).then((d) => {
      if (!d) return;
      setOrderType('sub');
      setSubDays(null); // по умолчанию — ближайшие 5 рабочих дней
      setPortionsState(Math.max(1, d.portions));
      setContact({ telegram: d.telegram, phone: '', address: d.address, hotel: d.hotel, comment: d.comment });
      setPlace(d.place_id && d.lat != null && d.lng != null ? { placeId: d.place_id, text: d.address, lat: d.lat, lng: d.lng } : null);
      setCutlery(d.cutlery === true);
      setRenewal({ code, phoneHint: d.phone_hint });
      setPhoneKept(!!d.phone_hint);
      if (d.lang && ['ua', 'ru', 'en', 'vi'].includes(d.lang) && !localStorage.getItem('ninifood.lang')) langRef.current.confirmLang((d.lang === 'vi' ? 'en' : d.lang) as Lang);
      setScreen('order');
    });
  }, []);

  // Сегодняшняя дата по Дананг-времени; пересчитывается, если вкладку оставили открытой на ночь.
  useEffect(() => {
    const sync = () => setToday((prev) => {
      const next = todayISO();
      return prev === next ? prev : next;
    });
    const syncCutoff = () => setCutoffOpen(todayOrderable());
    const tick = () => { sync(); syncCutoff(); };
    tick();
    document.addEventListener('visibilitychange', tick);
    const id = window.setInterval(tick, 30_000);
    return () => {
      document.removeEventListener('visibilitychange', tick);
      window.clearInterval(id);
    };
  }, []);

  useEffect(() => {
    if (!today) return;
    let cancelled = false;
    fetchMenu(today).then((m) => {
      if (cancelled) return;
      setMenu(m);
      setMenuLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [today]);

  // Доступные дни — по календарю (не сегодня, не воскресенье), независимо от наличия меню.
  const lastDay = siteSettings.lastDeliveryDate; // «Последний день доставки» (админка → Настройки): дни позже не показываем
  const todayOpen = isVip || cutoffOpen; // сегодня доступно: VIP всегда, остальные — до 09:00 по Дананг-времени
  const closedKey = siteSettings.closedDays.join(',');
  const closed = useMemo(() => new Set(closedKey ? closedKey.split(',') : []), [closedKey]); // «Закрытые дни»
  const closedInWindow = useMemo(() => {
    if (!today) return [];
    const from = addDays(today, todayOpen ? 0 : 1);
    const to = addDays(from, SUB_WINDOW_DAYS - 1);
    return [...closed].filter((d) => d >= from && d <= to && !isSunday(d) && (!lastDay || d <= lastDay)).sort();
  }, [today, todayOpen, closed, lastDay]);
  const todayBeforeCutoff = !!today && cutoffOpen && !isSunday(today) && !closed.has(today) && (!lastDay || today <= lastDay);
  const availableDays = useMemo(
    () =>
      today
        ? Array.from({ length: SUB_WINDOW_DAYS }, (_, i) => addDays(today, i + (todayOpen ? 0 : 1))).filter((d) => !isSunday(d) && !closed.has(d) && (!lastDay || d <= lastDay))
        : [],
    [today, todayOpen, lastDay, closed],
  );
  const bookableDays = useMemo(() => availableDays.slice(0, BOOKABLE_DAYS), [availableDays]);
  const nearestDay = availableDays[0] ?? null;

  const availableSet = useMemo(() => new Set(availableDays), [availableDays]);
  const bookableSet = useMemo(() => new Set(bookableDays), [bookableDays]);
  const subscriptionDays = useMemo(
    () =>
      today
        ? Array.from({ length: SUB_WINDOW_DAYS }, (_, i) => addDays(today, i + (todayOpen ? 0 : 1))).filter((d) => !isSunday(d) && !closed.has(d) && (!lastDay || d <= lastDay))
        : [],
    [today, todayOpen, lastDay, closed],
  );
  // Подписка — от 5 дней, но если до последнего дня доставки осталось меньше — достаточно оставшихся (минимум 1).
  const subMinDays = Math.max(1, Math.min(SUB_MIN_DAYS, subscriptionDays.length));
  const subscriptionSet = useMemo(() => new Set(subscriptionDays), [subscriptionDays]);

  const onceDays = useMemo(() => onceDaysRaw.filter((d) => bookableSet.has(d)).sort(), [onceDaysRaw, bookableSet]);
  const subDays = useMemo(
    () => (subDaysRaw ? subDaysRaw.filter((d) => subscriptionSet.has(d)) : subscriptionDays.slice(0, subMinDays)).sort(),
    [subDaysRaw, subscriptionSet, subscriptionDays, subMinDays],
  );

  const days = orderType === 'once' ? onceDays : subDays;
  const sum: Totals =
    orderType === 'once'
      ? onceTotals(onceDays.length, portions, siteSettings.priceSingle, siteSettings.deliverySingle, discount)
      : subTotals(subDays.length, portions, siteSettings.priceSub, SUB_MIN_DAYS, siteSettings.deliverySingle, discount);
  const { total } = sum;

  // 5+ дней разовым заказом → сразу подписка (выбранные дни сохраняются).
  const toggleOnceDay = useCallback(
    (iso: string) => {
      const next = onceDays.includes(iso) ? onceDays.filter((d) => d !== iso) : [...onceDays, iso].sort();
      setOnceDays(next);
      if (next.length >= SUB_MIN_DAYS) {
        setSubDays(next);
        setOrderType('sub');
        setAutoSub(true);
      }
    },
    [onceDays],
  );

  // Автоподписка: если дней стало меньше 5 — обратно на разовый заказ с теми же днями.
  const toggleSubDay = useCallback(
    (iso: string) => {
      const next = subDays.includes(iso) ? subDays.filter((d) => d !== iso) : [...subDays, iso];
      if (autoSub && next.length < SUB_MIN_DAYS) {
        setOnceDays(next);
        setSubDays(null);
        setOrderType('once');
        setAutoSub(false);
        return;
      }
      setSubDays(next);
    },
    [subDays, autoSub],
  );

  // Сохранение оформления при каждом изменении (после восстановления). Вернулись на главную — незавершённого оформления нет.
  useEffect(() => {
    if (!stateReady || placed) return;
    if (screen === 'home') return clearOrderState();
    if (screen !== 'order' && screen !== 'checkout' && screen !== 'payment') return;
    saveOrderState({ screen, orderType, autoSub, onceDays: onceDaysRaw, subDays: subDaysRaw, portions, contact, place, cutlery, payment, renewal, phoneKept, draftId: draftIdRef.current });
  }, [stateReady, placed, screen, orderType, autoSub, onceDaysRaw, subDaysRaw, portions, contact, place, cutlery, payment, renewal, phoneKept]);

  const go = useCallback((s: Screen) => {
    setScreen(s);
    window.scrollTo(0, 0);
  }, []);

  const openAuth = useCallback(() => {
    setScreen((cur) => {
      if (cur !== 'auth') setAuthFrom(cur);
      return 'auth';
    });
    window.scrollTo(0, 0);
  }, []);
  const closeAuth = useCallback(() => go(authFrom), [go, authFrom]);
  const acceptSession = useCallback(
    async (sess: GateSession) => {
      const { error } = await customerDb.auth.setSession(sess);
      if (error) throw error;
      await loadProfile();
      go(authFrom);
    },
    [loadProfile, go, authFrom],
  );

  const startOnce = useCallback(
    (iso: string) => {
      if (siteSettings.ordersPaused) return; // приём заказов выключен
      setAutoSub(false);
      setOrderType('once');
      setOnceDays([iso]);
      go('order');
    },
    [go, siteSettings.ordersPaused],
  );

  const startSub = useCallback(() => {
    if (siteSettings.ordersPaused) return;
    setAutoSub(false);
    setOrderType('sub');
    go('order');
  }, [go, siteSettings.ordersPaused]);

  // Приём заказов выключен: с экранов оформления (в т.ч. из ссылки продления или восстановленного черновика) возвращаем на главную
  useEffect(() => {
    if (siteSettings.ordersPaused) setScreen((s) => (s === 'order' || s === 'checkout' || s === 'payment' ? 'home' : s));
  }, [siteSettings.ordersPaused]);

  // Ссылка …/#subscription (напоминание о продлении): сразу экран заказа с типом «Подписка». Ссылки ?r= (продление по коду) и ?d= (черновик) имеют свой разбор и приоритет.
  useEffect(() => {
    if (window.location.hash !== '#subscription') return;
    const q = new URLSearchParams(window.location.search);
    if (q.has('r') || q.has('d')) return;
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    startSub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const reset = useCallback(() => {
    setAutoSub(false);
    setOrderType('once');
    setOnceDays([]);
    setSubDays(null);
    setPortionsState(1);
    const f = freshForm(myDetailsRef.current, customer);
    setContact(f.contact);
    setPlace(f.place);
    setCutlery(f.cutlery);
    setPayment('qr');
    setScreenshot(null);
    setSubmitError(null);
    setPlaced(null);
    draftIdRef.current = null;
    clearOrderState();
    setRenewal(null);
    setPhoneKept(false);
    go('home');
  }, [go, customer]);

  /** Новый токен Turnstile (токен одноразовый): сбрасываем виджет и ждём новый до 25 с; не пришёл — null (сервер ответит captcha_failed, если заказа ещё нет). */
  const refreshCaptcha = useCallback(async (): Promise<string | null> => {
    captchaRef.current = null;
    setCaptcha(null);
    setCaptchaReset((k) => k + 1);
    for (let i = 0; i < 100; i++) {
      await new Promise((r) => setTimeout(r, 250));
      if (captchaRef.current) return captchaRef.current;
    }
    return null;
  }, []);

  useEffect(() => {
    void flushNetworkReports(); // отчёты о сбоях, которые не ушли при отсутствии сети
  }, []);

  const placeOrder = useCallback(async () => {
    setSending(true);
    setSubmitError(null);
    try {
      const shot = payment !== 'cash' && screenshot ? await compressToJpeg(screenshot) : null;
      const accessToken = customer ? (await customerDb.auth.getSession()).data.session?.access_token ?? null : null;
      // Ключ запроса: одинаков для всех попыток этого заказа (и для «Попробовать ещё раз»), пока состав заказа не изменился.
      const requestId = requestIdFor(fingerprint({ orderType, days, portions, payment, contact, place: place?.placeId ?? null, cutlery, shot: shot ? [shot.name, shot.size] : null, renewal: renewal?.code ?? null }));
      const MAX_ATTEMPTS = 3;
      let token = captcha;
      let orderNumber = '';
      for (let attempt = 1; ; attempt++) {
        try {
          ({ orderNumber } = await submitOrder({
            type: orderType,
            days,
            portions,
            payment,
            contact,
            place,
            captcha: token,
            cutlery,
            screenshot: shot,
            lang,
            accessToken,
            draftId: draftIdRef.current,
            renewalCode: renewal?.code ?? null,
            keepPhone: phoneKept,
            requestId,
            transport: transportRef.current,
          }));
          break;
        } catch (e) {
          if (!(e instanceof OrderError) || e.code !== 'network') throw e;
          const used = transportRef.current;
          transportRef.current = 'json'; // следующая попытка (и «Попробовать ещё раз») — запасным каналом без multipart
          const diag = await diagnoseFailure(requestId, shot);
          void reportNetworkError({ request_id: requestId, attempt, kind: e.detail?.kind ?? 'network', elapsed_ms: e.detail?.elapsedMs ?? 0, screenshot_bytes: shot?.size ?? 0, total, lang, err: `${e.detail?.err ?? 'network'} | tr=${used} ${diag}` });
          if (attempt >= MAX_ATTEMPTS) throw e;
          await new Promise((r) => setTimeout(r, 2000 * attempt)); // пауза 2 с, 4 с
          token = await refreshCaptcha(); // свежий Turnstile на каждую повторную попытку
        }
      }
      draftIdRef.current = null;
      clearRequestId();
      clearOrderState();
      // Запоминаем данные заказа на этом устройстве (180 дней) для следующего заказа. Телефон под маской продления не знаем — оставляем прежний.
      const prev = myDetailsRef.current;
      const phone = /^\d{9}$/.test(contact.phone) ? contact.phone : prev?.phone ?? '';
      const address = contact.address.trim();
      const mine: MyDetails = {
        telegram: contact.telegram.trim(),
        phone,
        address,
        hotel: contact.hotel.trim(),
        comment: contact.comment.trim(),
        place: place && place.text.trim() === address ? { ...place, text: address } : null,
        cutlery,
      };
      saveMyDetails(mine);
      setMyDetails(mine);
      setPlaced({ orderId: orderNumber, type: orderType, days, portions, total, payment });
      go('thanks');
      if (customer) void loadProfile(); // сервер сохранил телефон и адрес
    } catch (e) {
      const code = e instanceof OrderError ? e.code : 'generic';
      setSubmitError(`error.${['orders_paused', 'bad_days', 'bad_portions', 'telegram_required', 'phone_invalid', 'captcha_failed', 'rate_limited', 'address_required', 'screenshot_required', 'screenshot_type', 'screenshot_size', 'network'].includes(code) ? code : 'generic'}`);
    } finally {
      setSending(false);
    }
  }, [orderType, days, portions, total, payment, contact, place, captcha, cutlery, screenshot, lang, go, customer, loadProfile, renewal, phoneKept, refreshCaptcha]);

  const value: AppValue = {
    screen,
    go,
    customer,
    isVip,
    todayOpen,
    todayBeforeCutoff,
    discount,
    openAuth,
    closeAuth,
    acceptSession,
    logout,
    today,
    menu,
    menuLoaded,
    settings: siteSettings,
    availableDays,
    subMinDays,
    bookableDays,
    nearestDay,
    subscriptionDays,
    orderType,
    setOrderType: (t: OrderType) => {
      setAutoSub(false);
      setOrderType(t);
    },
    autoSub,
    onceDays,
    toggleOnceDay,
    subDays,
    toggleSubDay,
    portions,
    setPortions: (n) => setPortionsState(Math.max(1, n)),
    days,
    total,
    sum,
    closedInWindow,
    startOnce,
    startSub,
    contact,
    setContactField: (k, v) => {
      setContact((c) => ({ ...c, [k]: v }));
      // Адрес изменён руками после выбора — координаты больше не относятся к тексту.
      if (k === 'address') setPlace((pl) => (pl && pl.text !== v ? null : pl));
    },
    place,
    hasMyDetails: !!myDetails,
    clearMyDetails: () => {
      const d = myDetailsRef.current;
      clearMyDetailsStore();
      setMyDetails(null);
      myDetailsRef.current = null;
      if (!d) return;
      // Очищаем только то, что ещё совпадает с сохранённым (своё, введённое заново, не трогаем).
      setContact((c) => ({
        telegram: c.telegram === d.telegram ? telegramNick() : c.telegram, // в Mini App вернётся ник из Telegram
        phone: c.phone === d.phone ? '' : c.phone,
        address: c.address === d.address ? '' : c.address,
        hotel: c.hotel === d.hotel ? '' : c.hotel,
        comment: c.comment === d.comment ? '' : c.comment,
      }));
      setPlace((pl) => (pl && d.place && pl.placeId === d.place.placeId && pl.text === d.place.text ? null : pl));
      if (d.cutlery) setCutlery(false);
    },
    cutlery,
    setCutlery,
    captcha,
    setCaptcha,
    captchaReset,
    selectPlace: (pl) => {
      setContact((c) => ({ ...c, address: pl.text }));
      setPlace(pl);
    },
    payment,
    setPayment,
    screenshot,
    setScreenshot,
    sending,
    submitError,
    clearSubmitError: () => setSubmitError(null),
    placeOrder,
    placed,
    draftStale,
    renewal,
    phoneKept,
    setPhoneKept,
    dismissDraftStale: () => setDraftStale(false),
    reset,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp outside AppProvider');
  return ctx;
}

