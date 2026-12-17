"use client";

import Link from "next/link";
import { applicantNumberLast4 } from "@/lib/applicantNumber";
import { kstMonthDayTime, kstSlashDateTime } from "@/lib/recruitmentPublicFormat";
import type { MyApplicationFile, MyScreeningResult } from "../apply/actions";
import { AccountMenu, MyFilesCard } from "../ApplicantSession";
import {
  Badge,
  BottomBar,
  Card,
  Icon,
  InfoRow,
  MessageScreen,
  Screen,
  TopBar,
  btnMain,
} from "../ApplicantUi";

// =====================================================================
// 내 지원서(/recruitment/[slug]/my) 화면 — 2026-12 리디자인.
//   제출 후: 체크 + "지원서를 냈어요", 카드(공고·접수번호 끝 4자리·낸 시각·상태),
//   목록 [제출한 지원서 보기], 아래 [PDF로 받기]. 제출한 뒤에는 지원자가 고칠 수 없습니다(2026-12).
//   지원서 없음 / 작성 중은 안내 화면.
//   상태 배지는 '접수 완료'만 보여 줍니다(서류·면접 결과는 공고·문자로 따로 알림).
// =====================================================================

export type MyApplicationProps = {
  slug: string;
  postingTitle: string;
  applicationEnd: string;
  open: boolean; // 접수 기간 안
  state: "none" | "draft" | "submitted";
  applicantNumber: string;
  lastSubmittedAt: string | null;
  savedAgo: string; // 작성 중 마지막 저장 "n분 전"
  justSubmitted: boolean; // 제출 직후(?submitted=1)
  accountName: string; // "○○님으로 로그인됨" 표시용
  files: MyApplicationFile[]; // 내가 올린 사진·첨부서류(제출본)
  // 서류전형 결과(공개된 공고만, 2026-12) — null이면 "접수 완료"만.
  result?: MyScreeningResult;
};

export default function MyApplicationView(p: MyApplicationProps) {
  const postingHref = `/recruitment/${p.slug}`;
  const applyHref = `/recruitment/${p.slug}/apply`;
  const deadline = kstSlashDateTime(p.applicationEnd);
  const account = <AccountMenu slug={p.slug} name={p.accountName} />;

  if (p.state === "none") {
    return (
      <MessageScreen
        backHref={postingHref}
        right={account}
        icon="fileText"
        tone="gray"
        title="아직 지원서가 없어요"
        lead={p.open ? `${deadline}까지 지원할 수 있어요.` : "접수가 마감되어 더 지원할 수 없어요."}
        actions={
          p.open ? (
            <Link href={applyHref} className={`${btnMain} flex-1`}>
              지원하기
            </Link>
          ) : undefined
        }
      />
    );
  }

  if (p.state === "draft") {
    return (
      <MessageScreen
        backHref={postingHref}
        right={account}
        icon="pencil"
        title={p.open ? "작성 중인\n지원서가 있어요" : "제출되지 않은\n지원서예요"}
        lead={
          p.open
            ? `${p.savedAgo ? `마지막 저장 ${p.savedAgo} · ` : ""}${deadline}까지 [제출하기]를 눌러야 접수돼요. 쓰던 내용은 그대로 남아 있어요.`
            : "접수 기간 안에 제출하지 않아 접수되지 않았어요."
        }
        actions={
          p.open ? (
            <Link href={applyHref} className={`${btnMain} flex-1`}>
              이어서 쓰기
            </Link>
          ) : undefined
        }
      />
    );
  }

  return (
    <Screen layout="card560">
      <TopBar backHref={postingHref} backLabel="공고로" right={account} />
      <div className="flex flex-col gap-7 px-6 pt-3 lg:px-10 lg:pt-6">
        <div className="flex flex-col gap-3.5">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[#E8F1FF] text-[#1B64DA]">
            <Icon name="check" size={28} strokeWidth={2.5} />
          </span>
          <h1 className="text-[26px] font-extrabold leading-[1.38] tracking-[-0.5px]">지원서를 냈어요</h1>
          {!p.result && <p className="text-[15px] leading-[1.6] text-[#4E5968]">결과는 문자로 알려 드릴게요.</p>}
        </div>

        {p.result?.kind === "passed" && (
          <Card className="flex flex-col gap-3.5 border-2 border-[#1B64DA]">
            <div className="flex items-center gap-2">
              <Badge tone="blue">서류전형 합격</Badge>
              <span className="text-[15px] font-bold text-[#191F28]">면접 대상자입니다</span>
            </div>
            <p className="text-[15px] leading-[1.6] text-[#4E5968]">
              서류전형에 합격하신 것을 축하드립니다. 아래 시간에 면접이 있어요.
            </p>
            {p.result.time && p.result.dateLabel ? (
              <InfoRow label="면접 일시" strong>
                {p.result.dateLabel} {p.result.time}
              </InfoRow>
            ) : (
              <InfoRow label="면접 일시">문자로 따로 안내해 드릴게요</InfoRow>
            )}
            {p.result.place && <InfoRow label="장소">{p.result.place}</InfoRow>}
            {p.result.note && (
              <p className="rounded-2xl bg-[#F2F4F6] px-4 py-3 text-sm leading-[1.6] text-[#4E5968]">{p.result.note}</p>
            )}
          </Card>
        )}

        {p.result?.kind === "failed" && (
          <Card className="flex flex-col gap-3">
            <Badge tone="gray">서류전형 결과</Badge>
            <p className="text-[15px] leading-[1.7] text-[#333D4B]">
              아쉽게도 이번 서류전형에서는 함께하지 못하게 되었습니다. 소중한 시간을 내어 지원해 주셔서 진심으로
              감사드립니다. 앞으로 더 좋은 기회로 다시 만나기를 바라며, 늘 응원하겠습니다.
            </p>
          </Card>
        )}

        <Card className="flex flex-col gap-3.5">
          <InfoRow label="공고">{p.postingTitle}</InfoRow>
          <InfoRow label="접수번호" strong>
            끝자리 {applicantNumberLast4(p.applicantNumber)}
          </InfoRow>
          <InfoRow label="낸 시각">{kstMonthDayTime(p.lastSubmittedAt)}</InfoRow>
          <div className="flex items-center justify-between text-[15px]">
            <span className="text-[#6B7684]">상태</span>
            <Badge tone="green">접수 완료</Badge>
          </div>
        </Card>

        {p.justSubmitted && (
          <div className="rounded-[20px] bg-[#E7F7EE] px-5 py-4 text-sm leading-[1.6] text-[#0B7A3B]" role="status">
            <b>접수됐어요.</b> 접수 안내 문자와 메일을 보냈어요(적어 주신 휴대폰 번호·이메일로).
          </div>
        )}

        <nav className="flex flex-col" aria-label="내 지원서 메뉴">
          <Link
            href={applyHref}
            className="flex h-[60px] items-center justify-between border-b border-[#F2F4F6] text-[#191F28]"
          >
            <span className="text-base font-medium">제출한 지원서 보기</span>
            <Icon name="chevronRight" size={20} className="text-[#8B95A1]" />
          </Link>
        </nav>

        <MyFilesCard slug={p.slug} files={p.files} />
      </div>

      <BottomBar>
        <a href={`/recruitment/${p.slug}/apply/pdf`} className={`${btnMain} flex-1`}>
          <Icon name="download" size={20} />
          PDF로 받기
        </a>
      </BottomBar>
    </Screen>
  );
}
