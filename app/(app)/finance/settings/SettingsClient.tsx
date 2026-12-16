"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { formatDocNo, type FinanceSettings, type OrgUnitRow, type TransferLevelKey } from "@/lib/financeSettings.shared";
import { btnPrimary, btnSecondary, cardCls, inputCls, labelCls, noticeError, noticeSuccess, noticeWarning, tableHeadCls, tableRowCls } from "@/lib/ui";
import { saveOrgUnitAction, saveSettingsAction } from "./actions";

type Props = {
  settings: FinanceSettings;
  units: OrgUnitRow[];
  expOfficers: string[];
  revOfficers: string[];
  headFound: boolean;
  log: { target: string; by: string; at: string }[];
  canEdit: boolean;
};
const LEVELS: { key: TransferLevelKey; label: string }[] = [
  { key: "gwan", label: "관 사이" },
  { key: "hang", label: "항 사이" },
  { key: "mok", label: "목 사이" },
  { key: "semok", label: "같은 목 안 세목 사이" },
];
const lines = (s: string) => s.split(/[\n,]/).map((x) => x.trim()).filter(Boolean);
const TARGET_LABEL = (t: string) => (t === "settings" ? "회계 설정" : t.startsWith("org_unit:") ? `회계 단위 ${t.slice(9)}` : t);

