// =====================================================================
// 전자결재(내부기안) — 결재 엔진 판단(순수 모듈, DB·세션 없음). 화면·서버·테스트 공용.
//
//   planAction(문서 상태, 사람, 동작, 규칙) → 바꿀 것(문서·결재 줄·이력·알림) 또는 오류.
//   서버(lib/approvalServer)는 결과를 DB 함수 approval_apply 로 '한 묶음' 반영합니다.
//
//   규칙(설계_결재판_2027):
//     · 상신: 기안 줄 승인(도장) · 첫 결재 줄 pending · 협조 줄은 모두 pending(병렬 — 결재 진행을 막지 않음).
//     · 승인: 자기 차례(pending) 결재자만. 다음 결재 줄 pending, 마지막이면 문서 승인 + 문서번호.
//     · 전결: 결재자 직급 = 위임전결 표의 final_rank 이면 — 뒤 결재 줄은 건너뜀(after_final), 문서 승인.
//     · 대결: 지금이 부재 기간이고 부재자 줄이 pending 이면 대결자가 — acted_as proxy, 부재자는 '후결 대기'.
//     · 반려: 사유 필수, 문서 반려. 협조: 의견만(문서 진행과 무관), 완료 때 미응답은 미응답 표시.
//     · 회수: 첫 결재 전 기안자만. 관장도 남의 차례를 대신 결재할 수 없음(대결 규칙 제외).
// =====================================================================

import { sealDocTypeLabel } from "./sealRegister";

export type ApprovalRole = "draft" | "approve" | "cooperate";
export type LineStatus = "waiting" | "pending" | "approved" | "rejected" | "skipped";
export type DocStatus = "draft" | "pending" | "approved" | "rejected" | "withdrawn" | "canceled";
export type ActedAs = "normal" | "final" | "proxy";
export type DocSubtype = "general" | "round_report" | "expense_cause" | "expense_pay" | "budget_change" | "budget_version" | "revenue" | `seal_${string}`; // seal_<직인 증서 종류> = 직인사용대장 발급 결재
export type Retention = "permanent" | "10y" | "5y" | "1y";
export type OrgUnit = "G1" | "G2" | "G3"; // 회계 단위 — 이름·사용 여부는 회계 설정(finance_org_units)

export const DOC_STATUS_LABEL: Record<DocStatus, string> = {
  draft: "임시저장",
  pending: "진행 중",
  approved: "완료",
  rejected: "반려",
  withdrawn: "회수",
  canceled: "취소",
};
export const DOC_SUBTYPE_LABEL: Record<"general" | "round_report", string> = { general: "내부기안", round_report: "회차 결과보고" };
// DB 값 → 화면 종류(모르는 값은 일반 기안).
export function normalizeSubtype(v: unknown): DocSubtype {
  if (v === "round_report" || v === "expense_cause" || v === "expense_pay" || v === "budget_change" || v === "budget_version" || v === "revenue") return v;
  if (typeof v === "string" && /^seal_[a-z_]{2,30}$/.test(v)) return v as DocSubtype;
  return "general";
}
export const isSealSubtype = (s: string | null | undefined): boolean => !!s && s.startsWith("seal_");
export const isExpenseSubtype = (s: string | null | undefined): boolean => s === "expense_cause" || s === "expense_pay";
export const isRevenueSubtype = (s: string | null | undefined): boolean => s === "revenue";
// 다른 기능이 만든 문서(직인·지출결의) — 결재판에서 재기안하지 않고 그 기능 화면에서 고쳐 다시 올림.
export const isBudgetSubtype = (s: string | null | undefined): boolean => s === "budget_change" || s === "budget_version";
export const isLinkedSubtype = (s: string | null | undefined): boolean => isSealSubtype(s) || isExpenseSubtype(s) || isBudgetSubtype(s) || isRevenueSubtype(s);
export function subtypeLabel(s: string): string {
  if (s === "round_report" || s === "general") return DOC_SUBTYPE_LABEL[s];
  if (isSealSubtype(s)) return `직인 발급 · ${sealDocTypeLabel(s.slice(5))}`;
  if (s === "expense_cause") return "지출결의 · 원인행위";
  if (s === "expense_pay") return "지출결의 · 지출";
  if (s === "budget_change") return "예산 변경";
  if (s === "revenue") return "수입결의";
  if (s === "budget_version") return "예산안(본예산·추경)";
  return s;
}
export const RETENTIONS: { value: Retention; label: string }[] = [
  { value: "permanent", label: "영구" },
  { value: "10y", label: "10년" },
  { value: "5y", label: "5년" },
  { value: "1y", label: "1년" },
];
export const ORG_UNITS: { value: OrgUnit; label: string }[] = [
  { value: "G1", label: "동래구청소년센터" },
  { value: "G3", label: "방과후아카데미" },
  { value: "G2", label: "공모사업" },
];
export const APPROVER_RANKS = ["팀장", "부장", "관장"] as const;

