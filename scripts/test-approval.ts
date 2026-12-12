// 전자결재 엔진 단위 테스트 — npm run test:approval
//   일반 · 전결 · 대결 · 후결 · 반려 · 회수 · 협조 병렬 · 권한(남의 차례 금지) · 결재선 제안.
import assert from "node:assert/strict";
import {
  availableActions,
  cooperateLabel,
  lineMark,
  planAction,
  suggestApprovers,
  canViewDoc,
  isDirectorRank,
  teamKey,
  listStampOrder,
  printFileName,
  relatedBasisHtml,
  relatedBasisText,
  ymdDot,
  type Actor,
  type ApprovalDocState,
  type ApprovalLine,
  type EngineRules,
  type Plan,
} from "../lib/approval";

const NOW = "2027-03-02T01:00:00.000Z";
const people = {
  me: { driverId: "u-me", name: "김팀원", rank: "팀원", stampPath: "s/me.png" },
  lead: { driverId: "u-lead", name: "이팀장", rank: "팀장", stampPath: "s/lead.png" },
  head: { driverId: "u-head", name: "박부장", rank: "부장", stampPath: "s/head.png" },
  boss: { driverId: "u-boss", name: "최관장", rank: "관장", stampPath: null },
  coop: { driverId: "u-coop", name: "정협조", rank: "팀장", stampPath: null },
  coop2: { driverId: "u-coop2", name: "한협조", rank: "팀원", stampPath: null },
} satisfies Record<string, Actor>;

const line = (id: string, seq: number, role: ApprovalLine["role"], who: Actor | null, extra: Partial<ApprovalLine> = {}): ApprovalLine => ({
  id,
  seq,
  role,
  slot_label: null,
  approver_driver_id: who?.driverId ?? null,
  approver_name: who?.name ?? null,
  approver_rank: who?.rank ?? null,
  status: "waiting",
  acted_as: "normal",
  decided_at: null,
  comment: null,
  stamp_path: null,
  proxy_for_driver_id: null,
  proxy_for_name: null,
  post_confirmed_at: null,
  skip_reason: null,
  ...extra,
});

function freshDoc(withCoop = false): ApprovalDocState {
  return {
    id: "d1",
    status: "draft",
    drafter_driver_id: people.me.driverId,
    updated_at: NOW,
    viewerIds: ["u-viewer"],
    lines: [
      line("l1", 1, "draft", people.me),
      line("l2", 2, "approve", people.lead),
      line("l3", 3, "approve", people.head),
      line("l4", 4, "approve", people.boss),
      ...(withCoop ? [line("c1", 100, "cooperate", people.coop), line("c2", 101, "cooperate", people.coop2)] : []),
    ],
  };
}
const rules = (over: Partial<EngineRules> = {}): EngineRules => ({ now: NOW, finalRank: "관장", absences: [], ...over });

// 계획을 문서에 적용(테스트용 — 서버의 DB 함수가 하는 일과 같음).
function apply(doc: ApprovalDocState, plan: Plan): ApprovalDocState {
  const lines = doc.lines.map((l) => {
    const p = plan.linePatches.find((x) => x.id === l.id);
    if (!p) return l;
    const { is_delegated_final: _f, ...rest } = p;
    void _f;
    return { ...l, ...rest };
  });
  return { ...doc, status: plan.docPatch.status ?? doc.status, lines };
}
function act(doc: ApprovalDocState, who: Actor, a: Parameters<typeof planAction>[2], r = rules(), opts = {}) {
  const res = planAction(doc, who, a, r, opts);
  if (!res.ok) throw new Error(`${a} 실패: ${res.message}`);
  return { doc: apply(doc, res.plan), plan: res.plan };
}
const status = (d: ApprovalDocState, id: string) => d.lines.find((l) => l.id === id)!.status;

