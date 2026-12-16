import type { OrgUnit } from "@/lib/financeBudget.shared";
import { kstTodayYmd } from "@/lib/trainings";

export function budgetParams(sp: { year?: string; org?: string }): { year: number; org: OrgUnit } {
  const now = Number(kstTodayYmd().slice(0, 4));
  const year = Number(sp.year) || Math.max(2027, now);
  const org: OrgUnit = sp.org === "G3" ? "G3" : "G1";
  return { year, org };
}