export type ApprovalLine = {
  id: string;
  seq: number;
  role: ApprovalRole;
  slot_label: string | null;
  approver_driver_id: string | null;
  approver_name: string | null;
  approver_rank: string | null;
  status: LineStatus;
  acted_as: ActedAs;
  decided_at: string | null;
  comment: string | null;
  stamp_path: string | null;
  proxy_for_driver_id: string | null;
  proxy_for_name: string | null;
  post_confirmed_at: string | null;
  skip_reason: string | null;
};

export type ApprovalDocState = {
  id: string;
  status: DocStatus;
  drafter_driver_id: string | null;
  updated_at: string;
  lines: ApprovalLine[];
  viewerIds?: string[];
};

export type Actor = { driverId: string; name: string; rank: string | null; stampPath: string | null };
export type Absence = { absent_driver_id: string; delegate_driver_id: string; start_at: string; end_at: string };
export type EngineRules = { now: string; finalRank: string | null; absences: Absence[] };

export type ActionKind = "submit" | "approve" | "final" | "proxy" | "reject" | "cooperate" | "withdraw" | "post_confirm";
export const ACTION_LABEL: Record<ActionKind, string> = {
  submit: "상신",
  approve: "승인",
  final: "전결",
  proxy: "대결",
  reject: "반려",
  cooperate: "협조 의견",
  withdraw: "회수",
  post_confirm: "후결 확인",
};

export type LinePatch = { id: string } & Partial<Omit<ApprovalLine, "id" | "seq" | "role" | "slot_label">> & { is_delegated_final?: boolean };
export type EventRow = { action: string; line_id: string | null; actor_driver_id: string | null; actor_name: string; comment: string | null };
export type NotifyKind = "turn" | "rejected" | "completed" | "cooperate" | "viewer" | "post_confirm";
export type Notify = { kind: NotifyKind; driverIds: string[] };
export type Plan = {
  docPatch: { status?: DocStatus; submitted_at?: string; completed_at?: string; withdrawn_at?: string };
  linePatches: LinePatch[];
  events: EventRow[];
  issueNumber: boolean;
  notify: Notify[];
  summary: string;
};
export type PlanResult = { ok: true; plan: Plan } | { ok: false; message: string };

// ---------------------------------------------------------------------
const bySeq = (a: ApprovalLine, b: ApprovalLine) => a.seq - b.seq;
export const approveLines = (lines: ApprovalLine[]) => lines.filter((l) => l.role === "approve").sort(bySeq);
export const cooperateLines = (lines: ApprovalLine[]) => lines.filter((l) => l.role === "cooperate").sort(bySeq);
export const draftLine = (lines: ApprovalLine[]) => lines.find((l) => l.role === "draft") ?? null;
export const currentApproveLine = (lines: ApprovalLine[]) => approveLines(lines).find((l) => l.status === "pending") ?? null;

