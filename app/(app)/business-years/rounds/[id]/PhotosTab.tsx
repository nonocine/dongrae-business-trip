"use client";

// 회차 상세 > [사진] — 사진 동의 근거·범위 · 동의서 파일 · 사진 여러 장 올리기(긴 변 1600px) · 일정 지정 · SNS 사용 표시.
//   사진은 브라우저에서 줄인 뒤 서버가 준 서명 주소로 비공개 버킷(business-photos)에 바로 올립니다.
//   'SNS 사용'은 회차 동의 범위가 '홍보(SNS) 가능'일 때만 켤 수 있습니다(서버도 막음).
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Button from "@/app/components/Button";
import { btnSecondary, cardCls, inputCls, labelCls, noticeWarning } from "@/lib/ui";
import { compressImageFile } from "@/lib/imageCompress";
import {
  CONSENT_BASES,
  CONSENT_MAX_BYTES,
  CONSENT_SCOPES,
  PHOTO_MAX_EDGE,
  PHOTO_MAX_FILES,
  ROUND_PHOTO_BUCKET,
  type Round,
  type RoundPhoto,
  type RoundSession,
} from "@/lib/businessRoundOptions";
import {
  completeConsentFiles,
  completeRoundPhotos,
  getConsentFileUrl,
  getRoundPhotos,
  prepareRoundUploads,
  removeConsentFile,
  removeRoundPhoto,
  saveConsent,
  saveRoundPhoto,
} from "../../roundMediaActions";
import { MsgLine, type Msg } from "../../shared";

let client: SupabaseClient | null = null;
function storage() {
  if (!client)
    client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
      auth: { persistSession: false },
    });
  return client.storage.from(ROUND_PHOTO_BUCKET);
}

async function putToSlot(slot: { path: string; token: string }, body: Blob, name: string) {
  const { error } = await storage().uploadToSignedUrl(slot.path, slot.token, body, { contentType: body.type || "application/octet-stream" });
  if (error) throw new Error(`${name}: 올리지 못했습니다(${error.message}).`);
}

const sessionText = (s: RoundSession, i: number) =>
  `${i + 1}. ${s.session_date ? s.session_date.replaceAll("-", ".") : "날짜 없음"}`;

