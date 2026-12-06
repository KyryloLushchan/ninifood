// Язык сообщений в группе курьера («NiniFood Courier»): ru (как раньше) или vi. Настройка `courier_lang` (Админка → Настройки → «Язык курьера»),
// `courier_lang_from` — с какой даты маршрута действует vi (маршруты и точки раньше остаются на русском: уже опубликованные сообщения не переводятся задним числом).
// Сообщения КЛИЕНТУ (кнопки «Заказ прибыл», «Через сколько буду») идут на языке клиента и от этой настройки не зависят.
import { dayOfWeek } from './dates.ts';

export type CL = 'ru' | 'vi';
export interface CLCfg {
  lang: CL;
  from: string;
}
/** Кнопки клиенту в сообщении точки (Настройки → «Курьеры»): «Курьер на месте», «Заказ прибыл», «Через сколько буду». Код всех трёх сохранён, показываются включённые. */
export interface CBtns {
  here: boolean;
  arrived: boolean;
  eta: boolean;
  /** «📷 Фото»: чат с клиентом с подписью «Cảm ơn 🇻🇳» (курьер прикладывает фото). */
  photo: boolean;
}
export const DEFAULT_BTNS: CBtns = { here: true, arrived: false, eta: false, photo: false };
export const BTN_KEYS = ['courier_btn_here', 'courier_btn_arrived', 'courier_btn_eta', 'courier_btn_photo'];
export const parseBtns = (s: Record<string, string | undefined>): CBtns => ({
  here: s.courier_btn_here === undefined || s.courier_btn_here === '' ? DEFAULT_BTNS.here : s.courier_btn_here === '1',
  arrived: s.courier_btn_arrived === undefined || s.courier_btn_arrived === '' ? DEFAULT_BTNS.arrived : s.courier_btn_arrived === '1',
  eta: s.courier_btn_eta === undefined || s.courier_btn_eta === '' ? DEFAULT_BTNS.eta : s.courier_btn_eta === '1',
  photo: s.courier_btn_photo === undefined || s.courier_btn_photo === '' ? DEFAULT_BTNS.photo : s.courier_btn_photo === '1',
});
/** Текущий набор кнопок: выставляется при загрузке настроек языка (`loadCL`), которую вызывает каждая точка входа маршрута перед построением клавиатур. */
let BTNS: CBtns = DEFAULT_BTNS;
export const getBtns = () => BTNS;

export const CL_KEYS = ['courier_lang', 'courier_lang_from', ...BTN_KEYS];
export const DEFAULT_CL_FROM = '2026-12-02';

export const parseCL = (s: Record<string, string | undefined>): CLCfg => ({
  lang: s.courier_lang === 'vi' ? 'vi' : 'ru',
  from: /^\d{4}-\d{2}-\d{2}$/.test((s.courier_lang_from ?? '').trim()) ? s.courier_lang_from!.trim() : DEFAULT_CL_FROM,
});
/** Язык для маршрута на дату: vi только с `from`. Нет даты (внутренние вызовы) — ru. */
export const clFor = (cfg: CLCfg, date?: string | null): CL => (cfg.lang === 'vi' && !!date && date >= cfg.from ? 'vi' : 'ru');
export async function loadCL(db: any): Promise<CLCfg> {
  const { data } = await db.from('settings').select('key, value').in('key', CL_KEYS);
  const map = Object.fromEntries((data ?? []).map((r: any) => [r.key, r.value]));
  BTNS = parseBtns(map);
  return parseCL(map);
}
export const clOf = async (db: any, date?: string | null): Promise<CL> => clFor(await loadCL(db), date);

const WD_VI = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
export const labelVi = (iso: string) => `${WD_VI[dayOfWeek(iso)]} ${iso.slice(8, 10)}.${iso.slice(5, 7)}`;

/** Тексты для курьера на вьетнамском (простой разговорный язык). */
export const VI = {
  portions: (n: number) => `Số suất: ${n}`,
  notConfirmed: 'Chưa xác nhận',
  noTelegram: 'Khách không có Telegram — hãy gọi điện',
  cutlery: (n: number) => `Dụng cụ ăn: ${n}`,
  cash: (sum: string) => `Thu tiền mặt: ${sum}`,
  unpaidSince: (ddmm: string) => ` (chưa thanh toán từ ${ddmm})`,
  paid: 'Đã thanh toán',
  delivered: 'Đã giao',
  taxi: 'Taxi',
  noPoint: 'Không có điểm trên bản đồ',
  tripWord: 'Chuyến',
  courierN: (n: number) => `Tài xế ${n}`,
  overCapacity: ' 🔴 vượt số suất cho phép',
  suat: (n: number) => `${n} suất`,
  openMaps: 'Mở Google Maps',
  part: (i: number, n: number) => `Phần ${i}/${n}`,
  kitchenRoundTrip: 'bếp → … → bếp',
  routeOn: (label: string) => `Lộ trình ngày ${label}`,
  routeTotals: (trips: number, stops: number, portions: number) => `số chuyến: ${trips} · số điểm giao: ${stops} · số suất: ${portions}`,
  routeChanged: '⚠️ <b>Lộ trình đã thay đổi</b>',
  removedOrChanged: '➖ đã bỏ/đã sửa:',
  obsolete: '❌ Không còn hiệu lực',
  doneBy: (at: string) => `✅ Tài xế đã giao · ${at}`,
  noteLine: '📝 Ghi chú:',
  newNote: '📝 <b>Ghi chú mới:</b>',
  noteDeleted: (nos: string) => `📝 Đã xóa ghi chú cho ${nos}`,
  btn: {
    done: '✅ Đã giao',
    undo: '↩️ Hủy',
    note: '📝 Ghi chú',
    here: '📍 Đã đến nơi',
    arrived: '💬 Đơn hàng đã đến',
    eta: '⏱ Sẽ đến sau … phút',
    photo: '📷 Gửi ảnh',
    del: '🗑 Xóa',
    min: (n: number) => `${n} phút`,
    back: '↩️ Quay lại',
  },
  toast: {
    notFound: 'Không tìm thấy tin nhắn',
    stale: 'Điểm giao này không còn hiệu lực',
    marked: 'Đã đánh dấu đã giao ✅',
    unmarked: 'Đã bỏ đánh dấu',
    noteDeleted: 'Đã xóa ghi chú và ảnh',
    alreadyMarked: 'Đã đánh dấu đã giao rồi',
    noTg: 'Khách không có Telegram — hãy gọi điện',
    copy: 'Sao chép tin nhắn bên dưới và gửi cho khách',
    badButton: 'Nút không hợp lệ',
    noRights: 'Không có quyền',
  },
};

export const RU_NOTE = { noteLine: '📝 Комментарий:' };

/** Минуты для кнопки «Через сколько буду». */
export const ETA_CHOICES = [5, 10, 15, 20, 25, 30, 40, 45];
