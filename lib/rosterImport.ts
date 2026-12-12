// =====================================================================
// 회차 명단 엑셀(.xlsx/.csv) 읽기 — 열 자동 맞춤 · 값 정리 · 오류 표시. 순수 함수(클라이언트·서버 공용).
//   흐름: 화면이 파일을 표(문자열 2차원 배열)로 읽음 → guessMapping(머리글) → 사람이 못 맞춘 열을 고름
//        → normalizeRow(줄마다) → 미리보기 → 저장(서버가 normalizeDraft 로 한 번 더 검사).
//   ⚠️ 연락처·주소·주민번호(보호자 연락처·이메일 포함) 열은 'sensitive' 로 표시하고 절대 저장하지 않습니다.
//      명단 표(business_participants)에는 그런 칸이 아예 없습니다.
//   '번호'(반 안의 번호)는 student_no 칸에 둡니다(명단 정렬·동명이인 구분용).
//   member_ref 는 홈페이지 회원 ID 전용 — 여기서는 쓰지 않습니다(엑셀로 채우지 않음).
// =====================================================================
import { SCHOOL_LEVELS, YOUTH_LEVELS, type SchoolLevel } from "@/lib/businessRoundOptions";

export const ROSTER_FIELDS = [
  { key: "name", label: "이름" },
  { key: "gender", label: "성별" },
  { key: "school", label: "학교" },
  { key: "school_level", label: "학교급" },
  { key: "grade", label: "학년" },
  { key: "class_no", label: "반" },
  { key: "number", label: "번호" },
  { key: "birth_year", label: "생년/출생연도" },
] as const;
export type RosterField = (typeof ROSTER_FIELDS)[number]["key"];
// 열 하나의 쓰임 — 칸 이름 · 'skip'(안 씀) · 'sensitive'(개인정보 — 저장 안 함, 바꿀 수 없음).
export type ColumnUse = RosterField | "skip" | "sensitive";

export const MAX_ROSTER_ROWS = 1000;

const squash = (s: string) => s.replace(/[\s_\-·.()[\]/]/g, "").toLowerCase();

// 개인정보 열 — 머리글에 이 말이 들어가면 저장하지 않습니다(이름 열보다 먼저 봅니다).
const SENSITIVE_RE =
  /(연락처|전화|휴대|핸드폰|핸폰|폰번호|hp|phone|mobile|tel|주소|address|주민|등록번호|rrn|이메일|email|e메일|메일|카톡|계좌)/i;

const HEADER_HINTS: [RosterField, RegExp][] = [
  ["name", /^(이름|성명|학생명|학생이름|참여자|참가자|참여자명|참가자명|name)$/],
  ["gender", /^(성별|남여|남녀|gender|sex)$/],
  ["school_level", /^(학교급|학교구분|급|구분)$/],
  ["school", /^(학교|학교명|소속|소속학교|school)$/],
  ["grade", /^(학년|grade)$/],
  ["class_no", /^(반|학급|class)$/],
  ["number", /^(번호|번|출석번호|no|num)$/],
  ["birth_year", /^(생년|생년월일|출생연도|출생년도|태어난해|생일|birth|birthyear|연도|나이)$/],
];

export function isSensitiveHeader(h: string): boolean {
  return SENSITIVE_RE.test(squash(h));
}

// 머리글 → 열 쓰임. 같은 칸이 두 번 맞으면 뒤의 것은 'skip'.
export function guessMapping(headers: string[]): ColumnUse[] {
  const used = new Set<RosterField>();
  return headers.map((raw) => {
    const h = squash(String(raw ?? ""));
    if (!h) return "skip";
    if (isSensitiveHeader(h)) return "sensitive";
    for (const [field, re] of HEADER_HINTS) {
      if (re.test(h) && !used.has(field)) {
        used.add(field);
        return field;
      }
    }
    // '학년반'·'학년/반' 같은 합친 칸은 학년으로(반도 함께 읽습니다 — normalizeRow).
    if (/학년반/.test(h) && !used.has("grade")) {
      used.add("grade");
      return "grade";
    }
    return "skip";
  });
}

