import { runLeaveEsignReminders } from "@/lib/leaveNoticeEsign";

// Vercel Cron 전용 — 매일 한국 10:00(UTC 01:00).
//   * 연차 사용촉진 전자서명 미서명자에게 보낸 날부터 3일·7일 뒤 자동 재알림(메일·문자),
//     재알림을 보낸 날에는 관장에게 미서명 명단 슬랙 DM.
//   * 인증: Authorization === `Bearer ${CRON_SECRET}` (기존 Cron 과 동일 패턴).
//   * ?dry=1 이면 보내지 않고 대상만 돌려줍니다(인증은 같음).
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return new Response("CRON_SECRET 미설정 — Vercel 환경변수에 CRON_SECRET 을 등록하세요.", { status: 500 });
  }
  if (request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("Unauthorized", { status: 401 });
  }
  const dryRun = new URL(request.url).searchParams.get("dry") === "1";
  try {
    const r = await runLeaveEsignReminders({ dryRun });
    return Response.json({
      ok: true,
      dryRun,
      checked: r.checked,
      unsigned: r.unsigned.length,
      reminded: r.reminded.map((x) => ({ name: x.name, stage: x.stage, kind: x.kind, mail: x.mail, sms: x.sms })),
      dm: r.dm,
    });
  } catch (e) {
    return new Response(e instanceof Error ? e.message : "전자서명 재알림 처리 중 오류", { status: 500 });
  }
}
