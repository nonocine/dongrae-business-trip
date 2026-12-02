"use client";

// =====================================================================
// 언론보도 › 홈페이지 게시(M0) — 게시 대기 / 게시됨.
//   * 게시 대기: 단독 기사는 기본 체크, 묶음기사·내린 글은 체크 해제(골라서 올릴 수 있음),
//     검토 필요·주소 확인은 올릴 수 없음(보도자료 기자 화면에서 먼저 정리).
//   * [선택한 n건 홈페이지에 공개] → 확인 창(건수·가장 오래된/최근 보도일) → 보도일 오래된 순으로
//     1건씩 서버 액션 호출, 진행 상황 표시, 실패는 건너뛰고 끝에 요약.
//   * 운영(live) 키가 아닌 환경에서는 공개 버튼을 막습니다.
// =====================================================================

import Link from "next/link";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Pager, { useUrlPageSlice } from "@/app/components/Pager";
import {
  badgeDanger,
  badgeNavy,
  badgeNeutral,
  badgeSuccess,
  badgeWarning,
  btnPrimary,
  btnSecondary,
  cardCls,
  noticeError,
  noticeSuccess,
  noticeWarning,
} from "@/lib/ui";
import type { HomepageBoard, HomepageWaitKind, HomepageWaitRow } from "@/app/(app)/press-news/homepage/data";
import {
  publishPressArticleToHomepage,
  refreshPressHomepage,
  refreshPressHomepagePost,
  takeDownPressArticleFromHomepage,
} from "@/app/(app)/press-news/homepage/actions";
import SummaryPreview from "@/app/(app)/press-news/homepage/SummaryPreview";

const KIND_LABEL: Record<HomepageWaitKind, string> = {
  single: "단독 기사",
  roundup: "묶음기사",
  needs_review: "검토 필요",
  url_check: "주소 확인",
};
const KIND_BADGE: Record<HomepageWaitKind, string> = {
  single: badgeSuccess,
  roundup: badgeNavy,
  needs_review: badgeWarning,
  url_check: badgeWarning,
};
const canPick = (r: HomepageWaitRow) => r.kind === "single" || r.kind === "roundup";
const defaultPicked = (r: HomepageWaitRow) => r.kind === "single" && !r.takenDown;
const dot = (ymd: string) => ymd.slice(0, 10).replace(/-/g, ".");

