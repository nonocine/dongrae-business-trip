// 공용 메일 '할 일' 숫자·최근 메일 — 서버 전용(service_role).
//   * 소통·홍보 문 배지(사이드바·문 타일·말풍선)와 첫 화면 '공용 메일' 카드가 같은 함수를 씁니다(lib/mail 정의 참고).
//   * cache() 로 한 요청에 한 번만 셉니다(레이아웃·첫 화면이 같이 불러도).
import { cache } from "react";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { resolveMailAccess } from "@/lib/mailAccess";
import { mailRecentSinceIso, toMailSource, type MailSource, type MailTodoCounts } from "@/lib/mail";

export const getMailTodoCounts = cache(async (): Promise<(MailTodoCounts & { me: string }) | null> => {
  const ctx = await resolveMailAccess().catch(() => null);
  if (!ctx) return null;
  const open = () =>
    supabaseAdmin
      .from("mail_messages")
      .select("id", { count: "exact", head: true })
      .is("deleted_at", null)
      .neq("status", "done")
      .gte("received_at", mailRecentSinceIso(new Date()));
  const [mine, unassigned] = await Promise.all([open().eq("assignee_name", ctx.name), open().eq("assignee_name", "")]);
  if (mine.error || unassigned.error) return null;
  return { me: ctx.name, mine: mine.count ?? 0, unassigned: unassigned.count ?? 0 };
});

export type HomeSharedMailItem = {
  id: string;
  from: string;
  subject: string;
  received_at: string | null;
  source: MailSource;
  unopened: boolean;
};

export async function listRecentSharedMail(limit = 5): Promise<HomeSharedMailItem[] | null> {
  const ctx = await resolveMailAccess().catch(() => null);
  if (!ctx) return null;
  const { data, error } = await supabaseAdmin
    .from("mail_messages")
    .select("id, from_name, from_email, subject, received_at, source, opened_at")
    .is("deleted_at", null)
    .order("received_at", { ascending: false, nullsFirst: false })
    .limit(limit);
  if (error) return [];
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    id: String(r.id),
    from: String(r.from_name || r.from_email || ""),
    subject: String(r.subject ?? ""),
    received_at: (r.received_at as string | null) ?? null,
    source: toMailSource(r.source),
    unopened: !r.opened_at,
  }));
}
