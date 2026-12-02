import Link from "next/link";
import type { RecruitmentPosting } from "./actions";
import { splitRecruitmentFields } from "@/lib/ui";
import {
  kstDateTimeDow,
  kstDeadlineLong,
  parseDetailText,
} from "@/lib/recruitmentPublicFormat";
import { recruitmentPostingUrl } from "@/lib/siteUrl";
import {
  Badge,
  BottomBar,
  Card,
  Icon,
  InfoRow,
  Screen,
  TopBar,
  btnMain,
  btnSub,
} from "./ApplicantUi";
import ShareButton from "./ShareButton";
import { AccountMenu } from "./ApplicantSession";

// =====================================================================
// 공고 상세(/recruitment/[slug]) 화면 — 2026-12 리디자인. 순수 표시(데이터는 page.tsx).
//   위: 작은 상단바(뒤로·센터명·공유) → 배지(마감까지 n일 / n명 채용) → 큰 제목
//   → 핵심 조건 카드 → 채용 일정 타임라인 → 상세 내용(접히는 목록) → 아래 고정 버튼.
// =====================================================================

export type MyApplicationState = "draft" | "submitted" | "editing";

export default function PostingDetailView({
  posting,
  timing,
  daysLeft,
  mine,
  accountName = null,
}: {
  posting: RecruitmentPosting;
  timing: "upcoming" | "open" | "closed";
  daysLeft: number;
  mine: { state: MyApplicationState; savedAgo?: string } | null;
  // 카카오 로그인 상태면 표시할 이름(로그인 안 했으면 null).
  accountName?: string | null;
}) {
  const fields = splitRecruitmentFields(posting.field);
  // 큰 제목 — 공고 편집에서 적은 '지원자 화면 큰 제목'(headline), 없으면 공고 제목 그대로.
  //   큰 제목을 따로 적었으면 원문 공고 제목을 그 아래 작게.
  const headline = (posting.headline ?? "").trim();
  const hero = headline ? { big: headline, sub: posting.title } : { big: posting.title, sub: null };
  const deadlineBadge =
    timing === "upcoming"
      ? { tone: "gray" as const, text: "접수 예정" }
      : timing === "closed"
        ? { tone: "gray" as const, text: "접수 마감" }
        : daysLeft <= 0
          ? { tone: "red" as const, text: "오늘 마감" }
          : { tone: "blue" as const, text: `마감까지 ${daysLeft}일` };

  const conditions = [
    { label: "접수 마감", value: kstDeadlineLong(posting.application_end), strong: true },
    { label: "근무 기간", value: posting.work_contract_period },
    { label: "근무 시간", value: posting.work_hours },
    { label: "근무지", value: posting.work_location },
  ].filter((c) => (c.value ?? "").trim());

  const schedule = [
    { label: "서류 접수", value: `~ ${kstDateTimeDow(posting.application_end)}` },
    { label: "면접 대상자 발표", value: stripLead(posting.interview_candidate_announce_date) },
    {
      label: "면접",
      value: [posting.interview_datetime, posting.interview_location]
        .map((v) => stripLead(v))
        .filter(Boolean)
        .join(" · "),
    },
    { label: "최종 발표", value: stripLead(posting.final_result_announce_date) },
  ].filter((s) => (s.value ?? "").trim());

  // 상세 내용 — 값 있는 것만. 자격요건·지원 불가는 펼친 채로.
  // 자격요건 → 🙌 환영(파랑) → 🙏 지원 말아 주세요(노랑) → 🙅 지원 불가(빨강) → 나머지(회색).
  //   세 카드는 펼친 채, 비어 있으면 숨김. 이모지는 이 세 카드 제목에만.
  //   🙌·🙏 는 지원서 필수 확인·합격 취소와 무관 — 안내 문구·체크는 🙅 지원 불가에만.
  const sections: { key: string; title: string; body: string | null; open?: boolean; tone?: SectionTone }[] = [
    { key: "qual", title: "자격요건", body: posting.qualifications, open: true },
    { key: "ideal", title: "🙌 이런 분은 환영해요", body: posting.ideal_profile, open: true, tone: "welcome" as const },
    { key: "skip", title: "🙏 이런 분은 지원하지 말아 주세요 (플리즈)", body: posting.please_skip, open: true, tone: "skip" as const },
    { key: "disq", title: "🙅 지원 불가", body: posting.disqualifications, open: true, tone: "danger" as const },
    { key: "pref", title: "우대사항", body: posting.preferred },
    { key: "salary", title: "임금", body: posting.salary_info },
    { key: "duties", title: "주요업무", body: posting.work_duties },
    {
      key: "docs",
      title: "제출서류",
      body: posting.required_documents.length
        ? posting.required_documents.map((d) => `${d.label}${d.required ? " (필수)" : " (선택)"}`).join("\n")
        : null,
    },
    { key: "process", title: "채용절차", body: posting.process_info },
    { key: "screening", title: "서류전형 심사항목", body: posting.screening_criteria },
    { key: "interview", title: "면접전형 심사항목", body: posting.interview_criteria },
    { key: "notice", title: "유의사항", body: posting.notice },
  ].filter((s) => (s.body ?? "").trim());

  const applyHref = `/recruitment/${posting.slug}/apply`;
  const myHref = `/recruitment/${posting.slug}/my`;

  // 핵심 조건 카드 — 휴대폰은 제목 아래, PC 는 오른쪽 따라오는 카드 안.
  const conditionsCard = (
    <Card className="flex flex-col gap-4">
      {conditions.map((c) => (
        <InfoRow key={c.label} label={c.label} strong={c.strong}>
          {c.value}
        </InfoRow>
      ))}
    </Card>
  );

  // PC 오른쪽 카드의 버튼(세로) — 휴대폰은 아래 고정 줄.
  const desktopButtons =
    timing === "closed" ? (
      <Link href={myHref} className={`${btnMain} w-full`}>
        내 지원서
      </Link>
    ) : (
      <>
        {timing === "open" ? (
          <Link href={applyHref} className={`${btnMain} w-full`}>
            지원하기
          </Link>
        ) : (
          <button type="button" disabled className={`${btnMain} w-full`}>
            접수 예정
          </button>
        )}
        <Link href={myHref} className={`${btnSub} w-full`}>
          내 지원서
        </Link>
      </>
    );

  return (
    <Screen layout="wide">
      <TopBar
        backHref="/recruitment"
        backLabel="공고 목록"
        center="동래구청소년센터"
        right={
          <div className="flex items-center gap-1 lg:gap-4">
            {accountName != null && <AccountMenu slug={posting.slug} name={accountName} />}
            <ShareButton url={recruitmentPostingUrl(posting.slug)} title={posting.title} />
          </div>
        }
      />

      {/* PC(1024px 이상): 왼쪽 넓게 + 오른쪽 360px 따라오는 카드 */}
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start lg:gap-14 lg:pt-6">
        <div className="flex flex-col gap-7 px-6 pt-2 lg:gap-10 lg:px-0 lg:pt-0">
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-1.5">
              <Badge tone={deadlineBadge.tone}>{deadlineBadge.text}</Badge>
              <Badge>{posting.recruit_count}명 채용</Badge>
              {mine && (
                <Badge tone={mine.state === "submitted" ? "green" : mine.state === "editing" ? "orange" : "gray"}>
                  내 지원서 · {mine.state === "submitted" ? "제출 완료" : mine.state === "editing" ? "수정 중" : "작성 중"}
                </Badge>
              )}
            </div>
            <h1 className="break-keep text-[26px] font-extrabold leading-[1.38] tracking-[-0.5px] lg:text-[32px]">
              {hero.big}
            </h1>
            {hero.sub && <p className="break-keep text-[15px] leading-[1.6] text-[#4E5968] lg:text-base">{hero.sub}</p>}
            {!hero.sub && fields.length > 0 && (
              <p className="text-[15px] leading-[1.6] text-[#4E5968] lg:text-base">{fields.join(" · ")}</p>
            )}
          </div>

          {/* 작성 중·수정 중 지원서 이어서 쓰기 */}
          {mine && (mine.state === "draft" || mine.state === "editing") && timing === "open" && (
            <InProgressCard
              href={applyHref}
              editing={mine.state === "editing"}
              savedAgo={mine.savedAgo ?? ""}
            />
          )}

          <div className="lg:hidden">{conditionsCard}</div>

          {schedule.length > 0 && (
            <section className="flex flex-col gap-3.5" aria-labelledby="schedule-h">
              <h2 id="schedule-h" className="text-[19px] font-bold">
                채용 일정
              </h2>
              <ol className="flex flex-col">
                {schedule.map((s, i) => {
                  const current = i === 0 && timing === "open";
                  const last = i === schedule.length - 1;
                  return (
                    <li key={s.label} className="flex items-start gap-3.5">
                      <span className="flex flex-col items-center" aria-hidden="true">
                        <span className={`mt-1.5 h-2.5 w-2.5 rounded-full ${current ? "bg-[#1B64DA]" : "bg-[#D1D6DB]"}`} />
                        {!last && <span className="h-[34px] w-0.5 bg-[#E5E8EB]" />}
                      </span>
                      <span className="flex min-w-0 flex-col gap-0.5 pb-1">
                        <span className={`text-[15px] ${current ? "font-bold" : "font-medium"}`}>{s.label}</span>
                        <span className="break-keep text-[13px] text-[#6B7684]">{s.value}</span>
                      </span>
                    </li>
                  );
                })}
              </ol>
            </section>
          )}

          {sections.length > 0 && (
            <section className="flex flex-col gap-2" aria-labelledby="detail-h">
              <h2 id="detail-h" className="mb-1.5 text-[19px] font-bold">
                자세한 내용
              </h2>
              {sections.map((s) => (
                <details
                  key={s.key}
                  open={s.open}
                  className={`group rounded-[20px] ${TONE[s.tone ?? "plain"].bg}`}
                >
                  <summary
                    className={`flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 text-base font-bold [&::-webkit-details-marker]:hidden ${
                      TONE[s.tone ?? "plain"].title
                    }`}
                  >
                    <span className="break-keep [text-wrap:pretty]">{s.title}</span>
                    <Icon name="chevronDown" size={20} className="shrink-0 text-[#8B95A1] transition group-open:rotate-180" />
                  </summary>
                  <div className="px-5 pb-5">
                    {s.tone === "danger" && (
                      <p className="mb-2 break-keep text-sm text-[#D22030] [text-wrap:pretty]">
                        아래에 해당하면 지원할 수 없어요. 확인되면 합격·임용이 취소될 수 있어요.
                      </p>
                    )}
                    <DetailBody text={s.body} />
                  </div>
                </details>
              ))}
            </section>
          )}

          {timing === "upcoming" && (
            <p className="text-[15px] text-[#4E5968]">{kstDeadlineLong(posting.application_start)}부터 지원할 수 있어요.</p>
          )}
        </div>

        {/* PC 오른쪽 — 마감·근무 조건 + 버튼, 스크롤을 따라옴 */}
        <aside className="hidden lg:sticky lg:top-20 lg:flex lg:flex-col lg:gap-3" aria-label="지원">
          {conditionsCard}
          <div className="flex flex-col gap-2 pt-1">{desktopButtons}</div>
        </aside>
      </div>

      <BottomBar desktop="hide">
        {timing === "closed" ? (
          <Link href={myHref} className={`${btnMain} flex-1`}>
            내 지원서
          </Link>
        ) : (
          <>
            <Link href={myHref} className={`${btnSub} shrink-0`}>
              내 지원서
            </Link>
            {timing === "open" ? (
              <Link href={applyHref} className={`${btnMain} flex-1`}>
                지원하기
              </Link>
            ) : (
              <button type="button" disabled className={`${btnMain} flex-1`}>
                접수 예정
              </button>
            )}
          </>
        )}
      </BottomBar>
    </Screen>
  );
}

