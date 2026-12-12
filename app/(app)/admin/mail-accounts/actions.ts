"use server";

// 메일 계정 연결(관리) — 공용 계정 해제. 연결은 /api/mail-connect/start?kind=shared 로 시작합니다.
//   권한: M0(관장·부장·master) — 구글 로그인 세션 기준(lib/mailConnect).
import { revalidatePath } from "next/cache";
import { disconnectAccount, loadAccountById, writeMailAudit } from "@/lib/mailAccounts";
import { mailConnectActor } from "@/lib/mailConnect";

export type AccountActionResult = { ok: true; message: string } | { ok: false; message: string };

export async function disconnectSharedAccount(id: string): Promise<AccountActionResult> {
  try {
    const actor = await mailConnectActor();
    if (!actor?.isM0) return { ok: false, message: "관장·부장만 공용 계정을 해제할 수 있습니다." };
    const acc = await loadAccountById(String(id));
    if (!acc || acc.kind !== "shared") return { ok: false, message: "공용 계정을 찾을 수 없습니다." };
    const r = await disconnectAccount(acc.id, actor.name);
    await writeMailAudit({ driverId: actor.driverId, name: actor.name, action: "mail_account.disconnect_shared", id: acc.id, summary: `공용 메일 연결 해제 — ${acc.email}` });
    revalidatePath("/admin/mail-accounts");
    return { ok: true, message: r.revoked ? "연결을 해제했습니다(구글 권한도 취소)." : "연결을 해제했습니다. 구글 쪽 권한 취소는 확인하지 못했습니다." };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "해제하지 못했습니다." };
  }
}
