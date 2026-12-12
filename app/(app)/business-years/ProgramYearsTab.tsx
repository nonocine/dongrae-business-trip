"use client";

// [연도별 사업] 탭 — 검색·필터 → 분류별 목록(20개씩) → 상세·수정.
//   조회·추가·수정은 재직 직원 누구나, 삭제는 canManage(관장·부장·사업 관리 담당)만.
//   삭제는 연도별 사업 행만 지우고 사업 등록부(business_programs)는 그대로 둡니다.
import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Tabs from "@/app/components/Tabs";
import BangkaSummaryCard from "./BangkaSummaryCard";
import Button from "@/app/components/Button";
import {
  badgeNavy,
  badgeNeutral,
  badgeSuccess,
  badgeWarning,
  btnSecondary,
  cardCls,
  inputCls,
  labelCls,
  noticeWarning,
  tableHeadCls,
  tableRowCls,
  rowLinkCls,
} from "@/lib/ui";
import {
  AUDIT_CATEGORIES,
  PROGRAM_TYPES,
  PROGRAM_TYPE_SHORT,
  PROGRAM_YEAR_STATUSES,
  labelOf,
  won,
  type Kpi,
  type ProgramType,
} from "@/lib/businessYearOptions";
import type { BusinessYearData, ProgramYear } from "@/lib/businessYearData";
import type { BudgetBrief } from "@/lib/businessBudgetData";
import { addProgramYear, removeProgramYear, saveProgramYear } from "./actions";
import BudgetTab from "./BudgetTab";
import RoundsTab from "./RoundsTab";
import {
  LocalPager,
  MoneyInput,
  MsgLine,
  PAGE_SIZE,
  clearUnsaved,
  confirmLeave,
  digitsOf,
  leaveProgramDetail,
  openProgramDetail,
  setQuery,
  useQueryParams,
  useDirtyFlag,
  type Msg,
} from "./shared";

const NO_GOAL = "__none__";

function statusBadge(s: string) {
  if (s === "active") return badgeSuccess;
  if (s === "planned") return badgeNavy;
  if (s === "cancelled") return badgeWarning;
  return badgeNeutral;
}

function nameOf(p: ProgramYear): string {
  return p.display_name?.trim() || p.program_name;
}

// ---------------------------------------------------------------------
// 입력 상태(숫자 칸은 글자로 들고 있다가 저장 때 서버가 정리)
// ---------------------------------------------------------------------
type Form = {
  goal_id: string;
  display_name: string;
  program_type: string;
  audit_category: string;
  pledge_no: string;
  is_certified: boolean;
  cert_no: string;
  is_new: boolean;
  target_text: string;
  fee_text: string;
  planned_sessions: string;
  planned_participants: string;
  planned_budget: string;
  subsidy_id: string;
  funding_note: string;
  manager_driver_id: string;
  kpis: Kpi[];
  drive_folder_url: string;
  status: string;
  note: string;
};

function formOf(p: ProgramYear): Form {
  return {
    goal_id: p.goal_id ?? "",
    display_name: p.display_name ?? "",
    program_type: p.program_type,
    audit_category: p.audit_category ?? "",
    pledge_no: p.pledge_no === null ? "" : String(p.pledge_no),
    is_certified: p.is_certified,
    cert_no: p.cert_no ?? "",
    is_new: p.is_new,
    target_text: p.target_text ?? "",
    fee_text: p.fee_text ?? "",
    planned_sessions: digitsOf(p.planned_sessions),
    planned_participants: digitsOf(p.planned_participants),
    planned_budget: digitsOf(p.planned_budget),
    subsidy_id: p.subsidy_id ?? "",
    funding_note: p.funding_note ?? "",
    manager_driver_id: p.manager_driver_id ?? "",
    kpis: p.kpis.map((k) => ({ ...k })),
    drive_folder_url: p.drive_folder_url ?? "",
    status: p.status,
    note: p.note ?? "",
  };
}

const EMPTY_FORM: Form = {
  goal_id: "",
  display_name: "",
  program_type: "regular",
  audit_category: "",
  pledge_no: "",
  is_certified: false,
  cert_no: "",
  is_new: false,
  target_text: "",
  fee_text: "",
  planned_sessions: "",
  planned_participants: "",
  planned_budget: "",
  subsidy_id: "",
  funding_note: "",
  manager_driver_id: "",
  kpis: [],
  drive_folder_url: "",
  status: "planned",
  note: "",
};

