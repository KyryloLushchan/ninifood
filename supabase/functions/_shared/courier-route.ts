// Маршрут дня в группе курьера («NiniFood Courier», секрет COURIER_CHAT_ID): заголовки рейсов со ссылками и каждая точка — отдельным сообщением с кнопкой «✅ Доставлено».
// Тот же план, что у ночного отчёта (`planDay` по данным `day-plan.ts`). Кнопка курьера пишет только отметку (order_days.courier_marked_at) — статус заказа меняет админ.
// Сообщения без цен и сумм заказа; «Взять наличными» — сумма к получению у курьера. Язык русский.
import { nowDanang, syncFrozen, todayISO as todayISOLocal } from './dates.ts';
import { cashDue, handle, hrefAmp, kmText, mergeSameClient, taxiLine, paidLine, portions, tripLinks, type ReportDelivery } from './courier-report.ts';
import { loadDayPlan, loadDayRows } from './day-plan.ts';
import { fillMissing, translateNote, trSrc } from './translate.ts';
import { mapUrl, money, phoneText } from './order-text.ts';
import { labelRu } from './dates.ts';
import { ETA_CHOICES, VI, clFor, clOf, getBtns, labelVi, loadCL, type CL } from './courier-i18n.ts';
import { hhmm, planDay, type DayPlan } from './trips.ts';
import { esc, tg } from './telegram.ts';
import { errMsg } from './redact.ts';
import { PHOTO_BUCKET, findNote, normNick, normPhone, notesFor, removePhoto, type Who } from './courier-notes.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Время Дананга «ЧЧ:ММ». */
export const nowHM = () => nowDanang().slice(-5);

export interface StopMsg {
  /** Сортированные id order_days точки (ключ сообщения) и тело без номера и времени (по нему видим, что точка изменилась). */
  key: string;
  body: string;
  head: string;
  eta: number;
  dayIds: number[];
  label: string;
  title: string;
  /** Язык заказа и ник клиента в Telegram (null — ника нет: кнопки сообщений клиенту не показываем). */
  lang: string;
  nick: string | null;
  /** Клиент и точка (для постоянного комментария) и сохранённый комментарий/фото клиента. */
  ident?: Who;
  cnote?: { note: string | null; note_vi: string | null; photo_url: string | null };
  /** «Такси»: без кнопок курьера (он эту доставку не везёт). */
  plain?: boolean;
}
/** Метка сообщения «Такси» в courier_route_msgs.label. */
export const TAXI_LABEL = '🚕';
export interface TripMsg {
  no: number;
  text: string;
  stops: StopMsg[];
}
export interface RoutePlan {
  header: string;
  trips: TripMsg[];
  /** Доставки без координат — в маршрут не входят, но курьеру показываются. */
  noPoint: StopMsg[];
  /** Заказы с флагом «Такси» — отдельные сообщения без кнопок в конце. */
  taxi: StopMsg[];
}