// --- 1) 일반: 상신 → 팀장 → 부장 → 관장 → 완료(번호) ---------------------------
{
  let d = freshDoc();
  assert.equal(planAction(d, people.lead, "submit", rules()).ok, false, "기안자만 상신");
  let r = act(d, people.me, "submit");
  d = r.doc;
  assert.equal(d.status, "pending");
  assert.equal(status(d, "l1"), "approved");
  assert.equal(r.plan.linePatches.find((p) => p.id === "l1")?.stamp_path, "s/me.png", "기안 줄에 도장");
  assert.equal(status(d, "l2"), "pending");
  assert.equal(status(d, "l3"), "waiting");
  assert.deepEqual(r.plan.notify, [{ kind: "turn", driverIds: ["u-lead"] }]);

  // 남의 차례 금지 — 부장·관장도 팀장 차례에 결재 불가
  for (const who of [people.head, people.boss, people.me]) {
    assert.equal(planAction(d, who, "approve", rules()).ok, false, `${who.name}: 남의 차례 승인 금지`);
    assert.equal(planAction(d, who, "reject", rules(), { comment: "x" }).ok, false, `${who.name}: 남의 차례 반려 금지`);
  }
  r = act(d, people.lead, "approve");
  d = r.doc;
  assert.equal(status(d, "l2"), "approved");
  assert.equal(status(d, "l3"), "pending");
  assert.equal(r.plan.issueNumber, false);
  d = act(d, people.head, "approve").doc;
  r = act(d, people.boss, "approve");
  d = r.doc;
  assert.equal(d.status, "approved");
  assert.equal(r.plan.issueNumber, true, "마지막 결재에서 문서번호 발번");
  assert.ok(r.plan.docPatch.completed_at);
  assert.deepEqual(
    r.plan.notify.map((n) => n.kind),
    ["completed", "viewer"],
    "완료 알림(기안자) + 공람 알림",
  );
  assert.equal(planAction(d, people.me, "withdraw", rules()).ok, false, "완료 문서는 회수 불가");
  assert.deepEqual(availableActions(d, people.boss, rules()), [], "완료 문서에는 결재 단추 없음");
}

// --- 2) 전결: 부장 전결(회차 결과보고 규칙) → 관장 줄 생략, 문서 완료 ------------------
{
  let d = act(freshDoc(), people.me, "submit").doc;
  d = act(d, people.lead, "approve").doc;
  assert.equal(planAction(d, people.head, "final", rules({ finalRank: "관장" })).ok, false, "규칙이 관장이면 부장 전결 불가");
  assert.ok(!availableActions(d, people.head, rules({ finalRank: "관장" })).includes("final"));
  assert.ok(availableActions(d, people.head, rules({ finalRank: "부장" })).includes("final"));
  const r = act(d, people.head, "final", rules({ finalRank: "부장" }));
  d = r.doc;
  assert.equal(d.status, "approved");
  assert.equal(d.lines.find((l) => l.id === "l3")!.acted_as, "final");
  assert.equal(r.plan.linePatches.find((p) => p.id === "l3")?.is_delegated_final, true);
  assert.equal(status(d, "l4"), "skipped");
  assert.equal(d.lines.find((l) => l.id === "l4")!.skip_reason, "after_final");
  assert.equal(r.plan.issueNumber, true);
  assert.equal(lineMark(d.lines.find((l) => l.id === "l3")!), "전결");
  assert.equal(lineMark(d.lines.find((l) => l.id === "l4")!), "전결로 생략");
  // 마지막 결재자는 전결 대신 승인
  let d2 = act(freshDoc(), people.me, "submit").doc;
  d2 = act(d2, people.lead, "approve").doc;
  d2 = act(d2, people.head, "approve").doc;
  assert.equal(planAction(d2, people.boss, "final", rules()).ok, false, "뒤 결재자가 없으면 전결 단추 없음");
}

