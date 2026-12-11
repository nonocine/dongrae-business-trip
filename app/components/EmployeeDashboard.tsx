import { Suspense, type ReactNode } from "react";
import Link from "next/link";
import { getMyProfile, getMyPhotoUrl } from "@/app/(app)/profile/hr/actions";
import { getMyLeavePlanNotice } from "@/app/(app)/profile/hr/leavePlanActions";
import { listAnnouncements } from "@/app/(app)/announcements/actions";
import { getMyJudgeAssignments } from "@/app/(app)/hr/recruitment/[slug]/actions";
// 메뉴 권한·배지는 좌측 사이드바와 같은 계산을 씁니다(요청당 1회).
import { getMyPendingTasks, getShellData } from "@/app/(app)/shellData";
import PendingTasksCard from "@/app/components/PendingTasksCard";
import { buildMenuTree, type MenuNavDoor, type MenuNavItem } from "@/lib/menuTree";
import { cardCls } from "@/lib/ui";
import HomeDutyBoard, { HomeDutyBoardSkeleton } from "@/app/components/HomeDutyBoard";

// =====================================================================
// 직원 첫 접속 대시보드 — 권한등급(M0)·직무(employee_roles)별 메뉴 분기.
//   * "그릇" 역할: 카드는 기능이 생기면 켜지고, 없으면 "준비 중" 비활성.
//   * 데이터는 읽기만(쓰기·DB변경 없음). 본인↔driver 매칭은 세션 기반 헬퍼 재사용.
//   * 팀(team) 컬럼은 현재 employee_profiles 에 없어 표시하지 않습니다.
// =====================================================================

// ISO 타임스탬프 → "2026.06.30" (공지 목록 미리보기용 컴팩트 표기).
function fmtDay(iso: string): string {
  return iso ? iso.slice(0, 10).replaceAll("-", ".") : "";
}