/** Telegram-ник клиента (без @ и t.me/); null — это не ник (телефон, пусто и т.п.). */
export function nickOf(raw: string): string | null {
  const h = raw.trim().replace(/^https?:\/\/(www\.)?t\.me\//i, '').replace(/^t\.me\//i, '').replace(/^@/, '');
  return /^[A-Za-z0-9_]{4,32}$/.test(h) ? h : null;
}
type L = 'ru' | 'ua' | 'en';
const ln = (l?: string | null): L => (l === 'ua' || l === 'en' ? l : l === 'vi' ? 'en' : 'ru');
/**
 * Тексты клиенту (на языке заказа, нет языка — RU): «Через сколько буду» — шаблон с пустым местом для минут (курьер вписывает сам, пять пробелов «через     мин»);
 * «Заказ прибыл» — всегда полный текст с приветствием.
 */
const ETA_TXT: Record<L, (n: number) => string> = {
  ru: (n) => `Добрый день! 👋 Курьер NiniFood будет у вас через ${n} мин 🛵💨`,
  ua: (n) => `Добрий день! 👋 Кур'єр NiniFood буде у вас через ${n} хв 🛵💨`,
  en: (n) => `Good afternoon! 👋 Your NiniFood courier will be there in ${n} min 🛵💨`,
};
const ARRIVED_FULL: Record<L, string> = {
  ru: 'Добрый день! 👋 Ваш заказ прибыл 🛵🍲 NiniFood желает вам приятного аппетита! 😋💛',
  ua: 'Добрий день! 👋 Ваше замовлення прибуло 🛵🍲 NiniFood бажає вам смачного! 😋💛',
  en: 'Good afternoon! 👋 Your order has arrived 🛵🍲 NiniFood wishes you a delicious meal! 😋💛',
};
/** «Через сколько буду»: число минут стоит перед словом «мин/хв/min» (курьер выбирает минуты кнопкой). */
const HERE_TXT: Record<L, string> = {
  ru: '🛵 I am here 🇻🇳',
  ua: '🛵 I am here 🇻🇳',
  en: '🛵 I am here 🇻🇳',
};
/** «📷 Фото»: подпись под фото (курьер прикрепляет фото в чате с клиентом), одинаковая для всех языков. */
export const PHOTO_TXT = 'Cảm ơn 🇻🇳';
/** «Курьер на месте» — текст клиенту на языке заказа. */
export const hereText = (lang: string | null | undefined) => HERE_TXT[ln(lang)];
export const etaText = (lang: string | null | undefined, minutes: number) => ETA_TXT[ln(lang)](minutes);
export const arrivedText = (lang: string | null | undefined) => ARRIVED_FULL[ln(lang)];
/** Ссылка в личный чат с клиентом с готовым текстом в поле ввода (документированный формат t.me/<username>?text=…). */
export const chatUrl = (nick: string, text: string) => `https://t.me/${nick}?text=${encodeURIComponent(text)}`;

const norm = (d: ReportDelivery): ReportDelivery => ({ ...d, status: d.status === 'new' ? 'new' : 'confirmed' }); // «доставлено» — состояние кнопки курьера/админа, в тексте не участвует

/** Текст одной точки (без номера и времени — они добавляются отдельно). */
/** body — полный текст точки; sigBody — тот же без строки оплаты (её смена при «Доставлено» не считается изменением точки, текст правится тихо). */
function stopBodyRu(d: ReportDelivery): { head: string; headShown: string; body: string; sigBody: string; first?: string } {
  const due = cashDue(d);
  const addr = esc(d.address);
  const url = mapUrl(d.lat, d.lng, d.place_id);
  const lines: string[] = [];
  if (d.status === 'new') lines.push('⏳ <b>Не подтверждён</b>');
  lines.push(`📍 ${url ? `<a href="${hrefAmp(url)}">${addr}</a>` : addr}`);
  const comment = d.comment && !/^[\s\-–—.]*$/.test(d.comment) ? d.comment : null; // «-» и пустые комментарии не показываем
  const extra = [d.hotel ? `🏨 ${esc(d.hotel)}` : '', comment ? `💬 ${esc(comment.length > 300 ? `${comment.slice(0, 297)}…` : comment)}` : ''].filter(Boolean);
  if (extra.length) lines.push(extra.join(' · '));
  if (d.phone) lines.push(`📞 ${esc(phoneText(d.phone))}`);
  if (!nickOf(d.telegram)) lines.push('⚠️ нет Telegram — позвонить');
  lines.push(`🍽 ${portions(d.qty)}${d.cutlery ? ' · 🍴 приборы: да' : ''}`);
  const sigBody = lines.join('\n');
  for (const n of d.kitchenNotes ?? []) lines.push(`📝 ${esc(n)}`); // заметка кухне на этот день; в подпись точки не входит (новая заметка правит текст тихо)
  lines.push(paidLine(d, due, money));
  return { head: `${esc(handle(d.telegram))} · ${esc(d.order_number)}`, headShown: `${esc(d.order_number)} · ${esc(handle(d.telegram))}`, body: lines.join('\n'), sigBody };
}

/** Адрес для курьера-вьетнамца: «Вьетнам» → «Việt Nam». */
const viAddr = (a: string) => a.replace(/Вьетнам/g, 'Việt Nam');

/** Вьетнамский вариант точки: первой строкой — порции жирным; «🛑 Thu tiền mặt» (наличные) и «🟡 Dụng cụ ăn» (приборы). Подпись `sigBody`/`head` — прежняя (русская): смена языка точку «изменённой» не делает. */
function stopBodyVi(d: ReportDelivery): { head: string; headShown: string; body: string; sigBody: string; first: string } {
  const ru = stopBodyRu(d);
  const due = cashDue(d);
  const addr = esc(viAddr(d.address));
  const url = mapUrl(d.lat, d.lng, d.place_id);
  const lines: string[] = [];
  if (d.status === 'new') lines.push(`⏳ <b>${VI.notConfirmed}</b>`);
  lines.push(`📍 ${url ? `<a href="${hrefAmp(url)}">${addr}</a>` : addr}`);
  const cm = d.commentVi ?? d.comment;
  const comment = cm && !/^[\s\-–—.]*$/.test(cm) ? cm : null;
  const extra = [(d.hotelVi ?? d.hotel) ? `🏨 ${esc((d.hotelVi ?? d.hotel)!)}` : '', comment ? `💬 ${esc(comment.length > 300 ? `${comment.slice(0, 297)}…` : comment)}` : ''].filter(Boolean);
  if (extra.length) lines.push(extra.join(' · '));
  if (d.phone) lines.push(`📞 ${esc(phoneText(d.phone))}`);
  if (!nickOf(d.telegram)) lines.push(`⚠️ ${VI.noTelegram}`);
  if (d.cutlery) lines.push(`🟡 <b>${VI.cutlery(d.cutleryCount ?? 1)}</b>`); // приборы только если клиент выбрал; N — число заказов точки с приборами (как «🍴 Приборов» у кухни)
  for (const n of d.kitchenNotes ?? []) lines.push(`📝 ${esc(n)}`);
  lines.push(due ? `🛑 <b>${VI.cash(money(due))}</b>${d.cashSince ? VI.unpaidSince(`${d.cashSince.slice(8, 10)}.${d.cashSince.slice(5, 7)}`) : ''}` : `✅ ${VI.paid}`);
  return { head: ru.head, headShown: ru.headShown, body: lines.join('\n'), sigBody: ru.sigBody, first: `<b>${VI.portions(d.qty)}</b>` };
}
const stopBody = (d: ReportDelivery, cl: CL) => (cl === 'vi' ? stopBodyVi(d) : stopBodyRu(d));

/** Точка начинается с номера жирным: «<b>4</b> · NF-1144 · @ник» (подпись точки `head` для сверки остаётся прежней). vi: первой строкой — порции жирным. */
const fullText = (label: string, s: { headShown: string; body: string; first?: string }, eta: number | null) => `${s.first ? `${s.first}\n` : ''}<b>${label}</b> · ${s.headShown}\n${s.body}${eta != null ? `\n🕒 ≈ ${hhmm(eta)}` : ''}`;

/** Ссылки Google Maps рейса (вьетнамский вариант `tripLinks`). Рейсы всегда замкнуты: бếp → … → bếp. */
const tripLinksVi = (t: Parameters<typeof tripLinks>[0]) =>
  `🗺 ${t.links.length === 1 ? `<a href="${hrefAmp(t.links[0])}">${VI.openMaps}</a>` : t.links.map((u, i) => `<a href="${hrefAmp(u)}">${VI.part(i + 1, t.links.length)}</a>`).join(' · ')} (${VI.kitchenRoundTrip})`;
/** Такси для курьера на вьетнамском. */
const taxiLineVi = (d: ReportDelivery) => {
  const url = mapUrl(d.lat, d.lng, d.place_id);
  const addr = esc(viAddr(d.address));
  const due = cashDue(d);
  return [
    `🚕 <b>${VI.taxi}:</b> ${esc(handle(d.telegram))}`,
    url ? `<a href="${hrefAmp(url)}">${addr}</a>` : addr,
    VI.suat(d.qty),
    d.status === 'delivered' ? `✅ ${VI.delivered}` : due ? `🛑 <b>${VI.cash(money(due))}</b>${d.cashSince ? VI.unpaidSince(`${d.cashSince.slice(8, 10)}.${d.cashSince.slice(5, 7)}`) : ''}` : `✅ ${VI.paid}`,
    ...(d.phone ? [`📞 ${esc(phoneText(d.phone))}`] : []),
  ].join(' · ');
};

const whoOf = (d: ReportDelivery): Who => ({ nick: normNick(d.telegram), phone: normPhone(d.phone), lat: d.lat ?? null, lng: d.lng ?? null });
const stopExtra = (d: ReportDelivery) => ({ ident: whoOf(d), cnote: d.cNote || d.cPhoto ? { note: d.cNote ?? null, note_vi: d.cNoteVi ?? null, photo_url: d.cPhoto ?? null } : undefined });

/** Весь маршрут дня в виде набора сообщений. null — нет координат кухни. */
export function buildRoutePlan(date: string, plan: DayPlan<ReportDelivery>, couriers: 1 | 2, cl: CL = 'ru'): RoutePlan {
  const trips: TripMsg[] = [];
  let tripNo = 0;
  let stopNo = 0;
  plan.couriers.forEach((cr, ci) => {
    cr.trips.forEach((t, ti) => {
      tripNo++;
      const stops: StopMsg[] = [];
      t.stops.forEach((ts) => {
        stopNo++;
        const list = mergeSameClient(ts.stop.items.map(norm));
        list.forEach((d, k) => {
          const label = list.length > 1 ? `${stopNo}.${k + 1}` : String(stopNo);
          const sb = stopBody(d, cl);
          const dayIds = [...(d.dayIds ?? [])].sort((a, b) => a - b);
          stops.push({ key: dayIds.join(','), body: sb.sigBody + '|' + sb.head, head: sb.head, eta: ts.arriveMin, dayIds, label, title: fullText(label, sb, ts.arriveMin), lang: ln(d.lang), nick: nickOf(d.telegram), ...stopExtra(d) });
        });
      });
      const prefix = plan.couriers.length > 1 ? (cl === 'vi' ? `🛵 ${VI.courierN(ci + 1)} · ` : `🛵 Курьер ${ci + 1} · `) : '';
      trips.push({
        no: tripNo,
        text:
          cl === 'vi'
            ? `${prefix}🚚 <b>${VI.tripWord} ${ti + 1}</b> — ${VI.suat(t.portions)} · ${kmText(t.km).replace('км', 'km')} · ${hhmm(t.startMin)}–${hhmm(t.endMin)}${t.overCapacity ? VI.overCapacity : ''}\n${tripLinksVi(t)}`
            : `${prefix}🚚 <b>Рейс ${ti + 1}</b> — ${t.portions} порц. · ${kmText(t.km)} · ${hhmm(t.startMin)}–${hhmm(t.endMin)}${t.overCapacity ? ' 🔴 больше вместимости' : ''}\n${tripLinks(t)}`,
        stops,
      });
    });
  });
  const noPoint: StopMsg[] = mergeSameClient(plan.noPoint.map(norm)).map((d) => {
    const sb = stopBody(d, cl);
    const dayIds = [...(d.dayIds ?? [])].sort((a, b) => a - b);
    return { key: dayIds.join(','), body: sb.sigBody + '|' + sb.head, head: sb.head, eta: 0, dayIds, label: '⚠️', title: cl === 'vi' ? `⚠️ <b>${VI.noPoint}</b> · ${sb.head}\n${(sb as { first?: string }).first ?? ''}\n${sb.body}` : `⚠️ <b>Без точки на карте</b> · ${sb.head}\n${sb.body}`, lang: ln(d.lang), nick: nickOf(d.telegram), ...stopExtra(d) };
  });
  const taxi: StopMsg[] = mergeSameClient(plan.taxi.map(norm)).map((d) => {
    const line = cl === 'vi' ? taxiLineVi(d) : taxiLine(d);
    const dayIds = [...(d.dayIds ?? [])].sort((a, b) => a - b);
    const head = `${esc(handle(d.telegram))} · ${esc(d.order_number)}`;
    // подпись такси — с нейтральной оплатой: «Доставлено»/получение наличных точку не меняют
    return { key: dayIds.join(','), body: taxiLine({ ...d, cashPending: false, cashOverride: undefined, cashSince: null }), head, eta: 0, dayIds, label: TAXI_LABEL, title: line, lang: ln(d.lang), nick: nickOf(d.telegram), plain: true, ...stopExtra(d) };
  });
  const stopsTotal = trips.reduce((n, t) => n + t.stops.length, 0);
  const stopsAll = [...trips.flatMap((t) => t.stops), ...noPoint];
  const portionsAll = stopsAll.reduce((n, s) => n + (Number(/🍽 (\d+)/.exec(s.body)?.[1]) || 0), 0);
  const header =
    cl === 'vi'
      ? `🚚 <b>${VI.routeOn(labelVi(date))}</b> — ${VI.routeTotals(trips.length, stopsTotal + noPoint.length, stopsAll.reduce((n, s) => n + (Number(/Số suất: (\d+)/.exec(s.title)?.[1]) || 0), 0))}`
      : `🚚 <b>Маршрут на ${labelRu(date)}</b> — рейсов: ${trips.length} · адресов: ${stopsTotal + noPoint.length} · порций: ${portionsAll}`;
  return { header, trips, noPoint, taxi };
}

const doneText = (title: string, at: string, cl: CL = 'ru') => `${title.split('\n').slice(0, (cl === 'vi' ? 2 : 1) + (title.startsWith('🧪') ? 1 : 0)).join('\n')}\n${cl === 'vi' ? VI.doneBy(at) : `✅ Доставлено курьером · ${at}`}`;

/** Режим кнопок «клиенту»: url — открывает чат клиента с готовым текстом; copy — запасной (если Telegram не принял URL-кнопку): текст приходит ответом, его копируют. */
type KMode = 'url' | 'copy';
type KRow = Pick<Row, 'id' | 'nick' | 'lang' | 'marked_at'> & { note?: string | null; photo_url?: string | null };

/**
 * Кнопки точки: [✅ Доставлено][💬 Заказ прибыл] / [⏱ Через сколько буду] / [📝 Комментарий]. «💬» и «⏱» — URL-кнопки в чат клиента с готовым текстом (минуты курьер вписывает сам).
 * Нет ника — только «Доставлено» и «Комментарий». Отмеченная — «↩️ Отменить» и «Комментарий».
 */
export function rowKeyboard(r: KRow, mode: KMode = 'url', cl: CL = 'ru') {
  const B = cl === 'vi' ? VI.btn : null;
  const noteRow: any[] = [{ text: B ? B.note : '📝 Комментарий', callback_data: `n:${r.id}` }]; // видна всем, работает только у id из списков доступа
  if (r.note || r.photo_url) noteRow.push({ text: B ? B.del : '🗑 Удалить', callback_data: `x:${r.id}` }); // удалить сохранённый комментарий и фото клиента (только у точки, где они есть)
  if (r.marked_at) return { inline_keyboard: [[{ text: B ? B.undo : '↩️ Отменить', callback_data: `u:${r.id}` }], noteRow] };
  const first: any[] = [{ text: B ? B.done : '✅ Доставлено', callback_data: `d:${r.id}` }];
  const rows: any[][] = [first];
  if (r.nick) {
    const b = getBtns(); // какие кнопки клиенту включены (Настройки → «Курьеры»); отключённые не показываются, код сохранён
    const link = (text: string, msg: string, cb: string) => (mode === 'url' ? { text, url: chatUrl(r.nick!, msg) } : { text, callback_data: cb });
    if (b.here) first.push(link(B ? B.here : '📍 Курьер на месте', hereText(r.lang), `h:${r.id}`));
    const extra: any[] = [];
    if (b.arrived) extra.push(link(B ? B.arrived : '💬 Заказ прибыл', arrivedText(r.lang), `a:${r.id}`));
    if (b.photo) extra.push(link(B ? B.photo : '📷 Фото', PHOTO_TXT, `p:${r.id}`));
    if (b.eta) extra.push({ text: B ? B.eta : '⏱ Через сколько буду', callback_data: `s:${r.id}` }); // открывает выбор минут (число должно стоять перед «мин/хв/min»)
    if (extra.length) rows.push(extra);
  }
  rows.push(noteRow);
  return { inline_keyboard: rows };
}
/** Выбор минут для «Через сколько буду»: url — кнопка открывает чат клиента с готовым текстом «…через N мин»; copy — текст приходит ответом. */
export function etaKeyboard(r: KRow, mode: KMode = 'url', cl: CL = 'ru') {
  const label = (n: number) => (cl === 'vi' ? VI.btn.min(n) : `${n} мин`);
  const btns = ETA_CHOICES.map((n) => (mode === 'url' && r.nick ? { text: label(n), url: chatUrl(r.nick, etaText(r.lang, n)) } : { text: label(n), callback_data: `m:${r.id}:${n}` }));
  const rows: any[][] = [];
  for (let i = 0; i < btns.length; i += 4) rows.push(btns.slice(i, i + 4));
  rows.push([{ text: cl === 'vi' ? VI.btn.back : '↩️ Назад', callback_data: `k:${r.id}` }]);
  return { inline_keyboard: rows };
}
/** Текст сообщения точки: основной + строка комментария админа (если есть). */
export const renderText = (r: { text: string; note?: string | null; note_vi?: string | null; photo_url?: string | null }, cl: CL = 'ru') => {
  const note = cl === 'vi' ? (r.note_vi ?? r.note) : r.note; // перевод — только в режиме VI; нет перевода — оригинал
  return `${r.text}${note ? `\n${cl === 'vi' ? VI.noteLine : '📝 Комментарий:'} ${esc(note)}` : ''}${r.photo_url ? `\n🖼 <a href="${hrefAmp(r.photo_url)}">${cl === 'vi' ? 'Ảnh' : 'Фото'}</a>` : ''}`;
};
/** Параметры превью ссылок: у точки с фото — крупная картинка над текстом (link_preview_options), иначе превью отключено. У отмеченной «Доставлено» точки фото в тексте нет. */
export const lp = (r: { photo_url?: string | null; marked_at?: string | null }) =>
  r.photo_url && !r.marked_at ? { link_preview_options: { url: r.photo_url, show_above_text: true, prefer_large_media: true } } : { disable_web_page_preview: true };

/** Отправка с паузой между сообщениями и повтором при лимите Telegram (группа — не больше ~20 сообщений в минуту). */
async function send(chat: string, method: string, body: Record<string, unknown>): Promise<any> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const r: any = await tg(method, { chat_id: chat, ...body });
    if (r.ok) return r;
    const wait = Number(r.parameters?.retry_after ?? (/retry after (\d+)/i.exec(r.description ?? '')?.[1] ?? 0));
    if (!wait) return r;
    await sleep((wait + 1) * 1000);
  }
  return { ok: false, description: 'rate limit' };
}
const pace = () => Number(Deno.env.get('ROUTE_PACE_MS') ?? 1100);

