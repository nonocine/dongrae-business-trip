import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { enforcePasswordChange } from "@/app/actions";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isPressHomepageM0 } from "@/app/(app)/press-news/homepage/data";
import { cardCls, badgeNavy, badgeNeutral } from "@/lib/ui";
import TakeDownButton from "@/app/(app)/press-news/homepage/takedown/[id]/TakeDownButton";

export const dynamic = "force-dynamic";

// 슬랙 DM [내리기] 링크가 오는 확인 화면 — M0 확인 후에만 실행(링크만 눌러서는 아무 일도 없음).
export default async function PressHomepageTakeDownPage({ params }: { params: Promise<{ id: string }> }) {
  await enforcePasswordChange();
  if (!(await isPressHomepageM0())) redirect("/press-news");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { data } = await supabaseAdmin
    .from("press_articles")
    .select("id,published_at,outlet,title,url,homepage_scope,homepage_no,homepage_status")
    .eq("id", id)
    .maybeSingle();
  if (!data) notFound();
  const a = data as {
    published_at: string;
    outlet: string;
    title: string;
    url: string;
    homepage_scope: string | null;
    homepage_no: number | null;
    homepage_status: string | null;
  };
  const published = a.homepage_scope === "live" && a.homepage_status === "published";

  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-6">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-xl font-bold text-ink">홈페이지 보도자료 내리기</h2>
        <Link href="/press-news/homepage" className="text-sm text-ink-muted hover:underline">
          ← 홈페이지 게시
        </Link>
      </div>
      <section className={`${cardCls} space-y-3`}>
        <div>
          <p className="flex flex-wrap items-center gap-1.5 text-xs text-ink-muted">
            {a.homepage_no != null && <span className={badgeNavy}>글 {a.homepage_no}</span>}
            <span className={badgeNeutral}>{published ? "공개 중" : a.homepage_status === "draft" ? "비공개" : a.homepage_status === "deleted" ? "삭제됨" : "올리지 않음"}</span>
            <span>
              {a.outlet} · 보도 {a.published_at}
            </span>
          </p>
          <a href={a.url} target="_blank" rel="noopener noreferrer" className="mt-1 block text-base font-semibold text-ink hover:underline">
            {a.title}
          </a>
          {published && a.homepage_no != null && (
            <a
              href={`https://www.onnainna.kr/community/news_board_view?no=${a.homepage_no}`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm text-navy underline"
            >
              홈페이지에서 보기
            </a>
          )}
        </div>
        {published ? (
          <>
            <p className="text-sm text-ink-body">
              비공개로 바꿉니다. 글 번호는 남고, 홈페이지 게시 화면에서 다시 공개할 수 있습니다.
            </p>
            <TakeDownButton id={id} />
          </>
        ) : (
          <p className="text-sm text-ink-muted">지금 홈페이지에 공개된 글이 아닙니다 — 내릴 것이 없습니다.</p>
        )}
      </section>
    </div>
  );
}
