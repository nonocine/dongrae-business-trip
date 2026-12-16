import type { OrgUnit } from "@/lib/financeBudget.shared";
import { activeOrgUnits } from "@/lib/financeSettings";
import { kstTodayYmd } from "@/lib/trainings";

// 연도·회계(사용 중인 회계만, 회계 설정). 잘못된 값이면 첫 회계.
export async function budgetParams(sp: { year?: string; org?: string }): Promise<{ year: number; org: OrgUnit; units: { code: OrgUnit; name: string }[] }> {
  const now = Number(kstTodayYmd().slice(0, 4));
  const year = Number(sp.year) || Math.max(2027, now);
  const units = (await activeOrgUnits()).map((u) => ({ code: u.code, name: u.name }));
  const org = (units.find((u) => u.code === sp.org) ?? units[0])?.code ?? "G1";
  return { year, org, units };
}
