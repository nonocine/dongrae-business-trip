import { redirect } from "next/navigation";
import { getGoogleSession, getSession } from "@/app/actions";

// 로그인하지 않았으면 첫 화면(로그인)으로. 미리보기 주소처럼 처음 들어온 사이트에서 '재직 직원만' 같은 엉뚱한 안내 대신.
export async function requireLogin() {
  const [s, g] = await Promise.all([getSession(), getGoogleSession().catch(() => null)]);
  if (!s && !g) redirect("/");
}
