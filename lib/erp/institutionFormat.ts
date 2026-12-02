// =====================================================================
// 홈페이지 기관방문 신청 — 표시용 순수 함수(화면·서버 공용, DB·ERP 접근 없음).
//   ⚠️ 신청자 이름·연락처는 여기 문구(슬랙·공지·달력)에 넣지 않습니다.
// =====================================================================

import { addDaysYmd, dayLabel } from "@/lib/erp/duty";

// 연락처 가림값 — "010-****-1234" / "02-****-5678". 숫자 4자리 미만이면 "****".
export function telMaskOf(raw: unknown): string | null {
  const d = String(raw ?? "").replace(/\D/g, "");
  if (!d) return null;
  if (d.length < 4) return "****";
  const head = d.startsWith("02") ? "02" : d.slice(0, 3);
  return `${head}-****-${d.slice(-4)}`;
}

// "20" → "20명", "20명"·"약 20명" 은 그대로.
export function personText(v: string | null | undefined): string | null {
  const s = (v ?? "").trim();
  if (!s) return null;
  return /^\d+$/.test(s) ? `${s}명` : s;
}

// 시간 글에서 시작 시각 — "10:00~12:00" → "10:00", "오전 10시" → "10:00". 없으면 "".
export function startTimeOf(v: string | null | undefined): string {
  const s = (v ?? "").trim();
  const m = s.match(/(\d{1,2}):(\d{2})/);
  if (m) return `${m[1].padStart(2, "0")}:${m[2]}`;
  const h = s.match(/(오전|오후)?\s*(\d{1,2})\s*시/);
  if (h) {
    let hour = Number(h[2]);
    if (h[1] === "오후" && hour < 12) hour += 12;
    return `${String(hour).padStart(2, "0")}:00`;
  }
  return "";
}

export type VisitPublic = {
  id: number;
  institution_name: string | null;
  visit_date: string | null; // YYYY-MM-DD
  visit_time_text: string | null;
  person_count_text: string | null;
  purpose: string | null;
};

export function visitName(v: Pick<VisitPublic, "institution_name">): string {
  return (v.institution_name ?? "").trim() || "(기관명 없음)";
}

// "기관명 · 12/10(목) 10:00~12:00 · 20명 · 목적" — 빈 칸은 뺍니다.
export function visitSummary(v: VisitPublic): string {
  const when = [v.visit_date ? dayLabel(v.visit_date) : null, (v.visit_time_text ?? "").trim() || null]
    .filter(Boolean)
    .join(" ");
  return [visitName(v), when || null, personText(v.person_count_text), (v.purpose ?? "").trim() || null]
    .filter(Boolean)
    .join(" · ");
}

// 슬랙 — "🏢 기관방문 신청 — 기관명 · 12/10(목) 10:00~12:00 · 20명 · 목적 · <링크|동업자씨에서 보기>"
export function visitSlackText(v: VisitPublic, link: string | null): string {
  return `🏢 기관방문 신청 — ${visitSummary(v)}${link ? ` · ${link}` : ""}`;
}

// 자동 공지 제목·내용.
export function visitNoticeTitle(v: VisitPublic): string {
  return `🏢 기관방문 신청 — ${visitName(v)}${v.visit_date ? ` (${dayLabel(v.visit_date)})` : ""}`;
}
export function visitNoticeContent(v: VisitPublic): string {
  return [
    `기관명: ${visitName(v)}`,
    `방문일: ${v.visit_date ? dayLabel(v.visit_date) : "-"}`,
    `시간: ${(v.visit_time_text ?? "").trim() || "-"}`,
    `인원: ${personText(v.person_count_text) ?? "-"}`,
    `목적: ${(v.purpose ?? "").trim() || "-"}`,
    "",
    "※ 홈페이지 기관방문 신청을 자동으로 올린 공지입니다. 방문일 다음 날 자동으로 내려갑니다.",
    `상세: 복무 현황판 또는 /institution-visits/${v.id}`,
  ].join("\n");
}

// 공지 내림 시각 — 방문일 다음 날 0시(한국시간). 방문일이 없으면 null(내리지 않음).
export function visitNoticeExpiresAt(visitDate: string | null): string | null {
  if (!visitDate) return null;
  return new Date(`${addDaysYmd(visitDate, 1)}T00:00:00+09:00`).toISOString();
}

// 사업실적 '회의 및 기관방문' 행인지(띄어쓰기 무시).
export function isMeetingVisitProgram(name: string | null | undefined): boolean {
  return String(name ?? "").replace(/\s+/g, "") === "회의및기관방문";
}
