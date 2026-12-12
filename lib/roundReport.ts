// 회차 결과보고서 — 순수 계산(화면·서버·Word·테스트 공용, DB 접근 없음).
//   * 글(ReportText): 자동으로 채운 뒤 직원이 고칠 수 있는 부분 — 개요·운영 내용·소감 발췌·사진 선택·평가.
//     저장하면 business_rounds.report_draft 에 들어갑니다.
//   * 숫자(ReportFigures): 저장하지 않고 매번 다시 셉니다(v_round_summary · 명단 · 일정 · 만족도 · 결의서).
//   * 개인정보: 명단·이름은 넣지 않습니다. 참여 현황은 숫자만, 소감은 글만(응답자 정보 없음).
import {
  YOUTH_LEVELS,
  periodText,
  roundLabel,
  summarizeSurvey,
  type Round,
  type RoundBrief,
  type RoundOwner,
  type RoundParticipant,
  type RoundSession,
  type SurveyAnswers,
  type SurveyQuestion,
} from "@/lib/businessRoundOptions";

export const REPORT_PHOTO_MAX = 6;
export const REPORT_QUOTE_MAX = 3;
const TEXT_MAX = 4000;

export type ReportSessionText = { id: string; date: string; content: string };
export type ReportText = {
  overview: { program: string; round: string; period: string; place: string; target: string; partners: string };
  sessions: ReportSessionText[];
  quotes: string[];
  photoIds: string[];
  evaluation: string;
};
export type SavedReport = ReportText & { savedAt: string; savedBy: string | null };

export type ReportFigures = {
  countMode: "roster" | "headcount";
  sessionCount: number;
  real: number;
  total: number;
  youth: number;
  adult: number;
  gender: { male: number; female: number; unknown: number; basis: "real" | "total" };
  levels: { label: string; count: number }[]; // 명단형만
  survey: { n: number; scales: { text: string; avg: number | null; n: number }[] };
  budget: {
    revenue: number;
    expense: number;
    plannedRevenue: number | null;
    plannedExpense: number | null;
    revenueDocs: number;
    expenseDocs: number;
  };
};

// ---------------------------------------------------------------------
// 자동 초안
// ---------------------------------------------------------------------
const hm = (t: string | null) => (t ?? "").slice(0, 5);
export function sessionDateText(s: Pick<RoundSession, "session_date" | "time_start" | "time_end">): string {
  const time = s.time_start ? `${hm(s.time_start)}${s.time_end ? `~${hm(s.time_end)}` : ""}` : "";
  return [s.session_date ?? "", time].filter(Boolean).join(" ");
}

export function autoReportText(input: {
  round: Round;
  owner: RoundOwner;
  sessions: RoundSession[];
  quotes: string[];
  photoIds: string[];
}): ReportText {
  const { round, owner, sessions } = input;
  const places = [...new Set([round.place, ...sessions.map((s) => s.place)].filter((p): p is string => !!p?.trim()))];
  return {
    overview: {
      program: owner.program_name,
      round: roundLabel(round),
      period: periodText(round.start_date, round.end_date),
      place: places.join(", "),
      target: round.target_text ?? "",
      partners: round.partner_name ?? "",
    },
    sessions: [...sessions]
      .sort((a, b) => a.session_no - b.session_no)
      .map((s) => ({
        id: s.id,
        date: sessionDateText(s),
        content: (s.log_content?.trim() || s.plan_content?.trim() || "").slice(0, TEXT_MAX),
      })),
    quotes: input.quotes.slice(0, REPORT_QUOTE_MAX),
    photoIds: input.photoIds.slice(0, REPORT_PHOTO_MAX),
    evaluation: "",
  };
}

// 저장된 글을 지금 자료에 맞춥니다 — 지워진 일정·사진은 빼고, 새 일정은 자동 내용으로 덧붙입니다.
export function mergeReportText(saved: unknown, auto: ReportText, allowedPhotoIds: string[]): ReportText {
  const s = sanitizeReportText(saved);
  if (!s) return auto;
  const savedById = new Map(s.sessions.map((x) => [x.id, x]));
  return {
    overview: s.overview,
    sessions: auto.sessions.map((a) => savedById.get(a.id) ?? a),
    quotes: s.quotes,
    photoIds: s.photoIds.filter((id) => allowedPhotoIds.includes(id)),
    evaluation: s.evaluation,
  };
}

