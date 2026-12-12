"use client";

// 내부기안 작성 — 제목 · 본문(서식) · 첨부 · 공개/보안 · 보존기간 · 관련 사업·회차 · 결재선·협조·공람 · 임시저장/상신.
//   결재선은 기안자 직급 기준으로 미리 채워 두고(서버 제안), 기안자가 바꿀 수 있습니다.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import Button from "@/app/components/Button";
import { DOC_SUBTYPE_LABEL, ORG_UNITS, RETENTIONS, relatedBasisHtml, relatedBasisText, ymdDot, type DocSubtype, type OrgUnit, type Retention } from "@/lib/approval";
import type { PrependTop } from "../RichEditor";
import type { Attachment, LineTemplate, RelatedPick } from "@/lib/approvalServer";
import { cardCls, inputCls, labelCls, noticeError, noticeSuccess, noticeWarning } from "@/lib/ui";
import {
  confirmAttachment,
  deleteApprovalDraft,
  dropAttachment,
  findRelatedDocs,
  getRoundOptions,
  prepareAttachment,
  saveApprovalDraft,
  submitApprovalDraft,
} from "../actions";

const RichEditor = dynamic(() => import("../RichEditor"), {
  ssr: false,
  loading: () => <div className="min-h-72 rounded-lg border border-line bg-card p-4 text-sm text-ink-muted">편집기를 여는 중…</div>,
});

type Staff = { id: string; name: string; rank: string | null; department: string | null; hasStamp: boolean };
type DocInit = {
  id: string;
  title: string;
  html: string;
  visibility: "public" | "secret";
  retention: Retention;
  org_unit: OrgUnit;
  subtype: DocSubtype;
  business_program_id: string | null;
  round_id: string | null;
  attachments: Attachment[];
  related_document_id: string | null;
  related: (RelatedPick & { approved: boolean }) | null; // 관련근거(완료 문서) 또는 재기안 원문서
};
type Props = {
  me: { id: string; name: string; rank: string | null; department: string | null; hasStamp: boolean };
  doc: DocInit | null;
  staff: Staff[];
  initialApprovers: string[];
  initialCooperators: string[];
  initialViewers: string[];
  missingTeamLead: boolean;
  templates: LineTemplate[];
  programs: { id: string; name: string }[];
  initialRounds: { id: string; label: string }[];
};

let sb: SupabaseClient | null = null;
const browser = () =>
  (sb ??= createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } }));

const staffLabel = (s: Staff | undefined) => (s ? `${s.name} (${s.rank ?? "직원"}${s.department ? ` · ${s.department}` : ""})` : "");

