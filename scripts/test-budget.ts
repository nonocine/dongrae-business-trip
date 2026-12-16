// 예산 계산 규칙 — 전용 단계(운영규정 제20조) · 잔액 · 미지급
import { execBalance, execUnpaid, transferLevel, type AccountRef, type ExecRow } from "../lib/financeBudget.shared";

let n = 0;
function assert(c: unknown, m: string) {
  if (!c) throw new Error(m);
  n++;
}
const acc = (g: string, h: string, m: string, s: string): AccountRef => ({ id: `${g}${h}${m}${s}`, org_unit: "G1", side: "expenditure", gwan_name: g, hang_name: h, mok_name: m, semok_name: s, sort_order: 0 });
assert(transferLevel(acc("사무비", "운영비", "여비", "-"), acc("사업비", "홍보사업비", "디지털홍보", "-")) === "gwan", "관 사이");
assert(transferLevel(acc("사업비", "교육문화사업비", "강사비", "-"), acc("사업비", "홍보사업비", "디지털홍보", "-")) === "hang", "항 사이");
assert(transferLevel(acc("사업비", "교육문화사업비", "강사비", "-"), acc("사업비", "교육문화사업비", "운영비", "-")) === "mok", "목 사이");
assert(transferLevel(acc("사업비", "청소년활동사업비", "상상플러스", "A"), acc("사업비", "청소년활동사업비", "상상플러스", "B")) === "semok", "세목 사이");
const r: ExecRow = { key: "k", account: acc("a", "b", "c", "d"), funding_source_id: null, funding_name: "", original: 1000, budget: 1300, plan: [], committed: 900, pending: 0, spent: 600, monthly: [] };
assert(execBalance(r) === 400, "잔액 = 현액 − 계약");
assert(execUnpaid(r) === 300, "미지급 = 계약 − 지출");
console.log(`test-budget: ok (${n})`);

// 수입결의 붙여넣기
import { parsePastedRows } from "../lib/financeRevenue.shared";
const pasted = parsePastedRows("신청자\t입금자\t적요\t금액\t비고\n김산하\t김산하\t12월 바이올린 연습부\t50,000\t\n박준영\t박준영 어머니\t환불\t-323750\t우당탕\n\n");
if (pasted.length !== 2 || pasted[0].amount !== 50000 || pasted[1].amount !== -323750 || pasted[1].note !== "우당탕") throw new Error("붙여넣기 해석");
console.log("test-budget: paste ok");