interface Row {
  id: number;
  kind: 'day' | 'trip' | 'stop';
  trip_no: number | null;
  label: string | null;
  sig: string | null;
  text: string;
  day_ids: number[];
  message_id: number | null;
  status: 'active' | 'obsolete';
  marked_at: string | null;
  lang: string | null;
  nick: string | null;
  chat_id: number;
  note: string | null;
  note_vi?: string | null;
  photo_url?: string | null;
  note_prompt_id: number | null;
  note_prompt_by: number | null;
  is_test?: boolean;
  extra_msg_ids?: number[];
  date?: string;
}

const plainDelivery = async (db: any, date: string, forceCl?: CL, test = false) => {
  const cl = forceCl ?? (await clOf(db, date));
  if (cl === 'vi') await fillTranslations(db, date); // запасной путь: перевод должен быть сделан при создании/правке заказа, здесь — только дозаполнение
  const day = await loadDayRows(db, date);
  if (day.error) throw new Error(day.error);
  const p = await loadDayPlan(db, date, day.rows);
  if (!p.kitchen) return null;
  await attachClientNotes(db, p.deliveries, test);
  const plan = planDay(p.deliveries, { lat: (d) => d.lat, lng: (d) => d.lng, address: (d) => d.address, qty: (d) => d.qty, taxi: (d) => d.taxi === true }, p.kitchen, p.couriers, p.trip, p.override);
  return buildRoutePlan(date, plan, p.couriers, cl);
};

/** Постоянные комментарии/фото клиентов: к доставке подставляется запись клиента (ник или телефон), если точка заказа в пределах 50 м от сохранённой. test — записи теста в личке админа. */
async function attachClientNotes(db: any, ds: ReportDelivery[], test: boolean): Promise<void> {
  const found = await notesFor(db, ds.map(whoOf), test);
  ds.forEach((d, i) => {
    const n = found[i];
    if (n) Object.assign(d, { cNote: n.note, cNoteVi: n.note_vi, cPhoto: n.photo_url });
  });
}

/** Заказы дня без актуального перевода комментария/отеля — переводим (при сбое показываем оригинал). */
async function fillTranslations(db: any, date: string): Promise<void> {
  const { data } = await db.from('order_days').select('orders!inner(id, comment, hotel, tr_src, status)').eq('delivery_date', date).in('orders.status', ['new', 'confirmed', 'delivered']);
  const ids = [...new Set(((data ?? []) as any[]).map((r) => r.orders).filter((o) => o.tr_src !== trSrc(o.comment, o.hotel)).map((o) => o.id as string))];
  if (ids.length) await fillMissing(db, ids);
}

/** Тексты маршрута дня (шапка, рейсы, точки) без отправки и записи в БД — проверка (action «preview»). null — нет координат кухни. */
export async function previewRoute(db: any, date: string) {
  const rp = await plainDelivery(db, date);
  return rp && { header: rp.header, trips: rp.trips.map((t) => ({ text: t.text, stops: t.stops.map((s) => s.title) })), noPoint: rp.noPoint.map((s) => s.title), taxi: rp.taxi.map((s) => s.title) };
}

async function insertRow(db: any, v: Record<string, unknown>): Promise<number> {
  const { data, error } = await db.from('courier_route_msgs').insert(v).select('id').single();
  if (error) throw new Error(error.message);
  return Number(data.id);
}