// 지금 부재 중인 사람의 대결자인가.
export function activeAbsence(absences: Absence[], absentId: string | null, delegateId: string, now: string): Absence | null {
  if (!absentId) return null;
  const t = Date.parse(now);
  return (
    absences.find(
      (a) => a.absent_driver_id === absentId && a.delegate_driver_id === delegateId && Date.parse(a.start_at) <= t && t < Date.parse(a.end_at),
    ) ?? null
  );
}

const fail = (message: string): PlanResult => ({ ok: false, message });
const ev = (action: string, actor: Actor, line: ApprovalLine | null, comment: string | null = null): EventRow => ({
  action,
  line_id: line?.id ?? null,
  actor_driver_id: actor.driverId,
  actor_name: actor.name,
  comment,
});

// 결재 줄 하나를 끝낸 뒤 — 다음 결재 줄 pending, 없으면 문서 완료(번호·완료 알림·공람 알림).
function advance(doc: ApprovalDocState, done: ApprovalLine, now: string, plan: Plan, skipRest: boolean) {
  const rest = approveLines(doc.lines).filter((l) => l.seq > done.seq && l.status === "waiting");
  if (skipRest) {
    for (const l of rest) plan.linePatches.push({ id: l.id, status: "skipped", skip_reason: "after_final" });
  } else if (rest.length > 0) {
    plan.linePatches.push({ id: rest[0].id, status: "pending" });
    if (rest[0].approver_driver_id) plan.notify.push({ kind: "turn", driverIds: [rest[0].approver_driver_id] });
    return;
  }
  plan.docPatch.status = "approved";
  plan.docPatch.completed_at = now;
  plan.issueNumber = true;
  if (doc.drafter_driver_id) plan.notify.push({ kind: "completed", driverIds: [doc.drafter_driver_id] });
  if (doc.viewerIds?.length) plan.notify.push({ kind: "viewer", driverIds: doc.viewerIds });
}

function emptyPlan(summary: string): Plan {
  return { docPatch: {}, linePatches: [], events: [], issueNumber: false, notify: [], summary };
}

// 결재선 점검(상신 전) — 문서 상태와 상관없는 모양 검사.
export function checkLineShape(lines: ApprovalLine[], drafterId: string | null): string | null {
  const approves = approveLines(lines);
  if (!draftLine(lines)) return "기안(담당) 줄이 없습니다.";
  if (approves.length === 0) return "결재자를 한 명 이상 넣으세요.";
  const all = [...approves, ...cooperateLines(lines)];
  if (all.some((l) => !l.approver_driver_id)) return "결재선에 사람이 비어 있는 칸이 있습니다.";
  if (approves.some((l) => l.approver_driver_id === drafterId)) return "기안자는 결재자로 넣을 수 없습니다.";
  const ids = approves.map((l) => l.approver_driver_id);
  if (new Set(ids).size !== ids.length) return "같은 사람이 결재선에 두 번 있습니다.";
  return null;
}

