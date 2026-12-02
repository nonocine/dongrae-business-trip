import "server-only";

// =====================================================================
// ERP 동기화 실행 기록(erp_sync_runs) — API 별 시작·끝·건수·오류.
//   lib/erp/sync(기존 9종)와 lib/erp/institutionSync(기관방문)가 함께 씁니다.
//   ⚠️ 오류 문구는 ERP 코드·표 이름 수준 — 키·값(이름·연락처)은 싣지 않습니다.
// =====================================================================

import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { ErpError } from "@/lib/erp/client";

export type ErpSyncTrigger = "cron" | "manual";

export type ErpRunResult = {
  api: string;
  ok: boolean;
  fetched: number;
  upserted: number;
  removed: number;
  error: string | null;
  range: { start: string; end: string } | null;
};

// 실행 기록 — 시작 행을 만들고, 끝나면 갱신합니다.
export async function withRun(
  api: string,
  trigger: ErpSyncTrigger,
  range: { start: string; end: string } | null,
  work: () => Promise<{ fetched: number; upserted: number; removed: number; note?: string }>
): Promise<ErpRunResult> {
  const { data: run } = await supabaseAdmin
    .from("erp_sync_runs")
    // 시작·끝 시각을 같은 시계(서버)로 — DB now() 와 섞으면 소요 시간이 어긋납니다.
    .insert({ api, trigger, started_at: new Date().toISOString(), range_start: range?.start ?? null, range_end: range?.end ?? null })
    .select("id")
    .single();
  const runId = (run as { id?: string } | null)?.id ?? null;
  let res: ErpRunResult;
  try {
    const r = await work();
    res = { api, ok: true, fetched: r.fetched, upserted: r.upserted, removed: r.removed, error: r.note ?? null, range };
  } catch (e) {
    // 오류 문구는 ERP 코드·표 이름 수준 — 키·값은 들어가지 않습니다.
    const msg = e instanceof ErpError ? `${e.code}: ${e.message}` : e instanceof Error ? e.message : String(e);
    res = { api, ok: false, fetched: 0, upserted: 0, removed: 0, error: msg.slice(0, 500), range };
  }
  if (runId) {
    await supabaseAdmin
      .from("erp_sync_runs")
      .update({
        finished_at: new Date().toISOString(),
        ok: res.ok,
        fetched: res.fetched,
        upserted: res.upserted,
        removed: res.removed,
        error: res.error,
      })
      .eq("id", runId);
  }
  return res;
}

