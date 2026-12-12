import { doorColor } from "@/lib/doorColors";

// 색 있는 앱 아이콘 — 문마다 고유 색의 둥근 사각형(모서리 10px) 안에 흰 아이콘.
//   이모지를 흰 실루엣으로 바꿉니다(filter). tone="soft" 는 문 안 메뉴용 — 같은 색 옅은 바탕 + 원래 이모지.
export default function DoorIcon({
  door,
  icon,
  size = 28,
  tone = "solid",
}: {
  door: string | null | undefined;
  icon: string;
  size?: number;
  tone?: "solid" | "soft";
}) {
  const c = doorColor(door);
  const solid = tone === "solid";
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center leading-none"
      style={{
        width: size,
        height: size,
        borderRadius: Math.min(10, Math.round(size * 0.36)),
        background: solid ? `linear-gradient(145deg, ${c.solid}e6, ${c.solid})` : c.soft,
        boxShadow: solid ? `0 1px 2px ${c.solid}55, inset 0 1px 0 rgb(255 255 255 / 0.25)` : undefined,
        fontSize: Math.round(size * (solid ? 0.54 : 0.6)),
      }}
    >
      <span className={solid ? "door-glyph-white" : undefined}>{icon}</span>
    </span>
  );
}
