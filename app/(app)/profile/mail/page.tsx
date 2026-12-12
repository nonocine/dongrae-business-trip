import Link from "next/link";
import { redirect } from "next/navigation";
import { enforcePasswordChange, getGoogleSession, getSession } from "@/app/actions";
import { fmtKstDateTime } from "@/lib/datetime";
import { loadMyAccount } from "@/lib/mailAccounts";
import { MAIL_CONNECT_MESSAGES } from "@/lib/mailConnect";
import { badgeDanger, badgeNeutral, badgeSuccess, btnPrimary, cardCls, noticeError, noticeSuccess, noticeWarning } from "@/lib/ui";
import DisconnectButton from "@/app/(app)/admin/mail-accounts/DisconnectButton";
import { disconnectMyMail } from "./actions";
import MyMailOptions from "./MyMailOptions";

export const dynamic = "force-dynamic";

// 내 메일 설정(내 것) — 내 구글 메일 연결·해제. 본인만.
export default async function MyMailSettingsPage({ searchParams }: { searchParams: Promise<{ mail_connect?: string }> }) {
  await enforcePasswordChange();
  if (!(await getSession())) redirect("/");
  const g = await getGoogleSession();
  const sp = await searchParams;
  const acc = g?.driverId ? await loadMyAccount(g.driverId) : null;
  const connected = acc && acc.status !== "revoked";
  const notice = sp.mail_connect ? MAIL_CONNECT_MESSAGES[sp.mail_connect] ?? MAIL_CONNECT_MESSAGES.error : null;

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4 px-4 py-6">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-bold tracking-tight text-ink">내 메일 설정</h2>
        <Link href="/mail/me" className="text-sm text-ink-muted hover:underline">
          내 메일 →
        </Link>
      </div>
      {notice && <p className={sp.mail_connect === "ok" ? noticeSuccess : noticeError}>{notice}</p>}

      <section className={`${cardCls} space-y-3`}>
        <h3 className="text-sm font-semibold text-ink">구글 메일 연결</h3>
        <p className="text-xs text-ink-muted">
          연결하면 첫 화면과 &lsquo;내 메일&rsquo;에서 내 받은편지함을 볼 수 있습니다(읽기 전용). 메일은 그때그때 구글에서 읽어 오고
          이 시스템에 저장하지 않습니다. 본인만 볼 수 있고 관리자도 볼 수 없습니다.
        </p>
        {!g ? (
          <p className={noticeWarning}>구글 계정(@onnainna.kr)으로 로그인해야 메일을 연결할 수 있습니다.</p>
        ) : !g.driverId ? (
          <p className={noticeWarning}>직원 정보와 연결된 구글 계정만 개인 메일을 연결할 수 있습니다.</p>
        ) : (
          <>
            <dl className="grid grid-cols-[6rem_1fr] gap-x-3 gap-y-1.5 text-sm">
              <dt className="text-ink-muted">주소</dt>
              <dd>{acc?.email ?? g.email}</dd>
              <dt className="text-ink-muted">상태</dt>
              <dd>
                {!connected ? (
                  <span className={badgeNeutral}>연결 안 됨</span>
                ) : acc.status === "error" ? (
                  <span className={badgeDanger}>다시 연결 필요</span>
                ) : (
                  <span className={badgeSuccess}>연결됨 · {fmtKstDateTime(acc.connected_at)}</span>
                )}
              </dd>
              {connected && acc.last_error && (
                <>
                  <dt className="text-ink-muted">오류</dt>
                  <dd className="text-stamp">{acc.last_error}</dd>
                </>
              )}
            </dl>
            <div className="flex flex-wrap items-start gap-2">
              <a href="/api/mail-connect/start?kind=personal&next=/profile/mail" className={btnPrimary}>
                {connected ? "다시 연결" : "메일 연결하기"}
              </a>
              {connected && <DisconnectButton action={disconnectMyMail} confirmText="내 메일 연결을 해제할까요? 구글에 준 메일 읽기 권한도 취소합니다." />}
            </div>
            <p className="text-xs text-ink-hint">구글 화면에서 본인 계정({g.email})을 고르고 &lsquo;메일 읽기&rsquo; 권한에 체크해 주세요.</p>
          </>
        )}
      </section>

      {connected && acc.status === "active" && (
        <section className={`${cardCls} space-y-3`}>
          <h3 className="text-sm font-semibold text-ink">알림·요약</h3>
          <MyMailOptions slackDm={acc.slack_dm_enabled} aiSummary={acc.ai_summary_enabled} />
        </section>
      )}
    </div>
  );
}
