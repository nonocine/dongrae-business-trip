// 결재판 문서 모양(서버 컴포넌트) — 화면 보기와 인쇄(A4 센터 양식)가 같이 씁니다.
//   위: 결재 칸(담당 | 팀장 | 부장 | 관장 — 직급·도장(없으면 이름)·시각·전결/대결/후결)
//   협조 줄(의견) · 문서 정보 · 본문(서버에서 정리된 HTML).
import { approveLines, cooperateLabel, cooperateLines, draftLine, lineMark, RETENTIONS, type ApprovalLine } from "@/lib/approval";
import type { ApprovalDoc } from "@/lib/approvalServer";

const fmt = (iso: string | null, withTime = true) =>
  iso
    ? new Intl.DateTimeFormat("ko-KR", {
        timeZone: "Asia/Seoul",
        year: "2-digit",
        month: "2-digit",
        day: "2-digit",
        ...(withTime ? { hour: "2-digit", minute: "2-digit", hour12: false } : {}),
      }).format(new Date(iso))
    : "";

export const ORG_NAME: Record<string, string> = { G1: "동래구청소년센터", G3: "동래구청소년센터 방과후아카데미" };

function StampCell({ line, stampUrl, showStamp }: { line: ApprovalLine; stampUrl?: string; showStamp: boolean }) {
  const done = line.status === "approved";
  const mark = lineMark(line);
  const rankLabel = line.role === "draft" ? "담당" : line.acted_as === "proxy" ? (line.slot_label ?? "결재") : (line.approver_rank ?? line.slot_label ?? "결재");
  return (
    <td className="w-24 border border-ink/60 p-0 text-center align-top">
      <div className="border-b border-ink/60 bg-surface/60 py-0.5 text-xs font-semibold print:bg-transparent">{rankLabel}</div>
      <div className="flex h-16 flex-col items-center justify-center px-1">
        {done ? (
          showStamp && stampUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- 짧은 서명 URL(비공개 버킷) 도장 이미지
            <img src={stampUrl} alt={`${line.approver_name ?? ""} 도장`} className="h-12 w-12 object-contain" />
          ) : (
            <span className="text-sm font-semibold">{line.approver_name}</span>
          )
        ) : line.status === "skipped" ? (
          <span className="text-lg text-ink-muted">／</span>
        ) : line.status === "rejected" ? (
          <span className="text-sm font-bold text-stamp">반려</span>
        ) : (
          <span className="text-xs text-ink-muted">{line.approver_name}</span>
        )}
      </div>
      <div className="min-h-8 border-t border-ink/30 px-0.5 py-0.5 text-[10px] leading-tight text-ink-muted">
        {line.acted_as === "proxy" && <div className="font-semibold text-ink">대결 {line.approver_name}</div>}
        {line.acted_as === "final" && <div className="font-semibold text-ink">전결</div>}
        {line.status === "skipped" && <div>{mark}</div>}
        {line.status === "pending" && <div>{mark}</div>}
        {line.decided_at && <div>{fmt(line.decided_at)}</div>}
        {line.acted_as === "proxy" && <div>{line.post_confirmed_at ? `후결 ${fmt(line.post_confirmed_at, false)}` : "후결 대기"}</div>}
      </div>
    </td>
  );
}

