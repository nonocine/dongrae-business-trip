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
