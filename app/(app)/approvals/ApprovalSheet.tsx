// 시행문(ERP 양식) — 결재판 '문서 보기' 탭과 인쇄·PDF 가 같이 씁니다(서버 컴포넌트).
//   레터헤드 → 수신·(경유)·제목 → 본문(에디터 그대로) → 붙임 → 결재 줄(담당·팀장·부장·관장 + 도장) → 협조 줄
//   → 시행 번호(날짜)·접수 / 주소·누리집 / 전화·전송·기안자 이메일·공개 여부.
import { approveLines, cooperateLines, draftLine, ymdDot, type ApprovalLine } from "@/lib/approval";
import type { ApprovalDoc } from "@/lib/approvalServer";
import Letterhead from "./Letterhead";

export const CENTER = {
  name: "동래구청소년센터",
  address: "우 48264 부산광역시 동래구 문화로90 (명륜동)",
  homepage: "https://www.onnainna.kr",
  tel: "051)988-0924",
  fax: "051)988-0925",
} as const;

type StampMap = Record<string, string>;

function Stamp({ url, name, show }: { url?: string; name: string | null; show: boolean }) {
  if (show && url)
    // eslint-disable-next-line @next/next/no-img-element -- 비공개 버킷 도장(짧은 서명 URL)
    return <img src={url} alt={`${name ?? ""} 도장`} className="inline-block h-9 w-9 object-contain align-middle" />;
  return null;
}

// 결재 칸(2026-12 관장 요청: 왼쪽으로 몰리지 않게) — 종이 폭 전체를 같은 너비 칸으로 나눈 표.
//   위: 직급(담당·팀장·부장·관장) / 가운데: 도장(없으면 결재 시 이름)·전결·대결·후결·반려 표시 / 아래: 이름.
function cellMark(t: string) {
  return <span className="block text-[11px] font-bold leading-4 text-stamp">{t}</span>;
}
function slotParts(l: ApprovalLine, stamps: StampMap, postStamps: StampMap, show: boolean) {
  const label = l.role === "draft" ? "담당" : (l.slot_label ?? l.approver_rank ?? "결재");
  const stampOrName = (url: string | undefined, name: string | null) =>
    show && url ? <Stamp url={url} name={name} show /> : <span className="text-[12px] font-semibold">{name}</span>;
  let mid: React.ReactNode = null;
  let name: React.ReactNode = l.approver_name;
  if (l.status === "skipped") mid = <span className="text-[11px] text-ink-hint">—</span>;
  else if (l.acted_as === "proxy") {
    mid = (
      <>
        {cellMark("대결")}
        {stampOrName(stamps[l.id], l.approver_name)}
      </>
    );
    name = (
      <>
        {l.proxy_for_name}
        <span className="text-ink-muted"> (대결 {l.approver_name}</span>
        {l.post_confirmed_at ? <span className="text-ink-muted"> · 후결)</span> : <span className="text-ink-muted">)</span>}
      </>
    );
  } else if (l.status === "approved")
    mid = (
      <>
        {l.acted_as === "final" && cellMark("전결")}
        {stampOrName(stamps[l.id], l.approver_name)}
      </>
    );
  else if (l.status === "rejected") mid = cellMark("반려");
  void postStamps;
  return { label, mid, name };
}

