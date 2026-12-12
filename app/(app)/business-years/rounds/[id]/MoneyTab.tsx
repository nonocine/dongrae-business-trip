"use client";

// 회차 상세 > [돈·문서] — 이 회차에 연결된 결의서(수입·지출)·결재 문서, 같은 사업 문서 연결/해제.
//   '같은 사업' = 문서의 사업(business_program_id)과 회계연도가 이 회차의 연도별 사업과 같은 것.
//   수입·지출 합계는 작성 중·반려·취소를 뺀 금액입니다(v_round_summary 와 같은 기준).
import { useCallback, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { btnSecondary, cardCls, tableHeadCls, tableRowCls } from "@/lib/ui";
import { won } from "@/lib/businessYearOptions";
import type { Round, RoundBrief, RoundDoc, RoundDocKind } from "@/lib/businessRoundOptions";
import type { RoundDocs } from "@/lib/businessRoundData";
import { getRoundDocs, linkRoundDoc } from "../../roundActions";
import { MsgLine, type Msg } from "../../shared";

const KIND_LABEL: Record<RoundDocKind, string> = {
  expenditure: "지출결의",
  revenue: "수입결의",
  approval: "결재 문서",
};

export default function MoneyTab({ round, brief }: { round: Round; brief: RoundBrief | null }) {
  const router = useRouter();
  const [docs, setDocs] = useState<RoundDocs | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const [loading, startLoad] = useTransition();
  const [busy, startBusy] = useTransition();

  const reload = useCallback(() => {
    startLoad(async () => {
      const res = await getRoundDocs(round.id);
      if (!res.ok) {
        setMsg({ ok: false, text: res.message });
        return;
      }
      setDocs(res.docs);
    });
  }, [round.id]);

  useEffect(() => {
    reload();
  }, [reload]);

  const toggle = (d: RoundDoc, link: boolean) => {
    setMsg(null);
    startBusy(async () => {
      const res = await linkRoundDoc(round.id, d.kind, d.id, link);
      if (!res.ok) {
        setMsg({ ok: false, text: res.message });
        return;
      }
      setMsg({ ok: true, text: link ? "연결했습니다." : "연결을 풀었습니다." });
      reload();
      router.refresh();
    });
  };

  return (
    <div className="space-y-4">
      <section className={cardCls} aria-label="예정과 실제">
        <h3 className="text-sm font-semibold text-ink">예정과 실제</h3>
        <table className="mt-2 w-full max-w-md text-sm">
          <thead>
            <tr className="text-xs text-ink-muted">
              <th className="py-1 text-left font-medium" />
              <th className="py-1 text-right font-medium">예정</th>
              <th className="py-1 text-right font-medium">연결된 결의서</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-t border-rule">
              <td className="py-1">수입</td>
              <td className="py-1 text-right tabular-nums">{won(round.planned_revenue)}</td>
              <td className="py-1 text-right tabular-nums">{won(brief?.revenue ?? 0)}</td>
            </tr>
            <tr className="border-t border-rule">
              <td className="py-1">지출</td>
              <td className="py-1 text-right tabular-nums">{won(round.planned_expense)}</td>
              <td className="py-1 text-right tabular-nums">{won(brief?.expense ?? 0)}</td>
            </tr>
          </tbody>
        </table>
        <p className="mt-1 text-[11px] text-ink-hint">결의서 합계는 작성 중·반려·취소를 뺀 금액입니다.</p>
      </section>

      <MsgLine msg={msg} />
      {!docs ? (
        <p className="text-sm text-ink-muted">{loading ? "문서를 불러오는 중…" : ""}</p>
      ) : (
        <>
          <DocTable
            title="이 회차에 연결된 문서"
            empty="연결된 문서가 없습니다."
            rows={docs.linked}
            action={(d) => (
              <button type="button" className={btnSecondary} disabled={busy} onClick={() => toggle(d, false)}>
                연결 해제
              </button>
            )}
          />
          <DocTable
            title="같은 사업의 다른 문서(아직 회차 없음)"
            empty="같은 사업·같은 연도로 작성된 문서 중 연결할 것이 없습니다. 결의서·결재 문서를 쓸 때 사업을 이 사업으로 고르면 여기에 나옵니다."
            rows={docs.candidates}
            action={(d) => (
              <button type="button" className={btnSecondary} disabled={busy} onClick={() => toggle(d, true)}>
                이 회차에 연결
              </button>
            )}
          />
        </>
      )}
    </div>
  );
}

function DocTable({
  title,
  empty,
  rows,
  action,
}: {
  title: string;
  empty: string;
  rows: RoundDoc[];
  action: (d: RoundDoc) => React.ReactNode;
}) {
  return (
    <section className="rounded-xl border border-line bg-card shadow-sm">
      <h3 className="border-b border-rule px-4 py-2 text-sm font-semibold text-ink">
        {title}
        <span className="ml-2 text-xs font-normal text-ink-muted">{rows.length}건</span>
      </h3>
      {rows.length === 0 ? (
        <p className="px-4 py-3 text-sm text-ink-muted">{empty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className={tableHeadCls}>
                <th className="px-3 py-2 text-left">종류</th>
                <th className="px-2 py-2 text-left">제목·적요</th>
                <th className="px-2 py-2 text-left">번호</th>
                <th className="px-2 py-2 text-left">날짜</th>
                <th className="px-2 py-2 text-right">금액</th>
                <th className="px-2 py-2 text-left">상태</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {rows.map((d) => (
                <tr key={`${d.kind}-${d.id}`} className={tableRowCls}>
                  <td className="whitespace-nowrap px-3 py-2 text-ink-body">{KIND_LABEL[d.kind]}</td>
                  <td className="px-2 py-2 text-ink">{d.title}</td>
                  <td className="whitespace-nowrap px-2 py-2 text-ink-body">{d.no ?? ""}</td>
                  <td className="whitespace-nowrap px-2 py-2 tabular-nums text-ink-body">{d.date ?? ""}</td>
                  <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums">{d.amount === null ? "" : `${won(d.amount)}원`}</td>
                  <td className="whitespace-nowrap px-2 py-2 text-ink-body">{d.status}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right">{action(d)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