export function planAction(
  doc: ApprovalDocState,
  actor: Actor,
  action: ActionKind,
  rules: EngineRules,
  opts: { lineId?: string; comment?: string | null } = {},
): PlanResult {
  const now = rules.now;
  const comment = opts.comment?.trim() || null;
  const cur = currentApproveLine(doc.lines);
  const isDrafter = !!doc.drafter_driver_id && doc.drafter_driver_id === actor.driverId;

  switch (action) {
    case "submit": {
      if (doc.status !== "draft") return fail("임시저장 문서만 상신할 수 있습니다.");
      if (!isDrafter) return fail("기안자만 상신할 수 있습니다.");
      const shape = checkLineShape(doc.lines, doc.drafter_driver_id);
      if (shape) return fail(shape);
      const plan = emptyPlan("상신");
      const dl = draftLine(doc.lines)!;
      plan.linePatches.push({ id: dl.id, status: "approved", decided_at: now, stamp_path: actor.stampPath, acted_as: "normal" });
      const [first, ...rest] = approveLines(doc.lines);
      plan.linePatches.push({ id: first.id, status: "pending" });
      for (const l of rest) plan.linePatches.push({ id: l.id, status: "waiting" });
      const coops = cooperateLines(doc.lines);
      for (const l of coops) plan.linePatches.push({ id: l.id, status: "pending" });
      plan.docPatch = { status: "pending", submitted_at: now };
      plan.events.push(ev("submit", actor, dl));
      plan.notify.push({ kind: "turn", driverIds: [first.approver_driver_id!] });
      if (coops.length) plan.notify.push({ kind: "cooperate", driverIds: coops.map((l) => l.approver_driver_id!) });
      return { ok: true, plan };
    }

    case "approve":
    case "final": {
      if (doc.status !== "pending") return fail("진행 중인 문서가 아닙니다.");
      if (!cur || cur.approver_driver_id !== actor.driverId) return fail("지금 내 결재 차례가 아닙니다.");
      if (action === "final") {
        if (!rules.finalRank || actor.rank !== rules.finalRank) return fail("이 문서는 내 직급으로 전결할 수 없습니다(위임전결 표).");
        const later = approveLines(doc.lines).filter((l) => l.seq > cur.seq && l.status === "waiting");
        if (later.length === 0) return fail("뒤에 결재자가 없어 전결할 필요가 없습니다 — 승인하세요.");
      }
      const plan = emptyPlan(action === "final" ? "전결" : "승인");
      plan.linePatches.push({
        id: cur.id,
        status: "approved",
        decided_at: now,
        stamp_path: actor.stampPath,
        comment,
        acted_as: action === "final" ? "final" : "normal",
        ...(action === "final" ? { is_delegated_final: true } : {}),
      });
      plan.events.push(ev(action, actor, cur, comment));
      advance(doc, cur, now, plan, action === "final");
      return { ok: true, plan };
    }

    case "proxy": {
      if (doc.status !== "pending") return fail("진행 중인 문서가 아닙니다.");
      if (!cur) return fail("결재할 줄이 없습니다.");
      if (cur.approver_driver_id === actor.driverId) return fail("내 차례에는 승인을 쓰세요.");
      if (!activeAbsence(rules.absences, cur.approver_driver_id, actor.driverId, now))
        return fail("지금은 대결할 수 없습니다(부재 기간·대결자 지정 확인).");
      const plan = emptyPlan(`대결(${cur.approver_name ?? ""} 대신)`);
      plan.linePatches.push({
        id: cur.id,
        status: "approved",
        decided_at: now,
        stamp_path: actor.stampPath,
        comment,
        acted_as: "proxy",
        approver_driver_id: actor.driverId,
        approver_name: actor.name,
        approver_rank: actor.rank,
        proxy_for_driver_id: cur.approver_driver_id,
        proxy_for_name: cur.approver_name,
      });
      plan.events.push(ev("proxy", actor, cur, comment));
      if (cur.approver_driver_id) plan.notify.push({ kind: "post_confirm", driverIds: [cur.approver_driver_id] });
      advance(doc, cur, now, plan, false);
      return { ok: true, plan };
    }

    case "reject": {
      if (doc.status !== "pending") return fail("진행 중인 문서가 아닙니다.");
      if (!cur || cur.approver_driver_id !== actor.driverId) return fail("지금 내 결재 차례가 아닙니다.");
      if (!comment) return fail("반려 사유를 적어 주세요.");
      const plan = emptyPlan("반려");
      plan.linePatches.push({ id: cur.id, status: "rejected", decided_at: now, comment });
      plan.docPatch = { status: "rejected" };
      plan.events.push(ev("reject", actor, cur, comment));
      if (doc.drafter_driver_id) plan.notify.push({ kind: "rejected", driverIds: [doc.drafter_driver_id] });
      return { ok: true, plan };
    }

    case "cooperate": {
      if (doc.status !== "pending") return fail("진행 중인 문서에만 협조 의견을 낼 수 있습니다.");
      const line = cooperateLines(doc.lines).find(
        (l) => l.status === "pending" && l.approver_driver_id === actor.driverId && (!opts.lineId || l.id === opts.lineId),
      );
      if (!line) return fail("나에게 온 협조 요청이 없습니다.");
      const plan = emptyPlan("협조");
      plan.linePatches.push({ id: line.id, status: "approved", decided_at: now, stamp_path: actor.stampPath, comment: comment ?? "이의 없음" });
      plan.events.push(ev("cooperate", actor, line, comment ?? "이의 없음"));
      return { ok: true, plan };
    }

    case "withdraw": {
      if (doc.status !== "pending") return fail("진행 중인 문서만 회수할 수 있습니다.");
      if (!isDrafter) return fail("기안자만 회수할 수 있습니다.");
      if (approveLines(doc.lines).some((l) => l.status === "approved")) return fail("이미 결재가 시작돼 회수할 수 없습니다.");
      const plan = emptyPlan("회수");
      for (const l of [...approveLines(doc.lines), ...cooperateLines(doc.lines)])
        if (l.status === "pending" || l.status === "waiting") plan.linePatches.push({ id: l.id, status: "skipped", skip_reason: "withdrawn" });
      plan.docPatch = { status: "withdrawn", withdrawn_at: now };
      plan.events.push(ev("withdraw", actor, null));
      return { ok: true, plan };
    }

    case "post_confirm": {
      const line = approveLines(doc.lines).find(
        (l) => l.acted_as === "proxy" && l.proxy_for_driver_id === actor.driverId && !l.post_confirmed_at && (!opts.lineId || l.id === opts.lineId),
      );
      if (!line) return fail("후결할 문서가 아닙니다.");
      const plan = emptyPlan("후결 확인");
      plan.linePatches.push({ id: line.id, post_confirmed_at: now });
      plan.events.push(ev("post_confirm", actor, line, comment));
      return { ok: true, plan };
    }
  }
}

