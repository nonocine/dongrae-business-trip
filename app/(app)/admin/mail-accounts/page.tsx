import Link from "next/link";
import { redirect } from "next/navigation";
import { enforcePasswordChange, getSession } from "@/app/actions";
import { fmtKstDateTime } from "@/lib/datetime";
import { countPersonalAccounts, loadSharedAccounts, sharedMailAddress, type MailAccount } from "@/lib/mailAccounts";
import { MAIL_CONNECT_MESSAGES, mailConnectActor } from "@/lib/mailConnect";
import { badgeDanger, badgeNeutral, badgeSuccess, btnPrimary, cardCls, noticeError, noticeSuccess } from "@/lib/ui";
import DisconnectButton from "./DisconnectButton";
import { disconnectSharedAccount } from "./actions";

export const dynamic = "force-dynamic";

// 메일 계정 연결(관리) — M0 전용.
//   공용 계정(mail@onnainna.kr)을 구글로 연결하면 10분마다 공용 메일함으로 들어옵니다(크론 mail-fetch).
//   연결 상태·마지막 수집 시각·오류를 여기서 봅니다. 개인 메일은 숫자만(내용·주소 목록 없음).
function StatusBadge({ a }: { a: MailAccount }) {
  if (a.status === "active") return <span className={badgeSuccess}>연결됨</span>;
  if (a.status === "error") return <span className={badgeDanger}>오류 — 다시 연결 필요</span>;
  return <span className={badgeNeutral}>해제됨</span>;
}

export default async function MailAccountsPage({ searchParams }: { searchParams: Promise<{ mail_connect?: string }> }) {
  await enforcePasswordChange();
  if (!(await getSession())) redirect("/");
  const actor = await mailConnectActor();
  if (!actor?.isM0) redirect("/");
  const sp = await searchParams;
  const [shared, personal] = await Promise.all([loadSharedAccounts(), countPersonalAccounts()]);
  const address = sharedMailAddress();
  const current = shared.find((a) => a.email === address) ?? null;
  const notice = sp.mail_connect ? MAIL_CONNECT_MESSAGES[sp.mail_connect] ?? MAIL_CONNECT_MESSAGES.error : null;

  return (
    <div className="mx-auto w-full max-w-4xl space-y-4 px-4 py-6">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-bold tracking-tight text-ink">메일 계정 연결</h2>
        <Link href="/admin" className="text-sm text-ink-muted hover:underline">
          ← 관리자 대시보드
        </Link>
      </div>
      {notice && <p className={sp.mail_connect === "ok" ? noticeSuccess : noticeError}>{notice}</p>}

      <section className={`${cardCls} space-y-3`}>
        <h3 className="text-sm font-semibold text-ink">공용 계정 — {address}</h3>
        <p className="text-xs text-ink-muted">
          연결하면 이 주소로 온 메일이 10분마다 공용 메일함에 들어옵니다(처음엔 최근 30일). 네이버 메일과 같은 메일(Message-ID 가 같음)은
          한 번만 들어옵니다. 공용 메일함에서 이 주소로 온 메일에 답장하면 Gmail 로 같은 대화에 이어 보냅니다.
        </p>
        {current ? (
          <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1.5 text-sm">
            <dt className="text-ink-muted">상태</dt>
            <dd>
              <StatusBadge a={current} />
            </dd>
            <dt className="text-ink-muted">마지막 수집</dt>
            <dd>{current.last_sync_at ? fmtKstDateTime(current.last_sync_at) : "아직 없음(다음 수집 때 시작)"}</dd>
            <dt className="text-ink-muted">연결한 사람</dt>
            <dd>
              {current.connected_by ?? "-"} · {fmtKstDateTime(current.connected_at)}
            </dd>
            <dt className="text-ink-muted">권한</dt>
            <dd className="text-xs text-ink-muted">
              {current.scopes.some((s) => s.endsWith("gmail.readonly")) ? "읽기" : "읽기 없음"} ·{" "}
              {current.scopes.some((s) => s.endsWith("gmail.send")) ? "보내기" : "보내기 없음"}
            </dd>
            {current.last_error && (
              <>
                <dt className="text-ink-muted">오류</dt>
                <dd className="text-stamp">{current.last_error}</dd>
              </>
            )}
          </dl>
        ) : (
          <p className="text-sm text-ink-muted">아직 연결하지 않았습니다.</p>
        )}
        <div className="flex flex-wrap items-start gap-2">
          {/* 일반 링크 — 구글 화면으로 이동했다가 돌아옵니다. */}
          <a href={`/api/mail-connect/start?kind=shared&next=/admin/mail-accounts`} className={btnPrimary}>
            {current && current.status !== "revoked" ? "공용 계정 다시 연결" : "공용 계정 연결"}
          </a>
          {current && current.status !== "revoked" && (
            <DisconnectButton
              action={disconnectSharedAccount.bind(null, current.id)}
              confirmText={`${address} 연결을 해제할까요? 공용 메일함 수집과 Gmail 답장이 멈춥니다(이미 들어온 메일은 그대로).`}
            />
          )}
        </div>
        <p className="text-xs text-ink-hint">
          구글 화면에서 계정을 고를 때 반드시 {address} 를 고르세요. 다른 계정을 고르면 저장하지 않습니다.
        </p>
      </section>

      <section className={`${cardCls} space-y-1`}>
        <h3 className="text-sm font-semibold text-ink">직원 개인 메일</h3>
        <p className="text-sm text-ink-body">
          연결한 직원 {personal.active}명{personal.error > 0 ? ` · 다시 연결 필요 ${personal.error}명` : ""}
        </p>
        <p className="text-xs text-ink-muted">
          개인 메일은 본인만 봅니다. 관리자도 다른 직원의 메일 목록·내용은 볼 수 없고, 메일 내용은 DB 에 저장하지 않습니다.
        </p>
      </section>
    </div>
  );
}
