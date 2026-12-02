"use client";

// 게시 대기 행의 홈페이지 미리보기 — 올라갈 제목([언론사] 포함)과 본문(보도일 줄 + 요약).
//   [요약 고치기] → homepage_summary 저장, [요약 다시 만들기] → 원문을 읽어 Haiku 로 새로 만듦.
//   요약이 아직 없으면 공개할 때 자동으로 만듭니다(기사당 1회 저장).

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  regeneratePressHomepageSummary,
  savePressHomepageSummary,
} from "@/app/(app)/press-news/homepage/actions";

const smallBase =
  "inline-flex h-7 items-center rounded-md px-2 text-xs transition active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy disabled:pointer-events-none disabled:opacity-60";
const smallBtn = `${smallBase} border border-line bg-card font-medium text-ink-body hover:bg-surface`;
const smallPrimary = `${smallBase} bg-navy font-semibold text-white hover:bg-navy-strong`;

export default function SummaryPreview({
  id,
  previewTitle,
  reportedLine,
  summary,
  disabled,
}: {
  id: string;
  previewTitle: string;
  reportedLine: string;
  summary: string | null;
  disabled?: boolean;
}) {
  const router = useRouter();
  const [text, setText] = useState<string | null>(summary);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(summary ?? "");
  const [busy, setBusy] = useState<"save" | "regen" | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function save() {
    setBusy("save");
    setMsg(null);
    const r = await savePressHomepageSummary(id, draft);
    setBusy(null);
    if (!r.ok) return setMsg({ ok: false, text: r.message });
    setText(draft.trim() || null);
    setEditing(false);
    setMsg({ ok: true, text: "요약을 저장했습니다." });
    router.refresh();
  }

  async function regenerate() {
    if (text && !window.confirm("기사 원문을 다시 읽어 요약을 새로 만듭니다. 지금 요약은 바뀝니다. 진행할까요?")) return;
    setBusy("regen");
    setMsg(null);
    let r: Awaited<ReturnType<typeof regeneratePressHomepageSummary>>;
    try {
      r = await regeneratePressHomepageSummary(id);
    } catch (e) {
      r = { ok: false, message: e instanceof Error ? e.message : "요청 실패" };
    }
    setBusy(null);
    if (!r.ok) return setMsg({ ok: false, text: r.message });
    if (r.generated) {
      setText(r.text);
      setDraft(r.text);
      setMsg({ ok: true, text: "요약을 새로 만들었습니다." });
    } else {
      // 제목 1문장(실패 대비)은 저장하지 않음 — 보여 주기만.
      setMsg({ ok: false, text: `${r.note ?? "요약을 만들지 못했습니다."} (예시: ${r.text})` });
    }
    router.refresh();
  }

  return (
    <div className="mt-1 rounded border border-line/70 bg-surface px-2 py-1.5 text-xs">
      <p className="font-semibold text-ink">{previewTitle}</p>
      <p className="mt-0.5 text-ink-muted">{reportedLine}</p>
      {editing ? (
        <div className="mt-1 space-y-1">
          <textarea
            className="w-full rounded border border-line px-2 py-1 text-xs text-ink"
            rows={4}
            maxLength={1000}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            aria-label="홈페이지 요약"
          />
          <p className="text-[11px] text-ink-hint">
            {draft.trim().length}자 · 2~3문장, 240자 안팎 · 기사 문장을 그대로 옮기지 말고 새 문장으로. 비우고 저장하면 공개할 때 다시 만듭니다.
          </p>
          <div className="flex gap-1.5">
            <button type="button" className={smallPrimary} disabled={busy !== null} onClick={save}>
              {busy === "save" ? "저장 중…" : "저장"}
            </button>
            <button
              type="button"
              className={smallBtn}
              disabled={busy !== null}
              onClick={() => {
                setEditing(false);
                setDraft(text ?? "");
              }}
            >
              취소
            </button>
          </div>
        </div>
      ) : (
        <p className="mt-0.5 whitespace-pre-line text-ink-body">
          {text ?? <span className="text-ink-hint">(요약 아직 없음 — 공개할 때 기사 원문을 읽어 자동으로 만듭니다)</span>}
        </p>
      )}
      {!editing && (
        <div className="mt-1 flex flex-wrap gap-1.5">
          <button
            type="button"
            className={smallBtn}
            disabled={disabled || busy !== null}
            onClick={() => {
              setDraft(text ?? "");
              setEditing(true);
            }}
          >
            요약 고치기
          </button>
          <button type="button" className={smallBtn} disabled={disabled || busy !== null} onClick={regenerate}>
            {busy === "regen" ? "만드는 중…" : text ? "요약 다시 만들기" : "요약 미리 만들기"}
          </button>
        </div>
      )}
      {msg && <p className={`mt-1 text-[11px] ${msg.ok ? "text-navy" : "text-stamp"}`}>{msg.text}</p>}
    </div>
  );
}
