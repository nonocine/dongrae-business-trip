import Link from "next/link";
import { redirect } from "next/navigation";
import { enforcePasswordChange, getSession } from "@/app/actions";
import { resolveBusinessProgramEditor } from "@/lib/businessProgramAccess";
import { loadBusinessYearData } from "@/lib/businessYearData";
import { loadBudgetBriefs } from "@/lib/businessBudgetData";
import { loadRoundCounts } from "@/lib/businessRoundData";
import { defaultFiscalYear } from "@/lib/businessYearOptions";
import { kstTodayYmd } from "@/lib/trainings";
import { noticeError } from "@/lib/ui";
import BusinessYearsClient from "./BusinessYearsClient";

// 사업 > 연도별 사업(1단계) — 연도별 사업 · 분류 · 재원·보조사업.
//   조회·등록·수정은 재직 직원 누구나, 삭제·사용 중지·연도 복사·재원 수정은
//   canManageBusinessPrograms(관장·부장 등 M0 · master · business_admin) — 서버 액션에서도 같은 조건.
//   DB 는 서버에서만 읽습니다(lib/businessYearData → supabaseAdmin).
export const dynamic = "force-dynamic";

export default async function BusinessYearsPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string }>;
}) {
  await enforcePasswordChange();
  const session = await getSession();
  if (!session) redirect("/");
  const actor = await resolveBusinessProgramEditor();
  const query = await searchParams;
  const qYear = Number(query.year);
  const year =
    Number.isInteger(qYear) && qYear >= 2000 && qYear <= 2100
      ? qYear
      : defaultFiscalYear(kstTodayYmd());

  const header = (
    <div className="mb-5 flex items-end justify-between gap-4">
      <div>
        <p className="text-xs font-semibold tracking-wide text-navy">동래구청소년센터</p>
        <h1 className="mt-0.5 text-2xl font-bold tracking-[0.08em] text-ink">연도별 사업</h1>
        <p className="mt-1 text-sm text-ink-muted">
          해마다 운영할 사업·분류·재원을 정리합니다. 월별 실적은{" "}
          <Link href="/business-results" className="text-navy hover:underline">
            사업실적
          </Link>
          에서 입력합니다.
          {actor?.canManage && (
            <>
              {" "}
              과목별 합계는{" "}
              <Link href="/business-years/budget-match" className="text-navy hover:underline">
                과목 맞춤 검사
              </Link>
              에서 봅니다.
            </>
          )}
        </p>
      </div>
      <Link href="/" className="shrink-0 text-sm text-ink-muted hover:underline">
        ← 홈
      </Link>
    </div>
  );

  if (!actor) {
    return (
      <div className="mx-auto w-full max-w-6xl px-4 py-6">
        {header}
        <p className={noticeError}>재직 중인 직원만 볼 수 있습니다.</p>
      </div>
    );
  }

  let data;
  let budgets;
  let roundCounts;
  try {
    [data, budgets] = await Promise.all([loadBusinessYearData(year), loadBudgetBriefs(year)]);
    roundCounts = await loadRoundCounts(data.programYears.map((p) => p.id));
  } catch (e) {
    return (
      <div className="mx-auto w-full max-w-6xl px-4 py-6">
        {header}
        <p className={noticeError}>
          자료를 불러오지 못했습니다: {e instanceof Error ? e.message : String(e)}
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6">
      {header}
      <BusinessYearsClient data={data} budgets={budgets} roundCounts={roundCounts} canManage={actor.canManage} />
    </div>
  );
}
