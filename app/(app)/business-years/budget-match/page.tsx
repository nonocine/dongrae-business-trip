import Link from "next/link";
import { redirect } from "next/navigation";
import { enforcePasswordChange, getSession } from "@/app/actions";
import { resolveBusinessProgramEditor } from "@/lib/businessProgramAccess";
import { loadBudgetMatch } from "@/lib/businessBudgetData";
import { isBudgetSide } from "@/lib/businessBudgetOptions";
import { defaultFiscalYear } from "@/lib/businessYearOptions";
import { kstTodayYmd } from "@/lib/trainings";
import { noticeError } from "@/lib/ui";
import BudgetMatchClient from "./BudgetMatchClient";

// 회계 > 과목 맞춤 검사 — 과목(finance_accounts)마다 연도별 사업 예산 줄 합계와 연간 예산(finance_budgets)을 맞춰 봅니다.
//   보기 v_account_budget_match 를 그대로 씁니다. 줄을 펼치면 그 과목을 쓰는 사업 목록.
//   권한: canManageBusinessPrograms(관장·부장 등 M0 · master · business_admin) — 메뉴(lib/menu)와 같은 조건.
//   주소: ?year= · ?side=expenditure|revenue (서버 자료) · ?diff=1 · ?open=<과목 id,…> (화면 상태).
export const dynamic = "force-dynamic";

export default async function BudgetMatchPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string; side?: string }>;
}) {
  await enforcePasswordChange();
  const session = await getSession();
  if (!session) redirect("/");
  const actor = await resolveBusinessProgramEditor();
  const query = await searchParams;
  const qYear = Number(query.year);
  const year =
    Number.isInteger(qYear) && qYear >= 2000 && qYear <= 2100 ? qYear : defaultFiscalYear(kstTodayYmd());
  const side = isBudgetSide(query.side) ? query.side : "expenditure";

  const header = (
    <div className="mb-5 flex items-end justify-between gap-4">
      <div>
        <p className="text-xs font-semibold tracking-wide text-navy">동래구청소년센터</p>
        <h1 className="mt-0.5 text-2xl font-bold tracking-[0.08em] text-ink">과목 맞춤 검사</h1>
        <p className="mt-1 text-sm text-ink-muted">
          과목마다 <b>사업 예산 합계</b>(연도별 사업 › 예산 줄의 현재 금액)와 <b>연간 예산</b>이 맞는지 봅니다.
        </p>
      </div>
      <Link href={`/business-years?year=${year}`} className="shrink-0 text-sm text-ink-muted hover:underline">
        ← 연도별 사업
      </Link>
    </div>
  );

  if (!actor?.canManage) {
    return (
      <div className="mx-auto w-full max-w-6xl px-4 py-6">
        {header}
        <p className={noticeError}>관장·부장·사업 관리 담당만 볼 수 있습니다.</p>
      </div>
    );
  }

  let data;
  try {
    data = await loadBudgetMatch(year, side);
  } catch (e) {
    return (
      <div className="mx-auto w-full max-w-6xl px-4 py-6">
        {header}
        <p className={noticeError}>자료를 불러오지 못했습니다: {e instanceof Error ? e.message : String(e)}</p>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6">
      {header}
      <BudgetMatchClient data={data} />
    </div>
  );
}
