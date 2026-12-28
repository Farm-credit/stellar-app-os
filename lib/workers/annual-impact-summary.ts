/**
 * Annual sponsor impact summary worker — Issue #1712
 *
 * Runs daily; on December 20 (UTC) emails every sponsor a year-in-review
 * summary with a shareable impact image. On every other day it is a no-op,
 * and each sponsor is emailed at most once per year.
 *
 * Usage:
 *   pnpm email:annual-impact:send                          # single run, then exit (--once)
 *   tsx lib/workers/annual-impact-summary.ts --interval    # check every 24 hours
 *   tsx lib/workers/annual-impact-summary.ts --once --force  # send now, whatever the date
 */

import { sendAnnualImpactSummaries } from '@/lib/sponsorship/annual-impact';

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

/** Run one pass and log a compact summary. */
export async function runAnnualImpactPass(now = new Date(), force = false): Promise<void> {
  const summary = await sendAnnualImpactSummaries({ now, force });
  if (!summary.sendDay && !force) {
    console.info('[annual-impact] not the send day (Dec 20 UTC); nothing to do');
    return;
  }
  console.info(
    `[annual-impact] eligible=${summary.eligible} sent=${summary.sent} skipped=${summary.skipped}`
  );
}

async function main(): Promise<void> {
  const once = process.argv.includes('--once');
  const force = process.argv.includes('--force');

  await runAnnualImpactPass(new Date(), force);
  if (once) return;

  const timer = setInterval(() => {
    void runAnnualImpactPass().catch((error) => {
      console.error('[annual-impact] pass failed:', error);
    });
  }, TWENTY_FOUR_HOURS_MS);
  timer.unref?.();
}

if (process.argv.includes('--once') || process.argv.includes('--interval')) {
  main().catch((error) => {
    console.error('[annual-impact] worker crashed:', error);
    process.exitCode = 1;
  });
}
