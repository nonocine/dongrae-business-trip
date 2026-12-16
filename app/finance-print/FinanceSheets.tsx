// 지출결의서·수입결의서 인쇄 양식(ERP 서식 모양, A4 한 장) — 서버 컴포넌트.
//   결재란: 결재 문서의 결재 줄(직급·이름·도장·날짜). 결재 문서가 없으면(예시·이관 자료) 빈 칸.
//   행위일: 결의서에 기록된 날짜와 행위자.
import type { ApprovalLine } from "@/lib/approval";
import { CENTER } from "@/app/(app)/approvals/ApprovalSheet";

export type SheetLines = { lines: ApprovalLine[]; stamps: Record<string, string> } | null;
export type AccountPath = { org: string; gwan: string | null; hang: string | null; mok: string | null; semok: string | null };

const cell = "border border-ink/70 px-2 py-1";
const head = `${cell} bg-[#f3f4f6] text-center font-semibold`;
const box = "border border-ink/70 p-0 align-top";
const dot = (iso: string | null | undefined) => (iso ? iso.slice(0, 10).replaceAll("-", ".") : "");
const semokOf = (s: string | null) => (s && !/미지정/.test(s) ? s : "");

// 결재 칸들 — 결재 줄(기안·결재)을 왼쪽부터. 없으면 기본 이름표만.
function ApprovalBoxes({ data, fallback }: { data: SheetLines; fallback: string[] }) {
  const lines = data?.lines.filter((l) => l.role === "draft" || l.role === "approve") ?? [];
  const boxes = lines.length
    ? lines.map((l) => ({
        label: l.role === "draft" ? "담당" : (l.slot_label ?? l.approver_rank ?? "결재"),
        name: l.approver_name ?? "",
        stamp: l.status === "approved" || l.role === "draft" ? data?.stamps[l.id] : undefined,
        date: l.decided_at,
        tag: l.acted_as === "final" ? "전결" : l.acted_as === "proxy" ? "대결" : l.status === "rejected" ? "반려" : "",
      }))
    : fallback.map((label) => ({ label, name: "", stamp: undefined as string | undefined, date: null as string | null, tag: "" }));
  return (
    <>
      {boxes.map((b, i) => (
        <td key={i} className={`${box} w-[60px]`}>
          <div className="border-b border-ink/70 bg-[#f3f4f6] py-0.5 text-center text-[11px] font-semibold">{b.label}</div>
          <div className="flex h-[56px] flex-col items-center justify-center">
            {b.stamp ? (
              // eslint-disable-next-line @next/next/no-img-element -- 비공개 버킷 도장(짧은 서명 URL)
              <img src={b.stamp} alt={`${b.name} 도장`} className="h-8 w-8 object-contain" />
            ) : (
              <span className="text-[11px]">{b.name}</span>
            )}
            {b.tag && <span className="text-[10px] font-bold text-stamp">{b.tag}</span>}
          </div>
          <div className="border-t border-ink/70 py-0.5 text-center text-[10px] text-ink-muted">{b.date ? dot(b.date).slice(5) : ""}</div>
        </td>
      ))}
    </>
  );
}

function ActionBoxes({ items }: { items: { label: string; date: string | null; actor?: string | null; text?: string }[] }) {
  return (
    <>
      {items.map((it) => (
        <td key={it.label} className={`${box} w-[86px]`}>
          <div className="border-b border-ink/70 bg-[#f3f4f6] py-0.5 text-center text-[10px] font-semibold whitespace-nowrap">{it.label}</div>
          <div className="flex h-[56px] flex-col items-center justify-center text-[11px]">
            <span>{it.text ?? dot(it.date)}</span>
            {it.actor && <span className="text-[10px] text-ink-muted">{it.actor}</span>}
          </div>
          <div className="border-t border-ink/70 py-0.5 text-[10px]">&nbsp;</div>
        </td>
      ))}
    </>
  );
}

function Title({ text, no }: { text: string; no: string | null }) {
  return (
    <div className="mb-3 flex items-end justify-between">
      <h1 className="text-[30px] font-bold tracking-[0.6em]">{text}</h1>
      <div className="border border-ink/70 px-3 py-1 text-sm">{no ?? "번호 없음(결재 전)"}</div>
    </div>
  );
}

export type ExpenseSheetData = {
  no: string | null;
  payOrderNo: string | null;
  account: AccountPath;
  fundingName: string | null;
  amount: number;
  amountKorean: string;
  summary: string;
  content: string | null;
  paymentMethod: string | null;
  payee: string | null;
  bank: string | null;
  last4: string | null;
  items: { item: string; qty: number; unit_price: number; amount: number; note: string }[];
  attachments: string[];
  needsContract: boolean;
  needsInspection: boolean;
  dates: { initiated: string | null; cause: string | null; payInit: string | null; ledger: string | null; ordered: string | null };
  actors: Record<string, string>;
  cause: SheetLines;
  pay: SheetLines;
  orgName: string;
  sample: boolean;
};

