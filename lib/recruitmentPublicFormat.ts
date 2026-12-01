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

// 받침 있으면 "을", 없으면 "를"(한글이 아니면 "을(를)").
export function objectJosa(word: string): string {
  const last = word.trim().slice(-1);
  const code = last.charCodeAt(0);
  if (code < 0xac00 || code > 0xd7a3) return "을(를)";
  return (code - 0xac00) % 28 === 0 ? "를" : "을";
}

// 큰 제목 — 공고 제목이 짧으면 그대로, 길면 "<분야>을(를) 찾아요" + 원문 제목은 작게.
//   분야는 첫 번째 모집분야에서 괄호 앞부분만(예: "청소년지도사(팀원)" → "청소년지도사").
export const HERO_TITLE_MAX = 20;
export function heroTitle(title: string, firstField: string | null): { big: string; sub: string | null } {
  const t = title.trim();
  if (t.length <= HERO_TITLE_MAX) return { big: t, sub: null };
  const f = (firstField ?? "").replace(/\(.*$/, "").trim();
  if (!f) return { big: t, sub: null };
  return { big: `${f}${objectJosa(f)} 찾아요`, sub: t };
}
