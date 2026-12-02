// 공고 상세 글 → 표시 블록(lib/recruitmentPublicFormat parseDetailText) 검증.
//   실행: npm run test:recruitment-public-format
import { parseDetailText } from "../lib/recruitmentPublicFormat";

let passed = 0;
function assert(cond: unknown, message: string) {
  if (!cond) throw new Error(`FAIL: ${message}`);
  passed++;
}
const kinds = (t: string) => parseDetailText(t).map((b) => b.kind).join(",");
const texts = (t: string) => parseDetailText(t).map((b) => ("text" in b ? b.text : "")).join("|");

assert(texts("- 첫째\n* 둘째\n• 셋째\n· 넷째\nㆍ다섯째\n1. 여섯째\n2) 일곱째\n① 여덟째") === "첫째|둘째|셋째|넷째|다섯째|여섯째|일곱째|여덟째", "머리 기호 떼기");
assert(kinds("- a\n- b") === "item,item", "기호 줄 = 항목");
assert(kinds("* 법적인 판단 영역:\n  - 범죄경력\n  - 결격사유") === "heading,item,item", "콜론 소제목 + 들여쓴 항목");
assert(parseDetailText("* 법적인 판단 영역:\n  - 범죄경력")[1].kind === "item" && (parseDetailText("* 법적인 판단 영역:\n  - 범죄경력")[1] as { sub: boolean }).sub, "들여쓴 줄은 안쪽 항목");
assert(kinds("* 법적인 판단 영역\n  - 범죄경력") === "heading,item", "다음 줄이 들여쓰기면 소제목");
assert(kinds("① 공통 (모든 분야)\n- a") === "heading,item", "괄호로 끝나는 짧은 기호 줄 = 소제목");
assert(kinds("- a\n\n\n- b") === "item,gap,item", "빈 줄 여러 개 = 간격 하나");
assert(kinds("- a\n\n") === "item", "끝 빈 줄 없음");
const para = "서로를 위해 솔직하게 적었어요. 해당되는 분은 지원을 다시 생각해 주세요.";
assert(kinds(`- a\n${para}`) === "item,para", "기호 없는 긴 안내 문장 = 문단");
assert(kinds("주 5일 근무\n4대 보험") === "item,item", "기호 없는 짧은 줄 = 항목");
assert(kinds("근무 조건:") === "heading", "기호 없어도 콜론으로 끝나는 짧은 줄 = 소제목");
assert(parseDetailText("").length === 0 && parseDetailText(null).length === 0, "빈 글");
assert(kinds("- 1년 이상 근무 경력이 있는 분 (청소년 분야 우대)는 아주 길게 설명된 항목이라 소제목이 아니에요)") === "item", "긴 기호 줄은 괄호로 끝나도 항목");

console.log(`✓ recruitment-public-format: ${passed}개 확인 통과`);