export function ExpenseSheet({ d }: { d: ExpenseSheetData }) {
  return (
    <section className="finance-a4 flex h-full flex-col text-[14px] leading-snug text-ink">
      {d.sample && <p className="mb-2 text-center text-xs font-bold text-stamp">예시 자료 — ERP 지결을 옮겨 만든 양식 확인용입니다(결재 없음).</p>}
      <Title text="지출결의서" no={d.no} />
      <table className="mb-2 w-full border-collapse">
        <tbody>
          <tr>
            <td className={`${head} w-[26px] text-[11px] [writing-mode:vertical-rl]`}>원인행위</td>
            <ApprovalBoxes data={d.cause} fallback={["담당", "부장", "관장"]} />
            <ActionBoxes
              items={[
                { label: "발의", date: d.dates.initiated, actor: d.actors.initiated },
                { label: "원인행위부기재", date: d.dates.cause, actor: d.actors.cause },
                { label: "계약", date: null, text: d.needsContract ? "필요" : "-" },
                { label: "검수", date: null, text: d.needsInspection ? "필요" : "-" },
              ]}
            />
          </tr>
        </tbody>
      </table>
      <table className="mb-3 w-full border-collapse">
        <tbody>
          <tr>
            <td className={`${head} w-[26px] text-[11px] [writing-mode:vertical-rl]`}>지출</td>
            <ApprovalBoxes data={d.pay} fallback={["담당자", "지출원", "관장"]} />
            <ActionBoxes
              items={[
                { label: "발의", date: d.dates.payInit, actor: d.actors.payInit },
                { label: "지출부기재", date: d.dates.ledger, actor: d.actors.ledger },
                { label: "지급명령발행", date: d.dates.ordered, actor: d.actors.ordered },
                { label: "지급명령번호", date: null, text: d.payOrderNo ?? "" },
              ]}
            />
          </tr>
        </tbody>
      </table>
      <table className="w-full border-collapse">
        <tbody>
          <tr>
            <th className={`${head} w-[96px]`}>세출과목</th>
            <td className={cell} colSpan={3}>
              {d.orgName} · 관 {d.account.gwan ?? ""} · 항 {d.account.hang ?? ""} · 목 {d.account.mok ?? ""}
              {semokOf(d.account.semok) ? ` · 세목 ${semokOf(d.account.semok)}` : ""}
            </td>
          </tr>
          {d.fundingName && (
            <tr>
              <th className={head}>예산출처</th>
              <td className={cell} colSpan={3}>
                {d.fundingName}
              </td>
            </tr>
          )}
          <tr>
            <th className={head}>금 액</th>
            <td className={`${cell} text-[15px] font-bold`} colSpan={3}>
              {d.amountKorean} (₩{d.amount.toLocaleString()})
            </td>
          </tr>
          <tr>
            <th className={head}>적 요</th>
            <td className={cell} colSpan={3}>
              {d.summary}
            </td>
          </tr>
          <tr>
            <th className={head}>내 용</th>
            <td className={`${cell} h-[110px] whitespace-pre-wrap align-top`} colSpan={3}>
              {d.content ?? ""}
            </td>
          </tr>
          <tr>
            <th className={head}>결제방법</th>
            <td className={cell}>{d.paymentMethod ?? ""}</td>
            <th className={`${head} w-[96px]`}>받는 분</th>
            <td className={cell}>
              {[d.payee, d.bank, d.last4 ? `계좌 끝 ${d.last4}` : null].filter(Boolean).join(" · ")}
            </td>
          </tr>
        </tbody>
      </table>
      <p className="mt-3 mb-1 text-sm font-semibold">지출명세</p>
      <div className="min-h-0 flex-1">
      <table className="h-full w-full border-collapse text-[13px]">
        <thead>
          <tr className="h-8">
            <th className={`${head} w-[48px] whitespace-nowrap`}>연번</th>
            <th className={head}>품목</th>
            <th className={`${head} w-[56px]`}>수량</th>
            <th className={`${head} w-[96px]`}>단가</th>
            <th className={`${head} w-[104px]`}>금액</th>
            <th className={`${head} w-[120px]`}>비고</th>
          </tr>
        </thead>
        <tbody>
          {(d.items.length ? d.items : [{ item: d.summary, qty: 1, unit_price: d.amount, amount: d.amount, note: "" }]).map((it, i) => (
            <tr key={i} className="h-7">
              <td className={`${cell} text-center`}>{i + 1}</td>
              <td className={cell}>{it.item}</td>
              <td className={`${cell} text-right`}>{it.qty}</td>
              <td className={`${cell} text-right`}>{it.unit_price.toLocaleString()}</td>
              <td className={`${cell} text-right`}>{it.amount.toLocaleString()}</td>
              <td className={cell}>{it.note}</td>
            </tr>
          ))}
          {/* 빈 줄 — 남는 높이를 채워 표가 바닥까지 내려옵니다 */}
          <tr className="h-full">
            <td className={cell} />
            <td className={cell} />
            <td className={cell} />
            <td className={cell} />
            <td className={cell} />
            <td className={cell} />
          </tr>
          <tr className="h-8">
            <td className={`${head}`} colSpan={4}>
              합 계
            </td>
            <td className={`${cell} text-right font-bold`}>{d.amount.toLocaleString()}</td>
            <td className={cell} />
          </tr>
        </tbody>
      </table>
      </div>
      <p className="mt-3 text-[13px]">첨부: {d.attachments.length ? d.attachments.join(", ") : "없음"}</p>
      <p className="mt-6 text-center text-[19px] font-bold tracking-widest">{CENTER.name}</p>
    </section>
  );
}

