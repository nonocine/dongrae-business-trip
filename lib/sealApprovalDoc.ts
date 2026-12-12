// 직인 증서 신청 → 전자결재 문서 본문(HTML). 순수 함수 — 서버·시험 공용.
import { sealDocTypeLabel, type SealItemDef, type SealItemValue } from "./sealRegister";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export type SealDocSource = {
  docType: string;
  title: string;
  certDate: string; // YYYY-MM-DD
  purpose: string | null;
  defs: SealItemDef[];
  recipients: { name: string; items: SealItemValue[]; body: string }[];
};

export function sealApprovalTitle(s: SealDocSource): string {
  const n = s.recipients.length;
  const who = n === 0 ? "" : n === 1 ? s.recipients[0].name : `${s.recipients[0].name} 외 ${n - 1}명`;
  return `${s.title || sealDocTypeLabel(s.docType)} 발급(직인 사용)의 건${who ? ` — ${who}` : ""}`.slice(0, 200);
}

export function sealApprovalHtml(s: SealDocSource): string {
  const label = sealDocTypeLabel(s.docType);
  const [y, m, d] = s.certDate.split("-").map(Number);
  const date = y ? `${y}. ${m}. ${d}.` : s.certDate;
  const common = s.defs.filter((x) => x.scope === "common" && !x.isName && (x.value ?? "").trim());
  const personCols = s.defs.filter((x) => x.scope === "person" && !x.isName);
  const nameCol = s.defs.find((x) => x.isName)?.label.replace(/\s+/g, "") ?? "성명";
  const p = (t: string) => `<p>${t}</p>`;
  const out: string[] = [];
  out.push(p(`1. 아래와 같이 ${esc(label)}을(를) 발급하고 직인을 사용하고자 합니다.`));
  if (s.purpose) out.push(p(`　가. 용도 : ${esc(s.purpose)}`));
  out.push(p(`　${s.purpose ? "나" : "가"}. 증서 : ${esc(s.title || label)} (증서 날짜 ${date})`));
  let k = s.purpose ? 2 : 1;
  const H = "가나다라마바사아자차카타파하";
  for (const c of common) {
    k++;
    out.push(p(`　${H[k] ?? "-"}. ${esc(c.label.replace(/\s+/g, ""))} : ${esc(c.value ?? "")}`));
  }
  k++;
  out.push(p(`　${H[k] ?? "-"}. 대상 : ${s.recipients.length}명 (아래 표)`));
  out.push(p(`2. 발급 번호는 결재 완료 때 직인사용대장에 자동으로 매겨집니다.`));
  const head = ["연번", nameCol, ...personCols.map((c) => c.label.replace(/\s+/g, ""))];
  const rows = s.recipients.map((r, i) => {
    const vals = personCols.map((c) => r.items.find((it) => it.label === c.label)?.value ?? "");
    return `<tr>${[String(i + 1), r.name, ...vals].map((v) => `<td>${esc(v)}</td>`).join("")}</tr>`;
  });
  out.push(`<table><tbody><tr>${head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr>${rows.join("")}</tbody></table>`);
  if (s.recipients[0]?.body) out.push(p(`※ 증서 문구(첫 번째 대상자) : ${esc(s.recipients[0].body).replace(/\n/g, " ")}`));
  out.push(p("붙임　대상자 명단 1부(본문 표).　끝."));
  return out.join("");
}
