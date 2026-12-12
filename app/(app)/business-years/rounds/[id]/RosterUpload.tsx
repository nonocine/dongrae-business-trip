"use client";

// 명단 엑셀(.xlsx/.csv) 올리기 — 파일 읽기 → 첫 행 머리글로 열 자동 맞춤 → 못 맞춘 열은 직접 고르기
//   → 미리보기(오류 줄 빨간색, 개인정보 열 '저장 안 함' 회색) → 저장(같은 import_batch_id).
//   파일은 브라우저에서만 읽습니다. 서버로는 정리된 칸(이름·성별·학교·학년·반·번호·생년)만 보냅니다.
import { useMemo, useState, useTransition } from "react";
import Button from "@/app/components/Button";
import { btnSecondary, cardCls, inputCls, labelCls, noticeWarning } from "@/lib/ui";
import { GENDER_LABEL, SCHOOL_LEVELS, type RoundParticipant } from "@/lib/businessRoundOptions";
import {
  MAX_ROSTER_ROWS,
  ROSTER_FIELDS,
  dupKey,
  findHeaderRow,
  guessMapping,
  normalizeRow,
  type ColumnUse,
  type RowDefaults,
} from "@/lib/rosterImport";
import { importParticipants } from "../../roundActions";
import { MsgLine, clearUnsaved, useDirtyFlag, type Msg } from "../../shared";

type Sheet = { fileName: string; headers: string[]; rows: string[][] };

// CSV 는 한글 엑셀이 EUC-KR 로 저장하는 일이 많아, UTF-8 로 읽어 깨지면 EUC-KR 로 다시 읽습니다.
async function readTable(file: File): Promise<string[][]> {
  const XLSX = await import("xlsx");
  const buf = await file.arrayBuffer();
  let wb;
  if (/\.csv$/i.test(file.name)) {
    let text = new TextDecoder("utf-8").decode(buf);
    if (text.includes("�")) text = new TextDecoder("euc-kr").decode(buf);
    wb = XLSX.read(text.replace(/^﻿/, ""), { type: "string", raw: true });
  } else {
    wb = XLSX.read(buf, { type: "array", cellDates: false });
  }
  const ws = wb.Sheets[wb.SheetNames[0]];
  if (!ws) return [];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: false, defval: "", blankrows: false });
  return rows.map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? "")) : []));
}

const DIRTY_KEY = "roster-upload";