// --- 3) 대결 + 4) 후결: 관장 부재 중 부장이 관장 줄 대결 → 관장 후결 확인 --------------
{
  const absence = { absent_driver_id: "u-boss", delegate_driver_id: "u-head", start_at: "2027-03-01T00:00:00Z", end_at: "2027-03-05T00:00:00Z" };
  let d = act(freshDoc(), people.me, "submit").doc;
  d = act(d, people.lead, "approve").doc;
  // 부장 차례 — 아직 관장 줄이 pending 이 아니므로 대결 불가
  assert.equal(planAction(d, people.head, "proxy", rules({ absences: [absence] })).ok, false);
  d = act(d, people.head, "approve", rules({ absences: [absence] })).doc;
  // 부재 기간 밖이면 대결 불가
  assert.equal(planAction(d, people.head, "proxy", rules({ absences: [{ ...absence, end_at: "2027-03-02T00:00:00Z" }] })).ok, false, "기간 밖");
  // 대결자가 아니면 불가
  assert.equal(planAction(d, people.lead, "proxy", rules({ absences: [absence] })).ok, false, "지정된 대결자만");
  const r = act(d, people.head, "proxy", rules({ absences: [absence] }));
  d = r.doc;
  const l4 = d.lines.find((l) => l.id === "l4")!;
  assert.equal(d.status, "approved");
  assert.equal(l4.acted_as, "proxy");
  assert.equal(l4.approver_driver_id, "u-head");
  assert.equal(l4.proxy_for_driver_id, "u-boss");
  assert.equal(l4.stamp_path, "s/head.png", "대결자 도장");
  assert.equal(r.plan.issueNumber, true);
  assert.ok(r.plan.notify.some((n) => n.kind === "post_confirm" && n.driverIds[0] === "u-boss"));
  assert.equal(lineMark(l4), "대결 · 후결 대기");
  // 후결 — 관장만
  assert.equal(planAction(d, people.head, "post_confirm", rules()).ok, false);
  assert.deepEqual(availableActions(d, people.boss, rules()), ["post_confirm"]);
  const pc = act(d, people.boss, "post_confirm");
  assert.ok(pc.plan.linePatches[0].post_confirmed_at);
  assert.equal(pc.plan.docPatch.status, undefined, "후결은 문서 상태를 바꾸지 않음");
  assert.equal(lineMark(pc.doc.lines.find((l) => l.id === "l4")!), "대결 · 후결 확인");
  assert.equal(planAction(pc.doc, people.boss, "post_confirm", rules()).ok, false, "두 번 확인 불가");
}

// --- 5) 반려: 사유 필수, 문서 반려, 기안자에게 알림 ------------------------------
{
  let d = act(freshDoc(), people.me, "submit").doc;
  assert.equal(planAction(d, people.lead, "reject", rules(), { comment: "  " }).ok, false, "사유 없으면 반려 불가");
  const r = act(d, people.lead, "reject", rules(), { comment: "예산 근거 보완" });
  d = r.doc;
  assert.equal(d.status, "rejected");
  assert.equal(status(d, "l2"), "rejected");
  assert.equal(d.lines.find((l) => l.id === "l2")!.comment, "예산 근거 보완");
  assert.deepEqual(r.plan.notify, [{ kind: "rejected", driverIds: ["u-me"] }]);
  assert.equal(planAction(d, people.head, "approve", rules()).ok, false, "반려 뒤 결재 불가");
}

// --- 6) 회수: 첫 결재 전 기안자만 ----------------------------------------------
{
  let d = act(freshDoc(true), people.me, "submit").doc;
  assert.equal(planAction(d, people.lead, "withdraw", rules()).ok, false, "기안자만 회수");
  // 협조 의견이 있어도 결재 전이면 회수 가능
  d = act(d, people.coop, "cooperate", rules(), { comment: "좋습니다" }).doc;
  const r = act(d, people.me, "withdraw");
  assert.equal(r.doc.status, "withdrawn");
  assert.ok(r.plan.docPatch.withdrawn_at);
  assert.equal(status(r.doc, "l2"), "skipped");
  assert.equal(r.doc.lines.find((l) => l.id === "l2")!.skip_reason, "withdrawn");
  assert.equal(status(r.doc, "c1"), "approved", "이미 낸 협조 의견은 그대로");
  assert.equal(status(r.doc, "c2"), "skipped");
  // 첫 결재 뒤에는 회수 불가
  let d2 = act(freshDoc(), people.me, "submit").doc;
  d2 = act(d2, people.lead, "approve").doc;
  assert.equal(planAction(d2, people.me, "withdraw", rules()).ok, false);
}

