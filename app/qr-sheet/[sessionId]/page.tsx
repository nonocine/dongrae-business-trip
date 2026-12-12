import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import QRCode from "qrcode";
import { getSession } from "@/app/actions";
import { resolveBusinessProgramEditor } from "@/lib/businessProgramAccess";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isUuid, loadRound, loadRoundOwner, loadSessions } from "@/lib/businessRoundData";
import { checkInPath, roundLabel } from "@/lib/businessRoundOptions";
import PrintButton from "./PrintButton";

// 일정 QR 출석 안내지 — 화면에 크게 띄우거나 인쇄합니다(직원만, 사이드바 없는 전면 화면).
//   QR 주소는 지금 여는 주소(운영·미리보기 모두)의 /check-in/<토큰>.
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "QR 출석 | 동래구청소년센터", robots: { index: false, follow: false } };

export default async function QrSheetPage({ params }: { params: Promise<{ sessionId: string }> }) {
  const session = await getSession();
  if (!session) redirect("/");
  const actor = await resolveBusinessProgramEditor();
  const { sessionId } = await params;
  const info = actor && isUuid(sessionId) ? await loadSheet(sessionId) : null;
  if (!info) {
    return (
      <main className="mx-auto max-w-md px-4 py-10 text-center text-sm text-ink-muted">
        {actor ? "QR 을 찾을 수 없습니다. 회차 상세 [출석] 탭에서 QR 을 먼저 만드세요." : "재직 중인 직원만 볼 수 있습니다."}
      </main>
    );
  }
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const url = `${proto}://${host}${checkInPath(info.token)}`;
  const svg = await QRCode.toString(url, { type: "svg", margin: 2, errorCorrectionLevel: "M" });

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col items-center justify-center gap-4 bg-white px-6 py-8 text-center">
      <p className="text-sm font-semibold tracking-wide text-navy">동래구청소년센터 · {info.programName}</p>
      <h1 className="text-3xl font-bold text-ink">{info.title}</h1>
      <p className="text-xl text-ink-body">{info.when}</p>
      <div className="w-full max-w-[26rem]" dangerouslySetInnerHTML={{ __html: svg }} />
      <p className="text-2xl font-bold text-ink">휴대폰 카메라로 찍고, 내 이름을 누르세요</p>
      <p className="text-sm text-ink-muted">이 QR 은 {info.date} 하루만 쓸 수 있습니다.</p>
      <p className="break-all text-xs text-ink-hint">{url}</p>
      <PrintButton />
    </main>
  );
}

async function loadSheet(sessionId: string) {
  const { data } = await supabaseAdmin.from("business_round_sessions").select("round_id").eq("id", sessionId).maybeSingle();
  const roundId = (data as { round_id: string } | null)?.round_id;
  if (!roundId) return null;
  const round = await loadRound(roundId);
  if (!round) return null;
  const [owner, sessions] = await Promise.all([loadRoundOwner(round.program_year_id), loadSessions(round.id)]);
  const idx = sessions.findIndex((s) => s.id === sessionId);
  const s = sessions[idx];
  if (!s?.qr_token) return null;
  const date = s.session_date ? s.session_date.replaceAll("-", ".") : "";
  return {
    token: s.qr_token,
    title: roundLabel(round),
    programName: owner?.program_name ?? "",
    date,
    when: [`${idx + 1}번째 일정`, date, s.time_start ? `${s.time_start}~${s.time_end ?? ""}` : ""].filter(Boolean).join(" · "),
  };
}
