import Link from "next/link";
import { redirect } from "next/navigation";
import { enforcePasswordChange, isManagerAdmin } from "@/app/actions";
import { listReleases } from "@/lib/pressRelease";
import { PRESS_RELEASE_STATUS_LABEL } from "@/lib/press";
import { btnPrimary, cardCls, linkCls, tableHeadCls, tableRowCls } from "@/lib/ui";

export const dynamic = "force-dynamic";

// 보도자료 작성·발송 목록 — 관장 전용.
export default async function PressReleasesPage() {
  await enforcePasswordChange();
  if (!(await isManagerAdmin())) redirect("/");
  const list = await listReleases();
  const kst = (iso: string | null) =>
    iso ? new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso)) : "-";
  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 px-4 py-6">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-xs font-semibold tracking-wide text-navy">동래구청소년센터 · 관장 전용</p>
          <h2 className="mt-0.5 text-2xl font-bold text-ink">보도자료 쓰고 보내기</h2>
          <p className="mt-1 text-xs text-ink-muted">
            보도자료를 쓰고(메모만 주면 AI 초안), 받는 기자를 고른 뒤 mail@onnainna.kr 에서 기자마다 한 통씩 보냅니다. 기자 명단은{" "}
            <Link href="/press" className={linkCls}>
              보도자료 기자
            </Link>
            에서 관리합니다.
          </p>
        </div>
        <Link href="/press/releases/new" className={btnPrimary}>
          ＋ 새 보도자료
        </Link>
      </div>
      <section className={cardCls}>
        {list.length === 0 ? (
          <p className="text-sm text-ink-muted">아직 보도자료가 없습니다. [새 보도자료]로 시작하세요.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className={tableHeadCls}>
                  <th className="py-2 pr-2">제목</th>
                  <th className="py-2 pr-2">상태</th>
                  <th className="py-2 pr-2 text-right">보냄</th>
                  <th className="py-2 pr-2 text-right">실패</th>
                  <th className="py-2 pr-2">보낸 때</th>
                  <th className="py-2">만든 때</th>
                </tr>
              </thead>
              <tbody>
                {list.map((r) => (
                  <tr key={r.id} className={tableRowCls}>
                    <td className="py-2 pr-2">
                      <Link href={`/press/releases/${r.id}`} className={linkCls}>
                        {r.title}
                      </Link>
                    </td>
                    <td className="py-2 pr-2">{PRESS_RELEASE_STATUS_LABEL[r.status]}</td>
                    <td className="py-2 pr-2 text-right">{r.sent_count || "-"}</td>
                    <td className={`py-2 pr-2 text-right ${r.fail_count ? "font-semibold text-stamp" : ""}`}>{r.fail_count || "-"}</td>
                    <td className="py-2 pr-2">{kst(r.sent_at)}</td>
                    <td className="py-2">{kst(r.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
