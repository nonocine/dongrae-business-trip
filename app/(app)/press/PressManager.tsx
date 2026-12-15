"use client";

import { useMemo, useState, useTransition } from "react";
import Pager, { useResetPageOn, useUrlPageSlice } from "@/app/components/Pager";
import { useRouter } from "next/navigation";
import {
  badgeNavy,
  badgeNeutral,
  badgeWarning,
  btnDanger,
  btnPrimary,
  btnSecondary,
  cardCls,
  inputCls,
  labelCls,
  linkCls,
  noticeError,
  noticeSuccess,
  rowLinkCls,
  tableHeadCls,
  tableRowCls,
} from "@/lib/ui";
import {
  articleCountsForYear,
  pressRelation,
  pressReleaseEmails,
  PRESS_RELATION_LABEL,
  PRESS_SOURCE_LABEL,
  type PressArticle,
  type PressReporter,
} from "@/lib/press";
import Link from "next/link";
import {
  applyPendingEmail,
  approveArticle,
  collectPressNow,
  createManualReporter,
  deleteReporter,
  dismissPendingEmail,
  fixArticleUrl,
  keepArticleUrl,
  refindReporters,
  rejectArticle,
  setArticleReporter,
  updateReporterManual,
  type ManualFieldsInput,
  type PressActionResult,
  type PressCollectRun,
} from "./actions";

type Notice = { kind: "ok" | "error"; text: string } | null;

// 서버 액션 호출 공통 — 가드 거부(throw)도 화면 문구로 바꿉니다.
function useAction(setNotice: (n: Notice) => void) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<PressActionResult>, okText: string | ((r: PressActionResult & { ok: true }) => string), after?: () => void) =>
    start(async () => {
      try {
        const r = await fn();
        if (r.ok) {
          setNotice({ kind: "ok", text: typeof okText === "function" ? okText(r) : okText });
          after?.();
          router.refresh();
        } else {
          setNotice({ kind: "error", text: r.error });
        }
      } catch (e) {
        setNotice({ kind: "error", text: e instanceof Error ? e.message : "처리하지 못했습니다." });
      }
    });
  return { pending, run };
}

function NoticeLine({ notice }: { notice: Notice }) {
  if (!notice) return null;
  return (
    <p className={notice.kind === "ok" ? noticeSuccess : noticeError}>{notice.text}</p>
  );
}

function SourceBadge({ source }: { source: PressReporter["source"] }) {
  return <span className={source === "hermes" ? badgeNeutral : badgeNavy}>{PRESS_SOURCE_LABEL[source] ?? source}</span>;
}

// 우리 기사를 실어 준 정도 — 단골(3건↑) / 기사 있음(1~2건) / 보내기만(0건, 주소록 등)
function RelationBadge({ r }: { r: Pick<PressReporter, "article_count"> }) {
  const rel = pressRelation(r);
  if (rel === "send_only") return null;
  return (
    <span className={rel === "regular" ? "ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800" : `ml-1 ${badgeNeutral}`}>
      {rel === "regular" ? "⭐ " : ""}
      {PRESS_RELATION_LABEL[rel]} {r.article_count}건
    </span>
  );
}

type ListFilter = "all" | "wrote" | "regular" | "send_only" | "receive";
const LIST_FILTERS: { key: ListFilter; label: string }[] = [
  { key: "all", label: "전체" },
  { key: "wrote", label: "우리 기사 실어 준 기자" },
  { key: "regular", label: "⭐ 단골(3건↑)" },
  { key: "send_only", label: "보내기만(기사 없음)" },
  { key: "receive", label: "보도자료 받기" },
];

export default function PressManager({
  reporters,
  articles,
  lastRun,
  today,
}: {
  reporters: PressReporter[];
  articles: PressArticle[];
  lastRun: PressCollectRun | null;
  today: string;
}) {
  // 기사 목록(예전 '기사' 탭)은 2026-11 공통 메뉴 '언론보도'(/press-news)로 옮겼습니다.
  //   여기에는 관장 전용인 수집·확인 대기열·기자 명단만 남습니다.
  return (
    <div className="space-y-4">
      <CollectBar lastRun={lastRun} />
      <ReviewQueue articles={articles} />
      <MissingReporters articles={articles} />
      <ReportersTab reporters={reporters} articles={articles} today={today} />
    </div>
  );
}