// 표(줄 배열) → 머리글 줄 번호: 앞쪽 10줄 중 이름 열이 맞는 첫 줄, 없으면 처음으로 비지 않은 줄.
export function findHeaderRow(table: string[][]): number {
  const limit = Math.min(table.length, 10);
  for (let i = 0; i < limit; i++) if (guessMapping(table[i]).includes("name")) return i;
  for (let i = 0; i < table.length; i++) if (table[i].some((c) => String(c ?? "").trim())) return i;
  return 0;
}

// ---------------------------------------------------------------------
// 값 정리
// ---------------------------------------------------------------------
export type ParticipantDraft = {
  name: string;
  gender: "M" | "F" | null;
  school: string | null;
  school_level: SchoolLevel | null;
  grade: string | null;
  class_no: string | null;
  student_no: string | null; // 번호
  birth_year: number | null;
  is_youth: boolean;
};

export type NormalizedRow = { draft: ParticipantDraft; errors: string[] };

const clean = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();

export function normalizeGender(v: string): "M" | "F" | null | undefined {
  const s = squash(v);
  if (!s) return null;
  if (/^(남|남자|남성|m|male|boy|1|3)$/.test(s)) return "M";
  if (/^(여|여자|여성|f|female|girl|2|4)$/.test(s)) return "F";
  return undefined;
}

export function levelFromText(v: string): SchoolLevel | null {
  const s = squash(v);
  if (!s) return null;
  if (/학교밖|밖청소년|비재학|자퇴/.test(s)) return "학교밖";
  if (/초등|^초$|초\d|초$/.test(s)) return "초";
  if (/중학|^중$|중\d|여중$|중$/.test(s)) return "중";
  if (/고등|^고$|고\d|여고$|고$|공고$|상고$/.test(s)) return "고";
  if (/대학|^대$/.test(s)) return "대";
  if (/성인|보호자|학부모|교사|어른/.test(s)) return "성인";
  if ((SCHOOL_LEVELS as readonly string[]).includes(s)) return s as SchoolLevel;
  return null;
}

// "1학년" "1" "중1" "1-3"(학년-반) "1학년 3반" → { grade, class, level }
export function parseGrade(v: string): { grade: string | null; classNo: string | null; level: SchoolLevel | null; bad: boolean } {
  const s = clean(v);
  if (!s) return { grade: null, classNo: null, level: null, bad: false };
  const level = /[초중고]/.test(s) ? levelFromText(s.replace(/\d.*/, "")) : null;
  const m = s.match(/(\d{1,2})\s*(?:학년)?\s*(?:[-/.]\s*|\s+|학년\s*)?(?:(\d{1,2})\s*반?)?/);
  if (!m) return { grade: null, classNo: null, level, bad: true };
  const g = Number(m[1]);
  if (g < 1 || g > 6) return { grade: null, classNo: null, level, bad: true };
  return { grade: String(g), classNo: m[2] ? String(Number(m[2])) : null, level, bad: false };
}

export function parseClass(v: string): { classNo: string | null; bad: boolean } {
  const s = clean(v);
  if (!s) return { classNo: null, bad: false };
  const m = s.match(/^(\d{1,2})\s*반?$/);
  if (m) return { classNo: String(Number(m[1])), bad: false };
  // '사랑반' 같은 이름 반은 그대로 둡니다(20자까지).
  return s.length <= 20 ? { classNo: s, bad: false } : { classNo: null, bad: true };
}

