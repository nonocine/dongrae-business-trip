// 공용 구글 계정으로 보내기(gmail.send) — 공용 메일함에서 source='gmail_shared' 메일에 답장·전달할 때.
//   * 답장은 같은 Gmail 스레드(threadId)로, In-Reply-To·References 에 원래 Message-ID 를 넣어 받는 쪽 메일 앱에서도
//     같은 대화로 묶이게 합니다. 전달은 새 대화로 보냅니다.
//   * MIME 은 nodemailer 의 MailComposer 로 만듭니다(SMTP 발송과 같은 인코딩 — 한글 제목·첨부 이름).
import MailComposer from "nodemailer/lib/mail-composer";
import { sendRaw } from "@/lib/gmailApi";
import { tokenForAccount, type MailAccount } from "@/lib/mailAccounts";
import type { OutgoingAttachment } from "@/lib/mailReply";

export async function sendViaSharedGmail(
  acc: MailAccount,
  input: {
    to: string;
    cc?: string;
    subject: string;
    text: string;
    html?: string; // 있으면 HTML + 텍스트 두 가지로(보도자료 등)
    attachments?: OutgoingAttachment[];
    inReplyTo?: string | null; // 원래 Message-ID — 답장일 때만
    threadId?: string | null; // Gmail 스레드 — 답장일 때만
  },
): Promise<{ id: string; threadId: string }> {
  if (!acc.scopes.some((s) => s.endsWith("gmail.send"))) throw new Error("공용 구글 계정에 보내기 권한이 없습니다. 관리 > 메일 계정 연결에서 다시 연결해 주세요.");
  const to = input.to.trim();
  if (!to) throw new Error("받는사람 주소가 없습니다.");
  const cc = (input.cc ?? "").trim();
  const mail = new MailComposer({
    from: `동래구청소년센터 <${acc.email}>`,
    to,
    ...(cc ? { cc } : {}),
    subject: input.subject,
    text: input.text,
    ...(input.html ? { html: input.html } : {}),
    ...(input.inReplyTo ? { inReplyTo: input.inReplyTo, references: input.inReplyTo } : {}),
    ...(input.attachments && input.attachments.length > 0
      ? { attachments: input.attachments.map((a) => ({ filename: a.filename, content: a.content, ...(a.contentType ? { contentType: a.contentType } : {}) })) }
      : {}),
  });
  const raw = await new Promise<Buffer>((resolve, reject) => mail.compile().build((err, buf) => (err ? reject(err) : resolve(buf))));
  const token = await tokenForAccount(acc);
  return sendRaw(token, raw, input.inReplyTo ? input.threadId : null);
}
