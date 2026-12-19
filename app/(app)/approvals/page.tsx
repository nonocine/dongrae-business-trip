import Link from "next/link";
import { redirect } from "next/navigation";
import { enforcePasswordChange, getSession } from "@/app/actions";
import { INBOX_TABS, LIST_STATUS_LABEL, YEAR_FILTERED_TABS, subtypeLabel, ymdDot, type InboxKey } from "@/lib/approval";
import { loadInbox, loadInboxCounts, quickActionsFor, resolveApprovalMe, type InboxRow } from "@/lib/approvalServer";
import type { ActionKind } from "@/lib/approval";
import QuickActions from "./QuickActions";
import { kstTodayYmd } from "@/lib/trainings";
import { btnPrimary, btnSecondary, inputCls, noticeError } from "@/lib/ui";
import StampTable from "./StampTable";

// 결재·문서 > 전자결재(결재함) — ERP 전자결재 목록과 같은 모양.
//   왼쪽 갈래(전체·MY 기안·MY 결재대기·MY 반려·MY 완료·협조 요청·공람·후결 대기) + 숫자 배지,
//   위: 연도·검색·[문서대장 다운로드]·[전자결재 문서작성],
//   한 줄: 상태 배지 → 제목 → 작은 칩(종류·전자·기안자·날짜·보안/공람·내부결재·번호) | 오른쪽 결재 칸(휴대폰은 원 도장 줄).
//   진행 중 줄은 옅은 연두 배경, 완료는 흰색.
export const dynamic = "force-dynamic";

const KEYS = new Set(INBOX_TABS.map((t) => t.key));
const FIRST_YEAR = 2026;

