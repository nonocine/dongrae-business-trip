"use client";

// 회차 상세 > [결과보고서] — 일정·일지·출석·만족도·사진·결의서로 초안을 자동으로 채우고, 직원이 고쳐 저장합니다.
//   숫자(참여·만족도 평균·예산)는 고치지 않고 매번 다시 셉니다. 글(개요·운영 내용·소감·사진 선택·평가)만 저장.
//   Word(센터 양식) 받기 · 결재 문서(작성 중) 만들기 · 결재 문서가 연결되면 '보고 완료'.
//   개인정보: 명단·이름은 보고서에 넣지 않습니다(숫자만).
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import Button from "@/app/components/Button";
import { cardCls, inputCls, labelCls } from "@/lib/ui";
import { won } from "@/lib/businessYearOptions";
import type { Round } from "@/lib/businessRoundOptions";
import { REPORT_PHOTO_MAX, REPORT_QUOTE_MAX, execRate, type ReportText } from "@/lib/roundReport";
import type { RoundReportContext } from "@/lib/roundReportData";
import { getRoundReport, makeReportApproval, resetRoundReport, saveRoundReport, setRoundReported } from "../../reportActions";
import { MsgLine, clearUnsaved, useDirtyFlag, type Msg } from "../../shared";

const DIRTY_KEY = "round-report";
const OVERVIEW_FIELDS: { key: keyof ReportText["overview"]; label: string }[] = [
  { key: "program", label: "사업명" },
  { key: "round", label: "회차" },
  { key: "period", label: "기간" },
  { key: "place", label: "장소" },
  { key: "target", label: "대상" },
  { key: "partners", label: "참여 기관" },
];