// 생년 — 2011 · 2011-03-02 · 2011.3.2 · 20110302 · 110302(yymmdd) · 엑셀 날짜 숫자(40000 근처).
export function parseBirthYear(v: string, thisYear: number): number | null | undefined {
  const s = clean(v);
  if (!s) return null;
  let y: number | null = null;
  const four = s.match(/^(19|20)\d{2}/);
  if (four) y = Number(four[0]);
  else if (/^\d{6}$/.test(s)) {
    const yy = Number(s.slice(0, 2));
    y = yy + (2000 + yy <= thisYear ? 2000 : 1900);
  } else if (/^\d{5}(\.\d+)?$/.test(s)) {
    // 엑셀 날짜 일련번호(1900 기준).
    const d = new Date(Date.UTC(1899, 11, 30) + Number(s) * 86400000);
    y = d.getUTCFullYear();
  } else if (/^\d{2}$/.test(s)) {
    const yy = Number(s);
    y = yy + (2000 + yy <= thisYear ? 2000 : 1900);
  }
  if (y === null || y < 1920 || y > thisYear) return undefined;
  return y;
}

export function isYouthLevel(level: SchoolLevel | null): boolean {
  // 학교급을 모르면 청소년으로 둡니다(DB 기본값과 같음) — 화면에서 고칠 수 있습니다.
  return level === null ? true : YOUTH_LEVELS.includes(level);
}

export type RowDefaults = { school: string; school_level: SchoolLevel | "" };

export function normalizeRow(cells: string[], mapping: ColumnUse[], defaults: RowDefaults, thisYear: number): NormalizedRow {
  const errors: string[] = [];
  const pick = (f: RosterField) => {
    const i = mapping.indexOf(f);
    return i >= 0 ? clean(cells[i]) : "";
  };
  const name = pick("name");
  if (!name) errors.push("이름 없음");
  else if (name.length > 30) errors.push("이름이 너무 김");

  const gRaw = pick("gender");
  const gender = normalizeGender(gRaw);
  if (gender === undefined) errors.push(`성별 '${gRaw}'`);

  const school = pick("school") || defaults.school.trim() || "";
  const gradeInfo = parseGrade(pick("grade"));
  if (gradeInfo.bad) errors.push(`학년 '${pick("grade")}'`);
  const classInfo = parseClass(pick("class_no"));
  if (classInfo.bad) errors.push(`반 '${pick("class_no")}'`);

  const lvRaw = pick("school_level");
  let level: SchoolLevel | null = lvRaw ? levelFromText(lvRaw) : null;
  if (lvRaw && !level) errors.push(`학교급 '${lvRaw}'`);
  level = level ?? gradeInfo.level ?? levelFromText(school) ?? (defaults.school_level || null);

  const numRaw = pick("number");
  const num = numRaw.replace(/번$/, "").trim();
  if (num && !/^\d{1,3}$/.test(num)) errors.push(`번호 '${numRaw}'`);

  const bRaw = pick("birth_year");
  const birth = parseBirthYear(bRaw, thisYear);
  if (birth === undefined) errors.push(`생년 '${bRaw}'`);

  if (gradeInfo.grade && level === "초" && Number(gradeInfo.grade) > 6) errors.push("학년 범위");
  if (gradeInfo.grade && (level === "중" || level === "고") && Number(gradeInfo.grade) > 3) errors.push(`${level} ${gradeInfo.grade}학년?`);

  return {
    draft: {
      name: name.slice(0, 30),
      gender: gender ?? null,
      school: school ? school.slice(0, 60) : null,
      school_level: level,
      grade: gradeInfo.grade,
      class_no: classInfo.classNo ?? gradeInfo.classNo,
      student_no: num && /^\d{1,3}$/.test(num) ? String(Number(num)) : null,
      birth_year: birth ?? null,
      is_youth: isYouthLevel(level),
    },
    errors,
  };
}

