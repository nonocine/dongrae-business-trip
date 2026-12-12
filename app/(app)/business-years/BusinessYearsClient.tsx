"use client";

// 연도별 사업 화면 — 연도 선택 · [직전 연도 → 선택 연도 복사](관리자) · 탭 3개.
//   자료는 page.tsx(서버)가 읽어 내려 주고, 저장 뒤에는 router.refresh() 로 다시 받습니다.
//   화면 상태(연도·탭·쪽·검색어·필터·열어 둔 사업)는 모두 주소에 둡니다(shared.tsx setQuery 설명).
//   탭은 UrlTabs 와 같은 useUrlTab 훅을 쓰되, 바꾸기 전에 '저장 안 한 변경' 확인을 넣으려고 줄을 직접 그립니다.
import { useState, useTransition, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import Tabs from "@/app/components/Tabs";
import { useUrlTab } from "@/app/components/UrlTabs";
import Button from "@/app/components/Button";
import { cardCls, inputCls, labelCls, noticeWarning } from "@/lib/ui";
import type { BusinessYearData, CopyPreview } from "@/lib/businessYearData";
import type { BudgetBrief } from "@/lib/businessBudgetData";
import { copyFromPreviousYear, getYearCopyPreview } from "./actions";
import GoalsTab from "./GoalsTab";
import LinkTab from "./LinkTab";
import ProgramYearsTab from "./ProgramYearsTab";
import SubsidiesTab from "./SubsidiesTab";
import { MsgLine, confirmLeave, useLeaveGuard, type Msg } from "./shared";

export default function BusinessYearsClient({
  data,
  budgets,
  roundCounts,
  canManage,
}: {
  data: BusinessYearData;
  budgets: Record<string, BudgetBrief>;
  roundCounts: Record<string, number>;
  canManage: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname() ?? "/business-years";
  const [pending, start] = useTransition();
  const years = data.years.includes(data.year) ? data.years : [...data.years, data.year].sort((a, b) => a - b);

  // 창 닫기·뒤로 가기·다른 화면 링크 — 저장 안 한 변경이 있으면 확인.
  useLeaveGuard();

  // 탭 = ?tab= (기본 탭은 주소에서 뺌). 바꿀 때 기록을 쌓고(push) ?page 를 지웁니다.
  const tabKeys = canManage ? TAB_KEYS : TAB_KEYS.filter((k) => k !== "links");
  const { value: tab, select } = useUrlTab<TabKey>({ keys: tabKeys, defaultKey: "programs" });
  const [opened, setOpened] = useState<Set<TabKey>>(() => new Set([tab]));
  if (!opened.has(tab)) setOpened(new Set(opened).add(tab));

  // 연도는 서버 자료가 바뀌므로 router.push. 연도마다 다른 값(분류 필터·열어 둔 사업·쪽)은 지웁니다.
  const changeYear = (y: string) => {
    if (!confirmLeave()) return;
    const q = new URLSearchParams(window.location.search);
    q.set("year", y);
    for (const k of ["page", "gpage", "spage", "edit", "dtab", "goal"]) q.delete(k);
    start(() => router.push(`${pathname}?${q.toString()}`));
  };

  const panels: Record<TabKey, ReactNode> = {
    programs: <ProgramYearsTab data={data} budgets={budgets} roundCounts={roundCounts} canManage={canManage} />,
    goals: <GoalsTab data={data} canManage={canManage} />,
    subsidies: <SubsidiesTab data={data} canManage={canManage} />,
    links: canManage ? <LinkTab /> : null,
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className={labelCls}>
          연도
          <select
            className={`${inputCls} w-32`}
            value={data.year}
            onChange={(e) => changeYear(e.target.value)}
            disabled={pending}
            aria-busy={pending || undefined}
          >
            {years.map((y) => (
              <option key={y} value={y}>
                {y}년
              </option>
            ))}
          </select>
        </label>
        {canManage && <YearCopy key={data.year} toYear={data.year} />}
      </div>

      <Tabs
        ariaLabel="연도별 사업"
        idPrefix="business-years"
        value={tab}
        onChange={(k) => {
          if (k !== tab && confirmLeave()) select(k);
        }}
        items={[
          { key: "programs", label: "연도별 사업", count: data.programYears.length },
          { key: "goals", label: "분류", count: data.goals.length },
          { key: "subsidies", label: "재원·보조사업", count: data.subsidies.length },
          ...(canManage ? [{ key: "links" as const, label: "연결 관리" }] : []),
        ]}
      />
      {/* 한 번 연 탭은 숨겨 두기만 합니다(입력 중인 값 유지) — UrlTabs 와 같은 방식. 연도가 바뀌면 새로 그립니다. */}
      <div key={data.year}>
        {tabKeys.map((k) =>
          k === tab || opened.has(k) ? (
            <div
              key={k}
              role="tabpanel"
              id={`business-years-panel-${k}`}
              aria-labelledby={`business-years-tab-${k}`}
              hidden={k !== tab}
            >
              {panels[k]}
            </div>
          ) : null,
        )}
      </div>
    </div>
  );
}

const TAB_KEYS = ["programs", "goals", "subsidies", "links"] as const;
type TabKey = (typeof TAB_KEYS)[number];

// 직전 연도 → 선택 연도 복사. 미리보기(건수) → 확인 → 실행(한 번의 서버 작업).
function YearCopy({ toYear }: { toYear: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [withSubsidies, setWithSubsidies] = useState(false);
  const [preview, setPreview] = useState<CopyPreview | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const [loading, startLoad] = useTransition();
  const [running, startRun] = useTransition();
  const fromYear = toYear - 1;

  const load = (subs: boolean) => {
    setMsg(null);
    setPreview(null);
    startLoad(async () => {
      const res = await getYearCopyPreview(toYear, subs);
      if (!res.ok) setMsg({ ok: false, text: res.message });
      else setPreview(res.preview);
    });
  };

  const run = () => {
    if (!preview) return;
    if (
      !window.confirm(
        `${fromYear}년 → ${toYear}년 복사를 실행합니다.\n분류 ${preview.goals.copy}건 · 재원 ${preview.subsidies.copy}건 · 사업 ${preview.programs.copy}건을 새로 만듭니다. 계속할까요?`,
      )
    )
      return;
    setMsg(null);
    startRun(async () => {
      const res = await copyFromPreviousYear(toYear, withSubsidies);
      if (!res.ok) {
        setMsg({ ok: false, text: res.message });
        return;
      }
      const r = res.result;
      setMsg({
        ok: true,
        text: `복사했습니다 — 분류 ${r.goals.copy}건, 재원 ${r.subsidies.copy}건, 사업 ${r.programs.copy}건(건너뜀 ${r.programs.skip}건).`,
      });
      setPreview(null);
      router.refresh();
    });
  };

  if (!open) {
    return (
      <Button
        variant="secondary"
        onClick={() => {
          setOpen(true);
          load(withSubsidies);
        }}
      >
        {fromYear} → {toYear} 복사
      </Button>
    );
  }

  const nothing =
    preview && preview.goals.copy === 0 && preview.subsidies.copy === 0 && preview.programs.copy === 0;

  return (
    <section className={`${cardCls} w-full`} aria-label="연도 복사">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-ink">
          {fromYear}년 → {toYear}년 복사
        </h3>
        <button type="button" className="text-xs text-ink-muted hover:underline" onClick={() => setOpen(false)}>
          닫기
        </button>
      </div>
      <p className="mt-1 text-xs text-ink-muted">
        분류는 같은 이름이 없을 때만, 사업은 {toYear}년에 없는 것만 복사합니다. 복사한 사업은 상태 &lsquo;계획&rsquo;,
        계획서·평가서 문서와 드라이브 폴더는 비웁니다. 재원은 {toYear}년에 같은 이름이 있으면 연결합니다.
      </p>
      <label className="mt-2 flex items-center gap-2 text-sm text-ink-body">
        <input
          type="checkbox"
          checked={withSubsidies}
          onChange={(e) => {
            setWithSubsidies(e.target.checked);
            load(e.target.checked);
          }}
        />
        재원도 복사(금액은 0으로, 협약·정산 날짜와 교부액은 비움)
      </label>

      <div className="mt-3">
        {loading && <p className="text-sm text-ink-muted">건수를 세는 중…</p>}
        {preview && (
          <table className="w-full max-w-md text-sm">
            <thead>
              <tr className="text-xs text-ink-muted">
                <th className="py-1 text-left font-medium">항목</th>
                <th className="py-1 text-right font-medium">복사</th>
                <th className="py-1 text-right font-medium">건너뜀</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-t border-rule">
                <td className="py-1">분류</td>
                <td className="py-1 text-right tabular-nums">{preview.goals.copy}</td>
                <td className="py-1 text-right tabular-nums">{preview.goals.skip}</td>
              </tr>
              <tr className="border-t border-rule">
                <td className="py-1">재원{preview.subsidies.included ? "" : " (복사 안 함)"}</td>
                <td className="py-1 text-right tabular-nums">{preview.subsidies.copy}</td>
                <td className="py-1 text-right tabular-nums">{preview.subsidies.skip}</td>
              </tr>
              <tr className="border-t border-rule">
                <td className="py-1">연도별 사업</td>
                <td className="py-1 text-right font-semibold tabular-nums">{preview.programs.copy}</td>
                <td className="py-1 text-right tabular-nums">{preview.programs.skip}</td>
              </tr>
            </tbody>
          </table>
        )}
        {preview && (preview.programs.subsidyUnlinked > 0 || preview.programs.goalUnlinked > 0) && (
          <p className={`${noticeWarning} mt-2`}>
            {preview.programs.subsidyUnlinked > 0 &&
              `사업 ${preview.programs.subsidyUnlinked}건은 ${toYear}년에 같은 이름의 재원이 없어 재원 연결이 비워집니다. `}
            {preview.programs.goalUnlinked > 0 &&
              `사업 ${preview.programs.goalUnlinked}건은 분류 연결이 비워집니다.`}
          </p>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button loading={running} disabled={!preview || loading || !!nothing} onClick={run}>
          {nothing ? "복사할 것이 없습니다" : "복사 실행"}
        </Button>
        <MsgLine msg={msg} />
      </div>
    </section>
  );
}