// ---------------------------------------------------------------------
// 자동 수집 — 마지막 수집 한 줄 + [지금 수집]
// ---------------------------------------------------------------------

function kstDateTime(iso: string): string {
  return new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
}

function CollectBar({ lastRun }: { lastRun: PressCollectRun | null }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [notice, setNotice] = useState<Notice>(null);

  const collect = () =>
    start(async () => {
      setNotice(null);
      try {
        const r = await collectPressNow();
        if (r.ok) {
          setNotice({ kind: "ok", text: r.summary ?? "수집했습니다." });
          router.refresh();
        } else setNotice({ kind: "error", text: r.error });
      } catch (e) {
        setNotice({ kind: "error", text: e instanceof Error ? e.message : "수집하지 못했습니다." });
      }
    });

  let line = "아직 자동 수집 기록이 없습니다.";
  let failed = false;
  if (lastRun) {
    const when = `${kstDateTime(lastRun.started_at)}${lastRun.trigger === "manual" ? " (수동)" : ""}`;
    if (!lastRun.finished_at) line = `수집 중… (${when} 시작)`;
    else if (lastRun.status === "failed") {
      failed = true;
      line = `마지막 수집: ${when} · 실패 — 관장 텔레그램 알림 확인`;
    } else {
      line =
        `마지막 수집: ${when} · 새 기사 ${lastRun.new_saved}건 · 확인 필요 ${lastRun.needs_review}건` +
        (lastRun.url_needs_check ? ` · 주소 확인 ${lastRun.url_needs_check}건` : "") +
        (lastRun.status === "partial" ? " · 일부 오류" : "");
    }
  }

  return (
    <section className={`${cardCls} flex flex-wrap items-center justify-between gap-2 py-3`}>
      <div className="min-w-0">
        <p className={`text-sm ${failed ? "font-semibold text-stamp" : "text-ink-body"}`}>📰 {line}</p>
        <p className="mt-0.5 text-xs text-ink-hint">평일 아침 8시 자동 수집(네이버·구글 뉴스, 최근 7일). 새 기사만 슬랙 #14_보도자료관련에 공유합니다.</p>
        {notice && (
          <div className="mt-2">
            <NoticeLine notice={notice} />
          </div>
        )}
      </div>
      <button type="button" className={btnSecondary} onClick={collect} disabled={pending}>
        {pending ? "수집 중… (1분 정도)" : "지금 수집"}
      </button>
    </section>
  );
}

// ---------------------------------------------------------------------
// 확인할 기사 — 확인 필요(승인/제외) · 주소 확인 필요(주소 고치기)
// ---------------------------------------------------------------------

// 기자 못 찾은 기사(확정·주소 정상) — 페이지에서 다시 찾기 + 이름·메일 직접 연결.
function MissingReporters({ articles }: { articles: PressArticle[] }) {
  const router = useRouter();
  const list = articles.filter(
    (a) => !a.reporter_id && (a.review_status === "auto" || a.review_status === "approved") && a.url_status === "ok",
  );
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [pending, start] = useTransition();
  if (list.length === 0) return null;
  const refind = () =>
    start(async () => {
      setNotice(null);
      const r = await refindReporters();
      if (!r.ok) return setNotice({ kind: "error", text: r.error });
      setNotice({
        kind: "ok",
        text: `${r.tried}건을 다시 읽어 ${r.linked}건에 기자를 붙였습니다.${r.left ? ` 남은 ${r.left}건은 한 번 더 누르세요.` : ""} 못 찾은 기사는 아래에서 이름을 직접 적어 주세요.`,
      });
      router.refresh();
    });
  return (
    <section className={cardCls}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold text-ink">
          기자 못 찾은 기사 <span className={`ml-1 ${badgeNeutral}`}>{list.length}</span>
        </h3>
        <button type="button" className={btnSecondary} disabled={pending} onClick={refind}>
          {pending ? "기사 페이지 읽는 중…" : "페이지에서 기자 다시 찾기"}
        </button>
        <button type="button" className="text-xs text-ink-muted underline" onClick={() => setOpen(!open)}>
          {open ? "목록 접기" : "목록 펼쳐 직접 연결"}
        </button>
      </div>
      <p className="mt-1 text-xs text-ink-muted">
        기사에는 기자 이름이 있는데 자동으로 못 읽은 경우입니다(사이트마다 표시 방식이 달라서). 묶음기사도 쓴 기자를 붙입니다 — 우리 소식을 다루는 기자라 배포 명단에 쓰입니다.
      </p>
      <div className="mt-2">
        <NoticeLine notice={notice} />
      </div>
      {open && (
        <ul className="mt-2 divide-y divide-line">
          {list.map((a) => (
            <MissingRow key={a.id} a={a} setNotice={setNotice} />
          ))}
        </ul>
      )}
    </section>
  );
}