export default function ReportTab({ round }: { round: Round }) {
  const router = useRouter();
  const [ctx, setCtx] = useState<RoundReportContext | null>(null);
  const [text, setText] = useState<ReportText | null>(null);
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  useDirtyFlag(DIRTY_KEY, dirty);

  const load = (after?: Msg) =>
    start(async () => {
      const r = await getRoundReport(round.id);
      if (!r.ok) {
        setMsg({ ok: false, text: r.message });
        return;
      }
      setCtx(r.report);
      setText(r.report.text);
      setDirty(false);
      clearUnsaved(DIRTY_KEY);
      if (after !== undefined) setMsg(after);
    });

  useEffect(() => {
    load();
    // 회차가 바뀔 때만 다시 읽습니다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [round.id]);

  if (!ctx || !text) return <p className="py-6 text-center text-sm text-ink-hint">{msg?.text ?? "불러오는 중…"}</p>;

  const edit = (next: ReportText) => {
    setText(next);
    setDirty(true);
  };
  const f = ctx.figures;
  const save = (then?: () => void) =>
    start(async () => {
      setMsg(null);
      const r = await saveRoundReport(round.id, text);
      if (!r.ok) {
        setMsg({ ok: false, text: r.message });
        return;
      }
      setDirty(false);
      clearUnsaved(DIRTY_KEY);
      if (then) then();
      else load({ ok: true, text: "저장했습니다." });
    });
  const download = () =>
    save(() => {
      window.location.href = `/business-years/rounds/${round.id}/report-docx`;
      load({ ok: true, text: "저장하고 Word 파일을 받습니다." });
    });
  const togglePhoto = (id: string) => {
    const has = text.photoIds.includes(id);
    if (!has && text.photoIds.length >= REPORT_PHOTO_MAX) {
      setMsg({ ok: false, text: `사진은 ${REPORT_PHOTO_MAX}장까지 넣을 수 있습니다.` });
      return;
    }
    edit({ ...text, photoIds: has ? text.photoIds.filter((x) => x !== id) : [...text.photoIds, id] });
  };
  const hasApproval = ctx.approvals.length > 0;
  const reported = round.status === "reported";

  return (
    <div className="space-y-4">
      <section className={cardCls}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-ink">회차 결과보고서</h3>
            <p className="mt-1 text-xs leading-relaxed text-ink-muted">
              일정·일지·출석·만족도·사진·결의서로 자동으로 채운 초안입니다. 글은 고쳐서 저장하고, 숫자는 자료가 바뀌면 저절로 다시 셉니다.
              참여자 이름은 넣지 않습니다.
            </p>
            <p className="mt-1 text-xs text-ink-hint">
              {ctx.saved ? `마지막 저장: ${ctx.saved.at.slice(0, 16).replace("T", " ")}${ctx.saved.by ? ` · ${ctx.saved.by}` : ""}` : "아직 저장 안 함(자동 초안)"}
              {dirty && <span className="ml-2 font-semibold text-warning">저장 안 한 변경 있음</span>}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button disabled={pending || !dirty} onClick={() => save()}>
              저장
            </Button>
            <Button variant="secondary" disabled={pending} onClick={download}>
              Word 받기
            </Button>
            <Button
              variant="secondary"
              disabled={pending}
              onClick={() => {
                if (!window.confirm("고친 글을 버리고 지금 자료로 다시 채울까요?")) return;
                start(async () => {
                  const r = await resetRoundReport(round.id);
                  if (!r.ok) setMsg({ ok: false, text: r.message });
                  else load({ ok: true, text: "자동 내용으로 다시 채웠습니다." });
                });
              }}
            >
              자동 내용으로 다시 채우기
            </Button>
          </div>
        </div>
        <div className="mt-2">
          <MsgLine msg={msg} />
        </div>
      </section>

      <section className={cardCls} aria-label="결재·보고 완료">
        <h3 className="text-sm font-bold text-ink">결재 · 보고 완료</h3>
        {ctx.approvals.length > 0 ? (
          <ul className="mt-2 space-y-1 text-sm">
            {ctx.approvals.map((d) => (
              <li key={d.id} className="text-ink-body">
                <Link href={`/approvals/${d.id}`} className="underline-offset-2 hover:underline">
                  {d.title}
                </Link>
                <span className="ml-2 text-xs text-ink-muted">
                  {d.doc_no_label ?? "번호 없음"} · {DOC_STATUS[d.status] ?? d.status}
                  {d.id === ctx.resultDocId ? " · 결과보고 문서" : ""}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-xs text-ink-muted">연결된 결재 문서가 없습니다.</p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            variant="secondary"
            disabled={pending || dirty || !ctx.saved || (!!ctx.resultDocId && ctx.approvals.some((d) => d.id === ctx.resultDocId))}
            title={!ctx.saved || dirty ? "보고서를 먼저 저장하세요." : undefined}
            onClick={() =>
              start(async () => {
                setMsg(null);
                const r = await makeReportApproval(round.id);
                if (!r.ok) setMsg({ ok: false, text: r.message });
                else {
                  load({ ok: true, text: "결재 문서(임시저장)를 만들었습니다 — 결재판에서 결재선을 확인하고 상신하세요." });
                  router.push(`/approvals/new?id=${r.id}`);
                }
              })
            }
          >
            결재 문서 만들기
          </Button>
          <Button
            disabled={pending || !hasApproval || reported || round.status === "cancelled"}
            title={hasApproval ? undefined : "결재 문서가 연결되어야 합니다."}
            onClick={() => {
              if (!window.confirm("이 회차를 '보고 완료'로 바꿀까요?")) return;
              start(async () => {
                const r = await setRoundReported(round.id);
                if (!r.ok) setMsg({ ok: false, text: r.message });
                else {
                  setMsg({ ok: true, text: "보고 완료로 바꿨습니다." });
                  router.refresh();
                }
              });
            }}
          >
            {reported ? "보고 완료됨" : "보고 완료로 바꾸기"}
          </Button>
        </div>
      </section>

      <section className={cardCls}>
        <h3 className="text-sm font-bold text-navy">1. 개요</h3>
        <div className="mt-2 grid grid-cols-1 gap-3 md:grid-cols-2">
          {OVERVIEW_FIELDS.map((o) => (
            <label key={o.key} className={labelCls}>
              {o.label}
              <input
                className={inputCls}
                value={text.overview[o.key]}
                onChange={(e) => edit({ ...text, overview: { ...text.overview, [o.key]: e.target.value } })}
              />
            </label>
          ))}
        </div>
      </section>

      <section className={cardCls}>
        <h3 className="text-sm font-bold text-navy">2. 운영 내용</h3>
        {text.sessions.length === 0 && <p className="mt-2 text-sm text-ink-hint">일정이 없습니다. &apos;일정&apos; 탭에서 먼저 넣으세요.</p>}
        <ol className="mt-2 space-y-3">
          {text.sessions.map((s, i) => (
            <li key={s.id} className="grid grid-cols-1 gap-2 md:grid-cols-[12rem_1fr]">
              <input
                className={inputCls}
                aria-label={`${i + 1}차 일정`}
                value={s.date}
                onChange={(e) => edit({ ...text, sessions: text.sessions.map((x) => (x.id === s.id ? { ...x, date: e.target.value } : x)) })}
              />
              <textarea
                className={`${inputCls} min-h-20`}
                aria-label={`${i + 1}차 내용`}
                value={s.content}
                onChange={(e) => edit({ ...text, sessions: text.sessions.map((x) => (x.id === s.id ? { ...x, content: e.target.value } : x)) })}
              />
            </li>
          ))}
        </ol>
      </section>

      <section className={cardCls}>
        <h3 className="text-sm font-bold text-navy">3. 참여 현황 (자동)</h3>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[36rem] text-center text-sm tabular-nums">
            <thead className="text-xs text-ink-muted">
              <tr>
                {["실인원", "연인원", "청소년", "성인", "남", "여", "성별 미기재"].map((h) => (
                  <th key={h} className="border-b border-line px-2 py-1 font-semibold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                {[f.real, f.total, f.youth, f.adult, f.gender.male, f.gender.female, f.gender.unknown].map((n, i) => (
                  <td key={i} className="px-2 py-1.5">
                    {won(n)}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
        {f.levels.length > 0 && (
          <p className="mt-2 text-xs text-ink-body">학교급: {f.levels.map((l) => `${l.label} ${l.count}`).join(" · ")}</p>
        )}
        <p className="mt-1 text-[11px] text-ink-hint">
          {f.countMode === "roster" ? "명단형 — 실인원·성별·학교급은 명단 기준, 연인원은 출석 합계." : "인원수형 — 성별은 일정별 인원의 합계(연인원 기준), 학교급 없음."}
        </p>
      </section>

      <section className={cardCls}>
        <h3 className="text-sm font-bold text-navy">4. 만족도 (응답 {f.survey.n}건)</h3>
        {f.survey.scales.length ? (
          <ul className="mt-2 space-y-0.5 text-sm">
            {f.survey.scales.map((s) => (
              <li key={s.text} className="flex justify-between gap-3 border-b border-line py-1">
                <span className="text-ink-body">{s.text}</span>
                <span className="shrink-0 tabular-nums font-semibold text-ink">{s.avg == null ? "-" : s.avg.toFixed(2)} / 5</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-ink-hint">5점 문항 응답이 없습니다.</p>
        )}
        <p className="mt-3 text-xs font-semibold text-ink-muted">참여 소감 발췌(최대 {REPORT_QUOTE_MAX}개 · 이름이 들어 있으면 지워 주세요)</p>
        <div className="mt-1 space-y-2">
          {Array.from({ length: REPORT_QUOTE_MAX }, (_, i) => (
            <input
              key={i}
              className={inputCls}
              aria-label={`소감 ${i + 1}`}
              value={text.quotes[i] ?? ""}
              onChange={(e) => {
                const q = Array.from({ length: REPORT_QUOTE_MAX }, (_, k) => text.quotes[k] ?? "");
                q[i] = e.target.value;
                edit({ ...text, quotes: q });
              }}
            />
          ))}
        </div>
      </section>

      <section className={cardCls}>
        <h3 className="text-sm font-bold text-navy">5. 예산 집행 (자동)</h3>
        <table className="mt-2 w-full text-sm tabular-nums">
          <thead className="text-xs text-ink-muted">
            <tr>
              {["", "예정", "결의 합계", "집행률", "결의서"].map((h) => (
                <th key={h} className="border-b border-line px-2 py-1 text-right font-semibold first:text-left">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(
              [
                ["수입", f.budget.plannedRevenue, f.budget.revenue, f.budget.revenueDocs],
                ["지출", f.budget.plannedExpense, f.budget.expense, f.budget.expenseDocs],
              ] as const
            ).map(([k, plan, act, n]) => {
              const rate = execRate(act, plan);
              return (
                <tr key={k}>
                  <td className="px-2 py-1.5 text-left">{k}</td>
                  <td className="px-2 py-1.5 text-right">{plan == null ? "-" : `${won(plan)}원`}</td>
                  <td className="px-2 py-1.5 text-right">{won(act)}원</td>
                  <td className="px-2 py-1.5 text-right">{rate == null ? "-" : `${rate}%`}</td>
                  <td className="px-2 py-1.5 text-right">{n}건</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="mt-1 text-[11px] text-ink-hint">이 회차에 연결된 결의서 중 작성 중·반려·취소를 뺀 금액입니다(&apos;돈·문서&apos; 탭에서 연결).</p>
      </section>

      <section className={cardCls}>
        <h3 className="text-sm font-bold text-navy">
          6. 사진 ({text.photoIds.length}/{REPORT_PHOTO_MAX}장 · 2열)
        </h3>
        {ctx.photoBlocked ? (
          <p className="mt-2 text-sm text-ink-hint">사진 동의 범위가 &apos;사용 안 함&apos;이라 보고서에 사진을 넣지 않습니다(&apos;사진&apos; 탭에서 바꿀 수 있음).</p>
        ) : ctx.photos.length === 0 ? (
          <p className="mt-2 text-sm text-ink-hint">올린 사진이 없습니다.</p>
        ) : (
          <ul className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
            {ctx.photos.map((p) => {
              const on = text.photoIds.includes(p.id);
              const order = text.photoIds.indexOf(p.id) + 1;
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={() => togglePhoto(p.id)}
                    className={`relative block aspect-[4/3] w-full overflow-hidden rounded-lg border-2 ${on ? "border-navy" : "border-transparent opacity-60 hover:opacity-100"}`}
                  >
                    {p.url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={p.url} alt={p.caption ?? "회차 사진"} className="h-full w-full object-cover" />
                    ) : (
                      <span className="text-xs text-ink-hint">미리보기 없음</span>
                    )}
                    {on && <span className="absolute left-1 top-1 rounded bg-navy px-1.5 text-xs font-bold text-white">{order}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className={cardCls}>
        <h3 className="text-sm font-bold text-navy">7. 평가 및 개선점</h3>
        <textarea
          className={`${inputCls} mt-2 min-h-32`}
          aria-label="평가 및 개선점"
          placeholder="잘된 점, 아쉬운 점, 다음 회차에 바꿀 점을 적어 주세요."
          value={text.evaluation}
          onChange={(e) => edit({ ...text, evaluation: e.target.value })}
        />
      </section>
    </div>
  );
}

const DOC_STATUS: Record<string, string> = {
  draft: "임시저장",
  pending: "결재 중",
  approved: "완료",
  rejected: "반려",
};
