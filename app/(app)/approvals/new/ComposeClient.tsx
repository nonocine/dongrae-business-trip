"use client";

// 내부기안 작성 — 한글 문서처럼 '있는 것에서 고쳐 쓰기'.
//   1) 시작: [양식으로] [이전 문서로] [빈 문서로] + '지난달 문서 이어 쓰기' 추천
//   2) 편집: 가운데 A4 종이(레터헤드·수신·(경유)·제목·본문·붙임·결재 줄·시행 정보) 위에 바로 입력,
//      오른쪽 패널(휴대폰은 아래)에서 관련근거·첨부·공개/보존·관련 사업·회차·결재선·협조·공람.
//   자리표시 {{연도}} {{월}} {{사업명}} {{관련근거}} {{품목}} — 채우지 못한 곳은 노란 강조(저장 때 강조만 지워짐).
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import Button from "@/app/components/Button";
import { DOC_SUBTYPE_LABEL, ORG_UNITS, RETENTIONS, relatedBasisText, relatedBasisValue, ymdDot, type ApprovalLine, type DocSubtype, type OrgUnit, type Retention } from "@/lib/approval";
import {
  applyRelatedBasis,
  dateValues,
  fillPlaceholders,
  hasPlaceholder,
  kstYm,
  rollMonth,
  unwrapMarks,
} from "@/lib/approvalTemplate";
import type { Attachment, CopySource, LineTemplate, RelatedPick, SourcePick } from "@/lib/approvalServer";
import type { DocTemplate } from "@/lib/approvalDocTemplates";
import { cardCls, inputCls, labelCls, noticeError, noticeSuccess, noticeWarning } from "@/lib/ui";
import Letterhead from "../Letterhead";
import { SheetApprovalLines, SheetAttachments, SheetFooter } from "../ApprovalSheet";
import {
  confirmAttachment,
  deleteApprovalDraft,
  dropAttachment,
  findCopySources,
  findRelatedDocs,
  getCopySource,
  getRoundOptions,
  pickDocTemplate,
  prepareAttachment,
  saveApprovalDraft,
  saveDocTemplateAction,
  submitApprovalDraft,
} from "../actions";

const PaperEditor = dynamic(() => import("./PaperEditor"), {
  ssr: false,
  loading: () => <div className="min-h-72 py-6 text-sm text-ink-muted">편집기를 여는 중…</div>,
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
  recipient_text: string | null;
  via_text: string | null;
  related: (RelatedPick & { approved: boolean }) | null; // 관련근거(완료 문서) 또는 재기안 원문서
};
type Suggestion = SourcePick & { rolledTitle: string };
type Props = {
  me: { id: string; name: string; rank: string | null; department: string | null; hasStamp: boolean; email: string | null; isDirector: boolean };
  today: string; // YYYY-MM-DD (한국 시간)
  doc: DocInit | null;
  staff: Staff[];
  initialApprovers: string[];
  initialCooperators: string[];
  initialViewers: string[];
  missingTeamLead: boolean;
  templates: LineTemplate[];
  docTemplates: DocTemplate[];
  suggestions: Suggestion[];
  programs: { id: string; name: string }[];
  initialRounds: { id: string; label: string }[];
};

let sb: SupabaseClient | null = null;
const browser = () =>
  (sb ??= createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } }));

const staffLabel = (s: Staff | undefined) => (s ? `${s.name} (${s.rank ?? "직원"}${s.department ? ` · ${s.department}` : ""})` : "");
const stripTags = (s: string) => s.replace(/<[^>]*>/g, "");

type Stage = "start" | "edit";
type Zoom = "fit" | "100";