export default function PhotosTab({ round, sessions }: { round: Round; sessions: RoundSession[] }) {
  const [photos, setPhotos] = useState<RoundPhoto[] | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const [loading, startLoad] = useTransition();

  const reload = useCallback(() => {
    startLoad(async () => {
      const res = await getRoundPhotos(round.id);
      if (!res.ok) setMsg({ ok: false, text: res.message });
      else setPhotos(res.photos);
    });
  }, [round.id]);
  useEffect(() => {
    reload();
  }, [reload]);

  return (
    <div className="space-y-4">
      <ConsentPanel key={`${round.photo_consent_basis}-${round.photo_consent_scope}`} round={round} onSaved={reload} />
      <UploadPanel round={round} sessions={sessions} onDone={(text) => { setMsg({ ok: true, text }); reload(); }} />
      <MsgLine msg={msg} />
      {!photos ? (
        <p className="text-sm text-ink-muted">{loading ? "사진을 불러오는 중…" : ""}</p>
      ) : photos.length === 0 ? (
        <p className={`${cardCls} text-center text-sm text-ink-muted`}>아직 사진이 없습니다.</p>
      ) : (
        <section aria-label="사진 목록">
          <p className="mb-2 text-sm text-ink-muted">
            사진 {photos.length}장 · SNS 사용 {photos.filter((p) => p.use_for === "sns").length}장
          </p>
          <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
            {photos.map((p) => (
              <PhotoCard key={p.id} round={round} sessions={sessions} photo={p} onChanged={reload} onMsg={setMsg} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function ConsentPanel({ round, onSaved }: { round: Round; onSaved: () => void }) {
  const router = useRouter();
  const [basis, setBasis] = useState<string>(round.photo_consent_basis);
  const [scope, setScope] = useState<string>(round.photo_consent_scope);
  const [msg, setMsg] = useState<Msg>(null);
  const [saving, startSave] = useTransition();
  const [uploading, setUploading] = useState(false);
  const dirty = basis !== round.photo_consent_basis || scope !== round.photo_consent_scope;

  const save = () => {
    if (round.photo_consent_scope === "public" && scope !== "public" && !window.confirm("범위를 바꾸면 'SNS 사용' 표시가 모두 꺼집니다. 계속할까요?")) return;
    setMsg(null);
    startSave(async () => {
      const res = await saveConsent(round.id, basis, scope);
      if (!res.ok) {
        setMsg({ ok: false, text: res.message });
        return;
      }
      setMsg({ ok: true, text: `저장했습니다.${res.snsOff ? ` SNS 표시 ${res.snsOff}장을 껐습니다.` : ""}` });
      router.refresh();
      onSaved();
    });
  };

  const uploadConsent = async (files: FileList | null) => {
    const list = [...(files ?? [])];
    if (list.length === 0) return;
    setMsg(null);
    const bad = list.find((f) => f.size > CONSENT_MAX_BYTES || !/\.(jpe?g|png|webp|pdf)$/i.test(f.name));
    if (bad) {
      setMsg({ ok: false, text: `${bad.name}: 사진(JPG·PNG)이나 PDF, 10MB 이하만 올릴 수 있습니다.` });
      return;
    }
    setUploading(true);
    try {
      const exts = list.map((f) => f.name.split(".").pop()!.toLowerCase());
      const prep = await prepareRoundUploads(round.id, "consent", exts);
      if (!prep.ok) throw new Error(prep.message);
      for (let i = 0; i < list.length; i++) await putToSlot(prep.slots[i], list[i], list[i].name);
      const res = await completeConsentFiles(
        round.id,
        prep.slots.map((s, i) => ({ path: s.path, name: list[i].name })),
      );
      if (!res.ok) throw new Error(res.message);
      setMsg({ ok: true, text: `동의서 ${list.length}개를 올렸습니다.` });
      router.refresh();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setUploading(false);
    }
  };

  const openFile = async (path: string) => {
    const res = await getConsentFileUrl(round.id, path);
    if (res.ok) window.open(res.url, "_blank", "noopener");
    else setMsg({ ok: false, text: res.message });
  };

  const dropFile = async (path: string, name: string) => {
    if (!window.confirm(`동의서 '${name}' 을(를) 지울까요?`)) return;
    const res = await removeConsentFile(round.id, path);
    if (!res.ok) setMsg({ ok: false, text: res.message });
    else router.refresh();
  };

  return (
    <section className={cardCls} aria-label="사진 동의">
      <h3 className="text-sm font-semibold text-ink">사진 동의</h3>
      <div className="mt-2 grid grid-cols-1 gap-3 md:grid-cols-3">
        <label className={labelCls}>
          동의 근거
          <select
            className={inputCls}
            value={basis}
            onChange={(e) => {
              setBasis(e.target.value);
              if (e.target.value === "none") setScope("none");
            }}
          >
            {CONSENT_BASES.map((b) => (
              <option key={b.value} value={b.value}>
                {b.label}
              </option>
            ))}
          </select>
        </label>
        <label className={labelCls}>
          사용 범위
          <select className={inputCls} value={scope} onChange={(e) => setScope(e.target.value)} disabled={basis === "none"}>
            {CONSENT_SCOPES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <div className="flex items-end gap-2">
          <Button loading={saving} onClick={save} disabled={!dirty}>
            저장
          </Button>
        </div>
      </div>
      {round.photo_consent_scope !== "public" && (
        <p className="mt-2 text-[11px] text-ink-hint">사용 범위가 &lsquo;홍보(SNS) 가능&rsquo;이어야 사진에 SNS 사용 표시를 켤 수 있습니다.</p>
      )}

      <div className="mt-3 border-t border-rule pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-medium text-ink-muted">동의서 파일 {round.photo_consent_files.length}개</p>
          <label className={`${btnSecondary} cursor-pointer`}>
            {uploading ? "올리는 중…" : "동의서 올리기"}
            <input
              type="file"
              multiple
              accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
              className="sr-only"
              disabled={uploading}
              onChange={(e) => {
                void uploadConsent(e.target.files);
                e.target.value = "";
              }}
            />
          </label>
        </div>
        {round.photo_consent_files.length > 0 && (
          <ul className="mt-2 space-y-1 text-sm">
            {round.photo_consent_files.map((f) => (
              <li key={f.path} className="flex flex-wrap items-center justify-between gap-2">
                <button type="button" className="text-navy hover:underline" onClick={() => void openFile(f.path)}>
                  {f.name}
                </button>
                <span className="flex items-center gap-2 text-[11px] text-ink-hint">
                  {f.uploaded_by ?? ""} · {f.uploaded_at.slice(0, 10)}
                  <button type="button" className="text-stamp hover:underline" onClick={() => void dropFile(f.path, f.name)}>
                    지우기
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="mt-2">
        <MsgLine msg={msg} />
      </div>
    </section>
  );
}

function UploadPanel({ round, sessions, onDone }: { round: Round; sessions: RoundSession[]; onDone: (text: string) => void }) {
  const router = useRouter();
  const [sessionId, setSessionId] = useState("");
  const [progress, setProgress] = useState<string | null>(null);
  const [msg, setMsg] = useState<Msg>(null);

  const upload = async (files: FileList | null) => {
    const list = [...(files ?? [])].filter((f) => f.type.startsWith("image/") || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name));
    if (list.length === 0) return;
    if (list.length > PHOTO_MAX_FILES) {
      setMsg({ ok: false, text: `한 번에 ${PHOTO_MAX_FILES}장까지 고를 수 있습니다.` });
      return;
    }
    setMsg(null);
    const failed: string[] = [];
    try {
      setProgress("줄이는 중…");
      const ready: { blob: Blob; name: string; taken: string | null }[] = [];
      for (let i = 0; i < list.length; i++) {
        setProgress(`줄이는 중 ${i + 1}/${list.length}`);
        try {
          const c = await compressImageFile(list[i], PHOTO_MAX_EDGE);
          const blob = await (await fetch(c.dataUrl)).blob();
          ready.push({ blob, name: list[i].name, taken: list[i].lastModified ? new Date(list[i].lastModified).toISOString() : null });
        } catch {
          failed.push(list[i].name);
        }
      }
      if (ready.length === 0) throw new Error("사진을 읽지 못했습니다(HEIC 는 휴대폰 설정에서 '호환성 우선'으로 찍거나 JPG 로 바꿔 올려 주세요).");
      const prep = await prepareRoundUploads(round.id, "photo", ready.map(() => "jpg"));
      if (!prep.ok) throw new Error(prep.message);
      for (let i = 0; i < ready.length; i++) {
        setProgress(`올리는 중 ${i + 1}/${ready.length}`);
        await putToSlot(prep.slots[i], ready[i].blob, ready[i].name);
      }
      setProgress("저장 중…");
      const res = await completeRoundPhotos(
        round.id,
        prep.slots.map((s, i) => ({ path: s.path, session_id: sessionId || null, taken_at: ready[i].taken })),
      );
      if (!res.ok) throw new Error(res.message);
      onDone(`사진 ${res.count}장을 올렸습니다.${failed.length ? ` 읽지 못한 사진: ${failed.join(", ")}` : ""}`);
      router.refresh();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setProgress(null);
    }
  };

  return (
    <section className={cardCls} aria-label="사진 올리기">
      <h3 className="text-sm font-semibold text-ink">사진 올리기</h3>
      {round.photo_consent_basis === "none" && (
        <p className={`${noticeWarning} mt-2`}>사진 동의 근거가 &lsquo;동의 없음&rsquo;입니다. 얼굴이 나온 사진은 동의를 먼저 확인하세요.</p>
      )}
      <div className="mt-2 flex flex-wrap items-end gap-3">
        <label className={`${labelCls} min-w-48`}>
          일정(선택)
          <select className={inputCls} value={sessionId} onChange={(e) => setSessionId(e.target.value)}>
            <option value="">(일정 지정 안 함)</option>
            {sessions.map((s, i) => (
              <option key={s.id} value={s.id}>
                {sessionText(s, i)}
              </option>
            ))}
          </select>
        </label>
        <label className={`${btnSecondary} cursor-pointer`}>
          {progress ?? `사진 고르기(최대 ${PHOTO_MAX_FILES}장)`}
          <input
            type="file"
            multiple
            accept="image/*"
            className="sr-only"
            disabled={!!progress}
            onChange={(e) => {
              void upload(e.target.files);
              e.target.value = "";
            }}
          />
        </label>
      </div>
      <p className="mt-1 text-[11px] text-ink-hint">긴 변 {PHOTO_MAX_EDGE}px JPEG 로 줄여 저장합니다.</p>
      <div className="mt-2">
        <MsgLine msg={msg} />
      </div>
    </section>
  );
}

function PhotoCard({
  round,
  sessions,
  photo,
  onChanged,
  onMsg,
}: {
  round: Round;
  sessions: RoundSession[];
  photo: RoundPhoto;
  onChanged: () => void;
  onMsg: (m: Msg) => void;
}) {
  const router = useRouter();
  const [caption, setCaption] = useState(photo.caption ?? "");
  const [busy, start] = useTransition();
  const snsAllowed = round.photo_consent_scope === "public";

  const save = (patch: Partial<{ session_id: string | null; caption: string | null; use_for: string }>) => {
    start(async () => {
      const res = await saveRoundPhoto(round.id, photo.id, {
        session_id: photo.session_id,
        caption: photo.caption,
        use_for: photo.use_for,
        ...patch,
      });
      if (!res.ok) onMsg({ ok: false, text: res.message });
      onChanged();
    });
  };

  const remove = () => {
    if (!window.confirm("이 사진을 지울까요?")) return;
    start(async () => {
      const res = await removeRoundPhoto(round.id, photo.id);
      if (!res.ok) onMsg({ ok: false, text: res.message });
      onChanged();
      router.refresh();
    });
  };

  return (
    <li className={`overflow-hidden rounded-lg border border-line bg-card ${busy ? "opacity-60" : ""}`}>
      {photo.url ? (
        <a href={photo.url} target="_blank" rel="noreferrer">
          {/* eslint-disable-next-line @next/next/no-img-element -- 비공개 버킷 서명 URL(1시간)이라 next/image 최적화를 쓰지 않습니다 */}
          <img src={photo.url} alt={photo.caption ?? "회차 사진"} className="aspect-[4/3] w-full object-cover" loading="lazy" />
        </a>
      ) : (
        <div className="flex aspect-[4/3] items-center justify-center bg-surface text-xs text-ink-hint">미리보기 없음</div>
      )}
      <div className="space-y-1.5 p-2">
        <select
          className={`${inputCls} h-8 text-xs`}
          value={photo.session_id ?? ""}
          onChange={(e) => save({ session_id: e.target.value || null })}
          aria-label="일정"
          disabled={busy}
        >
          <option value="">(일정 없음)</option>
          {sessions.map((s, i) => (
            <option key={s.id} value={s.id}>
              {sessionText(s, i)}
            </option>
          ))}
        </select>
        <input
          className={`${inputCls} h-8 text-xs`}
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
          onBlur={() => {
            if (caption !== (photo.caption ?? "")) save({ caption: caption || null });
          }}
          placeholder="설명(선택)"
          aria-label="사진 설명"
        />
        <div className="flex items-center justify-between gap-2">
          <label className={`flex items-center gap-1 text-xs ${snsAllowed ? "text-ink-body" : "text-ink-hint"}`} title={snsAllowed ? "" : "회차 동의 범위가 '홍보(SNS) 가능'일 때만"}>
            <input
              type="checkbox"
              checked={photo.use_for === "sns"}
              disabled={!snsAllowed || busy}
              onChange={(e) => save({ use_for: e.target.checked ? "sns" : "report" })}
            />
            SNS 사용
          </label>
          <button type="button" className="text-xs text-stamp hover:underline" onClick={remove} disabled={busy}>
            삭제
          </button>
        </div>
      </div>
    </li>
  );
}