async function post(db: any, chat: string, date: string, kind: Row['kind'], text: string, extra: { trip_no?: number; label?: string; sig?: string; day_ids?: number[]; lang?: string; nick?: string | null; ident?: Who; cnote?: StopMsg['cnote'] }, withButton: boolean): Promise<boolean> {
  // Постоянный комментарий/фото клиента (courier_client_notes) приходит с точкой: показываем в каждой его точке, пока она в пределах 50 м от сохранённой.
  const cn = withButton ? extra.cnote : undefined;
  const note = cn?.note ?? null;
  const noteVi = cn?.note_vi ?? null;
  const photo = cn?.photo_url ?? null;
  const id = await insertRow(db, { date, kind, trip_no: extra.trip_no ?? null, label: extra.label ?? null, sig: extra.sig ?? null, text, day_ids: extra.day_ids ?? [], status: 'active', chat_id: Number(chat), lang: extra.lang ?? null, nick: extra.nick ?? null, note, note_vi: noteVi, photo_url: photo, c_nick: extra.ident?.nick ?? null, c_phone: extra.ident?.phone ?? null, c_lat: extra.ident?.lat ?? null, c_lng: extra.ident?.lng ?? null });
  const cl = await clOf(db, date);
  const kb = (mode: KMode) => rowKeyboard({ id, nick: extra.nick ?? null, lang: extra.lang ?? null, marked_at: null, note, photo_url: photo }, mode, cl);
  const shown = renderText({ text, note, note_vi: noteVi, photo_url: photo }, cl);
  let r = await send(chat, 'sendMessage', { text: shown, parse_mode: 'HTML', ...lp({ photo_url: photo }), ...(withButton ? { reply_markup: kb('url') } : {}) });
  if (!r.ok && withButton && /BUTTON_URL_INVALID|URL_INVALID/i.test(r.description ?? '')) r = await send(chat, 'sendMessage', { text: shown, parse_mode: 'HTML', ...lp({ photo_url: photo }), reply_markup: kb('copy') });
  if (!r.ok) {
    console.error(`courier-route send failed (${kind} ${extra.label ?? ''}):`, r.description);
    await db.from('courier_route_msgs').update({ status: 'obsolete' }).eq('id', id);
    return false;
  }
  await db.from('courier_route_msgs').update({ message_id: r.result.message_id }).eq('id', id);
  await sleep(pace());
  return true;
}

const markObsolete = async (db: any, chat: string, row: Row, why?: string) => {
  why ??= (await clOf(db, row.date)) === 'vi' ? VI.obsolete : '❌ Неактуально';
  if (row.message_id) await send(chat, 'editMessageText', { message_id: row.message_id, text: `${why}\n<s>${row.text.replace(/<\/?(a|s)[^>]*>/g, '')}</s>`, parse_mode: 'HTML', reply_markup: { inline_keyboard: [] } });
  await db.from('courier_route_msgs').update({ status: 'obsolete' }).eq('id', row.id);
};

/** Удалить сообщение строки из группы (у бота право удалять) и вернуть её в обороте как неактуальную: message_id обнуляется, служебные сообщения точки (extra_msg_ids) тоже удаляются. */
async function deleteRowMessages(db: any, chat: string, row: Row): Promise<number> {
  const ids = [...new Set([row.message_id, row.note_prompt_id, ...(row.extra_msg_ids ?? [])].filter((x): x is number => !!x))];
  let n = 0;
  for (const id of ids) {
    const r: any = await send(chat, 'deleteMessage', { message_id: id });
    if (r.ok) n++;
    else if (!/message to delete not found|message can't be deleted/i.test(r.description ?? '')) console.error('deleteMessage failed:', r.description);
  }
  await db.from('courier_route_msgs').update({ status: 'obsolete', message_id: null, note_prompt_id: null, extra_msg_ids: [] }).eq('id', row.id);
  return n;
}

/** Удалить из группы все сообщения «❌ Неактуально» (строки status = obsolete) на даты; актуальные точки не трогаем. */
export async function purgeObsolete(db: any, dates: string[]): Promise<{ rows: number }> {
  const chat = Deno.env.get('COURIER_CHAT_ID') ?? '';
  if (!chat) return { rows: 0 };
  const { data } = await db.from('courier_route_msgs').select('*').in('date', dates).eq('status', 'obsolete').eq('is_test', false).order('id');
  const rows = ((data ?? []) as Row[]).filter((r) => r.message_id || r.note_prompt_id || (r.extra_msg_ids ?? []).length);
  const run = async () => {
    for (const r of rows) {
      await deleteRowMessages(db, chat, r);
      await sleep(Number(Deno.env.get('ROUTE_DELETE_PACE_MS') ?? 250));
    }
  };
  const rt = (globalThis as any).EdgeRuntime;
  if (rt?.waitUntil) rt.waitUntil(run());
  else await run();
  return { rows: rows.length };
}

const LOCK_KEY = 'courier_route_lock';
const LOCK_TTL_MS = 5 * 60_000;
/** Блокировка на время публикации: пока маршрут отправляется (старые сообщения гасятся, новые уходят), сверка (cron каждые 3 минуты) ничего не делает — иначе она дублирует точки. Истекает через 5 минут. */
async function setLock(db: any, on: boolean): Promise<void> {
  const value = on ? new Date().toISOString() : '';
  const { data } = await db.from('settings').select('key').eq('key', LOCK_KEY).maybeSingle();
  if (data) await db.from('settings').update({ value }).eq('key', LOCK_KEY);
  else await db.from('settings').insert({ key: LOCK_KEY, value, is_public: false });
}
async function locked(db: any): Promise<boolean> {
  const { data } = await db.from('settings').select('value').eq('key', LOCK_KEY).maybeSingle();
  const t = Date.parse(String(data?.value ?? ''));
  return Number.isFinite(t) && Date.now() - t < LOCK_TTL_MS;
}

export interface PublishResult {
  ok: boolean;
  code?: string;
  skipped?: string;
  messages?: number;
}

/** Публикация маршрута дня. mode 'publish' — если уже опубликован, ничего не делает; 'republish' — старые сообщения помечаются «❌ Неактуально» и маршрут отправляется заново. */
export async function publishRoute(db: any, date: string, mode: 'publish' | 'republish', warn?: (t: string) => Promise<void>): Promise<PublishResult> {
  const chat = Deno.env.get('COURIER_CHAT_ID') ?? '';
  if (!chat) {
    await warn?.('Маршрут не отправлен в группу курьера: не задан COURIER_CHAT_ID.');
    return { ok: false, code: 'chat_missing' };
  }
  const { data: existing } = await db.from('courier_route_msgs').select('*').eq('date', date).eq('status', 'active').eq('is_test', false);
  if ((existing ?? []).length && mode === 'publish') return { ok: true, skipped: 'already_published' };
  const rp = await plainDelivery(db, date);
  if (!rp) return { ok: false, code: 'kitchen_missing' };
  const total = 1 + rp.trips.reduce((n, t) => n + 1 + t.stops.length, 0) + rp.noPoint.length + rp.taxi.length;
  if (!total) return { ok: true, skipped: 'empty' };

  await setLock(db, true);
  const run = async () => {
   try {
    // при перепубликации старые сообщения маршрута удаляются из группы (не помечаются), чтобы группа оставалась чистой
    for (const row of (existing ?? []) as Row[]) await deleteRowMessages(db, chat, row);
    let failed = 0;
    // повторная отправка уже опубликованного маршрута — шапка «⚠️ Маршрут изменён» (старые сообщения выше помечены «❌ Неактуально»)
    const head = (existing ?? []).length ? `${(await clOf(db, date)) === 'vi' ? VI.routeChanged : '⚠️ <b>Маршрут изменён</b>'}\n${rp.header}` : rp.header;
    if (!(await post(db, chat, date, 'day', head, {}, false))) failed++;
    for (const t of rp.trips) {
      if (!(await post(db, chat, date, 'trip', t.text, { trip_no: t.no }, false))) failed++;
      for (const s of t.stops) if (!(await post(db, chat, date, 'stop', s.title, { trip_no: t.no, label: s.label, sig: s.body, day_ids: s.dayIds, lang: s.lang, nick: s.nick, ident: s.ident, cnote: s.cnote }, true))) failed++;
    }
    for (const s of rp.noPoint) if (!(await post(db, chat, date, 'stop', s.title, { label: s.label, sig: s.body, day_ids: s.dayIds, lang: s.lang, nick: s.nick, ident: s.ident, cnote: s.cnote }, true))) failed++;
    for (const s of rp.taxi) if (!(await post(db, chat, date, 'stop', s.title, { label: s.label, sig: s.body, day_ids: s.dayIds, lang: s.lang, nick: s.nick, ident: s.ident, cnote: s.cnote }, false))) failed++;
    if (failed) await warn?.(`Маршрут ${esc(date)} в группу курьера отправлен не полностью: не ушло сообщений — ${failed}.`);
   } finally {
    await setLock(db, false);
   }
  };
  // Сообщений десятки, пауза между ними ~1 с: отправляем в фоне, чтобы ответ функции не ждал (в тестах — синхронно).
  const rt = (globalThis as any).EdgeRuntime;
  if (rt?.waitUntil) rt.waitUntil(run());
  else await run();
  return { ok: true, messages: total };
}

/** Подпись точки без строки оплаты: у строк, опубликованных до этого правила, оплата ещё внутри sig — приводим к новому виду (иначе первая сверка назвала бы все точки изменёнными). */
export const canonSig = (sig: string | null): string | null =>
  sig == null
    ? sig
    : sig
        .replace(/\n(?:💵 Взять наличными[^|\n]*|✅ Оплачено)\|/, '|')
        .replace(/ · (?:💵 Взять наличными: <b>[^<]*<\/b>(?: \(не оплачено с [^)]*\))?|✅ Оплачено)(?= · 📞|$)/, ' · ✅ Оплачено');

