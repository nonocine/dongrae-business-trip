"use client";

// 회차 상세 화면 껍데기 — 머리말(사업·회차·숫자 요약) + 탭(?tab=).
//   자료는 page.tsx(서버)가 내려 주고, 저장 뒤에는 router.refresh() 로 다시 받습니다.
//   저장 안 한 입력이 있으면 다른 화면으로 갈 때 묻습니다(연도별 사업 화면과 같은 useLeaveGuard).
import Link from "next/link";
import UrlTabs from "@/app/components/UrlTabs";
import { cardCls } from "@/lib/ui";
import { labelOf, won } from "@/lib/businessYearOptions";
import {
  COUNT_MODES,
  ROUND_STATUSES,
  periodText,
  roundLabel,
  type AttendanceMark,
  type InstructorOption,
  type Round,
  type RoundBrief,
  type RoundOwner,
  type RoundParticipant,
  type RoundSession,
  type SurveyTemplate,
} from "@/lib/businessRoundOptions";
import { roundStatusBadge } from "../../RoundsTab";
import { useLeaveGuard } from "../../shared";
import OverviewTab from "./OverviewTab";
import SessionsTab from "./SessionsTab";
import MoneyTab from "./MoneyTab";
import ParticipantsTab from "./ParticipantsTab";
import AttendanceTab from "./AttendanceTab";
import PhotosTab from "./PhotosTab";
import SurveyTab from "./SurveyTab";
import ReportTab from "./ReportTab";

export default function RoundDetailClient({
  round,
  owner,
  brief,
  sessions,
  instructors,
  participants,
  attendance,
  templates,
  surveyKey,
  canManage,
}: {
  round: Round;
  owner: RoundOwner;
  brief: RoundBrief | null;
  sessions: RoundSession[];
  instructors: InstructorOption[];
  participants: RoundParticipant[];
  attendance: AttendanceMark[];
  templates: SurveyTemplate[];
  surveyKey: string;
  canManage: boolean;
}) {
  useLeaveGuard();
  const backHref = `/business-years?year=${owner.fiscal_year}&edit=${owner.program_year_id}&dtab=rounds`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href={backHref} className="text-sm text-ink-muted hover:underline">
          ← {owner.program_name} 회차 목록
        </Link>
      </div>

      <section className={cardCls}>
        <p className="text-xs text-ink-muted">
          {owner.fiscal_year}년 · {owner.program_name}
        </p>
        <div className="mt-0.5 flex flex-wrap items-center gap-2">
          <h1 className="text-lg font-bold text-ink">{roundLabel(round)}</h1>
          <span className={roundStatusBadge(round.status)}>{labelOf(ROUND_STATUSES, round.status)}</span>
        </div>
        <p className="mt-1 text-xs text-ink-muted">
          {[periodText(round.start_date, round.end_date), round.place, round.partner_name, labelOf(COUNT_MODES, round.count_mode)]
            .filter(Boolean)
            .join(" · ")}
        </p>
        {brief && (
          <dl className="mt-3 grid grid-cols-3 gap-2 text-center sm:grid-cols-6">
            <Num label="일정" value={`${brief.session_count}회`} />
            <Num label="실인원" value={`${won(brief.real_people)}명`} />
            <Num label="연인원" value={`${won(brief.total_attendance)}명`} />
            <Num label="청소년" value={`${won(brief.youth_people)}명`} />
            <Num label="수입" value={`${won(brief.revenue)}원`} />
            <Num label="지출" value={`${won(brief.expense)}원`} />
          </dl>
        )}
      </section>

      <UrlTabs
        ariaLabel="회차 상세"
        idPrefix="round"
        defaultKey="overview"
        panelClassName="mt-4"
        items={[
          {
            key: "overview",
            label: "개요",
            render: () => <OverviewTab round={round} canManage={canManage} backHref={backHref} hasData={!!brief && (brief.real_people > 0 || brief.session_count > 0)} />,
          },
          {
            key: "sessions",
            label: "일정",
            count: sessions.length,
            render: () => <SessionsTab round={round} sessions={sessions} instructors={instructors} />,
          },
          {
            key: "participants",
            label: "참여자",
            count: participants.length,
            render: () => <ParticipantsTab round={round} participants={participants} />,
          },
          {
            key: "attendance",
            label: "출석",
            render: () => <AttendanceTab round={round} sessions={sessions} participants={participants} attendance={attendance} />,
          },
          {
            key: "photos",
            label: "사진",
            render: () => <PhotosTab round={round} sessions={sessions} />,
          },
          {
            key: "survey",
            label: "만족도",
            count: brief?.survey_count ?? 0,
            render: () => <SurveyTab round={round} templates={templates} surveyKey={surveyKey} />,
          },
          {
            key: "money",
            label: "돈·문서",
            render: () => <MoneyTab round={round} brief={brief} />,
          },
          {
            key: "report",
            label: "결과보고서",
            render: () => <ReportTab round={round} />,
          },
        ]}
      />
    </div>
  );
}

function Num({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-surface px-2 py-1.5">
      <dt className="text-[11px] text-ink-muted">{label}</dt>
      <dd className="text-sm font-semibold tabular-nums text-ink">{value}</dd>
    </div>
  );
}
