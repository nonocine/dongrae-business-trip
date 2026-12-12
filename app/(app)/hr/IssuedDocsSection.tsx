"use client";

// 인사기록카드 > 첨부서류 탭 아래 — 이 직원에게 발급된 서류(재직·경력증명서, 직인 증서) 이력.
import Link from "next/link";
import { useEffect, useState } from "react";
import { listIssuedDocs, type IssuedDocRow } from "@/app/(app)/hr/awardActions";
import { noticeError, tableHeadCls } from "@/lib/ui";

export default function IssuedDocsSection({ driverId }: { driverId: string }) {
  const [rows, setRows] = useState<IssuedDocRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    listIssuedDocs(driverId).then((r) => {
      if (!alive) return;
      if (r.ok) setRows(r.rows);
      else setErr(r.message);
    });
    return () => {
      alive = false;
    };
  }, [driverId]);
  return (
    <section className="mt-6 space-y-2">
      <h3 className="border-l-4 border-l-navy pl-2 text-sm font-bold text-ink">발급 서류 이력</h3>
      {err && <p className={noticeError}>{err}</p>}
      {!rows && !err && <p className="text-sm text-ink-muted">불러오는 중…</p>}
      {rows && rows.length === 0 && <p className="text-sm text-ink-muted">발급된 서류가 없습니다.</p>}
      {rows && rows.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="w-full text-sm">
            <thead className={tableHeadCls}>
              <tr>
                <th className="px-3 py-2 text-left">발급일</th>
                <th className="px-3 py-2 text-left">서류</th>
                <th className="px-3 py-2 text-left">번호</th>
                <th className="px-3 py-2 text-left">비고</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="border-t border-rule">
                  <td className="whitespace-nowrap px-3 py-1.5">{r.date}</td>
                  <td className="px-3 py-1.5">
                    {r.href ? (
                      <Link href={r.href} className="text-navy underline">
                        {r.label}
                      </Link>
                    ) : (
                      r.label
                    )}
                  </td>
                  <td className={`whitespace-nowrap px-3 py-1.5 ${r.canceled ? "line-through text-ink-muted" : ""}`}>{r.issueNo}</td>
                  <td className="px-3 py-1.5 text-ink-muted">
                    {r.kind === "certificate" ? `증명서${r.note ? ` · ${r.note}` : ""}` : r.note}
                    {r.canceled ? " · 발급 취소" : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
