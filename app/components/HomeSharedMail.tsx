import Link from "next/link";
import { fmtKstDateTime } from "@/lib/datetime";
import { mailMineHref, mailSourceLabel, mailUnassignedHref, MAIL_TODO_RECENT_DAYS, type MailSource } from "@/lib/mail";
import { getMailTodoCounts, listRecentSharedMail } from "@/lib/mailTodo";
import { cardCls } from "@/lib/ui";

// 첫 화면 '공용 메일' 카드 — 공용 메일함을 볼 수 있는 사람에게만(resolveMailAccess).
//   * 숫자 두 개(둘 다 받은 지 최근 30일): 내게 배정·미처리 / 담당자 미지정 — 소통·홍보 문 배지와 같은 계산(lib/mailTodo).
//     숫자를 누르면 그 조건으로 걸러진 공용 메일함으로.
//   * 최근 5통 — 출처 배지(네이버/구글/개인→공용) · 보낸 사람 · 제목 · 시간. 누르면 /mail.
//   <Suspense> 안에서 따로 그려 첫 화면을 늦추지 않습니다.
export function HomeSharedMailSkeleton() {
  return (
    <section className={cardCls}>
      <h3 className="text-sm font-bold tracking-wide text-navy">공용 메일</h3>
      <div className="mt-3 space-y-2">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-4 animate-pulse rounded bg-surface" />
        ))}
      </div>
    </section>
  );
}

const SOURCE_BADGE: Record<MailSource, string> = {
  naver_pop: "bg-success-soft text-success",
  gmail_shared: "bg-brand-blue-soft text-brand-blue",
  gmail_personal_forward: "bg-navy-soft text-navy",
};

export default async function HomeSharedMail() {
  const [counts, recent] = await Promise.all([getMailTodoCounts(), listRecentSharedMail(5)]).catch(() => [null, null] as const);
  if (!counts || !recent) return null;

  const stat = (href: string, label: string, n: number) => (
    <Link
      href={href}
      className="flex-1 rounded-xl border border-line bg-surface px-3 py-2 transition hover:border-navy hover:bg-navy-soft/40"
    >
      <span className="block text-[11px] text-ink-muted">{label}</span>
      <span className={`block text-xl font-bold ${n > 0 ? "text-stamp" : "text-ink-muted"}`}>{n}</span>
    </Link>
  );

  return (
    <section className={cardCls}>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-sm font-bold tracking-wide text-navy">공용 메일</h3>
        <Link href="/mail" className="text-xs text-ink-muted hover:underline">
          전체 보기 →
        </Link>
      </div>
      <div className="mb-2 flex gap-2">
        {stat(mailMineHref(counts.me), `내게 배정·미처리(${MAIL_TODO_RECENT_DAYS}일)`, counts.mine)}
        {stat(mailUnassignedHref(), `담당자 미지정(${MAIL_TODO_RECENT_DAYS}일)`, counts.unassigned)}
      </div>
      {recent.length === 0 ? (
        <p className="py-3 text-sm text-ink-hint">받은 메일이 없습니다.</p>
      ) : (
        <ul className="divide-y divide-line">
          {recent.map((m) => (
            <li key={m.id}>
              <Link href="/mail" className="flex items-center gap-2 py-2 text-sm hover:bg-surface">
                <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${SOURCE_BADGE[m.source]}`}>
                  {mailSourceLabel(m)}
                </span>
                <span className={`w-20 shrink-0 truncate ${m.unopened ? "font-bold text-ink" : "text-ink-body"}`}>{m.from || "(보낸사람 없음)"}</span>
                <span className={`min-w-0 flex-1 truncate ${m.unopened ? "font-semibold text-ink" : "text-ink-body"}`}>{m.subject || "(제목 없음)"}</span>
                <span className="shrink-0 text-xs text-ink-muted">{m.received_at ? fmtKstDateTime(m.received_at, { year: false }) : ""}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