// 화면 단추 — 지금 이 사람이 할 수 있는 동작(planAction 이 통과하는 것만).
//   반려·협조는 사유/의견 없이 판정하려고 임시 글을 넣어 봅니다.
export function availableActions(doc: ApprovalDocState, actor: Actor, rules: EngineRules): ActionKind[] {
  const all: ActionKind[] = ["submit", "approve", "final", "proxy", "reject", "cooperate", "withdraw", "post_confirm"];
  return all.filter((a) => planAction(doc, actor, a, rules, { comment: a === "reject" ? "확인" : null }).ok);
}

// 협조 줄 표시 — 완료된 문서에서 아직 pending 이면 '미응답'.
export function cooperateLabel(line: ApprovalLine, docStatus: DocStatus): string {
  if (line.status === "approved") return "의견 있음";
  if (line.status === "skipped") return "회수됨";
  if (line.status === "pending") return docStatus === "pending" ? "의견 대기" : "미응답";
  return "대기";
}

// 결재 칸 표시 — 승인/전결/대결/후결/반려/대기.
export function lineMark(line: ApprovalLine): string {
  if (line.status === "rejected") return "반려";
  if (line.status === "skipped") return line.skip_reason === "after_final" ? "전결로 생략" : "생략";
  if (line.status === "approved") {
    if (line.acted_as === "final") return "전결";
    if (line.acted_as === "proxy") return line.post_confirmed_at ? "대결 · 후결 확인" : "대결 · 후결 대기";
    return line.role === "draft" ? "기안" : "승인";
  }
  if (line.status === "pending") return "결재 중";
  return "대기";
}

// 전자결재 관리 권한 — 직급 '관장'(drivers.rank). 메뉴(show: director)·화면·서버 액션이 같은 판정.
export const isDirectorRank = (rank: string | null | undefined) => rank === "관장";

// ---------------------------------------------------------------------
// 결재선 자동 제안 — 기안자 직급 기준.
//   팀원: 소속 팀장 → 부장 → 관장 / 팀장: 부장 → 관장 / 부장: 관장 / 관장: (비움 — 직접 고름).
//   소속 팀은 인사발령(employee_profiles.appointments 의 지금 유효한 확정 발령 department)으로 찾고,
//   이름이 다르게 저장된 같은 팀은 아래 묶음 표로 맞춥니다. 못 찾으면 팀장 칸을 비워 직접 고르게.
// ---------------------------------------------------------------------
export type StaffRef = { id: string; name: string; rank: string | null; department: string | null };
export type SuggestedLine = { approvers: (StaffRef | null)[]; missingTeamLead: boolean };