export interface SyncResult {
  ok: boolean;
  changed?: boolean;
  skipped?: string;
}

/**
 * Сверка опубликованного маршрута с актуальным планом (правка адреса/порций, отмена, восстановление, подтверждение, ручное распределение).
 * Номера и время обновляются в сообщениях молча; если точки добавились/изменились/пропали — «⚠️ Маршрут изменён», новые версии изменённых точек, старые — «❌ Неактуально».
 */
export async function syncRoute(db: any, date: string, now = new Date()): Promise<SyncResult> {
  const chat = Deno.env.get('COURIER_CHAT_ID') ?? '';
  if (!chat) return { ok: false, skipped: 'chat_missing' };
  if (syncFrozen(date, now)) return { ok: true, skipped: 'frozen' }; // прошедшие дни и сегодня после 16:00 — не трогаем
  if (await locked(db)) return { ok: true, skipped: 'publishing' };
  const { data } = await db.from('courier_route_msgs').select('*').eq('date', date).eq('status', 'active').eq('is_test', false).order('id');
  const rows = (data ?? []) as Row[];
  if (!rows.length) return { ok: true, skipped: 'not_published' };
  const rp = await plainDelivery(db, date);
  if (!rp) return { ok: true, skipped: 'kitchen_missing' };
  const cl = await clOf(db, date);

  const oldStops = rows.filter((r) => r.kind === 'stop');
  const desired = [...rp.trips.flatMap((t) => t.stops.map((s) => ({ s, trip: t.no }))), ...rp.noPoint.map((s) => ({ s, trip: 0 })), ...rp.taxi.map((s) => ({ s, trip: 0 }))];
  const byKey = new Map(oldStops.map((r) => [r.day_ids.join(','), r]));
  const keep = new Set<number>();
  const fresh: { s: StopMsg; trip: number }[] = [];
  const quiet: { row: Row; s: StopMsg }[] = [];
  for (const d of desired) {
    const row = byKey.get(d.s.key);
    if (row && canonSig(row.sig) === d.s.body) {
      keep.add(row.id);
      if (row.text !== d.s.title || row.sig !== d.s.body) quiet.push({ row, s: d.s });
    } else fresh.push(d);
  }
  const gone = oldStops.filter((r) => !keep.has(r.id));

  // Заголовки рейсов и шапка: обновляем текст на месте (км/время могли измениться), без уведомления.
  const heads = rows.filter((r) => r.kind === 'trip' || r.kind === 'day');
  for (const h of heads) {
    const text = h.kind === 'day' ? rp.header : rp.trips.find((t) => t.no === h.trip_no)?.text;
    if (text && text !== h.text && h.message_id) {
      const r = await send(chat, 'editMessageText', { message_id: h.message_id, text, parse_mode: 'HTML', disable_web_page_preview: true });
      if (r.ok || /not modified/i.test(r.description ?? '')) await db.from('courier_route_msgs').update({ text }).eq('id', h.id);
    }
  }
  for (const { row, s } of quiet) {
    // Отмеченную курьером точку в группе не трогаем (там «сделано»), но текст и подпись в базе обновляем.
    if (!row.message_id || row.marked_at || row.text === s.title) {
      await db.from('courier_route_msgs').update({ text: s.title, label: s.label, sig: s.body }).eq('id', row.id);
      continue;
    }
    const r = await send(chat, 'editMessageText', { message_id: row.message_id, text: renderText({ ...row, text: s.title }, cl), parse_mode: 'HTML', ...lp(row), ...(s.plain ? {} : { reply_markup: rowKeyboard(row, 'url', cl) }) });
    if (r.ok || /not modified/i.test(r.description ?? '')) await db.from('courier_route_msgs').update({ text: s.title, label: s.label, sig: s.body }).eq('id', row.id);
  }

  if (!fresh.length && !gone.length) {
    // Появился новый рейс без новых точек (деление изменилось) — шапка рейса.
    const have = new Set(heads.filter((h) => h.kind === 'trip').map((h) => h.trip_no));
    const missing = rp.trips.filter((t) => !have.has(t.no));
    for (const t of missing) await post(db, chat, date, 'trip', t.text, { trip_no: t.no }, false);
    return { ok: true, changed: false };
  }

  const lines = [cl === 'vi' ? VI.routeChanged : '⚠️ <b>Маршрут изменён</b>'];
  for (const g of gone) lines.push(`${cl === 'vi' ? VI.removedOrChanged : '➖ убрана/изменена:'} ${g.text.split('\n').find((l) => /NF-/.test(l))?.replace(/<[^>]+>/g, '') ?? g.text.split('\n')[0].replace(/<[^>]+>/g, '')}`);
  for (const f of fresh) lines.push(`➕ ${f.s.label}. ${f.s.head}`);
  await post(db, chat, date, 'day', lines.join('\n'), {}, false);
  for (const g of gone) await markObsolete(db, chat, g);
  const haveTrips = new Set(heads.filter((h) => h.kind === 'trip').map((h) => h.trip_no));
  for (const t of rp.trips) {
    const news = fresh.filter((f) => f.trip === t.no);
    if (!news.length && haveTrips.has(t.no)) continue;
    if (!haveTrips.has(t.no)) await post(db, chat, date, 'trip', t.text, { trip_no: t.no }, false);
    for (const f of news) await post(db, chat, date, 'stop', f.s.title, { trip_no: t.no, label: f.s.label, sig: f.s.body, day_ids: f.s.dayIds, lang: f.s.lang, nick: f.s.nick, ident: f.s.ident, cnote: f.s.cnote }, true);
  }
  for (const f of fresh.filter((x) => x.trip === 0)) await post(db, chat, date, 'stop', f.s.title, { label: f.s.label, sig: f.s.body, day_ids: f.s.dayIds, lang: f.s.lang, nick: f.s.nick }, !f.s.plain);
  return { ok: true, changed: true };
}

export interface ButtonEdit {
  method: 'editMessageText' | 'editMessageReplyMarkup' | 'sendMessage';
  params: Record<string, unknown>;
}
export interface ButtonResult {
  ok: boolean;
  /** Всплывающий ответ на нажатие. */
  toast?: string;
  edits?: ButtonEdit[];
}

/**
 * Кнопки курьера в группе. d — «✅ Доставлено» (только отметка курьера), u — «↩️ Отменить»; a/s — запасной режим для «Заказ прибыл» / «Через сколько буду» (текст клиенту приходит ответом для копирования,
 * если Telegram не принял URL-кнопки). Права проверяет вызывающий.
 */
