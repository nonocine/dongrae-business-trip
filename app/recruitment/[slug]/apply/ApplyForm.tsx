"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import {
  EducationTab,
  LicenseTab,
  CareerTab,
  AwardTab,
  TrainingTab,
  ProfileFormSkin,
} from "@/app/(app)/hr/ProfileFormParts";
import AutoGrowTextarea from "@/app/components/AutoGrowTextarea";
import {
  BottomBar,
  Icon,
  Screen,
  TopBar,
  btnMain,
  btnSub,
  choiceCls,
  fieldCls,
  fieldLabelCls,
  useConfirm,
} from "../ApplicantUi";
import { kstDeadlineLong, kstMonthDay } from "@/lib/recruitmentPublicFormat";
import { kstMonthDayHour } from "@/lib/recruitmentSms";
import {
  normalizeEducationList,
  normalizeLicenseList,
  normalizeCareerList,
  normalizeAwardList,
  normalizeTrainingList,
  type EmployeeEducation,
  type EmployeeLicense,
  type EmployeeCareer,
  type EmployeeAward,
  type EmployeeTraining,
} from "@/lib/supabase";
import SignaturePad from "@/app/components/SignaturePad";
import {
  saveApplicationDraft,
  submitApplication,
  uploadApplicantPhoto,
  deleteApplicantPhoto,
  uploadApplicantDocument,
  deleteApplicantDocument,
  signApplicantStoragePath,
  cancelEditApplication,
  loadPreviousApplication,
  undoLoadPreviousApplication,
  listMyApplicationFiles,
  type ApplyPosting,
  type MyApplicationFile,
  type RecruitmentApplicant,
  type RecruitmentApplication,
  type RequiredDoc,
} from "./actions";
import { AccountMenu, FileActions } from "../ApplicantSession";

type ApplyTabKey =
  | "basic"
  | "education"
  | "license"
  | "career"
  | "award"
  | "training"
  | "statement"
  | "documents"
  | "agree";

const APPLY_TABS: { key: ApplyTabKey; label: string }[] = [
  { key: "basic", label: "기본정보" },
  { key: "education", label: "학력" },
  { key: "license", label: "자격" },
  { key: "career", label: "경력" },
  { key: "award", label: "수상" },
  { key: "training", label: "교육이수" },
  { key: "statement", label: "자기소개서" },
  { key: "documents", label: "첨부서류" },
  { key: "agree", label: "동의·제출" },
];

const TAB_ORDER: ApplyTabKey[] = APPLY_TABS.map((t) => t.key);

// 단계마다 화면 제목(2026-12 리디자인 — 한 화면에 한 단계).
const STEP_META: Record<ApplyTabKey, { label: string; title: string; desc?: string }> = {
  basic: { label: "인적사항", title: "연락받을 정보를\n알려 주세요" },
  education: { label: "학력", title: "학력을 알려 주세요" },
  license: { label: "자격", title: "가진 자격증을\n알려 주세요", desc: "없으면 비워 두고 다음으로 넘어가세요." },
  career: { label: "경력", title: "일했던 곳을\n알려 주세요", desc: "없으면 비워 두고 다음으로 넘어가세요." },
  award: { label: "수상", title: "받은 상이 있나요?", desc: "없으면 비워 두고 다음으로 넘어가세요." },
  training: { label: "교육이수", title: "들은 교육이 있나요?", desc: "없으면 비워 두고 다음으로 넘어가세요." },
  statement: { label: "자기소개서", title: "자기소개서를\n써 주세요", desc: "항목마다 1,500자까지 쓸 수 있어요. 쓰는 동안 자동으로 저장돼요." },
  documents: { label: "첨부서류", title: "서류를 올려 주세요" },
  agree: { label: "동의·제출", title: "확인하고\n제출해 주세요" },
};

const STATEMENT_MAX = 1500;

// 글자 수 카운트 — 단순 character length(코드포인트 차이 무시).
function len(s: string): number {
  return s.length;
}

// =====================================================================
// 동의 전문 — 3분리 동의문(전부 필수). 화면 렌더 + consent_snapshot 의
//   consent_texts 가 모두 이 한 곳에서 나오도록 단일 출처로 둡니다.
// =====================================================================
type ConsentKey = "privacy" | "criminal_check" | "truth";

const CONSENT_ITEMS: {
  key: ConsentKey;
  title: string;
  bullets: string[];
}[] = [
  {
    key: "privacy",
    title: "[필수] 개인정보 수집·이용 동의",
    bullets: [
      "수집 항목: 성명, 생년월일, 증명사진, 주소, 휴대폰번호, 전화번호, 이메일, 학력사항, 경력사항, 자격증, 근무경력사항, 자기소개 및 이력 등",
      "수집·이용 목적: 서류전형·면접전형 등 입사지원 및 채용 관련 정보 제공, 본인 확인, 지원자와의 의사소통 및 합격자 발표·통지",
      "보유·이용 기간: 채용절차 종료 시 즉시 파기. 단, 최종 합격자는 입사 후 인사·복무 관리를 위해 관련 법령 및 센터 규정에 따라 보유",
      "동의 거부 시 채용전형 진행이 불가능합니다.",
    ],
  },
  {
    key: "criminal_check",
    title: "[필수] 민감정보 처리 동의",
    bullets: [
      "수집·이용 목적: 채용관리 및 결격사유 확인(아동·청소년대상 성범죄 경력 조회 등)",
      "보유·이용 기간: 채용절차 종료 시 즉시 파기. 최종 합격자는 입사 후 관련 법령에 따라 보유",
      "동의 거부 시 채용전형 진행이 불가능합니다.",
    ],
  },
  {
    key: "truth",
    title: "[필수] 기재사항 사실 확인",
    bullets: [
      "본인은 위 기재 내용이 사실과 다름없음을 확인하며, 허위사실이 있을 경우 합격 또는 임용이 취소될 수 있음에 동의합니다.",
    ],
  },
];

type ConsentBoxItem = { key: string; title: string; bullets: string[] };

// 지원 불가 사항 확인 — 공고에 '지원 불가'가 적혀 있을 때만 붙는 필수 확인(서버 문구와 같음).
const NO_DISQUALIFICATION_TEXT = "공고의 지원 불가 사항에 해당하지 않음을 확인합니다.";

// 한 항목의 전문 텍스트(제목 + 불릿) — 스냅샷 보존용.
function consentItemFullText(item: ConsentBoxItem): string {
  return [item.title, ...item.bullets.map((b) => `· ${b}`)].join("\n");
}

// { privacy, criminal_check, truth } → 전문 문자열 맵(스냅샷에 그대로 저장).
const CONSENT_TEXTS_MAP: Record<ConsentKey, string> = CONSENT_ITEMS.reduce(
  (acc, item) => {
    acc[item.key] = consentItemFullText(item);
    return acc;
  },
  {} as Record<ConsentKey, string>
);

