"use client";

// 결재 관리 — 위임전결 표(전결 직급) · 부재(대결) 기간 · 결재선 틀.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Button from "@/app/components/Button";
import { APPROVER_RANKS, DOC_SUBTYPE_LABEL, ORG_UNITS, type DocSubtype } from "@/lib/approval";
import type { AbsenceRow, DelegationRule, LineTemplate } from "@/lib/approvalServer";
import { cardCls, inputCls, labelCls, noticeError, noticeSuccess, tableHeadCls, tableRowCls } from "@/lib/ui";
import { createAbsence, deleteAbsence, removeLineTemplate, updateDelegationRule, upsertLineTemplate } from "../actions";

type Staff = { id: string; name: string; rank: string | null };
const orgLabel = (v: string | null) => ORG_UNITS.find((o) => o.value === v)?.label ?? "공통";
const fmt = (iso: string) => new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));

export default function AdminClient({ rules, absences, templates, staff }: { rules: DelegationRule[]; absences: AbsenceRow[]; templates: LineTemplate[]; staff: Staff[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const done = (r: { ok: true } | { ok: false; message: string }, text: string) => {
    if (!r.ok) return setMsg({ ok: false, text: r.message });
    setMsg({ ok: true, text });
    router.refresh();
  };

  const director = staff.find((s) => s.rank === "관장");
  const head = staff.find((s) => s.rank === "부장");
  const [abs, setAbs] = useState({ absent: director?.id ?? "", delegate: head?.id ?? "", start: "", end: "", reason: "" });

  const [tpl, setTpl] = useState<{ id: string | null; name: string; org_unit: string; approvers: string[]; cooperators: string[]; is_active: boolean }>({
    id: null,
    name: "",
    org_unit: "",
    approvers: [""],
    cooperators: [],
    is_active: true,
  });
  const editTpl = (t: LineTemplate) =>
    setTpl({
      id: t.id,
      name: t.name,
      org_unit: t.org_unit ?? "",
      approvers: t.steps.filter((s) => s.role === "approve").map((s) => s.driver_id),
      cooperators: t.steps.filter((s) => s.role === "cooperate").map((s) => s.driver_id),
      is_active: t.is_active,
    });
  const nameOf = (id: string) => staff.find((s) => s.id === id)?.name ?? "?";
  const staffOptions = staff.map((s) => (
    <option key={s.id} value={s.id}>
      {s.name} ({s.rank ?? "직원"})
    </option>
  ));

  return (
    <div className="space-y-4">
      {msg && <p className={msg.ok ? noticeSuccess : noticeError}>{msg.text}</p>}

      <section className={cardCls} aria-label="위임전결 표">
        <h2 className="text-sm font-bold text-ink">위임전결 표</h2>
        <p className="mt-1 text-xs text-ink-muted">결재자 직급이 &apos;전결 직급&apos;과 같으면 그 결재자에게 [전결] 단추가 보이고, 누르면 뒤 결재자는 건너뜁니다.</p>
        <table className="mt-2 w-full text-sm">
          <thead>
            <tr className={tableHeadCls}>
              <th className="px-2 py-1 text-left">기관</th>
              <th className="px-2 py-1 text-left">문서</th>
              <th className="px-2 py-1 text-left">전결 직급</th>
              <th className="px-2 py-1 text-left">사용</th>
              <th className="px-2 py-1 text-left">메모</th>
            </tr>
          </thead>
          <tbody>
            {rules.map((r) => (
              <tr key={r.id} className={tableRowCls}>
                <td className="px-2 py-1">{orgLabel(r.org_unit)}</td>
                <td className="px-2 py-1">{r.doc_type === "draft" ? (DOC_SUBTYPE_LABEL[r.doc_subtype as DocSubtype] ?? r.doc_subtype) : `${r.doc_type}/${r.doc_subtype}`}</td>
                <td className="px-2 py-1">
                  <select
                    className={`${inputCls} w-24`}
                    defaultValue={r.final_rank}
                    disabled={pending}
                    aria-label="전결 직급"
                    onChange={(e) => start(async () => done(await updateDelegationRule(r.id, e.target.value, r.is_active), "전결 직급을 바꿨습니다."))}
                  >
                    {APPROVER_RANKS.map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                </td>
                <td className="px-2 py-1">
                  <input
                    type="checkbox"
                    defaultChecked={r.is_active}
                    disabled={pending}
                    aria-label="사용"
                    onChange={(e) => start(async () => done(await updateDelegationRule(r.id, r.final_rank, e.target.checked), "저장했습니다."))}
                  />
                </td>
                <td className="px-2 py-1 text-xs text-ink-muted">{r.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className={`${cardCls} space-y-3`} aria-label="부재(대결)">
        <h2 className="text-sm font-bold text-ink">부재(대결) 기간</h2>
        <p className="text-xs text-ink-muted">기간 안에 부재자의 결재 차례가 오면 대결자에게 [대결] 단추가 보입니다. 대결된 문서는 부재자의 &apos;후결 대기&apos;로 갑니다.</p>
        <div className="grid grid-cols-1 gap-2 md:grid-cols-5">
          <label className={labelCls}>
            부재자
            <select className={inputCls} value={abs.absent} onChange={(e) => setAbs({ ...abs, absent: e.target.value })}>
              <option value="">—</option>
              {staffOptions}
            </select>
          </label>
          <label className={labelCls}>
            대결자
            <select className={inputCls} value={abs.delegate} onChange={(e) => setAbs({ ...abs, delegate: e.target.value })}>
              <option value="">—</option>
              {staffOptions}
            </select>
          </label>
          <label className={labelCls}>
            시작
            <input type="datetime-local" className={inputCls} value={abs.start} onChange={(e) => setAbs({ ...abs, start: e.target.value })} />
          </label>
          <label className={labelCls}>
            끝
            <input type="datetime-local" className={inputCls} value={abs.end} onChange={(e) => setAbs({ ...abs, end: e.target.value })} />
          </label>
          <label className={labelCls}>
            사유
            <input className={inputCls} value={abs.reason} maxLength={100} placeholder="출장·휴가 등" onChange={(e) => setAbs({ ...abs, reason: e.target.value })} />
          </label>
        </div>
        <Button
          disabled={pending}
          onClick={() =>
            start(async () => {
              // datetime-local 은 시간대가 없어 브라우저(한국 시간) 기준으로 바꿔 보냅니다.
              const iso = (v: string) => (v ? new Date(v).toISOString() : "");
              done(await createAbsence({ ...abs, start: iso(abs.start), end: iso(abs.end) }), "부재 기간을 등록했습니다.");
            })
          }
        >
          부재 기간 등록
        </Button>
        {absences.length > 0 && (
          <ul className="divide-y divide-rule/70 text-sm">
            {absences.map((a) => {
              return (
                <li key={a.id} className="flex flex-wrap items-center gap-2 py-1.5">
                  {a.active && <span className="rounded bg-warning-soft px-1.5 text-xs text-warning">지금 부재 중</span>}
                  <span>
                    {a.absent_name} → 대결 {a.delegate_name}
                  </span>
                  <span className="text-xs text-ink-muted">
                    {fmt(a.start_at)} ~ {fmt(a.end_at)} {a.reason ? `· ${a.reason}` : ""}
                  </span>
                  <button
                    type="button"
                    className="ml-auto text-xs text-stamp hover:underline"
                    disabled={pending}
                    onClick={() => window.confirm("이 부재 기간을 지울까요?") && start(async () => done(await deleteAbsence(a.id), "지웠습니다."))}
                  >
                    지우기
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className={`${cardCls} space-y-3`} aria-label="결재선 틀">
        <h2 className="text-sm font-bold text-ink">결재선 틀</h2>
        <p className="text-xs text-ink-muted">자주 쓰는 결재선을 저장해 두면 작성 화면에서 [결재선 틀 불러오기]로 한 번에 채웁니다.</p>
        {templates.length > 0 && (
          <ul className="divide-y divide-rule/70 text-sm">
            {templates.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-2 py-1.5">
                <span className="font-medium">{t.name}</span>
                {!t.is_active && <span className="text-xs text-ink-muted">(사용 안 함)</span>}
                <span className="text-xs text-ink-muted">
                  {orgLabel(t.org_unit)} · {t.steps.filter((s) => s.role === "approve").map((s) => nameOf(s.driver_id)).join(" → ")}
                  {t.steps.some((s) => s.role === "cooperate") ? ` · 협조 ${t.steps.filter((s) => s.role === "cooperate").map((s) => nameOf(s.driver_id)).join(", ")}` : ""}
                </span>
                <button type="button" className="ml-auto text-xs text-navy hover:underline" onClick={() => editTpl(t)}>
                  고치기
                </button>
                <button
                  type="button"
                  className="text-xs text-stamp hover:underline"
                  disabled={pending}
                  onClick={() => window.confirm(`'${t.name}' 틀을 지울까요?`) && start(async () => done(await removeLineTemplate(t.id), "지웠습니다."))}
                >
                  지우기
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="space-y-2 rounded-lg border border-rule p-3">
          <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
            <label className={labelCls}>
              틀 이름
              <input className={inputCls} value={tpl.name} maxLength={60} onChange={(e) => setTpl({ ...tpl, name: e.target.value })} placeholder="예: 청소년사업팀 기본" />
            </label>
            <label className={labelCls}>
              기관
              <select className={inputCls} value={tpl.org_unit} onChange={(e) => setTpl({ ...tpl, org_unit: e.target.value })}>
                <option value="">공통</option>
                {ORG_UNITS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 self-end text-sm">
              <input type="checkbox" checked={tpl.is_active} onChange={(e) => setTpl({ ...tpl, is_active: e.target.checked })} /> 사용
            </label>
          </div>
          {tpl.approvers.map((a, i) => (
            <div key={i} className="flex items-center gap-2">
              <span className="w-14 text-xs text-ink-muted">결재 {i + 1}</span>
              <select className={`${inputCls} flex-1`} value={a} aria-label={`결재 ${i + 1}`} onChange={(e) => setTpl({ ...tpl, approvers: tpl.approvers.map((x, j) => (j === i ? e.target.value : x)) })}>
                <option value="">—</option>
                {staffOptions}
              </select>
              <Button variant="secondary" type="button" onClick={() => setTpl({ ...tpl, approvers: tpl.approvers.filter((_, j) => j !== i) })}>
                빼기
              </Button>
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" type="button" onClick={() => setTpl({ ...tpl, approvers: [...tpl.approvers, ""] })}>
              + 결재 칸
            </Button>
            <select
              className={`${inputCls} w-56`}
              value=""
              aria-label="협조자 추가"
              onChange={(e) => e.target.value && setTpl({ ...tpl, cooperators: [...tpl.cooperators, e.target.value] })}
            >
              <option value="">+ 협조자 추가</option>
              {staffOptions}
            </select>
            {tpl.cooperators.map((c) => (
              <span key={c} className="inline-flex items-center gap-1 rounded-full bg-surface px-2 py-0.5 text-sm">
                협조 {nameOf(c)}
                <button type="button" aria-label="빼기" onClick={() => setTpl({ ...tpl, cooperators: tpl.cooperators.filter((x) => x !== c) })}>
                  ×
                </button>
              </span>
            ))}
          </div>
          <div className="flex gap-2">
            <Button
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const r = await upsertLineTemplate({
                    id: tpl.id,
                    name: tpl.name,
                    org_unit: tpl.org_unit || null,
                    is_active: tpl.is_active,
                    steps: [...tpl.approvers.filter(Boolean).map((d) => ({ role: "approve", driver_id: d })), ...tpl.cooperators.map((d) => ({ role: "cooperate", driver_id: d }))],
                  });
                  done(r, "결재선 틀을 저장했습니다.");
                  if (r.ok) setTpl({ id: null, name: "", org_unit: "", approvers: [""], cooperators: [], is_active: true });
                })
              }
            >
              {tpl.id ? "틀 고쳐 저장" : "새 틀 저장"}
            </Button>
            {tpl.id && (
              <Button variant="secondary" onClick={() => setTpl({ id: null, name: "", org_unit: "", approvers: [""], cooperators: [], is_active: true })}>
                새로 쓰기
              </Button>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
