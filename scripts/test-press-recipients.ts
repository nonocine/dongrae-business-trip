// 보도자료 받는 사람 고르기·태그·기자 구분 시험.
import { parseTags, pickRecipients, pressRelation, DEFAULT_RECIPIENT_FILTER } from "../lib/press";

let n = 0;
const eq = (g: unknown, w: unknown, m: string) => {
  if (JSON.stringify(g) !== JSON.stringify(w)) throw new Error(`${m}\n got ${JSON.stringify(g)}\n want ${JSON.stringify(w)}`);
  n++;
};
const R = (id: string, email: string | null, receive: boolean, count: number, tags: string[] = []) => ({ id, email, receive_press_release: receive, article_count: count, tags });
const reps = [R("a", "A@x.kr", true, 8, ["청소년"]), R("b", "b@x.kr", true, 0), R("c", "c@x.kr", false, 2, ["교육"]), R("d", null, true, 5), R("e", "a@x.kr", true, 1)];
const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

eq(ids(pickRecipients(reps, DEFAULT_RECIPIENT_FILTER)), ["a", "b"], "받기 체크 전체(이메일 없음·같은 이메일 제외)");
eq(ids(pickRecipients(reps, { ...DEFAULT_RECIPIENT_FILTER, base: "wrote" })), ["a", "c"], "기사 실어 준 기자");
eq(ids(pickRecipients(reps, { ...DEFAULT_RECIPIENT_FILTER, base: "regular" })), ["a"], "단골");
eq(ids(pickRecipients(reps, { base: "receive", tags: ["청소년"], add: [], remove: [] })), ["a"], "태그");
eq(ids(pickRecipients(reps, { base: "none", tags: [], add: ["c"], remove: [] })), ["c"], "직접 고르기");
eq(ids(pickRecipients(reps, { base: "receive", tags: [], add: ["c"], remove: ["a", "e"] })), ["b", "c"], "더하기·빼기");
eq(parseTags("청소년, 교육 #부산,청소년"), ["청소년", "교육", "부산"], "태그 나누기");
eq([pressRelation({ article_count: 3 }), pressRelation({ article_count: 1 }), pressRelation({ article_count: 0 })], ["regular", "wrote", "send_only"], "구분");
console.log(`test-press-recipients: ok (${n})`);
