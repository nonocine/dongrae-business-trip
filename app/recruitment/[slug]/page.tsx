import Link from "next/link";
import { notFound } from "next/navigation";
import { getRecruitmentPosting } from "./actions";
import {
  noticeWarning,
  splitRecruitmentFields,
  fieldBadgeCls,
} from "@/lib/ui";
import { recruitmentTiming } from "@/lib/recruitmentStatus";
import {
  RecruitmentHeader,
  SectionCard,
  type SectionAccent,
} from "@/app/recruitment/[slug]/PublicUi";
import RecruitmentViewTracker from "@/app/recruitment/[slug]/RecruitmentViewTracker";
import { getMyApplicationSummary } from "@/app/recruitment/[slug]/apply/actions";

// DB 조회 기반이므로 매 요청마다 최신 공고를 렌더링합니다.
export const dynamic = "force-dynamic";

// 접수 기간 표시용 — KST(Asia/Seoul) 기준 날짜·시각.
function fmtKST(iso: string): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleString("ko-KR", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default async function RecruitmentPostingPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const posting = await getRecruitmentPosting(slug);
  // 공고가 없거나 비공개(draft/closed)면 404.
  if (!posting) notFound();

  // 접수 상태는 status 가 아니라 application_start/end 시각으로 판정합니다.
  // 서버 컴포넌트(force-dynamic)는 요청마다 1회 렌더되므로 Date.now() 가 안전.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();
  const timing = recruitmentTiming(
    posting.application_start,
    posting.application_end,
    now
  );
  // 카카오 로그인 상태면 이 공고 내 지원서 상태(작성 중·제출 완료·수정 중).
  const mine = await getMyApplicationSummary(slug);
  const upcoming = timing === "upcoming";
  const closed = timing === "closed";
  const endTime = new Date(posting.application_end).getTime();
  // D-Day — KST 달력일 기준(UTC+9 고정). 접수중일 때만 노출. 0이면 오늘 마감.
  const kstDay = (ms: number) => Math.floor((ms + 9 * 3600 * 1000) / 86400000);
  const daysLeft = kstDay(endTime) - kstDay(now);
  const ddayLabel =
    timing !== "open" ? null : daysLeft <= 0 ? "오늘 마감" : `D-${daysLeft}`;

  // 값이 있는 항목만 순서대로 표시 — 디자인 지정 색상 매핑.
  type Section = { title: string; body: string | null; accent: SectionAccent };
  // 근무조건 카드 앞쪽(자격·우대·임금) / 뒤쪽(채용절차·심사항목·유의) 으로 분리.
  const beforeWork: Section[] = [
    { title: "자격요건", body: posting.qualifications, accent: "green" },
    { title: "우대사항", body: posting.preferred, accent: "orange" },
    { title: "임금조건", body: posting.salary_info, accent: "violet" },
  ];
  const afterWork: Section[] = [
    { title: "채용절차", body: posting.process_info, accent: "red" },
    { title: "서류전형 심사항목", body: posting.screening_criteria, accent: "orange" },
    { title: "면접전형 심사항목", body: posting.interview_criteria, accent: "green" },
    { title: "유의사항", body: posting.notice, accent: "navy" },
  ];

  // 근무조건 — 2열 그리드 텍스트 + 주요업무.
  const workFields = [
    { label: "계약기간", value: posting.work_contract_period },
    { label: "근무지", value: posting.work_location },
    { label: "근무시간", value: posting.work_hours },
  ].filter((f) => f.value);
  const hasWork = workFields.length > 0 || !!posting.work_duties;

  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
      {/* 외부 지원자 조회수 집계 — 마운트 시 1회(세션/중복은 서버에서 판정) */}
      <RecruitmentViewTracker slug={posting.slug} />
      <RecruitmentHeader title={posting.title}>
        {splitRecruitmentFields(posting.field).map((f, i) => (
          <span key={`${f}-${i}`} className={fieldBadgeCls(i)}>
            {f}
          </span>
        ))}
        <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-xs font-semibold text-white">
          모집 {posting.recruit_count}명
        </span>
        <span
          className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
            upcoming
              ? "bg-brand-blue text-white"
              : closed
                ? "bg-white/15 text-white/70"
                : "bg-brand-green text-white"
          }`}
        >
          {upcoming ? "접수예정" : closed ? "접수마감" : "접수중"}
        </span>
        {ddayLabel && (
          <span className="rounded-full bg-stamp px-2.5 py-0.5 text-xs font-bold text-white shadow-sm">
            {ddayLabel}
          </span>
        )}
      </RecruitmentHeader>

      {/* 지원하기 · 내 지원서 보기 — 위쪽. 마감 후에는 내 지원서 보기만. */}
      {!upcoming && (
        <div className="mb-4 rounded-xl border border-line bg-card p-3 shadow-sm sm:p-4">
          <div className="flex flex-wrap gap-2">
            {!closed && (
              <Link
                href={`/recruitment/${posting.slug}/apply`}
                className="inline-flex h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-brand-blue to-navy px-4 text-sm font-bold text-white shadow-sm sm:flex-none sm:px-6"
              >
                지원하기 <span aria-hidden>→</span>
              </Link>
            )}
            <Link
              href={`/recruitment/${posting.slug}/apply`}
              className="inline-flex h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg border-2 border-brand-blue bg-card px-4 text-sm font-bold text-brand-blue sm:flex-none sm:px-6"
            >
              📄 내 지원서 보기
            </Link>
          </div>
          {mine ? (
            <p className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-ink-muted">
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                  mine.state === "submitted"
                    ? "bg-brand-green text-white"
                    : mine.state === "editing"
                      ? "bg-warning text-white"
                      : "bg-surface text-ink-body"
                }`}
              >
                {mine.state === "submitted" ? "제출 완료" : mine.state === "editing" ? "수정 중" : "작성 중"}
              </span>
              {mine.lastSubmittedAt && mine.state !== "draft" && (
                <span>마지막 제출 {fmtKST(mine.lastSubmittedAt)}</span>
              )}
              {mine.state === "draft" && <span>아직 제출하지 않았습니다.</span>}
            </p>
          ) : (
            <p className="mt-2 text-xs text-ink-hint">
              이미 지원하셨다면 [내 지원서 보기]에서 지원 때 쓴 카카오 계정으로 로그인하세요.
            </p>
          )}
        </div>
      )}

      {/* 접수기간 — 파랑 포인트 + 마감 강조 */}
      <SectionCard
        title="접수기간"
        accent="blue"
        action={
          ddayLabel ? (
            <span className="rounded-full bg-stamp-soft px-2.5 py-1 text-xs font-bold text-stamp">
              {ddayLabel}
            </span>
          ) : undefined
        }
      >
        <dl className="space-y-1.5 text-sm text-ink-body">
          <div className="flex gap-2">
            <dt className="w-10 shrink-0 text-ink-muted">시작</dt>
            <dd>{fmtKST(posting.application_start)}</dd>
          </div>
          <div className="flex gap-2">
            <dt className="w-10 shrink-0 text-ink-muted">마감</dt>
            <dd className="font-bold text-stamp">
              {fmtKST(posting.application_end)}
            </dd>
          </div>
        </dl>
      </SectionCard>

      {/* 자격·우대·임금 */}
      {beforeWork.map((s) =>
        s.body ? (
          <div key={s.title}>
            <SectionCard title={s.title} accent={s.accent}>
              <p className="whitespace-pre-wrap text-[15px] leading-relaxed text-ink-body">
                {s.body}
              </p>
            </SectionCard>
            {/* 지원 불가(결격사유) — 자격요건 바로 다음, 옅은 빨간 테두리. 비어 있으면 숨김. */}
            {s.title === "자격요건" && <DisqualificationsBox body={posting.disqualifications} />}
          </div>
        ) : s.title === "자격요건" ? (
          <DisqualificationsBox key="disqualifications" body={posting.disqualifications} />
        ) : null
      )}

      {/* 근무조건 — 2열 그리드 */}
      {hasWork && (
        <SectionCard title="근무조건" accent="blue">
          {workFields.length > 0 && (
            <dl className="grid grid-cols-1 gap-x-5 gap-y-2 sm:grid-cols-2">
              {workFields.map((f) => (
                <div key={f.label} className="flex gap-2 text-sm">
                  <dt className="w-16 shrink-0 font-semibold text-ink-muted">
                    {f.label}
                  </dt>
                  <dd className="min-w-0 break-words text-ink-body">
                    {f.value}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          {posting.work_duties && (
            <div
              className={
                workFields.length > 0
                  ? "mt-3 border-t border-line pt-3"
                  : undefined
              }
            >
              <p className="text-xs font-semibold text-ink-muted">주요업무</p>
              <p className="mt-1 whitespace-pre-wrap text-[15px] leading-relaxed text-ink-body">
                {posting.work_duties}
              </p>
            </div>
          )}
        </SectionCard>
      )}

      {/* 채용절차·심사항목·유의사항 */}
      {afterWork.map((s) =>
        s.body ? (
          <SectionCard key={s.title} title={s.title} accent={s.accent}>
            <p className="whitespace-pre-wrap text-[15px] leading-relaxed text-ink-body">
              {s.body}
            </p>
          </SectionCard>
        ) : null
      )}

      {/* 지원 액션 */}
      <div className="mt-6">
        {upcoming ? (
          <div className="rounded-xl border border-line border-l-4 border-l-brand-blue bg-card p-4 shadow-sm">
            <p className="text-sm font-bold text-ink">
              아직 접수 기간이 아닙니다.
            </p>
            <p className="mt-1 text-xs text-ink-muted sm:text-sm">
              {fmtKST(posting.application_start)} 접수 시작
            </p>
          </div>
        ) : closed ? (
          <div className="space-y-2">
            <p className={noticeWarning}>접수가 마감되었습니다.</p>
            <Link
              href={`/recruitment/${posting.slug}/apply`}
              className="flex w-full items-center justify-center gap-2 rounded-xl border-2 border-brand-blue bg-card py-3 text-base font-bold text-brand-blue"
            >
              📄 내 지원서 보기
            </Link>
          </div>
        ) : (
          <Link
            href={`/recruitment/${posting.slug}/apply`}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-brand-blue to-navy py-3.5 text-base font-bold text-white shadow-md transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg active:translate-y-0"
          >
            지원하기
            <span aria-hidden>→</span>
          </Link>
        )}
      </div>
    </main>
  );
}

// 지원 불가(결격사유) — 눈에 띄게 옅은 빨간 테두리 박스. 비어 있으면 아무것도 그리지 않음.
function DisqualificationsBox({ body }: { body: string | null }) {
  const text = (body ?? "").trim();
  if (!text) return null;
  return (
    <section className="mb-4 rounded-xl border-2 border-stamp/40 bg-stamp-soft/40 p-4 shadow-sm sm:p-5">
      <h2 className="flex items-center gap-2 text-sm font-bold text-stamp">
        <span aria-hidden>⚠️</span>
        지원 불가
      </h2>
      <p className="mt-1 text-xs text-stamp/80">
        아래에 해당하는 분은 지원할 수 없습니다. 해당 사실이 확인되면 합격 또는 임용이
        취소될 수 있습니다.
      </p>
      <p className="mt-2.5 whitespace-pre-wrap text-[15px] leading-relaxed text-ink-body">
        {text}
      </p>
    </section>
  );
}
