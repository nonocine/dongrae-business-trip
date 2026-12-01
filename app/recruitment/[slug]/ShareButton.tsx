"use client";

import { useState } from "react";
import { Icon } from "./ApplicantUi";

// 공고 공유 — 휴대폰은 기본 공유창, 안 되면 주소 복사.
export default function ShareButton({ url, title }: { url: string; title: string }) {
  const [copied, setCopied] = useState(false);
  async function share() {
    try {
      if (typeof navigator !== "undefined" && navigator.share) {
        await navigator.share({ title, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // 사용자가 공유창을 닫은 경우 등 — 조용히 무시.
    }
  }
  return (
    <span className="relative">
      <button
        type="button"
        onClick={share}
        aria-label="공고 공유"
        className="flex h-11 w-11 items-center justify-center rounded-full text-[#191F28] active:bg-[#F2F4F6]"
      >
        <Icon name="share" size={22} />
      </button>
      {copied && (
        <span
          role="status"
          className="absolute right-0 top-11 whitespace-nowrap rounded-lg bg-[#191F28] px-2.5 py-1.5 text-xs font-medium text-white"
        >
          주소를 복사했어요
        </span>
      )}
    </span>
  );
}