// 같은 팀으로 볼 부서명 묶음 — 첫 이름이 대표. 공백은 무시하고 비교합니다.
//   (2026-12 실제 부서명: 교육문화사업팀 · 청소년사업팀 · 방과후아카데미팀 · 청소년방과후아카데미)
//   직원 데이터는 그대로 두고 비교할 때만 맞춥니다. 새 표기가 생기면 여기에 더하세요.
export const DEPARTMENT_GROUPS: readonly (readonly string[])[] = [
  ["방과후아카데미팀", "청소년방과후아카데미", "방과후아카데미"],
];

const squash = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, "");
const DEPT_KEY = new Map(DEPARTMENT_GROUPS.flatMap((g) => g.map((name) => [squash(name), squash(g[0])] as const)));
// 비교용 팀 열쇠 — 묶음에 있으면 대표 이름, 없으면 공백 뺀 원래 이름.
export function teamKey(dept: string | null | undefined): string {
  const s = squash(dept);
  return DEPT_KEY.get(s) ?? s;
}
const normDept = teamKey;

export function suggestApprovers(drafter: StaffRef, staff: StaffRef[]): SuggestedLine {
  const one = (rank: string) => staff.find((s) => s.rank === rank && s.id !== drafter.id) ?? null;
  const director = one("관장");
  const head = one("부장");
  if (drafter.rank === "관장") return { approvers: [], missingTeamLead: false };
  if (drafter.rank === "부장") return { approvers: [director], missingTeamLead: false };
  if (drafter.rank === "팀장") return { approvers: [head, director], missingTeamLead: false };
  const dept = normDept(drafter.department);
  const lead = dept ? staff.find((s) => s.rank === "팀장" && normDept(s.department) === dept) ?? null : null;
  return { approvers: [lead, head, director], missingTeamLead: !lead };
}

// 결재 칸 이름 — 담당(기안) | 직급.
export function slotLabelFor(role: ApprovalRole, rank: string | null): string {
  if (role === "draft") return "담당";
  if (role === "cooperate") return "협조";
  return rank || "결재";
}

// 결재함 묶음(ERP 전자결재 목록과 같은 갈래) — 한 문서가 여러 칸에 들 수 있음.
//   all 전체(볼 수 있는 문서) · mine MY 기안 · turn MY 결재대기(대결 가능 포함) · rejected MY 반려(내 문서)
//   done MY 완료(내가 기안·결재·협조한 완료 문서) · cooperate 협조 요청 · viewer 공람 · postConfirm 후결 대기
export type InboxKey = "all" | "mine" | "turn" | "rejected" | "done" | "cooperate" | "viewer" | "postConfirm";
export const INBOX_TABS: { key: InboxKey; label: string }[] = [
  { key: "all", label: "전체" },
  { key: "mine", label: "MY 기안" },
  { key: "turn", label: "MY 결재대기" },
  { key: "rejected", label: "MY 반려" },
  { key: "done", label: "MY 완료" },
  { key: "cooperate", label: "협조 요청" },
  { key: "viewer", label: "공람" },
  { key: "postConfirm", label: "후결 대기" },
];
// 연도·검색을 거는 갈래(나머지는 '지금 할 일'이라 연도와 무관하게 다 보임).
export const YEAR_FILTERED_TABS: ReadonlySet<InboxKey> = new Set(["all", "mine", "rejected", "done"]);

// ERP 목록 상태 배지 — 작성/진행/반려/완료(회수·취소는 그대로).
export const LIST_STATUS_LABEL: Record<DocStatus, string> = {
  draft: "작성",
  pending: "진행",
  approved: "완료",
  rejected: "반려",
  withdrawn: "회수",
  canceled: "취소",
};

