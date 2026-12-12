// ERP 전자결재 목록의 결재 칸 — 칸 머리 '협조김혜지팀장'·'담당김민정팀원'·'결재박준우팀장'(구분+이름+직급),
//   칸 안은 결재한 칸만 도장(없으면 이름), 전결·대결·후결·반려는 작은 표시. (서버·클라이언트 공용, 상태 없음)
//   PC: 표 / 휴대폰: compact 로 작은 원 도장 줄. 결재함 목록·결재판·작성 화면 미리보기가 모두 이 컴포넌트.
//   모양(2026-12): 선 1px #6b7a8c · 머리 줄 #e3eaf4 · 지금 차례 칸 노란 테두리 2px · 전결·대결은 작은 붉은 글자.
import { listStampOrder, type ApprovalLine } from "@/lib/approval";

export type StampLine = Pick<
  ApprovalLine,
  "id" | "seq" | "role" | "slot_label" | "approver_name" | "approver_rank" | "status" | "acted_as" | "decided_at" | "proxy_for_name" | "post_confirmed_at" | "skip_reason"
> & { stampUrl: string | null };

// 칸 머리 — 대결된 칸은 원 결재자 기준(관장 칸에 대결자 도장).
function head(l: StampLine) {
  const kind = l.role === "cooperate" ? "협조" : l.role === "draft" ? "담당" : "결재";
  if (l.acted_as === "proxy") return { kind, name: l.proxy_for_name ?? "", rank: l.slot_label ?? "" };
  return { kind, name: l.approver_name ?? "", rank: l.approver_rank ?? l.slot_label ?? "" };
}

function mark(l: StampLine): { text: string; tone: "red" | "navy" | "muted" } | null {
  if (l.status === "rejected") return { text: "반려", tone: "red" };
  if (l.acted_as === "final") return { text: "전결", tone: "red" };
  if (l.acted_as === "proxy") return { text: l.post_confirmed_at ? "대결·후결" : "대결", tone: "red" };
  if (l.status === "skipped") return { text: l.skip_reason === "after_final" ? "전결" : "생략", tone: "muted" };
  if (l.status === "pending") return { text: l.role === "cooperate" ? "협조중" : "결재중", tone: "navy" };
  if (l.status === "waiting" && l.role === "draft") return { text: "기안", tone: "muted" };
  return null;
}
// 지금 차례 칸 — 결재 대기(pending) 중인 결재 칸.
const isTurn = (l: StampLine) => l.status === "pending" && l.role === "approve";
const TONE = { red: "text-stamp", navy: "text-navy", muted: "text-ink-muted" } as const;

function StampFace({ l, size }: { l: StampLine; size: "sm" | "md" }) {
  const box = size === "md" ? "h-10 w-10" : "h-7 w-7";
  if (l.status !== "approved") {
    if (l.status === "skipped" && l.skip_reason === "after_final") return <span className="text-ink-muted">／</span>;
    return null;
  }
  if (l.stampUrl)
    // eslint-disable-next-line @next/next/no-img-element -- 비공개 버킷 도장(짧은 서명 URL)
    return <img src={l.stampUrl} alt={`${l.approver_name ?? ""} 도장`} className={`${box} object-contain`} loading="lazy" />;
  return <span className={`${size === "md" ? "text-xs" : "text-[10px]"} font-semibold text-stamp`}>{l.approver_name}</span>;
}

export default function StampTable({ lines, compact = false }: { lines: StampLine[]; compact?: boolean }) {
  const cols = listStampOrder(lines);
  if (!cols.length) return null;
  if (compact)
    return (
      <ul className="flex flex-wrap items-center gap-1.5" aria-label="결재 칸">
        {cols.map((l) => {
          const h = head(l);
          const m = mark(l);
          return (
            <li key={l.id} className="flex flex-col items-center" title={`${h.kind} ${h.name} ${h.rank}${m ? ` · ${m.text}` : ""}`}>
              <span
                className={`flex h-8 w-8 items-center justify-center overflow-hidden rounded-full ${isTurn(l) ? "border-2 border-turn bg-white" : l.status === "approved" ? "border border-stamp/50 bg-white" : l.status === "rejected" ? "border border-stamp bg-stamp-soft" : "border border-grid-line/60 bg-white"}`}
              >
                <StampFace l={l} size="sm" />
              </span>
              <span className="mt-0.5 max-w-12 truncate text-[9px] leading-none text-ink-muted">
                {h.kind === "결재" ? h.rank || h.name : h.kind}
              </span>
            </li>
          );
        })}
      </ul>
    );
  return (
    <table className="border-collapse border border-grid-line text-center" aria-label="결재 칸">
      <thead>
        <tr>
          {cols.map((l) => {
            const h = head(l);
            return (
              <th
                key={l.id}
                scope="col"
                className="w-16 border border-grid-line bg-grid-head px-0.5 py-0.5 text-[10px] font-normal leading-tight text-ink"
              >
                <span className="font-semibold">{h.kind}</span>
                <span className="block truncate">
                  {h.name}
                  {h.rank}
                </span>
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody>
        <tr>
          {cols.map((l) => {
            const m = mark(l);
            return (
              <td
                key={l.id}
                className={`relative h-12 w-16 border border-grid-line bg-white p-0.5 align-middle ${isTurn(l) ? "outline-2 -outline-offset-2 outline-turn" : ""}`}
                aria-current={isTurn(l) ? "step" : undefined}
              >
                <div className="flex h-full items-center justify-center">
                  <StampFace l={l} size="md" />
                </div>
                {m && <span className={`absolute right-0.5 top-0 text-[9px] font-semibold ${TONE[m.tone]}`}>{m.text}</span>}
              </td>
            );
          })}
        </tr>
      </tbody>
    </table>
  );
}