export default function ApplyForm({
  posting,
  initialApplicant,
  initialApplication,
  kakaoNickname,
  viewOnly = false,
  hasPrevious = false,
  previous = null,
}: {
  posting: ApplyPosting;
  initialApplicant: RecruitmentApplicant | null;
  initialApplication: RecruitmentApplication | null;
  kakaoNickname: string;
  // 접수 마감 후 열람 모드 — 안내 문구만 달라집니다.
  //   (수정 차단은 alreadySubmitted 로 이미 걸리고, 서버 액션도 마감이면 거부합니다)
  viewOnly?: boolean;
  // 다른 공고에 낸 지원서가 있음 — [이전 지원서 불러오기] 노출.
  hasPrevious?: boolean;
  // 불러오기 원본(다른 공고에 낸 지원서) — 확인창 문구용.
  previous?: { postingTitle: string; submittedAt: string | null } | null;
}) {
  // 이미 제출 완료된 지원서면 폼 자체를 비활성화하고 안내만 노출.
  const alreadySubmitted =
    !!initialApplication && initialApplication.status !== "draft";
  // 제출 후 수정 — 마감 전 + 아직 심사 전(접수완료)일 때만. 수정 중이면 폼을 다시 엽니다.
  const editing = alreadySubmitted && !viewOnly && initialApplication?.editing === true;

  const [tab, setTab] = useState<ApplyTabKey>("basic");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  // 확인 창(브라우저 기본 confirm 대신) — 화면 맨 아래에 {confirmDialog}.
  const [confirmDialog, ask] = useConfirm();

  // 식별자 — 첫 임시저장 이후 확보됨.
  const [applicantId, setApplicantId] = useState<string | null>(
    initialApplicant?.id ?? null
  );

  // 기본정보 — 신규 지원자는 카카오 닉네임을 이름 기본값으로 사용.
  const [email, setEmail] = useState(initialApplicant?.email ?? "");
  const [name, setName] = useState(
    initialApplicant?.name ?? kakaoNickname ?? ""
  );
  const [birthDate, setBirthDate] = useState(initialApplicant?.birth_date ?? "");
  const [gender, setGender] = useState<"M" | "F" | "">(
    initialApplicant?.gender ?? ""
  );
  const [address, setAddress] = useState(initialApplicant?.address ?? "");
  const [phone, setPhone] = useState(initialApplicant?.phone ?? "");

  // jsonb 배열
  const [education, setEducation] = useState<EmployeeEducation[]>(() =>
    normalizeEducationList(initialApplicant?.education ?? [])
  );
  const [licenses, setLicenses] = useState<EmployeeLicense[]>(() =>
    normalizeLicenseList(initialApplicant?.licenses ?? [])
  );
  const [careers, setCareers] = useState<EmployeeCareer[]>(() =>
    normalizeCareerList(initialApplicant?.career ?? [])
  );
  const [awards, setAwards] = useState<EmployeeAward[]>(() =>
    normalizeAwardList(initialApplicant?.awards ?? [])
  );
  const [trainings, setTrainings] = useState<EmployeeTraining[]>(() =>
    normalizeTrainingList(initialApplicant?.trainings ?? [])
  );

  // 자기소개서
  const [motivation, setMotivation] = useState(
    initialApplicant?.motivation ?? ""
  );
  const [selfDev, setSelfDev] = useState(
    initialApplicant?.self_development ?? ""
  );
  const [careerSummary, setCareerSummary] = useState(
    initialApplicant?.career_summary ?? ""
  );
  const [philosophy, setPhilosophy] = useState(
    initialApplicant?.philosophy ?? ""
  );

  // 동의
  const [agreedPrivacy, setAgreedPrivacy] = useState(
    initialApplicant?.agreed_privacy === true
  );
  const [agreedCriminal, setAgreedCriminal] = useState(
    initialApplicant?.agreed_criminal_check === true
  );
  const [agreedTruth, setAgreedTruth] = useState(
    initialApplicant?.agreed_truth === true
  );
  // 지원 불가 사항 미해당 확인 — 이 공고에 '지원 불가'가 적혀 있을 때만 필수.
  const disqualificationLines = (posting.disqualifications ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const hasDisqualifications = disqualificationLines.length > 0;
  const [agreedNoDisq, setAgreedNoDisq] = useState(
    initialApplicant?.agreed_no_disqualification === true
  );
  const noDisqOk = !hasDisqualifications || agreedNoDisq;
  const disqualificationItem: ConsentBoxItem = {
    key: "no_disqualification",
    title: "[필수] 지원 불가 사항 확인",
    bullets: [...disqualificationLines, NO_DISQUALIFICATION_TEXT],
  };

  // 서명 — "직접 서명"(손글씨 dataURL) 또는 "이름 입력"(타이핑) 자유 선택.
  //   초안 재방문 시 저장된 방식/값으로 복원합니다.
  const [signatureType, setSignatureType] = useState<"drawn" | "typed">(
    initialApplicant?.consent_signature_type === "typed" ? "typed" : "drawn"
  );
  const [drawnSig, setDrawnSig] = useState<string | null>(
    initialApplicant?.consent_signature_type === "drawn"
      ? (initialApplicant?.consent_signature ?? null)
      : null
  );
  const [typedSig, setTypedSig] = useState<string>(
    initialApplicant?.consent_signature_type === "typed"
      ? (initialApplicant?.consent_signature ?? "")
      : ""
  );

  // 실제 저장될 서명 값 — 손글씨는 dataURL, 타이핑은 이름. 비어있으면 null.
  const consentSignature =
    signatureType === "drawn"
      ? drawnSig
      : typedSig.trim().length > 0
        ? typedSig.trim()
        : null;
  const signatureValid = !!consentSignature;

  // 사진 (Private 버킷 → 1시간 임시 URL)
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [photoBusy, photoTransition] = useTransition();

  // 첨부서류 path 상태 — key: storagePath
  const [docPaths, setDocPaths] = useState<Record<string, string>>(
    () => ({ ...(initialApplicant?.documents ?? {}) })
  );
  const [docError, setDocError] = useState<string | null>(null);
  const [docBusyKey, setDocBusyKey] = useState<string | null>(null);

  // 내가 올린 파일 [보기]/[내려받기] — 첨부 단계에 들어올 때·올리거나 지울 때마다 서버에서 다시 받음.
  //   수정 중이면 '마지막 제출본'과 '수정 중' 파일을 나눠 보여 줍니다.
  const [myFiles, setMyFiles] = useState<MyApplicationFile[]>([]);
  useEffect(() => {
    if (tab !== "documents" || !applicantId) return;
    let alive = true;
    listMyApplicationFiles(posting.slug)
      .then((list) => {
        if (alive) setMyFiles(list);
      })
      .catch(() => {
        /* 목록을 못 받아도 올리기·지우기는 그대로 */
      });
    return () => {
      alive = false;
    };
  }, [tab, applicantId, posting.slug, docPaths, photoUrl]);

  // 사진 임시 URL 발급 — applicant 로드 시 1회. 실패해도 페이지는 살아남게 catch.
  //   path 가 없으면 그냥 종료 — photoUrl 초기값이 이미 null 이므로 동기 setState
  //   (연쇄 렌더 유발)는 불필요합니다.
  useEffect(() => {
    let alive = true;
    const path = initialApplicant?.photo_url ?? null;
    if (!path) return;
    signApplicantStoragePath(path)
      .then((url) => {
        if (alive) setPhotoUrl(url);
      })
      .catch(() => {
        if (alive) setPhotoUrl(null);
      });
    return () => {
      alive = false;
    };
  }, [initialApplicant?.photo_url]);

  // 폼 → FormData 변환 — 모든 저장/제출 경로에서 공통.
  function buildFormData(): FormData {
    const fd = new FormData();
    if (applicantId) fd.set("applicant_id", applicantId);
    fd.set("email", email);
    fd.set("name", name);
    fd.set("birth_date", birthDate);
    if (gender) fd.set("gender", gender);
    fd.set("address", address);
    fd.set("phone", phone);
    fd.set("education", JSON.stringify(education));
    fd.set("licenses", JSON.stringify(licenses));
    fd.set("career", JSON.stringify(careers));
    fd.set("awards", JSON.stringify(awards));
    fd.set("trainings", JSON.stringify(trainings));
    fd.set("motivation", motivation);
    fd.set("self_development", selfDev);
    fd.set("career_summary", careerSummary);
    fd.set("philosophy", philosophy);
    if (agreedPrivacy) fd.set("agreed_privacy", "on");
    if (agreedCriminal) fd.set("agreed_criminal_check", "on");
    if (agreedTruth) fd.set("agreed_truth", "on");
    if (hasDisqualifications && agreedNoDisq) fd.set("agreed_no_disqualification", "on");
    // 동의 서명 + 스냅샷 — 서명이 있을 때만 본문 전송(빈 dataURL/이름 방지).
    fd.set("consent_signature_type", signatureType);
    if (consentSignature) fd.set("consent_signature", consentSignature);
    fd.set("consent_snapshot", JSON.stringify(buildConsentSnapshot()));
    return fd;
  }

  // 제출 시점의 동의 상태를 통째로 보존하는 스냅샷.
  //   kakao_id 는 클라이언트가 모르므로 서버(buildApplicantRow)에서 채웁니다.
  function buildConsentSnapshot() {
    return {
      agreed: {
        privacy: agreedPrivacy,
        criminal_check: agreedCriminal,
        truth: agreedTruth,
        // 공고에 지원 불가가 없으면 null(확인 대상 아님).
        no_disqualification: hasDisqualifications ? agreedNoDisq : null,
      },
      consent_texts: hasDisqualifications
        ? { ...CONSENT_TEXTS_MAP, no_disqualification: consentItemFullText(disqualificationItem) }
        : CONSENT_TEXTS_MAP,
      applicant: {
        name,
        birth_date: birthDate,
        phone,
        email,
        kakao_id: null,
      },
      signature_type: signatureType,
      submitted_at: new Date().toISOString(),
      posting_slug: posting.slug,
    };
  }

  function handleSaveDraft() {
    if (readOnly) return;
    setError(null);
    setOk(null);
    startTransition(async () => {
      try {
        const key = contentKey;
        const res = await saveApplicationDraft(posting.slug, buildFormData());
        if (res.ok) {
          setApplicantId(res.applicantId);
          setSavedKey(key);
          const t = Date.now();
          setLastSavedAt(t);
          setAutoError(null);
          setOk(null);
          setSaveCardKey(key);
        } else {
          setError(res.message);
        }
      } catch (e) {
        setError(
          e instanceof Error
            ? `저장 실패: ${e.message}`
            : "임시저장 중 알 수 없는 오류가 발생했습니다."
        );
      }
    });
  }

  async function handleSubmit() {
    if (readOnly) return;
    if (!agreedPrivacy || !agreedCriminal || !agreedTruth || !noDisqOk) {
      setError("모든 동의 항목에 체크해주세요.");
      return;
    }
    if (!signatureValid) {
      setError("서명(직접 서명 또는 이름 입력)을 완료해주세요.");
      return;
    }
    const phoneLast4 = phone.replace(/\D/g, "").slice(-4);
    const go = editing
      ? await ask({
          title: "고친 지원서로 다시 낼까요?",
          body: "이전 제출본은 기록으로 남고, 심사는 다시 낸 지원서로 해요.",
          confirmLabel: "다시 제출하기",
          cancelLabel: "더 고칠게요",
        })
      : await ask({
          title: "지원서를 낼까요?",
          body: (
            <>
              <dl className="flex flex-col gap-2 rounded-2xl bg-[#F9FAFB] p-4 text-[15px]">
                {[
                  ["공고", posting.title],
                  ["이름", name.trim() || "-"],
                  ["연락처", phoneLast4 ? `끝 4자리 ${phoneLast4}` : "-"],
                  ["첨부", `${Object.keys(docPaths).length}개`],
                ].map(([k, v]) => (
                  <div key={k} className="flex items-start justify-between gap-4">
                    <dt className="shrink-0 text-[#6B7684]">{k}</dt>
                    <dd className="min-w-0 break-keep text-right font-medium text-[#191F28]">{v}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-3">마감({kstMonthDayHour(posting.application_end)}) 전까지는 고쳐서 다시 낼 수 있어요.</p>
            </>
          ),
          confirmLabel: "제출하기",
          cancelLabel: "다시 볼게요",
        });
    if (!go) return;
    setError(null);
    setOk(null);
    startTransition(async () => {
      try {
        // 제출 중에는 자동 저장을 멈춤 — 제출 뒤 늦게 도착한 자동 저장이 '수정 중'을 만들지 않게.
        submittingRef.current = true;
        // 이미 나가 있던 자동 저장이 끝난 뒤에 제출(순서가 뒤바뀌지 않게).
        while (savingRef.current) await new Promise((r) => setTimeout(r, 100));
        const res = await submitApplication(posting.slug, buildFormData());
        if (!res.ok) submittingRef.current = false;
        if (res.ok) {
          setApplicantId(res.applicantId);
          // 제출 완료 → 내 지원서 화면으로.
          allowLeaveRef.current = true;
          if (typeof window !== "undefined")
            window.location.href = `/recruitment/${posting.slug}/my?submitted=${editing ? "re" : "1"}`;
        } else {
          setError(res.message);
        }
      } catch (e) {
        submittingRef.current = false;
        setError(
          e instanceof Error
            ? `제출 실패: ${e.message}`
            : "제출 중 알 수 없는 오류가 발생했습니다."
        );
      }
    });
  }

  // 사진 / 첨부 파일 크기는 8~16MB 가능 — Server Action 본문 한도(20MB)는
  // next.config.ts 에서 설정. 그래도 네트워크 끊김 등으로 throw 가 올라올 수 있어
  // 모든 호출을 try/catch 로 감쌉니다.
  function handlePhotoUpload(file: File) {
    if (!applicantId) {
      setPhotoError("먼저 기본정보를 입력하고 임시저장을 눌러주세요.");
      return;
    }
    // 클라이언트 단 사전 검증 — Server Action 한도(20MB) 안쪽 + 비즈니스 한도(8MB).
    if (file.size > 8 * 1024 * 1024) {
      setPhotoError("사진 용량은 8MB 이하여야 합니다.");
      return;
    }
    setPhotoError(null);
    photoTransition(async () => {
      try {
        const fd = new FormData();
        fd.set("slug", posting.slug);
        fd.set("applicant_id", applicantId);
        fd.set("photo", file);
        const res = await uploadApplicantPhoto(fd);
        if (res.ok) setPhotoUrl(res.photoUrl);
        else setPhotoError(res.message);
      } catch (e) {
        setPhotoError(
          e instanceof Error
            ? `업로드 실패: ${e.message}`
            : "사진 업로드 중 알 수 없는 오류가 발생했습니다."
        );
      }
    });
  }

  async function handlePhotoDelete() {
    if (!applicantId) return;
    const go = await ask({
      title: "증명사진을 지울까요?",
      body: "지운 뒤에는 새 사진을 다시 올려 주세요.",
      confirmLabel: "지우기",
      cancelLabel: "그대로 두기",
      danger: true,
    });
    if (!go) return;
    setPhotoError(null);
    photoTransition(async () => {
      try {
        const res = await deleteApplicantPhoto(posting.slug, applicantId);
        if (res.ok) setPhotoUrl(null);
        else setPhotoError(res.message);
      } catch (e) {
        setPhotoError(
          e instanceof Error
            ? `삭제 실패: ${e.message}`
            : "사진 삭제 중 오류가 발생했습니다."
        );
      }
    });
  }

  function handleDocUpload(docKey: string, file: File) {
    if (!applicantId) {
      setDocError("먼저 기본정보를 입력하고 임시저장을 눌러주세요.");
      return;
    }
    if (file.size > 16 * 1024 * 1024) {
      setDocError("파일 용량은 16MB 이하여야 합니다.");
      return;
    }
    setDocError(null);
    setDocBusyKey(docKey);
    const fd = new FormData();
    fd.set("slug", posting.slug);
    fd.set("applicant_id", applicantId);
    fd.set("doc_key", docKey);
    fd.set("file", file);
    uploadApplicantDocument(fd)
      .then((res) => {
        if (res.ok) {
          // 표시는 "업로드됨" 으로만 하므로 sentinel 값(빈 문자열 아님)만 저장.
          // 실제 경로는 서버가 documents jsonb 에 보관하고 있고, 제출 시 검증됩니다.
          setDocPaths((prev) => ({ ...prev, [docKey]: "uploaded" }));
        } else {
          setDocError(res.message);
        }
      })
      .catch((e: unknown) => {
        setDocError(
          e instanceof Error
            ? `업로드 실패: ${e.message}`
            : "파일 업로드 중 알 수 없는 오류가 발생했습니다."
        );
      })
      .finally(() => setDocBusyKey(null));
  }

  async function handleDocDelete(docKey: string) {
    if (!applicantId) return;
    const label = posting.required_documents.find((d) => d.key === docKey)?.label ?? "첨부 파일";
    const go = await ask({
      title: `${label} 파일을 지울까요?`,
      body: "지운 뒤에는 파일을 다시 올려 주세요.",
      confirmLabel: "지우기",
      cancelLabel: "그대로 두기",
      danger: true,
    });
    if (!go) return;
    setDocError(null);
    setDocBusyKey(docKey);
    deleteApplicantDocument(posting.slug, applicantId, docKey)
      .then((res) => {
        if (res.ok) {
          setDocPaths((prev) => {
            const next = { ...prev };
            delete next[docKey];
            return next;
          });
        } else {
          setDocError(res.message);
        }
      })
      .catch((e: unknown) => {
        setDocError(
          e instanceof Error
            ? `삭제 실패: ${e.message}`
            : "파일 삭제 중 오류가 발생했습니다."
        );
      })
      .finally(() => setDocBusyKey(null));
  }

  function goNextTab() {
    const idx = TAB_ORDER.indexOf(tab);
    if (idx >= 0 && idx < TAB_ORDER.length - 1) changeTab(TAB_ORDER[idx + 1]);
  }

  function goPrevTab() {
    const idx = TAB_ORDER.indexOf(tab);
    if (idx > 0) changeTab(TAB_ORDER[idx - 1]);
  }

  const readOnly = alreadySubmitted && !editing;

  // ===================================================================
  // 중간 저장(2026-12) — 작성 중·수정 중 모두.
  //   · 입력 내용이 바뀌었으면 30초마다, 탭을 옮길 때, 화면을 내릴 때(휴대폰 홈 버튼 등) 자동 저장.
  //   · 저장 안 된 내용이 있으면 창 닫기·새로 고침·다른 주소로 가는 링크에서 경고.
  //   · 처음 들어오면(이 공고 지원서가 아직 없으면) 바로 한 번 저장해 사진·서류를 곧장 올릴 수 있게.
  //   · [임시저장] 버튼은 그대로.
  // ===================================================================
  const contentKey = JSON.stringify([
    email, name, birthDate, gender, address, phone,
    education, licenses, careers, awards, trainings,
    motivation, selfDev, careerSummary, philosophy,
    agreedPrivacy, agreedCriminal, agreedTruth, agreedNoDisq,
    signatureType, consentSignature,
  ]);
  const [savedKey, setSavedKey] = useState(contentKey);
  const dirty = !readOnly && contentKey !== savedKey;
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [autoError, setAutoError] = useState<string | null>(null);
  const [autoSaving, setAutoSaving] = useState(false);
  // 저장 안내 카드 — 이 내용(contentKey)으로 저장된 뒤 아직 안 고쳤을 때만 보임.
  //   처음 들어와 지원서 행만 만드는 저장(quiet)은 카드를 띄우지 않습니다.
  const [saveCardKey, setSaveCardKey] = useState<string | null>(null);
  const savingRef = useRef(false);
  // 제출 중(자동 저장 멈춤) · 우리가 새로 고침할 때(떠남 경고 안 띄움).
  const submittingRef = useRef(false);
  const allowLeaveRef = useRef(false);

  async function autoSave(force = false, quiet = false): Promise<boolean> {
    if (readOnly || savingRef.current || submittingRef.current) return false;
    if (!force && contentKey === savedKey) return true;
    savingRef.current = true;
    setAutoSaving(true);
    const key = contentKey;
    try {
      const res = await saveApplicationDraft(posting.slug, buildFormData());
      if (res.ok) {
        setApplicantId(res.applicantId);
        setSavedKey(key);
        const t = Date.now();
        setLastSavedAt(t);
        setAutoError(null);
        if (!quiet) setSaveCardKey(key);
        return true;
      }
      setAutoError(res.message);
      return false;
    } catch (e) {
      setAutoError(e instanceof Error ? e.message : "자동 저장에 실패했습니다.");
      return false;
    } finally {
      savingRef.current = false;
      setAutoSaving(false);
    }
  }
  // 상단 상태 바 — 저장 직후 몇 초간 "✓ 방금 저장됨", 그다음 평소 문구.
  const [justSaved, setJustSaved] = useState(false);
  useEffect(() => {
    if (!lastSavedAt) return;
    const t0 = setTimeout(() => setJustSaved(true), 0);
    const t1 = setTimeout(() => setJustSaved(false), 3000);
    return () => {
      clearTimeout(t0);
      clearTimeout(t1);
    };
  }, [lastSavedAt]);

  // [저장하고 나가기]·뒤로 — 저장(바뀐 게 있으면)한 뒤 공고로. 저장에 실패하면 나가지 않고 빨간 안내.
  const [leaving, setLeaving] = useState(false);
  async function saveAndLeave() {
    const dest = `/recruitment/${posting.slug}?saved=1`;
    if (readOnly) {
      window.location.href = `/recruitment/${posting.slug}`;
      return;
    }
    setLeaving(true);
    // 이미 나가 있던 자동 저장이 끝나기를 기다림.
    while (savingRef.current) await new Promise((r) => setTimeout(r, 100));
    const ok = await autoSaveRef.current();
    if (!ok) {
      setLeaving(false);
      return;
    }
    allowLeaveRef.current = true;
    window.location.href = dest;
  }

  // [로그아웃] — 저장(바뀐 게 있으면)한 뒤에만. 실패하면 로그아웃하지 않음.
  async function saveBeforeLogout(): Promise<boolean> {
    if (readOnly) return true;
    while (savingRef.current) await new Promise((r) => setTimeout(r, 100));
    const ok = await autoSaveRef.current();
    if (ok) allowLeaveRef.current = true;
    return ok;
  }

  // 처음 들어왔을 때 한 번만 안내 카드 — 닫으면 이 공고에서는 다시 안 뜸(브라우저 저장).
  const introKey = `apply-intro-seen:${posting.slug}`;
  const [showIntro, setShowIntro] = useState(false);
  useEffect(() => {
    if (readOnly) return;
    let seen = false;
    try {
      seen = localStorage.getItem(introKey) === "1";
    } catch {
      // 브라우저 저장을 못 쓰면 매번 보여도 괜찮음(안내일 뿐).
    }
    if (seen) return;
    const t = setTimeout(() => setShowIntro(true), 0);
    return () => clearTimeout(t);
  }, [readOnly, introKey]);
  function closeIntro() {
    setShowIntro(false);
    try {
      localStorage.setItem(introKey, "1");
    } catch {
      /* noop */
    }
  }

  // setInterval·이벤트 안에서 최신 autoSave 를 부르기 위한 참조.
  const autoSaveRef = useRef(autoSave);
  useEffect(() => {
    autoSaveRef.current = autoSave;
  });
  const dirtyRef = useRef(dirty);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);

  function changeTab(next: ApplyTabKey) {
    setTab(next);
    if (typeof window !== "undefined") window.scrollTo({ top: 0 });
    void autoSaveRef.current();
  }

  // 30초마다(바뀐 내용이 있을 때만) 자동 저장.
  useEffect(() => {
    if (readOnly) return;
    const t = window.setInterval(() => {
      void autoSaveRef.current();
    }, 30_000);
    return () => window.clearInterval(t);
  }, [readOnly]);

  // 처음 들어왔을 때 이 공고 지원서가 없으면 바로 만듦(사진·서류 즉시 업로드).
  const createdOnce = useRef(false);
  useEffect(() => {
    if (readOnly || initialApplication || createdOnce.current) return;
    createdOnce.current = true;
    void autoSaveRef.current(true, true);
  }, [readOnly, initialApplication]);

  // 화면을 내릴 때 저장 + 저장 안 된 채 나가면 경고.
  useEffect(() => {
    if (readOnly) return;
    const onHide = () => {
      if (document.visibilityState === "hidden") void autoSaveRef.current();
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!dirtyRef.current || allowLeaveRef.current) return;
      e.preventDefault();
      e.returnValue = "";
    };
    // 앱 안 링크(공고로 돌아가기 등)는 beforeunload 가 안 뜨므로 직접 확인.
    const onClick = (e: MouseEvent) => {
      if (!dirtyRef.current || e.defaultPrevented || e.button !== 0) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as HTMLElement | null)?.closest?.("a");
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      const href = a.getAttribute("href") ?? "";
      if (!href || href.startsWith("#") || href.endsWith("/apply/pdf")) return;
      // 확인 창은 기다려야 하므로 일단 이동을 막고, [떠나기]를 누르면 그때 이동.
      e.preventDefault();
      e.stopPropagation();
      const dest = a.href;
      void ask({
        title: "저장하지 않은 내용이 있어요",
        body: "지금 떠나면 마지막 저장 뒤에 쓴 내용이 사라질 수 있어요.",
        confirmLabel: "떠나기",
        cancelLabel: "계속 쓰기",
        danger: true,
      }).then((leave) => {
        if (!leave) return;
        allowLeaveRef.current = true;
        window.location.href = dest;
      });
    };
    // 브라우저 뒤로 가기(앱 안 이동)는 막을 수 없어 곧바로 저장합니다.
    const onPop = () => {
      if (dirtyRef.current) void autoSaveRef.current();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    window.addEventListener("popstate", onPop);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("popstate", onPop);
    };
  }, [readOnly, ask]);


  // [수정하기] / [수정 취소] / [이전 지원서 불러오기] — 서버에서 상태를 바꾼 뒤 새로 불러옵니다.
  // [이전 지원서 불러오기] — 2026-12 긴급 수정: 비어 있는 칸만 채우고, 되돌릴 수 있게.
  //   1) 지금 고친 내용을 먼저 저장(서버가 '지금 지원서'를 정확히 알아야 빈 칸을 가림)
  //   2) 자동 저장을 멈춘 채 불러오기(새로 고침 전에 옛 화면 값이 채운 칸을 덮지 않게)
  //   3) 채운 칸 수·되돌리기 표를 브라우저에 잠깐 적어 두고 새로 고침 → 위에 띠로 안내
  const previousLabel = previous
    ? `${previous.postingTitle || "다른"} 공고에 낸 지원서${previous.submittedAt ? `(${kstMonthDay(previous.submittedAt)})` : ""}`
    : "다른 공고에 낸 지원서";

  const fillNoticeKey = `apply-prev-fill:${posting.slug}`;
  const [fillNotice, setFillNotice] = useState<{ n: number; snap: string } | null>(null);
  useEffect(() => {
    let raw: string | null = null;
    try {
      raw = sessionStorage.getItem(fillNoticeKey);
    } catch {
      /* 브라우저 저장을 못 쓰면 띠를 안 보여 줄 뿐 */
    }
    if (!raw) return;
    try {
      const v = JSON.parse(raw) as { n?: unknown; snap?: unknown };
      if (typeof v.n === "number" && typeof v.snap === "string") {
        const notice = { n: v.n, snap: v.snap };
        const t = setTimeout(() => setFillNotice(notice), 0);
        return () => clearTimeout(t);
      }
    } catch {
      /* 깨진 값은 무시 */
    }
  }, [fillNoticeKey]);
  function clearFillNotice() {
    setFillNotice(null);
    try {
      sessionStorage.removeItem(fillNoticeKey);
    } catch {
      /* noop */
    }
  }
  async function fillFromPrevious() {
    const go = await ask({
      title: "이전 지원서로 빈 칸을 채울까요?",
      body: `${previousLabel}에서 비어 있는 칸만 채워요. 이미 쓴 내용은 그대로예요.`,
      confirmLabel: "채우기",
      cancelLabel: "취소",
    });
    if (!go) return;
    setError(null);
    setOk(null);
    startTransition(async () => {
      try {
        while (savingRef.current) await new Promise((r) => setTimeout(r, 100));
        if (!readOnly && !(await autoSaveRef.current(false, true))) {
          setError("지금 쓴 내용을 먼저 저장하지 못해 불러오기를 멈췄어요. 잠시 뒤 다시 눌러 주세요.");
          return;
        }
        submittingRef.current = true;
        const res = await loadPreviousApplication(posting.slug);
        if (!res.ok) {
          submittingRef.current = false;
          setError(res.message);
          return;
        }
        if (res.filled === 0 || !res.snapshotId) {
          submittingRef.current = false;
          setOk("비어 있는 칸이 없어서 채운 내용이 없어요. 쓰던 내용은 그대로예요.");
          return;
        }
        try {
          sessionStorage.setItem(fillNoticeKey, JSON.stringify({ n: res.filled, snap: res.snapshotId }));
        } catch {
          /* noop */
        }
        allowLeaveRef.current = true;
        window.location.reload();
      } catch (e) {
        submittingRef.current = false;
        setError(e instanceof Error ? e.message : "이전 지원서를 불러오지 못했습니다.");
      }
    });
  }
  async function undoFill() {
    if (!fillNotice) return;
    const go = await ask({
      title: "불러오기 전으로 되돌릴까요?",
      body: "불러온 뒤에 고친 내용도 함께 되돌아가요. 올린 파일은 지우지 않아요.",
      confirmLabel: "되돌리기",
      cancelLabel: "그대로 두기",
    });
    if (!go) return;
    const snap = fillNotice.snap;
    setError(null);
    startTransition(async () => {
      try {
        submittingRef.current = true;
        const res = await undoLoadPreviousApplication(posting.slug, snap);
        if (!res.ok) {
          submittingRef.current = false;
          setError(res.message);
          return;
        }
        clearFillNotice();
        allowLeaveRef.current = true;
        window.location.reload();
      } catch (e) {
        submittingRef.current = false;
        setError(e instanceof Error ? e.message : "되돌리지 못했습니다.");
      }
    });
  }
  async function runAndReload(
    action: () => Promise<{ ok: true } | { ok: false; message: string }>,
    confirmOpts?: Parameters<typeof ask>[0],
    goTo?: string
  ) {
    if (confirmOpts && !(await ask(confirmOpts))) return;
    setError(null);
    setOk(null);
    startTransition(async () => {
      try {
        const res = await action();
        if (res.ok) {
          allowLeaveRef.current = true;
          if (goTo) window.location.href = goTo;
          else window.location.reload();
        }
        else setError(res.message);
      } catch (e) {
        setError(e instanceof Error ? e.message : "처리 중 오류가 발생했습니다.");
      }
    });
  }

  // 동의 항목 key → 체크 상태/세터 바인딩(CONSENT_ITEMS 순서대로 렌더).
  const consentChecks: Record<
    ConsentKey,
    { checked: boolean; onChange: (next: boolean) => void }
  > = {
    privacy: { checked: agreedPrivacy, onChange: setAgreedPrivacy },
    criminal_check: { checked: agreedCriminal, onChange: setAgreedCriminal },
    truth: { checked: agreedTruth, onChange: setAgreedTruth },
  };

  // 첨부서류 — 필수 항목 누락 체크(제출 탭 표시용)
  const missingRequiredDocs = posting.required_documents.filter(
    (d) => d.required && !docPaths[d.key]
  );

  // 단계 위치·화면 위 링크.
  const stepIndex = TAB_ORDER.indexOf(tab);
  const isLast = stepIndex === TAB_ORDER.length - 1;
  const meta = STEP_META[tab];
  const myHref = `/recruitment/${posting.slug}/my`;
  // 읽기 전용(제출본 보기)이면 '내 지원서'로, 쓰는 중이면 공고로.
  const backHref = readOnly ? myHref : `/recruitment/${posting.slug}`;
  const submitDisabled =
    pending ||
    !agreedPrivacy ||
    !agreedCriminal ||
    !agreedTruth ||
    !noDisqOk ||
    !signatureValid ||
    missingRequiredDocs.length > 0;

  // 오른쪽 위 저장 상태.
  // 지원서 화면 상단에 늘 보이는 한 줄 상태 바(휴대폰: 진행 막대 아래, PC: 오른쪽 맨 위).
  const statusBar = readOnly ? null : (
    <div
      aria-live="polite"
      className={`flex min-h-10 items-center gap-1.5 rounded-xl px-3 py-2 text-[13px] font-medium ${
        autoError ? "bg-[#FFF2F2] text-[#D22030]" : "bg-[#F9FAFB] text-[#4E5968]"
      }`}
    >
      {autoError ? (
        <>
          <Icon name="alert" size={14} />
          <span>저장하지 못했어요</span>
          <button
            type="button"
            onClick={() => void autoSaveRef.current(true)}
            className="ml-1 font-bold underline underline-offset-4"
          >
            다시 시도
          </button>
        </>
      ) : autoSaving ? (
        <span>저장 중…</span>
      ) : justSaved ? (
        <>
          <Icon name="check" size={14} strokeWidth={2.5} className="text-[#12A150]" />
          <span className="text-[#12A150]">방금 저장됨</span>
        </>
      ) : (
        <>
          <Icon name="check" size={14} strokeWidth={2.5} className="shrink-0 text-[#12A150]" />
          <span>
            {editing
              ? "자동 저장 중 · [다시 제출하기] 전까지 심사에는 이전 제출본이 쓰여요"
              : "자동 저장 중 · 지금 나가도 그대로 남아요"}
          </span>
        </>
      )}
    </div>
  );

  const saveAndLeaveBtnCls =
    "inline-flex h-10 items-center justify-center rounded-xl border border-[#D1D6DB] bg-white px-3 text-sm font-bold text-[#333D4B] disabled:opacity-60";

  // PC 단계 목록의 '다 쓴 단계' 체크 — 필수 칸이 채워졌거나, 선택 단계(자격·경력·수상·교육)는 한 줄 이상.
  // 칸 오류 — 이메일 형식(서버도 검사)·휴대폰 형식(문자 안내용, 제출은 막지 않음).
  const emailInvalid = !!email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const phoneInvalid = !!phone.trim() && !/^01[0-9]{8,9}$/.test(phone.replace(/\D/g, ""));
  const hasRequiredDocs = posting.required_documents.some((d) => d.required);

  const stepDone: Record<ApplyTabKey, boolean> = {
    basic: !!(name.trim() && phone.trim() && email.trim() && !emailInvalid && birthDate),
    education: education.length > 0,
    license: licenses.length > 0,
    career: careers.length > 0,
    award: awards.length > 0,
    training: trainings.length > 0,
    statement: !!(motivation.trim() && selfDev.trim() && careerSummary.trim()),
    documents: hasRequiredDocs ? missingRequiredDocs.length === 0 : Object.keys(docPaths).length > 0,
    agree: agreedPrivacy && agreedCriminal && agreedTruth && noDisqOk && signatureValid,
  };
  // 꼭 채워야 하는 단계 — 서버가 제출 때 확인하는 것(인적사항·필수 첨부·동의·서명). 나머지는 '선택'.
  const requiredStep = (k: ApplyTabKey) =>
    k === "basic" || k === "agree" || (k === "documents" && hasRequiredDocs);
  const requiredLeft = TAB_ORDER.filter((k) => requiredStep(k) && !stepDone[k]);
  const optionalLeft = TAB_ORDER.filter((k) => !requiredStep(k) && !stepDone[k]);
  const circled = (k: ApplyTabKey) => "①②③④⑤⑥⑦⑧⑨"[TAB_ORDER.indexOf(k)] ?? "";
  const stepNames = (ks: ApplyTabKey[]) => ks.map((k) => `${circled(k)} ${STEP_META[k].label}`).join(" ");

  // 제출 전 점검 — 빠진 것을 누르면 그 단계(같은 단계면 그 칸)로.
  const consentsOk = agreedPrivacy && agreedCriminal && agreedTruth && noDisqOk;
  const checklist: { label: string; ok: boolean; step: ApplyTabKey; anchor?: string }[] = [
    { label: "이름", ok: !!name.trim(), step: "basic" },
    { label: "연락처", ok: !!phone.trim(), step: "basic" },
    { label: "이메일", ok: !!email.trim() && !emailInvalid, step: "basic" },
    { label: "생년월일", ok: !!birthDate, step: "basic" },
    ...(hasRequiredDocs
      ? [{ label: "필수 첨부서류", ok: missingRequiredDocs.length === 0, step: "documents" as ApplyTabKey }]
      : []),
    { label: "동의", ok: consentsOk, step: "agree", anchor: "apply-consents" },
    { label: "서명", ok: signatureValid, step: "agree", anchor: "apply-signature" },
  ];
  function goCheck(item: { step: ApplyTabKey; anchor?: string }) {
    if (item.step !== tab) changeTab(item.step);
    else if (item.anchor) document.getElementById(item.anchor)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }
  const showSaveCard = !readOnly && saveCardKey !== null && saveCardKey === contentKey && !autoError;

  // [이전] [다음]/[제출하기] — 휴대폰은 아래 고정 줄, PC 는 입력 칸 바로 아래.
  const navButtons = (
    <>
      <button type="button" onClick={goPrevTab} disabled={stepIndex === 0} className={`${btnSub} shrink-0`}>
        이전
      </button>
      {!isLast ? (
        <button type="button" onClick={goNextTab} className={`${btnMain} flex-1`}>
          다음
        </button>
      ) : readOnly ? (
        <Link href={myHref} className={`${btnMain} flex-1`}>
          내 지원서로
        </Link>
      ) : (
        <button type="button" onClick={() => void handleSubmit()} disabled={submitDisabled} className={`${btnMain} flex-1`}>
          {pending ? "제출하는 중…" : editing ? "다시 제출하기" : "제출하기"}
        </button>
      )}
    </>
  );

  return (
    <ProfileFormSkin.Provider value="applicant">
      <Screen layout="wide">
        <TopBar
          backHref={backHref}
          backLabel={readOnly ? "내 지원서" : "저장하고 공고로"}
          onBack={readOnly ? undefined : () => void saveAndLeave()}
          center={<span className="hidden lg:inline">{posting.title}</span>}
          right={
            <div className="flex items-center gap-1">
              {!readOnly && (
                <button type="button" onClick={() => void saveAndLeave()} disabled={leaving} className={`${saveAndLeaveBtnCls} lg:hidden`}>
                  {leaving ? "저장 중…" : "저장하고 나가기"}
                </button>
              )}
              <AccountMenu slug={posting.slug} name={name || kakaoNickname} beforeLogout={saveBeforeLogout} />
            </div>
          }
        />
        {/* 진행 막대(휴대폰·태블릿) — PC 는 왼쪽 단계 목록 */}
        <div className="mx-6 h-1 rounded-full bg-[#F2F4F6] lg:hidden" aria-hidden="true">
          <div
            className="h-1 rounded-full bg-[#1B64DA] transition-[width] duration-300"
            style={{ width: `${((stepIndex + 1) / TAB_ORDER.length) * 100}%` }}
          />
        </div>
        {statusBar && <div className="mx-6 mt-3 lg:hidden">{statusBar}</div>}
        {!readOnly && (
          <p className={`mx-6 mt-2 text-[13px] font-medium lg:hidden ${requiredLeft.length ? "text-[#D22030]" : "text-[#12A150]"}`}>
            {requiredLeft.length ? `필수 ${requiredLeft.length}개 남음 · ${stepNames(requiredLeft)}` : "필수 항목을 모두 채웠어요"}
          </p>
        )}

        <div className="lg:grid lg:grid-cols-[260px_minmax(0,1fr)] lg:items-start lg:gap-14 lg:pt-6">
        {/* PC 왼쪽 — 단계 목록(현재 파랑, 다 쓴 단계 체크, 누르면 이동) + 자동 저장 상태 */}
        <aside className="hidden lg:sticky lg:top-20 lg:block" aria-label="지원서 단계">
          <ol className="flex flex-col gap-1 rounded-[20px] bg-[#F9FAFB] p-2">
            {APPLY_TABS.map((t, i) => {
              const current = t.key === tab;
              const done = stepDone[t.key];
              return (
                <li key={t.key}>
                  <button
                    type="button"
                    onClick={() => changeTab(t.key)}
                    aria-current={current ? "step" : undefined}
                    className={`flex h-12 w-full items-center gap-3 rounded-[14px] px-3 text-left text-[15px] transition ${
                      current ? "bg-[#E8F1FF] font-bold text-[#1B64DA]" : "font-medium text-[#4E5968] hover:bg-[#F2F4F6]"
                    }`}
                  >
                    <span
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                        current
                          ? "bg-[#1B64DA] text-white"
                          : done
                            ? "bg-[#E7F7EE] text-[#12A150]"
                            : "bg-[#E5E8EB] text-[#6B7684]"
                      }`}
                    >
                      {done && !current ? <Icon name="check" size={14} strokeWidth={3} /> : i + 1}
                    </span>
                    <span className="min-w-0 flex-1">{STEP_META[t.key].label}</span>
                    {!done && !readOnly &&
                      (requiredStep(t.key) ? (
                        <span className="h-2 w-2 shrink-0 rounded-full bg-[#E5484D]" aria-label="필수, 아직 안 씀" />
                      ) : (
                        <span className="shrink-0 text-xs font-medium text-[#8B95A1]">선택</span>
                      ))}
                  </button>
                </li>
              );
            })}
          </ol>
          {!readOnly && (
            <button type="button" onClick={() => void saveAndLeave()} disabled={leaving} className={`${saveAndLeaveBtnCls} mt-3 h-12 w-full`}>
              {leaving ? "저장 중…" : "저장하고 나가기"}
            </button>
          )}
        </aside>

        <div className="min-w-0">
        {statusBar && <div className="hidden lg:mb-6 lg:block">{statusBar}</div>}
        {showIntro && (
          <section className="mx-6 mt-4 rounded-[20px] bg-[#E8F1FF] p-5 lg:mx-0 lg:mt-0 lg:mb-6" aria-label="자동 저장 안내">
            <p className="text-[15px] leading-[1.6] text-[#191F28]">
              쓰는 내용은 <b>자동으로 저장돼요</b>. 언제든 나갔다가 같은 카카오 계정으로 들어오면 이어서 쓸 수 있어요.
            </p>
            <p className="mt-1 text-sm text-[#4E5968]">마감: {kstMonthDayHour(posting.application_end)}</p>
            <p className="mt-1 text-sm text-[#4E5968]">공용 컴퓨터에서는 다 쓴 뒤 로그아웃해 주세요.</p>
            <button
              type="button"
              onClick={closeIntro}
              className="mt-3 inline-flex h-10 items-center rounded-xl bg-[#1B64DA] px-4 text-sm font-bold text-white"
            >
              알겠어요
            </button>
          </section>
        )}
        {/* 이전 지원서 불러오기 직후 — 채운 칸 수 · [되돌리기] */}
        {fillNotice && !readOnly && (
          <div
            className="mx-6 mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#E7F7EE] px-4 py-3 lg:mx-0 lg:mt-0 lg:mb-6"
            role="status"
          >
            <span className="text-sm font-bold text-[#0B7A3B]">이전 지원서에서 {fillNotice.n}개 칸을 채웠어요</span>
            <span className="flex shrink-0 gap-1.5">
              <button
                type="button"
                disabled={pending}
                onClick={() => void undoFill()}
                className="h-9 rounded-lg bg-white px-3 text-sm font-bold text-[#0B7A3B] disabled:opacity-60"
              >
                {pending ? "되돌리는 중…" : "되돌리기"}
              </button>
              <button
                type="button"
                onClick={clearFillNotice}
                aria-label="안내 닫기"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-[#0B7A3B]"
              >
                <Icon name="x" size={16} />
              </button>
            </span>
          </div>
        )}
        {/* 수정 중 띠 */}
        {editing && (
          <div className="mx-6 mt-4 flex items-center justify-between gap-3 rounded-2xl bg-[#FFF3E0] px-4 py-3 lg:mx-0 lg:mt-0 lg:mb-6">
            <span className="text-sm font-bold text-[#8A4B00]">제출한 지원서를 수정하는 중</span>
            <button
              type="button"
              disabled={pending}
              onClick={() =>
                void runAndReload(
                  () => cancelEditApplication(posting.slug),
                  {
                    title: "고치던 내용을 버릴까요?",
                    body: "마지막으로 낸 지원서는 그대로예요.",
                    confirmLabel: "버리기",
                    cancelLabel: "계속 고치기",
                    danger: true,
                  },
                  myHref
                )
              }
              className="h-9 shrink-0 rounded-lg bg-white px-3 text-sm font-bold text-[#8A4B00]"
            >
              수정 취소
            </button>
          </div>
        )}
        {readOnly && (
          <div className="mx-6 mt-4 rounded-2xl bg-[#F2F4F6] px-4 py-3 text-sm text-[#4E5968] lg:mx-0 lg:mt-0 lg:mb-6">
            {viewOnly ? "접수가 마감되어 볼 수만 있어요." : "제출한 지원서예요. 고치려면 내 지원서에서 [수정해서 다시 내기]를 눌러 주세요."}
          </div>
        )}
        {autoError && !readOnly && (
          <p className="mx-6 mt-4 text-[13px] text-[#D22030] lg:mx-0 lg:mt-0 lg:mb-6" role="alert">
            저장하지 못한 이유: {autoError}
          </p>
        )}

        <div className="flex flex-col gap-7 px-6 pt-7 lg:px-0 lg:pt-0">
          <div className="flex flex-col gap-2">
            <span className="text-sm font-bold text-[#1B64DA]">
              {stepIndex + 1} / {TAB_ORDER.length} · {meta.label}
            </span>
            <h1 className="whitespace-pre-line text-2xl font-extrabold leading-[1.4] tracking-[-0.5px]">
              {tab === "agree" && editing ? "확인하고\n다시 내 주세요" : meta.title}
            </h1>
            {meta.desc && <p className="text-[15px] leading-[1.6] text-[#6B7684]">{meta.desc}</p>}
          </div>

          {/* 1) 인적사항 */}
          {tab === "basic" && (
            <div className="flex flex-col gap-5">
              {!alreadySubmitted && hasPrevious && (
                <div className="rounded-[20px] bg-[#E8F1FF] p-5">
                  <p className="text-base font-bold text-[#191F28]">전에 낸 지원서가 있어요</p>
                  <p className="mt-1 text-sm leading-[1.6] text-[#4E5968]">
                    {previousLabel}에서 <b className="text-[#191F28]">비어 있는 칸만</b> 채워요. 이미 쓴 내용과
                    올린 파일은 그대로예요. 전에 낸 지원서는 바뀌지 않고, 동의·서명은 새로 해야 해요.
                  </p>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => void fillFromPrevious()}
                    className="mt-3 inline-flex h-11 items-center rounded-xl bg-[#1B64DA] px-4 text-[15px] font-bold text-white disabled:opacity-60"
                  >
                    {pending ? "채우는 중…" : "이전 지원서 불러오기"}
                  </button>
                </div>
              )}

              {/* 증명사진 */}
              <div className="flex items-center gap-4 rounded-[20px] bg-[#F9FAFB] p-4">
                <div className="flex h-24 w-[72px] shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[#E5E8EB] text-[#8B95A1]">
                  {photoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={photoUrl} alt="증명사진" className="h-full w-full object-cover" />
                  ) : (
                    <Icon name="user" size={32} />
                  )}
                </div>
                <div className="flex min-w-0 flex-col gap-2">
                  <span className="text-[15px] font-bold">증명사진</span>
                  {!readOnly ? (
                    <div className="flex flex-wrap gap-2">
                      <label
                        className={`inline-flex h-10 cursor-pointer items-center rounded-xl bg-[#E8F1FF] px-3.5 text-sm font-bold text-[#1B64DA] ${
                          photoBusy || !applicantId ? "pointer-events-none opacity-60" : ""
                        }`}
                      >
                        {photoBusy ? "올리는 중…" : photoUrl ? "바꾸기" : "올리기"}
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          className="sr-only"
                          disabled={photoBusy || !applicantId}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = "";
                            if (f) handlePhotoUpload(f);
                          }}
                        />
                      </label>
                      {photoUrl && (
                        <button
                          type="button"
                          onClick={() => void handlePhotoDelete()}
                          disabled={photoBusy}
                          className="inline-flex h-10 items-center rounded-xl bg-[#F2F4F6] px-3.5 text-sm font-medium text-[#4E5968] disabled:opacity-60"
                        >
                          지우기
                        </button>
                      )}
                    </div>
                  ) : null}
                  <span className="text-xs text-[#6B7684]">
                    {!applicantId && !readOnly ? "지원서를 준비하는 중이에요…" : "JPG · PNG · WEBP, 8MB 이하"}
                  </span>
                  {photoError && <span className="text-xs font-medium text-[#D22030]">{photoError}</span>}
                </div>
              </div>

              <Field label="이름" required>
                <input type="text" value={name} onChange={(e) => setName(e.target.value)} readOnly={readOnly} placeholder="홍길동" autoComplete="name" className={fieldCls} />
              </Field>
              <Field
                label="휴대폰 번호"
                required
                hint="서류 결과와 면접 안내를 문자로 보내드려요."
                error={phoneInvalid ? "휴대폰 번호 형식이 아니에요(예: 010-1234-5678). 이 번호로는 문자를 받을 수 없어요." : null}
              >
                <input type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} readOnly={readOnly} placeholder="010-0000-0000" autoComplete="tel" aria-invalid={phoneInvalid} className={fieldCls} />
              </Field>
              <Field
                label="이메일"
                required
                hint="접수 확인 메일을 보내드려요."
                error={emailInvalid ? "이메일 형식이 아니에요(예: name@example.com)." : null}
              >
                <input type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} readOnly={readOnly} placeholder="example@email.com" autoComplete="email" aria-invalid={emailInvalid} className={fieldCls} />
              </Field>
              <Field label="생년월일" required>
                <input type="date" value={birthDate} onChange={(e) => setBirthDate(e.target.value)} readOnly={readOnly} className={fieldCls} />
              </Field>
              <fieldset>
                <legend className={fieldLabelCls}>성별</legend>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      ["M", "남자"],
                      ["F", "여자"],
                    ] as const
                  ).map(([v, l]) => (
                    <button
                      key={v}
                      type="button"
                      disabled={readOnly}
                      aria-pressed={gender === v}
                      onClick={() => setGender(gender === v ? "" : v)}
                      className={choiceCls(gender === v)}
                    >
                      {l}
                    </button>
                  ))}
                </div>
              </fieldset>
              <Field label="주소">
                <input type="text" value={address} onChange={(e) => setAddress(e.target.value)} readOnly={readOnly} placeholder="부산광역시 동래구 …" autoComplete="street-address" className={fieldCls} />
              </Field>
            </div>
          )}

          {/* 2~6) 학력·자격·경력·수상·교육이수 — 인사기록카드와 같은 입력 부품(지원자 모양) */}
          {tab === "education" && <EducationTab education={education} onChange={setEducation} readOnly={readOnly} />}
          {tab === "license" && <LicenseTab licenses={licenses} onChange={setLicenses} readOnly={readOnly} />}
          {tab === "career" && <CareerTab careers={careers} onChange={setCareers} readOnly={readOnly} />}
          {tab === "award" && <AwardTab awards={awards} onChange={setAwards} readOnly={readOnly} />}
          {tab === "training" && <TrainingTab trainings={trainings} onChange={setTrainings} readOnly={readOnly} />}

          {/* 7) 자기소개서 */}
          {tab === "statement" && (
            <div className="flex flex-col gap-6">
              <StatementField label="지원 동기와 입사 후 포부" value={motivation} onChange={setMotivation} readOnly={readOnly} />
              <StatementField label="자기개발 계획" value={selfDev} onChange={setSelfDev} readOnly={readOnly} />
              <StatementField label="직무 관련 경력과 활동 결과" value={careerSummary} onChange={setCareerSummary} readOnly={readOnly} />
              <StatementField label="청소년관 · 직업관 · 삶의 철학" value={philosophy} onChange={setPhilosophy} readOnly={readOnly} />
            </div>
          )}

          {/* 8) 첨부서류 */}
          {tab === "documents" && (
            <div className="flex flex-col gap-3">
              <p className="rounded-[20px] bg-[#F9FAFB] px-5 py-4 text-sm leading-[1.6] text-[#4E5968]">
                서류마다 <b className="text-[#191F28]">파일 1개</b>만 올릴 수 있어요. 여러 장이면 PDF 하나로 합치거나 한 장으로
                찍어 올려 주세요. PDF · JPG · PNG · WEBP, 파일당 16MB까지.
              </p>
              {/* 증명사진 — 바꾸기는 1단계(인적사항)에서, 여기서는 다시 보기·내려받기만 */}
              {(() => {
                const f = myFiles.find((x) => x.slot === "photo");
                if (!f) return null;
                return (
                  <div className="rounded-[20px] bg-[#F9FAFB] px-5 py-4">
                    <p className="text-[15px] font-bold">증명사진</p>
                    <p className="mt-1 text-[13px] text-[#6B7684]">바꾸려면 1단계 인적사항에서 올려 주세요.</p>
                    <MyFileVersions slug={posting.slug} file={f} editing={editing} />
                  </div>
                );
              })()}
              <ul className="flex flex-col gap-2">
                {posting.required_documents.map((d) => {
                  const f = myFiles.find((x) => x.slot === d.key);
                  return (
                    <DocumentRow
                      key={d.key}
                      doc={d}
                      uploaded={!!docPaths[d.key]}
                      busy={docBusyKey === d.key}
                      disabled={!applicantId || readOnly}
                      readOnly={readOnly}
                      onPick={(file) => handleDocUpload(d.key, file)}
                      onDelete={() => void handleDocDelete(d.key)}
                      files={f ? <MyFileVersions slug={posting.slug} file={f} editing={editing} /> : null}
                    />
                  );
                })}
              </ul>
              {docError && <p className="text-sm font-medium text-[#D22030]">{docError}</p>}
            </div>
          )}

          {/* 9) 동의·제출 */}
          {tab === "agree" && (
            <div className="flex flex-col gap-5">
              {!readOnly && (
                <section
                  aria-label="제출 전 점검"
                  className={`rounded-[20px] p-5 ${checklist.every((c) => c.ok) ? "bg-[#E7F7EE]" : "bg-[#F9FAFB]"}`}
                >
                  <p className={`text-base font-bold ${checklist.every((c) => c.ok) ? "text-[#12A150]" : "text-[#191F28]"}`}>
                    {checklist.every((c) => c.ok) ? "제출할 준비가 됐어요" : "제출 전에 확인해 주세요"}
                  </p>
                  <ul className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-3">
                    {checklist.map((c) => (
                      <li key={c.label}>
                        {c.ok ? (
                          <span className="flex items-center gap-1.5 text-sm text-[#12A150]">
                            <Icon name="check" size={16} strokeWidth={2.5} />
                            {c.label}
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => goCheck(c)}
                            className="flex items-center gap-1.5 text-left text-sm font-bold text-[#D22030] underline underline-offset-4"
                          >
                            <span className="h-2 w-2 shrink-0 rounded-full bg-[#E5484D]" aria-hidden="true" />
                            {c.label}
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              <p className="text-sm text-[#6B7684]">
                아래 {hasDisqualifications ? 4 : 3}개 항목은 모두 필수예요. 내용을 펼쳐 확인한 뒤 체크해 주세요.
              </p>
              <ul id="apply-consents" className="flex flex-col gap-2">
                {CONSENT_ITEMS.map((item) => (
                  <ConsentBox
                    key={item.key}
                    item={item}
                    checked={consentChecks[item.key].checked}
                    onChange={consentChecks[item.key].onChange}
                    readOnly={readOnly}
                  />
                ))}
                {hasDisqualifications && (
                  <ConsentBox item={disqualificationItem} checked={agreedNoDisq} onChange={setAgreedNoDisq} readOnly={readOnly} />
                )}
              </ul>

              {/* 서명 — 직접 서명 / 이름 입력 */}
              <div id="apply-signature" className="rounded-[20px] bg-[#F9FAFB] p-5">
                <p className="text-base font-bold">서명</p>
                <p className="mt-1 text-sm text-[#6B7684]">위 내용을 확인했고, 본인이 직접 서명해요.</p>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  {(
                    [
                      ["drawn", "직접 서명"],
                      ["typed", "이름 입력"],
                    ] as const
                  ).map(([v, l]) => (
                    <button
                      key={v}
                      type="button"
                      disabled={readOnly}
                      aria-pressed={signatureType === v}
                      onClick={() => setSignatureType(v)}
                      className={choiceCls(signatureType === v)}
                    >
                      {l}
                    </button>
                  ))}
                </div>
                {signatureType === "drawn" ? (
                  <SignatureField value={drawnSig} onChange={setDrawnSig} readOnly={readOnly} />
                ) : (
                  <input
                    type="text"
                    value={typedSig}
                    onChange={(e) => setTypedSig(e.target.value)}
                    readOnly={readOnly}
                    placeholder="이름을 입력하세요"
                    aria-label="서명할 이름"
                    className={`${fieldCls} mt-3`}
                  />
                )}
                <p className={`mt-2 flex items-center gap-1 text-[13px] ${signatureValid ? "text-[#12A150]" : "text-[#6B7684]"}`}>
                  {signatureValid && <Icon name="check" size={14} strokeWidth={2.5} />}
                  {signatureValid ? "서명했어요" : "서명하거나 이름을 입력해 주세요"}
                </p>
              </div>

              {missingRequiredDocs.length > 0 && (
                <p className="rounded-[20px] bg-[#FFF2F2] px-5 py-4 text-sm font-medium text-[#D22030]">
                  필수 서류를 아직 올리지 않았어요 — {missingRequiredDocs.map((d) => d.label).join(", ")}
                </p>
              )}

              <div className="text-xs leading-[1.7] text-[#8B95A1]">
                <p>동의한 목적 외에는 쓰지 않으며, 바뀌면 미리 알려 드려요.</p>
                <p>개인정보 열람·정정·삭제 문의: 동래구청소년센터 051-988-0924</p>
              </div>

              {!readOnly && (
                <button
                  type="button"
                  onClick={handleSaveDraft}
                  disabled={pending}
                  className="self-center text-sm font-medium text-[#6B7684] underline underline-offset-4 disabled:opacity-60"
                >
                  {pending ? "저장 중…" : "임시저장"}
                </button>
              )}
            </div>
          )}

          {error && (
            <p className="rounded-[20px] bg-[#FFF2F2] px-5 py-4 text-sm font-medium text-[#D22030]" role="alert">
              {error}
            </p>
          )}
          {ok && <p className="rounded-[20px] bg-[#E7F7EE] px-5 py-4 text-sm font-medium text-[#12A150]">{ok}</p>}

          {/* 저장 안내 — 저장(버튼·자동) 뒤 아직 안 고쳤을 때 */}
          {showSaveCard && (
            <section aria-live="polite" className="rounded-[20px] bg-[#E8F1FF] p-5">
              <p className="flex items-center gap-1.5 text-base font-bold text-[#1B64DA]">
                <Icon name="check" size={18} strokeWidth={2.5} />
                저장했어요
              </p>
              <p className="mt-1 text-sm text-[#4E5968]">언제든 같은 카카오 계정으로 이어서 쓸 수 있어요.</p>
              {requiredLeft.length > 0 && (
                <p className="mt-3 text-sm text-[#191F28]">
                  <b>꼭 채울 단계</b> {stepNames(requiredLeft)}
                </p>
              )}
              {optionalLeft.length > 0 && (
                <p className="mt-1.5 text-sm text-[#4E5968]">
                  {stepNames(optionalLeft)} — 해당 없으면 비워 둬도 돼요
                </p>
              )}
              <p className="mt-3 text-sm text-[#4E5968]">마감 {kstDeadlineLong(posting.application_end)}</p>
              <div className="mt-4 flex">
                {!isLast ? (
                  <button type="button" onClick={goNextTab} className="inline-flex h-11 items-center rounded-xl bg-[#1B64DA] px-4 text-[15px] font-bold text-white">
                    다음 단계로
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleSubmit()}
                    disabled={submitDisabled}
                    className="inline-flex h-11 items-center rounded-xl bg-[#1B64DA] px-4 text-[15px] font-bold text-white disabled:bg-[#B0C9F2]"
                  >
                    {editing ? "다시 제출하기" : "제출하기"}
                  </button>
                )}
              </div>
            </section>
          )}

          {/* PC — [이전] [다음] 은 입력 칸 바로 아래 */}
          <div className="hidden gap-2 pt-2 lg:flex">{navButtons}</div>
        </div>
        </div>
        </div>

        <BottomBar desktop="hide">{navButtons}</BottomBar>
      </Screen>
      {confirmDialog}
    </ProfileFormSkin.Provider>
  );
}

// =====================================================================
// 한 칸(라벨 + 입력 + 도움말)
// =====================================================================
function Field({
  label,
  required = false,
  hint,
  error,
  children,
}: {
  label: string;
  required?: boolean;
  hint?: string;
  error?: string | null;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className={fieldLabelCls}>
        {label}
        {required && <span className="ml-0.5 text-[#1B64DA]">*</span>}
      </span>
      {children}
      {error ? (
        <span role="alert" className="mt-2 block text-[13px] font-medium text-[#E5484D]">{error}</span>
      ) : (
        hint && <span className="mt-2 block text-[13px] text-[#6B7684]">{hint}</span>
      )}
    </label>
  );
}

// =====================================================================
// 자기소개서 한 문항 — 내용 길이에 맞춰 늘어나는 칸.
// =====================================================================
function StatementField({
  label,
  value,
  onChange,
  readOnly,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  readOnly: boolean;
}) {
  const count = len(value);
  const over = count > STATEMENT_MAX;
  return (
    <label className="block">
      <span className="mb-2 flex items-end justify-between">
        <span className="text-[15px] font-bold text-[#191F28]">{label}</span>
        <span className={`text-xs ${over ? "text-[#D22030]" : "text-[#8B95A1]"}`}>
          {count} / {STATEMENT_MAX}
        </span>
      </span>
      <AutoGrowTextarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        readOnly={readOnly}
        minRows={6}
        maxLength={STATEMENT_MAX}
        className="block w-full rounded-[14px] border border-[#D1D6DB] bg-[#F9FAFB] px-4 py-3.5 text-base leading-[1.6] text-[#191F28] outline-none transition placeholder:text-[#8B95A1] focus:border-[#1B64DA] focus:bg-white focus:ring-1 focus:ring-[#1B64DA] read-only:focus:border-[#D1D6DB] read-only:focus:bg-[#F9FAFB] read-only:focus:ring-0"
      />
    </label>
  );
}

// =====================================================================
// 첨부서류 한 줄
// =====================================================================
function DocumentRow({
  doc,
  uploaded,
  busy,
  disabled,
  readOnly,
  onPick,
  onDelete,
  files,
}: {
  doc: RequiredDoc;
  uploaded: boolean;
  busy: boolean;
  disabled: boolean;
  readOnly: boolean;
  onPick: (file: File) => void;
  onDelete: () => void;
  // 올린 파일 [보기]/[내려받기] 줄(제출본·수정 중).
  files?: React.ReactNode;
}) {
  return (
    <li className="rounded-[20px] bg-[#F9FAFB] px-5 py-4">
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-1.5 text-[15px] font-bold">
          {doc.label}
          <span
            className={`rounded-md px-1.5 py-0.5 text-[11px] font-bold ${
              doc.required ? "bg-[#E8F1FF] text-[#1B64DA]" : "bg-[#F2F4F6] text-[#6B7684]"
            }`}
          >
            {doc.required ? "필수" : "선택"}
          </span>
        </p>
        <p className={`mt-1 flex items-center gap-1 text-[13px] ${uploaded ? "text-[#12A150]" : "text-[#6B7684]"}`}>
          {uploaded && <Icon name="check" size={14} strokeWidth={2.5} />}
          {uploaded ? "올렸어요" : "아직 안 올렸어요"}
        </p>
      </div>
      {!readOnly && (
        <div className="flex shrink-0 items-center gap-1.5">
          <label
            className={`inline-flex h-10 cursor-pointer items-center gap-1 rounded-xl bg-[#E8F1FF] px-3.5 text-sm font-bold text-[#1B64DA] ${
              disabled || busy ? "pointer-events-none opacity-60" : ""
            }`}
          >
            {busy ? "올리는 중…" : uploaded ? "바꾸기" : "올리기"}
            <input
              type="file"
              accept="application/pdf,image/jpeg,image/png,image/webp"
              className="sr-only"
              disabled={disabled || busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) onPick(f);
              }}
            />
          </label>
          {uploaded && (
            <button
              type="button"
              onClick={onDelete}
              disabled={disabled || busy}
              aria-label={`${doc.label} 지우기`}
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[#F2F4F6] text-[#6B7684] disabled:opacity-60"
            >
              <Icon name="x" size={18} />
            </button>
          )}
        </div>
      )}
    </div>
    {files}
    </li>
  );
}

// 첨부 단계 — 한 칸(사진·서류)의 [보기]/[내려받기].
//   수정 중이면 '마지막 제출본'과 '수정 중' 파일을 나눠서(같은 파일이면 한 줄).
function MyFileVersions({
  slug,
  file,
  editing,
}: {
  slug: string;
  file: MyApplicationFile;
  editing: boolean;
}) {
  const rows: { key: string; tag: string | null; tone: "green" | "orange" | "gray"; version: "submitted" | "current" }[] = [];
  if (editing) {
    if (file.hasCurrent && !file.same)
      rows.push({ key: "cur", tag: "수정 중 파일 (아직 안 냄)", tone: "orange", version: "current" });
    if (file.hasSubmitted)
      rows.push({
        key: "sub",
        tag: file.same ? "마지막 제출본 · 수정 중에도 그대로" : "마지막 제출본",
        tone: "green",
        version: "submitted",
      });
  } else if (file.hasSubmitted) {
    // 제출한 지원서(읽기 전용·마감 후 열람)는 마지막 제출본 파일.
    rows.push({ key: "sub", tag: "제출본", tone: "green", version: "submitted" });
  } else if (file.hasCurrent) {
    rows.push({ key: "cur", tag: null, tone: "green", version: "current" });
  }
  if (rows.length === 0) return null;
  return (
    <div className="mt-3 flex flex-col gap-2 border-t border-[#EEF0F2] pt-3">
      {rows.map((r) => (
        <div key={r.key} className="flex flex-wrap items-center justify-between gap-2">
          {r.tag ? (
            <span
              className={`rounded-md px-2 py-0.5 text-xs font-bold ${
                r.tone === "orange" ? "bg-[#FFF3E0] text-[#C25E00]" : "bg-[#E7F7EE] text-[#12A150]"
              }`}
            >
              {r.tag}
            </span>
          ) : (
            <span className="text-[13px] text-[#6B7684]">올린 파일</span>
          )}
          <FileActions slug={slug} slot={file.slot} version={r.version} label={file.label} size="sm" />
        </div>
      ))}
      {editing && file.hasSubmitted && !file.hasCurrent && (
        <p className="text-[13px] text-[#8A4B00]">수정 중 지원서에서는 이 파일을 지웠어요.</p>
      )}
    </div>
  );
}

// =====================================================================
// 동의 한 항목 — 체크 + 내용 펼치기. 전부 필수.
// =====================================================================
function ConsentBox({
  item,
  checked,
  onChange,
  readOnly,
}: {
  item: ConsentBoxItem;
  checked: boolean;
  onChange: (next: boolean) => void;
  readOnly: boolean;
}) {
  const [open, setOpen] = useState(false);
  const checkboxId = `consent-${item.key}`;
  return (
    <li className="rounded-[20px] bg-[#F9FAFB]">
      <div className="flex items-start gap-3 px-5 py-4">
        <span className="relative mt-0.5 flex h-6 w-6 shrink-0">
          <input
            id={checkboxId}
            type="checkbox"
            checked={checked}
            onChange={(e) => onChange(e.target.checked)}
            disabled={readOnly}
            className="peer h-6 w-6 cursor-pointer appearance-none rounded-md border-2 border-[#8B95A1] bg-white transition checked:border-[#1B64DA] checked:bg-[#1B64DA] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1B64DA] disabled:cursor-default"
          />
          <svg
            viewBox="0 0 24 24"
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 m-auto hidden h-4 w-4 text-white peer-checked:block"
            fill="none"
            stroke="currentColor"
            strokeWidth={3}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M20 6L9 17l-5-5" />
          </svg>
        </span>
        <div className="min-w-0 flex-1">
          <label htmlFor={checkboxId} className="block cursor-pointer text-[15px] font-bold leading-[1.5] text-[#191F28]">
            {item.title}
          </label>
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            className="mt-1 inline-flex items-center gap-0.5 text-[13px] font-medium text-[#1B64DA]"
          >
            {open ? "내용 접기" : "내용 보기"}
            <Icon name="chevronDown" size={14} className={open ? "rotate-180" : ""} />
          </button>
          {open && (
            <ul className="mt-2 flex flex-col gap-1.5">
              {item.bullets.map((b, i) => (
                <li key={i} className="text-[13px] leading-[1.6] text-[#4E5968]">
                  · {b}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </li>
  );
}

// =====================================================================
// 손글씨 서명 필드 — 이미 서명한 값이 있으면 미리보기 + "다시 서명",
//   없으면 SignaturePad 노출. (읽기전용이면 이미지만 표시.)
// =====================================================================
function SignatureField({
  value,
  onChange,
  readOnly,
}: {
  value: string | null;
  onChange: (next: string | null) => void;
  readOnly: boolean;
}) {
  const [redraw, setRedraw] = useState(false);

  if (readOnly) {
    return value ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={value} alt="서명" className="mt-3 h-[120px] w-full rounded-[14px] bg-white object-contain" />
    ) : (
      <p className="mt-3 text-sm text-[#8B95A1]">서명 없음</p>
    );
  }

  // 저장된 서명이 있고 다시 그리기 전이면 미리보기 + 재서명 버튼.
  if (value && !redraw) {
    return (
      <div className="mt-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={value} alt="서명" className="h-[120px] w-full rounded-[14px] bg-white object-contain" />
        <button
          type="button"
          onClick={() => {
            setRedraw(true);
            onChange(null);
          }}
          className="mt-2 inline-flex h-10 items-center rounded-xl bg-[#F2F4F6] px-3.5 text-sm font-medium text-[#4E5968]"
        >
          다시 서명
        </button>
      </div>
    );
  }

  return (
    <div className="mt-3">
      <SignaturePad value={value} onChange={onChange} />
    </div>
  );
}
