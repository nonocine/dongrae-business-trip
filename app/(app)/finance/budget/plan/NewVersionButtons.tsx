"use client";

import { useTransition, useState } from "react";
import { useRouter } from "next/navigation";
import type { OrgUnit } from "@/lib/financeBudget.shared";
import { btnPrimary, noticeError } from "@/lib/ui";
import { createVersionAction } from "../actions";

export default function NewVersionButtons({ year, org, canOriginal, canSupp }: { year: number; org: OrgUnit; canOriginal: boolean; canSupp: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const make = (kind: "original" | "supplementary") =>
    start(async () => {
      const r = await createVersionAction(year, org, kind);
      if (!r.ok) return setErr(r.message);
      router.push(`/finance/budget/plan/${r.id}`);
    });
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex gap-2">
        {canOriginal && (
          <button type="button" className={btnPrimary} disabled={pending} onClick={() => make("original")}>
            ＋ 본예산 만들기
          </button>
        )}
        {canSupp && (
          <button type="button" className={btnPrimary} disabled={pending} onClick={() => make("supplementary")}>
            ＋ 추경 만들기
          </button>
        )}
      </div>
      {err && <p className={noticeError}>{err}</p>}
    </div>
  );
}