function kst(iso: string | null): string {
  if (!iso) return "-";
  return new Date(iso).toLocaleString("ko-KR", {
    timeZone: "Asia/Seoul",
    year: "2-digit",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

type RunState = {
  total: number;
  done: number;
  current: string | null;
  ok: number;
  failed: { title: string; message: string }[];
  finished: boolean;
};

export default function HomepagePublishBoard({ board }: { board: HomepageBoard }) {
  const router = useRouter();
  const [picked, setPicked] = useState<Set<string>>(() => new Set(board.waiting.filter(defaultPicked).map((r) => r.id)));
  const [run, setRun] = useState<RunState | null>(null);
  const [downMsg, setDownMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [downBusy, setDownBusy] = useState<string | null>(null);
  const [refreshBusy, setRefreshBusy] = useState<string | null>(null);
  const live = board.scope === "live";
  const busy = !!run && !run.finished;

  const counts = useMemo(() => {
    const c: Record<HomepageWaitKind, number> = { single: 0, roundup: 0, needs_review: 0, url_check: 0 };
    for (const r of board.waiting) c[r.kind]++;
    return c;
  }, [board.waiting]);

  const waitPg = useUrlPageSlice(board.waiting);
  const postPg = useUrlPageSlice(board.posted, "ppage");

  // 고른 기사 — 보도일 오래된 순(board.waiting 이 이미 그 순서).
  const selected = useMemo(() => board.waiting.filter((r) => picked.has(r.id) && canPick(r)), [board.waiting, picked]);

  function toggle(id: string) {
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  async function publishSelected() {
    if (!selected.length || busy) return;
    const first = selected[0].publishedAt;
    const last = selected[selected.length - 1].publishedAt;
    const roundups = selected.filter((r) => r.kind === "roundup").length;
    if (
      !window.confirm(
        `선택한 ${selected.length}건을 홈페이지 보도자료에 공개로 올립니다.\n` +
          `보도일 ${dot(first)} ~ ${dot(last)} (오래된 것부터 차례로)` +
          (roundups ? `\n묶음기사 ${roundups}건 포함` : "") +
          "\n\n진행할까요?",
      )
    )
      return;
    const state: RunState = { total: selected.length, done: 0, current: null, ok: 0, failed: [], finished: false };
    setRun({ ...state });
    for (const r of selected) {
      state.current = r.title;
      setRun({ ...state });
      let res: Awaited<ReturnType<typeof publishPressArticleToHomepage>>;
      try {
        res = await publishPressArticleToHomepage(r.id, { allowRoundup: r.kind === "roundup" });
      } catch (e) {
        res = { ok: false, message: e instanceof Error ? e.message : "요청 실패" };
      }
      if (res.ok) state.ok++;
      else state.failed.push({ title: r.title, message: res.message });
      state.done++;
      setRun({ ...state });
    }
    state.current = null;
    state.finished = true;
    setRun({ ...state });
    await refreshPressHomepage();
    setPicked(new Set());
    router.refresh();
  }

  async function refreshPost(id: string, no: number | null, title: string) {
    if (
      !window.confirm(
        `홈페이지 글 ${no ?? ""}번을 지금 규칙으로 갱신합니다.\n` +
          `제목: ${title}\n본문: 보도일 줄 + 기사 원문을 읽어 새로 만든 요약\n대표 이미지: 긴 쪽 640px로 줄여 교체\n\n같은 글 번호에서 바뀝니다(공개 상태 유지). 진행할까요?`,
      )
    )
      return;
    setRefreshBusy(id);
    setDownMsg(null);
    let r: Awaited<ReturnType<typeof refreshPressHomepagePost>>;
    try {
      r = await refreshPressHomepagePost(id);
    } catch (e) {
      r = { ok: false, message: e instanceof Error ? e.message : "요청 실패" };
    }
    setRefreshBusy(null);
    if (r.ok) {
      const notes = [r.summaryNote ? `요약 대신 제목 1문장: ${r.summaryNote}` : null, r.imageNote ? `이미지는 그대로: ${r.imageNote}` : null]
        .filter(Boolean)
        .join(" / ");
      setDownMsg({ ok: !notes, text: `글 ${r.no}번을 갱신했습니다.${notes ? ` (${notes})` : ""}` });
    } else {
      setDownMsg({ ok: false, text: r.message });
    }
    router.refresh();
  }

  async function takeDown(id: string, title: string) {
    if (!window.confirm(`"${title}"\n홈페이지에서 내립니다(비공개로 전환 — 글 번호는 남고 다시 공개할 수 있습니다).`)) return;
    setDownBusy(id);
    setDownMsg(null);
    const r = await takeDownPressArticleFromHomepage(id);
    setDownBusy(null);
    setDownMsg(r.ok ? { ok: true, text: `내렸습니다(글 번호 ${r.no}, 비공개).` } : { ok: false, text: r.message });
    router.refresh();
  }

  return (
    <div className="space-y-4">
      {!board.scope ? (
        <p className={noticeError}>홈페이지 게시 키가 설정되지 않았습니다. 관장에게 알려 주세요.</p>
      ) : !live ? (
        <p className={noticeWarning}>이 환경은 테스트 키입니다 — 공개 게시는 운영(Production)에서만 할 수 있습니다.</p>
      ) : null}
      <p className="text-xs text-ink-muted">
        자동 공개: 평일 아침 8시 수집 뒤, 보도일 {board.autoSince ? <b>{dot(board.autoSince)}</b> : "(기준일 미설정 — 꺼짐)"} 이후의
        단독 기사를 한 번에 최대 10건 공개하고 관장님께 슬랙으로 알려 드립니다. 묶음기사·검토 필요·주소 확인 기사와 그 전에 쌓인
        기사는 여기서 골라 올립니다. 제목 앞에 [언론사]를 붙이고, 본문은 &ldquo;언론사 보도일 보도&rdquo; 줄(홈페이지 목록 날짜는
        올린 날이라) 뒤에 기사 원문을 읽어 새로 쓴 요약 2~3문장을 넣습니다. 원문 링크는 홈페이지가 본문 아래에 붙이고, 대표
        사진은 긴 쪽 640px로 줄여 올립니다.
      </p>

      {/* 게시 대기 */}
      <section className={cardCls}>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-ink">
              게시 대기 <span className="text-sm font-normal text-ink-muted">{board.waiting.length}건</span>
            </h3>
            <p className="text-xs text-ink-muted">
              단독 {counts.single} · 묶음기사 {counts.roundup} · 검토 필요 {counts.needs_review} · 주소 확인 {counts.url_check}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={btnSecondary}
              disabled={busy}
              onClick={() => setPicked(new Set(board.waiting.filter(defaultPicked).map((r) => r.id)))}
            >
              단독 기사 전부 선택
            </button>
            <button type="button" className={btnSecondary} disabled={busy} onClick={() => setPicked(new Set())}>
              선택 해제
            </button>
            <button type="button" className={btnPrimary} disabled={!live || busy || selected.length === 0} onClick={publishSelected}>
              선택한 {selected.length}건 홈페이지에 공개
            </button>
          </div>
        </div>

        {run && (
          <div className={`mb-3 ${run.finished ? (run.failed.length ? noticeWarning : noticeSuccess) : noticeWarning}`} aria-live="polite">
            {run.finished ? (
              <>
                <p className="font-semibold">
                  끝났습니다 — {run.ok}건 공개{run.failed.length ? `, 실패 ${run.failed.length}건(건너뜀)` : ""}.
                </p>
                {run.failed.length > 0 && (
                  <ul className="mt-1 list-disc pl-5 text-xs">
                    {run.failed.map((f, i) => (
                      <li key={i}>
                        {f.title} — {f.message}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            ) : (
              <>
                <p className="font-semibold">
                  올리는 중… {run.done} / {run.total}
                  {run.failed.length ? ` (실패 ${run.failed.length})` : ""}
                </p>
                {run.current && <p className="truncate text-xs">{run.current}</p>}
                <div className="mt-1 h-1.5 overflow-hidden rounded bg-line">
                  <div className="h-full bg-navy transition-all" style={{ width: `${(run.done / Math.max(1, run.total)) * 100}%` }} />
                </div>
              </>
            )}
          </div>
        )}

        {board.waiting.length === 0 ? (
          <p className="py-6 text-center text-sm text-ink-hint">올릴 기사가 없습니다.</p>
        ) : (
          <ul className="divide-y divide-line/70">
            {waitPg.rows.map((r) => (
              <li key={r.id} className="flex items-start gap-2 py-2">
                <input
                  type="checkbox"
                  className="mt-1 h-4 w-4 shrink-0"
                  checked={picked.has(r.id) && canPick(r)}
                  disabled={!canPick(r) || busy}
                  onChange={() => toggle(r.id)}
                  aria-label={`${r.title} 선택`}
                />
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="font-mono text-ink-muted">{dot(r.publishedAt)}</span>
                    <span className="text-ink-muted">{r.outlet}</span>
                    <span className={KIND_BADGE[r.kind]}>{KIND_LABEL[r.kind]}</span>
                    {r.testRecord && <span className={badgeNeutral}>시험 게시 기록 있음</span>}
                    {r.takenDown && <span className={badgeNeutral}>내린 글</span>}
                    {r.attempts > 0 && <span className={badgeDanger}>실패 {r.attempts}회</span>}
                  </p>
                  <a href={r.url} target="_blank" rel="noopener noreferrer" className="block truncate text-sm font-medium text-ink hover:underline">
                    {r.title}
                  </a>
                  {canPick(r) && (
                    <SummaryPreview
                      id={r.id}
                      previewTitle={r.previewTitle}
                      reportedLine={r.reportedLine}
                      summary={r.summary}
                      disabled={busy}
                    />
                  )}
                  {!canPick(r) && (
                    <p className="text-[11px] text-ink-hint">
                      <Link href="/press" className="underline">
                        보도자료 기자
                      </Link>{" "}
                      화면에서 {r.kind === "needs_review" ? "승인" : "주소 고치기"} 뒤 올릴 수 있습니다.
                    </p>
                  )}
                  {r.error && <p className="text-[11px] text-stamp">{r.error}</p>}
                </div>
              </li>
            ))}
          </ul>
        )}
        <Pager total={waitPg.total} page={waitPg.page} size={waitPg.size} ariaLabel="게시 대기 목록 페이지" className="mt-3" />
      </section>

      {/* 게시됨 */}
      <section className={cardCls}>
        <h3 className="mb-2 text-base font-bold text-ink">
          게시됨 <span className="text-sm font-normal text-ink-muted">{board.posted.length}건</span>
        </h3>
        {downMsg && <p className={`mb-2 ${downMsg.ok ? noticeSuccess : noticeError}`}>{downMsg.text}</p>}
        {board.posted.length === 0 ? (
          <p className="py-6 text-center text-sm text-ink-hint">홈페이지에 공개된 기사가 없습니다.</p>
        ) : (
          <ul className="divide-y divide-line/70">
            {postPg.rows.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2 py-2">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-1.5 text-xs text-ink-muted">
                    <span className={badgeNavy}>글 {p.no ?? "-"}</span>
                    <span>게시 {kst(p.postedAt)}</span>
                    <span>· 보도 {dot(p.publishedAt)} {p.outlet}</span>
                  </p>
                  <p className="truncate text-sm font-medium text-ink">{p.title}</p>
                  {p.previewTitle !== p.title && <p className="truncate text-[11px] text-ink-hint">갱신하면 제목: {p.previewTitle}</p>}
                  {p.note && <p className="text-[11px] text-ink-hint">{p.note}</p>}
                </div>
                <div className="flex shrink-0 gap-1.5">
                  {p.homepageUrl && (
                    <a href={p.homepageUrl} target="_blank" rel="noopener noreferrer" className={btnSecondary}>
                      홈페이지에서 보기
                    </a>
                  )}
                  <button
                    type="button"
                    className={btnSecondary}
                    disabled={!board.scope || refreshBusy !== null || downBusy === p.id}
                    onClick={() => refreshPost(p.id, p.no, p.previewTitle)}
                  >
                    {refreshBusy === p.id ? "갱신 중…" : "제목·본문 다시 만들어 갱신"}
                  </button>
                  <button type="button" className={btnSecondary} disabled={!live || downBusy === p.id} onClick={() => takeDown(p.id, p.title)}>
                    {downBusy === p.id ? "내리는 중…" : "내리기"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <Pager total={postPg.total} page={postPg.page} size={postPg.size} ariaLabel="게시됨 목록 페이지" className="mt-3" param="ppage" />
      </section>
    </div>
  );
}