function MissingRow({ a, setNotice }: { a: PressArticle; setNotice: (n: Notice) => void }) {
  const { pending, run } = useAction(setNotice);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  return (
    <li className="flex flex-wrap items-center gap-2 py-2 text-sm">
      <span className="shrink-0 text-ink-muted">{a.published_at}</span>
      <span className="shrink-0 text-ink-body">{a.outlet}</span>
      <a href={a.url} target="_blank" rel="noreferrer" className={`${linkCls} min-w-0 flex-1 truncate`}>
        {a.title}
      </a>
      {a.is_roundup && <span className={badgeWarning}>묶음기사</span>}
      <input className={`${inputCls} mt-0 h-8 w-24`} value={name} onChange={(e) => setName(e.target.value)} placeholder="기자 이름" aria-label="기자 이름" />
      <input className={`${inputCls} mt-0 h-8 w-48`} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="메일(있으면)" aria-label="기자 메일" />
      <button
        type="button"
        className={btnSecondary}
        disabled={pending || !name.trim()}
        onClick={() => run(() => setArticleReporter(a.id, name, email), `${name} 기자를 붙였습니다.`)}
      >
        연결
      </button>
    </li>
  );
}

function ReviewQueue({ articles }: { articles: PressArticle[] }) {
  const list = articles.filter((a) => a.review_status === "needs_review" || a.url_status === "needs_check");
  const [notice, setNotice] = useState<Notice>(null);
  if (list.length === 0) return null;
  return (
    <section className={`${cardCls} border-warning`}>
      <h3 className="text-sm font-semibold text-ink">
        확인할 기사 <span className={`ml-1 ${badgeWarning}`}>{list.length}</span>
      </h3>
      <p className="mt-1 text-xs text-ink-muted">
        자동 수집이 판단하지 못한 기사입니다. <b>승인</b>하면 홍보 실적·기자에 반영되고(묶음기사는 실적에 ‘[묶음기사]’로 표시, 기자 없음),{" "}
        <b>제외</b>하면 목록에서 숨깁니다(다시 수집되지 않음). 주소 확인 필요 기사는 언론사 주소로 고치거나, 못 찾으면 <b>넘어가기</b>(구글 주소 그대로)를 누르세요. 확인 필요 기사는 슬랙에 공유되지 않습니다.
      </p>
      <div className="mt-2">
        <NoticeLine notice={notice} />
      </div>
      <ul className="mt-2 divide-y divide-line">
        {list.map((a) => (
          <ReviewRow key={a.id} article={a} setNotice={setNotice} />
        ))}
      </ul>
    </section>
  );
}