const str = (v: unknown, max = TEXT_MAX) => (typeof v === "string" ? v.slice(0, max) : "");

// 화면에서 온 값 → 저장 값. 모양이 틀리면 null.
export function sanitizeReportText(v: unknown): ReportText | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const ov = (o.overview && typeof o.overview === "object" ? o.overview : {}) as Record<string, unknown>;
  const sessions = Array.isArray(o.sessions) ? o.sessions : [];
  return {
    overview: {
      program: str(ov.program, 200),
      round: str(ov.round, 200),
      period: str(ov.period, 200),
      place: str(ov.place, 500),
      target: str(ov.target, 500),
      partners: str(ov.partners, 500),
    },
    sessions: sessions
      .filter((x): x is Record<string, unknown> => !!x && typeof x === "object" && typeof (x as { id?: unknown }).id === "string")
      .slice(0, 500)
      .map((x) => ({ id: String(x.id), date: str(x.date, 100), content: str(x.content) })),
    quotes: (Array.isArray(o.quotes) ? o.quotes : [])
      .map((q) => str(q, 500).trim())
      .filter(Boolean)
      .slice(0, REPORT_QUOTE_MAX),
    photoIds: (Array.isArray(o.photoIds) ? o.photoIds : [])
      .filter((x): x is string => typeof x === "string")
      .slice(0, REPORT_PHOTO_MAX),
    evaluation: str(o.evaluation),
  };
}

// ---------------------------------------------------------------------
// 숫자
// ---------------------------------------------------------------------
export function participationFigures(
  round: Pick<Round, "count_mode">,
  brief: Pick<RoundBrief, "session_count" | "real_people" | "total_attendance" | "youth_people"> | null,
  sessions: RoundSession[],
  participants: Pick<RoundParticipant, "gender" | "school_level" | "is_youth">[],
): Pick<ReportFigures, "countMode" | "sessionCount" | "real" | "total" | "youth" | "adult" | "gender" | "levels"> {
  const real = brief?.real_people ?? 0;
  const youth = brief?.youth_people ?? 0;
  const base = {
    countMode: round.count_mode,
    sessionCount: brief?.session_count ?? sessions.length,
    real,
    total: brief?.total_attendance ?? 0,
    youth,
    adult: Math.max(0, real - youth),
  };
  if (round.count_mode === "roster") {
    const male = participants.filter((p) => p.gender === "M").length;
    const female = participants.filter((p) => p.gender === "F").length;
    const order = ["초", "중", "고", "대", "학교밖", "성인", "기타"];
    const counts = new Map<string, number>();
    for (const p of participants) {
      const k = p.school_level ?? "미기재";
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    const levels = [...counts.entries()]
      .sort((a, b) => (order.indexOf(a[0]) + 1 || 99) - (order.indexOf(b[0]) + 1 || 99))
      .map(([label, count]) => ({ label, count }));
    return { ...base, gender: { male, female, unknown: participants.length - male - female, basis: "real" }, levels };
  }
  // 인원수형 — 성별은 일정 숫자의 합(연인원 기준), 학교급 없음.
  let male = 0;
  let female = 0;
  for (const s of sessions) {
    male += (s.youth_male ?? 0) + (s.other_male ?? 0);
    female += (s.youth_female ?? 0) + (s.other_female ?? 0);
  }
  return { ...base, gender: { male, female, unknown: 0, basis: "total" }, levels: [] };
}

export const isYouthLevel = (l: string) => YOUTH_LEVELS.includes(l);

// 만족도 — 양식 버전이 달라도 같은 문항 글이면 합쳐서 평균. 소감 = 글 문항 답(최근 것부터).
export function surveyFigures(
  responses: { template_id: string | null; template_version: number | null; answers: SurveyAnswers }[],
  versions: Record<string, SurveyQuestion[]>,
): { figures: ReportFigures["survey"]; texts: string[] } {
  const groups = new Map<string, { qs: SurveyQuestion[]; rs: { answers: SurveyAnswers }[] }>();
  for (const r of responses) {
    const key = `${r.template_id}:${r.template_version}`;
    const qs = versions[key];
    if (!qs) continue;
    if (!groups.has(key)) groups.set(key, { qs, rs: [] });
    groups.get(key)!.rs.push(r);
  }
  const scale = new Map<string, { sum: number; n: number }>();
  const texts: string[] = [];
  for (const g of groups.values()) {
    for (const st of summarizeSurvey(g.qs, g.rs)) {
      if (st.kind === "scale5") {
        const cur = scale.get(st.q.text) ?? { sum: 0, n: 0 };
        cur.sum += (st.avg ?? 0) * st.n;
        cur.n += st.n;
        scale.set(st.q.text, cur);
      } else if (st.kind === "text") texts.push(...st.texts);
    }
  }
  return {
    figures: {
      n: responses.length,
      scales: [...scale.entries()].map(([text, v]) => ({ text, n: v.n, avg: v.n ? Math.round((v.sum / v.n) * 100) / 100 : null })),
    },
    texts,
  };
}

// 소감 발췌 — 너무 짧은 답(“좋아요”)은 빼고, 같은 글은 한 번, 앞에서부터 3개.
export function pickQuotes(texts: string[], max = REPORT_QUOTE_MAX): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of texts) {
    const t = raw.replace(/\s+/g, " ").trim();
    if (t.length < 8 || seen.has(t)) continue;
    seen.add(t);
    out.push(t.length > 200 ? `${t.slice(0, 200)}…` : t);
    if (out.length >= max) break;
  }
  return out;
}

