import { Suspense, type ReactNode } from "react";
import Link from "next/link";
import { getMyProfile, getMyPhotoUrl } from "@/app/(app)/profile/hr/actions";
import { getMyLeavePlanNotice } from "@/app/(app)/profile/hr/leavePlanActions";
import { listAnnouncements } from "@/app/(app)/announcements/actions";
import { getMyJudgeAssignments } from "@/app/(app)/hr/recruitment/[slug]/actions";
// 메뉴 권한·배지는 좌측 사이드바와 같은 계산을 씁니다(요청당 1회).
import { getMyMenuFavorites, getMyPendingTasks, getShellData } from "@/app/(app)/shellData";
import HomeFavorites from "@/app/components/HomeFavorites";
import PendingTasksCard from "@/app/components/PendingTasksCard";
import { buildMenuTree, type MenuNavDoor } from "@/lib/menuTree";
import { cardCls } from "@/lib/ui";
import HomeDutyBoard, { HomeDutyBoardSkeleton } from "@/app/components/HomeDutyBoard";
import HomeMyMail, { HomeMyMailSkeleton } from "@/app/components/HomeMyMail";
import HomeSharedMail, { HomeSharedMailSkeleton } from "@/app/components/HomeSharedMail";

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

// 문 하나 = 작은 타일 하나(2026-12 첫 화면 정리 — 문은 찾아 들어가는 곳이라 아래로, 작게).
//   아이콘 + 문 이름 + 확인할 일 배지만. 설명은 말풍선(title)으로. 누르면 그 문의 첫 메뉴(firstHref).
function DoorTile({ door }: { door: MenuNavDoor }) {
  return (
    <Link
      href={door.firstHref}
      title={door.desc}
      className="group relative flex min-h-[4.75rem] flex-col items-center justify-center rounded-xl border border-line bg-card px-1 py-2 text-center shadow-sm transition hover:-translate-y-0.5 hover:border-navy hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy focus-visible:ring-offset-2"
    >
      {door.badge > 0 && (
        <span
          className="absolute right-1 top-1 min-w-5 rounded-full bg-stamp px-1 text-center text-[10px] font-bold leading-4 text-white shadow-sm"
          aria-label={`확인할 일 ${door.badge}건`}
        >
          {door.badge > 999 ? "999+" : door.badge}
        </span>
      )}
      <span aria-hidden className="text-2xl leading-none">
        {door.icon}
      </span>
      <span className="mt-1.5 line-clamp-1 text-xs font-semibold text-ink group-hover:text-navy sm:text-sm">{door.label}</span>
    </Link>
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
    favorites,
  ] = await Promise.all([
    getShellData(),
    getMyProfile(),
    getMyPhotoUrl(),
    listAnnouncements(3),
    getMyJudgeAssignments(),
    getMyLeavePlanNotice(),
    // 확인할 일 — 전자결재(누구나) + 대상자(M0·hr·facility 직무) 항목(lib/pendingTasks).
    getMyPendingTasks(),
    // 내 즐겨찾기 — 사이드바와 같은 목록(요청당 1회).
    getMyMenuFavorites(),
  ]);

  const driver = my?.driver ?? null;
  const profile = my?.profile ?? null;

  const displayName = driver?.name ?? name ?? "";
  const rank = shell.rank;
  const isM0 = shell.ctx.isM0;

  // --- 문 구성 (lib/menu.ts 단일 출처, 2026-12 "문" 구조) ---
  //   사이드바와 같은 트리 — 볼 메뉴가 하나라도 있는 문만 들어 있습니다.
  //   내 것(mine)은 이름 칩 아래, 모두의 도구(tools)는 맨 아래 줄에 따로 그립니다.
  //   확인할 일은 종류별로 문 타일 배지에 더합니다(lib/pendingTaskDoors — 사이드바와 같은 숫자).
  const tree = buildMenuTree(shell.ctx, shell.badges, pendingTasks);
  const workDoors = tree.doors.filter((d) => d.door !== "mine" && d.door !== "tools" && d.firstHref);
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
          오늘도 좋은 하루 되세요. 아래 카드에서 오늘 할 일을 보고, 맨 아래 문이나 위 검색칸에서 기능을 찾으세요.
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

      {/* 2026-12 관장 결정 — 매일 보는 것이 위, 찾아 들어가는 문은 아래.
          순서: (채용 배너) → 인사말·확인할 일 → [복무 현황판 | 공용 메일 | 내 메일] → 공지사항 → 즐겨찾기 → 업무 문 → 모두의 도구.
          매일 보는 세 카드 — PC 3열 · 태블릿 2열 · 휴대폰 1열. 못 보는 카드는 빠지고 나머지가 앞으로 당겨집니다.
          세 카드 모두 따로 불러와(스트리밍) 첫 화면을 늦추지 않습니다. */}
      <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2 lg:grid-cols-3">
        {/* 복무 현황판 — ERP 복무. 보는 권한은 /duties 와 같습니다(못 보면 구역 자체가 빠짐). */}
        <Suspense fallback={<HomeDutyBoardSkeleton />}>
          <HomeDutyBoard />
        </Suspense>
        {/* 공용 메일 — 내게 배정·미처리 / 담당자 미지정(둘 다 최근 30일) + 최근 5통. 공용 메일함을 볼 수 있는 사람만. */}
        <Suspense fallback={<HomeSharedMailSkeleton />}>
          <HomeSharedMail />
        </Suspense>
        {/* 내 메일 — 본인 구글 받은편지함(나만 보기). 구글 로그인이 아니면 빠지고, 연결 전이면 '메일 연결하기'. */}
        <Suspense fallback={<HomeMyMailSkeleton />}>
          <HomeMyMail />
        </Suspense>
      </div>

      {/* 공지사항 — 가로 한 줄, 최근 3건(고정 우선). 휴대폰에서는 세로로 쌓입니다. */}
      <section className="rounded-xl border border-line bg-card px-4 py-3 shadow-sm sm:px-5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
          <h3 className="shrink-0 text-sm font-bold tracking-wide text-navy">공지사항</h3>
          {recentAnnouncements.length === 0 ? (
            <p className="flex-1 text-xs text-ink-hint">등록된 공지가 없습니다.</p>
          ) : (
            <ul className="grid min-w-0 flex-1 grid-cols-1 gap-1 sm:grid-cols-3 sm:gap-3">
              {recentAnnouncements.slice(0, 3).map((a) => (
                <li key={a.id} className="min-w-0">
                  <Link
                    href="/announcements"
                    className="flex items-center gap-1.5 rounded-md px-1 py-1 hover:bg-surface"
                  >
                    {a.is_pinned && (
                      <span aria-hidden className="shrink-0 text-[11px]">
                        📌
                      </span>
                    )}
                    <span className="min-w-0 truncate text-sm text-ink-body">{a.title}</span>
                    <span className="ml-auto shrink-0 text-[11px] text-ink-hint">{fmtDay(a.created_at)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <Link href="/announcements" className="shrink-0 text-xs font-semibold text-brand-blue hover:underline">
            전체 보기 →
          </Link>
        </div>
      </section>

      {/* 즐겨찾기 줄 — 직원 줄이 있는 계정만(즐겨찾기는 사람별 DB). */}
      {shell.driverId && <HomeFavorites tree={tree} initial={favorites} />}

      {/* 업무 문 — 작은 타일(아이콘 + 이름 + 배지). 휴대폰·태블릿 4개씩, PC 한 줄 8개. lib/menu.ts. */}
      {workDoors.length > 0 && (
        <nav aria-label="업무 문" className="grid grid-cols-4 gap-2 lg:grid-cols-8">
          {workDoors.map((d) => (
            <DoorTile key={d.door} door={d} />
          ))}
        </nav>
      )}

      {/* 모두의 도구 — 맨 아래 한 줄(전 직원). 준비 중 항목은 빼고 링크만. */}
      {toolsDoor && (
        <section className={cardCls}>
          <SectionHeading>
            {toolsDoor.icon} {toolsDoor.label}
          </SectionHeading>
          <div className="flex flex-wrap gap-2">
            {toolsDoor.items.filter((it) => !it.pending && !it.legacy).map((it) => (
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
