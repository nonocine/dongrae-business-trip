"use client";

import GradeMatrix from "@/app/(app)/hr/salary/GradeMatrix";
import { useMemo, useState, useTransition } from "react";
import {
  createSalaryYear,
  listGradeTable,
  listConfig,
  listEmployeeSalaryRows,
  saveGradeRow,
  deleteGradeRow,
  saveConfigRow,
  deleteConfigRow,
  saveEmployeeSalaryRows,
  type SalaryEmployee,
} from "@/app/(app)/hr/salary/actions";
import {
  CERT_LEVEL_OPTIONS,
  TEAM_OPTIONS,
  EMPTY_SALARY_EXTRA,
  formatKRW,
  formatConfigValue,
  isRateKey,
  formatRate,
  sortGradeRows,
  gradeSortKey,
  validateMonthRanges,
  calcMonthlyPayroll,
  estimateInsuranceByRate,
  salaryConfigForMonth,
  type SalaryGradeRow,
  type SalaryConfigRow,
  type EmployeeSalaryProfileRow,
  type SalaryExtra,
  type SalaryTeamValue,
} from "@/lib/salary";
import MonthlyPayrollSection from "@/app/(app)/hr/salary/MonthlyPayroll";
import {
  cardCls,
  btnPrimary,
  btnSecondary,
  btnDanger,
  noticeError,
  noticeSuccess,
} from "@/lib/ui";
import Tabs, { type TabItem } from "@/app/components/Tabs";
import { useUrlTab } from "@/app/components/UrlTabs";

const inCls =
  "block w-full rounded-md border border-line bg-card px-2.5 py-1.5 text-sm text-ink-body shadow-sm placeholder:text-ink-hint focus:border-navy focus:outline-none focus:ring-1 focus:ring-navy";
const thCls = "px-2 py-2 text-left text-xs font-semibold text-navy";
const tdCls = "px-2 py-2 align-middle text-sm text-ink-body";

type SectionKey = "grade" | "config" | "employee" | "monthly";
const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

