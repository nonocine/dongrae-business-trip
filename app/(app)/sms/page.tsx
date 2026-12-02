import { redirect } from "next/navigation";
import { enforcePasswordChange } from "@/app/actions";
import { resolveSmsAccess } from "@/lib/sms/access";
import { listSmsLogs } from "@/lib/sms/logs";
import { smsSourceMetas } from "@/lib/sms/sources";
import { smsChannelMetas } from "@/lib/sms/channels";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { parsePageParams } from "@/lib/paging";
import SmsSender from "@/app/(app)/sms/SmsSender";
import { pageBg } from "@/app/(app)/sms/ui";

export const dynamic = "force-dynamic";

// 문자 발송 — 전 직원 공통 메뉴. 로그인 직원 + SMS_SEND_EMAILS(lib/sms/access). 메뉴 조건도 같습니다.
//   받는 사람 출처 카드는 등록표(lib/sms/sources/index.ts)에서 이 사람이 쓸 수 있는 것만.
//   발송은 문자 중계 서버(sms-relay) 경유 — 화면은 /api/sms/* 만 부릅니다.
//   ?body= 로 내용을 미리 채울 수 있습니다(예: 방카 신규 모집 [문자로 안내]). 받는 사람은 비워 둡니다.
//   발송 이력 탭(?tab=history)은 서버가 그 페이지만 읽습니다(?page·?size — lib/paging).
export default async function SmsPage({
  searchParams,
}: {
  searchParams: Promise<{ body?: string | string[]; page?: string | string[]; size?: string | string[] }>;
}) {
  const sp = await searchParams;
  const initialBody = (Array.isArray(sp.body) ? sp.body[0] : sp.body ?? "").slice(0, 2000);
  await enforcePasswordChange();
  const user = await resolveSmsAccess();
  if (!user) redirect("/");

  const [logsResult, programs] = await Promise.all([
    listSmsLogs(user, parsePageParams(sp)).then(
      (r) => ({ rows: r.rows, total: r.total, page: r.page, size: r.size as number, error: null as string | null }),
      (e: unknown) => ({ rows: [], total: 0, page: 1, size: 20, error: e instanceof Error ? e.message : String(e) }),
    ),
    supabaseAdmin
      .from("business_programs")
      .select("id, name")
      .eq("is_active", true)
      .order("sort_order")
      .then(({ data }) => (data ?? []) as { id: string; name: string }[]),
  ]);

  return (
    <div className={`${pageBg} min-h-full`}>
      <div className="mx-auto w-full max-w-6xl px-4 py-6">
        <div className="mb-5">
          <p className="text-xs font-semibold tracking-wide text-navy">동래구청소년센터</p>
          <h2 className="mt-0.5 text-2xl font-bold tracking-[0.1em] text-ink">문자 발송</h2>
          <p className="mt-1 text-xs text-ink-muted">
            받는 사람을 여러 출처에서 골라 담고 한 번에 보냅니다. 받는 번호는 화면·기록에 남기지 않고 인원
            수만 남깁니다.
          </p>
        </div>
        <SmsSender
          sources={smsSourceMetas(user)}
          channels={smsChannelMetas(user)}
          logs={logsResult.rows}
          logsPage={{ total: logsResult.total, page: logsResult.page, size: logsResult.size }}
          programs={programs}
          loadError={logsResult.error}
          initialBody={initialBody}
        />
      </div>
    </div>
  );
}
