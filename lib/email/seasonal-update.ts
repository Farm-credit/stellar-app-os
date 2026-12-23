/**
 * Seasonal tree update email sender (#1628).
 *
 * Kept separate from the other sponsor senders so the seasonal update feature
 * has no dependency beyond the mail provider client.
 */
import sgMail from '@sendgrid/mail';

const apiKey = process.env.SENDGRID_API_KEY;
if (apiKey) sgMail.setApiKey(apiKey);

const FROM = process.env.SENDGRID_FROM_EMAIL ?? 'no-reply@harvesta.app';

export function isSeasonalUpdateEmailConfigured(): boolean {
  return Boolean(apiKey);
}

export interface SeasonalTreeUpdateEmailParams {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Signed one-click unsubscribe link (RFC 8058), when configured. */
  unsubscribeUrl?: string | null;
}

/**
 * Sends one seasonal tree update. Returns true when the provider accepted the
 * message and false when email is not configured.
 */
export async function sendSeasonalTreeUpdateEmail(
  params: SeasonalTreeUpdateEmailParams
): Promise<boolean> {
  if (!isSeasonalUpdateEmailConfigured()) return false;

  await sgMail.send({
    to: params.to,
    from: FROM,
    subject: params.subject,
    text: params.text,
    html: params.html,
    ...(params.unsubscribeUrl
      ? {
          headers: {
            'List-Unsubscribe': `<${params.unsubscribeUrl}>`,
            'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
          },
        }
      : {}),
  });
  return true;
}
