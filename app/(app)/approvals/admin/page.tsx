import Link from "next/link";
import { redirect } from "next/navigation";
import { enforcePasswordChange, getSession } from "@/app/actions";
import { listStaff, loadAdminData, resolveApprovalMe } from "@/lib/approvalServer";
import { noticeError } from "@/lib/ui";
import AdminClient from "./AdminClient";

// 결재·문서 > 결재 관리(직급 관장 — 로그인 방식과 무관) — 위임전결 표 · 부재(대결) 기간 · 결재선 틀.
export const dynamic = "force-dynamic";

export default async function ApprovalAdminPage() {
  await enforcePasswordChange();
  const session = await getSession();
  if (!session) redirect("/");
  const me = await resolveApprovalMe();
  const shell = (body: React.ReactNode) => (
    <div className="mx-auto w-full max-w-4xl space-y-4 px-4 py-6">
      <Link href="/approvals" className="text-sm text-ink-muted hover:underline">
        ← 결재함
      </Link>
      <h1 className="text-xl font-bold text-ink">결재 관리</h1>
      {body}
    </div>
  );
  if (!me?.isDirector) return shell(<p className={noticeError}>관장(직급)만 볼 수 있습니다.</p>);
  const data = await Promise.all([loadAdminData(), listStaff()]).catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
  if (typeof data === "string") return shell(<p className={noticeError}>불러오지 못했습니다: {data}</p>);
  const [admin, staff] = data;
  return shell(<AdminClient {...admin} staff={staff.map((s) => ({ id: s.id, name: s.name, rank: s.rank }))} />);
}
