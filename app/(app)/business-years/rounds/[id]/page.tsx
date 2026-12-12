import Link from "next/link";
import { redirect } from "next/navigation";
import { enforcePasswordChange, getSession } from "@/app/actions";
import { resolveBusinessProgramEditor } from "@/lib/businessProgramAccess";
import {
  loadAttendance,
  loadInstructorOptions,
  loadParticipants,
  loadRound,
  loadRoundBriefs,
  loadRoundOwner,
  loadSessions,
} from "@/lib/businessRoundData";
import { loadTemplates, surveyKey } from "@/lib/businessSurveyData";
import { noticeError } from "@/lib/ui";
import RoundDetailClient from "./RoundDetailClient";

// 연도별 사업 > 회차 상세 — 개요 / 일정 / 참여자 / 출석 / 사진 / 만족도 / 돈·문서 / 결과보고서(탭은 ?tab= 로 주소에 둡니다).
//   권한은 연도별 사업과 같습니다: 조회·등록·수정은 재직 직원, 회차 삭제는 canManageBusinessPrograms.
//   DB 는 서버에서만 읽습니다(lib/businessRoundData → supabaseAdmin).
export const dynamic = "force-dynamic";

export default async function RoundDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await enforcePasswordChange();
  const session = await getSession();
  if (!session) redirect("/");
  const { id } = await params;
  const actor = await resolveBusinessProgramEditor();

  const shell = (body: React.ReactNode) => (
    <div className="mx-auto w-full max-w-6xl px-4 py-6">
      <div className="mb-4">
        <Link href="/business-years" className="text-sm text-ink-muted hover:underline">
          ← 연도별 사업
        </Link>
      </div>
      {body}
    </div>
  );

  if (!actor) return shell(<p className={noticeError}>재직 중인 직원만 볼 수 있습니다.</p>);

  const loaded = await loadAll(id).catch((e: unknown) => ({
    error: `자료를 불러오지 못했습니다: ${e instanceof Error ? e.message : String(e)}`,
  }));
  if ("error" in loaded) return shell(<p className={noticeError}>{loaded.error}</p>);
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6">
      <RoundDetailClient {...loaded} canManage={actor.canManage} />
    </div>
  );
}

async function loadAll(id: string) {
  const round = await loadRound(id);
  if (!round) return { error: "회차를 찾을 수 없습니다(지워졌을 수 있습니다)." };
  const [owner, sessions, briefs, instructors, participants, templates] = await Promise.all([
    loadRoundOwner(round.program_year_id),
    loadSessions(round.id),
    loadRoundBriefs(round.program_year_id),
    loadInstructorOptions(),
    loadParticipants(round.id),
    loadTemplates(),
  ]);
  if (!owner) return { error: "연도별 사업을 찾을 수 없습니다." };
  const attendance = await loadAttendance(sessions.map((s) => s.id));
  const brief = briefs.find((b) => b.id === round.id) ?? null;
  return { round, owner, sessions, brief, instructors, participants, attendance, templates, surveyKey: surveyKey(round.id) };
}
