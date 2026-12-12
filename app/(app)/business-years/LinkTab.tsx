"use client";

// 연도별 사업 > 연결 관리 — 동래샘들 프로젝트·강좌를 연도별 사업(등록부)에 잇습니다(관리 권한).
//   * 프로젝트 단위로 사업을 고르면 그 프로젝트의 모든 강좌가 한꺼번에 그 사업으로. 강좌별 예외는 아래 목록에서.
//   * 기본 제안 적용 — 아직 연결 안 된 강좌만 이름 규칙으로(lib/saemLinkRules). 맞는 사업이 없으면 '미연결'.
//   * 차시 → 회차 만들기 — 그 사업·연도에 회차를 만들고 차시와 잇습니다(이미 있으면 건너뜀). 테스트 차시는 일괄에서 빠짐.
//   * 이 연결은 사업실적(business_results)에 숫자를 더하지 않습니다(이중 집계 없음 — lib/saemLinkData 설명).
import { useEffect, useMemo, useState, useTransition } from "react";
import Button from "@/app/components/Button";
import { cardCls, inputCls, noticeError, noticeSuccess } from "@/lib/ui";
import { isTestTerm, projectLinkState, suggestBusinessProgram } from "@/lib/saemLinkRules";
import type { SaemLinkData } from "@/lib/saemLinkData";
import { applySaemSuggestions, getSaemLinkData, linkSaemProgram, linkSaemProject, syncSaemRounds } from "./linkActions";

type Msg = { ok: boolean; text: string } | null;

const STATE_BADGE: Record<string, { label: string; cls: string }> = {
  all: { label: "연결됨", cls: "bg-success-soft text-success" },
  some: { label: "일부 연결", cls: "bg-warning-soft text-warning" },
  none: { label: "미연결", cls: "bg-surface text-ink-muted" },
  empty: { label: "강좌 없음", cls: "bg-surface text-ink-hint" },
};

