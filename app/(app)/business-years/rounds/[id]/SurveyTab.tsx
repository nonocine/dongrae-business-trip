"use client";

// 회차 상세 > [만족도] — 양식 지정(기본 = 표준 양식) · 만족도 QR/링크(로그인 없이) · 결과(문항별 평균·분포·소감).
//   응답은 그때 양식 버전 그대로 남습니다. 결과는 양식·버전마다 따로 묶어 보여 줍니다.
import QRCode from "qrcode";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, useTransition } from "react";
import { useRouter } from "next/navigation";
import { btnSecondary, cardCls, inputCls, labelCls } from "@/lib/ui";
import {
  SCALE5_LABELS,
  SURVEY_CHANNELS,
  summarizeSurvey,
  surveyPath,
  type Round,
  type SurveyTemplate,
} from "@/lib/businessRoundOptions";
import { labelOf } from "@/lib/businessYearOptions";
import { chooseRoundTemplate, getSurveyResults, removeSurveyResponse, type SurveyResults } from "../../roundMediaActions";
import { MsgLine, type Msg } from "../../shared";

export default function SurveyTab({
  round,
  templates,
  surveyKey,
}: {
  round: Round;
  templates: SurveyTemplate[];
  surveyKey: string;
}) {
  const router = useRouter();
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, start] = useTransition();
  const fallback = templates.find((t) => t.is_default) ?? null;
  const current = templates.find((t) => t.id === round.survey_template_id) ?? fallback;
  const choices = templates.filter((t) => t.is_active || t.id === round.survey_template_id);

  const choose = (id: string) => {
    setMsg(null);
    start(async () => {
      const res = await chooseRoundTemplate(round.id, id || null);
      if (!res.ok) setMsg({ ok: false, text: res.message });
      else {
        setMsg({ ok: true, text: "양식을 바꿨습니다. 앞으로 들어오는 응답부터 새 양식입니다." });
        router.refresh();
      }
    });
  };

  return (
    <div className="space-y-4">
      <section className={cardCls} aria-label="만족도 양식">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <label className={labelCls}>
            만족도 양식
            <select className={inputCls} value={round.survey_template_id ?? ""} onChange={(e) => choose(e.target.value)} disabled={busy}>
              <option value="">(기본 양식{fallback ? `: ${fallback.name}` : ""})</option>
              {choices.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} · v{t.version}
                  {t.is_default ? " (기본)" : ""}
                  {t.is_active ? "" : " (사용 안 함)"}
                </option>
              ))}
            </select>
          </label>
          <div className="text-xs text-ink-muted md:self-end">
            {current ? `문항 ${current.questions.length}개 · 버전 ${current.version}` : "양식이 없습니다."}
            <span className="block text-[11px] text-ink-hint">양식은 사업 문 &lsquo;만족도 양식&rsquo;에서 만들고 고칩니다.</span>
          </div>
        </div>
        {current && (
          <ol className="mt-3 list-decimal space-y-0.5 pl-5 text-xs text-ink-body">
            {current.questions.map((q) => (
              <li key={q.key}>
                {q.text}
                <span className="ml-1 text-ink-hint">
                  ({q.type === "scale5" ? "5점" : q.type === "choice" ? `선택: ${q.options?.join("/")}` : "글"}
                  {q.required ? "" : ", 선택 답"})
                </span>
              </li>
            ))}
          </ol>
        )}
        <div className="mt-2">
          <MsgLine msg={msg} />
        </div>
      </section>

      <SurveyLinks roundId={round.id} surveyKey={surveyKey} title={round.title} />
      <SurveyResultsPanel roundId={round.id} />
    </div>
  );
}

const noSubscribe = () => () => {};