// 날짜 'YYYY.MM.DD'(한국 시간). 끝에 점을 붙이면 공문 표기 'YYYY.MM.DD.'.
export function ymdDot(iso: string | null | undefined, trailingDot = false): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const k = new Date(t + 9 * 3600_000);
  const s = `${k.getUTCFullYear()}.${String(k.getUTCMonth() + 1).padStart(2, "0")}.${String(k.getUTCDate()).padStart(2, "0")}`;
  return trailingDot ? `${s}.` : s;
}

// 결재 칸 머리 — '협조김혜지팀장' · '담당김민정팀원' · '결재박준우팀장'(구분+이름+직급).
export function stampHeader(line: Pick<ApprovalLine, "role" | "acted_as" | "approver_name" | "approver_rank" | "proxy_for_name" | "slot_label">) {
  const kind = line.role === "cooperate" ? "협조" : line.role === "draft" ? "담당" : "결재";
  return { kind, name: line.approver_name ?? "", rank: line.approver_rank ?? "" };
}

// 목록·결재판의 결재 칸 차례 — 협조 → 담당 → 결재(ERP 목록과 같은 순서).
export function listStampOrder<L extends Pick<ApprovalLine, "role" | "seq">>(lines: L[]): L[] {
  const by = (role: ApprovalRole) => lines.filter((l) => l.role === role).sort((a, b) => a.seq - b.seq);
  return [...by("cooperate"), ...by("draft"), ...by("approve")];
}

// 관련근거 한 줄 — '관련근거 : 동래26-1470(2026.12.03.)호 [제목]'.
export function relatedBasisValue(ref: { doc_no_label: string | null; completed_at: string | null; title: string }): string {
  const no = ref.doc_no_label ?? "번호 없음";
  const day = ymdDot(ref.completed_at, true);
  return `${no}${day ? `(${day})` : ""}호 [${ref.title}]`;
}
export function relatedBasisText(ref: { doc_no_label: string | null; completed_at: string | null; title: string }): string {
  return `관련근거 : ${relatedBasisValue(ref)}`;
}
export function relatedBasisHtml(ref: { doc_no_label: string | null; completed_at: string | null; title: string }): string {
  return `<p>${escapeHtml(relatedBasisText(ref))}</p>`;
}

// 인쇄·PDF 파일 이름 — '번호_제목_기안자_YYYYMMDD'(ERP 와 같게). 파일 이름에 못 쓰는 글자는 뺌.
export function printFileName(doc: { doc_no_label: string | null; title: string; drafter_name: string | null; completed_at: string | null; submitted_at: string | null; created_at: string }): string {
  const day = ymdDot(doc.completed_at ?? doc.submitted_at ?? doc.created_at).replaceAll(".", "");
  const clean = (s: string) => s.replace(/[\\/:*?"<>|\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
  return [doc.doc_no_label ?? "미발번", clean(doc.title).slice(0, 80), doc.drafter_name ?? "", day].map(clean).filter(Boolean).join("_");
}

// 문서를 볼 수 있는가 — 공개 완료 문서는 직원 누구나, 그 밖은 기안자·결재선·공람자·관장.
export function canViewDoc(
  doc: { status: DocStatus; visibility: "public" | "secret"; drafter_driver_id: string | null },
  me: { driverId: string | null; isDirector: boolean },
  involved: boolean,
): boolean {
  if (doc.drafter_driver_id && doc.drafter_driver_id === me.driverId) return true;
  if (doc.status === "draft") return false;
  if (involved) return true;
  if (me.isDirector) return true;
  return doc.visibility === "public" && doc.status === "approved";
}

// 글 → 본문 HTML(줄마다 문단). 회차 결과보고처럼 글로 만든 문서를 결재판에 보일 때.
const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export function textToHtml(text: string): string {
  return text
    .split(/\n/)
    .map((l) => `<p>${escapeHtml(l) || "<br>"}</p>`)
    .join("");
}