export default function ApprovalSheet({
  doc,
  stampUrls,
  showStamp = true,
  print = false,
}: {
  doc: ApprovalDoc;
  stampUrls: Record<string, string>;
  showStamp?: boolean;
  print?: boolean;
}) {
  const d = draftLine(doc.lines);
  const cols = [...(d ? [d] : []), ...approveLines(doc.lines)];
  const coops = cooperateLines(doc.lines);
  const retention = RETENTIONS.find((r) => r.value === doc.retention)?.label ?? "-";
  return (
    <article className={print ? "approval-print" : ""}>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-xs text-ink-muted">{ORG_NAME[doc.org_unit] ?? ORG_NAME.G1}</p>
          <h2 className="mt-1 text-center text-2xl font-bold tracking-widest text-ink print:text-3xl">기 안 문</h2>
        </div>
        <table className="border-collapse bg-card" aria-label="결재 칸">
          <tbody>
            <tr>
              <th className="w-6 border border-ink/60 px-1 text-xs font-semibold [writing-mode:vertical-rl]" scope="row">
                결재
              </th>
              {cols.map((l) => (
                <StampCell key={l.id} line={l} stampUrl={stampUrls[l.id]} showStamp={showStamp} />
              ))}
            </tr>
          </tbody>
        </table>
      </header>

      {coops.length > 0 && (
        <table className="mt-3 w-full border-collapse text-sm" aria-label="협조">
          <tbody>
            {coops.map((c) => (
              <tr key={c.id}>
                <th scope="row" className="w-16 border border-ink/40 bg-surface/60 px-2 py-1 text-xs font-semibold print:bg-transparent">
                  협조
                </th>
                <td className="w-40 border border-ink/40 px-2 py-1">
                  {c.approver_name} <span className="text-xs text-ink-muted">{c.approver_rank ?? ""}</span>
                </td>
                <td className="border border-ink/40 px-2 py-1">
                  <span className="mr-2 text-xs text-ink-muted">[{cooperateLabel(c, doc.status)}]</span>
                  {c.comment}
                  {c.decided_at && <span className="ml-2 text-xs text-ink-muted">{fmt(c.decided_at)}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <table className="mt-3 w-full border-collapse text-sm" aria-label="문서 정보">
        <tbody>
          <tr>
            <th scope="row" className="w-24 border border-ink/40 bg-surface/60 px-2 py-1 text-xs print:bg-transparent">
              문서번호
            </th>
            <td className="border border-ink/40 px-2 py-1">{doc.doc_no_label ?? "(완료 때 부여)"}</td>
            <th scope="row" className="w-24 border border-ink/40 bg-surface/60 px-2 py-1 text-xs print:bg-transparent">
              시행일자
            </th>
            <td className="border border-ink/40 px-2 py-1">{fmt(doc.completed_at, false) || "-"}</td>
          </tr>
          <tr>
            <th scope="row" className="border border-ink/40 bg-surface/60 px-2 py-1 text-xs print:bg-transparent">
              기안자
            </th>
            <td className="border border-ink/40 px-2 py-1">
              {doc.drafter_name}
              {doc.drafter_department ? ` (${doc.drafter_department})` : ""}
            </td>
            <th scope="row" className="border border-ink/40 bg-surface/60 px-2 py-1 text-xs print:bg-transparent">
              기안일자
            </th>
            <td className="border border-ink/40 px-2 py-1">{fmt(doc.submitted_at ?? doc.created_at, false)}</td>
          </tr>
          <tr>
            <th scope="row" className="border border-ink/40 bg-surface/60 px-2 py-1 text-xs print:bg-transparent">
              보존기간
            </th>
            <td className="border border-ink/40 px-2 py-1">{retention}</td>
            <th scope="row" className="border border-ink/40 bg-surface/60 px-2 py-1 text-xs print:bg-transparent">
              공개 여부
            </th>
            <td className="border border-ink/40 px-2 py-1">{doc.visibility === "secret" ? "보안" : "공개"}</td>
          </tr>
          <tr>
            <th scope="row" className="border border-ink/40 bg-surface/60 px-2 py-1 text-xs print:bg-transparent">
              제목
            </th>
            <td colSpan={3} className="border border-ink/40 px-2 py-1 font-semibold">
              {doc.title}
            </td>
          </tr>
        </tbody>
      </table>

      <div className="approval-body mt-4 min-h-40 text-[15px]" dangerouslySetInnerHTML={{ __html: doc.html }} />

      {doc.attachments.length > 0 && print && (
        <div className="mt-6 text-sm">
          <p className="font-semibold">붙임</p>
          <ol className="list-decimal pl-6">
            {doc.attachments.map((a) => (
              <li key={a.path}>{a.name}</li>
            ))}
          </ol>
        </div>
      )}
      {print && <p className="mt-8 text-center text-lg font-bold tracking-widest">{ORG_NAME[doc.org_unit] ?? ORG_NAME.G1}</p>}
    </article>
  );
}
