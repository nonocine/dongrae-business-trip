import Link from "next/link";
import { redirect } from "next/navigation";
import { enforcePasswordChange, getSession } from "@/app/actions";
import { resolveBusinessProgramEditor } from "@/lib/businessProgramAccess";
import { loadTemplates } from "@/lib/businessSurveyData";
import { noticeError } from "@/lib/ui";
import SurveyTemplatesClient from "./SurveyTemplatesClient";

// 사업 > 만족도 양식 — 회차 만족도 설문 양식 만들기·고치기·복사·기본 지정.
//   권한: canManageBusinessPrograms(관장·부장 등 M0 · master · business_admin) — 메뉴(lib/menu)와 같은 조건.
//   문항을 바꿔 저장하면 버전+1. 이미 받은 응답은 그때 버전 그대로 남습니다.
export const dynamic = "force-dynamic";

export default async function SurveyTemplatesPage() {
  await enforcePasswordChange();
  const session = await getSession();
  if (!session) redirect("/");
  const actor = await resolveBusinessProgramEditor();

  const header = (
    <div className="mb-5 flex items-end justify-between gap-4">
      <div>
        <p className="text-xs font-semibold tracking-wide text-navy">동래구청소년센터</p>
        <h1 className="mt-0.5 text-2xl font-bold tracking-[0.08em] text-ink">만족도 양식</h1>
        <p className="mt-1 text-sm text-ink-muted">
          회차 만족도 설문 문항을 정합니다. 표준 양식을 복사해 사업에 맞는 양식을 만들 수 있습니다.
        </p>
      </div>
      <Link href="/business-years" className="shrink-0 text-sm text-ink-muted hover:underline">
        ← 연도별 사업
      </Link>
    </div>
  );

  if (!actor?.canManage) {
    return (
      <div className="mx-auto w-full max-w-5xl px-4 py-6">
        {header}
        <p className={noticeError}>관장·부장·사업 관리 담당만 볼 수 있습니다.</p>
      </div>
    );
  }

  const templates = await loadTemplates().catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6">
      {header}
      {typeof templates === "string" ? (
        <p className={noticeError}>자료를 불러오지 못했습니다: {templates}</p>
      ) : (
        <SurveyTemplatesClient templates={templates} />
      )}
    </div>
  );
}
