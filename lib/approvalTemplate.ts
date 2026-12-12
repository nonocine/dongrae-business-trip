// 전자결재 작성 도우미(순수 함수 — 화면·서버·시험이 함께 씀).
//   · 문서 양식의 자리표시 {{연도}} {{월}} {{사업명}} {{관련근거}} {{품목}} 채우기·노란 강조
//   · '지난달 문서 이어 쓰기' — 'N월'→'N+1월', 12월이면 'YYYY년'도 넘김(바뀐 곳은 잠깐 노란 강조)
//   · 관련근거 넣기(자리표시 → 기존 '관련근거 :' 줄 → 맨 위 새 줄 순)
//   · 공문 번호 순서 1. → 가. → 1) → 가) 다음 번호 계산
import { relatedBasisValue } from "./approval";

export const PLACEHOLDER_KEYS = ["연도", "월", "사업명", "관련근거", "품목"] as const;
export type PlaceholderValues = Partial<Record<string, string | null>>;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// 에디터의 강조 표시(<mark data-kind="ph|flash">). 서버 저장 때는 mark 가 지워지고 글자만 남습니다.
export const PH_OPEN = '<mark data-kind="ph">';
export const FLASH_OPEN = '<mark data-kind="flash">';
const PH_RE = /\{\{([^{}<>\s]{1,12})\}\}/g;

export const hasPlaceholder = (s: string | null | undefined) => /\{\{[^{}<>\s]{1,12}\}\}/.test(s ?? "");
export const placeholderNames = (s: string) => [...new Set([...s.matchAll(PH_RE)].map((m) => m[1]))];

// 강조 표시 벗기기(글자는 그대로). kind 를 주면 그 종류만.
export function unwrapMarks(html: string, kind?: "ph" | "flash"): string {
  const re = kind ? new RegExp(`<mark data-kind="${kind}">((?:(?!</mark>)[\\s\\S])*)</mark>`, "g") : /<mark\b[^>]*>((?:(?!<\/mark>)[\s\S])*)<\/mark>/g;
  return html.replace(re, "$1");
}

// 남은 자리표시를 노란 강조로 감쌈(이미 감싼 것은 한 번만).
export function markPlaceholders(html: string): string {
  return unwrapMarks(html, "ph").replace(PH_RE, (m) => `${PH_OPEN}${m}</mark>`);
}

// 값이 있는 자리표시만 바꿈. html=true 면 값을 HTML 로 이스케이프하고 남은 자리표시는 노란 강조.
export function fillPlaceholders(text: string, values: PlaceholderValues, html = true): string {
  const base = html ? unwrapMarks(text, "ph") : text;
  const out = base.replace(PH_RE, (m, k: string) => {
    const v = values[k];
    return v != null && v.trim() !== "" ? (html ? esc(v.trim()) : v.trim()) : m;
  });
  return html ? markPlaceholders(out) : out;
}

// 오늘(한국 시간) 기준 연도·월 자리표시 값.
export function dateValues(ymd: string): { 연도: string; 월: string } {
  const [y, m] = ymd.split("-");
  return { 연도: y, 월: String(Number(m)) };
}

// ISO 시각 → 한국 시간 연·월.
export function kstYm(iso: string | null | undefined): { y: number; m: number } | null {
  const t = Date.parse(iso ?? "");
  if (!Number.isFinite(t)) return null;
  const k = new Date(t + 9 * 3600_000);
  return { y: k.getUTCFullYear(), m: k.getUTCMonth() + 1 };
}
export const nextYm = ({ y, m }: { y: number; m: number }) => (m === 12 ? { y: y + 1, m: 1 } : { y, m: m + 1 });
export const prevYm = ({ y, m }: { y: number; m: number }) => (m === 1 ? { y: y - 1, m: 12 } : { y, m: m - 1 });

