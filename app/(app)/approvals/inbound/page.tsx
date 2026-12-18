import Link from "next/link";
import { enforcePasswordChange } from "@/app/actions";
import { requireLogin } from "@/lib/requireLogin";
import { resolveApprovalMe } from "@/lib/approvalServer";
import { listInbound } from "@/lib/inboundServer";
import { kstTodayYmd } from "@/lib/trainings";
import { badgeNavy, badgeNeutral, badgeSuccess, badgeWarning, cardCls, noticeError } from "@/lib/ui";
import IntakePanel from "./IntakePanel";

// 결재·문서 > 수신공문 — 메일·문서24로 들어온 공문이 자동 접수되어 담당자에게 배정된 목록.
export const dynamic = "force-dynamic";
// 접수 실행(서버 액션)이 메일마다 AI 판단·첨부 복사를 해서 오래 걸린다.
export const maxDuration = 300;

const STATUS: Record<string, { label: string; cls: string }> = {
  draft: { label: "처리 대기", cls: badgeWarning },
  pending: { label: "결재 중", cls: badgeNavy },
  approved: { label: "접수 완료", cls: badgeSuccess },
  rejected: { label: "반려", cls: badgeNeutral },
  withdrawn: { label: "회수", cls: badgeNeutral },
  canceled: { label: "공문 아님", cls: badgeNeutral },
};

function md(iso: string | null): string {
  if (!iso) return "-";
  const d = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "2-digit", day: "2-digit" }).format(new Date(iso));
  return d.replace(/\s/g, "").replace(/\.$/, "");
}

export default async function InboundListPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireLogin();
  await enforcePasswordChange();
  const sp = await searchParams;
  const me = await resolveApprovalMe();
  if (!me) return <p className={`${noticeError} m-6`}>재직 중인 직원만 볼 수 있습니다.</p>;
  const today = kstTodayYmd();
  const year = Number(sp.year) || Number(today.slice(0, 4));
  const filter = sp.f === "mine" ? "mine" : sp.f === "wait" ? "wait" : "all";
  const all = await listInbound(year);
  const rows = all.filter((r) =>
    filter === "mine" ? r.drafter_driver_id === me.driverId : filter === "wait" ? r.status === "draft" : true
  );
  const myWait = all.filter((r) => r.status === "draft" && r.drafter_driver_id === me.driverId).length;
  const tab = (key: string, label: string) => (
    <Link
      key={key}
      href={`/approvals/inbound?f=${key}&year=${year}`}
      className={`rounded-full px-3 py-1 text-sm ${filter === key ? "bg-navy text-white" : "bg-surface text-ink-body hover:bg-navy-soft"}`}
    >
      {label}
    </Link>
  );

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 px-4 py-6">
      <Link href="/approvals" className="text-sm text-ink-muted hover:underline">
        ← 전자결재
      </Link>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold text-ink">📥 수신공문</h1>
          <p className="text-sm text-ink-muted">
            기관 메일·문서24로 온 공문을 자동으로 접수해 담당자에게 배정합니다. 담당자는 공람으로 처리하거나 결재를 올리세요. 팩스·우편은 [기안 작성]에서 스캔본을 올리면 됩니다.
          </p>
        </div>
        {myWait > 0 && <span className={badgeWarning}>내가 처리할 공문 {myWait}건</span>}
      </div>

      {me.isDirector && <IntakePanel defaultFrom={`${today.slice(0, 7)}-01`} defaultTo={today} />}

      <div className="flex flex-wrap gap-2">
        {tab("all", `전체 ${all.length}`)}
        {tab("wait", `처리 대기 ${all.filter((r) => r.status === "draft").length}`)}
        {tab("mine", "내 담당")}
      </div>

      <section className={`${cardCls} overflow-x-auto p-0`}>
        {rows.length === 0 ? (
          <p className="p-6 text-center text-sm text-ink-muted">수신공문이 없습니다.</p>
        ) : (
          <table className="w-full min-w-[720px] text-sm">
            <thead className="bg-surface text-xs text-ink-muted">
              <tr>
                <th className="px-3 py-2 text-left">받은 날</th>
                <th className="px-3 py-2 text-left">상태</th>
                <th className="px-3 py-2 text-left">제목</th>
                <th className="px-3 py-2 text-left">보낸 곳</th>
                <th className="px-3 py-2 text-left">담당</th>
                <th className="px-3 py-2 text-left">접수번호</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((r) => {
                const st = STATUS[r.status] ?? { label: r.status, cls: badgeNeutral };
                const open = r.drafter_driver_id === me.driverId || me.isDirector || r.status === "approved";
                return (
                  <tr key={r.id} className="hover:bg-surface/60">
                    <td className="whitespace-nowrap px-3 py-2 text-ink-muted">{md(r.received_at)}</td>
                    <td className="px-3 py-2">
                      <span className={st.cls}>{st.label}</span>
                    </td>
                    <td className="px-3 py-2">
                      {open ? (
                        <Link href={`/approvals/inbound/${r.id}`} className="font-medium text-ink hover:text-navy hover:underline">
                          {r.title}
                        </Link>
                      ) : (
                        <span className="text-ink-body">{r.title}</span>
                      )}
                      <span className="ml-1.5 text-[11px] text-ink-hint">
                        {r.via === "doc24" ? "문서24" : "메일"}
                        {r.files ? ` · 첨부 ${r.files}` : ""}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-ink-body">{r.sender_org ?? "-"}</td>
                    <td className="whitespace-nowrap px-3 py-2">{r.drafter_name ?? "-"}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-ink-muted">{r.doc_no_label ?? "-"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