export default function ComposeClient(p: Props) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [title, setTitle] = useState(p.doc?.title ?? "");
  const [html, setHtml] = useState(p.doc?.html ?? "");
  const [visibility, setVisibility] = useState<"public" | "secret">(p.doc?.visibility ?? "public");
  const [retention, setRetention] = useState<Retention>(p.doc?.retention ?? "5y");
  const [orgUnit, setOrgUnit] = useState<OrgUnit>(p.doc?.org_unit ?? (/방과후/.test(p.me.department ?? "") ? "G3" : "G1"));
  const [programId, setProgramId] = useState(p.doc?.business_program_id ?? "");
  const [roundId, setRoundId] = useState(p.doc?.round_id ?? "");
  const [rounds, setRounds] = useState(p.initialRounds);
  const [approvers, setApprovers] = useState<string[]>(p.initialApprovers.length ? p.initialApprovers : [""]);
  const [cooperators, setCooperators] = useState<string[]>(p.initialCooperators);
  const [viewers, setViewers] = useState<string[]>(p.initialViewers);
  const [attachments, setAttachments] = useState<Attachment[]>(p.doc?.attachments ?? []);
  const [uploading, setUploading] = useState(false);
  const [relatedId, setRelatedId] = useState<string | null>(p.doc?.related_document_id ?? null);
  const [relatedPick, setRelatedPick] = useState<RelatedPick | null>(p.doc?.related?.approved ? p.doc.related : null);
  const [relQ, setRelQ] = useState("");
  const [relHits, setRelHits] = useState<RelatedPick[] | null>(null);
  const [prepend, setPrepend] = useState<PrependTop | null>(null);
  const resubmitOf = p.doc?.related && !p.doc.related.approved ? p.doc.related : null;
  const busy = pending || uploading;

  const byId = new Map(p.staff.map((s) => [s.id, s]));
  const others = p.staff.filter((s) => s.id !== p.me.id);
  const input = () => ({
    id: p.doc?.id ?? null,
    title,
    html,
    visibility,
    retention,
    org_unit: orgUnit,
    business_program_id: programId || null,
    round_id: roundId || null,
    related_document_id: relatedId,
    approvers: approvers.filter(Boolean),
    cooperators,
    viewers,
  });

  const save = () =>
    start(async () => {
      setMsg(null);
      const r = await saveApprovalDraft(input());
      if (!r.ok) return setMsg({ ok: false, text: r.message });
      setMsg({ ok: true, text: "임시저장했습니다." });
      if (!p.doc) router.replace(`/approvals/new?id=${r.id}`);
      else router.refresh();
    });

  const submit = () => {
    if (approvers.some((a) => !a)) return setMsg({ ok: false, text: "결재선에 빈 칸이 있습니다 — 사람을 고르거나 칸을 빼세요." });
    if (!window.confirm("상신할까요? 첫 결재자에게 알림이 갑니다.")) return;
    start(async () => {
      setMsg(null);
      const r = await submitApprovalDraft(input());
      if (!r.ok) {
        setMsg({ ok: false, text: r.message });
        if (!p.doc && r.message.startsWith("임시저장은 했지만")) router.refresh();
        return;
      }
      router.push(`/approvals/${r.id}`);
    });
  };

  const remove = () => {
    if (!p.doc || !window.confirm("이 임시저장 문서를 지울까요?")) return;
    start(async () => {
      const r = await deleteApprovalDraft(p.doc!.id);
      if (!r.ok) return setMsg({ ok: false, text: r.message });
      router.push("/approvals?tab=mine");
    });
  };

  const pickProgram = (id: string) => {
    setProgramId(id);
    setRoundId("");
    setRounds([]);
    if (id)
      start(async () => {
        const r = await getRoundOptions(id);
        if (r.ok) setRounds(r.rounds);
      });
  };

  const searchRelated = () =>
    start(async () => {
      const r = await findRelatedDocs(relQ);
      if (!r.ok) return setMsg({ ok: false, text: r.message });
      setRelHits(r.docs);
    });
  const pickRelated = (d: RelatedPick) => {
    setRelatedId(d.id);
    setRelatedPick(d);
    setRelHits(null);
    // 본문 맨 위에 '관련근거 : 동래26-1470(2026.12.03.)호 [제목]' — 이미 있으면 바꿈.
    setPrepend((prev) => ({ key: (prev?.key ?? 0) + 1, html: relatedBasisHtml(d), prefix: "관련근거" }));
  };

  const applyTemplate = (id: string) => {
    const t = p.templates.find((x) => x.id === id);
    if (!t) return;
    const ok = (x: string) => byId.has(x) && x !== p.me.id;
    setApprovers(t.steps.filter((s) => s.role === "approve" && ok(s.driver_id)).map((s) => s.driver_id));
    setCooperators(t.steps.filter((s) => s.role === "cooperate" && ok(s.driver_id)).map((s) => s.driver_id));
    if (t.org_unit === "G1" || t.org_unit === "G3") setOrgUnit(t.org_unit);
  };

  async function upload(files: FileList | null) {
    if (!files?.length || !p.doc) return;
    setUploading(true);
    setMsg(null);
    try {
      const added: Attachment[] = [];
      for (const f of Array.from(files)) {
        if (f.size > 20 * 1024 * 1024) throw new Error(`${f.name}: 20MB 를 넘습니다.`);
        const slot = await prepareAttachment(p.doc.id, f.name);
        if (!slot.ok) throw new Error(slot.message);
        const { error } = await browser().storage.from("approval-files").uploadToSignedUrl(slot.path, slot.token, f, { contentType: f.type || "application/octet-stream" });
        if (error) throw new Error(`${f.name}: 올리지 못했습니다(${error.message}).`);
        const meta = { path: slot.path, name: f.name, size: f.size, mime: f.type || null };
        const c = await confirmAttachment(p.doc.id, meta);
        if (!c.ok) throw new Error(c.message);
        added.push({ ...meta, uploaded_at: new Date().toISOString() });
      }
      setAttachments((a) => [...a, ...added]);
      setMsg({ ok: true, text: `${added.length}개 첨부했습니다.` });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "첨부하지 못했습니다." });
    } finally {
      setUploading(false);
    }
  }

  const dropFile = (path: string) =>
    start(async () => {
      const r = await dropAttachment(p.doc!.id, path);
      if (!r.ok) return setMsg({ ok: false, text: r.message });
      setAttachments((a) => a.filter((x) => x.path !== path));
    });

  const move = (i: number, d: -1 | 1) =>
    setApprovers((a) => {
      const n = [...a];
      const j = i + d;
      if (j < 0 || j >= n.length) return a;
      [n[i], n[j]] = [n[j], n[i]];
      return n;
    });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-bold text-ink">{p.doc ? "내부기안 이어 쓰기" : "내부기안 작성"}</h1>
        {p.doc?.subtype === "round_report" && <span className="rounded bg-surface px-2 py-0.5 text-xs text-ink-muted">{DOC_SUBTYPE_LABEL.round_report}</span>}
        {resubmitOf && <span className="rounded bg-surface px-2 py-0.5 text-xs text-ink-muted">재기안 — 원문서 「{resubmitOf.title}」</span>}
      </div>
      {!p.me.hasStamp && <p className={noticeWarning}>등록된 도장이 없어 결재 칸에 이름이 들어갑니다(내 정보 &gt; 도장 등록).</p>}

      <section className={`${cardCls} space-y-3`}>
        <label className={labelCls}>
          제목
          <input className={inputCls} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder="예: 2027년 여름 캠프 운영 계획" />
        </label>
        <div>
          <span className={labelCls}>관련근거(선택 — 이전 결재 문서)</span>
          {relatedPick && (
            <p className="mt-1 flex flex-wrap items-center gap-2 text-sm">
              <span className="rounded bg-navy-soft px-2 py-0.5 text-navy">{relatedBasisText(relatedPick)}</span>
              <button
                type="button"
                className="text-xs text-stamp hover:underline"
                onClick={() => {
                  setRelatedPick(null);
                  setRelatedId(resubmitOf?.id ?? null);
                }}
              >
                연결 빼기(본문 글은 직접 지우세요)
              </button>
            </p>
          )}
          <div className="mt-1 flex gap-2">
            <input
              className={`${inputCls} mt-0`}
              value={relQ}
              placeholder="제목·문서번호(동래26-…)·기안자로 찾기"
              aria-label="관련근거 문서 찾기"
              onChange={(e) => setRelQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  searchRelated();
                }
              }}
            />
            <Button variant="secondary" type="button" disabled={busy} onClick={searchRelated}>
              찾기
            </Button>
          </div>
          {relHits && (
            <ul className="mt-1 max-h-56 overflow-y-auto rounded-lg border border-line text-sm">
              {relHits.length === 0 && <li className="px-3 py-2 text-ink-muted">맞는 완료 문서가 없습니다.</li>}
              {relHits.map((d) => (
                <li key={d.id}>
                  <button type="button" className="w-full px-3 py-1.5 text-left hover:bg-surface" onClick={() => pickRelated(d)}>
                    <span className="font-semibold">{d.doc_no_label ?? "번호 없음"}</span>
                    <span className="ml-2">{d.title}</span>
                    <span className="ml-2 text-xs text-ink-muted">
                      {d.drafter_name} · {ymdDot(d.completed_at)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <span className={labelCls}>본문</span>
          <div className="mt-1">
            <RichEditor initialHtml={p.doc?.html ?? ""} onChange={setHtml} prependTop={prepend} />
          </div>
        </div>
        <div>
          <span className={labelCls}>첨부</span>
          {p.doc ? (
            <div className="mt-1 space-y-1">
              <ul className="space-y-1 text-sm">
                {attachments.map((a) => (
                  <li key={a.path} className="flex items-center gap-2">
                    <span className="truncate">📎 {a.name}</span>
                    <span className="text-xs text-ink-muted">{Math.ceil(a.size / 1024).toLocaleString()}KB</span>
                    <button type="button" className="text-xs text-stamp hover:underline" disabled={busy} onClick={() => dropFile(a.path)}>
                      빼기
                    </button>
                  </li>
                ))}
              </ul>
              <input type="file" multiple disabled={busy} onChange={(e) => { void upload(e.target.files); e.target.value = ""; }} className="text-sm" aria-label="첨부 파일 고르기" />
              <p className="text-xs text-ink-muted">한 파일 20MB 까지. {uploading ? "올리는 중…" : ""}</p>
            </div>
          ) : (
            <p className="mt-1 text-xs text-ink-muted">임시저장한 뒤 파일을 붙일 수 있습니다.</p>
          )}
        </div>
      </section>

      <section className={`${cardCls} grid grid-cols-1 gap-3 md:grid-cols-2`}>
        <fieldset>
          <legend className={labelCls}>공개 여부</legend>
          <div className="mt-1 flex gap-4 text-sm">
            <label className="flex items-center gap-1">
              <input type="radio" checked={visibility === "public"} onChange={() => setVisibility("public")} /> 공개(완료 후 직원 누구나)
            </label>
            <label className="flex items-center gap-1">
              <input type="radio" checked={visibility === "secret"} onChange={() => setVisibility("secret")} /> 보안(결재선·공람자만)
            </label>
          </div>
        </fieldset>
        <label className={labelCls}>
          보존기간
          <select className={inputCls} value={retention} onChange={(e) => setRetention(e.target.value as Retention)}>
            {RETENTIONS.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
        <label className={labelCls}>
          기관(위임전결 표 기준)
          <select className={inputCls} value={orgUnit} onChange={(e) => setOrgUnit(e.target.value as OrgUnit)}>
            {ORG_UNITS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className={labelCls}>
            관련 사업(선택)
            <select className={inputCls} value={programId} onChange={(e) => pickProgram(e.target.value)}>
              <option value="">없음</option>
              {p.programs.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
          <label className={labelCls}>
            관련 회차(선택)
            <select className={inputCls} value={roundId} disabled={!programId} onChange={(e) => setRoundId(e.target.value)}>
              <option value="">없음</option>
              {rounds.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      <section className={`${cardCls} space-y-3`} aria-label="결재선">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-ink">결재선</h2>
          {p.templates.length > 0 && (
            <select className={`${inputCls} w-56`} defaultValue="" onChange={(e) => { applyTemplate(e.target.value); e.target.value = ""; }} aria-label="결재선 틀 불러오기">
              <option value="">결재선 틀 불러오기…</option>
              {p.templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          )}
        </div>
        {p.missingTeamLead && <p className={noticeWarning}>소속 팀장을 찾지 못했습니다 — 첫 칸의 결재자를 직접 골라 주세요.</p>}
        <ol className="space-y-2">
          <li className="flex items-center gap-2 text-sm">
            <span className="w-14 shrink-0 text-xs text-ink-muted">담당</span>
            <span className="font-medium">{p.me.name}</span>
            <span className="text-xs text-ink-muted">({p.me.rank ?? "직원"} · 기안)</span>
          </li>
          {approvers.map((a, i) => (
            <li key={i} className="flex flex-wrap items-center gap-2">
              <span className="w-14 shrink-0 text-xs text-ink-muted">결재 {i + 1}</span>
              <select
                className={`${inputCls} min-w-56 flex-1`}
                value={a}
                aria-label={`결재 ${i + 1}`}
                onChange={(e) => setApprovers((xs) => xs.map((x, j) => (j === i ? e.target.value : x)))}
              >
                <option value="">— 고르세요 —</option>
                {others.map((s) => (
                  <option key={s.id} value={s.id} disabled={s.id !== a && approvers.includes(s.id)}>
                    {staffLabel(s)}
                  </option>
                ))}
              </select>
              <Button variant="secondary" type="button" disabled={i === 0} onClick={() => move(i, -1)} aria-label="위로">
                ↑
              </Button>
              <Button variant="secondary" type="button" disabled={i === approvers.length - 1} onClick={() => move(i, 1)} aria-label="아래로">
                ↓
              </Button>
              <Button variant="secondary" type="button" onClick={() => setApprovers((xs) => xs.filter((_, j) => j !== i))} aria-label="칸 빼기">
                빼기
              </Button>
            </li>
          ))}
        </ol>
        <Button variant="secondary" type="button" disabled={approvers.length >= 6} onClick={() => setApprovers((xs) => [...xs, ""])}>
          + 결재 칸 추가
        </Button>

        <PeoplePicker label="협조(의견 — 결재 진행을 막지 않음)" staff={others.filter((s) => !approvers.includes(s.id))} value={cooperators} onChange={setCooperators} />
        <PeoplePicker label="공람(완료 후 알림·열람)" staff={others} value={viewers} onChange={setViewers} />
      </section>

      {msg && <p className={msg.ok ? noticeSuccess : noticeError}>{msg.text}</p>}
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" disabled={busy} onClick={save}>
          임시저장
        </Button>
        <Button disabled={busy} onClick={submit}>
          상신
        </Button>
        {p.doc && (
          <Button variant="danger" disabled={busy} onClick={remove}>
            지우기
          </Button>
        )}
      </div>
    </div>
  );
}

function PeoplePicker({ label, staff, value, onChange }: { label: string; staff: Staff[]; value: string[]; onChange: (v: string[]) => void }) {
  const byId = new Map(staff.map((s) => [s.id, s]));
  return (
    <div>
      <span className={labelCls}>{label}</span>
      <div className="mt-1 flex flex-wrap items-center gap-1">
        {value.map((id) => (
          <span key={id} className="inline-flex items-center gap-1 rounded-full bg-surface px-2 py-0.5 text-sm">
            {byId.get(id)?.name ?? "(목록에 없음)"}
            <button type="button" className="text-ink-muted hover:text-stamp" aria-label={`${byId.get(id)?.name ?? ""} 빼기`} onClick={() => onChange(value.filter((x) => x !== id))}>
              ×
            </button>
          </span>
        ))}
        <select
          className={`${inputCls} w-56`}
          value=""
          aria-label={`${label} 추가`}
          onChange={(e) => e.target.value && onChange([...value, e.target.value])}
        >
          <option value="">+ 사람 추가</option>
          {staff
            .filter((s) => !value.includes(s.id))
            .map((s) => (
              <option key={s.id} value={s.id}>
                {staffLabel(s)}
              </option>
            ))}
        </select>
      </div>
    </div>
  );
}
