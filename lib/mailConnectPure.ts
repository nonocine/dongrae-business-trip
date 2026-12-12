// 메일 연결 — 순수 도우미(서버·테스트 공용, 세션을 읽지 않음).
import type { MailAccountKind } from "@/lib/mailAccounts";

// 돌아갈 곳 — 이 사이트 안의 절대경로만(오픈 리다이렉트 방지). "/\\evil" 같은 꼴도 막습니다.
export function safeMailNext(raw: string | null | undefined, kind: MailAccountKind): string {
  const n = String(raw ?? "").trim();
  if (n.startsWith("/") && !n.startsWith("//") && !n.startsWith("/\\")) return n;
  return kind === "shared" ? "/admin/mail-accounts" : "/profile/mail";
}