// --- 7) 협조 병렬: 상신 때 협조 줄 모두 pending, 결재 진행을 막지 않음 ---------------
{
  const r0 = act(freshDoc(true), people.me, "submit");
  let d = r0.doc;
  assert.equal(status(d, "c1"), "pending");
  assert.equal(status(d, "c2"), "pending");
  assert.ok(r0.plan.notify.some((n) => n.kind === "cooperate" && n.driverIds.join() === "u-coop,u-coop2"));
  // 협조 응답 없이 결재 진행
  d = act(d, people.lead, "approve").doc;
  d = act(d, people.coop2, "cooperate", rules(), { comment: "일정 확인함" }).doc;
  d = act(d, people.head, "approve").doc;
  assert.equal(planAction(d, people.coop2, "cooperate", rules()).ok, false, "협조는 한 번만");
  d = act(d, people.boss, "approve").doc;
  assert.equal(d.status, "approved", "협조 미응답이 있어도 완료");
  assert.equal(cooperateLabel(d.lines.find((l) => l.id === "c1")!, d.status), "미응답");
  assert.equal(cooperateLabel(d.lines.find((l) => l.id === "c2")!, d.status), "의견 있음");
  assert.equal(planAction(d, people.coop, "cooperate", rules()).ok, false, "완료 뒤 협조 불가");
  // 협조자가 아니면 협조 불가
  const d3 = act(freshDoc(true), people.me, "submit").doc;
  assert.equal(planAction(d3, people.head, "cooperate", rules()).ok, false);
  // 의견 없이 내면 '이의 없음'
  assert.equal(act(d3, people.coop, "cooperate").plan.linePatches[0].comment, "이의 없음");
}

// --- 8) 결재선 점검 ----------------------------------------------------------
{
  const d = freshDoc();
  d.lines = [line("l1", 1, "draft", people.me)];
  assert.equal(planAction(d, people.me, "submit", rules()).ok, false, "결재자 없음");
  d.lines = [line("l1", 1, "draft", people.me), line("l2", 2, "approve", null)];
  assert.equal(planAction(d, people.me, "submit", rules()).ok, false, "빈 칸");
  d.lines = [line("l1", 1, "draft", people.me), line("l2", 2, "approve", people.me)];
  assert.equal(planAction(d, people.me, "submit", rules()).ok, false, "기안자를 결재자로");
  d.lines = [line("l1", 1, "draft", people.me), line("l2", 2, "approve", people.boss), line("l3", 3, "approve", people.boss)];
  assert.equal(planAction(d, people.me, "submit", rules()).ok, false, "같은 사람 두 번");
}

// --- 9) 결재선 자동 제안 -------------------------------------------------------
{
  const staff = [
    { id: "a", name: "관장", rank: "관장", department: null },
    { id: "b", name: "부장", rank: "부장", department: null },
    { id: "c", name: "팀장A", rank: "팀장", department: "청소년사업팀" },
    { id: "d", name: "팀장B", rank: "팀장", department: "방과후아카데미팀" },
    { id: "e", name: "팀원", rank: "팀원", department: "청소년 사업팀" },
    { id: "f", name: "팀원2", rank: "팀원", department: "청소년방과후아카데미" },
    { id: "g", name: "팀원3", rank: "팀원", department: "기획홍보팀" },
  ];
  const ids = (x: ReturnType<typeof suggestApprovers>) => x.approvers.map((s) => s?.id ?? null);
  assert.deepEqual(ids(suggestApprovers(staff[4], staff)), ["c", "b", "a"], "팀원: 소속 팀장(공백 무시)→부장→관장");
  assert.deepEqual(ids(suggestApprovers(staff[5], staff)), ["d", "b", "a"], "'청소년방과후아카데미' 팀원 → '방과후아카데미팀' 팀장(부서명 묶음)");
  assert.equal(suggestApprovers(staff[5], staff).missingTeamLead, false);
  const miss = suggestApprovers(staff[6], staff);
  assert.deepEqual(ids(miss), [null, "b", "a"]);
  assert.equal(miss.missingTeamLead, true, "소속 팀장을 못 찾으면 직접 고르게");
  assert.equal(teamKey(" 청소년 방과후 아카데미 "), teamKey("방과후아카데미팀"), "공백 무시 + 묶음");
  assert.notEqual(teamKey("청소년사업팀"), teamKey("방과후아카데미팀"), "다른 팀은 다른 열쇠");
  assert.equal(teamKey("교육문화사업팀"), "교육문화사업팀", "묶음에 없는 이름은 그대로");
  assert.equal(isDirectorRank("관장"), true);
  assert.equal(isDirectorRank("부장"), false);
  assert.deepEqual(ids(suggestApprovers(staff[2], staff)), ["b", "a"], "팀장: 부장→관장");
  assert.deepEqual(ids(suggestApprovers(staff[1], staff)), ["a"], "부장: 관장");
}

