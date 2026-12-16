import Link from "next/link";

// 예산 화면 공통 머리 — 화면 탭 · 회계 · 연도
const TABS = [
  { key: "exec", label: "예산집행내역", href: "/finance/budget" },
  { key: "plan", label: "본예산·추경", href: "/finance/budget/plan" },
  { key: "changes", label: "예산 변경(수시)", href: "/finance/budget/changes" },
  { key: "sources", label: "예산출처·통장", href: "/finance/budget/sources" },
  { key: "settings", label: "회계 설정", href: "/finance/settings" },
] as const;

export default function BudgetNav({ active, year, org, units, extra }: { active: (typeof TABS)[number]["key"]; year: number; org: string; units: { code: string; name: string }[]; extra?: string }) {
  const q = (y: number, o: string) => `?year=${y}&org=${o}${extra ?? ""}`;
  const base = TABS.find((t) => t.key === active)!.href;
  return (
    <div className="space-y-3">
      <div>
        <p className="text-xs font-semibold tracking-wide text-navy">회계 · 예산</p>
        <h2 className="mt-0.5 text-2xl font-bold text-ink">
          {year}년 {TABS.find((t) => t.key === active)!.label}
        </h2>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={`${t.href}${q(year, org)}`}
            className={`rounded-full border px-3 py-1 text-sm ${active === t.key ? "border-navy bg-navy text-white" : "border-line bg-card text-ink-body hover:bg-surface"}`}
          >
            {t.label}
          </Link>
        ))}
        <span className="mx-2 h-5 w-px bg-line" />
        {active !== "settings" &&
          units.map((o) => (
            <Link
              key={o.code}
              href={`${base}${q(year, o.code)}`}
              className={`rounded-full border px-3 py-1 text-sm ${org === o.code ? "border-ink bg-ink text-white" : "border-line bg-card text-ink-body hover:bg-surface"}`}
            >
              {o.name}
            </Link>
          ))}
        <span className="mx-2 h-5 w-px bg-line" />
        <Link href={`${base}${q(year - 1, org)}`} className="text-sm text-ink-muted hover:underline">
          ← {year - 1}
        </Link>
        <Link href={`${base}${q(year + 1, org)}`} className="text-sm text-ink-muted hover:underline">
          {year + 1} →
        </Link>
      </div>
    </div>
  );
}