export async function courierButton(db: any, action: string, rowId: number, by: string, mode: KMode = 'url', minutes?: number): Promise<ButtonResult> {
  const { data: row } = await db.from('courier_route_msgs').select('*').eq('id', rowId).maybeSingle();
  const cl = await clOf(db, row?.date);
  const T = (ru: string, vi: string) => (cl === 'vi' ? vi : ru);
  if (!row || row.kind !== 'stop') return { ok: false, toast: T('Сообщение не найдено', VI.toast.notFound) };
  if (row.status !== 'active') return { ok: false, toast: T('Точка неактуальна', VI.toast.stale) };
  const chat_id = row.chat_id;
  const message_id = row.message_id;
  const ids = row.day_ids as number[];
  const full = (r: Row, text: string, reply_markup: unknown): ButtonEdit => ({ method: 'editMessageText', params: { chat_id, message_id, text, reply_markup } });
  const at = nowHM();

  if (action === 'd') {
    if (ids.length) await db.from('order_days').update({ courier_marked_at: new Date().toISOString(), courier_marked_by: by }).in('id', ids).eq('delivered', false);
    const upd = { marked_at: new Date().toISOString(), marked_by: by };
    await db.from('courier_route_msgs').update(upd).eq('id', rowId);
    return { ok: true, toast: T('Отмечено ✅', VI.toast.marked), edits: [full(row, doneText(renderText(row, cl), at, cl), rowKeyboard({ ...row, marked_at: upd.marked_at }, mode, cl))] };
  }
  if (action === 'x') {
    // «🗑 Xóa»: удалить сохранённые комментарий и фото клиента (для этой точки на карте) — и в базе, и в сообщении; в будущих точках клиента их больше не будет
    const who = await identOf(db, row);
    const saved = who ? await findNote(db, who, row.is_test === true) : null;
    if (saved) {
      if (saved.photo_url) await removePhoto(db, saved.photo_url);
      await db.from('courier_client_notes').delete().eq('id', saved.id);
    } else if (row.photo_url) await removePhoto(db, row.photo_url);
    if (ids.length) await db.from('order_days').update({ courier_note: null, courier_note_vi: null, courier_photo_url: null }).in('id', ids);
    await db.from('courier_route_msgs').update({ note: null, note_vi: null, photo_url: null }).eq('id', rowId);
    const cleared = { ...row, note: null, note_vi: null, photo_url: null };
    const t = row.marked_at ? doneText(renderText(cleared, cl), at, cl) : renderText(cleared, cl);
    return { ok: true, toast: T('Комментарий и фото удалены', VI.toast.noteDeleted), edits: [{ method: 'editMessageText', params: { chat_id, message_id, text: t, reply_markup: rowKeyboard(cleared, mode, cl), ...lp(cleared) } }] };
  }
  if (action === 'u') {
    if (ids.length) await db.from('order_days').update({ courier_marked_at: null, courier_marked_by: null }).in('id', ids).eq('delivered', false);
    await db.from('courier_route_msgs').update({ marked_at: null, marked_by: null }).eq('id', rowId);
    return { ok: true, toast: T('Отметка снята', VI.toast.unmarked), edits: [{ ...full(row, renderText(row, cl), rowKeyboard({ ...row, marked_at: null }, mode, cl)), params: { chat_id, message_id, text: renderText(row, cl), reply_markup: rowKeyboard({ ...row, marked_at: null }, mode, cl), ...lp({ photo_url: row.photo_url }) } }] };
  }
  if (row.marked_at) return { ok: false, toast: T('Уже отмечено как доставлено', VI.toast.alreadyMarked) };
  if (!row.nick) return { ok: false, toast: T('Нет Telegram — позвонить клиенту', VI.toast.noTg) };
  const markup = (reply_markup: unknown): ButtonEdit => ({ method: 'editMessageReplyMarkup', params: { chat_id, message_id, reply_markup } });
  if (action === 's') return { ok: true, edits: [markup(etaKeyboard(row, mode, cl))] }; // выбор минут
  if (action === 'k') return { ok: true, edits: [markup(rowKeyboard(row, mode, cl))] }; // назад к основным кнопкам
  if (action === 'a' || action === 'h' || action === 'm' || action === 'p') {
    if (action === 'm' && !(ETA_CHOICES as number[]).includes(Number(minutes))) return { ok: false, toast: T('Некорректная кнопка', VI.toast.badButton) };
    const text = action === 'm' ? etaText(row.lang, Number(minutes)) : action === 'h' ? hereText(row.lang) : action === 'p' ? PHOTO_TXT : arrivedText(row.lang);
    return { ok: true, toast: T('Текст ниже — скопируйте и отправьте клиенту', VI.toast.copy), edits: [{ method: 'sendMessage', params: { chat_id, text: `Клиенту @${esc(row.nick)}:\n<code>${esc(text)}</code>`, reply_to_message_id: message_id, allow_sending_without_reply: true } }] };
  }
  return { ok: false, toast: T('Некорректная кнопка', VI.toast.badButton) };
}

/** Перерисовать кнопки точки по текущему состоянию в БД (запасной режим copy, если Telegram не принял URL-кнопки). */
export async function courierResync(db: any, rowId: number, mode: KMode): Promise<ButtonEdit | null> {
  const { data: row } = await db.from('courier_route_msgs').select('*').eq('id', rowId).maybeSingle();
  if (!row?.message_id) return null;
  return { method: 'editMessageReplyMarkup', params: { chat_id: row.chat_id, message_id: row.message_id, reply_markup: rowKeyboard(row, mode, await clOf(db, row.date)) } };
}

/** Запомнить служебные сообщения точки (вопрос про комментарий, уведомления, ответы админа, копируемые тексты) — для тестовых точек их удаляют при очистке. */
export async function addExtra(db: any, rowId: number, ids: number[]): Promise<void> {
  const clean = ids.filter((x) => Number.isFinite(x));
  if (!clean.length) return;
  const { data } = await db.from('courier_route_msgs').select('extra_msg_ids').eq('id', rowId).maybeSingle();
  const cur: number[] = data?.extra_msg_ids ?? [];
  await db.from('courier_route_msgs').update({ extra_msg_ids: [...new Set([...cur, ...clean])] }).eq('id', rowId);
}

const orderNos = (text: string) => /NF-\d+(?: \+ NF-\d+)*/.exec(text.replace(/<[^>]+>/g, ''))?.[0] ?? 'заказу';

/** «📝 Комментарий» (только админы — проверяет вызывающий): бот просит написать комментарий ответом (ForceReply, адресно тому, кто нажал). */
export async function startNote(db: any, rowId: number, from: { id: number; first_name?: string; username?: string }): Promise<{ ok: boolean; toast?: string }> {
  const { data: row } = await db.from('courier_route_msgs').select('*').eq('id', rowId).maybeSingle();
  if (!row || row.kind !== 'stop' || row.status !== 'active') return { ok: false, toast: 'Точка неактуальна' };
  const chat = String(row.chat_id);
  if (row.note_prompt_id) await tg('deleteMessage', { chat_id: chat, message_id: row.note_prompt_id }); // прежний незавершённый вопрос убираем
  const name = esc(from.first_name || from.username || 'Админ');
  const r: any = await tg('sendMessage', {
    chat_id: chat,
    text: `<a href="tg://user?id=${from.id}">${name}</a>, напишите комментарий к <b>${esc(orderNos(row.text))}</b> ответом на это сообщение (можно фото с подписью)${row.note ? ' (заменит прежний; «-» — удалить)' : ' («-» — без комментария)'}.`,
    parse_mode: 'HTML',
    reply_to_message_id: row.message_id,
    allow_sending_without_reply: true,
    reply_markup: { force_reply: true, selective: true, input_field_placeholder: 'Комментарий для курьера' },
  });
  if (!r.ok) return { ok: false, toast: 'Не удалось отправить вопрос' };
  await db.from('courier_route_msgs').update({ note_prompt_id: r.result.message_id, note_prompt_by: from.id }).eq('id', rowId);
  await addExtra(db, rowId, [r.result.message_id]);
  return { ok: true, toast: '' };
}

/**
 * Ответ админа на вопрос бота: комментарий сохраняется (order_days.courier_note по всем дням точки + запись в order_edits), сообщение точки редактируется строкой «📝 Комментарий: …»,
 * курьеру — ответом «📝 Новый комментарий: …» (уведомление), служебные сообщения (вопрос и ответ) удаляются. «-» удаляет комментарий. true — сообщение обработано.
 */