// 채용 일정 값 앞의 머리 기호("· ", "- ", "• " 등)는 떼고 표시.
function stripLead(v: string | null | undefined): string {
  return (v ?? "").replace(/^[\s·•∙ㆍ\-–—*]+/, "").trim();
}

// 상세 카드 색 — 기본 회색, 🙌 연한 파랑, 🙏 연한 노랑, 🙅 연한 빨강.
type SectionTone = "plain" | "welcome" | "skip" | "danger";
const TONE: Record<SectionTone, { bg: string; title: string }> = {
  plain: { bg: "bg-[#F9FAFB]", title: "" },
  welcome: { bg: "bg-[#E8F1FF]", title: "text-[#1B64DA]" },
  skip: { bg: "bg-[#FFF8E1]", title: "text-[#8A5A00]" },
  danger: { bg: "bg-[#FFF2F2]", title: "text-[#D22030]" },
};

// "작성 중인 지원서가 있어요 · 마지막 저장 n분 전 [이어서 쓰기]" — 공고 상세·내 지원서 공용.
export function InProgressCard({ href, editing, savedAgo }: { href: string; editing: boolean; savedAgo: string }) {
  return (
    <div className="flex flex-col gap-3 rounded-[20px] bg-[#E8F1FF] p-5 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <p className="text-base font-bold text-[#191F28]">
          {editing ? "고치던 지원서가 있어요" : "작성 중인 지원서가 있어요"}
        </p>
        <p className="mt-0.5 text-sm text-[#4E5968]">
          {savedAgo ? `마지막 저장 ${savedAgo}` : "저장되어 있어요"}
          {editing ? " · 다시 제출해야 반영돼요" : ""}
        </p>
      </div>
      <Link
        href={href}
        className="inline-flex h-11 shrink-0 items-center justify-center rounded-xl bg-[#1B64DA] px-4 text-[15px] font-bold text-white"
      >
        이어서 쓰기
      </Link>
    </div>
  );
}

// 상세 카드 본문 — 줄마다 한 항목(작은 점 + 내어쓰기), 짧은 소제목은 굵게, 긴 안내 문장은 문단, 빈 줄은 간격.
//   한글은 어절 단위 줄바꿈(keep-all) + text-wrap: pretty(지원하는 브라우저만) — 끝 한 단어만 넘어가는 일 줄이기.
function DetailBody({ text }: { text: string | null }) {
  const blocks = parseDetailText(text);
  const groups: ({ kind: "list"; items: { text: string; sub: boolean }[] } | Exclude<ReturnType<typeof parseDetailText>[number], { kind: "item" }>)[] = [];
  for (const b of blocks) {
    if (b.kind === "item") {
      const last = groups[groups.length - 1];
      if (last && last.kind === "list") last.items.push({ text: b.text, sub: b.sub });
      else groups.push({ kind: "list", items: [{ text: b.text, sub: b.sub }] });
    } else groups.push(b);
  }
  const wrap = "break-keep [text-wrap:pretty]";
  return (
    <div className="text-[15px] leading-[1.6] text-[#333D4B]">
      {groups.map((g, i) => {
        const gapBefore = i > 0 && groups[i - 1].kind === "gap";
        const top = i === 0 ? "" : gapBefore ? "mt-3" : "mt-1.5";
        if (g.kind === "gap") return null;
        if (g.kind === "heading")
          return (
            <p key={i} className={`${top} font-bold text-[#191F28] ${wrap}`}>
              {g.text}
            </p>
          );
        if (g.kind === "para")
          return (
            <p key={i} className={`${top} ${wrap}`}>
              {g.text}
            </p>
          );
        return (
          <ul key={i} className={`${top} flex flex-col gap-1`}>
            {g.items.map((it, k) => (
              <li key={k} className={`flex gap-2 ${it.sub ? "pl-4" : ""}`}>
                <span aria-hidden="true" className="w-2 shrink-0 select-none text-[#8B95A1]">
                  •
                </span>
                <span className={`min-w-0 flex-1 ${wrap}`}>{it.text}</span>
              </li>
            ))}
          </ul>
        );
      })}
    </div>
  );
}