export default function SettingsClient(p: Props) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const s0 = p.settings;
  const [methods, setMethods] = useState(s0.payment_methods.join("\n"));
  const [ranks, setRanks] = useState(s0.budget_viewer_ranks.join(", "));
  const [head, setHead] = useState(s0.head_rank);
  const [fmtRes, setFmtRes] = useState(s0.exp_resolution_format);
  const [fmtPay, setFmtPay] = useState(s0.exp_payorder_format);
  const [fmtRev, setFmtRev] = useState(s0.rev_resolution_format);
  const [rules, setRules] = useState(s0.transfer_rules);
  const [basis, setBasis] = useState<TransferLevelKey[]>(s0.transfer_basis_required);
  const [supp, setSupp] = useState(s0.supplementary_note);
  const [units, setUnits] = useState(p.units.map((u) => ({ ...u, kw: u.department_keywords.join(", ") })));
  const ro = !p.canEdit;

  const run = (fn: () => Promise<{ ok: true } | { ok: false; message: string }>, ok: string) =>
    start(async () => {
      setMsg(null);
      const r = await fn();
      if (!r.ok) return setMsg({ ok: false, text: r.message });
      setMsg({ ok: true, text: ok });
      router.refresh();
    });
  const saveSettings = () =>
    run(
      () =>
        saveSettingsAction({
          payment_methods: lines(methods),
          budget_viewer_ranks: lines(ranks),
          head_rank: head,
          exp_resolution_format: fmtRes,
          exp_payorder_format: fmtPay,
          rev_resolution_format: fmtRev,
          transfer_rules: rules,
          transfer_basis_required: basis,
          supplementary_note: supp,
        }),
      "회계 설정을 저장했습니다.",
    );

  const preview = (f: string) => formatDocNo(f, 2027, 12) ?? "({n}이 없습니다)";

  return (
    <div className="space-y-4">
      {msg && <p className={msg.ok ? noticeSuccess : noticeError}>{msg.text}</p>}
      {ro && <p className={noticeWarning}>보기만 할 수 있습니다. 고치기는 관장·회계 담당만 할 수 있습니다.</p>}

      <section className={`${cardCls} space-y-3`}>
        <h3 className="text-base font-bold text-ink">회계 단위</h3>
        <p className="text-xs text-ink-muted">사용하는 회계만 결의서·예산 화면에 나옵니다. 부서 낱말이 직원의 부서 이름에 들어가면 그 회계가 기본으로 잡힙니다.</p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className={tableHeadCls}>
                <th className="py-2 pr-2">코드</th>
                <th className="py-2 pr-2">이름</th>
                <th className="py-2 pr-2">짧은 이름</th>
                <th className="py-2 pr-2">부서 낱말</th>
                <th className="py-2 pr-2">따로 정산</th>
                <th className="py-2 pr-2">사용</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {units.map((u, i) => (
                <tr key={u.code} className={tableRowCls}>
                  <td className="py-2 pr-2 font-mono">{u.code}</td>
                  <td className="py-2 pr-2">
                    <input className={inputCls} value={u.name} readOnly={ro} onChange={(e) => setUnits((xs) => xs.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                  </td>
                  <td className="py-2 pr-2">
                    <input className={`${inputCls} w-24`} value={u.short_name} readOnly={ro} onChange={(e) => setUnits((xs) => xs.map((x, j) => (j === i ? { ...x, short_name: e.target.value } : x)))} />
                  </td>
                  <td className="py-2 pr-2">
                    <input className={inputCls} value={u.kw} readOnly={ro} placeholder="예) 방과후" onChange={(e) => setUnits((xs) => xs.map((x, j) => (j === i ? { ...x, kw: e.target.value } : x)))} />
                  </td>
                  <td className="py-2 pr-2 text-center">
                    <input type="checkbox" checked={u.settles_separately} disabled={ro} onChange={(e) => setUnits((xs) => xs.map((x, j) => (j === i ? { ...x, settles_separately: e.target.checked } : x)))} />
                  </td>
                  <td className="py-2 pr-2 text-center">
                    <input type="checkbox" checked={u.is_active} disabled={ro} onChange={(e) => setUnits((xs) => xs.map((x, j) => (j === i ? { ...x, is_active: e.target.checked } : x)))} />
                  </td>
                  <td className="py-2">
                    {!ro && (
                      <button
                        type="button"
                        className={btnSecondary}
                        disabled={pending}
                        onClick={() => run(() => saveOrgUnitAction({ ...u, department_keywords: lines(u.kw) }), `${u.code} 회계 단위를 저장했습니다.`)}
                      >
                        저장
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className={`${cardCls} space-y-2`}>
        <h3 className="text-base font-bold text-ink">결재 역할</h3>
        <p className="text-sm text-ink-body">
          지출원(지출결의 ② 지출 결재): <strong>{p.expOfficers.join(", ") || "지정 안 됨 — 지출 결재를 올릴 수 없습니다"}</strong>
        </p>
        <p className="text-sm text-ink-body">
          수입원(수입결의 마지막 결재자 앞): <strong>{p.revOfficers.join(", ") || "지정 안 됨 — 기본 결재선 그대로"}</strong>
        </p>
        <p className="text-xs text-ink-muted">
          지출원·수입원은 직무로 정합니다. 바꾸려면{" "}
          <Link href="/hr?tab=records" className="text-navy hover:underline">
            권한·직무 지정
          </Link>
          에서 직원에게 「지출원」「수입원」 직무를 주세요(관장만 지정). 여럿이면 이름순 첫 사람이 들어갑니다.
        </p>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="space-y-1">
            <span className={labelCls}>기관장 직급(지출 결재 마지막 결재자)</span>
            <input className={inputCls} value={head} readOnly={ro} onChange={(e) => setHead(e.target.value)} />
            {!p.headFound && <span className="text-xs text-stamp">이 직급의 재직 직원이 없습니다.</span>}
          </label>
          <label className="space-y-1">
            <span className={labelCls}>예산·회계 화면을 볼 수 있는 직급(쉼표로)</span>
            <input className={inputCls} value={ranks} readOnly={ro} onChange={(e) => setRanks(e.target.value)} />
            <span className="text-xs text-ink-muted">이 직급이 아니어도 「회계」 직무가 있으면 봅니다. 고치기는 관장·회계 직무만.</span>
          </label>
        </div>
      </section>

      <section className={`${cardCls} grid gap-3 md:grid-cols-2`}>
        <div className="space-y-1">
          <span className={labelCls}>결제방법(한 줄에 하나)</span>
          <textarea className={`${inputCls} min-h-32`} value={methods} readOnly={ro} onChange={(e) => setMethods(e.target.value)} />
        </div>
        <div className="space-y-2">
          <p className={labelCls}>번호 모양 — {"{year}"} 연도, {"{n}"} 번호</p>
          {(
            [
              ["지출결의(원인행위)", fmtRes, setFmtRes],
              ["지급명령", fmtPay, setFmtPay],
              ["수입결의", fmtRev, setFmtRev],
            ] as const
          ).map(([label, v, set]) => (
            <label key={label} className="block space-y-0.5">
              <span className="text-xs text-ink-body">{label}</span>
              <input className={inputCls} value={v} readOnly={ro} onChange={(e) => set(e.target.value)} />
              <span className="text-xs text-ink-muted">예: {preview(v)}</span>
            </label>
          ))}
          <p className="text-xs text-ink-muted">모양만 바뀌고 번호(숫자)는 그대로 이어집니다.</p>
        </div>
      </section>

      <section className={`${cardCls} space-y-2`}>
        <h3 className="text-base font-bold text-ink">예산 전용 규칙(기관 규정)</h3>
        <p className="text-xs text-ink-muted">예산 변경에서 전용을 올릴 때 단계별로 보여 줄 안내와, 승인 근거를 꼭 적게 할 단계입니다.</p>
        {LEVELS.map((l) => (
          <div key={l.key} className="grid items-center gap-2 md:grid-cols-[140px_1fr_auto]">
            <span className="text-sm text-ink-body">{l.label}</span>
            <input className={inputCls} value={rules[l.key]} readOnly={ro} onChange={(e) => setRules({ ...rules, [l.key]: e.target.value })} />
            <label className="flex items-center gap-1 text-xs whitespace-nowrap">
              <input
                type="checkbox"
                disabled={ro}
                checked={basis.includes(l.key)}
                onChange={(e) => setBasis((b) => (e.target.checked ? [...b, l.key] : b.filter((x) => x !== l.key)))}
              />
              근거 필수
            </label>
          </div>
        ))}
        <label className="block space-y-1">
          <span className={labelCls}>추경 결재 문서의 안내 문구</span>
          <input className={inputCls} value={supp} readOnly={ro} onChange={(e) => setSupp(e.target.value)} />
        </label>
      </section>

      {!ro && (
        <div className="flex items-center gap-3">
          <button type="button" className={btnPrimary} disabled={pending} onClick={saveSettings}>
            회계 설정 저장
          </button>
          {s0.updated_at && (
            <span className="text-xs text-ink-muted">
              마지막 저장 {s0.updated_at.slice(0, 16).replace("T", " ")} · {s0.updated_by}
            </span>
          )}
        </div>
      )}

      {p.log.length > 0 && (
        <section className={`${cardCls} space-y-1`}>
          <h3 className="text-sm font-bold text-ink">바꾼 기록</h3>
          <ul className="text-xs text-ink-body">
            {p.log.map((l, i) => (
              <li key={i}>
                {l.at.slice(0, 16).replace("T", " ")} · {TARGET_LABEL(l.target)} · {l.by}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
