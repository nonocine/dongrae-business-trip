"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { takeDownPressArticleFromHomepage } from "@/app/(app)/press-news/homepage/actions";
import { btnDanger, noticeError, noticeSuccess } from "@/lib/ui";

export default function TakeDownButton({ id }: { id: string }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <div className="space-y-2">
      {msg?.ok ? null : (
        <button
          type="button"
          className={btnDanger}
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await takeDownPressArticleFromHomepage(id);
              setMsg(r.ok ? { ok: true, text: `내렸습니다(글 번호 ${r.no}, 비공개). 다시 공개하려면 홈페이지 게시 화면에서 고르세요.` } : { ok: false, text: r.message });
            })
          }
        >
          {pending ? "내리는 중…" : "홈페이지에서 내리기(비공개 전환)"}
        </button>
      )}
      {msg && <p className={msg.ok ? noticeSuccess : noticeError}>{msg.text}</p>}
      {msg?.ok && (
        <Link href="/press-news/homepage" className="text-sm text-navy underline">
          홈페이지 게시 화면으로
        </Link>
      )}
    </div>
  );
}
