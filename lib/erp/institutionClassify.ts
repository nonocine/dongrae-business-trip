// =====================================================================
// 기관방문 대장 — 정리 칸 규칙(순수 함수, DB·ERP 접근 없음. 화면·서버·테스트 공용).
//   * 인원 글자 → 숫자(persons_auto): "15~20명" → 20(큰 값), "20명 내외" → 20,
//     "학생 20명, 교사 2명" → 22(합), 못 읽으면 null.
//   * 기관유형·목적 분류 자동 추정 — 직원이 고칠 수 있는 '처음 값'입니다.
//   * 시험 신청 후보: 기관명이나 목적이 한두 글자뿐(예: 'ㅇ'·'아') — 표시만, 자동 확정 금지.
// =====================================================================

export const VISIT_STATUSES = ["scheduled", "visited", "cancelled", "no_show", "test"] as const;
export type VisitStatus = (typeof VISIT_STATUSES)[number];
export const VISIT_STATUS_LABEL: Record<VisitStatus, string> = {
  scheduled: "예정",
  visited: "방문함",
  cancelled: "취소",
  no_show: "노쇼",
  test: "시험 신청",
};

export const PURPOSE_CATEGORIES = ["견학", "협약", "회의", "교육·연수", "행사", "기타"] as const;
export type PurposeCategory = (typeof PURPOSE_CATEGORIES)[number];

export const ORG_TYPES = ["학교", "대학", "청소년기관", "행정기관", "복지기관", "민간·기업", "기타"] as const;
export type OrgType = (typeof ORG_TYPES)[number];

// 사업실적 청소년/기타 구분 — 대관 실적과 같은 기준(김혜지 팀장 결정: 청소년 = 초·중·고·학교밖·대학생).
//   기관 유형 '학교'·'대학' → 청소년, 나머지 → 기타. 사업실적 자동 행·통계 탭·엑셀이 모두 이 함수를 씁니다.
export const YOUTH_ORG_TYPES: readonly OrgType[] = ["학교", "대학"];
export const isYouthOrgType = (v: string | null | undefined): boolean => v != null && (YOUTH_ORG_TYPES as readonly string[]).includes(v);

export const isVisitStatus = (v: unknown): v is VisitStatus => (VISIT_STATUSES as readonly unknown[]).includes(v);
export const isPurposeCategory = (v: unknown): v is PurposeCategory => (PURPOSE_CATEGORIES as readonly unknown[]).includes(v);
export const isOrgType = (v: unknown): v is OrgType => (ORG_TYPES as readonly unknown[]).includes(v);

const MAX_PERSONS = 2000; // 이보다 크면 잘못 읽은 것으로 봄

// 인원 글자 → 숫자. 못 읽으면 null.
export function parsePersons(text: string | null | undefined): number | null {
  const s = String(text ?? "")
    .replace(/[,，](?=\d{3}\b)/g, "") // 1,200 → 1200
    .trim();
  if (!s) return null;
  const ok = (n: number) => (Number.isFinite(n) && n >= 0 && n <= MAX_PERSONS ? n : null);
  // 범위 "15~20", "15-20명", "15 ~ 20 명" → 큰 값
  const range = s.match(/(\d+)\s*(?:명|인)?\s*[~∼〜\-–—]\s*(\d+)/);
  if (range) return ok(Math.max(Number(range[1]), Number(range[2])));
  // "N명" 이 여러 번 → 합(학생 20명, 교사 2명)
  const withUnit = [...s.matchAll(/(\d+)\s*(?:명|인)/g)].map((m) => Number(m[1]));
  if (withUnit.length > 1) return ok(withUnit.reduce((a, b) => a + b, 0));
  if (withUnit.length === 1) return ok(withUnit[0]);
  const first = s.match(/\d+/);
  return first ? ok(Number(first[0])) : null;
}

const compact = (s: string | null | undefined) => String(s ?? "").replace(/\s+/g, "");