export default function ComposeClient(p: Props) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [stage, setStage] = useState<Stage>(p.doc ? "edit" : "start");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [title, setTitle] = useState(p.doc?.title ?? "");
  const [html, setHtml] = useState(p.doc?.html ?? "");
  const [bodyKey, setBodyKey] = useState(0); // 바뀌면 종이 본문을 html 로 다시 채움
  const [recipient, setRecipient] = useState(p.doc?.recipient_text ?? "");
  const [via, setVia] = useState(p.doc?.via_text ?? "");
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
  const [copyFrom, setCopyFrom] = useState<{ id: string; count: number; on: boolean } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [relatedId, setRelatedId] = useState<string | null>(p.doc?.related_document_id ?? null);
  const [relatedPick, setRelatedPick] = useState<RelatedPick | null>(p.doc?.related?.approved ? p.doc.related : null);
  const [relQ, setRelQ] = useState("");
  const [relHits, setRelHits] = useState<RelatedPick[] | null>(null);
  const [zoom, setZoom] = useState<Zoom>("fit");
  const [startedFrom, setStartedFrom] = useState<string | null>(null);
  const resubmitOf = p.doc?.related && !p.doc.related.approved ? p.doc.related : null;
  const busy = pending || uploading;

  const byId = useMemo(() => new Map(p.staff.map((s) => [s.id, s])), [p.staff]);
  const others = p.staff.filter((s) => s.id !== p.me.id);
  const programName = p.programs.find((x) => x.id === programId)?.name ?? null;

  // 본문을 밖에서 통째로 바꿀 때(양식·이전 문서·자리표시·관련근거).
  const setBody = (next: string) => {
    setHtml(next);
    setBodyKey((k) => k + 1);
  };
  const phValues = (extra: Record<string, string | null> = {}) => ({
    ...dateValues(p.today),
    사업명: programName,
    관련근거: relatedPick ? relatedBasisValue(relatedPick) : null,
    ...extra,
  });

  const input = () => ({
    id: p.doc?.id ?? null,
    title: stripTags(unwrapMarks(title)),
    html,
    visibility,
    retention,
    org_unit: orgUnit,
    business_program_id: programId || null,
    round_id: roundId || null,
    related_document_id: relatedId,
    recipient_text: recipient.trim() || null,
    via_text: via.trim() || null,
    copy_attachments_from: !p.doc && copyFrom?.on ? copyFrom.id : null,
    approvers: approvers.filter(Boolean),
    cooperators,
    viewers,
  });

  const leftPh = hasPlaceholder(title) || hasPlaceholder(html);

  const save = () =>
    start(async () => {
      setMsg(null);
      const r = await saveApprovalDraft(input());
      if (!r.ok) return setMsg({ ok: false, text: r.message });
      setMsg({ ok: true, text: r.warn ? `임시저장했습니다. ${r.warn}` : "임시저장했습니다." });
      if (!p.doc) router.replace(`/approvals/new?id=${r.id}`);
      else router.refresh();
    });

  const submit = () => {
    if (approvers.some((a) => !a)) return setMsg({ ok: false, text: "결재선에 빈 칸이 있습니다 — 사람을 고르거나 칸을 빼세요." });
    if (leftPh && !window.confirm("아직 채우지 않은 노란 칸({{…}})이 있습니다. 그대로 상신할까요?")) return;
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

  // ---------------- 시작: 양식 ----------------
  const useTemplate = (t: DocTemplate) => {
    const v = phValues();
    setTitle(fillPlaceholders(t.title_pattern || t.name, v, false));
    setBody(fillPlaceholders(t.body_html, v));
    if (t.retention) setRetention(t.retention);
    setStartedFrom(`양식 「${t.name}」`);
    setStage("edit");
    void pickDocTemplate(t.id);
  };

  // ---------------- 시작: 이전 문서(복사) / 지난달 이어 쓰기 ----------------
  const applySource = (s: CopySource, roll: boolean) => {
    const base = kstYm(s.baseIso);
    let t = s.title;
    let h = s.html;
    if (roll && base) {
      t = rollMonth(t, base).text;
      h = rollMonth(h, base, { flash: true }).text;
    }
    if (s.related) {
      h = applyRelatedBasis(h, s.related);
      setRelatedId(s.related.id);
      setRelatedPick(s.related);
    }
    setTitle(t);
    setBody(h);
    if (s.retention) setRetention(s.retention);
    setVisibility(s.visibility);
    setOrgUnit(s.org_unit);
    const ok = (x: string) => byId.has(x) && x !== p.me.id;
    if (s.approvers.filter(ok).length) setApprovers(s.approvers.filter(ok));
    setCooperators(s.cooperators.filter(ok));
    setViewers(s.viewers.filter(ok));
    if (s.business_program_id && p.programs.some((x) => x.id === s.business_program_id)) pickProgram(s.business_program_id, false);
    setCopyFrom(s.attachmentCount > 0 ? { id: s.id, count: s.attachmentCount, on: false } : null);
    setStartedFrom(roll ? `지난달 문서 「${s.title}」 이어 쓰기` : `이전 문서 「${s.title}」 복사`);
    setStage("edit");
  };
  const loadSource = (id: string, roll: boolean) =>
    start(async () => {
      setMsg(null);
      const r = await getCopySource(id);
      if (!r.ok) return setMsg({ ok: false, text: r.message });
      applySource(r.source, roll);
    });

  const pickProgram = (id: string, fill = true) => {
    setProgramId(id);
    setRoundId("");
    setRounds([]);
    if (fill && id) {
      const name = p.programs.find((x) => x.id === id)?.name ?? null;
      if (name && (hasPlaceholder(title) || hasPlaceholder(html))) {
        setTitle((tt) => fillPlaceholders(tt, { 사업명: name }, false));
        setBody(fillPlaceholders(html, { 사업명: name }));
      }
    }
    if (id)
      start(async () => {
        const r = await getRoundOptions(id);
        if (r.ok) setRounds(r.rounds);
      });
  };

  // ---------------- 관련근거 ----------------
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
    setBody(applyRelatedBasis(html, d)); // {{관련근거}} → 기존 '관련근거 :' 줄 → 맨 위 새 줄
  };

  const applyLineTemplate = (id: string) => {
    const t = p.templates.find((x) => x.id === id);
    if (!t) return;
    const ok = (x: string) => byId.has(x) && x !== p.me.id;
    setApprovers(t.steps.filter((s) => s.role === "approve" && ok(s.driver_id)).map((s) => s.driver_id));
    setCooperators(t.steps.filter((s) => s.role === "cooperate" && ok(s.driver_id)).map((s) => s.driver_id));
    if (t.org_unit === "G1" || t.org_unit === "G3") setOrgUnit(t.org_unit);
  };

  // ---------------- 첨부 ----------------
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

  // ---------------- 양식으로 저장 ----------------
  const saveAsTemplate = (shared: boolean) => {
    const name = window.prompt(shared ? "공용 양식 이름(직원 모두가 씀)" : "내 양식 이름", stripTags(unwrapMarks(title)).slice(0, 40));
    if (!name?.trim()) return;
    start(async () => {
      const r = await saveDocTemplateAction({
        name,
        category: "내가 만든 양식",
        title_pattern: stripTags(unwrapMarks(title)),
        body_html: unwrapMarks(html),
        retention,
        shared,
      });
      setMsg(r.ok ? { ok: true, text: shared ? "공용 양식으로 저장했습니다." : "내 양식으로 저장했습니다 — 다음 작성 때 '양식으로'에서 고를 수 있습니다." } : { ok: false, text: r.message });
    });
  };

  // ---------------- 종이 미리보기용 결재 줄 ----------------
  const previewLines: ApprovalLine[] = useMemo(() => {
    const mk = (id: string, seq: number, role: ApprovalLine["role"], s: Staff | undefined): ApprovalLine => ({
      id,
      seq,
      role,
      slot_label: role === "draft" ? "담당" : (s?.rank ?? null),
      approver_driver_id: s?.id ?? null,
      approver_name: s?.name ?? "(미정)",
      approver_rank: s?.rank ?? null,
      status: "waiting",
      acted_as: "normal",
      decided_at: null,
      comment: null,
      stamp_path: null,
      proxy_for_driver_id: null,
      proxy_for_name: null,
      post_confirmed_at: null,
      skip_reason: null,
    });
    const meStaff: Staff = { id: p.me.id, name: p.me.name, rank: p.me.rank, department: p.me.department, hasStamp: p.me.hasStamp };
    return [
      mk("draft", 1, "draft", meStaff),
      ...approvers.map((a, i) => mk(`a${i}`, i + 2, "approve", byId.get(a))),
      ...cooperators.map((c, i) => mk(`c${i}`, 100 + i, "cooperate", byId.get(c))),
    ];
  }, [approvers, cooperators, byId, p.me]);

  if (stage === "start")
    return (
      <StartStage
        docTemplates={p.docTemplates}
        suggestions={p.suggestions}
        busy={busy}
        msg={msg}
        onTemplate={useTemplate}
        onSource={loadSource}
        onBlank={() => {
          setStartedFrom(null);
          setStage("edit");
        }}
      />
    );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-bold text-ink">{p.doc ? "내부기안 이어 쓰기" : "내부기안 작성"}</h1>
        {p.doc?.subtype === "round_report" && <span className="rounded bg-surface px-2 py-0.5 text-xs text-ink-muted">{DOC_SUBTYPE_LABEL.round_report}</span>}
        {resubmitOf && <span className="rounded bg-surface px-2 py-0.5 text-xs text-ink-muted">재기안 — 원문서 「{resubmitOf.title}」</span>}
        {startedFrom && <span className="rounded bg-navy-soft px-2 py-0.5 text-xs text-navy">{startedFrom}에서 시작</span>}
        {!p.doc && (
          <button type="button" className="ml-auto text-sm text-ink-muted hover:underline" onClick={() => setStage("start")}>
            ← 처음(양식·이전 문서) 다시 고르기
          </button>
        )}
      </div>
      {!p.me.hasStamp && <p className={noticeWarning}>등록된 도장이 없어 결재 칸에 이름이 들어갑니다(내 정보 &gt; 도장 등록).</p>}
      {leftPh && <p className={noticeWarning}>노란 칸({"{{…}}"})은 아직 채우지 않은 곳입니다 — 고쳐 쓰거나 관련 사업·관련근거를 고르면 자동으로 채워집니다.</p>}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
        {/* ---------------- 종이 ---------------- */}
        <div className="min-w-0">
          <div className="mb-2 flex items-center gap-2 text-xs text-ink-muted">
            <span>보기</span>
            <div className="inline-flex overflow-hidden rounded-md border border-line bg-card">
              {(["fit", "100"] as const).map((z) => (
                <button key={z} type="button" onClick={() => setZoom(z)} className={`px-2.5 py-1 ${zoom === z ? "bg-navy text-white" : "hover:bg-surface"}`} aria-pressed={zoom === z}>
                  {z === "fit" ? "화면 맞춤" : "100%"}
                </button>
              ))}
            </div>
            <span className="hidden sm:inline">종이 위에 바로 쓰세요. 인쇄·PDF 모양과 같습니다.</span>
          </div>
          <div className="overflow-x-auto rounded-xl bg-[#dfe5ec] p-3 sm:p-6">
            <div className={`approval-paper mx-auto text-[14px] leading-relaxed text-ink ${zoom === "fit" ? "!w-full max-w-[210mm] !p-[6%] sm:!p-[15mm]" : ""}`}>
              <Letterhead />
              <div className="mt-3 border-t-2 border-ink" />
              <dl className="mt-4 grid grid-cols-[4.5rem_1fr] items-center gap-y-1">
                <dt className="font-semibold">수신</dt>
                <dd>
                  <input className="paper-input" value={recipient} placeholder="내부결재" onChange={(e) => setRecipient(e.target.value)} aria-label="수신(비우면 내부결재)" />
                </dd>
                <dt className="font-semibold">(경유)</dt>
                <dd>
                  <input className="paper-input" value={via} placeholder="" onChange={(e) => setVia(e.target.value)} aria-label="경유" />
                </dd>
                <dt className="font-semibold">제목</dt>
                <dd>
                  <input
                    className={`paper-input text-lg font-bold ${hasPlaceholder(title) ? "bg-amber-100" : ""}`}
                    value={title}
                    maxLength={200}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="제목을 입력하세요"
                    aria-label="제목"
                  />
                </dd>
              </dl>
              <div className="mt-2 border-t border-ink/70" />
              <div className="mt-2">
                <PaperEditor initialHtml={html} resetKey={bodyKey} onChange={setHtml} />
              </div>
              <SheetAttachments names={[...attachments.map((a) => a.name), ...(copyFrom?.on ? Array.from({ length: copyFrom.count }, (_, i) => `(복사할 첨부 ${i + 1})`) : [])]} />
              <SheetApprovalLines lines={previewLines} showStamp={false} docStatus="draft" />
              <SheetFooter docNo={null} execDay="" drafterEmail={p.me.email} secret={visibility === "secret"} />
            </div>
          </div>
        </div>

        {/* ---------------- 오른쪽 패널 ---------------- */}
        <aside className="space-y-3 xl:sticky xl:top-4 xl:max-h-[calc(100vh-2rem)] xl:overflow-y-auto">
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

          <Panel title="결재선">
            {p.templates.length > 0 && (
              <select className={inputCls} defaultValue="" onChange={(e) => { applyLineTemplate(e.target.value); e.target.value = ""; }} aria-label="결재선 틀 불러오기">
                <option value="">결재선 틀 불러오기…</option>
                {p.templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            )}
            {p.missingTeamLead && <p className={noticeWarning}>소속 팀장을 찾지 못했습니다 — 첫 칸의 결재자를 직접 골라 주세요.</p>}
            <ol className="space-y-2">
              <li className="flex items-center gap-2 text-sm">
                <span className="w-12 shrink-0 text-xs text-ink-muted">담당</span>
                <span className="font-medium">{p.me.name}</span>
                <span className="text-xs text-ink-muted">({p.me.rank ?? "직원"})</span>
              </li>
              {approvers.map((a, i) => (
                <li key={i} className="flex items-center gap-1">
                  <span className="w-12 shrink-0 text-xs text-ink-muted">결재 {i + 1}</span>
                  <select className={`${inputCls} mt-0 min-w-0 flex-1`} value={a} aria-label={`결재 ${i + 1}`} onChange={(e) => setApprovers((xs) => xs.map((x, j) => (j === i ? e.target.value : x)))}>
                    <option value="">— 고르세요 —</option>
                    {others.map((s) => (
                      <option key={s.id} value={s.id} disabled={s.id !== a && approvers.includes(s.id)}>
                        {staffLabel(s)}
                      </option>
                    ))}
                  </select>
                  <IconBtn label="위로" disabled={i === 0} onClick={() => move(i, -1)}>
                    ↑
                  </IconBtn>
                  <IconBtn label="아래로" disabled={i === approvers.length - 1} onClick={() => move(i, 1)}>
                    ↓
                  </IconBtn>
                  <IconBtn label="칸 빼기" onClick={() => setApprovers((xs) => xs.filter((_, j) => j !== i))}>
                    ×
                  </IconBtn>
                </li>
              ))}
            </ol>
            <Button variant="secondary" type="button" disabled={approvers.length >= 6} onClick={() => setApprovers((xs) => [...xs, ""])}>
              + 결재 칸
            </Button>
            <PeoplePicker label="협조(의견 — 결재를 막지 않음)" staff={others.filter((s) => !approvers.includes(s.id))} value={cooperators} onChange={setCooperators} />
            <PeoplePicker label="공람(완료 후 알림·열람)" staff={others} value={viewers} onChange={setViewers} />
          </Panel>

          <Panel title="관련근거 · 관련 사업">
            {relatedPick && (
              <p className="flex flex-wrap items-center gap-2 text-sm">
                <span className="rounded bg-navy-soft px-2 py-0.5 text-navy">{relatedBasisText(relatedPick)}</span>
                <button type="button" className="text-xs text-stamp hover:underline" onClick={() => { setRelatedPick(null); setRelatedId(resubmitOf?.id ?? null); }}>
                  연결 빼기
                </button>
              </p>
            )}
            <div className="flex gap-2">
              <input
                className={`${inputCls} mt-0`}
                value={relQ}
                placeholder="이전 결재 문서(제목·동래26-…)"
                aria-label="관련근거 문서 찾기"
                onChange={(e) => setRelQ(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); searchRelated(); } }}
              />
              <Button variant="secondary" type="button" disabled={busy} onClick={searchRelated}>
                찾기
              </Button>
            </div>
            {relHits && (
              <ul className="max-h-48 overflow-y-auto rounded-lg border border-line text-sm">
                {relHits.length === 0 && <li className="px-3 py-2 text-ink-muted">맞는 완료 문서가 없습니다.</li>}
                {relHits.map((d) => (
                  <li key={d.id}>
                    <button type="button" className="w-full px-3 py-1.5 text-left hover:bg-surface" onClick={() => pickRelated(d)}>
                      <span className="font-semibold">{d.doc_no_label ?? "번호 없음"}</span> <span>{d.title}</span>
                      <span className="block text-xs text-ink-muted">
                        {d.drafter_name} · {ymdDot(d.completed_at)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <label className={labelCls}>
              관련 사업(고르면 {"{{사업명}}"} 자동)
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
              관련 회차
              <select className={inputCls} value={roundId} disabled={!programId} onChange={(e) => setRoundId(e.target.value)}>
                <option value="">없음</option>
                {rounds.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label}
                  </option>
                ))}
              </select>
            </label>
          </Panel>

          <Panel title="첨부">
            {copyFrom && !p.doc && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={copyFrom.on} onChange={(e) => setCopyFrom({ ...copyFrom, on: e.target.checked })} />
                원문서 첨부 {copyFrom.count}개도 복사(처음 저장할 때)
              </label>
            )}
            {p.doc ? (
              <>
                <ul className="space-y-1 text-sm">
                  {attachments.map((a) => (
                    <li key={a.path} className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate">📎 {a.name}</span>
                      <span className="text-xs text-ink-muted">{Math.ceil(a.size / 1024).toLocaleString()}KB</span>
                      <button type="button" className="text-xs text-stamp hover:underline" disabled={busy} onClick={() => dropFile(a.path)}>
                        빼기
                      </button>
                    </li>
                  ))}
                </ul>
                <input type="file" multiple disabled={busy} onChange={(e) => { void upload(e.target.files); e.target.value = ""; }} className="text-sm" aria-label="첨부 파일 고르기" />
                <p className="text-xs text-ink-muted">한 파일 20MB 까지. {uploading ? "올리는 중…" : ""}</p>
              </>
            ) : (
              <p className="text-xs text-ink-muted">임시저장한 뒤 파일을 붙일 수 있습니다.</p>
            )}
          </Panel>

          <Panel title="문서 설정">
            <fieldset>
              <legend className={labelCls}>공개 여부</legend>
              <div className="mt-1 flex flex-col gap-1 text-sm">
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
          </Panel>

          <Panel title="양식으로 저장">
            <p className="text-xs text-ink-muted">지금 제목·본문을 다음에 다시 쓰도록 저장합니다. 달·사업명 자리는 {"{{월}}"} {"{{사업명}}"} 처럼 바꿔 두면 자동으로 채워집니다.</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" type="button" disabled={busy} onClick={() => saveAsTemplate(false)}>
                내 양식으로 저장
              </Button>
              {p.me.isDirector && (
                <Button variant="secondary" type="button" disabled={busy} onClick={() => saveAsTemplate(true)}>
                  공용 양식으로 저장
                </Button>
              )}
            </div>
          </Panel>
        </aside>
      </div>
    </div>
  );
}