// 지난달 문서 이어 쓰기 — 원문서 달(from)의 'N월'·'YYYY. N.' 을 다음 달로, 12월이면 'YYYY년'도 다음 해로.
//   다른 달 숫자('3월 계획')는 건드리지 않습니다. flash=true 면 바뀐 숫자를 노란 강조로 감쌈(HTML 전용).
export function rollMonth(text: string, from: { y: number; m: number }, opts: { flash?: boolean } = {}): { text: string; count: number } {
  const to = nextYm(from);
  let count = 0;
  const wrap = (s: string) => (opts.flash ? `${FLASH_OPEN}${s}</mark>` : s);
  const out = text.replace(
    /(?<!\d)(\d{4})(\.\s?)(\d{1,2})(?=\.)|(?<!\d)(\d{4})(?=\s*년)|(?<![\d.])(\d{1,2})(?=\s*월)/g,
    (all, y1?: string, sep?: string, m1?: string, y2?: string, m3?: string) => {
      if (y1 && m1) {
        if (Number(y1) !== from.y || Number(m1) !== from.m) return all;
        count++;
        return wrap(`${to.y}${sep}${to.m}`);
      }
      if (y2) {
        if (from.m !== 12 || Number(y2) !== from.y) return all;
        count++;
        return wrap(String(to.y));
      }
      if (m3) {
        if (Number(m3) !== from.m) return all;
        count++;
        return wrap(String(to.m));
      }
      return all;
    },
  );
  return { text: out, count };
}

// 관련근거 넣기 — {{관련근거}} 자리표시 → 이미 있는 '관련근거 :' 줄의 값 → 맨 위 새 줄.
export function applyRelatedBasis(html: string, ref: { doc_no_label: string | null; completed_at: string | null; title: string }): string {
  const v = esc(relatedBasisValue(ref));
  const base = unwrapMarks(html, "ph");
  if (base.includes("{{관련근거}}")) return markPlaceholders(base.replaceAll("{{관련근거}}", v));
  const line = /(<p\b[^>]*>(?:(?!<\/p>)[\s\S])*?관련근거\s*:\s*)((?:(?!<\/p>)[\s\S])*)(<\/p>)/;
  if (line.test(base)) return markPlaceholders(base.replace(line, (_a, head: string, _old: string, tail: string) => `${head}${v}${tail}`));
  return markPlaceholders(`<p>관련근거 : ${v}</p>${base === "<p></p>" ? "" : base}`);
}

// ---------------------------------------------------------------------
// 공문 번호 — 1. → 가. → 1) → 가) (단계 0~3, 들여쓰기 단계와 같음)
// ---------------------------------------------------------------------
const HANGUL_SEQ = "가나다라마바사아자차카타파하";
export const MARKER_LEVELS = 4;
const LEAD = /^[\s 　]*/;

export function markerText(level: number, n: number): string {
  const h = HANGUL_SEQ[(n - 1) % HANGUL_SEQ.length];
  return level === 0 ? `${n}.` : level === 1 ? `${h}.` : level === 2 ? `${n})` : `${h})`;
}

// 문단 글 머리의 번호 — { level, n, start(번호 앞 공백 길이), end(번호+뒤 공백까지) }.
export function markerOf(text: string): { level: number; n: number; start: number; end: number } | null {
  const lead = text.match(LEAD)?.[0].length ?? 0;
  const s = text.slice(lead);
  const pats: [RegExp, number, boolean][] = [
    [/^(\d{1,3})\.(?!\d)[\s ]*/, 0, false],
    [new RegExp(`^([${HANGUL_SEQ}])\\.[\\s\\u00a0]*`), 1, true],
    [/^(\d{1,3})\)[\s ]*/, 2, false],
    [new RegExp(`^([${HANGUL_SEQ}])\\)[\\s\\u00a0]*`), 3, true],
  ];
  for (const [re, level, hangul] of pats) {
    const m = s.match(re);
    if (!m) continue;
    // '가.' 뒤에 글자가 바로 붙으면(예: '가나다.') 번호로 보지 않음
    if (hangul && m[0].length === 2 && s.length > 2 && !/[\s ]/.test(s[2])) continue;
    const n = hangul ? HANGUL_SEQ.indexOf(m[1]) + 1 : Number(m[1]);
    return { level, n, start: lead, end: lead + m[0].length };
  }
  return null;
}

// 앞 문단들(위에서부터 순서대로)을 보고 이 단계의 다음 번호. 더 높은 단계 번호를 만나면 거기서 끊음.
export function nextMarker(prevTexts: string[], level: number): string {
  for (let i = prevTexts.length - 1; i >= 0; i--) {
    const m = markerOf(prevTexts[i]);
    if (!m) continue;
    if (m.level < level) break;
    if (m.level === level) return markerText(level, m.n + 1);
  }
  return markerText(level, 1);
}

// 제목 비교용(공백 무시).
export const squashTitle = (s: string) => s.replace(/\s+/g, "");
