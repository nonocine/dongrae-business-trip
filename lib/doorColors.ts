// 문(door)별 고유 색 — 사이드바 3차(2026-12). 둥근 사각형 안 흰 아이콘의 바탕색.
//   흰 아이콘과의 대비 3:1 이상(그래픽 기준 WCAG 1.4.11)이 되게 조금 진하게 골랐습니다.
//   글자는 이 색 위에 쓰지 않습니다(이름은 판 위 진한 글자).
import type { MenuDoor } from "@/lib/menu";

export type DoorColor = { solid: string; soft: string };

const hex = (solid: string): DoorColor => ({ solid, soft: `${solid}22` });

export const DOOR_COLORS: Record<MenuDoor | "home", DoorColor> = {
  home: hex("#2f5f9e"),
  mine: hex("#1e3a5f"),
  docs: hex("#b7791f"), // 결재·문서 — 노랑
  business: hex("#e5484d"), // 사업 — 빨강
  bangka: hex("#4d7c0f"), // 방과후아카데미 — 황록(흰 아이콘 대비 4.99:1, 감사·평가 초록과 구별)
  accounting: hex("#dd6b20"), // 회계 — 주황
  people: hex("#8b5cf6"), // 사람 — 보라
  facility: hex("#5b7a99"), // 시설·안전 — 회색청색
  comms: hex("#0b8fd1"), // 소통·홍보 — 하늘
  audit: hex("#2f9e57"), // 감사·평가 — 초록
  admin: hex("#4b5563"), // 관리 — 진회색
  tools: hex("#e0559a"), // 모두의 도구 — 분홍
};

export function doorColor(door: string | null | undefined): DoorColor {
  return (door && DOOR_COLORS[door as MenuDoor]) || DOOR_COLORS.home;
}
