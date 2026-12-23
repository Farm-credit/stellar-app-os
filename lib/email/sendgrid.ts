import sgMail from '@sendgrid/mail';
import {
  buildTreeVerifiedDedupKey,
  claimNotificationSend,
  releaseNotificationClaim,
} from '@/lib/email/notification-dedup';

const apiKey = process.env.SENDGRID_API_KEY;
if (apiKey) sgMail.setApiKey(apiKey);

const FROM = process.env.SENDGRID_FROM_EMAIL ?? 'no-reply@harvesta.app';

export function isEmailConfigured(): boolean {
  return Boolean(apiKey);
}

export type SponsorSegment = 'first-time' | 'vip' | 'lapsed' | 'regional';

export interface NewsletterRecipient {
  email: string;
  name: string;
  segment: SponsorSegment;
  region?: string;
}

export interface WeeklySponsorDigestParams {
  sponsorEmail: string;
  sponsorName: string;
  periodLabel: string;
  treeCount: number;
  newTrees: number;
  totalCo2Kg: number;
  communityHighlights: string[];
  photoUrls: string[];
}

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>'"]/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character] ??
      character
  );
}

export async function sendSegmentedNewsletter(params: {
  subject: string;
  message: string;
  recipients: NewsletterRecipient[];
}): Promise<number> {
  if (!isEmailConfigured()) return 0;
  const htmlMessage = escapeHtml(params.message).replace(/\\n/g, '<br/>');
  let sent = 0;
  for (const recipient of params.recipients) {
    const greeting = escapeHtml(recipient.name || 'Sponsor');
    await sgMail.send({
      to: recipient.email,
      from: FROM,
      subject: params.subject,
      text: `Hi ${recipient.name || 'Sponsor'},\\n\\n${params.message}\\n\\nThanks,\\nThe Harvesta Team`,
      html: `<p>Hi ${greeting},</p><p>${htmlMessage}</p><p>Thanks,<br/>The Harvesta Team</p>`,
    });
    sent += 1;
  }
  return sent;
}

export async function sendWeeklySponsorDigest(params: WeeklySponsorDigestParams): Promise<void> {
  if (!isEmailConfigured()) return;
  const photos = params.photoUrls
    .filter(Boolean)
    .map(
      (url) =>
        `<img src="${escapeHtml(url)}" alt="Tree progress photo" style="max-width:100%;border-radius:8px;margin:4px 0;"/>`
    )
    .join('');
  const highlights = params.communityHighlights
    .map((highlight) => `<li>${escapeHtml(highlight)}</li>`)
    .join('');
  await sgMail.send({
    to: params.sponsorEmail,
    from: FROM,
    subject: `Your weekly impact update — ${params.treeCount} trees growing`,
    text: `Hi ${params.sponsorName},\\n\\n${params.periodLabel}: ${params.newTrees} new trees, ${params.treeCount} total trees, and ${params.totalCo2Kg.toFixed(1)} kg CO₂ offset.\\n\\n${params.communityHighlights.join('\\n')}\\n\\nThanks,\\nThe Harvesta Team`,
    html: `<p>Hi ${escapeHtml(params.sponsorName)},</p><p><strong>${escapeHtml(params.periodLabel)}</strong></p><p>${params.newTrees} new trees, ${params.treeCount} total trees, and <strong>${params.totalCo2Kg.toFixed(1)} kg CO₂</strong> offset.</p>${highlights ? `<h3>Community highlights</h3><ul>${highlights}</ul>` : ''}${photos ? `<h3>Tree progress</h3><div>${photos}</div>` : ''}<p>Thanks for helping local communities grow a healthier future.<br/>The Harvesta Team</p>`,
  });
}

export interface JobAcceptedParams {
  sponsorEmail: string;
  sponsorName: string;
  treeId: string;
  planterName: string;
  species: string;
}

export interface PhotoUploadedParams {
  sponsorEmail: string;
  sponsorName: string;
  treeId: string;
  photoUrl: string;
}

export interface TreeVerifiedParams {
  sponsorEmail: string;
  sponsorName: string;
  treeId: string;
  species: string;
  co2KgPerYear: number;
  source?: string;
}

