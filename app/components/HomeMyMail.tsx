import type { ReactNode } from "react";
import Link from "next/link";
import { fmtKstDateTime } from "@/lib/datetime";
import { GmailAuthError } from "@/lib/gmailApi";
import { listMyInbox, myMailAccount, myUnreadCount } from "@/lib/personalMail";
import { cardCls } from "@/lib/ui";

// 첫 화면 '내 메일' 카드 — 본인 구글 받은편지함 안 읽은 수 + 최근 5통.
//   그때그때 구글에서 읽습니다(60초 메모리 캐시, DB 저장 없음). <Suspense> 안에서 따로 그려 첫 화면을 늦추지 않습니다.
//   구글 로그인이 아니거나 직원 계정이 아니면 카드를 그리지 않습니다. 연결 전이면 '메일 연결하기' 안내.
export function HomeMyMailSkeleton() {
  return (
    <section className={cardCls}>
      <h3 className="text-sm font-bold tracking-wide text-navy">내 메일</h3>
      <div className="mt-3 space-y-2">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-4 animate-pulse rounded bg-surface" />
        ))}
      </div>
    </section>
  );
}

export default async function HomeMyMail() {
  let st: Awaited<ReturnType<typeof myMailAccount>>;
  try {
    st = await myMailAccount();
  } catch {
    return null;
  }
  if (st.kind === "login" || st.kind === "no_staff") return null;

  const head = (extra?: ReactNode) => (
    <div className="mb-2 flex items-center justify-between">
      <h3 className="text-sm font-bold tracking-wide text-navy">내 메일 {extra}</h3>
      <Link href="/mail/me" className="text-xs text-ink-muted hover:underline">
        전체 보기 →
      </Link>
    </div>
  );

  if (st.kind !== "ok") {
    return (
      <section className={cardCls}>
        {head()}
        <p className="text-sm text-ink-muted">
          {st.kind === "error" ? "메일 권한을 다시 확인해야 합니다." : "내 구글 메일을 연결하면 여기서 새 메일을 볼 수 있습니다(나만 보기)."}{" "}
          <Link href="/profile/mail" className="font-semibold text-navy underline underline-offset-2">
            메일 연결하기 →
          </Link>
        </p>
      </section>
    );
  }

  // 데이터만 try 안에서 읽고, 그리기는 밖에서(react-hooks/error-boundaries).
  const acc = st.acc;
  const data = await Promise.all([myUnreadCount(acc), listMyInbox(acc, { size: 5 })]).then(
    ([unread, list]) => ({ ok: true as const, unread, list }),
    (e: unknown) => ({ ok: false as const, message: e instanceof GmailAuthError ? e.message : "구글에서 메일을 읽지 못했습니다." }),
  );
  if (data.ok) {
    const { unread, list } = data;
    return (
      <section className={cardCls}>
        {head(
          <span className={`ml-1 rounded-full px-2 py-0.5 text-xs ${unread > 0 ? "bg-brand-blue-soft text-brand-blue" : "bg-surface text-ink-muted"}`}>
            안 읽음 {unread}
          </span>,
        )}
        {list.items.length === 0 ? (
          <p className="py-3 text-sm text-ink-hint">받은편지함이 비어 있습니다.</p>
        ) : (
          <ul className="divide-y divide-line">
            {list.items.map((m) => (
              <li key={m.id}>
                <Link href={`/mail/me?id=${encodeURIComponent(m.id)}`} className="flex items-center gap-2 py-2 text-sm hover:bg-surface">
                  <span className={`w-24 shrink-0 truncate ${m.unread ? "font-bold text-ink" : "text-ink-body"}`}>{m.fromName || m.fromEmail}</span>
                  <span className={`min-w-0 flex-1 truncate ${m.unread ? "font-semibold text-ink" : "text-ink-body"}`}>{m.subject || "(제목 없음)"}</span>
                  <span className="shrink-0 text-xs text-ink-muted">{m.date ? fmtKstDateTime(m.date, { year: false }) : ""}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    );
  }
  return (
    <section className={cardCls}>
      {head()}
      <p className="text-sm text-stamp">
        {data.message}{" "}
        <Link href="/profile/mail" className="underline">
          내 메일 설정
        </Link>
      </p>
    </section>
  );
}