function SurveyLinks({ roundId, surveyKey, title }: { roundId: string; surveyKey: string; title: string }) {
  // 지금 여는 주소(운영·미리보기)의 origin — 서버 렌더 때는 빈 값.
  const origin = useSyncExternalStore(
    noSubscribe,
    () => window.location.origin,
    () => "",
  );
  const [qr, setQr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const qrUrl = origin ? `${origin}${surveyPath(roundId, surveyKey, "qr")}` : "";
  const linkUrl = origin ? `${origin}${surveyPath(roundId, surveyKey, "link")}` : "";
  const paperUrl = origin ? `${origin}${surveyPath(roundId, surveyKey, "paper")}` : "";
  useEffect(() => {
    if (!qrUrl) return;
    let alive = true;
    QRCode.toDataURL(qrUrl, { width: 600, margin: 2, errorCorrectionLevel: "M" }).then((d) => {
      if (alive) setQr(d);
    });
    return () => {
      alive = false;
    };
  }, [qrUrl]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(linkUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("아래 링크를 복사하세요", linkUrl);
    }
  };

  return (
    <section className={cardCls} aria-label="만족도 QR·링크">
      <h3 className="text-sm font-semibold text-ink">만족도 QR·링크 (로그인 없이 응답)</h3>
      <div className="mt-2 flex flex-wrap items-start gap-4">
        {qr ? (
          // eslint-disable-next-line @next/next/no-img-element -- 화면에서 만든 QR(data URL)
          <img src={qr} alt="만족도 QR" className="h-40 w-40 rounded border border-rule" />
        ) : (
          <div className="h-40 w-40 rounded border border-rule bg-surface" />
        )}
        <div className="min-w-0 flex-1 space-y-2 text-sm">
          <p className="break-all text-xs text-ink-muted">{linkUrl}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btnSecondary} onClick={() => void copy()} disabled={!linkUrl}>
              {copied ? "복사했습니다" : "링크 복사"}
            </button>
            {qr && (
              <a className={btnSecondary} href={qr} download={`${title.replace(/[\\/:*?"<>|]/g, "_")}_만족도QR.png`}>
                QR 내려받기
              </a>
            )}
            {qrUrl && (
              <a className={btnSecondary} href={qrUrl} target="_blank" rel="noreferrer">
                설문 화면 열기
              </a>
            )}
            {paperUrl && (
              <a className={btnSecondary} href={paperUrl} target="_blank" rel="noreferrer" title="종이 설문지를 직원이 대신 입력">
                종이 응답 입력
              </a>
            )}
          </div>
          <p className="text-[11px] text-ink-hint">QR 로 들어온 응답은 &lsquo;QR&rsquo;, 링크는 &lsquo;링크&rsquo;, 종이 응답 입력은 &lsquo;종이&rsquo;로 남습니다.</p>
        </div>
      </div>
    </section>
  );
}

