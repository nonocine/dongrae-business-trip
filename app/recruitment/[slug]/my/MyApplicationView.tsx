"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { applicantNumberLast4 } from "@/lib/applicantNumber";
import { kstMonthDayTime, kstSlashDateTime } from "@/lib/recruitmentPublicFormat";
import { startEditApplication, type MyApplicationFile } from "../apply/actions";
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
//   목록 [제출한 지원서 보기] [수정해서 다시 내기(마감 시각까지)], 아래 [PDF로 받기].
//   지원서 없음 / 작성 중은 안내 화면.
//   상태 배지는 '접수 완료'·'수정 중'만 보여 줍니다(서류·면접 결과는 공고·문자로 따로 알림).
// =====================================================================

export type MyApplicationProps = {
  slug: string;
  postingTitle: string;
  applicationEnd: string;
  open: boolean; // 접수 기간 안
  state: "none" | "draft" | "submitted" | "editing";
  canEdit: boolean; // 마감 전 + 아직 심사 전(접수완료)
  applicantNumber: string;
  lastSubmittedAt: string | null;
  revisionCount: number;
  savedAgo: string; // 마지막 저장(작성 중·수정 중) "n분 전"
  justSubmitted: "first" | "re" | null; // 제출 직후(?submitted=…)
  accountName: string; // "○○님으로 로그인됨" 표시용
  files: MyApplicationFile[]; // 내가 올린 사진·첨부서류(제출본·수정 중)
};

export default function MyApplicationView(p: MyApplicationProps) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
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

  function startEdit() {
    setError(null);
    startTransition(async () => {
      const r = await startEditApplication(p.slug);
      if (r.ok) window.location.href = applyHref;
      else setError(r.message);
    });
  }

  const editing = p.state === "editing";
  return (
    <Screen layout="card560">
      <TopBar backHref={postingHref} backLabel="공고로" right={account} />
      <div className="flex flex-col gap-7 px-6 pt-3 lg:px-10 lg:pt-6">
        <div className="flex flex-col gap-3.5">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[#E8F1FF] text-[#1B64DA]">
            <Icon name="check" size={28} strokeWidth={2.5} />
          </span>
          <h1 className="text-[26px] font-extrabold leading-[1.38] tracking-[-0.5px]">지원서를 냈어요</h1>
          <p className="text-[15px] leading-[1.6] text-[#4E5968]">
            {p.canEdit ? "마감 전까지는 고쳐서 다시 낼 수 있어요." : "접수가 끝나 더 고칠 수 없어요."}
            <br />
            결과는 문자로 알려 드릴게요.
          </p>
        </div>

        <Card className="flex flex-col gap-3.5">
          <InfoRow label="공고">{p.postingTitle}</InfoRow>
          <InfoRow label="접수번호" strong>
            끝자리 {applicantNumberLast4(p.applicantNumber)}
          </InfoRow>
          <InfoRow label="낸 시각">{kstMonthDayTime(p.lastSubmittedAt)}</InfoRow>
          {p.revisionCount > 0 && <InfoRow label="수정해서 다시 냄">{p.revisionCount}회</InfoRow>}
          <div className="flex items-center justify-between text-[15px]">
            <span className="text-[#6B7684]">상태</span>
            {editing ? <Badge tone="orange">수정 중</Badge> : <Badge tone="green">접수 완료</Badge>}
          </div>
        </Card>

        {p.justSubmitted && (
          <div className="rounded-[20px] bg-[#E7F7EE] px-5 py-4 text-sm leading-[1.6] text-[#0B7A3B]" role="status">
            {p.justSubmitted === "first" ? (
              <>
                <b>접수됐어요.</b> 접수 안내 문자와 메일을 보냈어요(적어 주신 휴대폰 번호·이메일로).
                <br />
                {deadline}까지는 아래 [수정해서 다시 내기]로 고칠 수 있어요.
              </>
            ) : (
              <>
                <b>다시 낸 지원서가 접수됐어요.</b> 이제 이 지원서로 심사해요.
                <br />
                {deadline}까지는 또 고칠 수 있어요.
              </>
            )}
          </div>
        )}

        {editing && (
          <div className="flex flex-col gap-3 rounded-[20px] bg-[#FFF3E0] p-5 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm leading-[1.6] text-[#8A4B00]">
              <b>고치던 지원서가 있어요</b>
              {p.savedAgo ? ` · 마지막 저장 ${p.savedAgo}` : ""}
              <br />
              다시 내기 전까지는 처음 낸 지원서로 심사해요.
            </p>
            <Link
              href={applyHref}
              className="inline-flex h-11 shrink-0 items-center justify-center rounded-xl bg-[#1B64DA] px-4 text-[15px] font-bold text-white"
            >
              이어서 쓰기
            </Link>
          </div>
        )}

        <nav className="flex flex-col" aria-label="내 지원서 메뉴">
          <Link
            href={applyHref}
            className="flex h-[60px] items-center justify-between border-b border-[#F2F4F6] text-[#191F28]"
          >
            <span className="text-base font-medium">{editing ? "고치던 지원서 이어서 쓰기" : "제출한 지원서 보기"}</span>
            <Icon name="chevronRight" size={20} className="text-[#8B95A1]" />
          </Link>
          {!editing &&
            (p.canEdit ? (
              <button
                type="button"
                onClick={startEdit}
                disabled={pending}
                className="flex h-[60px] items-center justify-between border-b border-[#F2F4F6] text-left text-[#191F28] disabled:opacity-60"
              >
                <span className="text-base font-medium">{pending ? "준비하는 중…" : "수정해서 다시 내기"}</span>
                <span className="flex items-center gap-1.5">
                  <span className="text-[13px] text-[#6B7684]">{deadline}까지</span>
                  <Icon name="chevronRight" size={20} className="text-[#8B95A1]" />
                </span>
              </button>
            ) : (
              <div className="flex h-[60px] items-center justify-between border-b border-[#F2F4F6] text-[#8B95A1]">
                <span className="text-base font-medium">수정해서 다시 내기</span>
                <span className="text-[13px]">{p.open ? "심사가 시작되어 고칠 수 없어요" : "마감됨"}</span>
              </div>
            ))}
        </nav>
        {error && (
          <p role="alert" className="text-sm font-medium text-[#D22030]">
            {error}
          </p>
        )}

        <MyFilesCard slug={p.slug} files={p.files} editing={editing} />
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
