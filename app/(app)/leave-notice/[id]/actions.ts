"use server";

// =====================================================================
// 연차 사용촉진 전자서명 — 직원 본인 액션.
//   * 직원은 언제나 세션에서만 도출(getMyDriver). 통보서의 인사카드(employee_id)가 가리키는
//     driver_id 가 나와 같을 때만 열람·서명합니다 — 남의 통보서는 쿼리 단계에서 거릅니다.
//   * 서명 = 손서명 PNG + 서명 시각·IP·기기(user-agent) → 서명본 PDF(hr-documents) 저장.
//   * 한 번 서명하면 되돌릴 수 없습니다(.is("esign_signed_at", null) 조건부 갱신).
// =====================================================================

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { HR_DOCUMENTS_BUCKET } from "@/lib/supabase";
import { getMyDriver } from "@/lib/contractServer";
import { checkSignature } from "@/lib/contractCore";
import { decodeDataUrl } from "@/lib/recruitmentApplicantDocData";
import { buildPromotionNoticePdf } from "@/lib/leavePromotionPdf";
import { PROMO_TABLE } from "@/lib/leaveNoticeEsign";
import { sendSlack, siteBaseUrl, slackLink } from "@/lib/slack";

export type MyLeaveNotice = {
  id: string;
  year: number;
  stage: 1 | 2;
  title: string;
  body: string;
  unusedDays: number;
  periodEnd: string;
  designatedDates: string[];
  sentAt: string | null;
  signedAt: string | null;
};

const titleOf = (stage: number) => (stage === 2 ? "연차유급휴가 사용시기 지정 통보서" : "연차유급휴가 사용 촉구서");

async function loadMine(id: string): Promise<{ me: { id: string; name: string }; row: Record<string, unknown> } | null> {
  const me = await getMyDriver();
  if (!me || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data } = await supabaseAdmin.from(PROMO_TABLE).select("*").eq("id", id).maybeSingle();
  const row = data as Record<string, unknown> | null;
  if (!row || !row.esign_sent_at) return null;
  const { data: prof } = await supabaseAdmin
    .from("employee_profiles")
    .select("id")
    .eq("id", String(row.employee_id))
    .eq("driver_id", me.id) // ← 본인 통보서만
    .maybeSingle();
  if (!prof) return null;
  return { me, row };
}

export async function getMyLeaveNotice(id: string): Promise<MyLeaveNotice | null> {
  const found = await loadMine(id);
  if (!found) return null;
  const r = found.row;
  return {
    id: String(r.id),
    year: Number(r.year),
    stage: Number(r.stage) === 2 ? 2 : 1,
    title: titleOf(Number(r.stage)),
    body: String(r.body_snapshot ?? ""),
    unusedDays: Number(r.unused_days ?? 0),
    periodEnd: String(r.period_end ?? ""),
    designatedDates: Array.isArray(r.designated_dates) ? (r.designated_dates as unknown[]).map(String) : [],
    sentAt: (r.esign_sent_at as string | null) ?? null,
    signedAt: (r.esign_signed_at as string | null) ?? null,
  };
}

const kstLabel = (d: Date) =>
  `${d.toLocaleString("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })} (KST)`;
const days = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));

export async function signMyLeaveNotice(
  id: string,
  input: { readConfirmed: boolean; daysConfirmed: boolean; dataUrl: string | null }
): Promise<{ ok: true; next: string | null } | { ok: false; message: string }> {
  try {
    const found = await loadMine(id);
    if (!found) return { ok: false, message: "본인에게 온 통보서가 아니거나 찾을 수 없습니다." };
    const { me, row } = found;
    if (row.esign_signed_at) return { ok: false, message: "이미 서명했습니다." };
    if (!input.readConfirmed) return { ok: false, message: "통보서 내용을 끝까지 읽고 확인란에 체크해 주세요." };
    if (!input.daysConfirmed) return { ok: false, message: "미사용 연차 일수를 확인하고 체크해 주세요." };
    const sig = checkSignature(input.dataUrl);
    if (!sig.ok) return { ok: false, message: sig.message };
    const png = decodeDataUrl(sig.dataUrl);
    if (!png) return { ok: false, message: "서명 이미지를 인식하지 못했습니다." };

    const h = await headers();
    const ip = (h.get("x-forwarded-for") ?? "").split(",")[0].trim() || h.get("x-real-ip") || "";
    const ua = (h.get("user-agent") ?? "").slice(0, 400);
    const now = new Date();
    const stage = Number(row.stage) === 2 ? 2 : 1;
    const unused = Number(row.unused_days ?? 0);

    const bytes = await buildPromotionNoticePdf({
      title: titleOf(stage),
      body: String(row.body_snapshot ?? ""),
      esign: {
        name: me.name,
        signaturePng: png,
        signedAtLabel: kstLabel(now),
        ip,
        device: ua,
        unusedDaysConfirmed: `${days(unused)}일`,
      },
    });
    const path = `leave-promotion/${row.year}/${row.employee_id}/${row.track}-${stage}_esign.pdf`;
    const { error: upErr } = await supabaseAdmin.storage
      .from(HR_DOCUMENTS_BUCKET)
      .upload(path, Buffer.from(bytes), { contentType: "application/pdf", upsert: true });
    if (upErr) throw new Error(`서명본 저장 실패: ${upErr.message}`);

    const iso = now.toISOString();
    const { error, count } = await supabaseAdmin
      .from(PROMO_TABLE)
      .update(
        {
          esign_signed_at: iso,
          esign_pdf_path: path,
          acknowledged_at: (row.acknowledged_at as string | null) ?? iso,
          ack_ip: ip || null,
          ack_ua: ua || null,
          updated_at: iso,
        },
        { count: "exact" }
      )
      .eq("id", String(row.id))
      .is("esign_signed_at", null);
    if (error) throw new Error(error.message);
    if (!count) return { ok: false, message: "이미 서명했습니다. 새로고침해 주세요." };

    try {
      const base = siteBaseUrl();
      await sendSlack(
        "SLACK_WEBHOOK_ADMIN",
        `✍️ ${me.name} 님이 연차 사용촉진 ${stage}차 ${titleOf(stage)}에 전자서명했습니다. ${
          base ? slackLink(`${base}/hr/leave-plans`, "연차 사용촉진 열기") : "(/hr/leave-plans)"
        }`
      );
    } catch {
      /* 알림 격리 */
    }
    revalidatePath("/hr/leave-plans");
    revalidatePath(`/leave-notice/${id}`);
    return { ok: true, next: stage === 1 ? "/profile/hr#leave" : null };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "서명하지 못했습니다." };
  }
}