// =====================================================================
// 시작 단계 — 양식 / 이전 문서 / 빈 문서 + 지난달 이어 쓰기 추천
// =====================================================================
function StartStage({
  docTemplates,
  suggestions,
  busy,
  msg,
  onTemplate,
  onSource,
  onBlank,
}: {
  docTemplates: DocTemplate[];
  suggestions: Suggestion[];
  busy: boolean;
  msg: { ok: boolean; text: string } | null;
  onTemplate: (t: DocTemplate) => void;
  onSource: (id: string, roll: boolean) => void;
  onBlank: () => void;
}) {
  const [mode, setMode] = useState<"template" | "source" | null>(null);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SourcePick[] | null>(null);
  const [pending, start] = useTransition();
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (mode === "source") searchRef.current?.focus();
  }, [mode]);
  const search = () =>
    start(async () => {
      const r = await findCopySources(q);
      setHits(r.ok ? r.docs : []);
    });
  const groups = useMemo(() => {
    const m = new Map<string, DocTemplate[]>();
    for (const t of docTemplates) m.set(t.category, [...(m.get(t.category) ?? []), t]);
    return [...m.entries()];
  }, [docTemplates]);
  const card = "flex flex-col items-start gap-1 rounded-xl border-2 p-5 text-left transition hover:border-navy hover:bg-navy-soft/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-navy";

  return (
    <div className="space-y-5">
      <h1 className="text-xl font-bold text-ink">내부기안 작성 — 어디서 시작할까요?</h1>
      {msg && <p className={msg.ok ? noticeSuccess : noticeError}>{msg.text}</p>}

      {suggestions.length > 0 && (
        <section className={`${cardCls} space-y-2 border-amber-300 bg-amber-50`} aria-label="지난달 문서 이어 쓰기">
          <h2 className="text-sm font-bold text-ink">📅 지난달에 쓴 문서 — 이번 달로 이어 쓰기</h2>
          <ul className="space-y-1">
            {suggestions.map((s) => (
              <li key={s.id}>
                <button type="button" disabled={busy || pending} onClick={() => onSource(s.id, true)} className="flex w-full flex-wrap items-baseline gap-x-2 rounded-lg border border-amber-200 bg-white px-3 py-2 text-left text-sm hover:border-amber-400">
                  <span className="font-semibold text-ink">{s.rolledTitle}</span>
                  <span className="text-xs text-ink-muted">
                    ← {s.doc_no_label ?? "번호 없음"} {s.title}
                    {s.program_name ? ` · ${s.program_name}` : ""}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <p className="text-xs text-ink-muted">달·연도가 다음 달로 바뀌고(바뀐 곳 노란 표시), 원문서 번호가 관련근거로 들어갑니다.</p>
        </section>
      )}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <button type="button" className={`${card} ${mode === "template" ? "border-navy bg-navy-soft/40" : "border-line bg-card"}`} onClick={() => setMode("template")}>
          <span className="text-2xl" aria-hidden>
            📋
          </span>
          <span className="text-base font-bold text-ink">양식으로</span>
          <span className="text-sm text-ink-muted">물품 구매·강사비 지급·운영 계획·결과 보고 등 센터 양식에서 시작</span>
        </button>
        <button type="button" className={`${card} ${mode === "source" ? "border-navy bg-navy-soft/40" : "border-line bg-card"}`} onClick={() => setMode("source")}>
          <span className="text-2xl" aria-hidden>
            📄
          </span>
          <span className="text-base font-bold text-ink">이전 문서로</span>
          <span className="text-sm text-ink-muted">내가 쓴 문서·완료 문서를 복사해 고쳐 쓰기(한글 문서 덮어쓰기처럼)</span>
        </button>
        <button type="button" className={`${card} border-line bg-card`} onClick={onBlank}>
          <span className="text-2xl" aria-hidden>
            ✏️
          </span>
          <span className="text-base font-bold text-ink">빈 문서로</span>
          <span className="text-sm text-ink-muted">처음부터 직접 쓰기</span>
        </button>
      </div>

      {mode === "template" && (
        <section className={`${cardCls} space-y-4`} aria-label="양식 고르기">
          {groups.length === 0 && <p className="text-sm text-ink-muted">쓸 수 있는 양식이 없습니다.</p>}
          {groups.map(([cat, list]) => (
            <div key={cat}>
              <h3 className="mb-2 border-l-4 border-l-navy pl-2 text-sm font-bold text-ink">{cat}</h3>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {list.map((t) => (
                  <button key={t.id} type="button" onClick={() => onTemplate(t)} className="rounded-lg border border-line bg-card px-3 py-2 text-left hover:border-navy hover:bg-surface">
                    <span className="block font-semibold text-ink">{t.name}</span>
                    <span className="block truncate text-xs text-ink-muted">{t.title_pattern || "제목 직접 입력"}</span>
                    <span className="mt-0.5 block text-[11px] text-ink-muted">
                      {t.owner_driver_id ? "내 양식" : "공용"}
                      {t.use_count ? ` · ${t.use_count}번 씀` : ""}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </section>
      )}

      {mode === "source" && (
        <section className={`${cardCls} space-y-3`} aria-label="이전 문서 고르기">
          <div className="flex gap-2">
            <input
              ref={searchRef}
              className={`${inputCls} mt-0`}
              value={q}
              placeholder="제목·문서번호·사업 이름(비우고 찾으면 최근 문서)"
              aria-label="이전 문서 찾기"
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); search(); } }}
            />
            <Button variant="secondary" type="button" disabled={pending} onClick={search}>
              찾기
            </Button>
          </div>
          {hits && (
            <ul className="max-h-[28rem] divide-y divide-rule overflow-y-auto rounded-lg border border-line text-sm">
              {hits.length === 0 && <li className="px-3 py-2 text-ink-muted">맞는 문서가 없습니다.</li>}
              {hits.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                  <span className="min-w-0 flex-1">
                    <span className="font-semibold text-ink">{d.title}</span>
                    <span className="block text-xs text-ink-muted">
                      {d.doc_no_label ?? "번호 없음"} · {d.drafter_name}
                      {d.mine ? "(나)" : ""} · {ymdDot(d.date)}
                      {d.program_name ? ` · ${d.program_name}` : ""}
                    </span>
                  </span>
                  <Button variant="secondary" type="button" disabled={busy || pending} onClick={() => onSource(d.id, false)}>
                    그대로 복사
                  </Button>
                  <Button type="button" disabled={busy || pending} onClick={() => onSource(d.id, true)}>
                    다음 달로 이어 쓰기
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className={`${cardCls} space-y-2 !p-4`}>
      <h2 className="border-l-4 border-l-navy pl-2 text-sm font-bold text-ink">{title}</h2>
      {children}
    </section>
  );
}

function IconBtn({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick} className="h-9 w-8 shrink-0 rounded-md border border-line bg-card text-sm hover:bg-surface disabled:opacity-40">
      {children}
    </button>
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
        <select className={`${inputCls} mt-0 w-full`} value="" aria-label={`${label} 추가`} onChange={(e) => e.target.value && onChange([...value, e.target.value])}>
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
