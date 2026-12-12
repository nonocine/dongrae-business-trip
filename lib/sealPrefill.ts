// 회차 명단 → 직인 증서 새 신청 채우기(서버 전용). 이름·학교만 씀(연락처·주소 없음).
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isUuid } from "@/lib/approvalServer";
import { loadRound, loadRoundOwner } from "@/lib/businessRoundData";
import type { SealPrefill } from "@/app/(app)/seal-register/SealRequestForm";

const dot = (ymd: string | null | undefined) => {
  const m = String(ymd ?? "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}. ${Number(m[2])}. ${Number(m[3])}.` : "";
};

export async function loadRoundPrefill(roundId: string): Promise<(SealPrefill & { label: string }) | null> {
  if (!isUuid(roundId)) return null;
  const round = await loadRound(roundId);
  if (!round) return null;
  const owner = await loadRoundOwner(round.program_year_id);
  const { data, error } = await supabaseAdmin
    .from("business_participants")
    .select("id, name, school, grade, sort_order")
    .eq("round_id", roundId)
    .order("sort_order", { ascending: true })
    .order("name", { ascending: true })
    .limit(200);
  if (error) throw new Error(error.message);
  const name = `${owner?.program_name ?? ""} ${round.title}`.trim();
  const start = round.start_date ?? null;
  const end = round.end_date ?? null;
  const period = start ? (end && end !== start ? `${dot(start)} ~ ${dot(end)}` : dot(start)) : "";
  const people = ((data ?? []) as { id: string; name: string | null; school: string | null }[])
    .filter((p) => (p.name ?? "").trim())
    .map((p) => ({
      name: String(p.name).trim(),
      participantId: p.id,
      values: { 소속: p.school?.trim() ?? "", 학교: p.school?.trim() ?? "" },
    }));
  return {
    label: name,
    purpose: `${name} 참여자 발급`,
    common: { 과정명: name, 활동명: name, 행사명: name, 교육기간: period, 활동기간: period, 활동일시: start ?? "", 참가일시: start ?? "" },
    people,
  };
}