// 기관 유형 — 기관명 위주, 못 정하면 목적 글자도 봅니다.
export function guessOrgType(name: string | null | undefined, purpose?: string | null): OrgType {
  const rules: [RegExp, OrgType][] = [
    [/대학교|대학원|대학(?!로)|전문대|university|college/i, "대학"],
    [/청소년(수련관|수련원|수련시설|문화의집|센터|활동진흥|상담복지|활동센터|미래|진흥|시설|재단|쉼터|특별회의|자치)|청소년.{0,6}(센터|수련|문화의집)/, "청소년기관"],
    [/(초|중|고)등학교|학교|(초|중|고|여중|여고|중학|고교)$|교육원|유치원/, "학교"],
    [/구청|시청|군청|도청|행정복지센터|주민센터|동사무소|교육청|교육지원청|의회|정부|부처|공단|공사$|경찰서|소방서|보건소|진흥원/, "행정기관"],
    [/복지관|복지센터|지역아동센터|아동센터|복지재단|복지회|보육원|그룹홈|자활|다함께돌봄/, "복지기관"],
    [/주식회사|\(주\)|㈜|기업|회사|은행|협동조합|법인(?!.*재단)|컴퍼니|스튜디오|corp|inc/i, "민간·기업"],
  ];
  for (const src of [compact(name), compact(purpose)]) {
    if (!src) continue;
    for (const [re, t] of rules) if (re.test(src)) return t;
  }
  return "기타";
}

// 목적 분류 — 목적 글자 위주(없으면 기관명).
//   우선순위: 협약 > 회의 > 행사 > 견학 > 교육·연수 — 센터 방문은 대부분 '견학(라운딩)'이고,
//   연수의 일환이라도 시설을 둘러보면 견학으로 봅니다(직원이 고칠 수 있음).
export function guessPurposeCategory(purpose: string | null | undefined, name?: string | null): PurposeCategory {
  const rules: [RegExp, PurposeCategory][] = [
    [/협약|MOU|업무협약|협력체결/i, "협약"],
    [/회의|간담회|협의|미팅|컨설팅|자문|인터뷰|면담/, "회의"],
    [/행사|축제|공연|대회|발표회|박람회|캠프|기념식|시상/, "행사"],
    [/견학|방문|라운딩|탐방|둘러|시설\s*소개|투어|벤치마킹|관람/, "견학"],
    [/교육|연수|워크숍|워크샵|실습|강의|체험학습|직무/, "교육·연수"],
  ];
  for (const src of [compact(purpose), compact(name)]) {
    if (!src) continue;
    for (const [re, c] of rules) if (re.test(src)) return c;
  }
  return "기타";
}

// 시험 신청 후보 — 기관명이나 목적이 한두 글자뿐(자모·기호 빼고).
export function isTestCandidate(name: string | null | undefined, purpose: string | null | undefined): boolean {
  const meaningful = (s: string | null | undefined) => String(s ?? "").replace(/[\s\p{P}\p{S}]/gu, "");
  const n = meaningful(name);
  const p = meaningful(purpose);
  const tiny = (x: string) => x.length > 0 && x.length <= 2;
  const jamoOnly = (x: string) => x.length > 0 && /^[ㄱ-ㅎㅏ-ㅣ]+$/.test(x);
  return tiny(n) || tiny(p) || jamoOnly(n) || jamoOnly(p) || (!n && !p);
}

// 실적·통계에 쓰는 인원 — 직원이 고친 실제 인원, 없으면 글자에서 뽑은 값, 그것도 없으면 0.
export function visitPersons(v: { persons_actual?: number | null; persons_auto?: number | null }): number {
  if (v.persons_actual != null) return v.persons_actual;
  return v.persons_auto ?? 0;
}

// 지난 방문인데 아직 '예정' — 결과 확인이 필요.
export function needsVisitCheck(v: { visit_status?: string | null; visit_date?: string | null; removed_at?: string | null }, today: string): boolean {
  return !v.removed_at && (v.visit_status ?? "scheduled") === "scheduled" && !!v.visit_date && v.visit_date < today;
}
