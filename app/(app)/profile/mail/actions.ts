"use server";

// 내 메일 설정 — 본인 계정만(세션의 driver_id 로 찾음, 화면이 보낸 id 는 받지 않습니다).
import { revalidatePath } from "next/cache";
import { getGoogleSession } from "@/app/actions";
import { disconnectAccount, loadMyAccount, updateAccountFields, writeMailAudit } from "@/lib/mailAccounts";
import { resetNotifyPosition } from "@/lib/personalMail";

export type MyMailResult = { ok: true; message: string } | { ok: false; message: string };

async function me() {
  const g = await getGoogleSession();
  if (!g?.driverId) return null;
  return { driverId: g.driverId, name: g.driverName ?? g.name };
}

export async function disconnectMyMail(): Promise<MyMailResult> {
  try {
    const m = await me();
    if (!m) return { ok: false, message: "구글 계정으로 로그인해 주세요." };
    const acc = await loadMyAccount(m.driverId);
    if (!acc || acc.status === "revoked") return { ok: false, message: "연결된 메일이 없습니다." };
    const r = await disconnectAccount(acc.id, m.name);
    await writeMailAudit({ driverId: m.driverId, name: m.name, action: "mail_account.disconnect_personal", id: acc.id, summary: `개인 메일 연결 해제 — ${acc.email}` });
    revalidatePath("/profile/mail");
    revalidatePath("/");
    return { ok: true, message: r.revoked ? "연결을 해제했습니다(구글 권한도 취소)." : "연결을 해제했습니다. 구글 쪽 권한 취소는 확인하지 못했습니다." };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "해제하지 못했습니다." };
  }
}

// 새 메일 슬랙 DM · AI 요약 — 본인이 켜고 끕니다. 알림을 켤 때는 '지금' 위치부터(예전 메일은 알리지 않음).
export async function setMyMailOption(field: "slack_dm_enabled" | "ai_summary_enabled", value: boolean): Promise<MyMailResult> {
  try {
    if (field !== "slack_dm_enabled" && field !== "ai_summary_enabled") return { ok: false, message: "알 수 없는 설정입니다." };
    const m = await me();
    if (!m) return { ok: false, message: "구글 계정으로 로그인해 주세요." };
    const acc = await loadMyAccount(m.driverId);
    if (!acc || acc.status !== "active") return { ok: false, message: "먼저 메일을 연결해 주세요." };
    const on = value === true;
    if (field === "slack_dm_enabled" && on) await resetNotifyPosition(acc);
    await updateAccountFields(acc.id, { [field]: on });
    await writeMailAudit({
      driverId: m.driverId,
      name: m.name,
      action: `mail_account.${field}`,
      id: acc.id,
      summary: `${field === "slack_dm_enabled" ? "새 메일 슬랙 알림" : "AI 요약"} ${on ? "켬" : "끔"}`,
    });
    revalidatePath("/profile/mail");
    return { ok: true, message: on ? "켰습니다." : "껐습니다." };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "저장하지 못했습니다." };
  }
}
