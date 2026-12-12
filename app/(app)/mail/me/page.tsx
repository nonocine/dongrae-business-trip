import Link from "next/link";
import { redirect } from "next/navigation";
import { enforcePasswordChange, getSession, listEmployeeNames } from "@/app/actions";
import { fmtKstDateTime } from "@/lib/datetime";
import { GmailAuthError } from "@/lib/gmailApi";
import { listMyInbox, myMailAccount, myUnreadCount, readMyMail, type MyMailDetail, type MyMailItem } from "@/lib/personalMail";
import { btnPrimary, btnSecondary, cardCls, inputCls, noticeError, noticeWarning } from "@/lib/ui";
import MyMailTools from "./MyMailTools";

export const dynamic = "force-dynamic";

// 내 메일 — 본인 구글 받은편지함(읽기 전용). 본인 세션의 계정만 읽고, 메일 내용은 저장하지 않습니다.
//   ?q= 검색(Gmail 검색어) · ?pt= 다음 쪽 · ?id= 본문 보기
function qs(p: Record<string, string | undefined>): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) if (v) u.set(k, v);
  const s = u.toString();
  return s ? `?${s}` : "";
}

function fmtBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)}MB`;
  return `${Math.max(1, Math.round(n / 1024))}KB`;
}

export default async function MyMailPage({ searchParams }: { searchParams: Promise<{ q?: string; pt?: string; id?: string }> }) {
  await enforcePasswordChange();
  if (!(await getSession())) redirect("/");
  const sp = await searchParams;
  const q = (sp.q ?? "").slice(0, 200);
  const st = await myMailAccount();

  const header = (
    <div className="mb-4 flex items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-ink">내 메일</h1>
        <p className="mt-1 text-sm text-ink-muted">내 구글 받은편지함 — 나만 봅니다. 읽기 전용이고 이 시스템에 저장하지 않습니다.</p>
      </div>
      <Link href="/profile/mail" className="shrink-0 text-sm text-ink-muted hover:underline">
        내 메일 설정
      </Link>
    </div>
  );

  if (st.kind !== "ok") {
    const text =
      st.kind === "login"
        ? "구글 계정(@onnainna.kr)으로 로그인해야 내 메일을 볼 수 있습니다."
        : st.kind === "no_staff"
          ? "직원 정보와 연결된 구글 계정만 내 메일을 볼 수 있습니다."
          : st.kind === "error"
            ? `메일 권한에 문제가 있습니다 — ${st.message}`
            : "아직 내 메일을 연결하지 않았습니다.";
    return (
      <div className="mx-auto w-full max-w-4xl px-4 py-6">
        {header}
        <section className={`${cardCls} space-y-3`}>
          <p className={st.kind === "error" ? noticeError : noticeWarning}>{text}</p>
          {(st.kind === "not_connected" || st.kind === "error") && (
            <Link href="/profile/mail" className={btnPrimary}>
              메일 연결하기
            </Link>
          )}
        </section>
      </div>
    );
  }

  let list: { items: MyMailItem[]; nextPageToken: string | null } = { items: [], nextPageToken: null };
  let unread = 0;
  let detail: MyMailDetail | null = null;
  let error: string | null = null;
  try {
    [list, unread, detail] = await Promise.all([
      listMyInbox(st.acc, { q, pageToken: sp.pt }),
      myUnreadCount(st.acc),
      sp.id ? readMyMail(st.acc, sp.id) : Promise.resolve(null),
    ]);
  } catch (e) {
    error = e instanceof GmailAuthError ? e.message : "구글에서 메일을 읽지 못했습니다. 잠시 뒤 다시 열어 주세요.";
  }
  const staff = detail ? await listEmployeeNames().catch(() => []) : [];

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6">
      {header}
      {error && <p className={`${noticeError} mb-4`}>{error}</p>}

      {sp.id && (
        <section className={`${cardCls} mb-4 space-y-3`}>
          <div className="flex items-center justify-between gap-2">
            <Link href={`/mail/me${qs({ q, pt: sp.pt })}`} className="text-sm text-ink-muted hover:underline">
              ← 목록
            </Link>
            {detail && (
              <a href={detail.gmailUrl} target="_blank" rel="noreferrer" className={btnSecondary}>
                Gmail에서 열기 ↗
              </a>
            )}
          </div>
          {!detail ? (
            !error && <p className="text-sm text-ink-muted">메일을 찾을 수 없습니다.</p>
          ) : (
            <>
              <div>
                <h2 className="text-lg font-bold text-ink">{detail.subject || "(제목 없음)"}</h2>
                <p className="mt-1 text-sm text-ink-muted">
                  {detail.fromName ? `${detail.fromName} <${detail.fromEmail}>` : detail.fromEmail}
                  {detail.date ? ` · ${fmtKstDateTime(detail.date)}` : ""}
                </p>
                {detail.attachments.length > 0 && (
                  <p className="mt-1 text-xs text-ink-muted">
                    📎 {detail.attachments.map((a) => `${a.name}(${fmtBytes(a.size)})`).join(", ")} — 첨부는 Gmail 에서 받으세요.
                  </p>
                )}
              </div>
              {detail.html ? (
                // 스크립트·동일출처 모두 막은 iframe — 공용 메일함과 같은 방식.
                <iframe title="메일 본문" sandbox="" srcDoc={detail.html} className="h-[60vh] w-full rounded-xl border border-line bg-white" />
              ) : (
                <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap rounded-xl border border-line bg-surface p-4 text-sm leading-6 text-ink-body">
                  {detail.text || "(본문 없음)"}
                </pre>
              )}
              <MyMailTools id={detail.id} aiEnabled={st.acc.ai_summary_enabled} staff={staff} />
            </>
          )}
        </section>
      )}

      <section className={cardCls}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-ink">
            받은편지함 <span className="ml-1 text-xs font-medium text-ink-hint">안 읽음 {unread}통 · {st.acc.email}</span>
          </h2>
          <form className="flex gap-2" action="/mail/me">
            <input name="q" defaultValue={q} placeholder="보낸사람·제목·내용 검색" className={`${inputCls} w-56`} />
            <button type="submit" className={btnSecondary}>
              검색
            </button>
          </form>
        </div>
        {list.items.length === 0 ? (
          <p className="py-8 text-center text-sm text-ink-hint">{q ? "검색 결과가 없습니다." : "받은편지함이 비어 있습니다."}</p>
        ) : (
          <ul className="divide-y divide-line">
            {list.items.map((m) => (
              <li key={m.id}>
                <Link
                  href={`/mail/me${qs({ q, pt: sp.pt, id: m.id })}`}
                  className={`flex flex-col gap-0.5 px-2 py-2.5 hover:bg-surface sm:flex-row sm:items-center sm:gap-3 ${m.id === sp.id ? "bg-navy-soft/40" : ""}`}
                >
                  <span className={`w-40 shrink-0 truncate text-sm ${m.unread ? "font-bold text-ink" : "text-ink-body"}`}>
                    {m.unread && <span className="mr-1 inline-block h-2 w-2 rounded-full bg-brand-blue" aria-label="안 읽음" />}
                    {m.fromName || m.fromEmail}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm">
                    <span className={m.unread ? "font-semibold text-ink" : "text-ink-body"}>{m.subject || "(제목 없음)"}</span>
                    <span className="ml-2 text-xs text-ink-hint">{m.snippet}</span>
                  </span>
                  <span className="shrink-0 text-xs text-ink-muted">{m.date ? fmtKstDateTime(m.date) : ""}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-3 flex justify-between text-sm">
          {sp.pt ? (
            <Link href={`/mail/me${qs({ q })}`} className="text-ink-muted hover:underline">
              ← 처음으로
            </Link>
          ) : (
            <span />
          )}
          {list.nextPageToken && (
            <Link href={`/mail/me${qs({ q, pt: list.nextPageToken })}`} className="text-ink-muted hover:underline">
              다음 →
            </Link>
          )}
        </div>
      </section>
    </div>
  );
}
