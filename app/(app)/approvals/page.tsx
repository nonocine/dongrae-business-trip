import Link from "next/link";
import { redirect } from "next/navigation";
import { enforcePasswordChange, getSession } from "@/app/actions";
import Tabs from "@/app/components/Tabs";
import type { TabIconName } from "@/app/components/TabIcon";
import { DOC_STATUS_LABEL, DOC_SUBTYPE_LABEL, INBOX_TABS, type InboxKey } from "@/lib/approval";
import { loadInbox, loadInboxCounts, resolveApprovalMe, type InboxRow } from "@/lib/approvalServer";
import { badgeDanger, badgeNavy, badgeNeutral, badgeSuccess, badgeWarning, btnPrimary, btnSecondary, cardCls, inputCls, noticeError } from "@/lib/ui";

// 결재·문서 > 결재함 — 결재할 문서 / 협조 요청 / 공람 / 내가 올린 문서 / 완료 보관함 / 후결 대기(관장).
//   탭은 주소 ?tab= (서버가 그 탭 목록만 읽음). 숫자 배지는 처리할 일(결재·협조·안 읽은 공람·후결).
export const dynamic = "force-dynamic";

const KEYS = new Set(INBOX_TABS.map((t) => t.key));
const ICON: Record<InboxKey, TabIconName> = {
  turn: "stamp",
  cooperate: "handshake",
  viewer: "users",
  mine: "filePen",
  archive: "archive",
  postConfirm: "calendarClock",
};
const MINE_FILTERS = [
  { key: "", label: "전체" },
  { key: "draft", label: "임시저장" },
  { key: "pending", label: "진행" },
  { key: "rejected", label: "반려" },
  { key: "withdrawn", label: "회수" },
  { key: "approved", label: "완료" },
];

export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await enforcePasswordChange();
  const session = await getSession();
  if (!session) redirect("/");
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const me = await resolveApprovalMe();
  if (!me)
    return (
      <div className="mx-auto w-full max-w-5xl px-4 py-6">
        <p className={noticeError}>재직 중인 직원만 볼 수 있습니다.</p>
      </div>
    );

  const counts = await loadInboxCounts(me);
  const requested = one("tab") as InboxKey;
  const fallback: InboxKey = counts.turn ? "turn" : counts.cooperate ? "cooperate" : counts.postConfirm ? "postConfirm" : counts.viewer ? "viewer" : "mine";
  const tab: InboxKey = KEYS.has(requested) ? requested : fallback;
  const thisYear = new Date().getFullYear();
  const filters = { year: Number(one("year")) || undefined, subtype: one("type"), q: one("q"), mineStatus: one("status") };
  const rows = await loadInbox(me, tab, filters).catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
  const visibleTabs = INBOX_TABS.filter((t) => t.key !== "postConfirm" || me.rank === "관장" || counts.postConfirm > 0);
  const badgeOf = (k: InboxKey) => (k === "turn" ? counts.turn : k === "cooperate" ? counts.cooperate : k === "viewer" ? counts.viewer : k === "postConfirm" ? counts.postConfirm : k === "mine" ? counts.rejectedMine : 0);

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 px-4 py-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold text-ink">결재함</h1>
        <div className="flex gap-2">
          {me.isDirector && (
            <Link href="/approvals/admin" className={btnSecondary}>
              위임전결·부재 설정
            </Link>
          )}
          <Link href="/approvals/new" className={btnPrimary}>
            내부기안 작성
          </Link>
        </div>
      </div>

      <Tabs
        ariaLabel="결재함"
        value={tab}
        items={visibleTabs.map((t) => ({
          key: t.key,
          label: t.label,
          icon: ICON[t.key],
          href: `/approvals?tab=${t.key}`,
          badge: badgeOf(t.key),
        }))}
      />

      {tab === "mine" && (
        <nav aria-label="상태" className="flex flex-wrap gap-1 text-sm">
          {MINE_FILTERS.map((f) => (
            <Link
              key={f.key}
              href={`/approvals?tab=mine${f.key ? `&status=${f.key}` : ""}`}
              className={`rounded-full px-3 py-1 ${filters.mineStatus === f.key ? "bg-navy text-white" : "bg-surface text-ink-muted hover:text-ink"}`}
            >
              {f.label}
            </Link>
          ))}
        </nav>
      )}

      {tab === "archive" && (
        <form className="flex flex-wrap items-end gap-2" action="/approvals">
          <input type="hidden" name="tab" value="archive" />
          <label className="text-xs text-ink-muted">
            연도
            <select name="year" defaultValue={filters.year ?? ""} className={`${inputCls} w-28`}>
              <option value="">전체</option>
              {[thisYear + 1, thisYear, thisYear - 1, thisYear - 2].map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-ink-muted">
            종류
            <select name="type" defaultValue={filters.subtype} className={`${inputCls} w-36`}>
              <option value="">전체</option>
              <option value="general">내부기안</option>
              <option value="round_report">회차 결과보고</option>
            </select>
          </label>
          <label className="min-w-48 flex-1 text-xs text-ink-muted">
            제목 검색
            <input name="q" defaultValue={filters.q} className={inputCls} placeholder="제목에 든 말" />
          </label>
          <button className={btnSecondary}>찾기</button>
        </form>
      )}

      {typeof rows === "string" ? (
        <p className={noticeError}>목록을 불러오지 못했습니다: {rows}</p>
      ) : (
        <InboxList rows={rows} tab={tab} />
      )}
    </div>
  );
}