export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await enforcePasswordChange();
  const session = await getSession();
  if (!session) redirect("/");
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const me = await resolveApprovalMe();
  if (!me)
    return (
      <div className="mx-auto w-full max-w-6xl px-4 py-6">
        <p className={noticeError}>재직 중인 직원만 볼 수 있습니다.</p>
      </div>
    );

  const counts = await loadInboxCounts(me);
  const requested = one("tab") as InboxKey;
  const fallback: InboxKey = counts.turn ? "turn" : counts.postConfirm ? "postConfirm" : counts.cooperate ? "cooperate" : "all";
  const tab: InboxKey = KEYS.has(requested) ? requested : fallback;
  const thisYear = Number(kstTodayYmd().slice(0, 4));
  const yearRaw = Number(one("year"));
  const year = yearRaw >= FIRST_YEAR && yearRaw <= thisYear + 1 ? yearRaw : thisYear;
  const q = one("q").slice(0, 60);
  const rows = await loadInbox(me, tab, { year, q }).catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
  // 목록에서 바로 결재 — 진행 중(후결은 완료) 문서마다 내가 지금 할 수 있는 동작.
  const quick =
    typeof rows === "string"
      ? {}
      : await quickActionsFor(
          me,
          rows.filter((r) => r.status === "pending" || (r.status === "approved" && r.tag)).map((r) => r.id)
        ).catch(() => ({}) as Record<string, ActionKind[]>);

  const badge: Partial<Record<InboxKey, number>> = {
    turn: counts.turn,
    rejected: counts.rejectedMine,
    cooperate: counts.cooperate,
    viewer: counts.viewer,
    postConfirm: counts.postConfirm,
  };
  const tabs = INBOX_TABS.filter((t) => t.key !== "postConfirm" || me.rank === "관장" || counts.postConfirm > 0);
  const qs = (patch: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams();
    const merged = { tab, year, q, ...patch };
    for (const [k, v] of Object.entries(merged)) if (v !== undefined && v !== "") p.set(k, String(v));
    if (p.get("year") === String(thisYear)) p.delete("year");
    return `/approvals?${p.toString()}`;
  };
  const years: number[] = [];
  for (let y = thisYear + 1; y >= FIRST_YEAR; y--) years.push(y);
  const yearApplies = YEAR_FILTERED_TABS.has(tab);

  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-6">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-xl font-bold text-ink">전자결재</h1>
        <form action="/approvals" className="flex flex-wrap items-center gap-2" role="search">
          <input type="hidden" name="tab" value={tab} />
          <label className="sr-only" htmlFor="approval-year">
            연도
          </label>
          <select id="approval-year" name="year" defaultValue={year} className={`${inputCls} mt-0 w-24`}>
            {years.map((y) => (
              <option key={y} value={y}>
                {y}년
              </option>
            ))}
          </select>
          <label className="sr-only" htmlFor="approval-q">
            검색
          </label>
          <input id="approval-q" name="q" defaultValue={q} placeholder="제목·문서번호·기안자" className={`${inputCls} mt-0 w-52`} />
          <button className={btnSecondary}>검색</button>
        </form>
        <a href={`/approvals/ledger?year=${year}${q ? `&q=${encodeURIComponent(q)}` : ""}`} className={btnSecondary}>
          문서대장 다운로드
        </a>
        {me.isDirector && (
          <Link href="/approvals/admin" className={btnSecondary}>
            위임전결·부재 설정
          </Link>
        )}
        <Link href="/approvals/new" className={btnPrimary}>
          전자결재 문서작성
        </Link>
      </div>

      <div className="mt-4 flex flex-col gap-4 lg:flex-row">
        <nav aria-label="결재함 갈래" className="lg:w-44 lg:shrink-0">
          <ul className="flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">
            {tabs.map((t) => {
              const n = badge[t.key] ?? 0;
              const on = t.key === tab;
              return (
                <li key={t.key} className="shrink-0">
                  <Link
                    href={qs({ tab: t.key })}
                    aria-current={on ? "page" : undefined}
                    className={`flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm ${on ? "bg-navy font-semibold text-white" : "text-ink-body hover:bg-surface"}`}
                  >
                    <span>{t.label}</span>
                    {n > 0 && (
                      <span className={`min-w-5 rounded-full px-1.5 text-center text-xs font-bold ${on ? "bg-white text-navy" : "bg-stamp text-white"}`}>
                        {n > 99 ? "99+" : n}
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        <section className="min-w-0 flex-1" aria-label={INBOX_TABS.find((t) => t.key === tab)?.label}>
          <p className="mb-2 text-xs text-ink-muted">
            {yearApplies ? `${year}년 · ` : "연도와 상관없이 지금 할 일 · "}
            {typeof rows === "string" ? "" : `${rows.length}건`}
            {q ? ` · '${q}' 검색` : ""}
          </p>
          {typeof rows === "string" ? <p className={noticeError}>목록을 불러오지 못했습니다: {rows}</p> : <InboxList rows={rows} tab={tab} quick={quick} />}
        </section>
      </div>
    </div>
  );
}

const EMPTY: Record<InboxKey, string> = {
  all: "볼 수 있는 문서가 없습니다.",
  mine: "올린 문서가 없습니다. 오른쪽 위 '전자결재 문서작성'으로 시작하세요.",
  turn: "지금 결재할 문서가 없습니다.",
  rejected: "반려된 문서가 없습니다.",
  done: "완료된 문서가 없습니다.",
  cooperate: "협조 요청이 없습니다.",
  viewer: "공람 문서가 없습니다.",
  postConfirm: "후결할 문서가 없습니다.",
};

const STATUS_CLS: Record<string, string> = {
  draft: "bg-warning-soft text-warning border-warning/40",
  pending: "bg-navy text-white border-navy",
  rejected: "bg-stamp text-white border-stamp",
  approved: "bg-white text-success border-success",
  withdrawn: "bg-surface text-ink-muted border-line",
  canceled: "bg-surface text-ink-muted border-line",
};
const chip = "rounded border border-line bg-white px-1.5 py-px text-[11px] leading-4 text-ink-muted";

function rowHref(r: InboxRow): string {
  if (r.status === "draft") return r.doc_type === "inbound" ? `/approvals/inbound/${r.id}` : `/approvals/new?id=${r.id}`;
  return `/approvals/${r.id}`;
}
const KIND: Record<string, string> = { draft: "기안문서", inbound: "수신공문", outbound: "발신공문", duty: "복무" };

function InboxList({ rows, tab, quick }: { rows: InboxRow[]; tab: InboxKey; quick: Record<string, ActionKind[]> }) {
  if (!rows.length) return <p className="rounded-lg border border-line bg-card p-6 text-center text-sm text-ink-muted">{EMPTY[tab]}</p>;
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line">
      {rows.map((r) => (
        <li key={r.id} className={`flex flex-col gap-1 sm:flex-row sm:items-center ${r.status === "pending" ? "bg-lime-50" : "bg-white"}`}>
          <Link
            href={rowHref(r)}
            className="flex min-w-0 flex-1 items-center gap-3 px-3 py-2.5 hover:bg-navy-soft/40 focus-visible:bg-navy-soft/40"
          >
            <span className={`shrink-0 rounded border px-2 py-1 text-xs font-bold ${STATUS_CLS[r.status] ?? STATUS_CLS.canceled}`}>{LIST_STATUS_LABEL[r.status]}</span>
            <div className="min-w-0 flex-1">
              <p className="truncate font-bold text-ink">
                {r.tag && <span className="mr-1.5 rounded bg-warning-soft px-1 py-px align-middle text-[11px] font-semibold text-warning">{r.tag}</span>}
                {r.title || "(제목 없음)"}
              </p>
              <div className="mt-1 flex flex-wrap gap-1">
                <span className={chip}>{r.subtype === "general" ? (KIND[r.doc_type] ?? "기안문서") : `${KIND[r.doc_type] ?? "기안문서"} · ${subtypeLabel(r.subtype)}`}</span>
                <span className={chip}>{r.electronic ? "전자" : "비전자"}</span>
                {r.drafter_name && <span className={chip}>{r.drafter_name}</span>}
                {r.date && <span className={chip}>{ymdDot(r.date)}</span>}
                <span className={chip}>{r.secret ? "보안" : "공람"}</span>
                <span className={chip}>{r.external ? "외부" : "내부결재"}</span>
                {r.doc_no_label && <span className={`${chip} font-semibold text-ink`}>{r.doc_no_label}</span>}
              </div>
              <div className="mt-1.5 md:hidden">
                <StampTable lines={r.lines} compact />
              </div>
            </div>
            <div className="hidden shrink-0 md:block">
              <StampTable lines={r.lines} />
            </div>
          </Link>
          {quick[r.id] && (
            <div className="shrink-0 px-3 pb-2.5 sm:pb-0 sm:pl-0">
              <QuickActions docId={r.id} actions={quick[r.id]} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
