"use client";

// 연도별 사업 > 상세 > [회차] 탭(?dtab=rounds).
//   회차 목록(번호·제목·기간·기관·방식·실인원·연인원·상태 — 숫자는 v_round_summary) + 새 회차 만들기.
//   한 줄을 누르면 회차 상세(/business-years/rounds/[id])로 갑니다.
//   자료는 열 때 서버 액션으로 읽습니다(예산 탭과 같은 방식).
import Link from "next/link";
import { useCallback, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Button from "@/app/components/Button";
import { badgeNavy, badgeNeutral, badgeSuccess, badgeWarning, btnSecondary, cardCls, rowLinkCls, tableHeadCls, tableRowCls } from "@/lib/ui";
import { labelOf, won } from "@/lib/businessYearOptions";
import { COUNT_MODES, ROUND_STATUSES, periodText, type RoundBrief } from "@/lib/businessRoundOptions";
import { addRound, getRoundBriefs } from "./roundActions";
import RoundFields, { EMPTY_ROUND_FORM, roundInputOf, type RoundForm } from "./RoundForm";
import { MsgLine, useDirtyFlag, type Msg } from "./shared";

export function roundStatusBadge(s: string) {
  if (s === "done" || s === "reported") return badgeSuccess;
  if (s === "confirmed") return badgeNavy;
  if (s === "cancelled") return badgeWarning;
  return badgeNeutral;
}

export default function RoundsTab({ programYearId }: { programYearId: string }) {
  const router = useRouter();
  const [rounds, setRounds] = useState<RoundBrief[] | null>(null);
  const [loadMsg, setLoadMsg] = useState<Msg>(null);
  const [loading, startLoad] = useTransition();
  const [adding, setAdding] = useState(false);

  const reload = useCallback(() => {
    startLoad(async () => {
      const res = await getRoundBriefs(programYearId);
      if (!res.ok) {
        setLoadMsg({ ok: false, text: res.message });
        return;
      }
      setLoadMsg(null);
      setRounds(res.rounds);
    });
  }, [programYearId]);

  useEffect(() => {
    reload();
  }, [reload]);

  const open = (id: string) => router.push(`/business-years/rounds/${id}`);

  if (!rounds) {
    return (
      <div className="space-y-2">
        {loading && <p className="text-sm text-ink-muted">회차를 불러오는 중…</p>}
        <MsgLine msg={loadMsg} />
        {loadMsg && (
          <button type="button" className={btnSecondary} onClick={reload}>
            다시 불러오기
          </button>
        )}
      </div>
    );
  }

  const totalReal = rounds.reduce((a, r) => a + r.real_people, 0);
  const totalAtt = rounds.reduce((a, r) => a + r.total_attendance, 0);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-ink-muted">
          회차 {rounds.length}개 · 실인원 {won(totalReal)}명 · 연인원 {won(totalAtt)}명
        </p>
        <Button onClick={() => setAdding((v) => !v)} variant={adding ? "secondary" : "primary"}>
          {adding ? "닫기" : "+ 새 회차"}
        </Button>
      </div>

      {adding && <AddRound programYearId={programYearId} onDone={(id) => open(id)} />}

      {rounds.length === 0 ? (
        <p className={`${cardCls} text-center text-sm text-ink-muted`}>
          아직 회차가 없습니다. 학교·기관별로 한 번 운영할 때마다 회차를 하나씩 만듭니다.
        </p>
      ) : (
        <section className="rounded-xl border border-line bg-card shadow-sm">
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-sm">
              <thead>
                <tr className={tableHeadCls}>
                  <th className="px-3 py-2 text-right">번호</th>
                  <th className="px-2 py-2 text-left">제목</th>
                  <th className="px-2 py-2 text-left">기간</th>
                  <th className="px-2 py-2 text-left">기관</th>
                  <th className="px-2 py-2 text-left">방식</th>
                  <th className="px-2 py-2 text-right">일정</th>
                  <th className="px-2 py-2 text-right">실인원</th>
                  <th className="px-2 py-2 text-right">연인원</th>
                  <th className="px-3 py-2 text-left">상태</th>
                </tr>
              </thead>
              <tbody>
                {rounds.map((r) => (
                  <tr key={r.id} className={`${tableRowCls} ${rowLinkCls}`} onClick={() => open(r.id)}>
                    <td className="px-3 py-2 text-right tabular-nums text-ink-muted">{r.round_no ?? ""}</td>
                    <td className="px-2 py-2">
                      <Link href={`/business-years/rounds/${r.id}`} className="font-medium text-ink hover:underline" onClick={(e) => e.stopPropagation()}>
                        {r.title}
                      </Link>
                    </td>
                    <td className="px-2 py-2 tabular-nums text-ink-body">{periodText(r.start_date, r.end_date)}</td>
                    <td className="px-2 py-2 text-ink-body">{r.partner_name ?? ""}</td>
                    <td className="px-2 py-2 text-ink-body">{labelOf(COUNT_MODES, r.count_mode)}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{r.session_count}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{won(r.real_people)}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{won(r.total_attendance)}</td>
                    <td className="px-3 py-2">
                      <span className={roundStatusBadge(r.status)}>{labelOf(ROUND_STATUSES, r.status)}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="divide-y divide-rule md:hidden">
            {rounds.map((r) => (
              <li key={r.id}>
                <Link href={`/business-years/rounds/${r.id}`} className={`block px-4 py-3 ${rowLinkCls}`}>
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-medium text-ink">
                      {r.round_no ? `${r.round_no}. ` : ""}
                      {r.title}
                    </span>
                    <span className={roundStatusBadge(r.status)}>{labelOf(ROUND_STATUSES, r.status)}</span>
                  </div>
                  <p className="mt-1 text-xs text-ink-muted">
                    {[periodText(r.start_date, r.end_date), r.partner_name, labelOf(COUNT_MODES, r.count_mode)].filter(Boolean).join(" · ")}
                  </p>
                  <p className="mt-0.5 text-xs text-ink-muted">
                    일정 {r.session_count} · 실인원 {won(r.real_people)}명 · 연인원 {won(r.total_attendance)}명
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

const DIRTY_KEY = "round-add";

function AddRound({ programYearId, onDone }: { programYearId: string; onDone: (id: string) => void }) {
  const [form, setForm] = useState<RoundForm>(EMPTY_ROUND_FORM);
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  const set = <K extends keyof RoundForm>(k: K, v: RoundForm[K]) => setForm((f) => ({ ...f, [k]: v }));
  useDirtyFlag(DIRTY_KEY, JSON.stringify(form) !== JSON.stringify(EMPTY_ROUND_FORM));

  const submit = () => {
    setMsg(null);
    start(async () => {
      const res = await addRound(programYearId, roundInputOf(form, false));
      if (!res.ok) {
        setMsg({ ok: false, text: res.message });
        return;
      }
      setForm(EMPTY_ROUND_FORM);
      onDone(res.id);
    });
  };

  return (
    <section className={cardCls} aria-label="새 회차">
      <h3 className="mb-3 text-sm font-semibold text-ink">새 회차 만들기</h3>
      <RoundFields form={form} set={set} withStatus={false} />
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button loading={pending} onClick={submit} disabled={!form.title.trim()}>
          만들고 상세 열기
        </Button>
        <MsgLine msg={msg} />
      </div>
    </section>
  );
}
