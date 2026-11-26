/**
 * Email bodies, kept as plain TypeScript strings.
 *
 * No template engine: a couple of transactional emails do not justify Handlebars,
 * MJML or React Email (extra dependencies, extra memory, extra failure surface).
 * Every value we interpolate is escaped first, so a username can never inject
 * markup into the message.
 */

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** Shared shell so every mail looks the same. `body` is already-built HTML. */
function layout(bodyHtml: string): string {
  return `<!DOCTYPE html>
<html>
  <body style="margin:0;padding:0;background:#0b0f1a;font-family:Arial,Helvetica,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0b0f1a;padding:24px 0;">
      <tr>
        <td align="center">
          <table role="presentation" width="480" cellpadding="0" cellspacing="0" style="background:#141a2b;border-radius:12px;padding:32px;color:#e6e8ee;">
            <tr><td style="font-size:18px;font-weight:bold;padding-bottom:16px;color:#8ab4ff;">NexusCampus</td></tr>
            <tr><td style="font-size:14px;line-height:22px;">${bodyHtml}</td></tr>
            <tr><td style="font-size:12px;color:#8a90a2;padding-top:24px;border-top:1px solid #232a3d;margin-top:16px;">
              This is an automated message. If you did not request it, you can ignore it.
            </td></tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

function button(url: string, label: string): string {
  return `<p style="margin:24px 0;">
    <a href="${escapeHtml(url)}" style="display:inline-block;background:#3b82f6;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:bold;">${escapeHtml(label)}</a>
  </p>`;
}

export type EmailContent = { subject: string; html: string; text: string };

export function verificationEmail(url: string, username: string): EmailContent {
  const name = escapeHtml(username);
  return {
    subject: 'Verify your NexusCampus email',
    html: layout(
      `<p>Hi ${name},</p>
       <p>Confirm this address to activate your account. The link expires in 30 minutes.</p>
       ${button(url, 'Verify my email')}
       <p style="color:#8a90a2;word-break:break-all;">Or paste this link into your browser:<br>${escapeHtml(url)}</p>`,
    ),
    text: `Hi ${username},\n\nConfirm this address to activate your account (link expires in 30 minutes):\n${url}\n\nIf you did not sign up, ignore this email.`,
  };
}

export function emailChangeEmail(
  url: string,
  username: string,
  newEmail: string,
): EmailContent {
  const name = escapeHtml(username);
  const target = escapeHtml(newEmail);
  return {
    subject: 'Confirm your new NexusCampus email',
    html: layout(
      `<p>Hi ${name},</p>
       <p>We received a request to change your account email to <strong>${target}</strong>. Confirm it below. The link expires in 30 minutes.</p>
       ${button(url, 'Confirm new email')}
       <p style="color:#8a90a2;word-break:break-all;">Or paste this link into your browser:<br>${escapeHtml(url)}</p>`,
    ),
    text: `Hi ${username},\n\nConfirm changing your email to ${newEmail} (link expires in 30 minutes):\n${url}\n\nIf you did not request this, ignore this email.`,
  };
}

export function deletionConfirmEmail(
  url: string,
  username: string,
): EmailContent {
  const name = escapeHtml(username);
  return {
    subject: 'Confirm your NexusCampus account deletion',
    html: layout(
      `<p>Hi ${name},</p>
       <p>You asked to delete your account. This cannot be undone. Confirm below. The link expires in 30 minutes.</p>
       ${button(url, 'Delete my account')}
       <p style="color:#8a90a2;word-break:break-all;">Or paste this link into your browser:<br>${escapeHtml(url)}</p>`,
    ),
    text: `Hi ${username},\n\nYou asked to delete your account. This cannot be undone. Confirm (link expires in 30 minutes):\n${url}\n\nIf you did not request this, ignore this email.`,
  };
}

export function deletionDoneEmail(username: string): EmailContent {
  const name = escapeHtml(username);
  return {
    subject: 'Your NexusCampus account was deleted',
    html: layout(
      `<p>Hi ${name},</p>
       <p>Your account and personal data have been removed. We are sorry to see you go.</p>`,
    ),
    text: `Hi ${username},\n\nYour account and personal data have been removed. We are sorry to see you go.`,
  };
}

export function exportReadyEmail(
  username: string,
  format: 'json' | 'csv' | 'pdf' = 'json',
): EmailContent {
  const name = escapeHtml(username);
  const label = format.toUpperCase();
  return {
    subject: 'Your NexusCampus data export is ready',
    html: layout(
      `<p>Hi ${name},</p>
       <p>You requested a copy of your account data. It is ready to download as a
       <strong>${escapeHtml(label)}</strong> file.</p>
       <p>For your security the file is not attached to this email. Sign in and open
       <strong>Settings &rsaquo; Privacy &amp; data</strong> to download it.</p>`,
    ),
    text: `Hi ${username},\n\nYou requested a copy of your account data. It is ready to download as a ${label} file.\n\nFor your security the file is not attached to this email. Sign in and open Settings > Privacy & data to download it.`,
  };
}
