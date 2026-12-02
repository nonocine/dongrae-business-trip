// =====================================================================
// 홈페이지 보도자료 요약 만들기 — 2026-12 관장 지시. 서버 전용.
//   * 기사 원문 페이지를 읽어(lib/pressCollect/article.readArticlePage — 이미지 준비와 같은 안전한 열기)
//     Haiku(ANTHROPIC_API_KEY_PRESS)로 2~3문장, 240자 안팎을 새로 씁니다.
//   * 원칙: 기사 문장을 그대로 옮기지 않음(저작권) · 동래구청소년센터가 무엇을 했는지 중심 ·
//     과장·추측 금지 · 보도문 문체("~했다").
//   * 원문을 못 읽으면 제목만으로 사실 1문장. Haiku 도 못 쓰면 정해진 틀의 1문장.
//   * 기사 본문은 Haiku 입력으로만 쓰고 저장하지 않습니다. 저장하는 것은 만든 요약뿐
//     (press_articles.homepage_summary — 기사당 1회, [요약 다시 만들기]를 누를 때만 다시 부름).
// =====================================================================

import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { PRESS_HAIKU_MODEL } from "@/lib/pressCollect/config";
import { readArticlePage } from "@/lib/pressCollect/article";

export type HomepageSummaryResult = {
  text: string; // 요약 문장(보도일 줄·원문 링크 없이)
  generated: boolean; // true = 원문을 읽고 Haiku 가 만든 2~3문장
  note: string | null; // generated=false 인 사유(원문 못 읽음 등)
};

const CENTER = "동래구청소년센터";
const MAX_LEN = 400; // 이보다 길면 잘못 만든 것으로 봄(목표 240자 안팎)
const COPY_RUN = 25; // 원문과 이 글자 수 이상 똑같이 이어지면 "옮겨 적음"으로 봄

const SummarySchema = z.object({
  summary: z.string(),
});

const SYSTEM = `당신은 ${CENTER}(부산 동래구) 홈페이지의 '언론보도' 게시판 소개글을 쓰는 직원입니다.
기사 정보를 읽고, 게시판에 올릴 짧은 소개글(summary)을 한국어로 씁니다.

규칙:
- 2~3문장, 공백 포함 240자 안팎(200~280자). 문장마다 "~했다", "~이다" 같은 보도문 문체.
- 기사 문장을 그대로 옮기지 말고 반드시 새 문장으로 바꿔 쓰세요. 기사 속 표현을 열 글자 넘게 그대로 이어 쓰지 마세요.
- ${CENTER}가 무엇을 했는지(운영·개최·참여·수상 등)를 중심에 두세요. 기사가 여러 소식을 다루면 센터 관련 내용만 쓰세요.
- 기사에 나온 사실만 쓰세요. 과장·추측·평가("큰 호응", "기대된다" 등 기사에 없는 말), 직접 인용문, 기자 이름은 넣지 마세요.
- 인물은 직함만 쓰고 청소년 등 개인의 이름은 쓰지 마세요.
- 언론사 이름과 보도 날짜는 따로 표시되니 쓰지 마세요.
- 본문이 주어지지 않으면 제목에 드러난 사실만으로 1문장을 쓰세요.`;

let _client: Anthropic | null = null;
function client(): Anthropic | null {
  const apiKey = process.env.ANTHROPIC_API_KEY_PRESS?.trim();
  if (!apiKey) return null;
  // 자동 게시(Cron 300초 한도) 안에서 부르므로 짧게.
  if (!_client) _client = new Anthropic({ apiKey, timeout: 20_000, maxRetries: 0 });
  return _client;
}

// 한글 끝 글자 받침 여부 → 은/는.
function topicParticle(word: string): string {
  const last = word.trim().slice(-1);
  const code = last.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 === 0 ? "는" : "은";
  return "은(는)";
}