function ReviewRow({ article: a, setNotice }: { article: PressArticle; setNotice: (n: Notice) => void }) {
  const { pending, run } = useAction(setNotice);
  const [url, setUrl] = useState("");
  return (
    <li className="py-3 text-sm">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="text-ink-muted">{a.published_at}</span>
        <span className="text-ink-body">{a.outlet}</span>
        <a href={a.url} target="_blank" rel="noreferrer" className={linkCls}>
          {a.title}
        </a>
        {a.is_roundup && <span className={badgeWarning}>묶음기사</span>}
        {a.review_status === "needs_review" && <span className={badgeWarning}>확인 필요</span>}
        {a.url_status === "needs_check" && <span className={badgeWarning}>주소 확인 필요</span>}
      </div>
      {a.review_reason && <p className="mt-1 text-xs text-ink-muted">판정 사유: {a.review_reason}</p>}

      {a.url_status === "needs_check" && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <input
            type="url"
            className={`${inputCls} min-w-0 flex-1`}
            placeholder="언론사 기사 주소(https://…) — 위 링크를 열어 주소창의 주소를 붙여 넣으세요"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <button
            type="button"
            className={btnSecondary}
            disabled={pending || !url.trim()}
            onClick={() =>
              run(
                () => fixArticleUrl(a.id, url),
                (r) => (r.merged ? "같은 주소의 기사가 이미 있어 이 사본을 지우고 합쳤습니다(홍보 실적 중복도 정리)." : "주소를 고쳤습니다."),
                () => setUrl(""),
              )
            }
          >
            주소 고치기
          </button>
          <button
            type="button"
            className={btnSecondary}
            disabled={pending}
            title="언론사 주소를 못 찾을 때 — 구글 주소 그대로 두고 목록에서 뺍니다(실적·기자는 그대로)"
            onClick={() => run(() => keepArticleUrl(a.id), "구글 주소 그대로 두고 넘어갔습니다.")}
          >
            넘어가기
          </button>

        </div>
      )}

      {a.review_status === "needs_review" && (
        <div className="mt-2 flex gap-2">
          <button
            type="button"
            className={btnPrimary}
            disabled={pending}
            onClick={() =>
              run(
                () => approveArticle(a.id),
                a.is_roundup ? "승인했습니다. 홍보 실적에 묶음기사로 반영했습니다." : "승인했습니다. 홍보 실적·기자에 반영했습니다.",
              )
            }
          >
            {pending ? "처리 중…" : "승인"}
          </button>
          <button
            type="button"
            className={btnSecondary}
            disabled={pending}
            onClick={() => run(() => rejectArticle(a.id), "제외했습니다.")}
          >
            제외
          </button>
        </div>
      )}
    </li>
  );
}

// ---------------------------------------------------------------------
// 기자 탭
// ---------------------------------------------------------------------