// 결의서 — 작성 중·반려·취소는 빼고 셉니다(v_round_summary 와 같은 기준).
const NOT_COUNTED = new Set(["draft", "rejected", "canceled"]);
export function budgetFigures(
  round: Pick<Round, "planned_revenue" | "planned_expense">,
  docs: { kind: "revenue" | "expenditure"; amount: number | null; rawStatus: string }[],
): ReportFigures["budget"] {
  const live = docs.filter((d) => !NOT_COUNTED.has(d.rawStatus));
  const sum = (k: "revenue" | "expenditure") => live.filter((d) => d.kind === k).reduce((a, d) => a + (d.amount ?? 0), 0);
  return {
    revenue: sum("revenue"),
    expense: sum("expenditure"),
    plannedRevenue: round.planned_revenue,
    plannedExpense: round.planned_expense,
    revenueDocs: live.filter((d) => d.kind === "revenue").length,
    expenseDocs: live.filter((d) => d.kind === "expenditure").length,
  };
}

// 집행률(%) — 예정이 없거나 0 이면 null.
export function execRate(actual: number, planned: number | null): number | null {
  if (!planned) return null;
  return Math.round((actual / planned) * 1000) / 10;
}

// 결재 문서 본문(글) — 결재 화면·검색용 요약. 이름 없음.
export function reportPlainText(t: ReportText, f: ReportFigures): string {
  const lines = [
    `1. 개요`,
    `  사업명: ${t.overview.program}`,
    `  회차: ${t.overview.round}`,
    `  기간: ${t.overview.period}`,
    `  장소: ${t.overview.place}`,
    `  대상: ${t.overview.target}`,
    `  참여 기관: ${t.overview.partners}`,
    `2. 운영 내용`,
    ...t.sessions.map((s, i) => `  ${i + 1}) ${s.date} ${s.content.replace(/\n+/g, " / ")}`),
    `3. 참여 현황: 실인원 ${f.real}명 · 연인원 ${f.total}명 (청소년 ${f.youth} · 성인 ${f.adult})`,
    `4. 만족도: 응답 ${f.survey.n}건${f.survey.scales.length ? ` · ${f.survey.scales.map((s) => `${s.text} ${s.avg ?? "-"}`).join(", ")}` : ""}`,
    `5. 예산 집행: 수입 ${f.budget.revenue.toLocaleString("ko-KR")}원 · 지출 ${f.budget.expense.toLocaleString("ko-KR")}원`,
    `6. 평가 및 개선점`,
    `  ${t.evaluation.replace(/\n/g, "\n  ")}`,
  ];
  return lines.join("\n");
}