export type RevenueSheetData = {
  no: string | null;
  account: AccountPath;
  fundingName: string | null;
  bankLabel: string | null;
  amount: number;
  amountKorean: string;
  summary: string;
  applicant: string | null;
  payer: string | null;
  note: string | null;
  electronic: boolean;
  dates: { initiated: string | null; receipt: string | null; ledger: string | null; deposited: string | null };
  lines: SheetLines;
  orgName: string;
  sample: boolean;
};

export function RevenueSheet({ d }: { d: RevenueSheetData }) {
  return (
    <section className="finance-a4 flex h-full flex-col text-[14px] leading-snug text-ink">
      {d.sample && <p className="mb-2 text-center text-xs font-bold text-stamp">예시 자료 — 양식 확인용입니다(결재 없음).</p>}
      <Title text="수입결의서" no={d.no} />
      <table className="mb-3 w-full border-collapse">
        <tbody>
          <tr>
            <td className={`${head} w-[26px] text-[11px] [writing-mode:vertical-rl]`}>결재</td>
            <ApprovalBoxes data={d.lines} fallback={["담당", "팀장", "관장"]} />
            <ActionBoxes
              items={[
                { label: "발의", date: d.dates.initiated },
                { label: "접수대장등기", date: d.dates.receipt },
                { label: "계정원장등기", date: d.dates.ledger },
                { label: "금융기관예치", date: d.dates.deposited },
              ]}
            />
          </tr>
        </tbody>
      </table>
      <table className="h-full w-full flex-1 border-collapse">
        <tbody>
          <tr className="h-16">
            <th className={`${head} w-[110px]`}>세입과목</th>
            <td className={`${cell} px-4`} colSpan={3}>
              {d.orgName} · 관 {d.account.gwan ?? ""} · 항 {d.account.hang ?? ""} · 목 {d.account.mok ?? ""}
              {semokOf(d.account.semok) ? ` · 세목 ${semokOf(d.account.semok)}` : ""}
            </td>
          </tr>
          {(d.fundingName || d.bankLabel) && (
            <tr className="h-14">
              <th className={head}>예산출처</th>
              <td className={`${cell} px-4`}>{d.fundingName ?? ""}</td>
              <th className={`${head} w-[110px]`}>입금 통장</th>
              <td className={`${cell} px-4`}>{d.bankLabel ?? ""}</td>
            </tr>
          )}
          <tr className="h-20">
            <th className={head}>금 액</th>
            <td className={`${cell} px-4 text-[18px] font-bold`} colSpan={3}>
              {d.amountKorean} (₩{d.amount.toLocaleString()})
            </td>
          </tr>
          <tr className="h-20">
            <th className={head}>적 요</th>
            <td className={`${cell} px-4 text-[16px]`} colSpan={3}>
              {d.summary}
            </td>
          </tr>
          <tr className="h-full">
            <th className={head}>비 고</th>
            <td className={`${cell} h-full px-6 pt-10 align-top text-[15px] leading-8`} colSpan={3}>
              {d.applicant && <div>신청자: {d.applicant}</div>}
              {d.payer && <div>입금자: {d.payer}</div>}
              {d.note && <div>내　용: {d.note}</div>}
              <div className="text-ink-muted">구　분: {d.electronic ? "전자(계좌이체·카드)" : "비전자"}</div>
            </td>
          </tr>
        </tbody>
      </table>
      <p className="mt-6 text-center text-[19px] font-bold tracking-widest">{CENTER.name}</p>
    </section>
  );
}
