import "server-only";
// =====================================================================
// 전자결재 — 사람별 '확인할 결재' 숫자(서버 전용, supabaseAdmin 만 — 세션·서버 액션 의존 없음).
//   결재함 탭 배지 · 결재·문서 문 배지(/approvals) · 첫 화면 확인할 일(lib/pendingTasks)이 같은 숫자를 씁니다.
//     turn        결재할 문서(내 차례 + 지금 부재 중인 사람의 대결 가능 문서)
//     cooperate   협조 요청(진행 중 문서)
//     viewer      안 읽은 공람(완료 문서)
//     postConfirm 후결 대기(내 대신 대결된 문서, 아직 확인 안 함)
//     rejectedMine 최근 30일 반려된 내 문서 중 아직 재기안하지 않은 것
// =====================================================================
import { cache } from "react";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export type ApprovalCounts = { turn: number; cooperate: number; viewer: number; postConfirm: number; rejectedMine: number };
type Raw = Record<string, unknown>;
type LineRef = { target_id: string; role: string };

export const LIST_COLS =
  "id, title, doc_subtype, status, doc_no_label, drafter_name, submitted_at, completed_at, updated_at, visibility, drafter_driver_id, fiscal_year";

export async function myInboxRefs(driverId: string) {
  const nowIso = new Date().toISOString();
  const { data: abs } = await supabaseAdmin
    .from("approval_absences")
    .select("absent_driver_id")
    .eq("delegate_driver_id", driverId)
    .lte("start_at", nowIso)
    .gt("end_at", nowIso);
  const absentIds = ((abs ?? []) as { absent_driver_id: string }[]).map((a) => a.absent_driver_id);
  const sel = "target_id, role";
  const [mine, proxy, post, viewers] = await Promise.all([
    supabaseAdmin.from("approval_lines").select(sel).eq("target_kind", "document").eq("approver_driver_id", driverId).eq("status", "pending"),
    absentIds.length
      ? supabaseAdmin.from("approval_lines").select(sel).eq("target_kind", "document").eq("role", "approve").eq("status", "pending").in("approver_driver_id", absentIds)
      : Promise.resolve({ data: [] as LineRef[] }),
    supabaseAdmin.from("approval_lines").select(sel).eq("target_kind", "document").eq("acted_as", "proxy").eq("proxy_for_driver_id", driverId).is("post_confirmed_at", null),
    supabaseAdmin.from("approval_viewers").select("document_id, read_at").eq("driver_id", driverId),
  ]);
  for (const q of [mine, post, viewers]) if ("error" in q && q.error) throw new Error(q.error.message);
  const m = (mine.data ?? []) as LineRef[];
  return {
    turn: m.filter((l) => l.role === "approve").map((l) => l.target_id),
    proxy: ((proxy.data ?? []) as LineRef[]).map((l) => l.target_id),
    cooperate: m.filter((l) => l.role === "cooperate").map((l) => l.target_id),
    post: ((post.data ?? []) as LineRef[]).map((l) => l.target_id),
    viewers: (viewers.data ?? []) as { document_id: string; read_at: string | null }[],
  };
}

export async function docsByIds(ids: string[], status?: string): Promise<Raw[]> {
  const uniq = [...new Set(ids)];
  if (!uniq.length) return [];
  let q = supabaseAdmin.from("approval_documents").select(LIST_COLS).in("id", uniq);
  if (status) q = q.eq("status", status);
  const { data, error } = await q.order("updated_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as Raw[];
}

export const loadApprovalCounts = cache(async (driverId: string): Promise<ApprovalCounts> => {
  const refs = await myInboxRefs(driverId);
  const since = new Date(Date.now() - 30 * 86400_000).toISOString();
  const [turnDocs, coopDocs, viewDocs, rej] = await Promise.all([
    docsByIds([...refs.turn, ...refs.proxy], "pending"),
    docsByIds(refs.cooperate, "pending"),
    docsByIds(refs.viewers.filter((v) => !v.read_at).map((v) => v.document_id), "approved"),
    supabaseAdmin.from("approval_documents").select("id").eq("drafter_driver_id", driverId).eq("status", "rejected").gte("updated_at", since),
  ]);
  const rejIds = ((rej.data ?? []) as Raw[]).map((r) => String(r.id));
  let rejectedMine = rejIds.length;
  if (rejIds.length) {
    const { data: re } = await supabaseAdmin.from("approval_documents").select("related_document_id").in("related_document_id", rejIds);
    rejectedMine -= new Set(((re ?? []) as Raw[]).map((r) => String(r.related_document_id))).size;
  }
  return { turn: turnDocs.length, cooperate: coopDocs.length, viewer: viewDocs.length, postConfirm: new Set(refs.post).size, rejectedMine };
});

export const approvalCountTotal = (c: ApprovalCounts) => c.turn + c.cooperate + c.viewer + c.postConfirm + c.rejectedMine;
