import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { enforcePasswordChange } from "@/app/actions";
import { resolveErpViewer, erpLastSyncedAt } from "@/lib/erp/view";
import { getInstitutionVisit } from "@/lib/erp/institutionView";
import { dayLabel, kstTodayYmd } from "@/lib/erp/duty";
import { badgeDanger, badgeNavy, badgeNeutral, badgeSuccess, badgeWarning, cardCls } from "@/lib/ui";
import ApplicantTelReveal from "@/app/(app)/institution-visits/ApplicantTelReveal";
import VisitLedgerForm from "@/app/(app)/institution-visits/[id]/VisitLedgerForm";
import ManualVisitEdit from "@/app/(app)/institution-visits/[id]/ManualVisitEdit";
import { VISIT_STATUS_LABEL } from "@/lib/erp/institutionClassify";

export const dynamic = "force-dynamic";

// =====================================================================
// 기관방문 신청 상세 — 복무 현황판 칩·슬랙 알림·시설관리 목록에서 들어옵니다.
//   * 전 직원: 기관명·방문일·시간·인원·목적.
//   * 신청자 이름·연락처: 관장·부장(M0)·시설관리(facility) 직무만 — 서버가 아예 싣지 않습니다.
//     연락처 전체는 [보기](열람 기록 남김).
//   * 원본은 홈페이지(ERP). 홈페이지 내용은 여기서 고치지 않습니다.
//   * 기관방문 대장 정리 칸(방문 상태·실제 인원·목적 분류·기관 유형·메모) — 관장·부장·시설관리만 수정.
//   * 직접 등록(source='manual', 신청번호 음수): 신청자 칸 없음, 내용 수정·삭제는 관장·부장·시설관리(마감된 해 불가).
//     전 직원에게는 방문 상태만 보입니다.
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
        <h2 className="text-xl font-bold tracking-tight text-ink">🏢 {v.manual ? "기관방문 (직접 등록)" : "기관방문 신청"}</h2>
        <Link href={v.canSeeApplicant ? "/hr/facility/institution-visits" : "/duties"} className="shrink-0 text-sm text-ink-muted hover:underline">
          ← {v.canSeeApplicant ? "기관방문 목록" : "복무 현황판"}
        </Link>
      </div>

      <section className={cardCls}>
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h3 className="text-lg font-bold text-ink">{v.institutionName}</h3>
          {v.manual && <span className={badgeNavy}>직접 등록</span>}
          {v.removed && <span className={badgeDanger}>홈페이지에서 삭제됨</span>}
          {!v.removed && past && v.visitStatus === "scheduled" && <span className={badgeWarning}>확인 필요</span>}
          {v.visitStatus !== "scheduled" && (
            <span className={v.visitStatus === "visited" ? badgeSuccess : badgeNeutral}>{VISIT_STATUS_LABEL[v.visitStatus]}</span>
          )}
          {v.testCandidate && v.canSeeApplicant && <span className={badgeWarning}>시험 신청 후보</span>}
        </div>
        <dl>
          {row("방문일", v.visitDate ? dayLabel(v.visitDate) : "-")}
          {row("시간", v.visitTime ?? "-")}
          {row("인원", v.persons ?? "-")}
          {row("목적", <span className="whitespace-pre-wrap">{v.purpose ?? "-"}</span>)}
          {v.manual ? (
            <>
              {row("등록", `${v.createdBy ?? "-"} · ${kstDateTime(v.registeredAt)}`)}
              {row("번호", `직접 등록 #${Math.abs(v.id)}`)}
            </>
          ) : (
            <>
              {row("신청일시", kstDateTime(v.registeredAt))}
              {row("신청번호", v.id)}
            </>
          )}
        </dl>
      </section>

      {v.canSeeApplicant && v.manual && (
        <section className={`${cardCls} mt-3`}>
          <h3 className="mb-1 text-sm font-bold text-navy">직접 등록 내용 수정·삭제</h3>
          <p className="mb-2 text-[11px] text-ink-hint">홈페이지 신청 없이 직원이 등록한 기록입니다. 방문 상태·실제 인원·분류는 아래 &lsquo;대장 정리&rsquo;에서 고칩니다.</p>
          <ManualVisitEdit
            visitId={v.id}
            initial={{
              visitDate: v.visitDate ?? "",
              visitTime: v.visitTime ?? "",
              institutionName: v.institutionName,
              persons: v.persons ?? "",
              purpose: v.purpose ?? "",
              orgType: v.orgType,
              staffNote: v.staffNote ?? "",
            }}
            lockedReason={v.ledgerClosed ? `${v.visitDate?.slice(0, 4) ?? ""}년 대장이 마감되어 수정·삭제할 수 없습니다.` : null}
          />
        </section>
      )}

      {v.canSeeApplicant && !v.manual && (
        <section className={`${cardCls} mt-3`}>
          <h3 className="mb-1 text-sm font-bold text-navy">신청자 정보</h3>
          <p className="mb-2 text-[11px] text-ink-hint">관장·부장·시설관리 담당자에게만 보입니다. 연락처 [보기]는 열람 기록이 남습니다.</p>
          <dl>
            {row("이름", v.applicantName ?? "-")}
            {row("연락처", v.hasTel ? <ApplicantTelReveal visitId={v.id} mask={v.applicantTelMask} /> : "-")}
          </dl>
        </section>
      )}

      {v.canSeeApplicant && (
        <section className={`${cardCls} mt-3`}>
          <h3 className="mb-1 text-sm font-bold text-navy">기관방문 대장 정리</h3>
          <p className="mb-3 text-[11px] text-ink-hint">
            관장·부장·시설관리 담당자가 정리합니다. 홈페이지 동기화는 이 칸을 덮어쓰지 않습니다.
            {v.reviewedAt && ` · 마지막 정리 ${v.reviewedBy ?? ""} ${kstDateTime(v.reviewedAt)}`}
            {v.categoryGuessed && " · 목적 분류·기관 유형은 자동 추정값입니다."}
          </p>
          <VisitLedgerForm
            visitId={v.id}
            initial={{
              visitStatus: v.visitStatus,
              personsActual: v.personsActual,
              purposeCategory: v.purposeCategory,
              orgType: v.orgType,
              staffNote: v.staffNote,
            }}
            personsAuto={v.personsAuto}
            personsText={v.persons}
            testCandidate={v.testCandidate}
            past={past && !v.removed}
            disabledReason={v.ledgerReady ? null : "정리 칸이 아직 준비되지 않았습니다(관리자 SQL 적용 뒤 저장할 수 있습니다)."}
            lockedReason={
              v.ledgerClosed
                ? `${v.visitDate?.slice(0, 4) ?? ""}년 기관방문 대장이 마감되어 방문 상태·실제 인원은 고칠 수 없습니다${v.ledgerNo ? `(대장 번호 ${v.ledgerNo})` : ""}. 관장·master 의 [마감 해제] 뒤 고칠 수 있습니다.`
                : null
            }
          />
        </section>
      )}

      {!v.manual && (
        <p className="mt-3 text-[11px] text-ink-hint">
          홈페이지 기관방문 신청을 가져온 정보입니다. 수정은 홈페이지(ERP)에서 해 주세요 · 마지막 동기화 {kstDateTime(syncedAt)}
        </p>
      )}
    </div>
  );
}
