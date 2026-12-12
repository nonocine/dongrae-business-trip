import Link from "next/link";
import { redirect } from "next/navigation";
import { enforcePasswordChange, getSession } from "@/app/actions";
import { resolveApprovalMe } from "@/lib/approvalServer";
import { loadDocTemplatesFor, loadSharedTemplates } from "@/lib/approvalDocTemplates";
import { noticeError } from "@/lib/ui";
import TemplatesClient from "./TemplatesClient";

// 결재·문서 > 문서 양식 — 공용 양식(관장이 고침, 직원은 보기) · 내 양식(본인이 고침).
export const dynamic = "force-dynamic";

export default async function DocTemplatesPage() {
  await enforcePasswordChange();
  const session = await getSession();
  if (!session) redirect("/");
  const me = await resolveApprovalMe();
  const shell = (body: React.ReactNode) => (
    <div className="mx-auto w-full max-w-6xl space-y-4 px-4 py-6">
      <Link href="/approvals" className="text-sm text-ink-muted hover:underline">
        ← 결재함
      </Link>
      <h1 className="text-xl font-bold text-ink">문서 양식</h1>
      {body}
    </div>
  );
  if (!me) return shell(<p className={noticeError}>재직 중인 직원만 쓸 수 있습니다.</p>);
  const data = await Promise.all([me.isDirector ? loadSharedTemplates() : Promise.resolve(null), loadDocTemplatesFor(me)]).catch((e: unknown) =>
    e instanceof Error ? e.message : String(e),
  );
  if (typeof data === "string") return shell(<p className={noticeError}>불러오지 못했습니다: {data}</p>);
  const [sharedAll, usable] = data;
  const shared = sharedAll ?? usable.filter((t) => t.owner_driver_id === null);
  const mine = usable.filter((t) => t.owner_driver_id === me.driverId);
  return shell(<TemplatesClient isDirector={me.isDirector} shared={shared} mine={mine} />);
}