function toInput(f: Form) {
  return {
    goal_id: f.goal_id || null,
    display_name: f.display_name || null,
    program_type: f.program_type,
    audit_category: f.audit_category || null,
    pledge_no: f.pledge_no || null,
    is_certified: f.is_certified,
    cert_no: f.cert_no || null,
    is_new: f.is_new,
    target_text: f.target_text || null,
    fee_text: f.fee_text || null,
    planned_sessions: f.planned_sessions || null,
    planned_participants: f.planned_participants || null,
    planned_budget: f.planned_budget || null,
    subsidy_id: f.subsidy_id || null,
    funding_note: f.funding_note || null,
    manager_driver_id: f.manager_driver_id || null,
    kpis: f.kpis,
    drive_folder_url: f.drive_folder_url || null,
    status: f.status,
    note: f.note || null,
  };
}

// ---------------------------------------------------------------------
// 본체
// ---------------------------------------------------------------------
export default function ProgramYearsTab({
  data,
  budgets,
  roundCounts,
  canManage,
}: {
  data: BusinessYearData;
  budgets: Record<string, BudgetBrief>;
  // 연도별 사업 id → 회차(business_rounds) 수.
  roundCounts: Record<string, number>;
  canManage: boolean;
}) {
  // 화면 상태는 주소에서 읽습니다 — ?q ?goal ?type ?audit ?mgr ?status ?page ?edit (shared.tsx setQuery).
  const sp = useQueryParams();
  const urlQ = sp?.get("q") ?? "";
  const fGoal = sp?.get("goal") ?? "";
  const fType = sp?.get("type") ?? "";
  const fAudit = sp?.get("audit") ?? "";
  const fManager = sp?.get("mgr") ?? "";
  const fStatus = sp?.get("status") ?? "";
  const pageParam = Number(sp?.get("page"));
  const page = Number.isInteger(pageParam) && pageParam > 0 ? pageParam : 1;
  const selectedId = sp?.get("edit") || null;
  const [adding, setAdding] = useState(false);

  // 검색어는 입력 칸에 바로 반영하고, 주소에는 잠시 뒤 replace(글자마다 기록이 쌓이지 않게).
  //   뒤로 가기 등으로 주소의 q 가 바뀌면 입력 칸도 따라갑니다.
  const [q, setQ] = useState(urlQ);
  const [seenQ, setSeenQ] = useState(urlQ);
  if (seenQ !== urlQ) {
    setSeenQ(urlQ);
    setQ(urlQ);
  }
  useEffect(() => {
    if (q === urlQ) return;
    const t = window.setTimeout(() => setQuery({ q: q.trim() ? q : null, page: null }, "replace"), 300);
    return () => window.clearTimeout(t);
  }, [q, urlQ]);
  const setFilter = (key: string, v: string) => setQuery({ [key]: v || null, page: null }, "replace");
  const setPage = (p: number) => {
    setQuery({ page: p > 1 ? String(p) : null }, "push");
    window.scrollTo({ top: 0 });
  };

  const goalById = useMemo(() => new Map(data.goals.map((g) => [g.id, g])), [data.goals]);
  const subById = useMemo(() => new Map(data.subsidies.map((s) => [s.id, s])), [data.subsidies]);
  const driverById = useMemo(() => new Map(data.drivers.map((d) => [d.id, d])), [data.drivers]);
  const managerOptions = useMemo(() => {
    const ids = new Set(data.programYears.map((p) => p.manager_driver_id).filter(Boolean) as string[]);
    return data.drivers.filter((d) => ids.has(d.id));
  }, [data.programYears, data.drivers]);

  const goalOrder = useMemo(() => {
    const m = new Map<string, number>();
    data.goals.forEach((g, i) => m.set(g.id, i));
    return m;
  }, [data.goals]);

  const filtered = useMemo(() => {
    const key = q.trim().toLowerCase().replace(/\s+/g, "");
    const list = data.programYears.filter((p) => {
      if (fGoal && (fGoal === NO_GOAL ? p.goal_id : p.goal_id !== fGoal)) return false;
      if (fType && p.program_type !== fType) return false;
      if (fAudit && (p.audit_category ?? "") !== fAudit) return false;
      if (fManager && p.manager_driver_id !== fManager) return false;
      if (fStatus && p.status !== fStatus) return false;
      if (key) {
        const hay = [p.display_name ?? "", p.program_name, ...p.program_aliases]
          .join("|")
          .toLowerCase()
          .replace(/\s+/g, "");
        if (!hay.includes(key)) return false;
      }
      return true;
    });
    return list.sort((a, b) => {
      const ga = a.goal_id ? goalOrder.get(a.goal_id) ?? 9999 : 10000;
      const gb = b.goal_id ? goalOrder.get(b.goal_id) ?? 9999 : 10000;
      if (ga !== gb) return ga - gb;
      if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order;
      return nameOf(a).localeCompare(nameOf(b), "ko");
    });
  }, [data.programYears, q, fGoal, fType, fAudit, fManager, fStatus, goalOrder]);

  const filtering = !!(q.trim() || fGoal || fType || fAudit || fManager || fStatus);
  const summary = useMemo(() => {
    const byType = new Map<string, number>();
    let certified = 0;
    let budget = 0;
    for (const p of filtered) {
      byType.set(p.program_type, (byType.get(p.program_type) ?? 0) + 1);
      if (p.is_certified) certified += 1;
      budget += p.planned_budget ?? 0;
    }
    return { count: filtered.length, byType, certified, budget };
  }, [filtered]);

  const last = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const cur = Math.min(page, last);
  const pageRows = filtered.slice((cur - 1) * PAGE_SIZE, cur * PAGE_SIZE);
  const groups: { key: string; title: string; rows: ProgramYear[] }[] = [];
  for (const p of pageRows) {
    const key = p.goal_id ?? NO_GOAL;
    let g = groups[groups.length - 1];
    if (!g || g.key !== key) {
      const goal = p.goal_id ? goalById.get(p.goal_id) : undefined;
      g = { key, title: goal ? goal.name : "분류 없음", rows: [] };
      groups.push(g);
    }
    g.rows.push(p);
  }

  const selected = selectedId ? data.programYears.find((p) => p.id === selectedId) ?? null : null;
  if (selected) {
    return (
      <ProgramYearDetail
        key={selected.id}
        data={data}
        row={selected}
        roundCount={roundCounts[selected.id] ?? 0}
        canManage={canManage}
        onClose={(afterLeave) => leaveProgramDetail(selected.id, afterLeave)}
      />
    );
  }

  return (
    <div className="space-y-4">
      {selectedId && (
        <p className={noticeWarning}>
          열려던 사업을 {data.year}년 목록에서 찾지 못했습니다(방금 추가했다면 잠시 뒤 열립니다).{" "}
          <button type="button" className="underline" onClick={() => setQuery({ edit: null }, "replace")}>
            목록 보기
          </button>
        </p>
      )}
      {/* 검색·필터 */}
      <section className={cardCls} aria-label="검색·필터">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
          <label className={`${labelCls} col-span-2 md:col-span-3 lg:col-span-1`}>
            검색(이름·별칭)
            <input className={inputCls} value={q} onChange={(e) => setQ(e.target.value)} placeholder="사업명" />
          </label>
          <label className={labelCls}>
            분류
            <select className={inputCls} value={fGoal} onChange={(e) => setFilter("goal", e.target.value)}>
              <option value="">전체</option>
              {data.goals.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
              <option value={NO_GOAL}>분류 없음</option>
            </select>
          </label>
          <label className={labelCls}>
            유형
            <select className={inputCls} value={fType} onChange={(e) => setFilter("type", e.target.value)}>
              <option value="">전체</option>
              {PROGRAM_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {PROGRAM_TYPE_SHORT[t.value]}
                </option>
              ))}
            </select>
          </label>
          <label className={labelCls}>
            행감 분류
            <select className={inputCls} value={fAudit} onChange={(e) => setFilter("audit", e.target.value)}>
              <option value="">전체</option>
              {AUDIT_CATEGORIES.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </label>
          <label className={labelCls}>
            담당자
            <select className={inputCls} value={fManager} onChange={(e) => setFilter("mgr", e.target.value)}>
              <option value="">전체</option>
              {managerOptions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          <label className={labelCls}>
            상태
            <select className={inputCls} value={fStatus} onChange={(e) => setFilter("status", e.target.value)}>
              <option value="">전체</option>
              {PROGRAM_YEAR_STATUSES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      {/* 숫자 요약 */}
      <section aria-label="요약" className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <Stat label={filtering ? "사업 수(검색 결과)" : "사업 수"} value={`${summary.count}개`} />
        <Stat label="인증 사업" value={`${summary.certified}개`} />
        <Stat label="계획 예산 합계" value={`${won(summary.budget)}원`} />
        <div className="rounded-lg border border-line bg-card px-3 py-2">
          <p className="text-[11px] text-ink-muted">유형별</p>
          <p className="mt-0.5 text-xs leading-5 text-ink-body">
            {PROGRAM_TYPES.filter((t) => summary.byType.get(t.value))
              .map((t) => `${PROGRAM_TYPE_SHORT[t.value]} ${summary.byType.get(t.value)}`)
              .join(" · ") || "—"}
          </p>
        </div>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-ink-muted">
          {data.year}년 · {filtered.length}개
        </p>
        <Button onClick={() => setAdding((v) => !v)} variant={adding ? "secondary" : "primary"}>
          {adding ? "추가 닫기" : "+ 사업 추가"}
        </Button>
      </div>

      {adding && (
        <AddProgramYear
          data={data}
          onDone={(id) => {
            setAdding(false);
            openProgramDetail(id);
          }}
        />
      )}

      {/* 목록 */}
      {filtered.length === 0 ? (
        <p className={`${cardCls} text-center text-sm text-ink-muted`}>
          {data.programYears.length === 0
            ? `${data.year}년 사업이 아직 없습니다.${canManage ? " 위의 연도 복사나 [사업 추가]로 시작하세요." : ""}`
            : "조건에 맞는 사업이 없습니다."}
        </p>
      ) : (
        <div className="space-y-4">
          {groups.map((g) => (
            <section key={`${g.key}-${g.rows[0].id}`} className="rounded-xl border border-line bg-card shadow-sm">
              <h3 className="border-b border-rule px-4 py-2 text-sm font-semibold text-ink">
                {g.title}
                <span className="ml-2 text-xs font-normal text-ink-muted">
                  {filtered.filter((p) => (p.goal_id ?? NO_GOAL) === g.key).length}개
                </span>
              </h3>
              {/* PC 표 */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-sm">
                  <thead>
                    <tr className={tableHeadCls}>
                      <th className="px-3 py-2 text-left">사업명</th>
                      <th className="px-2 py-2 text-left">유형</th>
                      <th className="px-2 py-2 text-left">행감 분류</th>
                      <th className="px-2 py-2 text-center">공약</th>
                      <th className="px-2 py-2 text-left">인증</th>
                      <th className="px-2 py-2 text-left">담당</th>
                      <th className="px-2 py-2 text-right" title="계획 회차">계획 회차</th>
                      <th className="px-2 py-2 text-right" title="회차 탭에 만든 회차 수">회차 수</th>
                      <th className="px-2 py-2 text-right">인원</th>
                      <th className="px-2 py-2 text-right">계획 예산</th>
                      <th className="px-2 py-2 text-right">현재 예산</th>
                      <th className="px-2 py-2 text-right">집행률</th>
                      <th className="px-2 py-2 text-left">재원</th>
                      <th className="px-3 py-2 text-left">상태</th>
                    </tr>
                  </thead>
                  <tbody>
                    {g.rows.map((p) => (
                      <tr
                        key={p.id}
                        className={`${tableRowCls} ${rowLinkCls}`}
                        tabIndex={0}
                        onClick={() => openProgramDetail(p.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            openProgramDetail(p.id);
                          }
                        }}
                      >
                        <td className="px-3 py-2">
                          <span className="font-medium text-ink">{nameOf(p)}</span>
                          {p.is_new && <span className={`${badgeWarning} ml-1`}>신규</span>}
                          {p.display_name && p.display_name !== p.program_name && (
                            <span className="block text-[11px] text-ink-hint">등록명: {p.program_name}</span>
                          )}
                        </td>
                        <td className="px-2 py-2 text-ink-body">{PROGRAM_TYPE_SHORT[p.program_type as ProgramType]}</td>
                        <td className="px-2 py-2 text-ink-body">{p.audit_category ?? ""}</td>
                        <td className="px-2 py-2 text-center text-ink-body">{p.pledge_no ?? ""}</td>
                        <td className="px-2 py-2 text-ink-body">
                          {p.is_certified ? `인증${p.cert_no ? `(${p.cert_no})` : ""}` : ""}
                        </td>
                        <td className="px-2 py-2 text-ink-body">
                          {p.manager_driver_id ? driverById.get(p.manager_driver_id)?.name ?? "" : ""}
                        </td>
                        <td className="px-2 py-2 text-right tabular-nums">{p.planned_sessions ?? ""}</td>
                        <td className="px-2 py-2 text-right tabular-nums">{roundCounts[p.id] ? roundCounts[p.id] : ""}</td>
                        <td className="px-2 py-2 text-right tabular-nums">{won(p.planned_participants)}</td>
                        <td className="px-2 py-2 text-right tabular-nums">{won(p.planned_budget)}</td>
                        <td className="px-2 py-2 text-right tabular-nums">
                          {budgets[p.id]?.exp_current ? won(budgets[p.id].exp_current) : ""}
                          {budgets[p.id]?.locked && <span className="ml-1 text-[10px] text-success" title="처음 계획 확정">확정</span>}
                        </td>
                        <td className="px-2 py-2 text-right tabular-nums">
                          {budgets[p.id]?.exec_rate !== null && budgets[p.id]?.exec_rate !== undefined ? `${budgets[p.id].exec_rate}%` : ""}
                        </td>
                        <td className="px-2 py-2 text-ink-body">
                          {p.subsidy_id ? subById.get(p.subsidy_id)?.name ?? "" : ""}
                        </td>
                        <td className="px-3 py-2">
                          <span className={statusBadge(p.status)}>{labelOf(PROGRAM_YEAR_STATUSES, p.status)}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {/* 휴대폰 카드 */}
              <ul className="divide-y divide-rule md:hidden">
                {g.rows.map((p) => (
                  <li key={p.id}>
                    <button type="button" className={`w-full px-4 py-3 text-left ${rowLinkCls}`} onClick={() => openProgramDetail(p.id)}>
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-medium text-ink">
                          {nameOf(p)}
                          {p.is_new && <span className={`${badgeWarning} ml-1`}>신규</span>}
                        </span>
                        <span className={statusBadge(p.status)}>{labelOf(PROGRAM_YEAR_STATUSES, p.status)}</span>
                      </div>
                      <p className="mt-1 text-xs text-ink-muted">
                        {[
                          PROGRAM_TYPE_SHORT[p.program_type as ProgramType],
                          p.audit_category,
                          p.pledge_no ? `공약 ${p.pledge_no}` : null,
                          p.is_certified ? `인증${p.cert_no ? `(${p.cert_no})` : ""}` : null,
                          p.manager_driver_id ? driverById.get(p.manager_driver_id)?.name : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                      <p className="mt-0.5 text-xs text-ink-muted">
                        {[
                          p.planned_sessions !== null ? `계획 ${p.planned_sessions}회` : null,
                          roundCounts[p.id] ? `회차 ${roundCounts[p.id]}개` : null,
                          p.planned_participants !== null ? `${won(p.planned_participants)}명` : null,
                          p.planned_budget !== null ? `계획 ${won(p.planned_budget)}원` : null,
                          budgets[p.id]?.exp_current
                            ? `현재 ${won(budgets[p.id].exp_current)}원${budgets[p.id].exec_rate !== null ? `(집행 ${budgets[p.id].exec_rate}%)` : ""}`
                            : null,
                          p.subsidy_id ? subById.get(p.subsidy_id)?.name : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <LocalPager total={filtered.length} page={cur} onPage={setPage} />
        </div>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-line bg-card px-3 py-2">
      <p className="text-[11px] text-ink-muted">{label}</p>
      <p className="mt-0.5 text-base font-semibold tabular-nums text-ink">{value}</p>
    </div>
  );
}

// ---------------------------------------------------------------------
// 사업 추가 — ① 그 해에 없는 기존 사업 고르기 ② 새 사업 이름
// ---------------------------------------------------------------------
function AddProgramYear({ data, onDone }: { data: BusinessYearData; onDone: (id: string) => void }) {
  const router = useRouter();
  const [mode, setMode] = useState<"existing" | "new">("existing");
  const [search, setSearch] = useState("");
  const [programId, setProgramId] = useState("");
  const [newName, setNewName] = useState("");
  const [goalId, setGoalId] = useState("");
  const [type, setType] = useState("regular");
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();

  const used = useMemo(() => new Set(data.programYears.map((p) => p.program_id)), [data.programYears]);
  const candidates = useMemo(() => {
    const key = search.trim().toLowerCase().replace(/\s+/g, "");
    return data.programs
      .filter((p) => !used.has(p.id))
      .filter((p) => !key || [p.name, ...p.aliases].join("|").toLowerCase().replace(/\s+/g, "").includes(key))
      .sort((a, b) => Number(b.is_active) - Number(a.is_active) || a.name.localeCompare(b.name, "ko"));
  }, [data.programs, used, search]);
  const activeGoals = data.goals.filter((g) => g.is_active || g.id === goalId);

  const pickProgram = (id: string) => {
    setProgramId(id);
    const prog = data.programs.find((p) => p.id === id);
    if (prog && !goalId) {
      const g = data.goals.find((x) => x.legacy_category_id === prog.category_id);
      if (g) setGoalId(g.id);
    }
  };

  const submit = () => {
    setMsg(null);
    start(async () => {
      const res = await addProgramYear(
        data.year,
        mode === "existing" ? { programId: programId || null, newName: null } : { programId: null, newName },
        toInput({ ...EMPTY_FORM, goal_id: goalId, program_type: type }),
      );
      if (!res.ok) {
        setMsg({ ok: false, text: res.message });
        return;
      }
      router.refresh();
      onDone(res.id);
    });
  };

  return (
    <section className={cardCls} aria-label="사업 추가">
      <h3 className="mb-3 text-sm font-semibold text-ink">{data.year}년 사업 추가</h3>
      <Tabs
        variant="segment"
        ariaLabel="사업 추가 방식"
        value={mode}
        onChange={(k) => setMode(k)}
        items={[
          { key: "existing", label: "기존 사업 고르기" },
          { key: "new", label: "새 사업" },
        ]}
      />
      <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
        {mode === "existing" ? (
          <>
            <label className={labelCls}>
              사업 찾기
              <input className={inputCls} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="이름·별칭" />
            </label>
            <label className={labelCls}>
              사업 ({data.year}년에 없는 사업 {candidates.length}개)
              <select className={inputCls} value={programId} onChange={(e) => pickProgram(e.target.value)}>
                <option value="">선택</option>
                {candidates.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.is_active ? "" : " (사용 안 함)"}
                  </option>
                ))}
              </select>
            </label>
          </>
        ) : (
          <label className={`${labelCls} md:col-span-2`}>
            새 사업 이름
            <input className={inputCls} value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="예: 청소년 디지털 공작소" />
            <span className="mt-1 block text-[11px] text-ink-hint">
              사업 등록부(사업실적 › 프로그램 관리)에도 고른 분류의 분야로 함께 등록됩니다.
            </span>
          </label>
        )}
        <label className={labelCls}>
          분류{mode === "new" ? " (필수)" : ""}
          <select className={inputCls} value={goalId} onChange={(e) => setGoalId(e.target.value)}>
            <option value="">{mode === "new" ? "선택" : "(없음)"}</option>
            {activeGoals.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </label>
        <label className={labelCls}>
          유형
          <select className={inputCls} value={type} onChange={(e) => setType(e.target.value)}>
            {PROGRAM_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button
          loading={pending}
          onClick={submit}
          disabled={mode === "existing" ? !programId : !newName.trim() || !goalId}
        >
          추가하고 상세 입력
        </Button>
        <MsgLine msg={msg} />
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------
// 상세·수정 — 기본 / 감사·평가 / 계획·예산 / 성과지표 / 메모
// ---------------------------------------------------------------------
// 상세 탭 = ?dtab=(기본 탭은 주소에서 뺌). 상세 안에서 탭을 바꿀 때는 replace —
//   뒤로 가기 한 번에 목록으로 돌아가게(상세 열기만 push, shared.tsx leaveProgramDetail).
const DETAIL_TABS = ["basic", "audit", "plan", "budget", "rounds", "kpi", "note"] as const;
type DetailTab = (typeof DETAIL_TABS)[number];
const DIRTY_KEY = "program-year-detail";

function ProgramYearDetail({
  data,
  row,
  roundCount,
  canManage,
  onClose,
}: {
  data: BusinessYearData;
  row: ProgramYear;
  roundCount: number;
  canManage: boolean;
  onClose: (afterLeave?: () => void) => void;
}) {
  const router = useRouter();
  const sp = useQueryParams();
  const dtab = sp?.get("dtab") ?? "";
  const tab: DetailTab = (DETAIL_TABS as readonly string[]).includes(dtab) ? (dtab as DetailTab) : "basic";
  const setTab = (k: DetailTab) => setQuery({ dtab: k === "basic" ? null : k }, "replace");
  const [form, setForm] = useState<Form>(() => formOf(row));
  // 저장 뒤 서버 값(공백 정리·빈 지표 줄 제거)으로 다시 맞춥니다 — row 는 새로 고칠 때만 바뀝니다.
  //   예산 탭 저장도 목록을 새로 받으므로(revalidatePath) row 가 새 객체가 됩니다 —
  //   이 사업의 값이 실제로 바뀌었을 때만 입력 칸을 맞춰, 다른 탭에서 입력 중이던 값을 지키지 않게 합니다.
  const [seenRow, setSeenRow] = useState(row);
  if (seenRow !== row) {
    setSeenRow(row);
    if (JSON.stringify(formOf(row)) !== JSON.stringify(formOf(seenRow))) setForm(formOf(row));
  }
  const [msg, setMsg] = useState<Msg>(null);
  const [saving, startSave] = useTransition();
  const [deleting, startDelete] = useTransition();
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));

  const dirty = JSON.stringify(form) !== JSON.stringify(formOf(row));
  useDirtyFlag(DIRTY_KEY, dirty);
  const drivers = data.drivers.filter((d) => d.is_active || d.id === form.manager_driver_id);
  const goals = data.goals.filter((g) => g.is_active || g.id === form.goal_id);

  const save = () => {
    setMsg(null);
    startSave(async () => {
      const res = await saveProgramYear(row.id, toInput(form));
      if (!res.ok) {
        setMsg({ ok: false, text: res.message });
        return;
      }
      // 저장이 끝나면 보던 목록(같은 연도·탭·쪽·필터)으로 돌아갑니다.
      clearUnsaved(DIRTY_KEY);
      onClose(() => router.refresh());
    });
  };

  const remove = () => {
    if (
      !window.confirm(
        `'${nameOf(row)}' 의 ${row.fiscal_year}년 연도별 사업 행을 지웁니다.\n사업 등록부(프로그램 관리)와 실적은 그대로 남습니다. 지울까요?`,
      )
    )
      return;
    setMsg(null);
    startDelete(async () => {
      const res = await removeProgramYear(row.id);
      if (!res.ok) {
        setMsg({ ok: false, text: res.message });
        return;
      }
      clearUnsaved(DIRTY_KEY);
      onClose(() => router.refresh());
    });
  };

  const close = () => {
    if (!confirmLeave()) return;
    onClose();
  };

  const kpis = form.kpis;
  const setKpi = (i: number, patch: Partial<Kpi>) =>
    set(
      "kpis",
      kpis.map((k, j) => (j === i ? { ...k, ...patch } : k)),
    );
  const moveKpi = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= kpis.length) return;
    const next = [...kpis];
    [next[i], next[j]] = [next[j], next[i]];
    set("kpis", next);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" className={btnSecondary} onClick={close}>
          ← 목록
        </button>
        <div className="flex flex-wrap items-center gap-2">
          {canManage && (
            <Button variant="danger" loading={deleting} onClick={remove}>
              삭제
            </Button>
          )}
          <Button loading={saving} onClick={save} disabled={!dirty}>
            저장
          </Button>
        </div>
      </div>

      <section className={cardCls}>
        <p className="text-xs text-ink-muted">{row.fiscal_year}년 연도별 사업</p>
        <h2 className="mt-0.5 text-lg font-bold text-ink">{form.display_name.trim() || row.program_name}</h2>
        <p className="mt-0.5 text-xs text-ink-hint">사업 등록부 이름: {row.program_name}</p>
        <div className="mt-2">
          <MsgLine msg={msg} />
        </div>
      </section>

      <Tabs
        variant="segment"
        ariaLabel="연도별 사업 상세"
        value={tab}
        onChange={setTab}
        items={[
          { key: "basic", label: "기본" },
          { key: "audit", label: "감사·평가" },
          { key: "plan", label: "계획·재원" },
          { key: "budget", label: "예산" },
          { key: "rounds", label: "회차", count: roundCount },
          { key: "kpi", label: "성과지표", count: kpis.length },
          { key: "note", label: "메모" },
        ]}
      />

      {tab === "basic" && /이음\s*Z\s*음/i.test(row.program_name) && <BangkaSummaryCard year={row.fiscal_year} />}
      {tab === "budget" && <BudgetTab programYearId={row.id} canManage={canManage} />}
      {tab === "rounds" && <RoundsTab programYearId={row.id} />}

      <section className={cardCls} hidden={tab === "budget" || tab === "rounds"}>
        {tab === "basic" && (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <label className={labelCls}>
              그해 사업명 (비우면 등록부 이름)
              <input className={inputCls} value={form.display_name} onChange={(e) => set("display_name", e.target.value)} placeholder={row.program_name} />
            </label>
            <label className={labelCls}>
              분류
              <select className={inputCls} value={form.goal_id} onChange={(e) => set("goal_id", e.target.value)}>
                <option value="">(없음)</option>
                {goals.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                    {g.is_active ? "" : " (사용 안 함)"}
                  </option>
                ))}
              </select>
            </label>
            <label className={labelCls}>
              유형
              <select className={inputCls} value={form.program_type} onChange={(e) => set("program_type", e.target.value)}>
                {PROGRAM_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
            <label className={labelCls}>
              상태
              <select className={inputCls} value={form.status} onChange={(e) => set("status", e.target.value)}>
                {PROGRAM_YEAR_STATUSES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            <label className={labelCls}>
              담당자
              <select className={inputCls} value={form.manager_driver_id} onChange={(e) => set("manager_driver_id", e.target.value)}>
                <option value="">(없음)</option>
                {drivers.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                    {d.is_active ? "" : " (퇴직)"}
                  </option>
                ))}
              </select>
            </label>
            <label className={labelCls}>
              대상
              <input className={inputCls} value={form.target_text} onChange={(e) => set("target_text", e.target.value)} placeholder="예: 관내 초등 4~6학년" />
            </label>
            <label className={labelCls}>
              이용요금
              <input className={inputCls} value={form.fee_text} onChange={(e) => set("fee_text", e.target.value)} placeholder="예: 무료 / 재료비 5,000원" />
            </label>
            <label className={labelCls}>
              드라이브 폴더 주소
              <input className={inputCls} value={form.drive_folder_url} onChange={(e) => set("drive_folder_url", e.target.value)} placeholder="https://drive.google.com/..." />
              {/^https?:\/\//.test(form.drive_folder_url) && (
                <a href={form.drive_folder_url} target="_blank" rel="noreferrer" className="mt-1 inline-block text-xs text-navy hover:underline">
                  폴더 열기 ↗
                </a>
              )}
            </label>
          </div>
        )}

        {tab === "audit" && (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <label className={labelCls}>
              행감 분류(행정사무감사 운영실적)
              <select className={inputCls} value={form.audit_category} onChange={(e) => set("audit_category", e.target.value)}>
                <option value="">(없음)</option>
                {AUDIT_CATEGORIES.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
            </label>
            <label className={labelCls}>
              공약 번호
              <input
                className={inputCls}
                inputMode="numeric"
                value={form.pledge_no}
                onChange={(e) => set("pledge_no", e.target.value.replace(/[^0-9]/g, ""))}
              />
            </label>
            <label className="flex items-center gap-2 text-sm text-ink-body">
              <input type="checkbox" checked={form.is_new} onChange={(e) => set("is_new", e.target.checked)} />
              신규 사업
            </label>
            <div className="space-y-2">
              <label className="flex items-center gap-2 text-sm text-ink-body">
                <input type="checkbox" checked={form.is_certified} onChange={(e) => set("is_certified", e.target.checked)} />
                청소년수련활동 인증
              </label>
              {form.is_certified && (
                <label className={labelCls}>
                  인증번호
                  <input className={inputCls} value={form.cert_no} onChange={(e) => set("cert_no", e.target.value)} />
                </label>
              )}
            </div>
          </div>
        )}

        {tab === "plan" && (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <label className={labelCls}>
              계획 회차
              <MoneyInput value={form.planned_sessions} onChange={(v) => set("planned_sessions", v)} />
            </label>
            <label className={labelCls}>
              계획 인원(명)
              <MoneyInput value={form.planned_participants} onChange={(v) => set("planned_participants", v)} />
            </label>
            <label className={labelCls}>
              계획 예산(원)
              <MoneyInput value={form.planned_budget} onChange={(v) => set("planned_budget", v)} />
            </label>
            <label className={`${labelCls} md:col-span-1`}>
              재원({data.year}년 보조사업)
              <select className={inputCls} value={form.subsidy_id} onChange={(e) => set("subsidy_id", e.target.value)}>
                <option value="">(없음)</option>
                {data.subsidies.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                    {s.provider ? ` · ${s.provider}` : ""}
                  </option>
                ))}
              </select>
              {data.subsidies.length === 0 && (
                <span className="mt-1 block text-[11px] text-ink-hint">{data.year}년 재원이 아직 없습니다(재원·보조사업 탭).</span>
              )}
            </label>
            <label className={`${labelCls} md:col-span-2`}>
              재원 메모
              <input className={inputCls} value={form.funding_note} onChange={(e) => set("funding_note", e.target.value)} placeholder="예: 구비 일부 + 자부담" />
            </label>
          </div>
        )}

        {tab === "kpi" && (
          <div className="space-y-3">
            {kpis.length === 0 && <p className="text-sm text-ink-muted">성과지표가 없습니다.</p>}
            {kpis.map((k, i) => (
              <div key={i} className="rounded-lg border border-rule p-3">
                <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                  <label className={`${labelCls} col-span-2 md:col-span-1`}>
                    지표명
                    <input className={inputCls} value={k.name} onChange={(e) => setKpi(i, { name: e.target.value })} />
                  </label>
                  <label className={labelCls}>
                    목표치
                    <input className={inputCls} value={k.target} onChange={(e) => setKpi(i, { target: e.target.value })} />
                  </label>
                  <label className={labelCls}>
                    단위
                    <input className={inputCls} value={k.unit} onChange={(e) => setKpi(i, { unit: e.target.value })} placeholder="명·%·회" />
                  </label>
                  <label className={`${labelCls} col-span-2 md:col-span-1`}>
                    측정도구
                    <input className={inputCls} value={k.tool} onChange={(e) => setKpi(i, { tool: e.target.value })} placeholder="만족도 설문 등" />
                  </label>
                </div>
                <div className="mt-2 flex gap-1">
                  <button type="button" className="rounded border border-line px-2 py-1 text-xs text-ink-muted hover:bg-surface disabled:opacity-40" disabled={i === 0} onClick={() => moveKpi(i, -1)} aria-label="위로">
                    ↑
                  </button>
                  <button type="button" className="rounded border border-line px-2 py-1 text-xs text-ink-muted hover:bg-surface disabled:opacity-40" disabled={i === kpis.length - 1} onClick={() => moveKpi(i, 1)} aria-label="아래로">
                    ↓
                  </button>
                  <button type="button" className="rounded border border-line px-2 py-1 text-xs text-stamp hover:bg-stamp-soft" onClick={() => set("kpis", kpis.filter((_, j) => j !== i))}>
                    줄 삭제
                  </button>
                </div>
              </div>
            ))}
            <button type="button" className={btnSecondary} onClick={() => set("kpis", [...kpis, { name: "", target: "", unit: "", tool: "" }])}>
              + 지표 줄 추가
            </button>
            <p className="text-[11px] text-ink-hint">네 칸이 모두 빈 줄은 저장할 때 빠집니다.</p>
          </div>
        )}

        {tab === "note" && (
          <label className={labelCls}>
            메모
            <textarea className={inputCls} rows={6} value={form.note} onChange={(e) => set("note", e.target.value)} />
          </label>
        )}
      </section>

      {tab !== "budget" && tab !== "rounds" && (
        <div className="flex justify-end">
          <Button loading={saving} onClick={save} disabled={!dirty}>
            저장
          </Button>
        </div>
      )}
    </div>
  );
}
