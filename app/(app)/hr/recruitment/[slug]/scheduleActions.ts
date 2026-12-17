"use server";

// 면접 개인별 시간 배정 저장(2026-12) — 관장·부장만.
import { revalidatePath } from "next/cache";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { requireHrAdmin } from "@/app/(app)/hr/actions";
import {
  validateInterviewSchedule,
  type InterviewSchedule,
} from "@/lib/recruitmentInterviewSchedule";

export async function saveInterviewSchedule(
  slug: string,
  input: InterviewSchedule
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const me = await requireHrAdmin("recruitment");
    if (!me.isM0) return { ok: false, message: "면접 일정은 관장·부장만 정할 수 있습니다." };
    const schedule: InterviewSchedule = {
      date: String(input.date ?? "").trim(),
      start: String(input.start ?? "").trim(),
      interval: Number(input.interval),
      place: String(input.place ?? "").trim().slice(0, 100),
      note: String(input.note ?? "").trim().slice(0, 200),
    };
    const bad = validateInterviewSchedule(schedule);
    if (bad) return { ok: false, message: bad };
    const { data, error } = await supabaseAdmin
      .from("recruitment_postings")
      .update({ interview_schedule: schedule })
      .eq("slug", String(slug ?? "").trim())
      .select("id");
    if (error) return { ok: false, message: error.message };
    if (!data || data.length === 0) return { ok: false, message: "공고를 찾을 수 없습니다." };
    revalidatePath(`/hr/recruitment/${slug}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}
