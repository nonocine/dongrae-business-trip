"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setMyMailOption } from "./actions";

// 내 메일 알림·요약 켜기/끄기 — 본인만. 바꾸는 즉시 저장합니다.
const OPTIONS = [
  {
    field: "slack_dm_enabled" as const,
    label: "새 메일이 오면 슬랙 DM 으로 알리기",
    hint: "10분마다 받은편지함에 새로 온 메일의 보낸사람·제목을 내 슬랙 DM 으로 보냅니다(켠 뒤 온 메일부터).",
  },
  {
    field: "ai_summary_enabled" as const,
    label: "AI 요약 쓰기",
    hint: "켜면 메일 본문 아래 [AI 요약] 버튼이 생기고, 슬랙 알림에도 한 줄 요약이 붙습니다. 이때 메일 본문 앞부분이 AI(Claude)에 보내집니다. 요약은 저장하지 않습니다.",
  },
];

export default function MyMailOptions({ slackDm, aiSummary }: { slackDm: boolean; aiSummary: boolean }) {
  const router = useRouter();
  const [vals, setVals] = useState({ slack_dm_enabled: slackDm, ai_summary_enabled: aiSummary });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="space-y-3">
      {OPTIONS.map((o) => (
        <label key={o.field} className="flex items-start gap-3">
          <input
            type="checkbox"
            className="mt-1 h-5 w-5"
            checked={vals[o.field]}
            disabled={pending}
            onChange={(e) => {
              const v = e.target.checked;
              start(async () => {
                const r = await setMyMailOption(o.field, v);
                setMsg({ ok: r.ok, text: r.message });
                if (r.ok) {
                  setVals((p) => ({ ...p, [o.field]: v }));
                  router.refresh();
                }
              });
            }}
          />
          <span>
            <span className="block text-sm font-medium text-ink">{o.label}</span>
            <span className="block text-xs text-ink-muted">{o.hint}</span>
          </span>
        </label>
      ))}
      {msg && <p className={`text-xs ${msg.ok ? "text-success" : "text-stamp"}`}>{msg.text}</p>}
    </div>
  );
}