export default function RosterUpload({
  roundId,
  existing,
  defaultSchool,
  onDone,
}: {
  roundId: string;
  existing: RoundParticipant[];
  defaultSchool: string;
  onDone: (text: string) => void;
}) {
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [mapping, setMapping] = useState<ColumnUse[]>([]);
  const [defaults, setDefaults] = useState<RowDefaults>({ school: defaultSchool, school_level: "" });
  const [skipDup, setSkipDup] = useState(true);
  const [msg, setMsg] = useState<Msg>(null);
  const [reading, setReading] = useState(false);
  const [saving, startSave] = useTransition();
  useDirtyFlag(DIRTY_KEY, !!sheet);

  const pickFile = async (file: File | undefined) => {
    setMsg(null);
    if (!file) return;
    if (!/\.(xlsx|xls|csv)$/i.test(file.name)) {
      setMsg({ ok: false, text: "엑셀(.xlsx) 또는 CSV 파일을 골라 주세요." });
      return;
    }
    setReading(true);
    try {
      const table = await readTable(file);
      const h = findHeaderRow(table);
      const headers = (table[h] ?? []).map((c) => c.trim());
      const rows = table.slice(h + 1).filter((r) => r.some((c) => c.trim()));
      if (headers.length === 0 || rows.length === 0) {
        setMsg({ ok: false, text: "첫 줄에 머리글, 그 아래에 사람이 한 줄씩 있어야 합니다." });
        return;
      }
      if (rows.length > MAX_ROSTER_ROWS) {
        setMsg({ ok: false, text: `한 번에 ${MAX_ROSTER_ROWS}명까지 올릴 수 있습니다(파일에 ${rows.length}줄).` });
        return;
      }
      setSheet({ fileName: file.name, headers, rows });
      setMapping(guessMapping(headers));
    } catch (e) {
      setMsg({ ok: false, text: `파일을 읽지 못했습니다: ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setReading(false);
    }
  };

  const thisYear = new Date().getFullYear();
  const existingKeys = useMemo(() => new Set(existing.map(dupKey)), [existing]);
  const preview = useMemo(() => {
    if (!sheet) return [];
    const seen = new Set<string>();
    return sheet.rows.map((cells) => {
      const n = normalizeRow(cells, mapping, defaults, thisYear);
      const key = dupKey(n.draft);
      const dup = n.draft.name ? (existingKeys.has(key) ? "이미 명단에 있음" : seen.has(key) ? "파일 안에서 중복" : null) : null;
      seen.add(key);
      return { cells, ...n, dup };
    });
  }, [sheet, mapping, defaults, thisYear, existingKeys]);

  const hasName = mapping.includes("name");
  const errorRows = preview.filter((r) => r.errors.length > 0).length;
  const dupRows = preview.filter((r) => r.dup && r.errors.length === 0).length;
  const toSave = preview.filter((r) => r.errors.length === 0 && !(skipDup && r.dup));
  const sensitiveCols = mapping.filter((m) => m === "sensitive").length;

  const setUse = (i: number, use: ColumnUse) => {
    setMapping((m) =>
      m.map((u, j) => {
        if (j === i) return use;
        // 한 칸은 한 열만 — 같은 칸을 쓰던 다른 열은 '안 씀'으로.
        if (use !== "skip" && use !== "sensitive" && u === use) return "skip";
        return u;
      }),
    );
  };

  const save = () => {
    setMsg(null);
    startSave(async () => {
      const res = await importParticipants(
        roundId,
        toSave.map((r) => r.draft),
      );
      if (!res.ok) {
        setMsg({ ok: false, text: res.message });
        return;
      }
      clearUnsaved(DIRTY_KEY);
      setSheet(null);
      onDone(`${res.count}명을 명단에 넣었습니다.${errorRows ? ` 오류 ${errorRows}줄은 뺐습니다.` : ""}${skipDup && dupRows ? ` 중복 ${dupRows}줄은 뺐습니다.` : ""}`);
    });
  };

  const cancel = () => {
    clearUnsaved(DIRTY_KEY);
    setSheet(null);
    setMsg(null);
  };

  if (!sheet) {
    return (
      <section className={cardCls} aria-label="엑셀로 명단 올리기">
        <h3 className="text-sm font-semibold text-ink">엑셀로 명단 올리기</h3>
        <p className="mt-1 text-xs text-ink-muted">
          학교에서 받은 엑셀(.xlsx)·CSV 를 그대로 고르세요. 첫 줄 머리글(이름·성별·학교·학년·반·번호·생년)을 보고 열을 맞춥니다.
          연락처·주소·주민번호 열이 있어도 저장하지 않습니다.
        </p>
        <label className={`${btnSecondary} mt-3 cursor-pointer`}>
          {reading ? "읽는 중…" : "파일 고르기"}
          <input
            type="file"
            accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
            className="sr-only"
            disabled={reading}
            onChange={(e) => {
              void pickFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
        <div className="mt-2">
          <MsgLine msg={msg} />
        </div>
      </section>
    );
  }

  return (
    <section className={cardCls} aria-label="명단 미리보기">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-ink">미리보기 — {sheet.fileName}</h3>
        <button type="button" className="text-xs text-ink-muted hover:underline" onClick={cancel}>
          취소
        </button>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
        <label className={labelCls}>
          학교(파일에 없을 때 모두에게)
          <input className={inputCls} value={defaults.school} onChange={(e) => setDefaults((d) => ({ ...d, school: e.target.value }))} placeholder="예: 동래중학교" />
        </label>
        <label className={labelCls}>
          학교급(못 알아낼 때)
          <select className={inputCls} value={defaults.school_level} onChange={(e) => setDefaults((d) => ({ ...d, school_level: e.target.value as RowDefaults["school_level"] }))}>
            <option value="">(학교 이름으로 추정)</option>
            {SCHOOL_LEVELS.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 self-end text-sm text-ink-body">
          <input type="checkbox" checked={skipDup} onChange={(e) => setSkipDup(e.target.checked)} />
          중복(이름+학년+반+번호) 줄은 빼고 저장
        </label>
      </div>

      {!hasName && <p className={`${noticeWarning} mt-3`}>이름 열을 찾지 못했습니다. 아래 표 머리에서 이름 열을 골라 주세요.</p>}
      {sensitiveCols > 0 && (
        <p className="mt-3 rounded-lg bg-surface px-3 py-2 text-xs text-ink-muted">
          연락처·주소·주민번호 등 개인정보 열 {sensitiveCols}개는 회색으로 표시했고 저장하지 않습니다.
        </p>
      )}

      <p className="mt-3 text-sm text-ink-body">
        전체 {preview.length}줄 · 저장할 {toSave.length}명
        {errorRows > 0 && <span className="ml-2 text-stamp">오류 {errorRows}줄(저장 안 함)</span>}
        {dupRows > 0 && <span className="ml-2 text-warning">중복 {dupRows}줄{skipDup ? "(저장 안 함)" : "(그대로 저장)"}</span>}
      </p>

      <div className="mt-2 max-h-[28rem] overflow-auto rounded-lg border border-rule">
        <table className="w-full text-xs">
          <thead className="sticky top-0 bg-surface">
            <tr>
              <th className="px-2 py-1 text-left font-medium text-ink-muted">#</th>
              {sheet.headers.map((h, i) => (
                <th key={i} className={`px-2 py-1 text-left align-top font-medium ${mapping[i] === "sensitive" ? "text-ink-hint" : "text-ink-body"}`}>
                  <span className="block whitespace-nowrap">{h || `(${i + 1}열)`}</span>
                  {mapping[i] === "sensitive" ? (
                    <span className="mt-0.5 inline-block rounded bg-rule px-1 text-[10px] text-ink-muted">저장 안 함</span>
                  ) : (
                    <select
                      className="mt-0.5 rounded border border-line bg-card px-1 py-0.5 text-[11px]"
                      value={mapping[i]}
                      onChange={(e) => setUse(i, e.target.value as ColumnUse)}
                      aria-label={`${h} 열 쓰임`}
                    >
                      <option value="skip">안 씀</option>
                      {ROSTER_FIELDS.map((f) => (
                        <option key={f.key} value={f.key}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                  )}
                </th>
              ))}
              <th className="px-2 py-1 text-left font-medium text-ink-muted">정리 결과</th>
            </tr>
          </thead>
          <tbody>
            {preview.map((r, ri) => {
              const bad = r.errors.length > 0;
              return (
                <tr key={ri} className={`border-t border-rule ${bad ? "bg-stamp-soft" : r.dup ? "bg-warning-soft" : ""}`}>
                  <td className="px-2 py-1 tabular-nums text-ink-hint">{ri + 1}</td>
                  {sheet.headers.map((_, ci) => (
                    <td
                      key={ci}
                      className={`whitespace-nowrap px-2 py-1 ${mapping[ci] === "sensitive" ? "bg-surface text-ink-hint" : mapping[ci] === "skip" ? "text-ink-hint" : "text-ink-body"}`}
                    >
                      {mapping[ci] === "sensitive" ? (r.cells[ci] ? "●●●" : "") : r.cells[ci]}
                    </td>
                  ))}
                  <td className="whitespace-nowrap px-2 py-1">
                    {bad ? (
                      <span className="text-stamp">{r.errors.join(", ")}</span>
                    ) : (
                      <span className="text-ink-body">
                        {[
                          r.draft.name,
                          r.draft.gender ? GENDER_LABEL[r.draft.gender] : null,
                          r.draft.school_level,
                          r.draft.grade ? `${r.draft.grade}학년` : null,
                          r.draft.class_no ? `${r.draft.class_no}반` : null,
                          r.draft.student_no ? `${r.draft.student_no}번` : null,
                          r.draft.birth_year,
                          r.draft.is_youth ? null : "성인",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                        {r.dup && <span className="ml-1 text-warning">({r.dup})</span>}
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button loading={saving} onClick={save} disabled={!hasName || toSave.length === 0}>
          {toSave.length}명 저장
        </Button>
        <button type="button" className={btnSecondary} onClick={cancel}>
          취소
        </button>
        <MsgLine msg={msg} />
      </div>
    </section>
  );
}