// 일수 표기(0.5 단위) — lib/leavePlan 의 formatDays 와 같은 규칙.
function formatLeaveDays(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

// 조치가 필요한 카드 — 미제출 연차 계획서처럼 "해야 할 일"을 눈에 띄게.
//   urgent(마감 임박)면 붉게, 아니면 주의색.
function AlertCard({
  href,
  icon,
  title,
  desc,
  urgent,
}: {
  href: string;
  icon: string;
  title: string;
  desc: string;
  urgent?: boolean;
}) {
  const tone = urgent
    ? "border-stamp/50 bg-stamp-soft/50 hover:border-stamp"
    : "border-warning/50 bg-warning-soft/60 hover:border-warning";
  return (
    <Link
      href={href}
      className={`group flex items-start gap-3 rounded-xl border p-4 text-left shadow-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy focus-visible:ring-offset-2 ${tone}`}
    >
      <span aria-hidden className="text-2xl">
        {icon}
      </span>
      <span className="min-w-0">
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="text-sm font-semibold text-ink">{title}</span>
          <span
            className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
              urgent ? "bg-stamp text-white" : "bg-warning text-white"
            }`}
          >
            {urgent ? "기한 임박" : "미제출"}
          </span>
        </span>
        <span className="mt-0.5 block text-xs text-ink-muted">{desc}</span>
      </span>
      <span
        aria-hidden
        className="ml-auto shrink-0 self-center text-ink-hint transition group-hover:translate-x-0.5 group-hover:text-navy"
      >
        →
      </span>
    </Link>
  );
}

function SectionHeading({ children }: { children: ReactNode }) {
  return (
    <h3 className="mb-2 text-sm font-bold tracking-wide text-navy">
      {children}
    </h3>
  );
}

// 문 안의 메뉴 한 줄 — 링크(준비 중이면 흐린 줄).
function DoorItemLink({ item }: { item: MenuNavItem }) {
  const body = (
    <>
      <span aria-hidden className="shrink-0 text-base">
        {item.icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
      {item.homeDoor && <span className="shrink-0 text-[10px] text-ink-hint">↗ {item.homeDoor}</span>}
      {!!item.badge && item.badge > 0 && (
        <span className="shrink-0 rounded-full bg-stamp-soft px-1.5 py-0.5 text-[10px] font-bold text-stamp">
          {item.badge > 999 ? "999+" : item.badge}
        </span>
      )}
      {item.pending && (
        <span className="shrink-0 rounded-full bg-line px-1.5 py-0.5 text-[10px] font-semibold text-ink-hint">준비 중</span>
      )}
    </>
  );
  if (item.pending) {
    return (
      <span aria-disabled className="flex cursor-not-allowed items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-ink-hint">
        {body}
      </span>
    );
  }
  return (
    <Link
      href={item.href}
      title={item.desc}
      className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-ink-body transition hover:bg-navy-soft/50 hover:text-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy"
    >
      {body}
    </Link>
  );
}

// 문 하나 = 큰 카드 하나(2026-12 "문" 구조). 안에 이 사람이 볼 수 있는 그 문의 메뉴가 다 들어 있습니다.
//   이전 기능(활동일지 계열)은 카드에 넣지 않습니다(사이드바 관리 문 안에만).
function DoorCard({ door }: { door: MenuNavDoor }) {
  const items = door.items.filter((i) => !i.legacy);
  return (
    <section className="flex flex-col rounded-xl border border-line bg-card p-4 shadow-sm">
      <div className="mb-2 flex items-start gap-3">
        <span aria-hidden className="text-3xl leading-none">
          {door.icon}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="flex items-center gap-1.5 text-base font-bold text-ink">
            {door.label}
            {door.badge > 0 && (
              <span className="rounded-full bg-stamp px-1.5 py-0.5 text-[10px] font-bold text-white">
                {door.badge > 999 ? "999+" : door.badge}
              </span>
            )}
          </h3>
          <p className="mt-0.5 text-xs text-ink-muted">{door.desc}</p>
        </div>
      </div>
      <ul className="grid grid-cols-1 gap-0.5 border-t border-line/70 pt-2">
        {items.map((it, i) => (
          <li key={it.key}>
            {it.section && it.section !== items[i - 1]?.section && (
              <p className="px-2 pb-0.5 pt-1.5 text-[10px] font-semibold text-ink-hint">{it.section}</p>
            )}
            <DoorItemLink item={it} />
          </li>
        ))}
      </ul>
    </section>
  );
}

export default async function EmployeeDashboard({
  name,
}: {
  name: string | null;
}) {
  // 본인 인사정보·사진·직무·구글세션(M0 판정용)·최신 공지·심사 배정·의무교육 요약을 병렬 조회.
  // --- 메뉴 권한·배지 ---
  //   ★ 좌측 사이드바와 같은 값을 써야 두 곳의 숫자가 어긋나지 않습니다.
  //     getShellData 는 cache() 로 감싸여 있어 레이아웃이 이미 불렀더라도
  //     한 요청에 한 번만 실제로 돕니다(DB 를 두 번 훑지 않습니다).
  const [
    shell,
    my,
    photoUrl,
    recentAnnouncements,
    judgeAssignments,
    leavePlanNotice,
    pendingTasks,
  ] = await Promise.all([
    getShellData(),
    getMyProfile(),
    getMyPhotoUrl(),
    listAnnouncements(3),
    getMyJudgeAssignments(),
    getMyLeavePlanNotice(),
    // 확인할 일 — 대상자(M0·hr 직무)가 아니면 빈 목록(lib/pendingTasks).
    getMyPendingTasks(),
  ]);

  const driver = my?.driver ?? null;
  const profile = my?.profile ?? null;

  const displayName = driver?.name ?? name ?? "";
  const rank = shell.rank;
  const isM0 = shell.ctx.isM0;

  // --- 문 구성 (lib/menu.ts 단일 출처, 2026-12 "문" 구조) ---
  //   사이드바와 같은 트리 — 볼 메뉴가 하나라도 있는 문만 들어 있습니다.
  //   내 것(mine)은 이름 칩 아래, 모두의 도구(tools)는 맨 아래 줄에 따로 그립니다.
  const tree = buildMenuTree(shell.ctx, shell.badges);
  const workDoors = tree.doors.filter((d) => d.door !== "mine" && d.door !== "tools");
  const toolsDoor = tree.doors.find((d) => d.door === "tools");

  // 핵심 인사정보가 모두 비어있으면 입력 안내를 강조.
  //   ★ '내 프로필' 카드는 첫 화면에서 내렸지만(내 인사기록카드에서 봅니다),
  //     "아직 안 채웠다" 는 알림은 남깁니다 — 이건 표시가 아니라 할 일입니다.
  const profileEmpty =
    !profile ||
    (!profile.email &&
      !profile.phone &&
      !profile.join_date &&
      !profile.address);
  const profileTodo = [
    profileEmpty ? "인사정보" : null,
    photoUrl ? null : "증명사진",
  ].filter((v): v is string => v !== null);

  return (
    <div className="space-y-4">
      {/* 인사말 헤더 */}
      <section className={cardCls}>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-xl font-bold tracking-tight text-ink sm:text-2xl">
            {displayName} 님, 안녕하세요 👋
          </h2>
          {rank && (
            <span className="rounded-full bg-navy-soft px-2.5 py-0.5 text-xs font-bold text-navy">
              {rank}
            </span>
          )}
          {isM0 && (
            <span className="rounded-full bg-brand-blue-soft px-2.5 py-0.5 text-xs font-bold text-brand-blue">
              관리자
            </span>
          )}
        </div>
        <p className="mt-1.5 text-sm text-ink-muted">
          오늘도 좋은 하루 되세요. 아래 문에서 할 일을 고르거나, 위 검색칸에서 기능을 찾으세요.
        </p>
        {/* 미입력 안내 — 예전 '내 프로필' 카드 안에 있던 안내를 여기로 옮겼습니다.
            카드 전체(사진·이름·직급·이메일·입사일·연락처·직무)는 매일 확인할
            것이 아니라 '내 인사기록카드'(/profile/hr)에서 봅니다. */}
        {profileTodo.length > 0 && (
          <p className="mt-3 rounded-lg bg-warning-soft px-3 py-2.5 text-sm font-medium text-warning">
            아직 {profileTodo.join("·")}이(가) 없습니다.{" "}
            <Link
              href="/profile/hr"
              className="font-bold underline underline-offset-2"
            >
              내 인사기록카드에서 입력하기 →
            </Link>
          </p>
        )}
      </section>

      {/* 확인할 일 — 인사말 바로 아래(복무 현황판·공지사항보다 위). 대상자에게만, 0건이면 숨김. */}
      <PendingTasksCard tasks={pendingTasks} />

      {/* LP-2. 연차 사용계획서 — 발부됐고 아직 제출 안 한 건이 있을 때만(할 일 알림). */}
      {leavePlanNotice && (
        <AlertCard
          href="/profile/hr#leave-plan"
          icon="🌴"
          title={`${leavePlanNotice.year}년 연차 사용계획서 작성`}
          desc={`미사용 연차 ${formatLeaveDays(leavePlanNotice.unusedDays)}일${
            leavePlanNotice.periodEnd
              ? ` · 잔여기간 ${leavePlanNotice.periodEnd}까지`
              : ""
          } — 아직 제출하지 않았습니다`}
          urgent={leavePlanNotice.dueSoon}
        />
      )}
      {/* 내 심사 배정 — 면접 심사위원으로 배정된 공고가 1건 이상일 때만 노출.
          배정 없는 대다수 직원에겐 카드 자체가 안 보임. 클릭 시 심사화면으로 진입하고,
          거기서 기존 requireInterviewJudge 판정이 이어서 최종 검증합니다. */}
      {judgeAssignments.length > 0 && (
        <section className={cardCls}>
          <SectionHeading>내 심사 배정</SectionHeading>
          <p className="mb-3 text-sm text-ink-muted">
            면접 심사위원으로 배정되었습니다. 아래 채용의 심사화면으로 이동할 수
            있습니다.
          </p>
          <ul className="space-y-2.5">
            {judgeAssignments.map((a) => (
              <li key={a.slug}>
                <Link
                  href={`/recruitment/${a.slug}/interview`}
                  className="group flex items-center gap-3 rounded-xl border border-brand-blue/40 bg-brand-blue-soft/30 p-4 text-left transition hover:border-brand-blue hover:bg-brand-blue-soft/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:ring-offset-2"
                >
                  <span aria-hidden className="text-2xl">
                    🧑‍⚖️
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-ink">
                      {a.title}
                    </span>
                    <span className="mt-0.5 block text-xs text-ink-muted">
                      {a.field ? `${a.field} · 면접 채점` : "면접 채점"}
                    </span>
                  </span>
                  <span
                    aria-hidden
                    className="ml-auto shrink-0 self-center text-brand-blue transition group-hover:translate-x-0.5"
                  >
                    →
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* 업무 문 — 권한에 맞는 문만 큰 카드로(안에 볼 메뉴가 하나라도 있을 때만). lib/menu.ts. */}
      {workDoors.length > 0 && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {workDoors.map((d) => (
            <DoorCard key={d.door} door={d} />
          ))}
        </div>
      )}

      {/* 복무 현황판 — ERP 복무. 이 구역만 따로 불러와(스트리밍) 메인 화면을 늦추지 않습니다.
          보는 권한은 /duties 와 같습니다(못 보면 구역 자체가 빠짐). */}
      <Suspense fallback={<HomeDutyBoardSkeleton />}>
        <HomeDutyBoard />
      </Suspense>

      {/* 공지사항 미리보기 — 최신 3건(고정 우선) */}
      <section className={cardCls}>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-sm font-bold tracking-wide text-navy">
            공지사항
          </h3>
          <Link
            href="/announcements"
            className="text-xs font-semibold text-brand-blue hover:underline"
          >
            전체 보기 →
          </Link>
        </div>
        {recentAnnouncements.length === 0 ? (
          <p className="py-3 text-center text-xs text-ink-hint">
            등록된 공지가 없습니다.
          </p>
        ) : (
          <ul className="divide-y divide-line/70">
            {recentAnnouncements.map((a) => (
              <li key={a.id}>
                <Link
                  href="/announcements"
                  className="flex items-center justify-between gap-2 rounded-md px-1 py-2 hover:bg-surface"
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    {a.is_pinned && (
                      <span aria-hidden className="shrink-0 text-[11px]">
                        📌
                      </span>
                    )}
                    <span className="truncate text-sm text-ink-body">
                      {a.title}
                    </span>
                  </span>
                  <span className="shrink-0 text-[11px] text-ink-hint">
                    {fmtDay(a.created_at)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 모두의 도구 — 맨 아래 한 줄(전 직원). */}
      {toolsDoor && (
        <section className={cardCls}>
          <SectionHeading>
            {toolsDoor.icon} {toolsDoor.label}
          </SectionHeading>
          <div className="flex flex-wrap gap-2">
            {toolsDoor.items.map((it) => (
              <Link
                key={it.key}
                href={it.href}
                title={it.desc}
                className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-sm text-ink-body transition hover:border-navy hover:bg-navy-soft/40 hover:text-navy"
              >
                <span aria-hidden>{it.icon}</span>
                {it.label}
                {!!it.badge && it.badge > 0 && (
                  <span className="rounded-full bg-stamp-soft px-1.5 text-[10px] font-bold text-stamp">{it.badge}</span>
                )}
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
