import { runMailFetch } from "@/lib/mailCollector";
import { runPersonalMailNotify } from "@/lib/personalMail";
import { runGmailSharedFetch } from "@/lib/gmailCollector";

// Vercel Cron 전용 — 10분 간격 호출(vercel.json).
//   * 인증: Authorization === `Bearer ${CRON_SECRET}` (기존 Cron 과 동일 패턴).
//   * 네이버 원본은 삭제하지 않습니다(수집기에 DELE 없음).
//   * 개별 메일 실패는 수집기 내부에서 격리되고, 접속 자체가 실패한 경우에만 500.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return new Response(
      "CRON_SECRET 미설정 — Vercel 환경변수에 CRON_SECRET 을 등록하세요.",
      { status: 500 },
    );
  }
  const auth = request.headers.get("authorization");
  if (auth !== `Bearer ${secret}`) {
    return new Response("Unauthorized", { status: 401 });
  }

  // 개인 메일 새 메일 슬랙 DM(켠 사람만) — 공용 수집과 따로 돕니다. 실패해도 공용 수집에 영향 없음.
  const personal = await runPersonalMailNotify().catch((e: unknown) => {
    console.warn("[mail-fetch] 개인 메일 알림 실패:", e instanceof Error ? e.message : e);
    return null;
  });
  if (personal && personal.accounts > 0)
    console.log(`[mail-fetch] 개인 메일 알림 대상 ${personal.accounts} · DM ${personal.sent} · 실패 ${personal.failed}`);

  // 공용 구글 계정(mail@onnainna.kr) 수집 — 네이버 수집과 따로 돕니다(한쪽이 실패해도 다른 쪽은 계속).
  //   네이버를 먼저 돌려 같은 메일이면 네이버 쪽이 먼저 들어가게 합니다(구글 쪽은 Message-ID 로 건너뜀).
  const runGmail = async () => {
    try {
      const g = await runGmailSharedFetch();
      if (g.accounts > 0)
        console.log(
          `[mail-fetch] 구글 공용 저장 ${g.saved} · 중복 건너뜀 ${g.duplicates} · 남음 ${g.remaining} · 분류 ${g.classified}` +
            (g.errors.length > 0 ? ` · 오류 ${g.errors.map((x) => `${x.email}(${x.message})`).join(",")}` : ""),
        );
      return g;
    } catch (e) {
      console.warn("[mail-fetch] 구글 공용 수집 실패:", e instanceof Error ? e.message : e);
      return null;
    }
  };

  try {
    const summary = await runMailFetch();
    const gmail = await runGmail();
    // 한 줄 요약을 남깁니다 — DM 이 안 갔을 때 Cron 실행 자체는 됐는지,
    // 분류·자동배정까지 갔는지를 로그만 보고 구분할 수 있도록.
    console.log(
      `[mail-fetch] 저장 ${summary.saved} · 분류 ${summary.classified} · ` +
        `자동배정 ${summary.autoAssigned} · DM ${summary.dmSent}` +
        (summary.dmFailures.length > 0
          ? ` · DM실패 ${summary.dmFailures
              .map((f) => `${f.name}(${f.reason})`)
              .join(",")}`
          : ""),
    );
    return Response.json({ ...summary, gmail });
  } catch (e) {
    await runGmail(); // 네이버가 실패해도 구글 수집은 돌립니다.
    return new Response(
      e instanceof Error ? e.message : "메일 수집 중 오류가 발생했습니다.",
      { status: 500 },
    );
  }
}
