"use client";

// 연차 사용촉진 전자서명 화면(휴대폰 우선) — 통보서 확인 → 미사용 일수 확인 → 손서명 → 서명본 저장
//   → 1차면 사용계획 제출 화면(/profile/hr#leave)으로 이어집니다.
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import InkSignaturePad from "@/app/components/InkSignaturePad";
import { signMyLeaveNotice, type MyLeaveNotice } from "@/app/(app)/leave-notice/[id]/actions";
import { btnPrimary, noticeError, noticeSuccess } from "@/lib/ui";

const fmtDays = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
const kst = (iso: string) =>
  new Date(iso).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" });

export default function LeaveNoticeSign({ notice }: { notice: MyLeaveNotice }) {
  const router = useRouter();
  const [read, setRead] = useState(false);
  const [daysOk, setDaysOk] = useState(false);
  const [sig, setSig] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const planLink = notice.stage === 1 ? "/profile/hr#leave" : null;

  return (
    <div className="mt-1 space-y-4">
      <h2 className="text-xl font-bold text-ink">{notice.title}</h2>

      <div className="rounded-xl border border-navy/30 bg-navy-soft p-4">
        <p className="text-xs text-ink-muted">미사용 연차유급휴가</p>
        <p className="mt-0.5 font-mono text-4xl font-bold text-navy">
          {fmtDays(notice.unusedDays)}
          <span className="ml-1 text-base">일</span>
        </p>
        <p className="mt-1 text-xs text-ink-muted">사용기한 {notice.periodEnd}</p>
        {notice.stage === 2 && notice.designatedDates.length > 0 && (
          <p className="mt-1 text-xs text-ink-body">지정 사용일: {[...notice.designatedDates].sort().join(", ")}</p>
        )}
      </div>

      <article className="whitespace-pre-line rounded-xl border border-line bg-card p-4 text-sm leading-relaxed text-ink-body">
        {notice.body || "(본문 없음)"}
        {"\n\n"}동래구청소년센터장
      </article>

      {notice.signedAt ? (
        <div className="space-y-3">
          <p className={noticeSuccess}>{kst(notice.signedAt)}에 서명했습니다. 서명본은 센터에 보관됩니다.</p>
          {planLink && (
            <Link href={planLink} className={`${btnPrimary} w-full justify-center`}>
              연차 사용계획서 제출하러 가기
            </Link>
          )}
        </div>
      ) : (
        <div className="space-y-3 rounded-xl border border-line bg-card p-4">
          <label className="flex items-start gap-2 text-sm text-ink-body">
            <input type="checkbox" className="mt-1" checked={read} onChange={(e) => setRead(e.target.checked)} />
            위 {notice.stage === 2 ? "통보서" : "촉구서"} 내용을 끝까지 읽었습니다.
          </label>
          <label className="flex items-start gap-2 text-sm text-ink-body">
            <input type="checkbox" className="mt-1" checked={daysOk} onChange={(e) => setDaysOk(e.target.checked)} />
            미사용 연차유급휴가 <b className="mx-0.5">{fmtDays(notice.unusedDays)}일</b>을 확인했습니다.
          </label>
          <div>
            <p className="mb-1 text-xs text-ink-muted">손가락으로 서명해 주세요. 서명하면 수령한 것으로 처리되며 되돌릴 수 없습니다.</p>
            <InkSignaturePad onChange={setSig} />
          </div>
          <button
            type="button"
            disabled={pending || !read || !daysOk || !sig}
            className={`${btnPrimary} w-full justify-center`}
            onClick={() =>
              start(async () => {
                setMsg(null);
                const r = await signMyLeaveNotice(notice.id, { readConfirmed: read, daysConfirmed: daysOk, dataUrl: sig });
                if (!r.ok) return setMsg({ ok: false, text: r.message });
                setMsg({ ok: true, text: "서명했습니다." });
                if (r.next) router.push(r.next);
                else router.refresh();
              })
            }
          >
            {pending ? "서명 중…" : "서명 제출"}
          </button>
          <p className="text-[11px] text-ink-hint">서명 시각·접속 IP·기기 정보가 서명본에 함께 기록됩니다.</p>
        </div>
      )}
      {msg && <p className={msg.ok ? noticeSuccess : noticeError}>{msg.text}</p>}
    </div>
  );
}