const EMPTY: Record<InboxKey, string> = {
  turn: "지금 결재할 문서가 없습니다.",
  cooperate: "협조 요청이 없습니다.",
  viewer: "공람 문서가 없습니다.",
  mine: "올린 문서가 없습니다. 오른쪽 위 '내부기안 작성'으로 시작하세요.",
  archive: "조건에 맞는 완료 문서가 없습니다.",
  postConfirm: "후결할 문서가 없습니다.",
};

function statusBadge(s: InboxRow["status"]) {
  const cls = s === "approved" ? badgeSuccess : s === "rejected" ? badgeDanger : s === "pending" ? badgeNavy : s === "draft" ? badgeWarning : badgeNeutral;
  return <span className={cls}>{DOC_STATUS_LABEL[s]}</span>;
}

function InboxList({ rows, tab }: { rows: InboxRow[]; tab: InboxKey }) {
  if (!rows.length) return <p className={`${cardCls} text-sm text-ink-muted`}>{EMPTY[tab]}</p>;
  return (
    <ul className={`${cardCls} divide-y divide-rule/70 p-0`}>
      {rows.map((r) => (
        <li key={r.id}>
          <Link
            href={r.status === "draft" ? `/approvals/new?id=${r.id}` : `/approvals/${r.id}`}
            className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 hover:bg-surface"
          >
            {statusBadge(r.status)}
            {r.subtype === "round_report" && <span className={badgeNeutral}>{DOC_SUBTYPE_LABEL.round_report}</span>}
            {r.tag && <span className={r.tag === "읽지 않음" || r.tag === "대결 가능" || r.tag === "후결 대기" ? badgeWarning : badgeNeutral}>{r.tag}</span>}
            <span className="min-w-0 flex-1 truncate font-medium text-ink">{r.title || "(제목 없음)"}</span>
            <span className="text-xs text-ink-muted">
              {r.doc_no_label ? `${r.doc_no_label} · ` : ""}
              {r.drafter_name ?? ""}
              {r.status === "pending" && r.current ? ` · 결재 중: ${r.current}` : ""}
              {r.date ? ` · ${fmtDate(r.date)}` : ""}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function fmtDate(iso: string) {
  const d = new Date(iso);
  return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric" }).format(d);
}