function SurveyResultsPanel({ roundId }: { roundId: string }) {
  const router = useRouter();
  const [data, setData] = useState<SurveyResults | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const [loading, startLoad] = useTransition();
  const [showList, setShowList] = useState(false);

  const reload = useCallback(() => {
    startLoad(async () => {
      const res = await getSurveyResults(roundId);
      if (!res.ok) setMsg({ ok: false, text: res.message });
      else setData(res.results);
    });
  }, [roundId]);
  useEffect(() => {
    reload();
  }, [reload]);

  const groups = useMemo(() => {
    if (!data) return [];
    const m = new Map<string, typeof data.responses>();
    for (const r of data.responses) {
      const k = `${r.template_id ?? ""}:${r.template_version ?? ""}`;
      m.set(k, [...(m.get(k) ?? []), r]);
    }
    return [...m.entries()].map(([k, rs]) => ({ key: k, responses: rs, questions: data.versions[k] ?? null }));
  }, [data]);

  const drop = (id: string) => {
    if (!window.confirm("이 응답을 지울까요? (잘못 넣은 종이 응답 등)")) return;
    startLoad(async () => {
      const res = await removeSurveyResponse(roundId, id);
      if (!res.ok) setMsg({ ok: false, text: res.message });
      reload();
      router.refresh();
    });
  };

  return (
    <section className="space-y-3" aria-label="만족도 결과">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-ink">
          결과 · 응답 {data?.responses.length ?? 0}건
          {data && data.responses.length > 0 && (
            <span className="ml-2 text-xs font-normal text-ink-muted">
              {SURVEY_CHANNELS.map((c) => `${c.label} ${data.responses.filter((r) => r.channel === c.value).length}`).join(" · ")}
            </span>
          )}
        </h3>
        <button type="button" className={btnSecondary} onClick={reload} disabled={loading}>
          {loading ? "불러오는 중…" : "새로 고침"}
        </button>
      </div>
      <MsgLine msg={msg} />
      {data && data.responses.length === 0 && <p className={`${cardCls} text-center text-sm text-ink-muted`}>아직 응답이 없습니다.</p>}

      {groups.map((g) => (
        <div key={g.key} className={cardCls}>
          {groups.length > 1 && (
            <p className="mb-2 text-xs text-ink-muted">
              양식 버전 {g.key.split(":")[1] || "?"} · 응답 {g.responses.length}건
            </p>
          )}
          {!g.questions ? (
            <p className="text-xs text-ink-muted">이 응답들의 양식 문항 기록을 찾지 못했습니다(응답 {g.responses.length}건).</p>
          ) : (
            <ul className="space-y-4">
              {summarizeSurvey(g.questions, g.responses).map((st, i) => (
                <li key={st.q.key}>
                  <p className="text-sm font-medium text-ink">
                    {i + 1}. {st.q.text}
                    <span className="ml-2 text-xs font-normal text-ink-muted">응답 {st.n}</span>
                  </p>
                  {st.kind === "scale5" && (
                    <div className="mt-1">
                      <p className="text-sm text-ink-body">
                        평균 <span className="text-lg font-bold tabular-nums text-navy">{st.avg ?? "-"}</span> / 5
                      </p>
                      <Bars rows={st.dist.map((c, j) => ({ label: `${j + 1} ${SCALE5_LABELS[j]}`, count: c })).reverse()} total={st.n} />
                    </div>
                  )}
                  {st.kind === "choice" && <Bars rows={st.counts.map((c) => ({ label: c.option, count: c.count }))} total={st.n} />}
                  {st.kind === "text" &&
                    (st.texts.length === 0 ? (
                      <p className="mt-1 text-xs text-ink-hint">적은 사람이 없습니다.</p>
                    ) : (
                      <ul className="mt-1 max-h-64 space-y-1 overflow-auto rounded-lg bg-surface p-2 text-sm text-ink-body">
                        {st.texts.map((t, j) => (
                          <li key={j} className="whitespace-pre-wrap border-b border-rule/60 pb-1 last:border-0">
                            {t}
                          </li>
                        ))}
                      </ul>
                    ))}
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}

      {data && data.responses.length > 0 && (
        <div>
          <button type="button" className="text-xs text-ink-muted hover:underline" onClick={() => setShowList((v) => !v)}>
            {showList ? "응답 목록 닫기" : "응답 하나씩 보기·지우기"}
          </button>
          {showList && (
            <ul className="mt-2 divide-y divide-rule rounded-lg border border-rule text-xs">
              {data.responses.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
                  <span className="text-ink-body">
                    {new Date(r.submitted_at).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })} · {labelOf(SURVEY_CHANNELS, r.channel)} · v
                    {r.template_version ?? "?"}
                  </span>
                  <button type="button" className="text-stamp hover:underline" onClick={() => drop(r.id)}>
                    지우기
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

function Bars({ rows, total }: { rows: { label: string; count: number }[]; total: number }) {
  return (
    <ul className="mt-1 space-y-1">
      {rows.map((r) => {
        const pct = total ? Math.round((r.count / total) * 100) : 0;
        return (
          <li key={r.label} className="grid grid-cols-[8rem_1fr_4.5rem] items-center gap-2 text-xs">
            <span className="truncate text-ink-body">{r.label}</span>
            <span className="h-3 overflow-hidden rounded bg-surface">
              <span className="block h-full rounded bg-navy" style={{ width: `${pct}%` }} />
            </span>
            <span className="text-right tabular-nums text-ink-muted">
              {r.count}명 · {pct}%
            </span>
          </li>
        );
      })}
    </ul>
  );
}