// --- 10) 열람 권한 ------------------------------------------------------------
{
  const me = { driverId: "x", isDirector: false };
  assert.equal(canViewDoc({ status: "approved", visibility: "public", drafter_driver_id: "y" }, me, false), true, "공개 완료 문서");
  assert.equal(canViewDoc({ status: "pending", visibility: "public", drafter_driver_id: "y" }, me, false), false, "진행 중 남의 문서");
  assert.equal(canViewDoc({ status: "approved", visibility: "secret", drafter_driver_id: "y" }, me, false), false, "보안 문서");
  assert.equal(canViewDoc({ status: "approved", visibility: "secret", drafter_driver_id: "y" }, me, true), true, "결재선·공람자는 보안 문서도");
  assert.equal(canViewDoc({ status: "draft", visibility: "public", drafter_driver_id: "y" }, { driverId: "z", isDirector: true }, true), false, "임시저장은 기안자만");
}

// --- 11) ERP 양식 표기 — 날짜·관련근거·PDF 파일 이름·결재 칸 차례 ---------------------
{
  assert.equal(ymdDot("2026-12-02T16:30:00Z"), "2026.12.03", "한국 시간 기준 날짜");
  assert.equal(ymdDot("2026-12-03T01:00:00Z", true), "2026.12.03.");
  assert.equal(ymdDot(null), "");
  const ref = { doc_no_label: "동래26-1470", completed_at: "2026-12-03T02:00:00Z", title: "겨울 캠프 운영 계획" };
  assert.equal(relatedBasisText(ref), "관련근거 : 동래26-1470(2026.12.03.)호 [겨울 캠프 운영 계획]");
  assert.equal(relatedBasisHtml({ ...ref, title: "<b>x</b> & y" }), "<p>관련근거 : 동래26-1470(2026.12.03.)호 [&lt;b&gt;x&lt;/b&gt; &amp; y]</p>", "제목은 HTML 이스케이프");
  assert.equal(
    printFileName({ doc_no_label: "동래26-9001", title: "여름/캠프: 계획?", drafter_name: "김팀원", completed_at: "2026-12-11T03:00:00Z", submitted_at: null, created_at: "2026-12-10T00:00:00Z" }),
    "동래26-9001_여름 캠프 계획_김팀원_20261211",
    "번호_제목_기안자_YYYYMMDD, 파일 이름에 못 쓰는 글자 제거",
  );
  assert.equal(
    printFileName({ doc_no_label: null, title: "초안", drafter_name: "김팀원", completed_at: null, submitted_at: null, created_at: "2026-12-10T00:00:00Z" }),
    "미발번_초안_김팀원_20261210",
  );
  const d = freshDoc(true);
  assert.deepEqual(listStampOrder(d.lines).map((l) => l.id), ["c1", "c2", "l1", "l2", "l3", "l4"], "협조 → 담당 → 결재 차례");
}

console.log("test-approval: ok");