// 결재 줄(담당·팀장·부장·관장) + 협조 줄 — 시행문·작성 화면 종이 미리보기가 함께 씀.
export function SheetApprovalLines({
  lines,
  stampUrls = {},
  postStampUrls = {},
  showStamp = true,
  docStatus,
}: {
  lines: ApprovalLine[];
  stampUrls?: StampMap;
  postStampUrls?: StampMap;
  showStamp?: boolean;
  docStatus: string;
}) {
  const d = draftLine(lines);
  const main = [...(d ? [d] : []), ...approveLines(lines)];
  const coops = cooperateLines(lines);
  const cell = "border border-ink/60 px-1 text-center align-middle";
  return (
    <div className="mt-10 text-[13px]">
      <table className="w-full table-fixed border-collapse" aria-label="결재">
        <tbody>
          <tr className="bg-[#f4f5f7]">
            {main.map((l) => (
              <th key={l.id} className={`${cell} py-1 text-[12px] font-semibold`}>
                {slotParts(l, stampUrls, postStampUrls, showStamp).label}
              </th>
            ))}
          </tr>
          <tr>
            {main.map((l) => (
              <td key={l.id} className={`${cell} h-14`}>
                {slotParts(l, stampUrls, postStampUrls, showStamp).mid}
              </td>
            ))}
          </tr>
          <tr>
            {main.map((l) => (
              <td key={l.id} className={`${cell} py-1 text-[12px]`}>
                {slotParts(l, stampUrls, postStampUrls, showStamp).name}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
      {coops.length > 0 && (
        <table className="mt-1.5 w-full table-fixed border-collapse" aria-label="협조">
          <tbody>
            <tr>
              <th className={`${cell} w-16 bg-[#f4f5f7] py-1 text-[12px] font-semibold`}>협조</th>
              {coops.map((c) => (
                <td key={c.id} className={`${cell} py-1 text-[12px]`}>
                  <span className="inline-flex items-center justify-center gap-1">
                    {c.approver_rank} {c.approver_name}
                    {c.status === "approved" ? (
                      <Stamp url={stampUrls[c.id]} name={c.approver_name} show={showStamp} />
                    ) : docStatus === "draft" ? null : (
                      <span className="text-[11px] text-ink-muted">{docStatus === "pending" ? "(의견 대기)" : "(미응답)"}</span>
                    )}
                  </span>
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      )}
    </div>
  );
}

// 시행 번호(날짜)·접수 / 주소·누리집 / 전화·전송·기안자 이메일·공개 여부.
export function SheetFooter({
  docNo,
  execDay,
  drafterEmail,
  secret,
}: {
  docNo: string | null;
  execDay: string;
  drafterEmail: string | null;
  secret: boolean;
}) {
  return (
    <footer className="mt-4 border-t-2 border-ink pt-2 text-[12px] leading-6 text-ink-body">
      <p className="flex justify-between">
        <span>
          시행 {docNo ?? "(완료 때 부여)"} ({execDay || "      .  .  ."})
        </span>
        <span className="w-1/2">접수</span>
      </p>
      <p>
        {CENTER.address} / {CENTER.homepage}
      </p>
      <p>
        전화 {CENTER.tel} / 전송 {CENTER.fax}
        {drafterEmail ? ` / ${drafterEmail}` : ""} / {secret ? "비공개" : "공개"}
      </p>
    </footer>
  );
}

// 외부수신 접수·처리 표지(2026-12) — 우리 기관 시행문(레터헤드·수신 우리 기관)이 아니라
//   받은 공문의 접수 기록 + 결재 칸. 원문은 붙임 파일(PDF 등).
function InboundSheet({
  doc,
  stampUrls,
  postStampUrls,
  showStamp,
  fill,
}: {
  doc: ApprovalDoc;
  stampUrls: StampMap;
  postStampUrls: StampMap;
  showStamp: boolean;
  fill: boolean;
}) {
  // 화면용 본문(받은 메일 정보)에서 '요지'만 꺼냄.
  const summary = (doc.body.match(/요지\s*:\s*(.*?)(?:\s+※|\s+메일 본문|$)/)?.[1] ?? "").trim();
  const via = /문서24/.test(doc.body) ? "문서24" : "기관 메일";
  const received = (doc.body.match(/받은 시각\s*:\s*([0-9.\s:]+)/)?.[1] ?? "").trim();
  const th = "w-28 border border-ink/60 bg-[#f4f5f7] px-3 py-2 text-left text-[13px] font-semibold align-top";
  const td = "border border-ink/60 px-3 py-2 text-[13px] align-top";
  return (
    <article className={`approval-doc mx-auto max-w-[180mm] bg-white text-[14px] leading-relaxed text-ink ${fill ? "flex h-full flex-col" : ""}`}>
      <div className="flex items-end justify-between border-b-2 border-ink pb-2">
        <h1 className="text-2xl font-extrabold tracking-[0.3em]">수 신 문 서</h1>
        <p className="text-[12px] text-ink-muted">{CENTER.name} 접수·처리</p>
      </div>
      <table className="mt-5 w-full table-fixed border-collapse">
        <tbody>
          <tr>
            <th className={th}>접수번호</th>
            <td className={td}>{doc.doc_no_label ?? "(처리 완료 때 부여)"}</td>
            <th className={th}>접수 경로</th>
            <td className={td}>{via}</td>
          </tr>
          <tr>
            <th className={th}>받은 날</th>
            <td className={td}>{received || ymdDot(doc.created_at)}</td>
            <th className={th}>처리일</th>
            <td className={td}>{ymdDot(doc.completed_at) || "-"}</td>
          </tr>
          <tr>
            <th className={th}>보낸 기관</th>
            <td className={td} colSpan={3}>
              {doc.sender_org ?? "-"}
            </td>
          </tr>
          <tr>
            <th className={th}>제목</th>
            <td className={`${td} text-[15px] font-bold`} colSpan={3}>
              {doc.title}
            </td>
          </tr>
          <tr>
            <th className={th}>담당</th>
            <td className={td} colSpan={3}>
              {doc.drafter_name}
              {doc.drafter_department ? ` (${doc.drafter_department})` : ""}
            </td>
          </tr>
          <tr>
            <th className={th}>요지</th>
            <td className={`${td} h-24`} colSpan={3}>
              {summary || "붙임 원문을 확인하세요."}
            </td>
          </tr>
        </tbody>
      </table>
      <div className={fill ? "flex-1" : ""}>
        <SheetAttachments names={doc.attachments.map((a) => a.name)} />
        <p className="mt-3 text-[12px] text-ink-muted">※ 원문은 붙임 파일입니다(전자결재 수신공문 화면에서 보기·받기).</p>
      </div>
      <SheetApprovalLines lines={doc.lines} stampUrls={stampUrls} postStampUrls={postStampUrls} showStamp={showStamp} docStatus={doc.status} />
      <footer className="mt-4 border-t-2 border-ink pt-2 text-[12px] leading-6 text-ink-body">
        {CENTER.name} · {CENTER.address} · 전화 {CENTER.tel}
      </footer>
    </article>
  );
}

// 붙임 — 'n. 파일이름 1부.' 마지막에 '끝.'
export function SheetAttachments({ names }: { names: string[] }) {
  if (!names.length) return null;
  return (
    <div className="mt-4 grid grid-cols-[3rem_1fr]">
      <span className="font-semibold">붙임</span>
      <ol className="space-y-0.5">
        {names.map((n, i) => (
          <li key={`${i}-${n}`}>
            {i + 1}. {n} 1부.{i === names.length - 1 ? "  끝." : ""}
          </li>
        ))}
      </ol>
    </div>
  );
}

export default function ApprovalSheet({
  doc,
  stampUrls,
  postStampUrls = {},
  drafterEmail = null,
  relatedText = null,
  showStamp = true,
  fill = false,
}: {
  doc: ApprovalDoc;
  stampUrls: StampMap;
  postStampUrls?: StampMap;
  drafterEmail?: string | null;
  relatedText?: string | null; // 본문에 관련근거가 아직 없을 때만 위에 덧붙임(옛 문서)
  showStamp?: boolean;
  fill?: boolean; // 인쇄: A4 틀 전체를 채움(본문이 늘어나고 결재 줄·시행 번호는 바닥에)
}) {
  const execDay = ymdDot(doc.completed_at, true);
  if (doc.doc_type === "inbound")
    return <InboundSheet doc={doc} stampUrls={stampUrls} postStampUrls={postStampUrls} showStamp={showStamp} fill={fill} />;
  return (
    <article className={`approval-doc mx-auto max-w-[180mm] bg-white text-[14px] leading-relaxed text-ink ${fill ? "flex h-full flex-col" : ""}`}>
      <Letterhead />
      <div className="mt-3 border-t-2 border-ink" />

      <dl className="mt-4 grid grid-cols-[4.5rem_1fr] gap-y-1">
        <dt className="font-semibold">수신</dt>
        <dd>{doc.recipient_text ?? "내부결재"}</dd>
        <dt className="font-semibold">(경유)</dt>
        <dd>{doc.via_text ?? ""}</dd>
        <dt className="self-center font-semibold">제목</dt>
        <dd className="text-lg font-bold">{doc.title}</dd>
      </dl>
      <div className="mt-2 border-t border-ink/70" />

      {relatedText && <p className="mt-3">{relatedText}</p>}
      <div className={`approval-body mt-3 min-h-32 ${fill ? "flex-1" : ""}`} dangerouslySetInnerHTML={{ __html: doc.html }} />

      <SheetAttachments names={doc.attachments.map((a) => a.name)} />
      <SheetApprovalLines lines={doc.lines} stampUrls={stampUrls} postStampUrls={postStampUrls} showStamp={showStamp} docStatus={doc.status} />
      <SheetFooter docNo={doc.doc_no_label} execDay={execDay} drafterEmail={drafterEmail} secret={doc.visibility === "secret"} />
    </article>
  );
}
