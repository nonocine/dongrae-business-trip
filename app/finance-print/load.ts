import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { loadApprovalView, type ApprovalMe } from "@/lib/approvalServer";
import type { AccountPath, SheetLines } from "./FinanceSheets";

// 결재 문서의 결재 줄 + 도장(볼 권한이 없거나 문서가 없으면 null → 빈 결재란)
export async function sheetLines(docId: string | null, me: ApprovalMe): Promise<SheetLines> {
  if (!docId) return null;
  const v = await loadApprovalView(docId, me).catch(() => null);
  if (!v || v === "forbidden") return null;
  return { lines: v.doc.lines, stamps: v.stampUrls ?? {} };
}

export async function accountPath(accountId: string, orgName: string): Promise<AccountPath> {
  const { data } = await supabaseAdmin.from("finance_accounts").select("gwan_name, hang_name, mok_name, semok_name").eq("id", accountId).maybeSingle();
  const a = (data ?? {}) as Record<string, string | null>;
  return { org: orgName, gwan: a.gwan_name ?? null, hang: a.hang_name ?? null, mok: a.mok_name ?? null, semok: a.semok_name ?? null };
}
