"use client";

// 언론보도 탭 — '기사 목록'(전 직원) / '홈페이지 게시'(M0만 — 서버가 isM0 일 때만 이 탭 줄을 그립니다).
import { usePathname } from "next/navigation";
import Tabs, { type TabItem } from "@/app/components/Tabs";

const TABS: TabItem[] = [
  { key: "/press-news", href: "/press-news", label: "기사 목록", icon: "newspaper" },
  { key: "/press-news/homepage", href: "/press-news/homepage", label: "홈페이지 게시", icon: "house" },
];

export default function PressNewsTabs() {
  const path = usePathname() ?? "";
  const current = path.startsWith("/press-news/homepage") ? "/press-news/homepage" : "/press-news";
  return <Tabs ariaLabel="언론보도" value={current} items={TABS} />;
}