export default function SalaryManager({
  initialYear,
  years,
  gradeTable,
  config,
  employees,
  salaryRows,
  isM0,
  canViewPersonal,
}: {
  initialYear: number;
  years: number[];
  gradeTable: SalaryGradeRow[];
  config: SalaryConfigRow[];
  employees: SalaryEmployee[];
  salaryRows: EmployeeSalaryProfileRow[];
  isM0: boolean;
  // 인사 파일 열람 — 월별 급여·직원별 급여 설정(개인별 금액). 없으면 호봉표·기준값만.
  canViewPersonal: boolean;
}) {
  // 섹션 탭 = 주소 ?tab= (화면 탭 정리 2단계). 개인별 금액 탭(월별·직원별)은 인사 파일
  //   열람이 없으면 키에서 빠져, 주소로 불러도 호봉표가 열립니다.
  const sectionKeys = useMemo<SectionKey[]>(
    () => (canViewPersonal ? ["monthly", "grade", "config", "employee"] : ["grade", "config"]),
    [canViewPersonal],
  );
  const { value: section, select: setSection } = useUrlTab<SectionKey>({
    keys: sectionKeys,
    defaultKey: canViewPersonal ? "monthly" : "grade",
  });
  const [year, setYear] = useState<number>(initialYear);
  const [yearList, setYearList] = useState<number[]>(
    years.length > 0 ? years : [initialYear]
  );

  // 연도 종속 데이터 — 서버에서 새로 불러와 교체.
  const [grades, setGrades] = useState<SalaryGradeRow[]>(gradeTable);
  const [configs, setConfigs] = useState<SalaryConfigRow[]>(config);
  const [rows, setRows] = useState<EmployeeSalaryProfileRow[]>(salaryRows);
  const [loading, startLoad] = useTransition();
  const [gradeView, setGradeView] = useState<"matrix" | "list">("matrix");
  // 목록 보기에서 고친 뒤 표 보기로 돌아오면 새로 읽도록(표는 자기 데이터를 따로 불러옴).
  const [matrixVersion, setMatrixVersion] = useState(0);

  function reload(targetYear: number) {
    startLoad(async () => {
      const [g, c, r] = await Promise.all([
        listGradeTable(targetYear),
        listConfig(targetYear),
        canViewPersonal ? listEmployeeSalaryRows(targetYear) : Promise.resolve([]),
      ]);
      setGrades(g);
      setConfigs(c);
      setRows(r);
    });
  }

  function onYearChange(y: number) {
    setYear(y);
    reload(y);
  }

  return (
    <div className="space-y-5">
      {/* 연도 선택 + 연도 추가 */}
      <section className={cardCls}>
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-sm font-semibold text-navy">기준 연도</label>
          <select
            value={year}
            onChange={(e) => onYearChange(Number(e.target.value))}
            className="rounded-md border border-line bg-card px-3 py-1.5 text-sm font-semibold text-ink shadow-sm focus:border-navy focus:outline-none focus:ring-1 focus:ring-navy"
          >
            {yearList.map((y) => (
              <option key={y} value={y}>
                {y}년
              </option>
            ))}
          </select>
          {loading && (
            <span className="text-xs text-ink-hint">불러오는 중…</span>
          )}
          <AddYearButton
            existingYears={yearList}
            latestYear={yearList[0] ?? year}
            onCreated={(newYear, next) => {
              setYearList(next);
              onYearChange(newYear);
            }}
          />
        </div>
      </section>

      {/* 섹션 탭 */}
      <Tabs
        ariaLabel="급여"
        value={section}
        onChange={setSection}
        items={(
          [
            { key: "monthly", label: "월별 급여", icon: "banknote" },
            { key: "grade", label: "호봉표", icon: "table" },
            { key: "config", label: "급여 기준값", icon: "sliders" },
            { key: "employee", label: "직원별 급여 설정", icon: "userCog" },
          ] satisfies TabItem<SectionKey>[]
        ).filter((t) => canViewPersonal || (t.key !== "monthly" && t.key !== "employee"))}
      />

      {!canViewPersonal && (
        <p className="text-xs text-ink-hint">
          월별 급여·직원별 급여 설정은 관장·부장과 관장이 지정한 사람(인사 파일 열람)만 봅니다.
        </p>
      )}
      {canViewPersonal && section === "monthly" && (
        <MonthlyPayrollSection year={year} isM0={isM0} />
      )}
      {section === "grade" && (
        <div className="space-y-3">
          {/* 호봉표 보기 방식 — 표 보기(급수×호봉, 기본) · 목록 보기(예전 한 줄 목록·행 추가/삭제). */}
          <div role="tablist" aria-label="호봉표 보기 방식" className="inline-flex rounded-lg border border-line bg-surface p-0.5">
            {(
              [
                ["matrix", "표 보기"],
                ["list", "목록 보기"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={gradeView === k}
                onClick={() => setGradeView(k)}
                className={`rounded-md px-3 py-1 text-sm font-semibold transition ${
                  gradeView === k ? "bg-card text-navy shadow-sm" : "text-ink-muted hover:text-ink"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {gradeView === "matrix" ? (
            <GradeMatrix key={`${year}-${matrixVersion}`} year={year} onSaved={() => reload(year)} />
          ) : (
            <GradeTableSection
              year={year}
              grades={grades}
              onRefresh={() => {
                reload(year);
                setMatrixVersion((v) => v + 1);
              }}
            />
          )}
        </div>
      )}
      {section === "config" && (
        <ConfigSection
          year={year}
          configs={configs}
          onRefresh={() => reload(year)}
        />
      )}
      {canViewPersonal && section === "employee" && (
        <EmployeeSalarySection
          year={year}
          grades={grades}
          configs={configs}
          employees={employees}
          rows={rows}
          onRefresh={() => reload(year)}
        />
      )}
    </div>
  );
}

// =====================================================================
// 연도 추가 버튼 — 빈 연도 또는 특정 연도 복사.
// =====================================================================
function AddYearButton({
  existingYears,
  latestYear,
  onCreated,
}: {
  existingYears: number[];
  latestYear: number;
  onCreated: (newYear: number, nextYears: number[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [newYear, setNewYear] = useState<string>(String(latestYear + 1));
  const [copyFrom, setCopyFrom] = useState<string>(
    existingYears.length > 0 ? String(latestYear) : ""
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`${btnSecondary} ml-auto`}
      >
        + 연도 추가
      </button>
    );
  }

  return (
    <div className="ml-auto flex flex-wrap items-end gap-2 rounded-lg border border-line bg-surface p-2">
      <div>
        <label className="block text-[11px] font-semibold text-navy">
          새 연도
        </label>
        <input
          type="number"
          value={newYear}
          onChange={(e) => setNewYear(e.target.value)}
          className={`${inCls} w-24`}
        />
      </div>
      <div>
        <label className="block text-[11px] font-semibold text-navy">
          복사 원본
        </label>
        <select
          value={copyFrom}
          onChange={(e) => setCopyFrom(e.target.value)}
          className={`${inCls} w-28`}
        >
          <option value="">빈 표로 시작</option>
          {existingYears.map((y) => (
            <option key={y} value={y}>
              {y}년 복사
            </option>
          ))}
        </select>
      </div>
      <button
        type="button"
        disabled={pending}
        onClick={() => {
          setError(null);
          start(async () => {
            const y = Number(newYear);
            const res = await createSalaryYear(
              y,
              copyFrom ? Number(copyFrom) : null
            );
            if (res.ok) {
              const next = Array.from(new Set([...existingYears, y])).sort(
                (a, b) => b - a
              );
              setOpen(false);
              onCreated(y, next);
            } else {
              setError(res.message);
            }
          });
        }}
        className={btnPrimary}
      >
        {pending ? "생성 중…" : "생성"}
      </button>
      <button
        type="button"
        onClick={() => {
          setOpen(false);
          setError(null);
        }}
        className={btnSecondary}
      >
        취소
      </button>
      {error && <p className="w-full text-xs text-stamp">{error}</p>}
    </div>
  );
}

// =====================================================================
// 호봉표 섹션
// =====================================================================
function GradeTableSection({
  year,
  grades,
  onRefresh,
}: {
  year: number;
  grades: SalaryGradeRow[];
  onRefresh: () => void;
}) {
  const sorted = useMemo(() => sortGradeRows(grades), [grades]);
  // 화면에 내려온 호봉표는 "지금 유효한 최신 발효분" 한 세트입니다(서버에서 필터).
  //   추가·수정도 그 발효분에 붙습니다. 지난 발효분(구 단가)은 DB 에 이력으로 남고
  //   명세서 계산이 급여월 기준으로 알아서 골라 씁니다.
  const effectiveFrom = sorted[0]?.effective_from ?? "";
  const [editId, setEditId] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  // 편집/추가 폼 값.
  const [form, setForm] = useState({ grade: "", step: "", base: "" });

  function beginAdd() {
    setEditId("new");
    setForm({ grade: "", step: "", base: "" });
    setMsg(null);
  }
  function beginEdit(r: SalaryGradeRow) {
    setEditId(r.id);
    setForm({ grade: r.grade, step: String(r.step), base: String(r.base_salary) });
    setMsg(null);
  }
  function save() {
    setMsg(null);
    start(async () => {
      const res = await saveGradeRow({
        id: editId === "new" ? null : editId,
        year,
        grade: form.grade,
        step: Number(form.step),
        base_salary: Number(form.base),
        effective_from: effectiveFrom || null,
      });
      if (res.ok) {
        setEditId(null);
        setMsg({ ok: true, text: "저장되었습니다." });
        onRefresh();
      } else {
        setMsg({ ok: false, text: res.message });
      }
    });
  }
  function remove(r: SalaryGradeRow) {
    if (!confirm(`${r.grade} ${r.step}호봉 행을 삭제할까요?`)) return;
    setMsg(null);
    start(async () => {
      const res = await deleteGradeRow(r.id);
      if (res.ok) {
        setMsg({ ok: true, text: "삭제되었습니다." });
        onRefresh();
      } else {
        setMsg({ ok: false, text: res.message });
      }
    });
  }

  return (
    <section className={cardCls}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-ink">{year}년 호봉표</h3>
          {/* 임금 인상이 연중에 발효되므로 호봉표는 발효월 단위로 쌓입니다.
              화면·편집 대상은 지금 유효한 최신 발효분이고, 지난 발효분은 이력으로
              남아 그 달 명세서에 계속 쓰입니다(과거 소급 방지). */}
          {effectiveFrom && (
            <p className="mt-0.5 text-xs text-ink-muted">
              {effectiveFrom} 발효분 ({sorted.length}행) — 이 단가는 발효월부터
              적용됩니다. 이전 발효분은 그 달 명세서용으로 보존됩니다.
            </p>
          )}
        </div>
        {editId !== "new" && (
          <button type="button" onClick={beginAdd} className={btnSecondary}>
            + 호봉 추가
          </button>
        )}
      </div>

      {msg && (
        <p className={`mb-3 ${msg.ok ? noticeSuccess : noticeError}`}>
          {msg.text}
        </p>
      )}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px] border-collapse">
          <thead>
            <tr className="border-b border-line">
              <th className={thCls}>급수</th>
              <th className={thCls}>호봉</th>
              <th className={`${thCls} text-right`}>기본급(월)</th>
              <th className={`${thCls} text-right`}>관리</th>
            </tr>
          </thead>
          <tbody>
            {editId === "new" && (
              <GradeEditRow
                form={form}
                setForm={setForm}
                onSave={save}
                onCancel={() => setEditId(null)}
                pending={pending}
              />
            )}
            {sorted.map((r) =>
              editId === r.id ? (
                <GradeEditRow
                  key={r.id}
                  form={form}
                  setForm={setForm}
                  onSave={save}
                  onCancel={() => setEditId(null)}
                  pending={pending}
                />
              ) : (
                <tr key={r.id} className="border-b border-line/60">
                  <td className={tdCls}>{r.grade}</td>
                  <td className={tdCls}>{r.step}호봉</td>
                  <td className={`${tdCls} text-right font-mono`}>
                    {formatKRW(r.base_salary)}
                  </td>
                  <td className={`${tdCls} text-right`}>
                    <div className="flex justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => beginEdit(r)}
                        className="rounded border border-line px-2 py-1 text-xs text-ink-muted hover:bg-surface"
                      >
                        수정
                      </button>
                      <button
                        type="button"
                        onClick={() => remove(r)}
                        className="rounded border border-stamp px-2 py-1 text-xs text-stamp hover:bg-stamp-soft"
                      >
                        삭제
                      </button>
                    </div>
                  </td>
                </tr>
              )
            )}
            {sorted.length === 0 && editId !== "new" && (
              <tr>
                <td colSpan={4} className="py-8 text-center text-sm text-ink-hint">
                  {year}년 호봉표가 비어 있습니다. “+ 호봉 추가”로 입력하세요.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function GradeEditRow({
  form,
  setForm,
  onSave,
  onCancel,
  pending,
}: {
  form: { grade: string; step: string; base: string };
  setForm: (f: { grade: string; step: string; base: string }) => void;
  onSave: () => void;
  onCancel: () => void;
  pending: boolean;
}) {
  return (
    <tr className="border-b border-line bg-navy-soft/30">
      <td className="px-2 py-2">
        <input
          value={form.grade}
          onChange={(e) => setForm({ ...form, grade: e.target.value })}
          placeholder="6급"
          className={`${inCls} w-24`}
        />
      </td>
      <td className="px-2 py-2">
        <input
          type="number"
          value={form.step}
          onChange={(e) => setForm({ ...form, step: e.target.value })}
          placeholder="5"
          className={`${inCls} w-20`}
        />
      </td>
      <td className="px-2 py-2">
        <input
          type="number"
          value={form.base}
          onChange={(e) => setForm({ ...form, base: e.target.value })}
          placeholder="2064690"
          className={`${inCls} text-right font-mono`}
        />
      </td>
      <td className="px-2 py-2">
        <div className="flex justify-end gap-1">
          <button
            type="button"
            onClick={onSave}
            disabled={pending}
            className="rounded bg-navy px-2.5 py-1 text-xs font-semibold text-white hover:bg-navy-strong disabled:opacity-60"
          >
            {pending ? "…" : "저장"}
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="rounded border border-line px-2.5 py-1 text-xs text-ink-muted hover:bg-surface"
          >
            취소
          </button>
        </div>
      </td>
    </tr>
  );
}

// 기준값 입력 줄 — 새 기준 추가(key·라벨까지) 또는 [값 변경](금액·적용 시작 월만).
function ConfigEditRow({
  form,
  setForm,
  keyEditable,
  onSave,
  onCancel,
  pending,
}: {
  form: { key: string; label: string; value: string; month: number };
  setForm: (f: { key: string; label: string; value: string; month: number }) => void;
  keyEditable: boolean;
  onSave: () => void;
  onCancel: () => void;
  pending: boolean;
}) {
  return (
    <tr className="border-b border-line bg-navy-soft/30">
      <td className="px-2 py-2">
        {keyEditable ? (
          <input
            value={form.key}
            onChange={(e) => setForm({ ...form, key: e.target.value })}
            placeholder="meal_allowance"
            className={`${inCls} font-mono`}
          />
        ) : (
          <span className="font-mono text-xs">{form.key}</span>
        )}
      </td>
      <td className="px-2 py-2">
        {keyEditable ? (
          <input
            value={form.label}
            onChange={(e) => setForm({ ...form, label: e.target.value })}
            placeholder="급식비(월)"
            className={inCls}
          />
        ) : (
          <span className="text-sm">{form.label || "-"}</span>
        )}
      </td>
      <td className="px-2 py-2">
        <input
          type="number"
          step="any"
          value={form.value}
          onChange={(e) => setForm({ ...form, value: e.target.value })}
          placeholder="새 값"
          className={`${inCls} text-right font-mono`}
        />
        {isRateKey(form.key.trim()) && (
          <p className="mt-1 text-right text-[11px] text-ink-hint">
            요율(소수 입력) = {formatRate(Number(form.value))}
          </p>
        )}
      </td>
      <td className="px-2 py-2">
        <label className="flex items-center gap-1 text-xs text-ink-muted">
          <select
            value={form.month}
            onChange={(e) => setForm({ ...form, month: Number(e.target.value) })}
            className={inCls}
            aria-label="적용 시작 월"
          >
            {MONTHS.map((m) => (
              <option key={m} value={m}>
                {m}월
              </option>
            ))}
          </select>
          <span className="whitespace-nowrap">부터</span>
        </label>
      </td>
      <td className="px-2 py-2">
        <div className="flex justify-end gap-1">
          <button
            type="button"
            onClick={onSave}
            disabled={pending}
            className="rounded bg-navy px-2.5 py-1 text-xs font-semibold text-white hover:bg-navy-strong disabled:opacity-60"
          >
            {pending ? "…" : "저장"}
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="rounded border border-line px-2.5 py-1 text-xs text-ink-muted hover:bg-surface"
          >
            취소
          </button>
        </div>
      </td>
    </tr>
  );
}

// =====================================================================
// 급여 기준값 섹션
//   * 수당은 연중 언제든 바뀔 수 있습니다(관장 원칙, 2026-10). 값을 고치지 않고
//     [값 변경]으로 "새 금액 + 적용 시작 월" 행을 더합니다. 이력은 항목 옆에
//     "1월 50,000 → 8월 120,000" 으로 보이고, 잘못 넣은 행은 이력에서 지웁니다.
// =====================================================================
function ConfigSection({
  year,
  configs,
  onRefresh,
}: {
  year: number;
  configs: SalaryConfigRow[];
  onRefresh: () => void;
}) {
  // key 별로 묶고 적용 시작 월 순서로.
  const groups = useMemo(() => {
    const m = new Map<string, SalaryConfigRow[]>();
    for (const r of configs) m.set(r.config_key, [...(m.get(r.config_key) ?? []), r]);
    return [...m.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, rows]) => ({
        key,
        rows: [...rows].sort((a, b) => a.effective_month - b.effective_month),
      }));
  }, [configs]);
  // "지금 값" 기준 월 — 올해면 이번 달, 지난해는 12월, 다음 해는 1월.
  // 렌더마다 시계를 읽지 않도록 처음 한 번만 잡습니다(react-hooks/purity).
  const [nowMs] = useState(() => Date.now());
  const now = new Date(nowMs + 9 * 3600 * 1000);
  const nowYear = now.getUTCFullYear();
  const refMonth = year === nowYear ? now.getUTCMonth() + 1 : year < nowYear ? 12 : 1;

  const [editKey, setEditKey] = useState<string | null>(null); // "new" = 새 기준
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const [form, setForm] = useState({ key: "", label: "", value: "", month: 1 });

  function beginAdd() {
    setEditKey("new");
    setForm({ key: "", label: "", value: "", month: 1 });
    setMsg(null);
  }
  function beginChange(key: string, rows: SalaryConfigRow[]) {
    setEditKey(key);
    const last = rows[rows.length - 1];
    setForm({
      key,
      label: rows.find((r) => r.label)?.label ?? "",
      value: "",
      month: Math.min(12, Math.max(refMonth, (last?.effective_month ?? 0) + 1)),
    });
    setMsg(null);
  }
  function save() {
    setMsg(null);
    if (form.value.trim() === "") {
      setMsg({ ok: false, text: "새 값을 입력해주세요." });
      return;
    }
    start(async () => {
      const res = await saveConfigRow({
        year,
        config_key: form.key,
        config_value: Number(form.value),
        label: form.label,
        effective_month: form.month,
      });
      if (res.ok) {
        setEditKey(null);
        setMsg({ ok: true, text: `저장되었습니다. ${form.month}월분부터 새 값이 쓰입니다.` });
        onRefresh();
      } else {
        setMsg({ ok: false, text: res.message });
      }
    });
  }
  function remove(r: SalaryConfigRow) {
    const v = formatConfigValue(r.config_key, r.config_value);
    if (!confirm(`'${r.label || r.config_key}' ${r.effective_month}월부터 ${v} 행을 삭제할까요?\n(이미 확정된 월별 급여·체결된 계약서 금액은 바뀌지 않습니다)`)) return;
    setMsg(null);
    start(async () => {
      const res = await deleteConfigRow(r.id);
      if (res.ok) {
        setMsg({ ok: true, text: "삭제되었습니다." });
        onRefresh();
      } else {
        setMsg({ ok: false, text: res.message });
      }
    });
  }

  const editRow = (rowKey: string, keyEditable: boolean) => (
    <ConfigEditRow
      key={rowKey}
      form={form}
      setForm={setForm}
      keyEditable={keyEditable}
      onSave={save}
      onCancel={() => setEditKey(null)}
      pending={pending}
    />
  );

  return (
    <section className={cardCls}>
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-bold text-ink">{year}년 급여 기준값</h3>
        {editKey !== "new" && (
          <button type="button" onClick={beginAdd} className={btnSecondary}>
            + 기준 추가
          </button>
        )}
      </div>
      <p className="mb-3 text-xs text-ink-hint">
        수당 단가·요율 등 급여 계산에 쓰이는 기준값입니다. 금액이 바뀌면 [값 변경]에서 새
        금액과 적용 시작 월을 넣으세요 — 그 달부터 새 값, 이전 달은 이전 값으로 계산합니다.
        확정된 월별 급여와 체결된 계약서는 저장된 금액 그대로입니다. (요율은 소수로 입력 —
        예: 4.5% → 0.045)
      </p>

      {msg && (
        <p className={`mb-3 ${msg.ok ? noticeSuccess : noticeError}`}>
          {msg.text}
        </p>
      )}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] border-collapse">
          <thead>
            <tr className="border-b border-line">
              <th className={thCls}>key</th>
              <th className={thCls}>이름(라벨)</th>
              <th className={`${thCls} text-right`}>{refMonth}월 값</th>
              <th className={thCls}>적용 이력</th>
              <th className={`${thCls} text-right`}>관리</th>
            </tr>
          </thead>
          <tbody>
            {editKey === "new" && editRow("new", true)}
            {groups.map(({ key, rows }) => {
              const current = [...rows].reverse().find((r) => r.effective_month <= refMonth) ?? null;
              const label = rows.find((r) => r.label)?.label ?? null;
              return [
                <tr key={key} className="border-b border-line/60">
                  <td className={`${tdCls} font-mono text-xs`}>{key}</td>
                  <td className={tdCls}>{label ?? "-"}</td>
                  <td className={`${tdCls} text-right font-mono`}>
                    {current ? formatConfigValue(key, current.config_value) : (
                      <span className="text-xs text-ink-hint">{rows[0]?.effective_month}월부터</span>
                    )}
                  </td>
                  <td className={tdCls}>
                    <div className="flex flex-wrap items-center gap-1 text-xs" data-testid={`config-history-${key}`}>
                      {rows.map((r, i) => (
                        <span key={r.id} className="inline-flex items-center gap-1">
                          {i > 0 && <span className="text-ink-hint">→</span>}
                          <span className="rounded border border-line px-1.5 py-0.5 font-mono">
                            {r.effective_month}월 {formatConfigValue(key, r.config_value)}
                            <button
                              type="button"
                              onClick={() => remove(r)}
                              disabled={pending}
                              className="ml-1 text-stamp hover:underline disabled:opacity-60"
                              aria-label={`${r.effective_month}월 행 삭제`}
                              title="이 행 삭제(잘못 넣은 값)"
                            >
                              ×
                            </button>
                          </span>
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className={`${tdCls} text-right`}>
                    <button
                      type="button"
                      onClick={() => beginChange(key, rows)}
                      className="whitespace-nowrap rounded border border-line px-2 py-1 text-xs text-ink-muted hover:bg-surface"
                    >
                      값 변경
                    </button>
                  </td>
                </tr>,
                editKey === key ? editRow(`${key}-edit`, false) : null,
              ];
            })}
            {groups.length === 0 && editKey !== "new" && (
              <tr>
                <td colSpan={5} className="py-8 text-center text-sm text-ink-hint">
                  {year}년 기준값이 없습니다. “+ 기준 추가”로 입력하세요.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// =====================================================================
// 직원별 급여 설정 섹션
// =====================================================================
type EditRow = {
  key: string;
  grade: string;
  step: number | "";
  start_month: number;
  end_month: number;
  extra: SalaryExtra;
};

let _rowSeq = 0;
function newEditRow(): EditRow {
  _rowSeq += 1;
  return {
    key: `r${_rowSeq}`,
    grade: "",
    step: "",
    start_month: 1,
    end_month: 12,
    extra: { ...EMPTY_SALARY_EXTRA },
  };
}

// 4대보험 입력 칸 — 공단 고지액 직접 입력 + 요율 참고치(회색) 표시.
function InsuranceInput({
  label,
  value,
  estimate,
  onChange,
}: {
  label: string;
  value: number;
  estimate: number | null;
  onChange: (n: number) => void;
}) {
  return (
    <div>
      <label className="block text-[11px] font-semibold text-navy">{label}</label>
      <input
        type="number"
        value={value || ""}
        onChange={(e) => onChange(Number(e.target.value || 0))}
        placeholder="공단 고지액 입력"
        className={`${inCls} text-right font-mono`}
      />
      {estimate != null && (
        <p className="mt-0.5 text-[10px] text-ink-hint">
          계산 참고: 약 {formatKRW(estimate)}원
        </p>
      )}
    </div>
  );
}

function EmployeeSalarySection({
  year,
  grades,
  configs,
  employees,
  rows,
  onRefresh,
}: {
  year: number;
  grades: SalaryGradeRow[];
  configs: SalaryConfigRow[];
  employees: SalaryEmployee[];
  rows: EmployeeSalaryProfileRow[];
  onRefresh: () => void;
}) {
  const [selected, setSelected] = useState<string>("");


  // 직원별 기존 행 수(요약 배지).
  const countByDriver = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of rows) m.set(r.driver_id, (m.get(r.driver_id) ?? 0) + 1);
    return m;
  }, [rows]);

  const selectedEmp = employees.find((e) => e.driver_id === selected) ?? null;

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[300px_1fr]">
      {/* 직원 목록 */}
      <section className={`${cardCls} h-fit`}>
        <h3 className="mb-2 text-sm font-bold text-ink">직원 ({year}년)</h3>
        <ul className="space-y-1">
          {employees.map((e) => {
            const cnt = countByDriver.get(e.driver_id) ?? 0;
            const active = e.driver_id === selected;
            return (
              <li key={e.driver_id}>
                <button
                  type="button"
                  onClick={() => setSelected(e.driver_id)}
                  className={`flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-sm transition ${
                    active ? "bg-navy-soft ring-1 ring-navy" : "hover:bg-surface"
                  } ${e.employment_status === "resigned" ? "opacity-60" : ""}`}
                >
                  <span className="flex items-center gap-1.5">
                    <span className="font-medium text-ink">{e.name}</span>
                    {e.rank && (
                      <span className="text-xs text-ink-hint">{e.rank}</span>
                    )}
                    {e.employment_status === "resigned" && (
                      <span className="rounded-full bg-warning-soft px-1.5 py-0.5 text-[10px] font-semibold text-warning">
                        퇴사
                      </span>
                    )}
                  </span>
                  {cnt > 0 && (
                    <span className="rounded-full bg-success-soft px-1.5 py-0.5 text-[10px] font-semibold text-success">
                      {cnt}구간
                    </span>
                  )}
                </button>
              </li>
            );
          })}
          {employees.length === 0 && (
            <li className="py-3 text-center text-xs text-ink-hint">
              직원이 없습니다.
            </li>
          )}
        </ul>
      </section>

      {/* 편집 패널 */}
      {selectedEmp ? (
        <EmployeeSalaryEditor
          key={`${selectedEmp.driver_id}-${year}`}
          year={year}
          grades={grades}
          configs={configs}
          employee={selectedEmp}
          existingRows={rows.filter((r) => r.driver_id === selectedEmp.driver_id)}
          onRefresh={onRefresh}
        />
      ) : (
        <section className={cardCls}>
          <div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
            <span aria-hidden className="text-4xl text-ink-hint">
              💰
            </span>
            <p className="text-sm text-ink-muted">
              왼쪽에서 직원을 선택하면 급여 설정을 입력할 수 있습니다.
            </p>
          </div>
        </section>
      )}
    </div>
  );
}

function EmployeeSalaryEditor({
  year,
  grades,
  configs,
  employee,
  existingRows,
  onRefresh,
}: {
  year: number;
  grades: SalaryGradeRow[];
  // 기준값 행(적용 시작 월 포함). 미리보기는 구간 마지막 달 값으로 계산합니다.
  configs: SalaryConfigRow[];
  employee: SalaryEmployee;
  existingRows: EmployeeSalaryProfileRow[];
  onRefresh: () => void;
}) {
  const [editRows, setEditRows] = useState<EditRow[]>(() =>
    existingRows.length > 0
      ? existingRows
          .sort((a, b) => a.start_month - b.start_month)
          .map((r) => ({
            key: `e${r.id}`,
            grade: r.grade,
            step: r.step,
            start_month: r.start_month,
            end_month: r.end_month,
            extra: r.extra,
          }))
      : [newEditRow()]
  );
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  // 미리보기 기준 구간(여러 구간이면 구간별 기본급이 달라 선택). 기본 구간 1.
  const [previewIdx, setPreviewIdx] = useState(0);

  // 급수 목록(현재 연도 호봉표) + 급수→호봉 목록.
  const gradeNames = useMemo(() => {
    const set = new Set(grades.map((g) => g.grade));
    return Array.from(set).sort((a, b) => gradeSortKey(a) - gradeSortKey(b));
  }, [grades]);
  const stepsOf = (grade: string) =>
    grades
      .filter((g) => g.grade === grade)
      .map((g) => g.step)
      .sort((a, b) => a - b);
  const baseOf = (grade: string, step: number | "") => {
    if (step === "") return null;
    const hit = grades.find((g) => g.grade === grade && g.step === step);
    return hit ? hit.base_salary : null;
  };

  function patch(key: string, next: Partial<EditRow>) {
    setEditRows((prev) =>
      prev.map((r) => (r.key === key ? { ...r, ...next } : r))
    );
  }
  function patchExtra(key: string, next: Partial<SalaryExtra>) {
    setEditRows((prev) =>
      prev.map((r) =>
        r.key === key ? { ...r, extra: { ...r.extra, ...next } } : r
      )
    );
  }

  // 겹침 미리보기(클라이언트).
  const overlap = useMemo(() => {
    const check = validateMonthRanges(
      editRows.map((r) => ({
        start_month: r.start_month,
        end_month: r.end_month,
      }))
    );
    return check.ok ? null : check.message;
  }, [editRows]);

  // 월 급여 미리보기 — 선택 구간의 기본급 + extra 로 공용 계산 엔진 호출.
  const hasConfig = configs.length > 0;
  const pIdx = Math.min(previewIdx, editRows.length - 1);
  const previewRow = editRows[pIdx] ?? null;
  const previewBase = previewRow ? baseOf(previewRow.grade, previewRow.step) : null;
  // extra(체크박스·가족수당·갑근세 등) 변경 시 재계산되도록 직렬화 키를 의존성에.
  const previewExtraKey = JSON.stringify(previewRow?.extra ?? null);
  const preview = useMemo(() => {
    if (!hasConfig || !previewRow || previewBase == null) return null;
    return calcMonthlyPayroll({
      baseSalary: previewBase,
      extra: previewRow.extra,
      config: salaryConfigForMonth(configs, previewRow.end_month),
      // 교통보조비 급수 구간 판정 — 명세서 계산과 같은 입력을 줍니다.
      grade: previewRow.grade,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasConfig, previewBase, configs, previewRow, previewExtraKey]);

  function save() {
    setMsg(null);
    start(async () => {
      const res = await saveEmployeeSalaryRows({
        driverId: employee.driver_id,
        year,
        rows: editRows.map((r) => ({
          grade: r.grade,
          step: Number(r.step),
          start_month: r.start_month,
          end_month: r.end_month,
          extra: r.extra,
        })),
      });
      if (res.ok) {
        setMsg({ ok: true, text: "저장되었습니다." });
        onRefresh();
      } else {
        setMsg({ ok: false, text: res.message });
      }
    });
  }

  return (
    <section className={cardCls}>
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-bold text-ink">
          {employee.name}
          {employee.rank && (
            <span className="ml-1.5 text-xs font-normal text-ink-muted">
              {employee.rank}
            </span>
          )}
          <span className="ml-2 text-xs font-normal text-ink-hint">
            {year}년 급여 설정
          </span>
        </h3>
        <button
          type="button"
          onClick={() => setEditRows((prev) => [...prev, newEditRow()])}
          className={btnSecondary}
        >
          + 구간 추가
        </button>
      </div>

      {employee.employment_status === "resigned" && (
        <p className="mb-3 rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">
          퇴사 직원입니다{employee.resignation_date
            ? ` (퇴사일 ${employee.resignation_date})`
            : ""}
          . 퇴사일까지의 급여 산정을 위해 설정을 유지·입력할 수 있습니다.
        </p>
      )}

      <p className="mb-3 text-xs text-ink-hint">
        연중 호봉이 바뀌면 “구간 추가”로 월 구간을 나눠 입력하세요. (예: 1~5월
        6급5호봉 / 6~12월 6급6호봉)
      </p>

      {/* 소속 팀 — 급여대장 그룹(센터/방과후아카데미). 모든 구간에 동일 적용. */}
      <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface/60 px-3 py-2">
        <label className="text-xs font-semibold text-navy">소속 팀</label>
        <select
          value={editRows[0]?.extra.team ?? ""}
          onChange={(e) =>
            setEditRows((prev) =>
              prev.map((r) => ({
                ...r,
                extra: {
                  ...r.extra,
                  team: e.target.value as SalaryTeamValue,
                },
              }))
            )
          }
          className="rounded-md border border-line bg-card px-2.5 py-1.5 text-sm text-ink-body focus:border-navy focus:outline-none focus:ring-1 focus:ring-navy"
        >
          {TEAM_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <span className="text-[11px] text-ink-hint">
          급여대장에서 센터/배치지도사/방과후아카데미 그룹을 나누는 기준입니다. (이미 생성한 달의 급여대장은 생성 당시 소속 그대로)
        </span>
      </div>

      <div className="space-y-4">
        {editRows.map((r, idx) => {
          const base = baseOf(r.grade, r.step);
          // 4대보험 요율 참고치 — 입력 칸 옆 "계산 참고" 표시용(실제 공제는 입력값).
          const estIns =
            hasConfig && base != null
              ? estimateInsuranceByRate({
                  baseSalary: base,
                  extra: r.extra,
                  config: salaryConfigForMonth(configs, r.end_month),
                  grade: r.grade,
                })
              : null;
          return (
            <div
              key={r.key}
              className="rounded-lg border border-line bg-surface/60 p-3"
            >
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-bold text-navy">
                  구간 {idx + 1}
                </span>
                {editRows.length > 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      setEditRows((prev) => prev.filter((x) => x.key !== r.key))
                    }
                    className="text-xs text-stamp hover:underline"
                  >
                    구간 삭제
                  </button>
                )}
              </div>

              {/* 급수·호봉·월 구간 */}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div>
                  <label className="block text-[11px] font-semibold text-navy">
                    급수
                  </label>
                  <select
                    value={r.grade}
                    onChange={(e) =>
                      patch(r.key, { grade: e.target.value, step: "" })
                    }
                    className={inCls}
                  >
                    <option value="">선택</option>
                    {gradeNames.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-navy">
                    호봉
                  </label>
                  <select
                    value={r.step === "" ? "" : String(r.step)}
                    onChange={(e) =>
                      patch(r.key, {
                        step: e.target.value === "" ? "" : Number(e.target.value),
                      })
                    }
                    disabled={!r.grade}
                    className={inCls}
                  >
                    <option value="">선택</option>
                    {stepsOf(r.grade).map((s) => (
                      <option key={s} value={s}>
                        {s}호봉
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-navy">
                    시작월
                  </label>
                  <select
                    value={r.start_month}
                    onChange={(e) =>
                      patch(r.key, { start_month: Number(e.target.value) })
                    }
                    className={inCls}
                  >
                    {MONTHS.map((m) => (
                      <option key={m} value={m}>
                        {m}월
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-navy">
                    종료월
                  </label>
                  <select
                    value={r.end_month}
                    onChange={(e) =>
                      patch(r.key, { end_month: Number(e.target.value) })
                    }
                    className={inCls}
                  >
                    {MONTHS.map((m) => (
                      <option key={m} value={m}>
                        {m}월
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <p className="mt-1.5 text-[11px] text-ink-muted">
                기본급(참고):{" "}
                <span className="font-mono font-semibold text-ink-body">
                  {base == null ? "-" : `${formatKRW(base)}원`}
                </span>
              </p>

              {/* 개인 항목(extra) */}
              <div className="mt-3 grid grid-cols-2 gap-2 border-t border-line/70 pt-3 sm:grid-cols-3">
                <div>
                  <label className="block text-[11px] font-semibold text-navy">
                    가족수당(월)
                  </label>
                  <input
                    type="number"
                    value={r.extra.family_allowance || ""}
                    onChange={(e) =>
                      patchExtra(r.key, {
                        family_allowance: Number(e.target.value || 0),
                      })
                    }
                    placeholder="0"
                    className={`${inCls} text-right font-mono`}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-navy">
                    자격수당 등급
                  </label>
                  <select
                    value={r.extra.cert_level}
                    onChange={(e) =>
                      patchExtra(r.key, {
                        cert_level: e.target.value as SalaryExtra["cert_level"],
                      })
                    }
                    className={inCls}
                  >
                    {CERT_LEVEL_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-navy">
                    갑근세(월)
                  </label>
                  <input
                    type="number"
                    value={r.extra.income_tax || ""}
                    onChange={(e) =>
                      patchExtra(r.key, {
                        income_tax: Number(e.target.value || 0),
                      })
                    }
                    placeholder="공단 고지액 입력"
                    className={`${inCls} text-right font-mono`}
                  />
                  <p className="mt-0.5 text-[10px] text-ink-hint">
                    주민세는 갑근세의 10% 자동 계산
                  </p>
                </div>
                <InsuranceInput
                  label="국민연금(월)"
                  value={r.extra.pension}
                  estimate={estIns?.pension ?? null}
                  onChange={(n) => patchExtra(r.key, { pension: n })}
                />
                <InsuranceInput
                  label="국민건강(월)"
                  value={r.extra.health}
                  estimate={estIns?.health ?? null}
                  onChange={(n) => patchExtra(r.key, { health: n })}
                />
                <InsuranceInput
                  label="장기요양(월)"
                  value={r.extra.longterm_care}
                  estimate={estIns?.longterm_care ?? null}
                  onChange={(n) => patchExtra(r.key, { longterm_care: n })}
                />
                <InsuranceInput
                  label="고용보험(월)"
                  value={r.extra.employment_ins}
                  estimate={estIns?.employment ?? null}
                  onChange={(n) => patchExtra(r.key, { employment_ins: n })}
                />
                <div>
                  <label className="block text-[11px] font-semibold text-navy">
                    상조회비(개인 예외)
                  </label>
                  <input
                    type="number"
                    value={r.extra.sangjo ?? ""}
                    onChange={(e) =>
                      patchExtra(r.key, {
                        sangjo:
                          e.target.value === "" ? null : Number(e.target.value),
                      })
                    }
                    placeholder="기본값 사용"
                    className={`${inCls} text-right font-mono`}
                  />
                </div>
                <label className="flex items-center gap-1.5 pt-5 text-xs text-ink-body">
                  <input
                    type="checkbox"
                    checked={r.extra.meal_target}
                    onChange={(e) =>
                      patchExtra(r.key, { meal_target: e.target.checked })
                    }
                    className="h-3.5 w-3.5 rounded border-line text-navy focus:ring-navy"
                  />
                  급식비 대상
                </label>
                <label className="flex items-center gap-1.5 pt-5 text-xs text-ink-body">
                  <input
                    type="checkbox"
                    checked={r.extra.transport_target}
                    onChange={(e) =>
                      patchExtra(r.key, { transport_target: e.target.checked })
                    }
                    className="h-3.5 w-3.5 rounded border-line text-navy focus:ring-navy"
                  />
                  교통보조비 대상
                </label>
                <label className="flex items-center gap-1.5 pt-5 text-xs text-ink-body">
                  <input
                    type="checkbox"
                    checked={r.extra.mgmt_target}
                    onChange={(e) =>
                      patchExtra(r.key, { mgmt_target: e.target.checked })
                    }
                    className="h-3.5 w-3.5 rounded border-line text-navy focus:ring-navy"
                  />
                  관리업무수당 대상
                </label>
                <label className="flex items-center gap-1.5 pt-5 text-xs text-ink-body">
                  <input
                    type="checkbox"
                    checked={r.extra.overtime_target}
                    onChange={(e) =>
                      patchExtra(r.key, { overtime_target: e.target.checked })
                    }
                    className="h-3.5 w-3.5 rounded border-line text-navy focus:ring-navy"
                  />
                  시간외수당 대상
                </label>
              </div>
            </div>
          );
        })}
      </div>

      {overlap && (
        <p className="mt-3 rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">
          ⚠ {overlap}
        </p>
      )}
      {msg && (
        <p className={`mt-3 ${msg.ok ? noticeSuccess : noticeError}`}>
          {msg.text}
        </p>
      )}

      <div className="mt-4 flex items-center gap-2">
        <button
          type="button"
          onClick={save}
          disabled={pending || !!overlap}
          className={btnPrimary}
        >
          {pending ? "저장 중…" : "급여 설정 저장"}
        </button>
        {existingRows.length > 0 && (
          <button
            type="button"
            onClick={() => {
              if (!confirm("이 직원의 해당 연도 급여 설정을 모두 비울까요?"))
                return;
              setMsg(null);
              start(async () => {
                const res = await saveEmployeeSalaryRows({
                  driverId: employee.driver_id,
                  year,
                  rows: [],
                });
                if (res.ok) {
                  setEditRows([newEditRow()]);
                  setMsg({ ok: true, text: "설정을 비웠습니다." });
                  onRefresh();
                } else {
                  setMsg({ ok: false, text: res.message });
                }
              });
            }}
            className={btnDanger}
          >
            설정 초기화
          </button>
        )}
      </div>

      {/* 월 급여 미리보기 — 표시용(저장·계산 이원화 아님, calcMonthlyPayroll 공용). */}
      <div className="mt-5 border-t border-line pt-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-bold text-navy">월 급여 미리보기</h4>
          {editRows.length > 1 && (
            <label className="flex items-center gap-1.5 text-xs text-ink-muted">
              기준 구간
              <select
                value={pIdx}
                onChange={(e) => setPreviewIdx(Number(e.target.value))}
                className="rounded-md border border-line bg-card px-2 py-1 text-xs text-ink-body focus:border-navy focus:outline-none"
              >
                {editRows.map((r, i) => (
                  <option key={r.key} value={i}>
                    구간 {i + 1} ({r.start_month}~{r.end_month}월)
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        {!hasConfig ? (
          <p className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">
            {year}년 급여 기준값이 없어 미리보기를 계산할 수 없습니다. “급여 기준값”
            탭에서 먼저 기준값을 입력하세요.
          </p>
        ) : preview == null ? (
          <p className="rounded-lg bg-surface px-3 py-2 text-xs text-ink-hint">
            급수·호봉을 선택하면 명세서 미리보기가 표시됩니다.
          </p>
        ) : (
          <PayrollPreview
            preview={preview}
            label={`구간 ${pIdx + 1} 기준 (${previewRow?.start_month}~${previewRow?.end_month}월 · 수당은 ${previewRow?.end_month}월 단가)`}
          />
        )}
      </div>
    </section>
  );
}

// 명세서형 미리보기 — 2단(급여내역|공제내역) + 지급/공제 총액 + 차인지급액.
function PayrollPreview({
  preview,
  label,
}: {
  preview: ReturnType<typeof calcMonthlyPayroll>;
  label: string;
}) {
  const rowsCls = "flex items-center justify-between py-1 text-sm";
  return (
    <div className="rounded-lg border border-hr-border bg-hr-bg p-3 sm:p-4">
      <div className="mb-2 flex items-center justify-between border-b border-hr-border pb-2">
        <span className="text-xs font-bold tracking-[0.15em] text-navy">
          급여명세서 (미리보기)
        </span>
        <span className="text-[11px] text-ink-hint">{label}</span>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {/* 급여내역 */}
        <div>
          <p className="mb-1 text-xs font-bold text-navy">급여 내역</p>
          <div className="divide-y divide-line/60">
            {preview.payItems.map((it) => (
              <div key={it.key} className={rowsCls}>
                <span className="text-ink-body">{it.label}</span>
                <span className="font-mono text-ink">{formatKRW(it.amount)}</span>
              </div>
            ))}
          </div>
          <div className="mt-1 flex items-center justify-between border-t border-hr-border pt-1.5 text-sm font-bold">
            <span className="text-navy">지급 총액</span>
            <span className="font-mono text-ink">
              {formatKRW(preview.totalPay)}
            </span>
          </div>
        </div>

        {/* 공제내역 */}
        <div>
          <p className="mb-1 text-xs font-bold text-navy">공제 내역</p>
          <div className="divide-y divide-line/60">
            {preview.deductItems.map((it) => (
              <div key={it.key} className={rowsCls}>
                <span className="text-ink-body">{it.label}</span>
                <span className="font-mono text-ink">{formatKRW(it.amount)}</span>
              </div>
            ))}
          </div>
          <div className="mt-1 flex items-center justify-between border-t border-hr-border pt-1.5 text-sm font-bold">
            <span className="text-navy">공제 총액</span>
            <span className="font-mono text-ink">
              {formatKRW(preview.totalDeduct)}
            </span>
          </div>
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between rounded-md bg-navy px-3 py-2 text-white">
        <span className="text-sm font-bold tracking-wide">차인지급액</span>
        <span className="font-mono text-base font-bold">
          {formatKRW(preview.netPay)}
        </span>
      </div>

      <p className="mt-2 text-[11px] leading-relaxed text-ink-hint">
        국민연금·건강보험 등은 공단 고지액을 입력하세요. 명절휴가비·연가보상비·시간외수당은
        해당 월 생성 시 추가됩니다.
      </p>
    </div>
  );
}
