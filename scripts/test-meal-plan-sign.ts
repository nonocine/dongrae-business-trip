// 급식계획 PDF 결재란 삭제 확인 (2026-11 정다영 선생님 요청).
//   실행: npm run test:meal-plan-sign   (DB 없음)
//   ① 급식계획 PDF(1장·6주 2장·사진 포함)에 '결재'·'담당'·'팀장'·'관장' 글자가 없다
//   ② 제목·작성일자·작성자·날짜·칼로리는 그대로 있다
//   ③ 결재란 선·글자만 빠지고 머리 아래 굵은 가로선(y 648.73)은 남는다
//   ④ 공결확인서(같은 모듈)는 손대지 않는다 — 결재란 제거 함수를 거치지 않음
//   글자 추출은 pdftotext(poppler) 로 합니다. 없으면 ①②를 건너뛰고 알립니다.
import { execFileSync } from "child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "fs";
import os from "os";
import path from "path";
import { buildAbsencePdf, buildMealPlanPdf, mealPhotoJpeg, stripSignBoxFromContent } from "../lib/bangkaFormPdf";
import sharp from "sharp";

let failed = 0;
function chk(label: string, ok: boolean, extra = "") {
  console.log(`${ok ? "✔" : "✘"} ${label}${extra ? ` — ${extra}` : ""}`);
  if (!ok) failed += 1;
}
const SIGN_WORDS = ["결재", "담당", "팀장", "관장"];

function pdfText(bytes: Uint8Array): string | null {
  const dir = mkdtempSync(path.join(os.tmpdir(), "mealplan-"));
  const f = path.join(dir, "x.pdf");
  writeFileSync(f, bytes);
  try {
    return execFileSync("pdftotext", ["-layout", f, "-"], { encoding: "utf8" });
  } catch {
    return null;
  }
}

(async () => {
  const days = [
    { date: "2026-10-01", menus: [{ name: "백미밥", allergens: [] }, { name: "미역국", allergens: [5, 6] }], kcal: 640 },
    { date: "2026-10-02", menus: [{ name: "카레라이스", allergens: [2, 5] }], kcal: 701 },
  ];
  const photo = await mealPhotoJpeg(
    await sharp({ create: { width: 400, height: 300, channels: 3, background: "#ccc" } }).jpeg().toBuffer(),
  );
  const cases: [string, Uint8Array][] = [
    ["10월(1장)", await buildMealPlanPdf({ ym: "2026-10", writtenOn: "2026-11-30", writer: "정다영", days })],
    ["8월(6주·2장)", await buildMealPlanPdf({ ym: "2026-08", writtenOn: "2026-11-30", writer: "정다영", days: [] })],
    [
      "10월+사진",
      await buildMealPlanPdf({
        ym: "2026-10",
        writtenOn: "2026-11-30",
        writer: "정다영",
        days,
        photos: [{ date: "2026-10-01", jpeg: photo, menus: ["백미밥"] }],
      }),
    ],
  ];
  for (const [label, bytes] of cases) {
    const t = pdfText(bytes);
    if (t == null) {
      console.log(`- ${label}: pdftotext 없음 — 글자 검사 건너뜀`);
      continue;
    }
    const hits = SIGN_WORDS.filter((w) => t.includes(w));
    chk(`${label} — 결재란 글자 없음`, hits.length === 0, hits.join(","));
    chk(`${label} — 제목·작성일자·작성자 유지`, /급\s*식\s*계\s*획/.test(t) && t.includes("작성일자") && t.includes("2026. 11. 30.") && t.includes("정다영"));
    if (label.startsWith("10월")) chk(`${label} — 칼로리·메뉴 유지`, t.includes("640") && t.includes("백미밥"));
  }

  // ③ 내용 단위 — 원본 양식 내용에 적용.
  const { PDFDocument, decodePDFRawStream, PDFName } = await import("pdf-lib");
  type RawStream = Parameters<typeof decodePDFRawStream>[0];
  const form = await PDFDocument.load(readFileSync(path.join("lib", "forms", "bangka", "meal-plan.pdf")));
  const raw = form.context.lookup(form.getPage(0).node.get(PDFName.of("Contents")));
  const before = Buffer.from(decodePDFRawStream(raw as RawStream).decode()).toString("latin1");
  const after = stripSignBoxFromContent(before);
  const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;
  chk("결재란 세로선(340.017·363.285·411.978·471.826·520.4) 없음", !/(340\.017000|363\.285000|411\.978000|471\.826000|520\.400000) 698\.236000 m [\d.]+ 656\.522000 l/.test(after));
  chk("결재란 가로선(698.236·684.451·656.522) 없음", !/ (698\.236000|684\.451000|656\.522000) m 521\.120000 /.test(after));
  chk("머리 아래 굵은 가로선 유지", count(after, /73\.640000 648\.730000 m 527\.117000 648\.730000 l/g) === count(before, /73\.640000 648\.730000 m 527\.117000 648\.730000 l/g));
  chk("결재란 글자 묶음 3개만 빠짐", count(before, /TJ/g) - count(after, /TJ/g) === 3, `${count(before, /TJ/g)} → ${count(after, /TJ/g)}`);
  chk("q/Q 짝 유지", count(after, /^q$/gm) === count(after, /^Q$/gm));

  // ④ 공결확인서 — 그대로 만들어지는지(결재란 제거 함수와 무관).
  const absence = await buildAbsencePdf({
    name: "김방카",
    school: "창신초등학교",
    grade: "4",
    afterClass: "이음",
    startDate: "2026-11-28",
    endDate: "2026-11-30",
    confirmerType: "guardian",
    confirmerOther: null,
    confirmerName: "보호자",
    reasonLabel: "가족 행사",
    reason: null,
    confirmedOn: "2026-11-30",
    signature: null,
    evidence: [],
  }).catch((e) => e as Error);
  chk("공결확인서 생성 정상", absence instanceof Uint8Array, absence instanceof Error ? absence.message : "");

  console.log(failed ? `\n✘ 실패 ${failed}건` : "\n✔ 모두 통과");
  process.exit(failed ? 1 : 0);
})();
