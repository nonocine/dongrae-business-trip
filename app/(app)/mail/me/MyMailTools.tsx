"use client";

// 내 메일 본문 아래 버튼 — AI 요약(켰을 때만) · 공용 업무로 넘기기(담당자·메모).
import Link from "next/link";
import { useState, useTransition } from "react";
import { btnPrimary, btnSecondary, inputCls, labelCls, noticeError, noticeSuccess } from "@/lib/ui";
import { forwardMine, summarizeMine } from "./actions";

export default function MyMailTools({ id, aiEnabled, staff }: { id: string; aiEnabled: boolean; staff: string[] }) {
  const [summary, setSummary] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [assignee, setAssignee] = useState("");
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string; mailId?: string } | null>(null);
  const [pending, start] = useTransition();

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {aiEnabled && (
          <button
            type="button"
            className={btnSecondary}
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await summarizeMine(id);
                if (r.ok) setSummary(r.summary);
                else setMsg({ ok: false, text: r.message });
              })
            }
          >
            ✨ AI 요약
          </button>
        )}
        <button type="button" className={btnSecondary} onClick={() => setOpen((v) => !v)} disabled={pending}>
          📤 공용 업무로 넘기기
        </button>
      </div>
      {summary && <p className="rounded-lg bg-navy-soft px-3 py-2 text-sm text-ink-body">요약: {summary}</p>}

      {open && (
        <form
          className="space-y-2 rounded-xl border border-line p-3"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const r = await forwardMine(id, assignee, note);
              if (r.ok) {
                setMsg({ ok: true, text: "공용 메일함에 넣었습니다.", mailId: r.mailId });
                setOpen(false);
              } else setMsg({ ok: false, text: r.message, mailId: r.mailId });
            });
          }}
        >
          <p className="text-xs text-ink-muted">
            이 메일 한 통(본문·첨부)을 공용 메일함에 복사합니다. 내 받은편지함의 다른 메일은 넘어가지 않습니다. 공용 메일함에는 “개인→공용” 배지로 보이고, 답장은 공용 구글 계정(mail@onnainna.kr)에서 나갑니다.
          </p>
          <label className={labelCls}>
            담당자(비우면 AI 추천)
            <select className={inputCls} value={assignee} onChange={(e) => setAssignee(e.target.value)}>
              <option value="">— 지정 안 함 —</option>
              {staff.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label className={labelCls}>
            메모(선택)
            <textarea className={inputCls} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <div className="flex gap-2">
            <button type="submit" className={btnPrimary} disabled={pending}>
              {pending ? "넘기는 중…" : "넘기기"}
            </button>
            <button type="button" className={btnSecondary} onClick={() => setOpen(false)} disabled={pending}>
              취소
            </button>
          </div>
        </form>
      )}
      {msg && (
        <p className={msg.ok ? noticeSuccess : noticeError}>
          {msg.text}{" "}
          {msg.mailId && (
            <Link href="/mail" className="font-semibold underline">
              공용 메일함 열기
            </Link>
          )}
        </p>
      )}
    </div>
  );
}