export async function applyNote(db: any, msg: any): Promise<boolean> {
  const chatEnv = Deno.env.get('COURIER_CHAT_ID') ?? '';
  if (!msg.reply_to_message?.message_id) return false;
  const { data: row } = await db.from('courier_route_msgs').select('*').eq('note_prompt_id', msg.reply_to_message.message_id).maybeSingle();
  if (!row || row.status !== 'active') return false;
  // комментарии принимаются в группе курьера и в личном чате админа у тестовых точек (is_test: day_ids пусты, реальные заказы не затрагиваются)
  const testDm = row.is_test === true && String(row.chat_id) === String(msg.chat?.id);
  if (!testDm && (!chatEnv || String(msg.chat?.id) !== chatEnv)) return false;
  // фото: самый большой размер Telegram, но не больше 1280 px по длинной стороне (Telegram сам отдаёт сжатые JPEG до 1280)
  const sizes: any[] = Array.isArray(msg.photo) ? msg.photo : [];
  const photoSize = [...sizes].sort((a, b) => Math.max(b.width, b.height) - Math.max(a.width, a.height)).find((p) => Math.max(p.width, p.height) <= 1280) ?? sizes[0] ?? null;
  const raw = (typeof msg.text === 'string' ? msg.text : typeof msg.caption === 'string' ? msg.caption : '').trim();
  if (!raw && !photoSize) return false;
  const chat = String(row.chat_id);
  const ids: number[] = row.day_ids ?? [];
  const cl = await clOf(db, row.date);
  const prevNote: string | null = row.note ?? null;

  // Клиент и точка: комментарий и фото сохраняются за ним (courier_client_notes) и сами появляются в его точках на всех днях подписки и в будущих заказах
  const who = await identOf(db, row);
  const isTest = row.is_test === true;
  const saved = who ? await findNote(db, who, isTest) : null;
  let photoUrl: string | null = saved?.photo_url ?? row.photo_url ?? null;
  let photoFailed = false;
  if (photoSize) {
    const url = await savePhoto(db, photoSize);
    if (url) {
      const old = photoUrl;
      photoUrl = url;
      if (old) await removePhoto(db, old); // новое фото заменяет старое — старый файл удаляется из бакета
    } else photoFailed = true;
  }
  // Текст (или подпись к фото): оригинал сохраняем, в режиме VI показываем перевод; нет текста — прежний комментарий остаётся
  let note: string | null = saved?.note ?? prevNote;
  let noteVi: string | null = saved?.note_vi ?? row.note_vi ?? null;
  if (raw) {
    note = raw === '-' ? null : raw.slice(0, 500);
    noteVi = note && cl === 'vi' ? await translateNote(db, note) : null; // RU — ничего не переводим; не удалось — оригинал
  }
  const byWho = `${msg.from?.username ? `@${msg.from.username}` : msg.from?.id}`;
  if (who && who.lat != null && who.lng != null) {
    if (!note && !photoUrl) {
      if (saved) await db.from('courier_client_notes').delete().eq('id', saved.id);
    } else if (saved) {
      await db.from('courier_client_notes').update({ note, note_vi: noteVi, photo_url: photoUrl, updated_at: new Date().toISOString(), updated_by: byWho }).eq('id', saved.id);
    } else {
      await db.from('courier_client_notes').insert({ nick: who.nick, phone: who.phone, lat: who.lat, lng: who.lng, note, note_vi: noteVi, photo_url: photoUrl, is_test: isTest, updated_by: byWho });
    }
  }
  // комментарий этого дня виден и в админке (order_days.courier_note — только просмотр)
  if (ids.length && raw) await db.from('order_days').update({ courier_note: note, courier_note_vi: noteVi }).in('id', ids);
  await db.from('courier_route_msgs').update({ note, note_vi: noteVi, photo_url: photoUrl, note_prompt_id: null, note_prompt_by: null }).eq('id', row.id);
  // журнал: запись в order_edits по каждому заказу точки (только когда менялся текст комментария)
  const whoLog = `${byWho} (Telegram, группа курьера)`;
  if (ids.length && raw) {
    const { data: days } = await db.from('order_days').select('id, order_id, delivery_date').in('id', ids);
    const orderIds = [...new Set((days ?? []).map((d: any) => d.order_id))];
    for (const oid of orderIds) {
      const { data: o } = await db.from('orders').select('total').eq('id', oid).maybeSingle();
      const { data: all } = await db.from('order_days').select('qty').eq('order_id', oid);
      const q = (all ?? []).reduce((n: number, x: any) => n + (Number(x.qty) || 0), 0);
      await db.from('order_edits').insert({ order_id: oid, created_by_email: whoLog, old_total: o?.total ?? 0, new_total: o?.total ?? 0, old_portions: q, new_portions: q, kind: 'courier_note', changes: { note_from: prevNote, note_to: note, date: (days ?? []).find((d: any) => d.order_id === oid)?.delivery_date ?? null } });
    }
  }
  // сообщение точки остаётся на месте: правим текст (строка комментария, ссылка на фото + превью), прежние отметки/кнопки сохраняются; «Маршрут изменён» не шлём
  const next = { ...row, note, note_vi: noteVi, photo_url: photoUrl };
  const text = row.marked_at ? doneText(renderText(next, cl), nowHM(), cl) : renderText(next, cl);
  const e = await tg('editMessageText', { chat_id: chat, message_id: row.message_id, text, parse_mode: 'HTML', ...lp(next), reply_markup: rowKeyboard(next, 'url', cl) });
  if (!e.ok && /BUTTON_URL_INVALID|URL_INVALID/i.test(e.description ?? '')) await tg('editMessageText', { chat_id: chat, message_id: row.message_id, text, parse_mode: 'HTML', ...lp(next), reply_markup: rowKeyboard(next, 'copy', cl) });
  // уведомление курьеру (ответ на сообщение точки)
  const shownNote = cl === 'vi' ? (noteVi ?? note) : note;
  const lines: string[] = [];
  if (raw) lines.push(cl === 'vi' ? (shownNote ? `${VI.newNote} ${esc(shownNote)}` : VI.noteDeleted(esc(orderNos(row.text)))) : shownNote ? `📝 <b>Новый комментарий:</b> ${esc(shownNote)}` : `📝 Комментарий к ${esc(orderNos(row.text))} удалён`);
  if (photoSize && !photoFailed) lines.push(cl === 'vi' ? '🖼 <b>Ảnh mới</b>' : '🖼 <b>Новое фото</b>');
  if (photoFailed) lines.push('⚠️ Не удалось сохранить фото, отправьте ещё раз');
  const notice: any = await tg('sendMessage', { chat_id: chat, text: lines.join('\n'), parse_mode: 'HTML', reply_to_message_id: row.message_id, allow_sending_without_reply: true });
  await addExtra(db, row.id, [msg.message_id, notice?.result?.message_id]);
  // группа остаётся чистой: вопрос бота и ответ админа удаляются
  await tg('deleteMessage', { chat_id: chat, message_id: msg.reply_to_message.message_id });
  await tg('deleteMessage', { chat_id: chat, message_id: msg.message_id });
  return true;
}

/** Клиент и точка сообщения маршрута: из полей строки (c_*), у старых строк — по заказу первой доставки точки. null — не определить (тогда комментарий остаётся только в сообщении). */
async function identOf(db: any, row: any): Promise<Who | null> {
  if ((row.c_nick || row.c_phone) && row.c_lat != null && row.c_lng != null) return { nick: row.c_nick ?? null, phone: row.c_phone ?? null, lat: Number(row.c_lat), lng: Number(row.c_lng) };
  const id = (row.day_ids ?? [])[0];
  if (!id) return null;
  const { data } = await db.from('order_days').select('orders(telegram, phone, lat, lng)').eq('id', id).maybeSingle();
  const o = (data as any)?.orders;
  return o ? { nick: normNick(o.telegram), phone: normPhone(o.phone), lat: o.lat ?? null, lng: o.lng ?? null } : null;
}

/** Скачать фото из Telegram и сохранить в публичный бакет под случайным именем. Токен бота есть только в запросе скачивания (на сервере), в сохранённую ссылку не попадает. null — не удалось. */
async function savePhoto(db: any, size: { file_id: string }): Promise<string | null> {
  try {
    const f: any = await tg('getFile', { file_id: size.file_id });
    const path = f?.result?.file_path;
    if (!f.ok || !path) return null;
    const dl = await fetch(`https://api.telegram.org/file/bot${Deno.env.get('TELEGRAM_BOT_TOKEN')}/${path}`, { signal: AbortSignal.timeout(20_000) });
    if (!dl.ok) return null;
    const bytes = new Uint8Array(await dl.arrayBuffer());
    if (!bytes.length || bytes.length > 10 * 1024 * 1024) return null;
    const png = /\.png$/i.test(path);
    const name = `${crypto.randomUUID()}.${png ? 'png' : 'jpg'}`;
    const up = await db.storage.from(PHOTO_BUCKET).upload(name, bytes, { contentType: png ? 'image/png' : 'image/jpeg', upsert: false });
    if (up.error) {
      console.error('courier photo upload failed:', up.error.message);
      return null;
    }
    return db.storage.from(PHOTO_BUCKET).getPublicUrl(name).data.publicUrl as string;
  } catch (e) {
    console.error('courier photo failed:', errMsg(e));
    return null;
  }
}
/** ТЕСТ в самой группе: две выдуманные точки (получатель — тот, чей ник передан), без реальных заказов: day_ids пусты, is_test = true, сверка маршрута и отчёты их не видят. */
export async function sendTestPoints(db: any, nick: string): Promise<{ ids: number[] }> {
  const chat = Deno.env.get('COURIER_CHAT_ID') ?? '';
  if (!chat) throw new Error('chat_missing');
  const date = todayISOLocal();
  const ids: number[] = [];
  const insert = async (kind: Row['kind'], text: string, lang: string | null, withButtons: boolean, label: string | null) => {
    const row = await insertRow(db, { date, kind, label, text, day_ids: [], chat_id: Number(chat), status: 'active', lang, nick: withButtons ? nick : null, is_test: true });
    const r: any = await send(chat, 'sendMessage', { text, parse_mode: 'HTML', disable_web_page_preview: true, ...(withButtons ? { reply_markup: rowKeyboard({ id: row, nick, lang, marked_at: null }) } : {}) });
    if (!r.ok) throw new Error(`send failed: ${r.description}`);
    await db.from('courier_route_msgs').update({ message_id: r.result.message_id }).eq('id', row);
    ids.push(row);
    await sleep(pace());
    return row;
  };
  await insert('day', '🧪 <b>ТЕСТ кнопок маршрута</b> — выдуманные точки, реальные заказы, касса и отчёты не затрагиваются. Нажмите кнопки под точками.', null, false, null);
  const note = (extra: string) => `<b>🧪 ТЕСТ ${extra}</b>\n🧪 <i>выдуманные данные</i>`;
  await insert('stop', `${note('1.')} · @${nick} · NF-TEST1\n📍 Test Street 1, Đà Nẵng (тест)\n🏨 Test Hotel · 💬 тестовый комментарий клиента\n📞 +84 90 000 00 01\n🍽 2 порции · 🍴 приборы: да\n💵 Взять наличными: <b>190 000 ₫</b>\n🕒 ≈ 13:25`, 'ru', true, '1');
  await insert('stop', `${note('2.')} · @${nick} · NF-TEST2\n📍 Test Street 2, Đà Nẵng (тест)\n📞 +84 90 000 00 02\n🍽 1 порция\n✅ Оплачено\n🕒 ≈ 13:40`, 'vi', true, '2');
  return { ids };
}

