"use client";

import { useEffect, useState, useTransition } from "react";
import { cardCls, noticeError, noticeSuccess } from "@/lib/ui";
import Pager, { useUrlPageSlice } from "@/app/components/Pager";
import { fmtKstDateTime } from "@/lib/datetime";
import { SNAPSHOT_KIND_LABEL } from "@/lib/recruitmentDraftHistory";
import {
  listApplicationSnapshotsForAdmin,
  restoreApplicationSnapshotForAdmin,
  type DraftApplicationEntry,
} from "./actions";

// =====================================================================
// 작성 중 지원서 · 작성 이력 (2026-12 긴급 수정)
//   · DraftApplicationsPanel — 접수 전(작성 중) 지원서 목록. 지원자 목록에는 안 나오는 사람들.
//     지원서마다 [작성 이력] → 자동 저장(최근 10개)·불러오기 직전·복구 직전 시점 목록,
//     관장·부장은 [이 시점으로 복구](파일은 지우지 않음, 복구 직전 내용도 이력에 남음).
//   · DraftHistoryCard — 접수된 지원자 상세의 '작성 이력(제출 전)' — 보기만.
// =====================================================================

type SnapshotRow = Awaited<ReturnType<typeof listApplicationSnapshotsForAdmin>>[number];

function SnapshotList({
  slug,
  applicationId,
  canRestore,
}: {
  slug: string;
  applicationId: string;
  canRestore: boolean;
}) {
  const [rows, setRows] = useState<SnapshotRow[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    listApplicationSnapshotsForAdmin(slug, applicationId)
      .then((r) => {
        if (alive) setRows(r);
      })
      .catch((e: unknown) => {
        if (alive) setLoadError(e instanceof Error ? e.message : "작성 이력을 불러오지 못했습니다.");
      });
    return () => {
      alive = false;
    };
  }, [slug, applicationId, tick]);

  function restore(r: SnapshotRow) {
    if (
      !confirm(
        `${fmtKstDateTime(r.created_at)} (${SNAPSHOT_KIND_LABEL[r.kind] ?? r.kind}) 시점으로 복구할까요?\n` +
          "지금 내용은 '복구 직전' 이력으로 남고, 파일은 지우지 않습니다."
      )
    )
      return;
    setMsg(null);
    startTransition(async () => {
      const res = await restoreApplicationSnapshotForAdmin(slug, applicationId, r.id);
      if (res.ok) {
        setMsg({ ok: true, text: "복구했습니다. 지원자가 지원서를 다시 열면 복구된 내용이 보입니다." });
        setTick((t) => t + 1);
      } else {
        setMsg({ ok: false, text: res.message });
      }
    });
  }

  if (loadError) return <p className="mt-2 text-xs text-stamp">{loadError}</p>;
  if (!rows) return <p className="mt-2 text-xs text-ink-hint">불러오는 중…</p>;
  if (rows.length === 0)
    return <p className="mt-2 text-xs text-ink-hint">작성 이력이 없습니다(2026-12 이후 저장부터 남습니다).</p>;
  return (
    <div className="mt-2 space-y-2">
      {msg && <p className={msg.ok ? noticeSuccess : noticeError}>{msg.text}</p>}
      <ol className="space-y-1.5 text-xs">
        {rows.map((r) => (
          <li
            key={r.id}
            className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-1.5 last:border-0"
          >
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-ink-body">
                <span className="font-semibold text-ink">{fmtKstDateTime(r.created_at)}</span>
                <span className="text-ink-muted"> · {SNAPSHOT_KIND_LABEL[r.kind] ?? r.kind}</span>
              </span>
              <span className="text-[11px] text-ink-hint">{r.summary}</span>
            </span>
            {canRestore && (
              <button
                type="button"
                disabled={pending}
                onClick={() => restore(r)}
                className="shrink-0 rounded border border-navy px-2 py-0.5 text-[11px] font-semibold text-navy hover:bg-navy-soft disabled:opacity-60"
              >
                이 시점으로 복구
              </button>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

export function DraftApplicationsPanel({
  slug,
  drafts,
  canRestore,
}: {
  slug: string;
  drafts: DraftApplicationEntry[];
  canRestore: boolean;
}) {
  const [open, setOpen] = useState<string | null>(null);
  // 지원자 목록과 한 화면에 함께 보이므로 페이지 이름은 ?dpage.
  const pg = useUrlPageSlice(drafts, "dpage");
  if (drafts.length === 0) return null;
  return (
    <section className={`${cardCls} mt-5`}>
      <h3 className="text-sm font-semibold text-ink">작성 중 지원서 {drafts.length}건 (접수 전)</h3>
      <p className="mt-1 text-xs text-ink-muted">
        아직 제출하지 않아 지원자 목록에는 없는 지원서입니다. 내용이 사라졌다면 [작성 이력]에서 시점을 골라
        복구할 수 있습니다{canRestore ? "" : "(복구는 관장·부장만)"}.
      </p>
      <ul className="mt-3 divide-y divide-line">
        {pg.rows.map((d) => (
          <li key={d.application_id} className="py-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>
                <span className="font-semibold text-ink">{d.name || "(이름 없음)"}</span>
                <span className="text-xs text-ink-hint">
                  {" "}· 마지막 저장 {d.updated_at ? fmtKstDateTime(d.updated_at) : "—"}
                </span>
              </span>
              <button
                type="button"
                onClick={() => setOpen((v) => (v === d.application_id ? null : d.application_id))}
                aria-expanded={open === d.application_id}
                className="rounded border border-line px-2 py-0.5 text-xs font-semibold text-ink-body hover:bg-surface"
              >
                {open === d.application_id ? "작성 이력 닫기" : "작성 이력"}
              </button>
            </div>
            {open === d.application_id && (
              <SnapshotList slug={slug} applicationId={d.application_id} canRestore={canRestore} />
            )}
          </li>
        ))}
      </ul>
      <Pager total={pg.total} page={pg.page} size={pg.size} param="dpage" ariaLabel="작성 중 지원서 페이지" />
    </section>
  );
}

// 접수된 지원자 상세 — 제출 전 작성 이력(보기만). 접수된 지원서는 복구하지 않습니다.
export function DraftHistoryCard({ slug, applicationId }: { slug: string; applicationId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <section className={cardCls}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-ink">작성 이력(제출 전)</h3>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="rounded border border-line px-2 py-0.5 text-xs font-semibold text-ink-body hover:bg-surface"
        >
          {open ? "닫기" : "보기"}
        </button>
      </div>
      {open && (
        <>
          <p className="mt-1 text-[11px] text-ink-hint">접수된 지원서는 복구하지 않습니다(심사는 제출본 기준).</p>
          <SnapshotList slug={slug} applicationId={applicationId} canRestore={false} />
        </>
      )}
    </section>
  );
}
