import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { enforcePasswordChange } from "@/app/actions";
import { resolveErpViewer, erpLastSyncedAt } from "@/lib/erp/view";
import { getInstitutionVisit } from "@/lib/erp/institutionView";
import { dayLabel, kstTodayYmd } from "@/lib/erp/duty";
import { badgeDanger, badgeNeutral, cardCls } from "@/lib/ui";
import ApplicantTelReveal from "@/app/(app)/institution-visits/ApplicantTelReveal";

export const dynamic = "force-dynamic";

// =====================================================================
// 기관방문 신청 상세 — 복무 현황판 칩·슬랙 알림·시설관리 목록에서 들어옵니다.
//   * 전 직원: 기관명·방문일·시간·인원·목적.
//   * 신청자 이름·연락처: 관장·부장(M0)·시설관리(facility) 직무만 — 서버가 아예 싣지 않습니다.
//     연락처 전체는 [보기](열람 기록 남김).
//   * 원본은 홈페이지(ERP). 여기서는 고치지 않습니다.
// =====================================================================

function kstDateTime(iso: string | null): string {
  if (!iso) return "-";
  return new Date(iso).toLocaleString("ko-KR", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default async function InstitutionVisitPage({ params }: { params: Promise<{ id: string }> }) {
  await enforcePasswordChange();
  const viewer = await resolveErpViewer();
  if (!viewer) redirect("/");
  const { id } = await params;
  const v = await getInstitutionVisit(Number(id));
  if (!v) notFound();
  const syncedAt = await erpLastSyncedAt("institutions");
  const past = !!v.visitDate && v.visitDate < kstTodayYmd();

  const row = (label: string, value: React.ReactNode) => (
    <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2 border-b border-line/60 py-2 last:border-0">
      <dt className="text-xs font-semibold text-ink-muted">{label}</dt>
      <dd className="text-sm text-ink-body break-words">{value}</dd>
    </div>
  );

  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-6">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-xl font-bold tracking-tight text-ink">🏢 기관방문 신청</h2>
        <Link href={v.canSeeApplicant ? "/hr/facility/institution-visits" : "/duties"} className="shrink-0 text-sm text-ink-muted hover:underline">
          ← {v.canSeeApplicant ? "기관방문 목록" : "복무 현황판"}
        </Link>
      </div>

      <section className={cardCls}>
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h3 className="text-lg font-bold text-ink">{v.institutionName}</h3>
          {v.removed && <span className={badgeDanger}>홈페이지에서 삭제됨</span>}
          {!v.removed && past && <span className={badgeNeutral}>지난 방문</span>}
        </div>
        <dl>
          {row("방문일", v.visitDate ? dayLabel(v.visitDate) : "-")}
          {row("시간", v.visitTime ?? "-")}
          {row("인원", v.persons ?? "-")}
          {row("목적", <span className="whitespace-pre-wrap">{v.purpose ?? "-"}</span>)}
          {row("신청일시", kstDateTime(v.registeredAt))}
          {row("신청번호", v.id)}
        </dl>
      </section>

      {v.canSeeApplicant && (
        <section className={`${cardCls} mt-3`}>
          <h3 className="mb-1 text-sm font-bold text-navy">신청자 정보</h3>
          <p className="mb-2 text-[11px] text-ink-hint">관장·부장·시설관리 담당자에게만 보입니다. 연락처 [보기]는 열람 기록이 남습니다.</p>
          <dl>
            {row("이름", v.applicantName ?? "-")}
            {row("연락처", v.hasTel ? <ApplicantTelReveal visitId={v.id} mask={v.applicantTelMask} /> : "-")}
          </dl>
        </section>
      )}

      <p className="mt-3 text-[11px] text-ink-hint">
        홈페이지 기관방문 신청을 가져온 정보입니다. 수정은 홈페이지(ERP)에서 해 주세요 · 마지막 동기화 {kstDateTime(syncedAt)}
      </p>
    </div>
  );
}