// 제목만으로 만든 사실 1문장(Haiku 도 못 쓸 때).
export function titleOnlySentence(row: { outlet: string; title: string }): string {
  const outlet = row.outlet.trim();
  const title = row.title.trim().replace(/^\[[^\]]*\]\s*/, "");
  return outlet ? `${outlet}${topicParticle(outlet)} 「${title}」 소식을 보도했다.` : `「${title}」 소식이 보도됐다.`;
}

// Haiku 입력용 본문 — 앞부분 + (뒤쪽에 있으면) 센터가 나오는 부분.
function bodyForPrompt(bodyText: string): string {
  const text = bodyText.replace(/\s+/g, " ").trim();
  const head = text.slice(0, 2200);
  const at = text.indexOf("동래구청소년센터");
  if (at < 0 || at < 2000) return head;
  return `${head}\n…\n${text.slice(Math.max(0, at - 400), at + 1200)}`;
}

// 원문과 COPY_RUN 글자 이상 똑같이 이어지는 부분이 있는지(공백 무시).
export function copiesSource(summary: string, source: string): boolean {
  const s = summary.replace(/\s+/g, "");
  const src = source.replace(/\s+/g, "");
  if (s.length < COPY_RUN || src.length < COPY_RUN) return false;
  for (let i = 0; i + COPY_RUN <= s.length; i += 3) {
    if (src.includes(s.slice(i, i + COPY_RUN))) return true;
  }
  return false;
}

function tidy(s: string): string {
  return s.replace(/\s*\n+\s*/g, " ").replace(/\s{2,}/g, " ").trim();
}

async function askHaiku(c: Anthropic, content: string): Promise<string | null> {
  try {
    const res = await c.messages.parse({
      model: PRESS_HAIKU_MODEL,
      max_tokens: 1024,
      output_config: { effort: "low", format: zodOutputFormat(SummarySchema) },
      system: SYSTEM,
      messages: [{ role: "user", content }],
    });
    if (res.stop_reason === "refusal") return null;
    const text = tidy(res.parsed_output?.summary ?? "");
    return text || null;
  } catch (e) {
    console.warn("[press-homepage] 요약 실패:", e instanceof Anthropic.APIError ? e.status : "error");
    return null;
  }
}

export async function generateHomepageSummary(row: {
  title: string;
  outlet: string;
  url: string;
}): Promise<HomepageSummaryResult> {
  const fallback = (note: string): HomepageSummaryResult => ({ text: titleOnlySentence(row), generated: false, note });
  const c = client();
  if (!c) return fallback("요약용 Haiku 키(ANTHROPIC_API_KEY_PRESS)가 없어 제목으로 1문장만 넣었습니다.");

  let body = "";
  try {
    body = bodyForPrompt((await readArticlePage(row.url)).bodyText);
  } catch {
    body = "";
  }
  const head = `제목: ${row.title}\n언론사: ${row.outlet}\n`;

  if (body.length < 80) {
    // 원문을 못 읽음 → 제목만으로 사실 1문장.
    const one = await askHaiku(c, `${head}본문: (읽지 못함)\n\n제목에 드러난 사실만으로 1문장을 쓰세요.`);
    if (one && one.length <= 160) {
      return { text: one, generated: false, note: "기사 원문을 읽지 못해 제목으로 1문장만 만들었습니다." };
    }
    return fallback("기사 원문을 읽지 못해 제목으로 1문장만 넣었습니다.");
  }

  let text = await askHaiku(c, `${head}본문:\n${body}`);
  if (text && copiesSource(text, body)) {
    text = await askHaiku(
      c,
      `${head}본문:\n${body}\n\n주의: 앞서 쓴 글이 기사 문장을 그대로 옮겼습니다. 같은 사실을 완전히 다른 문장으로 다시 쓰세요.`,
    );
    if (text && copiesSource(text, body)) text = null;
  }
  if (!text) return fallback("요약을 만들지 못해 제목으로 1문장만 넣었습니다.");
  if (text.length > MAX_LEN) return fallback(`요약이 너무 길게 나와(${text.length}자) 제목으로 1문장만 넣었습니다.`);
  return { text, generated: true, note: null };
}
