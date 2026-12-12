"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { btnDanger } from "@/lib/ui";

// 연결 해제 버튼 — 확인 후 서버 액션. 결과 문구를 바로 아래에 보여 줍니다.
export default function DisconnectButton({
  action,
  label = "연결 해제",
  confirmText,
}: {
  action: () => Promise<{ ok: boolean; message: string }>;
  label?: string;
  confirmText: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button
        type="button"
        className={btnDanger}
        disabled={pending}
        onClick={() => {
          if (!window.confirm(confirmText)) return;
          start(async () => {
            const r = await action();
            setMsg({ ok: r.ok, text: r.message });
            if (r.ok) router.refresh();
          });
        }}
      >
        {pending ? "해제 중…" : label}
      </button>
      {msg && <span className={`text-xs ${msg.ok ? "text-success" : "text-stamp"}`}>{msg.text}</span>}
    </span>
  );
}