export default function LinkTab() {
  const [data, setData] = useState<SaemLinkData | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  const [openProject, setOpenProject] = useState<string | null>(null);
  const [projectPick, setProjectPick] = useState<Record<string, string>>({});

  const reload = (after?: Msg) =>
    start(async () => {
      const r = await getSaemLinkData();
      if (r.ok) setData(r.data);
      else setMsg({ ok: false, text: r.message });
      if (after !== undefined) setMsg(after);
    });

  useEffect(() => {
    reload();
  }, []);

  const options = useMemo(() => (data?.businessPrograms ?? []).filter((b) => b.is_active), [data]);
  const bpName = useMemo(() => new Map((data?.businessPrograms ?? []).map((b) => [b.id, b.name])), [data]);
  const pyLabel = useMemo(() => {
    const m = new Map<string, string>();
    for (const y of data?.programYears ?? []) m.set(y.id, `${y.fiscal_year} ${bpName.get(y.program_id) ?? "사업"}`);
    return m;
  }, [data, bpName]);

  if (!data) return <p className="py-6 text-center text-sm text-ink-hint">{pending ? "불러오는 중…" : msg?.text ?? ""}</p>;

  const run = (fn: () => Promise<Msg>) =>
    start(async () => {
      setMsg(null);
      const m = await fn();
      reload(m);
    });

  return (
    <div className="space-y-4">
      <section className={cardCls}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-ink">동래샘들 → 연도별 사업 연결</h3>
            <p className="mt-1 text-xs leading-relaxed text-ink-muted">
              동래샘들 프로젝트·강좌가 어느 사업인지 정합니다. 연결해도 사업실적 숫자는 바뀌지 않습니다(사업실적은 지금처럼 따로 입력).
              차시를 회차로 만들면 연도별 사업 상세의 &apos;회차&apos; 탭에 생깁니다.
            </p>
          </div>
          <Button
            variant="secondary"
            disabled={pending}
            onClick={() =>
              run(async () => {
                const r = await applySaemSuggestions();
                return r.ok ? { ok: true, text: `기본 제안으로 ${r.linked}개 강좌를 연결했습니다. 맞는 사업이 없어 ${r.left}개는 미연결로 두었습니다.` } : { ok: false, text: r.message };
              })
            }
          >
            기본 제안 적용(미연결 강좌만)
          </Button>
        </div>
        {msg && <p className={`mt-3 ${msg.ok ? noticeSuccess : noticeError}`}>{msg.text}</p>}
      </section>

      {data.projects.map((pj) => {
        const terms = data.terms.filter((t) => t.project_id === pj.id);
        const programs = data.programs.filter((p) => terms.some((t) => t.id === p.term_id));
        const state = projectLinkState(programs);
        const badge = STATE_BADGE[state];
        const linkedNames = [...new Set(programs.map((p) => p.business_program_id).filter(Boolean))].map((id) => bpName.get(id as string) ?? "?");
        const suggestion = programs.length > 0 ? suggestBusinessProgram(pj.name, programs[0].name, options) : null;
        const pick = projectPick[pj.id] ?? (linkedNames.length === 1 ? programs.find((p) => p.business_program_id)?.business_program_id ?? "" : suggestion ?? "");
        const open = openProject === pj.id;
        return (
          <section key={pj.id} className={cardCls}>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-bold text-ink">{pj.name}</h3>
              <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${badge.cls}`}>{badge.label}</span>
              <span className="text-xs text-ink-muted">
                차시 {terms.length} · 강좌 {programs.length}
                {linkedNames.length > 0 ? ` · ${linkedNames.join(", ")}` : ""}
              </span>
            </div>

            {programs.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <select
                  className={`${inputCls} max-w-md flex-1`}
                  aria-label={`${pj.name} 전체 강좌의 사업`}
                  value={pick}
                  onChange={(e) => setProjectPick({ ...projectPick, [pj.id]: e.target.value })}
                >
                  <option value="">(미연결)</option>
                  {options.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                      {b.id === suggestion ? " — 제안" : ""}
                    </option>
                  ))}
                </select>
                <Button
                  variant="secondary"
                  disabled={pending}
                  onClick={() =>
                    run(async () => {
                      const r = await linkSaemProject(pj.id, pick || null);
                      return r.ok
                        ? { ok: true, text: `${pj.name} 강좌 ${r.count}개를 ${pick ? `'${bpName.get(pick)}'` : "미연결"}(으)로 했습니다.` }
                        : { ok: false, text: r.message };
                    })
                  }
                >
                  모든 강좌에 적용
                </Button>
                <Button
                  variant="secondary"
                  disabled={pending || state === "none"}
                  onClick={() =>
                    run(async () => {
                      const r = await syncSaemRounds({ projectId: pj.id });
                      if (!r.ok) return { ok: false, text: r.message };
                      const x = r.result;
                      return {
                        ok: x.noYear.length === 0,
                        text: `회차 ${x.created}개 만듦 · 이미 있음 ${x.existed}개${x.skippedTest ? ` · 테스트 차시 ${x.skippedTest}개 건너뜀` : ""}${
                          x.noYear.length ? ` · 연도별 사업이 없어 못 만듦: ${x.noYear.join(", ")}` : ""
                        }`,
                      };
                    })
                  }
                >
                  차시 → 회차 만들기
                </Button>
                <button type="button" className="text-xs text-navy underline underline-offset-2" onClick={() => setOpenProject(open ? null : pj.id)} aria-expanded={open}>
                  {open ? "접기" : "강좌·차시 보기"}
                </button>
              </div>
            )}

            {open && (
              <div className="mt-3 grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div>
                  <p className="mb-1 text-xs font-bold text-navy">강좌별 사업(예외 지정)</p>
                  <ul className="divide-y divide-line rounded-lg border border-line">
                    {programs.map((p) => {
                      const term = terms.find((t) => t.id === p.term_id);
                      return (
                        <li key={p.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                          <span className="min-w-0 flex-1 text-sm text-ink">
                            {p.name}
                            <span className="ml-1 text-xs text-ink-hint">{term?.name}</span>
                          </span>
                          <select
                            className={`${inputCls} w-64 max-w-full`}
                            aria-label={`${p.name} 사업`}
                            value={p.business_program_id ?? ""}
                            disabled={pending}
                            onChange={(e) =>
                              run(async () => {
                                const r = await linkSaemProgram(p.id, e.target.value || null);
                                return r.ok ? { ok: true, text: `'${p.name}' 연결을 바꿨습니다.` } : { ok: false, text: r.message };
                              })
                            }
                          >
                            <option value="">(미연결)</option>
                            {options.map((b) => (
                              <option key={b.id} value={b.id}>
                                {b.name}
                              </option>
                            ))}
                          </select>
                        </li>
                      );
                    })}
                  </ul>
                </div>
                <div>
                  <p className="mb-1 text-xs font-bold text-navy">차시 ↔ 회차</p>
                  <ul className="divide-y divide-line rounded-lg border border-line">
                    {terms.map((t) => {
                      const rounds = data.rounds.filter((r) => r.saem_term_id === t.id);
                      const linked = data.programs.some((p) => p.term_id === t.id && p.business_program_id);
                      return (
                        <li key={t.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                          <span className="min-w-0 flex-1">
                            <span className="font-semibold text-ink">{t.name}</span>
                            {isTestTerm(t.name) && <span className="ml-1 rounded bg-surface px-1 text-[11px] text-ink-muted">테스트</span>}
                            <span className="ml-1 text-xs text-ink-muted">
                              {t.start_date ?? "?"} ~ {t.end_date ?? "?"}
                            </span>
                            <span className="block text-xs text-ink-muted">
                              {rounds.length > 0 ? rounds.map((r) => `${pyLabel.get(r.program_year_id) ?? "사업"} · ${r.title}`).join(" / ") : "회차 없음"}
                            </span>
                          </span>
                          <button
                            type="button"
                            disabled={pending || !linked}
                            title={linked ? undefined : "강좌를 사업에 먼저 연결하세요."}
                            className="rounded-md border border-line px-2 py-1 text-xs text-ink-body hover:bg-surface disabled:opacity-50"
                            onClick={() =>
                              run(async () => {
                                const r = await syncSaemRounds({ termId: t.id });
                                if (!r.ok) return { ok: false, text: r.message };
                                const x = r.result;
                                return {
                                  ok: x.noYear.length === 0,
                                  text: `'${t.name}' 회차 ${x.created}개 만듦 · 이미 있음 ${x.existed}개${x.noYear.length ? ` · 연도별 사업 없음: ${x.noYear.join(", ")}` : ""}`,
                                };
                              })
                            }
                          >
                            회차 만들기
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
