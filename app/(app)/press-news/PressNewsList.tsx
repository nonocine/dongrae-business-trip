"use client";

import { Fragment, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Pager, { useListFilter } from "@/app/components/Pager";
import {
  badgeNeutral,
  badgeSuccess,
  badgeWarning,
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
import type { PressNewsArticle, PressNewsData } from "./data";

// 날짜 칸을 비우면 주소에 "all"(제한 없음) — data.ts PRESS_ALL 과 같은 값(서버 모듈이라 값은 따로 둠).
const PRESS_ALL = "all";
// 관장 전용 액션 — 버튼은 canManage 일 때만 그리고, 액션 자체도 isManagerAdmin 으로 다시 막습니다.
import { restoreRejectedArticle } from "@/app/(app)/press/actions";

// 예전 /press 의 '기사' 탭을 옮긴 화면입니다(2026-11).
//   직원: 조회만, 승인된 기사만 받습니다(data.ts 에서 거름) — '확인 대기' 표시·문구도 없습니다.
//   관장(canManage): 확인 대기 표시, 제외한 기사 보기·되돌리기가 더 있습니다.
//   2026-12 페이지 넘김 — 기간·검색어·체크는 주소(?from ?to ?q ?rejected ?grouped)에 남기고
//   서버가 그 페이지만 보내 줍니다(data.ts). 바꾸면 1페이지로. 아래 Pager 로 넘김.

type Notice = { kind: "ok" | "error"; text: string } | null;

const STATUS_LABEL: Record<PressNewsArticle["reporter_status"], string> = {
  found: "",
  name_only: "이름만",
  not_found: "못 찾음",
};

const SOURCE_LABEL: Record<PressNewsArticle["source"], string> = {
  hermes: "헤르메스",
  manual: "직접 입력",
  "collector:naver": "자동 수집(네이버)",
  "collector:google": "자동 수집(구글)",
};

const REVIEW_LABEL: Record<PressNewsArticle["review_status"], string> = {
  auto: "자동 확정",
  approved: "확인 후 승인",
  needs_review: "확인 대기",
  rejected: "제외됨",
};

export default function PressNewsList({ data }: { data: PressNewsData }) {
  const { articles, reporterNames, canManage, filters, total, linkedCount, rejectedCount } = data;
  const { from, to, grouped, showRejected } = filters;
  const router = useRouter();
  const [pending, start] = useTransition();
  const list = useListFilter();
  const [openId, setOpenId] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);

  // 날짜 — 기본값이면 주소에서 빼고, 지우면 "제한 없음"(all).
  const setDate = (key: "from" | "to", v: string, def: string) =>
    list.set({ [key]: v === def ? null : v || PRESS_ALL });

  // 검색어 — 칠 때마다가 아니라 잠깐 멈추면(0.4초) 주소에 반영. 뒤로가기 등으로 주소가 바뀌면 칸도 따라감.
  const [search, setSearch] = useState(filters.q);
  const [seenQ, setSeenQ] = useState(filters.q);
  if (seenQ !== filters.q) {
    setSeenQ(filters.q);
    setSearch(filters.q);
  }
  const setRef = useRef(list.set);
  useEffect(() => {
    setRef.current = list.set;
  });
  useEffect(() => {
    if (search.trim() === filters.q) return;
    const t = window.setTimeout(() => setRef.current({ q: search.trim() || null }), 400);
    return () => window.clearTimeout(t);
  }, [search, filters.q]);

  const restore = (id: string) =>
    start(async () => {
      try {
        const r = await restoreRejectedArticle(id);
        if (r.ok) {
          setNotice({ kind: "ok", text: "확인 필요로 되돌렸습니다. 보도자료 기자 화면에서 승인·제외하세요." });
          router.refresh();
        } else setNotice({ kind: "error", text: r.error });
      } catch (e) {
        setNotice({ kind: "error", text: e instanceof Error ? e.message : "처리하지 못했습니다." });
      }
    });

  // 걸러진 기사는 서버가 이 페이지 몫만 보내 줍니다.
  const inRange = articles;

  // event_group 별 묶음(이 페이지 안에서) — 키 없는 기사는 맨 뒤 한 묶음.
  const groups = useMemo(() => {
    const m = new Map<string, PressNewsArticle[]>();
    for (const a of inRange) {
      const k = a.event_group ?? "";
      m.set(k, [...(m.get(k) ?? []), a]);
    }
    return [...m.entries()].sort(([ka, va], [kb, vb]) =>
      ka === "" ? 1 : kb === "" ? -1 : vb[0].published_at.localeCompare(va[0].published_at),
    );
  }, [inRange]);


  const detail = (a: PressNewsArticle) => {
    const name = a.reporter_id ? reporterNames[a.reporter_id] : null;
    return (
      <dl className="grid grid-cols-[6rem_1fr] gap-x-3 gap-y-1 rounded-lg bg-surface p-3 text-xs">
        <dt className="text-ink-muted">보도일</dt>
        <dd className="text-ink-body">{a.published_at}</dd>
        <dt className="text-ink-muted">언론사</dt>
        <dd className="text-ink-body">{a.outlet}</dd>
        <dt className="text-ink-muted">원문</dt>
        <dd className="break-all">
          <a href={a.url} target="_blank" rel="noreferrer" className={linkCls}>
            {a.url}
          </a>
        </dd>
        <dt className="text-ink-muted">기자</dt>
        <dd className="text-ink-body">{name ?? (STATUS_LABEL[a.reporter_status] || "삭제됨")}</dd>
        <dt className="text-ink-muted">같은 내용 묶음</dt>
        <dd className="text-ink-body">{a.event_group ?? "—"}{a.is_roundup ? " · 묶음기사" : ""}</dd>
        <dt className="text-ink-muted">수집 경로</dt>
        <dd className="text-ink-body">{SOURCE_LABEL[a.source] ?? a.source}</dd>
        <dt className="text-ink-muted">확인 상태</dt>
        <dd className="text-ink-body">
          {REVIEW_LABEL[a.review_status]}
          {a.url_status === "needs_check" ? " · 주소 확인 필요" : ""}
        </dd>
        <dt className="text-ink-muted">홍보 실적</dt>
        <dd className="text-ink-body">
          {a.promotion_id
            ? "사업실적 › 홍보내용에 ‘언론보도’로 연결됨"
            : a.review_status === "needs_review" || a.review_status === "rejected"
              ? "보류 — 관장 확인 전에는 넣지 않습니다"
              : "연결 안 됨"}
        </dd>
      </dl>
    );
  };

  const table = (list: PressNewsArticle[]) => (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] text-sm">
        <thead>
          <tr className={tableHeadCls}>
            <th className="py-2 pr-2">날짜</th>
            <th className="py-2 pr-2">언론사</th>
            <th className="py-2 pr-2">제목</th>
            <th className="py-2 pr-2">기자</th>
            <th className="py-2">실적</th>
          </tr>
        </thead>
        <tbody>
          {list.map((a) => {
            const name = a.reporter_id ? reporterNames[a.reporter_id] : null;
            const open = openId === a.id;
            const toggle = () => setOpenId(open ? null : a.id);
            return (
              <Fragment key={a.id}>
                <tr
                  tabIndex={0}
                  className={`${tableRowCls} ${rowLinkCls} ${open ? "bg-surface" : ""}`}
                  onClick={toggle}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") toggle();
                  }}
                >
                  <td className="whitespace-nowrap py-2 pr-2 text-ink-body">{a.published_at}</td>
                  <td className="py-2 pr-2 text-ink-body">{a.outlet}</td>
                  <td className="py-2 pr-2">
                    <a
                      href={a.url}
                      target="_blank"
                      rel="noreferrer"
                      className={linkCls}
                      onClick={(e) => e.stopPropagation()}
                    >
                      {a.title}
                    </a>
                    {a.is_roundup && <span className={`ml-1 ${badgeWarning}`}>묶음기사</span>}
                    {canManage && a.review_status === "needs_review" && <span className={`ml-1 ${badgeWarning}`}>확인 대기</span>}
                    {a.url_status === "needs_check" && <span className={`ml-1 ${badgeWarning}`}>주소 확인 필요</span>}
                    {a.review_status === "rejected" && (
                      <>
                        <span className={`ml-1 ${badgeNeutral}`}>제외함</span>{" "}
                        {canManage && (
                          <button
                            type="button"
                            className="text-xs text-ink-muted underline"
                            disabled={pending}
                            onClick={(e) => {
                              e.stopPropagation();
                              restore(a.id);
                            }}
                          >
                            되돌리기
                          </button>
                        )}
                      </>
                    )}
                  </td>
                  <td className="py-2 pr-2 text-ink-body">
                    {name ?? <span className="text-ink-hint">{STATUS_LABEL[a.reporter_status] || "삭제됨"}</span>}
                  </td>
                  <td className="py-2">
                    {a.promotion_id ? (
                      <span className={badgeSuccess}>연결됨</span>
                    ) : a.review_status === "needs_review" || a.review_status === "rejected" ? (
                      <span className="text-ink-hint">보류</span>
                    ) : (
                      <span className="text-ink-hint">—</span>
                    )}
                  </td>
                </tr>
                {open && (
                  <tr>
                    <td colSpan={5} className="pb-3 pt-1">
                      {detail(a)}
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  return (
    <section className={`${cardCls} ${list.pending ? "opacity-70" : ""}`} aria-busy={list.pending || undefined}>
      <div className="flex flex-wrap items-end gap-3">
        <label className={labelCls}>
          시작
          <input
            type="date"
            className={inputCls}
            value={from}
            onChange={(e) => setDate("from", e.target.value, filters.defaultFrom)}
          />
        </label>
        <label className={labelCls}>
          끝
          <input
            type="date"
            className={inputCls}
            value={to}
            onChange={(e) => setDate("to", e.target.value, filters.defaultTo)}
          />
        </label>
        <label className={`${labelCls} min-w-[12rem] flex-1`}>
          검색
          <input
            type="text"
            className={inputCls}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="제목·언론사"
          />
        </label>
        <label className="inline-flex h-[38px] cursor-pointer items-center gap-2 rounded-lg border border-line bg-surface px-3 text-sm">
          <input type="checkbox" checked={grouped} onChange={(e) => list.set({ grouped: e.target.checked ? "1" : null }, "push")} className="h-4 w-4 rounded border-line" />
          <span className="text-ink-body">같은 내용끼리 묶어 보기</span>
        </label>
        {canManage && rejectedCount > 0 && (
          <label className="inline-flex h-[38px] cursor-pointer items-center gap-2 rounded-lg border border-line bg-surface px-3 text-sm">
            <input type="checkbox" checked={showRejected} onChange={(e) => list.set({ rejected: e.target.checked ? "1" : null }, "push")} className="h-4 w-4 rounded border-line" />
            <span className="text-ink-body">제외한 기사도 보기 ({rejectedCount})</span>
          </label>
        )}
      </div>
      <p className="mt-3 text-xs text-ink-muted">
        {total.toLocaleString("ko-KR")}건 · 홍보 실적(언론보도) 연결 {linkedCount.toLocaleString("ko-KR")}건.{grouped ? " 같은 내용 묶음은 지금 페이지 안에서 묶습니다." : ""} 묶음기사도 실적에 넣고 ‘[묶음기사]’로 구분합니다. {canManage ? "확인 대기 기사는 승인 전까지 넣지 않습니다. " : ""}줄을 누르면 상세가 열립니다.
      </p>
      {notice && (
        <p className={`mt-2 ${notice.kind === "ok" ? noticeSuccess : noticeError}`}>{notice.text}</p>
      )}

      <div className="mt-3">
        {inRange.length === 0 ? (
          <p className="text-sm text-ink-muted">이 기간에 기사가 없습니다.</p>
        ) : grouped ? (
          <div className="space-y-5">
            {groups.map(([key, list]) => (
              <div key={key || "__none__"}>
                <h4 className="mb-1 text-sm font-semibold text-ink">
                  {key || "묶음 없음"}{" "}
                  <span className="text-xs font-medium text-ink-hint">
                    언론사 {new Set(list.map((a) => a.outlet)).size}곳 · {list.length}건
                  </span>
                </h4>
                {table(list)}
              </div>
            ))}
          </div>
        ) : (
          table(inRange)
        )}
      </div>
      <Pager total={total} page={data.page} size={data.size} ariaLabel="언론보도 목록 페이지" />
    </section>
  );
}
