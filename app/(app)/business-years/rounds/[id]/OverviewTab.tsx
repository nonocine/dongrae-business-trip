"use client";

// 회차 상세 > [개요] — 회차 정보 수정 · 삭제(canManage).
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Button from "@/app/components/Button";
import { cardCls } from "@/lib/ui";
import type { Round } from "@/lib/businessRoundOptions";
import { removeRound, saveRound } from "../../roundActions";
import RoundFields, { roundFormOf, roundInputOf, type RoundForm } from "../../RoundForm";
import { MsgLine, clearUnsaved, useDirtyFlag, type Msg } from "../../shared";

const DIRTY_KEY = "round-overview";

export default function OverviewTab({
  round,
  canManage,
  backHref,
  hasData,
}: {
  round: Round;
  canManage: boolean;
  backHref: string;
  hasData: boolean;
}) {
  const router = useRouter();
  const [form, setForm] = useState<RoundForm>(() => roundFormOf(round));
  // 서버 값이 실제로 바뀌었을 때만 입력 칸을 다시 맞춥니다(다른 탭 저장으로 새로 받을 때 입력 중인 값 보호).
  const [seen, setSeen] = useState(round);
  if (seen !== round) {
    setSeen(round);
    if (JSON.stringify(roundFormOf(round)) !== JSON.stringify(roundFormOf(seen))) setForm(roundFormOf(round));
  }
  const [msg, setMsg] = useState<Msg>(null);
  const [saving, startSave] = useTransition();
  const [deleting, startDelete] = useTransition();
  const set = <K extends keyof RoundForm>(k: K, v: RoundForm[K]) => setForm((f) => ({ ...f, [k]: v }));
  const dirty = JSON.stringify(form) !== JSON.stringify(roundFormOf(round));
  useDirtyFlag(DIRTY_KEY, dirty);

  const save = () => {
    setMsg(null);
    startSave(async () => {
      const res = await saveRound(round.id, roundInputOf(form, true));
      if (!res.ok) {
        setMsg({ ok: false, text: res.message });
        return;
      }
      clearUnsaved(DIRTY_KEY);
      setMsg({ ok: true, text: "저장했습니다." });
      router.refresh();
    });
  };

  const remove = () => {
    if (
      !window.confirm(
        `'${round.title}' 회차를 지웁니다.\n일정·명단·출석·사진·만족도 응답이 함께 지워지고, 연결된 결의서·결재 문서는 연결만 풀립니다.\n되돌릴 수 없습니다. 지울까요?`,
      )
    )
      return;
    setMsg(null);
    startDelete(async () => {
      const res = await removeRound(round.id);
      if (!res.ok) {
        setMsg({ ok: false, text: res.message });
        return;
      }
      clearUnsaved();
      router.replace(backHref);
      router.refresh();
    });
  };

  return (
    <div className="space-y-3">
      <section className={cardCls}>
        <RoundFields form={form} set={set} withStatus hasData={hasData} />
      </section>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          {canManage && (
            <Button variant="danger" loading={deleting} onClick={remove}>
              회차 삭제
            </Button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <MsgLine msg={msg} />
          <Button loading={saving} onClick={save} disabled={!dirty || !form.title.trim()}>
            저장
          </Button>
        </div>
      </div>
    </div>
  );
}