// 서버 저장 전 검사 — 화면이 보낸 값을 한 번 더 정리합니다(허용한 칸만 남김).
export function normalizeDraft(v: unknown, thisYear: number): ParticipantDraft | string {
  const o = (v ?? {}) as Record<string, unknown>;
  const name = clean(o.name).slice(0, 30);
  if (!name) return "이름이 빈 줄이 있습니다.";
  const gender = o.gender === "M" || o.gender === "F" ? o.gender : null;
  const level = (SCHOOL_LEVELS as readonly string[]).includes(String(o.school_level)) ? (o.school_level as SchoolLevel) : null;
  const grade = clean(o.grade);
  if (grade && !/^[1-6]$/.test(grade)) return `${name}: 학년이 올바르지 않습니다.`;
  const by = o.birth_year === null || o.birth_year === undefined || o.birth_year === "" ? null : Number(o.birth_year);
  if (by !== null && (!Number.isInteger(by) || by < 1920 || by > thisYear)) return `${name}: 생년이 올바르지 않습니다.`;
  const ref = clean(o.student_no);
  if (ref && !/^\d{1,3}$/.test(ref)) return `${name}: 번호가 올바르지 않습니다.`;
  return {
    name,
    gender,
    school: clean(o.school).slice(0, 60) || null,
    school_level: level,
    grade: grade || null,
    class_no: clean(o.class_no).slice(0, 20) || null,
    student_no: ref || null,
    birth_year: by,
    is_youth: typeof o.is_youth === "boolean" ? o.is_youth : isYouthLevel(level),
  };
}

// 중복 판단 — 이름 + 학년 + 반 + 번호(공백 무시).
export function dupKey(p: { name: string; grade: string | null; class_no: string | null; student_no: string | null }): string {
  return [p.name, p.grade ?? "", p.class_no ?? "", p.student_no ?? ""].map((s) => s.replace(/\s+/g, "")).join("|");
}

// 명단 정렬 — 학년 → 반 → 번호 → 이름.
export function compareParticipants(
  a: { grade: string | null; class_no: string | null; student_no: string | null; name: string; sort_order?: number },
  b: { grade: string | null; class_no: string | null; student_no: string | null; name: string; sort_order?: number },
): number {
  const n = (s: string | null) => (s && /^\d+$/.test(s) ? Number(s) : 9999);
  return (
    n(a.grade) - n(b.grade) ||
    n(a.class_no) - n(b.class_no) ||
    (a.class_no ?? "").localeCompare(b.class_no ?? "", "ko") ||
    n(a.student_no) - n(b.student_no) ||
    (a.sort_order ?? 0) - (b.sort_order ?? 0) ||
    a.name.localeCompare(b.name, "ko")
  );
}

// 학년·반·번호 짧은 표시 — "2학년 3반 12번".
export function gradeClassText(p: { grade: string | null; class_no: string | null; student_no?: string | null }): string {
  const parts: string[] = [];
  if (p.grade) parts.push(`${p.grade}학년`);
  if (p.class_no) parts.push(/^\d+$/.test(p.class_no) ? `${p.class_no}반` : p.class_no);
  if (p.student_no) parts.push(`${p.student_no}번`);
  return parts.join(" ");
}

// ---------------------------------------------------------------------
// 로그인 없는 화면(QR 출석)용 — 이름 가리기 · 성/첫 글자로 찾기
// ---------------------------------------------------------------------
// 홍길동 → 홍*동, 홍길 → 홍*, 남궁민수 → 남**수. 한 글자는 그대로.
export function maskName(name: string): string {
  const chars = [...name.replace(/\s+/g, "")];
  if (chars.length <= 1) return chars.join("");
  if (chars.length === 2) return `${chars[0]}*`;
  return `${chars[0]}${"*".repeat(chars.length - 2)}${chars[chars.length - 1]}`;
}

// 찾는 말 — 성 또는 이름 첫 글자(1~2글자). 그보다 길면 받지 않습니다(이름 전체로 있는지 확인하는 용도를 막음).
export const CHECKIN_QUERY_MAX = 2;
export function normalizeCheckInQuery(q: string): string | null {
  const s = String(q ?? "").replace(/\s+/g, "");
  const n = [...s].length;
  return n >= 1 && n <= CHECKIN_QUERY_MAX ? s : null;
}
export function matchesCheckInQuery(name: string, query: string): boolean {
  return name.replace(/\s+/g, "").startsWith(query);
}
