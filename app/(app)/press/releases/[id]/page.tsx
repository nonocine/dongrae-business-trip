import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { enforcePasswordChange, isManagerAdmin } from "@/app/actions";
import { isUuid, loadDriverEmail, resolveApprovalMe } from "@/lib/approvalServer";
import { listSends, loadRelease, loadReportersForSend } from "@/lib/pressRelease";
import { linkCls } from "@/lib/ui";
import ReleaseEditor from "./ReleaseEditor";

export const dynamic = "force-dynamic";
// AI 초안·묶음 발송 한 번이 길 수 있어 넉넉히.
export const maxDuration = 300;

export default async function PressReleasePage({ params }: { params: Promise<{ id: string }> }) {
  await enforcePasswordChange();
  if (!(await isManagerAdmin())) redirect("/");
  const { id } = await params;
  const isNew = id === "new";
  if (!isNew && !isUuid(id)) notFound();
  const [release, sends, reporters, me] = await Promise.all([
    isNew ? Promise.resolve(null) : loadRelease(id),
    isNew ? Promise.resolve([]) : listSends(id),
    loadReportersForSend(),
    resolveApprovalMe(),
  ]);
  if (!isNew && !release) notFound();
  const myEmail = me ? await loadDriverEmail(me.driverId) : null;
  return (
    <div className="mx-auto w-full max-w-[1400px] space-y-3 px-3 py-6 sm:px-4">
      <Link href="/press/releases" className="text-sm text-ink-muted hover:underline">
        ← 보도자료 목록
      </Link>
      <ReleaseEditor release={release} sends={sends} reporters={reporters} myEmail={myEmail} />
      <p className="text-xs text-ink-muted">
        기자 이름·언론사·태그는{" "}
        <Link href="/press" className={linkCls}>
          보도자료 기자
        </Link>
        에서 고칩니다.
      </p>
    </div>
  );
}
