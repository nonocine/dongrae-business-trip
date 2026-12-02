// =====================================================================
// 지원자 화면 표기 (2026-12 리디자인) — 순수 함수, 서버·화면·테스트 공용.
//   날짜는 모두 한국 시간(KST, UTC+9 고정).
// =====================================================================

const DOW = ["일", "월", "화", "수", "목", "금", "토"];

function kst(iso: string): Date | null {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  return new Date(t + 9 * 3600 * 1000);
}

// "12월 16일(수) 오후 3시" · 분이 있으면 "오후 3시 30분".
export function kstDeadlineLong(iso: string): string {
  const d = kst(iso);
  if (!d) return "-";
  const h = d.getUTCHours();
  const m = d.getUTCMinutes();
  const ampm = h < 12 ? "오전" : "오후";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일(${DOW[d.getUTCDay()]}) ${ampm} ${h12}시${m ? ` ${m}분` : ""}`;
}

// "~ 12월 16일(수) 15:00"용 — "12월 16일(수) 15:00".
export function kstDateTimeDow(iso: string): string {
  const d = kst(iso);
  if (!d) return "-";
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일(${DOW[d.getUTCDay()]}) ${hh}:${mm}`;
}

// "12월 3일 21:14" — 낸 시각.
export function kstMonthDayTime(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = kst(iso);
  if (!d) return "-";
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 ${hh}:${mm}`;
}

// "12/16 15:00".
export function kstSlashDateTime(iso: string): string {
  const d = kst(iso);
  if (!d) return "-";
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${hh}:${mm}`;
}

// 마감까지 남은 날(KST 달력일). 접수 중일 때만 의미.
export function daysLeftKst(endIso: string, now: number): number {
  const day = (ms: number) => Math.floor((ms + 9 * 3600 * 1000) / 86400000);
  return day(new Date(endIso).getTime()) - day(now);
}

// "방금" / "5분 전" / "3시간 전" / "2일 전" — 마지막 저장 표시.
export function agoLabel(iso: string | null | undefined, now: number): string {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  const m = Math.floor(Math.max(0, now - t) / 60000);
  if (m < 1) return "방금";
  if (m < 60) return `${m}분 전`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}시간 전`;
  return `${Math.floor(h / 24)}일 전`;
}