function ReportersTab({
  reporters,
  articles,
  today,
}: {
  reporters: PressReporter[];
  articles: PressArticle[];
  today: string;
}) {
  const year = Number(today.slice(0, 4));
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<ListFilter>("all");
  const [tag, setTag] = useState<string>("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const yearCounts = useMemo(() => articleCountsForYear(articles, year), [articles, year]);
  const emails = useMemo(() => pressReleaseEmails(reporters), [reporters]);

  // 기본 정렬: 올해 기사 수 많은 순 → 최근 기사일 최신 순 → 이름.
  const rows = useMemo(() => {
    const s = search.trim().toLowerCase();
    return reporters
      .filter(
        (r) =>
          !s ||
          r.name.toLowerCase().includes(s) ||
          r.outlet.toLowerCase().includes(s) ||
          (r.email ?? "").toLowerCase().includes(s) ||
          (r.tags ?? []).some((t) => t.toLowerCase().includes(s)),
      )
      .filter((r) => {
        const rel = pressRelation(r);
        if (filter === "wrote") return rel !== "send_only";
        if (filter === "regular") return rel === "regular";
        if (filter === "send_only") return rel === "send_only";
        if (filter === "receive") return r.receive_press_release;
        return true;
      })
      .filter((r) => !tag || (r.tags ?? []).includes(tag))
      .sort(
        (a, b) =>
          (yearCounts.get(b.id) ?? 0) - (yearCounts.get(a.id) ?? 0) ||
          b.article_count - a.article_count ||
          (b.last_article_at ?? "").localeCompare(a.last_article_at ?? "") ||
          a.name.localeCompare(b.name, "ko"),
      );
  }, [reporters, search, yearCounts, filter, tag]);
  const allTags = useMemo(() => [...new Set(reporters.flatMap((r) => r.tags ?? []))].sort((a, b) => a.localeCompare(b, "ko")), [reporters]);
  const counts = useMemo(
    () => ({
      all: reporters.length,
      wrote: reporters.filter((r) => r.article_count >= 1).length,
      regular: reporters.filter((r) => r.article_count >= 3).length,
      send_only: reporters.filter((r) => r.article_count === 0).length,
      receive: reporters.filter((r) => r.receive_press_release).length,
    }),
    [reporters],
  );
  // 기자 목록 페이지 넘김(2026-12) — 정렬에 기사 수 집계를 써서 화면에서 ?page 로 나눔. 검색을 바꾸면 1페이지.
  const pg = useUrlPageSlice(rows);
  useResetPageOn(`${search}|${filter}|${tag}`);

  const selected = reporters.find((r) => r.id === selectedId) ?? null;
  const pendingCount = reporters.filter((r) => r.pending_email).length;

  const copyEmails = async () => {
    if (emails.length === 0) {
      setNotice({ kind: "error", text: "보도자료 받기로 체크된 기자 중 이메일이 있는 사람이 없습니다." });
      return;
    }
    try {
      await navigator.clipboard.writeText(emails.join(", "));
      setNotice({ kind: "ok", text: `이메일 ${emails.length}개를 복사했습니다. 메일 받는 사람 칸에 붙여 넣으세요.` });
    } catch {
      setNotice({ kind: "error", text: "복사하지 못했습니다. 브라우저의 클립보드 권한을 확인해 주세요." });
    }
  };

  // 명단 엑셀 — 지금 검색·정렬된 그대로(이름·언론사·이메일·전화·분야·올해 기사·최근 기사일·보도자료 받기·메모).
  const downloadXlsx = async () => {
    try {
      const XLSX = await import("xlsx");
      const aoa = [
        ["이름", "언론사", "이메일", "전화", "담당 분야", "태그", "구분", `${year}년 기사`, "전체 기사", "최근 기사일", "최근 기사 제목", "보도자료 받기", "출처", "메모"],
        ...rows.map((r) => [
          r.name,
          r.outlet,
          r.email ?? "",
          r.phone ?? "",
          r.beat ?? "",
          (r.tags ?? []).join(", "),
          PRESS_RELATION_LABEL[pressRelation(r)],
          yearCounts.get(r.id) ?? 0,
          r.article_count,
          r.last_article_at ?? "",
          r.last_article_title ?? "",
          r.receive_press_release ? "O" : "",
          PRESS_SOURCE_LABEL[r.source] ?? r.source,
          r.memo ?? "",
        ]),
      ];
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      ws["!cols"] = [{ wch: 10 }, { wch: 16 }, { wch: 28 }, { wch: 15 }, { wch: 12 }, { wch: 14 }, { wch: 9 }, { wch: 9 }, { wch: 9 }, { wch: 12 }, { wch: 40 }, { wch: 10 }, { wch: 8 }, { wch: 30 }];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "기자 명단");
      const label = filter === "all" ? "전체" : (LIST_FILTERS.find((x) => x.key === filter)?.label ?? "").replace(/[^가-힣0-9A-Za-z]+/g, "");
      XLSX.writeFile(wb, `기자명단_${label}${tag ? `_${tag}` : ""}_${today}.xlsx`);
      setNotice({ kind: "ok", text: `기자 ${rows.length}명을 엑셀로 받았습니다.` });
    } catch {
      setNotice({ kind: "error", text: "엑셀을 만들지 못했습니다." });
    }
  };

  return (
    <div className="space-y-4">
      <section className={cardCls}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-ink">
            기자 명단{" "}
            <span className="ml-1 text-xs font-medium text-ink-hint">
              {rows.length} / {reporters.length}명 · 올해({year}) 기사 수 순
            </span>
            {pendingCount > 0 && (
              <span className={`ml-2 ${badgeWarning}`}>이메일 변경 확인 {pendingCount}</span>
            )}
          </h3>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btnSecondary} onClick={copyEmails}>
              📋 보도자료 받기 이메일 복사 ({emails.length})
            </button>
            <button type="button" className={btnSecondary} onClick={downloadXlsx} title="지금 검색된 기자 명단을 엑셀로 받습니다">
              ⬇ 명단 엑셀
            </button>
            {!adding && (
              <button
                type="button"
                className={btnPrimary}
                onClick={() => {
                  setAdding(true);
                  setNotice(null);
                }}
              >
                ＋ 기자 직접 추가
              </button>
            )}
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {LIST_FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setFilter(f.key)}
              aria-pressed={filter === f.key}
              className={`rounded-full border px-3 py-1 text-xs ${filter === f.key ? "border-navy bg-navy text-white" : "border-line bg-card text-ink-body hover:bg-surface"}`}
            >
              {f.label} {counts[f.key]}
            </button>
          ))}
          {allTags.length > 0 && (
            <select className={`${inputCls} mt-0 h-8 w-auto py-0 text-xs`} value={tag} onChange={(e) => setTag(e.target.value)} aria-label="태그로 거르기">
              <option value="">태그 전체</option>
              {allTags.map((t) => (
                <option key={t} value={t}>
                  #{t}
                </option>
              ))}
            </select>
          )}
          <Link href="/press/releases" className={`${btnPrimary} ml-auto`}>
            ✉ 보도자료 쓰고 보내기
          </Link>
        </div>
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="이름·언론사·이메일로 검색"
          className={`${inputCls} mt-3`}
        />
        <div className="mt-3">
          <NoticeLine notice={notice} />
        </div>

        {adding && (
          <NewReporterForm
            onDone={() => setAdding(false)}
            setNotice={setNotice}
          />
        )}

        {reporters.length === 0 ? (
          <p className="mt-4 text-sm text-ink-muted">
            아직 기자가 없습니다. 헤르메스가 기사에서 기자를 찾으면 자동으로 추가되고, 직접 추가할 수도 있습니다.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className={tableHeadCls}>
                  <th className="py-2 pr-2">이름</th>
                  <th className="py-2 pr-2">언론사</th>
                  <th className="py-2 pr-2">이메일</th>
                  <th className="py-2 pr-2 text-right">올해 기사</th>
                  <th className="py-2 pr-2 text-right">전체</th>
                  <th className="py-2 pr-2">최근 기사일</th>
                  <th className="py-2 text-center">보도자료 받기</th>
                </tr>
              </thead>
              <tbody>
                {pg.rows.map((r) => (
                  <tr
                    key={r.id}
                    tabIndex={0}
                    className={`${tableRowCls} ${rowLinkCls} ${r.id === selectedId ? "bg-surface" : ""}`}
                    onClick={() => {
                      setSelectedId(r.id === selectedId ? null : r.id);
                      setNotice(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") setSelectedId(r.id === selectedId ? null : r.id);
                    }}
                  >
                    <td className="py-2 pr-2">
                      <span className="font-medium text-ink">{r.name}</span>{" "}
                      <SourceBadge source={r.source} />
                      <RelationBadge r={r} />
                      {r.pending_email && <span className={`ml-1 ${badgeWarning}`}>이메일 변경 확인</span>}
                      {(r.tags ?? []).length > 0 && (
                        <span className="ml-1 text-[11px] text-ink-muted">{r.tags.map((t) => `#${t}`).join(" ")}</span>
                      )}
                    </td>
                    <td className="py-2 pr-2 text-ink-body">{r.outlet}</td>
                    <td className="py-2 pr-2 text-ink-body">{r.email ?? <span className="text-ink-hint">없음</span>}</td>
                    <td className="py-2 pr-2 text-right font-semibold text-ink">{yearCounts.get(r.id) ?? 0}</td>
                    <td className="py-2 pr-2 text-right text-ink-body">{r.article_count}</td>
                    <td className="py-2 pr-2 text-ink-body">{r.last_article_at ?? "-"}</td>
                    <td className="py-2 text-center">{r.receive_press_release ? "✓" : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager total={pg.total} page={pg.page} size={pg.size} ariaLabel="기자 목록 페이지" />
      </section>

      {selected && (
        <ReporterDetail
          key={selected.id}
          reporter={selected}
          articles={articles.filter((a) => a.reporter_id === selected.id)}
          onClose={() => setSelectedId(null)}
          onDeleted={() => setSelectedId(null)}
        />
      )}
    </div>
  );
}

function ManualFields({
  value,
  onChange,
}: {
  value: ManualFieldsInput;
  onChange: (v: ManualFieldsInput) => void;
}) {
  const set = (k: keyof ManualFieldsInput, v: string | boolean) => onChange({ ...value, [k]: v });
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <label className={labelCls}>
        전화
        <input className={inputCls} value={value.phone ?? ""} onChange={(e) => set("phone", e.target.value)} />
      </label>
      <label className={labelCls}>
        담당 분야
        <input className={inputCls} value={value.beat ?? ""} onChange={(e) => set("beat", e.target.value)} placeholder="예: 교육·청소년" />
      </label>
      <label className={labelCls}>
        마지막 감사 메일
        <input type="date" className={inputCls} value={value.last_thanks_sent_at ?? ""} onChange={(e) => set("last_thanks_sent_at", e.target.value)} />
      </label>
      <label className="inline-flex cursor-pointer items-center gap-2 self-end pb-2 text-sm text-ink-body">
        <input
          type="checkbox"
          checked={value.receive_press_release !== false}
          onChange={(e) => set("receive_press_release", e.target.checked)}
          className="h-4 w-4 rounded border-line"
        />
        보도자료 받기
      </label>
      <label className={`${labelCls} sm:col-span-2`}>
        태그(쉼표로 나눔 — 예: 청소년, 교육, 부산)
        <input className={inputCls} value={value.tags ?? ""} onChange={(e) => set("tags", e.target.value)} placeholder="청소년, 교육" />
      </label>
      <label className={`${labelCls} sm:col-span-2`}>
        메모
        <textarea className={inputCls} rows={3} value={value.memo ?? ""} onChange={(e) => set("memo", e.target.value)} />
      </label>
    </div>
  );
}

function NewReporterForm({
  onDone,
  setNotice,
}: {
  onDone: () => void;
  setNotice: (n: Notice) => void;
}) {
  const [name, setName] = useState("");
  const [outlet, setOutlet] = useState("");
  const [email, setEmail] = useState("");
  const [manual, setManual] = useState<ManualFieldsInput>({ receive_press_release: true });
  const { pending, run } = useAction(setNotice);

  return (
    <div className="mt-4 rounded-lg border border-line bg-surface p-4">
      <h4 className="mb-3 text-sm font-semibold text-ink">기자 직접 추가</h4>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className={labelCls}>
          이름 *
          <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className={labelCls}>
          언론사 *
          <input className={inputCls} value={outlet} onChange={(e) => setOutlet(e.target.value)} />
        </label>
        <label className={labelCls}>
          이메일
          <input type="email" className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
      </div>
      <div className="mt-3">
        <ManualFields value={manual} onChange={setManual} />
      </div>
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          className={btnPrimary}
          disabled={pending}
          onClick={() =>
            run(() => createManualReporter({ ...manual, name, outlet, email }), `${name} 기자를 추가했습니다.`, onDone)
          }
        >
          {pending ? "저장 중…" : "추가"}
        </button>
        <button type="button" className={btnSecondary} onClick={onDone} disabled={pending}>
          취소
        </button>
      </div>
    </div>
  );
}

function ReporterDetail({
  reporter: r,
  articles,
  onClose,
  onDeleted,
}: {
  reporter: PressReporter;
  articles: PressArticle[];
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [notice, setNotice] = useState<Notice>(null);
  const [manual, setManual] = useState<ManualFieldsInput>({
    phone: r.phone ?? "",
    beat: r.beat ?? "",
    memo: r.memo ?? "",
    receive_press_release: r.receive_press_release,
    last_thanks_sent_at: r.last_thanks_sent_at ?? "",
    tags: (r.tags ?? []).join(", "),
    ...(r.source !== "hermes" ? { name: r.name, outlet: r.outlet, email: r.email ?? "" } : {}),
  });
  const { pending, run } = useAction(setNotice);

  return (
    <section className={cardCls}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-base font-bold text-ink">
            {r.name} <span className="text-sm font-medium text-ink-muted">· {r.outlet}</span>{" "}
            <SourceBadge source={r.source} />
          </h3>
          <p className="mt-1 text-xs text-ink-muted">
            이메일 {r.email ?? "없음"} · 처음 본 날 {r.first_seen_at ?? "-"} · 누적 기사 {r.article_count}건
          </p>
          {r.last_article_url && (
            <p className="mt-1 text-xs text-ink-muted">
              출처(최근 기사):{" "}
              <a href={r.last_article_url} target="_blank" rel="noreferrer" className={linkCls}>
                {r.last_article_title ?? r.last_article_url}
              </a>{" "}
              ({r.last_article_at})
            </p>
          )}
        </div>
        <button type="button" className={btnSecondary} onClick={onClose}>
          닫기
        </button>
      </div>

      {r.pending_email && (
        <div className="mt-3 rounded-lg border border-warning bg-warning-soft p-3 text-sm text-warning">
          <p className="font-semibold">이메일 변경 확인</p>
          <p className="mt-1">
            같은 이름·언론사로 다른 이메일이 들어왔습니다: <b>{r.pending_email}</b> (지금: {r.email ?? "없음"})
            {r.pending_email_url && (
              <>
                {" "}·{" "}
                <a href={r.pending_email_url} target="_blank" rel="noreferrer" className="underline">
                  근거 기사
                </a>
              </>
            )}
          </p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              className={btnPrimary}
              disabled={pending}
              onClick={() => run(() => applyPendingEmail(r.id), "새 이메일로 바꿨습니다.")}
            >
              새 이메일로 바꾸기
            </button>
            <button
              type="button"
              className={btnSecondary}
              disabled={pending}
              onClick={() => run(() => dismissPendingEmail(r.id), "변경 요청을 무시했습니다.")}
            >
              무시
            </button>
          </div>
        </div>
      )}

      <div className="mt-4">
        <h4 className="mb-2 text-sm font-semibold text-ink">직접 관리하는 칸</h4>
        {r.source !== "hermes" && (
          <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className={labelCls}>
              이름
              <input className={inputCls} value={manual.name ?? ""} onChange={(e) => setManual({ ...manual, name: e.target.value })} />
            </label>
            <label className={labelCls}>
              언론사{r.outlet === "(언론사 미상)" ? " — 확인해 주세요" : ""}
              <input className={inputCls} value={manual.outlet ?? ""} onChange={(e) => setManual({ ...manual, outlet: e.target.value })} />
            </label>
            <label className={labelCls}>
              이메일
              <input type="email" className={inputCls} value={manual.email ?? ""} onChange={(e) => setManual({ ...manual, email: e.target.value })} />
            </label>
          </div>
        )}
        <ManualFields value={manual} onChange={setManual} />
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={btnPrimary}
            disabled={pending}
            onClick={() => run(() => updateReporterManual(r.id, manual), "저장했습니다.")}
          >
            {pending ? "저장 중…" : "저장"}
          </button>
          <button
            type="button"
            className={btnDanger}
            disabled={pending}
            onClick={() => {
              if (!window.confirm(`${r.name} 기자를 명단에서 삭제할까요?\n기사 기록은 남고 기자 연결만 지워집니다.`)) return;
              run(() => deleteReporter(r.id), "삭제했습니다.", onDeleted);
            }}
          >
            삭제
          </button>
        </div>
        <div className="mt-2">
          <NoticeLine notice={notice} />
        </div>
      </div>

      <div className="mt-5">
        <h4 className="mb-2 text-sm font-semibold text-ink">우리 센터 기사 {articles.length}건</h4>
        {articles.length === 0 ? (
          <p className="text-sm text-ink-muted">연결된 기사가 없습니다.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {articles.map((a) => (
              <li key={a.id} className="flex gap-2">
                <span className="shrink-0 text-ink-muted">{a.published_at}</span>
                <a href={a.url} target="_blank" rel="noreferrer" className={linkCls}>
                  {a.title}
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
