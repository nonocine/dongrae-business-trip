// 회차 명단 엑셀 정리 규칙(lib/rosterImport) 검사 — npm run test:roster
import assert from "node:assert/strict";
import {
  dupKey,
  findHeaderRow,
  guessMapping,
  maskName,
  matchesCheckInQuery,
  normalizeCheckInQuery,
  normalizeDraft,
  normalizeGender,
  normalizeRow,
  parseBirthYear,
  parseGrade,
} from "../lib/rosterImport";

// 1) 머리글 자동 맞춤 + 개인정보 열
const headers = ["번호", "성명", "성별", "학년", "반", "생년월일", "보호자 연락처", "주소", "주민등록번호", "휴대폰", "비고"];
const map = guessMapping(headers);
assert.deepEqual(map, ["number", "name", "gender", "grade", "class_no", "birth_year", "sensitive", "sensitive", "sensitive", "sensitive", "skip"]);
assert.equal(findHeaderRow([["2026 진로체험 명단"], [], headers, ["1", "김하나"]]), 2);

// 2) 값 정리
assert.equal(normalizeGender("남"), "M");
assert.equal(normalizeGender("여자"), "F");
assert.equal(normalizeGender("F"), "F");
assert.equal(normalizeGender("m"), "M");
assert.equal(normalizeGender(""), null);
assert.equal(normalizeGender("?"), undefined);
assert.deepEqual(parseGrade("1학년"), { grade: "1", classNo: null, level: null, bad: false });
assert.deepEqual(parseGrade("2"), { grade: "2", classNo: null, level: null, bad: false });
assert.equal(parseGrade("중3").level, "중");
assert.deepEqual(parseGrade("1학년 3반").classNo, "3");
assert.equal(parseGrade("1-4").classNo, "4");
assert.equal(parseGrade("12").bad, true);
assert.equal(parseBirthYear("2012-03-04", 2026), 2012);
assert.equal(parseBirthYear("2012.3.4", 2026), 2012);
assert.equal(parseBirthYear("120304", 2026), 2012);
assert.equal(parseBirthYear("990101", 2026), 1999);
assert.equal(parseBirthYear("abc", 2026), undefined);
assert.equal(parseBirthYear("2030", 2026), undefined);

// 3) 한 줄 정리 — 학교 기본값으로 학교급·청소년 추정, 개인정보 칸은 결과에 없음
const row = normalizeRow(["7", "김하나", "여", "1학년", "3반", "2013-05-01", "010-1234-5678", "부산", "130501-4******", "010", ""], map, { school: "동래중학교", school_level: "" }, 2026);
assert.deepEqual(row.errors, []);
assert.deepEqual(row.draft, {
  name: "김하나", gender: "F", school: "동래중학교", school_level: "중", grade: "1", class_no: "3", student_no: "7", birth_year: 2013, is_youth: true,
});
assert.ok(!JSON.stringify(row.draft).includes("010"), "연락처가 결과에 들어가면 안 됩니다.");
const bad = normalizeRow(["x", "", "?", "9", "", "", "", "", "", "", ""], map, { school: "", school_level: "" }, 2026);
assert.ok(bad.errors.includes("이름 없음") && bad.errors.some((e) => e.startsWith("성별")) && bad.errors.some((e) => e.startsWith("번호")));
const adult = normalizeRow(["", "박보호", "남", "", "", "", "", "", "", "", ""], map, { school: "", school_level: "성인" }, 2026);
assert.equal(adult.draft.is_youth, false);

// 4) 서버 검사 — 허용한 칸만 남김
const d = normalizeDraft({ name: " 이둘 ", grade: "2", phone: "010-0000-0000", address: "x", school_level: "고" }, 2026);
assert.ok(typeof d !== "string");
assert.ok(!("phone" in d) && !("address" in d));
assert.equal(d.is_youth, true);
assert.equal(typeof normalizeDraft({ name: "a", grade: "7" }, 2026), "string");
assert.equal(dupKey({ name: "김 하나", grade: "1", class_no: "3", student_no: "7" }), dupKey({ name: "김하나", grade: "1", class_no: "3", student_no: "7" }));
assert.notEqual(dupKey({ name: "김하나", grade: "1", class_no: "3", student_no: "7" }), dupKey({ name: "김하나", grade: "1", class_no: "3", student_no: "8" }), "번호가 다르면 다른 사람입니다.");
// 번호는 student_no — member_ref(홈페이지 회원 ID)는 엑셀로 채우지 않습니다.
assert.ok(!("member_ref" in row.draft), "엑셀 번호가 member_ref 로 가면 안 됩니다.");
assert.ok(typeof d !== "string" && !("member_ref" in d), "서버 정리 결과에 member_ref 가 있으면 안 됩니다.");

// 5) QR 출석(로그인 없음) — 이름 가리기 · 성/첫 글자로만 찾기
assert.equal(maskName("홍길동"), "홍*동");
assert.equal(maskName("홍길"), "홍*");
assert.equal(maskName("남궁민수"), "남**수");
assert.equal(maskName("김"), "김");
assert.equal(normalizeCheckInQuery(" 김 "), "김");
assert.equal(normalizeCheckInQuery("남궁"), "남궁");
assert.equal(normalizeCheckInQuery("홍길동"), null, "이름 전체로는 찾을 수 없어야 합니다.");
assert.equal(normalizeCheckInQuery(""), null);
assert.ok(matchesCheckInQuery("홍길동", "홍") && !matchesCheckInQuery("김홍도", "홍"), "성·첫 글자로 시작하는 사람만 맞아야 합니다.");

console.log("명단 엑셀 정리 규칙 검사 통과");
