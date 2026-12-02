// 서버 전용(service_role 클라이언트) — "server-only" 는 Next 별칭이라 node 테스트에서 못 읽어 생략.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { applicationSnapshot } from "@/lib/recruitmentApplicationData";
import {
  AUTOSAVE_KEEP,
  snapshotHash,
  snapshotSummary,
  type SnapshotKind,
} from "@/lib/recruitmentDraftHistory";

// =====================================================================
// 작성 이력 스냅샷 — recruitment_application_snapshots (2026-12) · 서버 전용
//   · autosave             : 작성 중 지원서 자동 저장 때(같은 내용이면 건너뜀, 최근 10개만)
//   · before_load_previous : [이전 지원서 불러오기] 직전 — 지원자 [되돌리기]가 이것으로 복구
//   · before_restore       : 되돌리기·관리자 복구 직전(복구도 다시 되돌릴 수 있게)
//   data = applicationSnapshot(지원서 행) — 파일은 경로만 담고, 파일 자체는 지우지 않습니다.
//   server action 이 아니라 일반 서버 함수 — 화면에서 직접 부를 수 없습니다.
// =====================================================================
export const SNAPSHOT_TABLE = "recruitment_application_snapshots";

export async function recordApplicationSnapshot(
  applicationId: string,
  kind: SnapshotKind,
  row: Record<string, unknown>
): Promise<{ id: string; skipped: boolean }> {
  const data = applicationSnapshot(row);
  const hash = snapshotHash(data);
  if (kind === "autosave") {
    const { data: rows, error } = await supabaseAdmin
      .from(SNAPSHOT_TABLE)
      .select("id, content_hash, created_at")
      .eq("application_id", applicationId)
      .eq("kind", "autosave");
    if (error) throw new Error(error.message);
    const list = ((rows ?? []) as { id: unknown; content_hash: unknown; created_at: unknown }[]).sort(
      (a, b) => String(b.created_at).localeCompare(String(a.created_at))
    );
    if (list[0] && list[0].content_hash === hash) return { id: String(list[0].id), skipped: true };
    // 새로 하나 넣으면 10개가 되도록 오래된 것 정리.
    const old = list.slice(AUTOSAVE_KEEP - 1).map((r) => String(r.id));
    if (old.length > 0) {
      const { error: delErr } = await supabaseAdmin.from(SNAPSHOT_TABLE).delete().in("id", old);
      if (delErr) throw new Error(delErr.message);
    }
  }
  const { data: ins, error } = await supabaseAdmin
    .from(SNAPSHOT_TABLE)
    .insert({
      application_id: applicationId,
      kind,
      data,
      content_hash: hash,
      created_at: new Date().toISOString(),
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  return { id: String((ins as { id: unknown }).id), skipped: false };
}

export type ApplicationSnapshotEntry = {
  id: string;
  kind: SnapshotKind;
  created_at: string;
  summary: string;
};

// 한 지원서의 작성 이력(최근 것 먼저). 본문(data)은 내보내지 않고 요약만.
export async function listApplicationSnapshots(
  applicationId: string
): Promise<ApplicationSnapshotEntry[]> {
  const { data, error } = await supabaseAdmin
    .from(SNAPSHOT_TABLE)
    .select("id, kind, data, created_at")
    .eq("application_id", applicationId);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, unknown>[])
    .map((r) => ({
      id: String(r.id ?? ""),
      kind: (r.kind as SnapshotKind) ?? "autosave",
      created_at: String(r.created_at ?? ""),
      summary: snapshotSummary((r.data ?? null) as Record<string, unknown> | null),
    }))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

// 스냅샷 본문 하나 — 그 지원서의 것일 때만.
export async function getApplicationSnapshotData(
  applicationId: string,
  snapshotId: string,
  kind?: SnapshotKind
): Promise<Record<string, unknown> | null> {
  let q = supabaseAdmin
    .from(SNAPSHOT_TABLE)
    .select("id, data")
    .eq("id", snapshotId)
    .eq("application_id", applicationId);
  if (kind) q = q.eq("kind", kind);
  const { data, error } = await q.maybeSingle();
  if (error) throw new Error(error.message);
  const d = (data as { data?: unknown } | null)?.data;
  return d && typeof d === "object" && !Array.isArray(d) ? (d as Record<string, unknown>) : null;
}