/**
 * ТЕСТ нового вида точек в ЛИЧНОМ чате админа (не в группе): все сообщения маршрута на дату (вьетнамский), сверху «🧪 TEST». Строки is_test = true, day_ids пусты:
 * «Đã giao» отмечает только тестовую строку, комментарий не уходит в заказ, «Đã đến nơi» просто открывает чат клиента с текстом. Сверка/публикация маршрута тестовые строки не видят.
 * Чат админа находим по username среди ADMIN_TG_IDS (бот не может писать тому, кто его не запускал).
 */
export async function sendTestDm(db: any, date: string, username: string, only = ''): Promise<{ ok: boolean; code?: string; sent?: number }> {
  const ids = (Deno.env.get('ADMIN_TG_IDS') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  let chatId: number | null = null;
  for (const id of ids) {
    const r: any = await tg('getChat', { chat_id: id });
    if (r.ok && String(r.result?.username ?? '').toLowerCase() === username.toLowerCase()) chatId = Number(id);
  }
  if (!chatId || String(chatId) === (Deno.env.get('COURIER_CHAT_ID') ?? '')) return { ok: false, code: 'admin_chat_not_found' };
  const rp = await plainDelivery(db, date, 'vi', true);
  if (!rp) return { ok: false, code: 'kitchen_missing' };
  await cleanupTestDm(db);
  const chat = String(chatId);
  let sent = 0;
  const put = async (kind: Row['kind'], text: string, extra: { trip_no?: number; label?: string; nick?: string | null; lang?: string; keyboard?: boolean; ident?: Who; cnote?: StopMsg['cnote'] }) => {
    const cn = extra.keyboard ? extra.cnote : undefined; // сохранённый комментарий/фото клиента (в тесте — только тестовые записи)
    const base = `🧪 <b>TEST</b>\n${text}`;
    const id = await insertRow(db, { date, kind, trip_no: extra.trip_no ?? null, label: extra.label ?? null, text: base, day_ids: [], status: 'active', chat_id: chatId, lang: extra.lang ?? null, nick: extra.nick ?? null, is_test: true, note: cn?.note ?? null, note_vi: cn?.note_vi ?? null, photo_url: cn?.photo_url ?? null, c_nick: extra.ident?.nick ?? null, c_phone: extra.ident?.phone ?? null, c_lat: extra.ident?.lat ?? null, c_lng: extra.ident?.lng ?? null });
    const shown = renderText({ text: base, note: cn?.note, note_vi: cn?.note_vi, photo_url: cn?.photo_url }, 'vi');
    const r = await send(chat, 'sendMessage', { text: shown, parse_mode: 'HTML', ...lp({ photo_url: cn?.photo_url }), ...(extra.keyboard ? { reply_markup: rowKeyboard({ id, nick: extra.nick ?? null, lang: extra.lang ?? null, marked_at: null, note: cn?.note, photo_url: cn?.photo_url }, 'url', 'vi') } : {}) });
    if (!r.ok) throw new Error(`send failed: ${r.description}`);
    await db.from('courier_route_msgs').update({ message_id: r.result.message_id }).eq('id', id);
    sent++;
    await sleep(pace());
  };
  const want = (title: string) => !only || title.includes(only); // only — номер заказа: отправить только его точку (проверка одного заказа)
  if (!only) await put('day', rp.header, {});
  for (const t of rp.trips) {
    if (!only) await put('trip', t.text, { trip_no: t.no });
    for (const s of t.stops) if (want(s.title)) await put('stop', s.title, { trip_no: t.no, label: s.label, nick: s.nick, lang: s.lang, keyboard: true, ident: s.ident, cnote: s.cnote });
  }
  for (const s of rp.noPoint) if (want(s.title)) await put('stop', s.title, { label: s.label, nick: s.nick, lang: s.lang, keyboard: true, ident: s.ident, cnote: s.cnote });
  for (const s of rp.taxi) if (want(s.title)) await put('stop', s.title, { label: s.label, nick: s.nick, lang: s.lang });
  return { ok: true, sent };
}

/** Удалить тестовые сообщения из личного чата админа (строки is_test вне группы курьера) и их записи. */
export async function cleanupTestDm(db: any): Promise<{ rows: number; messages: number }> {
  const group = Number(Deno.env.get('COURIER_CHAT_ID') ?? '0');
  const { data } = await db.from('courier_route_msgs').select('*').eq('is_test', true);
  const rows = ((data ?? []) as Row[]).filter((r) => Number(r.chat_id) !== group);
  let messages = 0;
  // тестовые записи клиентов (комментарии/фото, сохранённые в тесте) — вместе с файлами
  const { data: tn } = await db.from('courier_client_notes').select('id, photo_url').eq('is_test', true);
  for (const n of (tn ?? []) as any[]) {
    if (n.photo_url) await removePhoto(db, n.photo_url);
    await db.from('courier_client_notes').delete().eq('id', n.id);
  }
  for (const r of rows) {
    const ids = [...new Set([r.message_id, r.note_prompt_id, ...(r.extra_msg_ids ?? [])].filter((x): x is number => !!x))];
    for (const id of ids) {
      const res: any = await tg('deleteMessage', { chat_id: String(r.chat_id), message_id: id });
      if (res.ok) messages++;
    }
    if (r.photo_url) await removePhoto(db, r.photo_url);
    await db.from('courier_button_log').delete().eq('row_id', r.id);
    await db.from('courier_route_msgs').delete().eq('id', r.id);
  }
  return { rows: rows.length, messages };
}

/** Удалить тестовые сообщения из группы и тестовые записи (точки, их служебные сообщения, журнал нажатий). */
export async function cleanupTest(db: any): Promise<{ rows: number; messages: number; failed: number }> {
  const chat = Deno.env.get('COURIER_CHAT_ID') ?? '';
  const { data } = await db.from('courier_route_msgs').select('*').eq('is_test', true);
  const rows = (data ?? []) as Row[];
  let messages = 0;
  let failed = 0;
  for (const r of rows) {
    const ids = [...new Set([r.message_id, r.note_prompt_id, ...(r.extra_msg_ids ?? [])].filter((x): x is number => !!x))];
    for (const id of ids) {
      const res: any = await tg('deleteMessage', { chat_id: chat, message_id: id });
      if (res.ok) messages++;
      else if (!/message to delete not found/i.test(res.description ?? '')) failed++;
    }
    await db.from('courier_button_log').delete().eq('row_id', r.id);
    await db.from('courier_route_msgs').delete().eq('id', r.id);
  }
  return { rows: rows.length, messages, failed };
}

/** Перерисовать кнопки уже опубликованных точек на даты (после смены набора кнопок): editMessageReplyMarkup по каждой активной точке, без уведомлений. */
export async function refreshKeyboards(db: any, dates: string[]): Promise<{ rows: number }> {
  const chat = Deno.env.get('COURIER_CHAT_ID') ?? '';
  if (!chat) return { rows: 0 };
  const { data } = await db.from('courier_route_msgs').select('*').in('date', dates).eq('kind', 'stop').eq('status', 'active').eq('is_test', false).order('id');
  const rows = ((data ?? []) as Row[]).filter((r) => r.message_id && r.label !== TAXI_LABEL);
  const clCfg = await loadCL(db);
  const run = async () => {
    for (const r of rows) {
      const cl = clFor(clCfg, r.date);
      let res = await send(chat, 'editMessageReplyMarkup', { message_id: r.message_id, reply_markup: rowKeyboard(r, 'url', cl) });
      if (!res.ok && /BUTTON_URL_INVALID|URL_INVALID/i.test(res.description ?? '')) res = await send(chat, 'editMessageReplyMarkup', { message_id: r.message_id, reply_markup: rowKeyboard(r, 'copy', cl) });
      if (!res.ok && !/not modified/i.test(res.description ?? '')) console.error('refresh keyboard failed:', res.description);
      await sleep(pace());
    }
  };
  const rt = (globalThis as any).EdgeRuntime;
  if (rt?.waitUntil) rt.waitUntil(run());
  else await run();
  return { rows: rows.length };
}
