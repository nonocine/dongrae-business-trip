// 사업실적 프로그램 등록·수정 변경 기록 → audit_logs (2026-12 김혜지 팀장 요청 #08).
//   * 서버 전용. service role(supabaseAdmin) 로 insert 만 합니다 — audit_logs 는
//     DB 트리거로 수정·삭제가 막혀 있습니다.
//   * 기록 실패는 본 동작(등록·수정)을 막지 않습니다. 서버 로그만 남깁니다.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import type { BusinessProgramActor } from "@/lib/businessProgramAccess";

export type ProgramRow = Record<string, unknown>;

export async function loadProgramRow(id: string): Promise<ProgramRow | null> {
  try {
    const { data, error } = await supabaseAdmin
      .from("business_programs")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return (data as ProgramRow | null) ?? null;
  } catch (e) {
    console.error("[business_program audit] 행 조회 실패", id, e);
    return null;
  }
}

// 바뀐 칸 이름 — "수정: 이름·다른 이름" 같은 한 줄 요약용.
const FIELD_LABEL: Record<string, string> = {
  name: "이름",
  category_id: "분야",
  manager_driver_id: "담당자",
  aliases: "다른 이름",
  note: "메모",
  sort_order: "정렬 순서",
  is_active: "사용 여부",
};

export function programAuditSummary(
  action: "create" | "update",
  before: ProgramRow | null,
  after: ProgramRow | null,
): string {
  const name = String(after?.name ?? before?.name ?? "");
  if (action === "create") return `프로그램 등록: '${name}'`;
  const changed = Object.keys(FIELD_LABEL).filter(
    (k) => JSON.stringify(before?.[k] ?? null) !== JSON.stringify(after?.[k] ?? null),
  );
  const rename =
    before && after && before.name !== after.name ? ` ('${String(before.name)}' → '${name}')` : "";
  return `프로그램 수정: '${name}' — ${
    changed.length ? changed.map((k) => FIELD_LABEL[k]).join("·") : "바뀐 칸 없음"
  }${rename}`;
}

export async function writeProgramAudit(input: {
  actor: BusinessProgramActor;
  action: "create" | "update";
  programId: string;
  before: ProgramRow | null;
  after: ProgramRow | null;
}): Promise<void> {
  try {
    const { error } = await supabaseAdmin.from("audit_logs").insert({
      actor_driver_id: input.actor.driverId,
      actor_name: input.actor.name,
      action: `business_program.${input.action}`,
      target_table: "business_programs",
      target_id: input.programId,
      summary: programAuditSummary(input.action, input.before, input.after),
      before_data: input.before,
      after_data: input.after,
    });
    if (error) throw new Error(error.message);
  } catch (e) {
    console.error(
      "[business_program audit] audit_logs 기록 실패(등록·수정은 완료됨)",
      input.action,
      input.programId,
      e,
    );
  }
}