export interface CarbonMilestoneParams {
  sponsorEmail: string;
  sponsorName: string;
  totalCo2Kg: number;
  treeCount: number;
}

export async function sendJobAcceptedEmail(params: JobAcceptedParams): Promise<void> {
  if (!isEmailConfigured()) return;
  const { sponsorEmail, sponsorName, treeId, planterName, species } = params;
  await sgMail.send({
    to: sponsorEmail,
    from: FROM,
    subject: `Your tree planting job has been accepted 🌱`,
    text: `Hi ${sponsorName},\n\n${planterName} has accepted your planting job for tree ${treeId} (${species}).\n\nWe'll notify you as soon as progress photos are uploaded.\n\nThanks,\nThe Harvesta Team`,
    html: `<p>Hi ${sponsorName},</p><p><strong>${planterName}</strong> has accepted your planting job for tree <strong>${treeId}</strong> (${species}).</p><p>We'll notify you as soon as progress photos are uploaded.</p><p>Thanks,<br/>The Harvesta Team</p>`,
  });
}

export interface FieldReportEmailParams {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export async function sendFieldReportEmail(params: FieldReportEmailParams): Promise<void> {
  if (!isEmailConfigured()) return;
  await sgMail.send({ ...params, from: FROM });
}

export async function sendPhotoUploadedEmail(params: PhotoUploadedParams): Promise<void> {
  if (!isEmailConfigured()) return;
  const { sponsorEmail, sponsorName, treeId, photoUrl } = params;
  await sgMail.send({
    to: sponsorEmail,
    from: FROM,
    subject: `Progress photo uploaded for your tree 📸`,
    text: `Hi ${sponsorName},\n\nA new progress photo has been uploaded for your tree ${treeId}.\n\nView photo: ${photoUrl}\n\nThanks,\nThe Harvesta Team`,
    html: `<p>Hi ${sponsorName},</p><p>A new progress photo has been uploaded for your tree <strong>${treeId}</strong>.</p><p><a href="${photoUrl}">View photo</a></p><p>Thanks,<br/>The Harvesta Team</p>`,
  });
}

export async function sendTreeVerifiedEmail(params: TreeVerifiedParams): Promise<void> {
  if (!isEmailConfigured()) return;
  const { sponsorEmail, sponsorName, treeId, species, co2KgPerYear, source } = params;
  const dedupKey = buildTreeVerifiedDedupKey(treeId, sponsorEmail);
  const claimed = await claimNotificationSend({
    dedupKey,
    notificationType: 'tree_verified',
    treeId,
    recipientEmail: sponsorEmail,
    source,
  });
  if (!claimed) {
    return;
  }

  try {
    await sgMail.send({
      to: sponsorEmail,
      from: FROM,
      subject: `Your tree has been verified ✅`,
      text: `Hi ${sponsorName},\n\nYour ${species} tree (${treeId}) has been verified on-chain! It will offset approximately ${co2KgPerYear} kg of CO₂ per year.\n\nThanks,\nThe Harvesta Team`,
      html: `<p>Hi ${sponsorName},</p><p>Your <strong>${species}</strong> tree (<strong>${treeId}</strong>) has been verified on-chain! It will offset approximately <strong>${co2KgPerYear} kg</strong> of CO₂ per year.</p><p>Thanks,<br/>The Harvesta Team</p>`,
    });
  } catch (err) {
    await releaseNotificationClaim(dedupKey);
    throw err;
  }
}

export interface WaitlistNotificationParams {
  sponsorEmail: string;
  sponsorName: string;
  treeId: string;
  species: string;
  region: string;
  estimatedWaitDays: number;
  waitlistId: string;
}

export async function sendWaitlistNotificationEmail(
  params: WaitlistNotificationParams
): Promise<void> {
  if (!isEmailConfigured()) return;
  const { sponsorEmail, sponsorName, treeId, species, region, estimatedWaitDays, waitlistId } =
    params;
  await sgMail.send({
    to: sponsorEmail,
    from: FROM,
    subject: `You're on the waitlist for your ${species} tree 🌿`,
    text: `Hi ${sponsorName},\n\nNo planters are currently available in ${region} for your ${species} tree (${treeId}). We've added you to our waitlist.\n\nEstimated wait: ~${estimatedWaitDays} day${estimatedWaitDays !== 1 ? 's' : ''}.\n\nYou can check your position any time at: ${process.env.NEXT_PUBLIC_APP_URL ?? 'https://harvesta.app'}/api/planting/waitlist/${waitlistId}\n\nWe'll email you the moment a planter accepts your job.\n\nThanks,\nThe Harvesta Team`,
    html: `<p>Hi ${sponsorName},</p><p>No planters are currently available in <strong>${region}</strong> for your <strong>${species}</strong> tree (<strong>${treeId}</strong>). We've added you to our waitlist.</p><p>Estimated wait: <strong>~${estimatedWaitDays} day${estimatedWaitDays !== 1 ? 's' : ''}</strong>.</p><p>You can <a href="${process.env.NEXT_PUBLIC_APP_URL ?? 'https://harvesta.app'}/api/planting/waitlist/${waitlistId}">check your waitlist status</a> at any time.</p><p>We'll email you the moment a planter accepts your job.</p><p>Thanks,<br/>The Harvesta Team</p>`,
  });
}

export async function sendCarbonMilestoneEmail(params: CarbonMilestoneParams): Promise<void> {
  if (!isEmailConfigured()) return;
  const { sponsorEmail, sponsorName, totalCo2Kg, treeCount } = params;
  await sgMail.send({
    to: sponsorEmail,
    from: FROM,
    subject: `Carbon milestone reached 🎉`,
    text: `Hi ${sponsorName},\n\nCongratulations! Your ${treeCount} tree${treeCount !== 1 ? 's' : ''} have now offset a total of ${totalCo2Kg} kg of CO₂.\n\nThanks,\nThe Harvesta Team`,
    html: `<p>Hi ${sponsorName},</p><p>Congratulations! Your <strong>${treeCount}</strong> tree${treeCount !== 1 ? 's' : ''} have now offset a total of <strong>${totalCo2Kg} kg</strong> of CO₂.</p><p>Thanks,<br/>The Harvesta Team</p>`,
  });
}

export interface TreasuryAlertParams {
  to: string;
  address: string;
  assetCode: string;
  balance: number;
  threshold: number;
}

export interface TreasuryDailySummaryParams {
  to: string;
  balances: Array<{ address: string; assetCode: string; balance: number }>;
  threshold: number;
}

export async function sendTreasuryAlertEmail(params: TreasuryAlertParams): Promise<void> {
  if (!isEmailConfigured()) return;
  const { to, address, assetCode, balance, threshold } = params;
  await sgMail.send({
    to,
    from: FROM,
    subject: `Treasury Alert: ${assetCode} balance low ⚠️`,
    text: `Treasury Alert\n\nAddress: ${address}\nAsset: ${assetCode}\nCurrent balance: ${balance}\nThreshold: ${threshold}\n\nAction required: Please review the treasury and take appropriate action.`,
    html: `<p><strong>Treasury Alert</strong></p><p>Address: ${address}<br/>Asset: ${assetCode}<br/>Current balance: <strong>${balance}</strong><br/>Threshold: ${threshold}</p><p>Action required: Please review the treasury and take appropriate action.</p>`,
  });
}

export async function sendTreasuryDailySummaryEmail(
  params: TreasuryDailySummaryParams
): Promise<void> {
  if (!isEmailConfigured()) return;
  const { to, balances, threshold } = params;
  const lines = balances.map((b) => `${b.address} — ${b.assetCode}: ${b.balance}`);
  const htmlLines = balances.map(
    (b) =>
      `<tr><td style="padding:4px 8px;border:1px solid #ddd;">${b.address}</td><td style="padding:4px 8px;border:1px solid #ddd;">${b.assetCode}</td><td style="padding:4px 8px;border:1px solid #ddd;text-align:right;">${b.balance}</td></tr>`
  );
  await sgMail.send({
    to,
    from: FROM,
    subject: `Treasury Daily Summary 📊`,
    text: `Treasury Daily Summary\n\n${lines.join('\n')}\n\nAlert threshold: ${threshold}`,
    html: `<p><strong>Treasury Daily Summary</strong></p><table style="border-collapse:collapse;width:100%;">${htmlLines.join('')}</table><p>Alert threshold: ${threshold}</p>`,
  });
}

export interface DeforestationAlertEmailParams {
  /** Project manager / sponsor recipients. */
  recipients: string[];
  projectName: string;
  projectId: string;
  /** Affected area in hectares. */
  areaHectares: number;
  /** Detection date, YYYY-MM-DD. */
  detectedOn: string;
  confidence: string;
  /** Alert source label, e.g. "Global Forest Watch". */
  source: string;
  /** Absolute or app-relative link to the project page. */
  linkUrl: string;
}

/**
 * Deforestation alert notification — Issue #672.
 * Sent to project managers and sponsors when satellite data detects canopy
 * loss inside a monitored zone. Returns the number of emails accepted by the
 * provider (0 when email is not configured or there are no recipients).
 */
export async function sendDeforestationAlertEmail(
  params: DeforestationAlertEmailParams
): Promise<number> {
  if (!isEmailConfigured() || params.recipients.length === 0) return 0;
  const projectName = escapeHtml(params.projectName);
  const area = params.areaHectares.toLocaleString();
  const subject = `Deforestation alert: canopy loss detected in ${params.projectName}`;
  const text = `Canopy loss detected\n\nProject: ${params.projectName}\nDetected: ${params.detectedOn}\nEstimated affected area: ${area} ha\nConfidence: ${params.confidence}\nSource: ${params.source}\n\nReview the affected area on the project page: ${params.linkUrl}\n\nPlease investigate and coordinate a field response.\n\nThe Harvesta Team`;
  const html = `<p>Canopy loss has been detected inside a monitored protection zone for <strong>${projectName}</strong>.</p><table style="border-collapse:collapse;margin:12px 0;"><tr><td style="padding:4px 12px 4px 0;color:#666;">Detected</td><td style="padding:4px 0;"><strong>${params.detectedOn}</strong></td></tr><tr><td style="padding:4px 12px 4px 0;color:#666;">Affected area</td><td style="padding:4px 0;"><strong>${area} ha</strong></td></tr><tr><td style="padding:4px 12px 4px 0;color:#666;">Confidence</td><td style="padding:4px 0;">${escapeHtml(params.confidence)}</td></tr><tr><td style="padding:4px 12px 4px 0;color:#666;">Source</td><td style="padding:4px 0;">${escapeHtml(params.source)}</td></tr></table><p><a href="${escapeHtml(params.linkUrl)}" style="display:inline-block;background:#00b36b;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;">View affected area on map</a></p><p>Please investigate and coordinate a field response.<br/>The Harvesta Team</p>`;

  let sent = 0;
  for (const recipient of params.recipients) {
    await sgMail.send({ to: recipient, from: FROM, subject, text, html });
    sent += 1;
  }
  return sent;
}

export interface SponsorshipAnniversaryEmailParams {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Pre-computed social copy for the shareable card (issue #1647). */
  shareText?: string;
  shareUrls?: { twitter: string; facebook: string; linkedin: string };
}

/**
 * Sponsorship anniversary reminder — Issue #1647.
 * Sent once per tree on the anniversary of its planting date with the latest
 * health photo, cumulative CO₂ stats and a shareable social card.
 * Returns true when the provider accepted the message.
 */
export async function sendSponsorshipAnniversaryEmail(
  params: SponsorshipAnniversaryEmailParams
): Promise<boolean> {
  if (!isEmailConfigured()) return false;
  await sgMail.send({
    to: params.to,
    from: FROM,
    subject: params.subject,
    text: params.text,
    html: params.html,
  });
  return true;
}

export interface AnnualImpactSummaryEmailParams {
  to: string;
  subject: string;
  text: string;
  html: string;
  shareText?: string;
  shareUrls?: { twitter: string; facebook: string; linkedin: string };
}

/**
 * Annual sponsor impact summary — Issue #1712.
 * Year-in-review email sent on December 20. Returns true when the provider
 * accepted the message.
 */
export async function sendAnnualImpactSummaryEmail(
  params: AnnualImpactSummaryEmailParams
): Promise<boolean> {
  if (!isEmailConfigured()) return false;
  await sgMail.send({
    to: params.to,
    from: FROM,
    subject: params.subject,
    text: params.text,
    html: params.html,
  });
  return true;
}

export interface ForestHealthNewsletterEmailParams {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Signed one-click unsubscribe link (RFC 8058), when configured. */
  unsubscribeUrl?: string | null;
}

/**
 * Monthly forest health newsletter — Issue #1703.
 * Returns true when the provider accepted the message.
 */
export async function sendForestHealthNewsletterEmail(
  params: ForestHealthNewsletterEmailParams
): Promise<boolean> {
  if (!isEmailConfigured()) return false;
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

export interface GiftCertificateEmailParams {
  to: string;
  subject: string;
  text: string;
  html: string;
  pdf: { fileName: string; content: ArrayBuffer };
}

/** Sends a gift sponsorship certificate (Issue #1107) with the PDF attached. */
export async function sendGiftCertificateEmail(
  params: GiftCertificateEmailParams
): Promise<boolean> {
  if (!isEmailConfigured()) return false;
  await sgMail.send({
    to: params.to,
    from: FROM,
    subject: params.subject,
    text: params.text,
    html: params.html,
    attachments: [
      {
        content: Buffer.from(params.pdf.content).toString('base64'),
        filename: params.pdf.fileName,
        type: 'application/pdf',
        disposition: 'attachment',
      },
    ],
  });
  return true;
}

export interface GiftCardEmailParams {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** Sends a tree sponsorship gift card email with redemption code and personalised message. */
export async function sendGiftCardEmail(params: GiftCardEmailParams): Promise<boolean> {
  if (!isEmailConfigured()) return false;
  await sgMail.send({
    to: params.to,
    from: FROM,
    subject: params.subject,
    text: params.text,
    html: params.html,
  });
  return true;
}

export interface EmployeeTreeAssignmentParams {
  employeeName: string;
  employeeEmail: string;
  companyName: string;
  department?: string;
  treeCount: number;
  treeCodes: string[];
  orderNumber: string;
  primaryColor?: string;
}

/**
 * Notifies an employee that their employer has sponsored trees in their name as
 * part of a corporate HR programme. Returns false when email is not configured.
 */
export async function sendEmployeeTreeAssignmentEmail(
  params: EmployeeTreeAssignmentParams
): Promise<boolean> {
  if (!isEmailConfigured()) return false;

  const {
    employeeName,
    employeeEmail,
    companyName,
    department,
    treeCount,
    treeCodes,
    orderNumber,
  } = params;
  const codes = treeCodes.slice(0, 10).join(', ');
  const extra = treeCodes.length > 10 ? ` and ${treeCodes.length - 10} more` : '';
  const departmentLine = department ? ` Department: ${department}.` : '';
  const accentColor = params.primaryColor ?? '#166534';

  const text = [
    `Hi ${employeeName},`,
    '',
    `${companyName} has sponsored ${treeCount} verified tree${treeCount === 1 ? '' : 's'} in your name as part of their reforestation programme.${departmentLine}`,
    '',
    `Your tree codes: ${codes}${extra}.`,
    `Order reference: ${orderNumber}.`,
    '',
    'You can follow the growth of your trees on the Harvesta corporate impact dashboard.',
    '',
    'Thanks,',
    'The Harvesta Team',
  ].join('\n');

  const html = `<p>Hi ${escapeHtml(employeeName)},</p><p><strong>${escapeHtml(companyName)}</strong> has sponsored <strong>${treeCount}</strong> verified tree${treeCount === 1 ? '' : 's'} in your name as part of their reforestation programme.${department ? ` Department: ${escapeHtml(department)}.` : ''}</p><p>Your tree codes: <code>${escapeHtml(codes)}</code>${extra ? ` and ${treeCodes.length - 10} more` : ''}</p><p>Order reference: <strong>${escapeHtml(orderNumber)}</strong></p><p>You can follow the growth of your trees on the Harvesta corporate impact dashboard.</p><p style="color:${escapeHtml(accentColor)}">Thanks,<br/>The Harvesta Team</p>`;

  await sgMail.send({
    to: employeeEmail,
    from: FROM,
    subject: `${companyName} sponsored ${treeCount} tree${treeCount === 1 ? '' : 's'} for you 🌱`,
    text,
    html,
  });
  return true;
}
