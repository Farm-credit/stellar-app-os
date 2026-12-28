/**
 * Seasonal tree update worker — Issue #1628
 *
 * Runs daily and emails every sponsor whose tree is due a seasonal update:
 * at least three months (or their chosen cadence) since the previous update,
 * with fresh field team data on file.
 *
 * Usage:
 *   pnpm email:seasonal-updates:send                    # single run, then exit (--once)
 *   tsx lib/workers/seasonal-updates.ts --interval      # loop every 24 hours
 */

import { notifySeasonalUpdatesForFieldSubmission } from '@/lib/sponsorship/seasonal-update';

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

/** Run one pass and log a compact summary. */
export async function runSeasonalUpdatePass(now = new Date()): Promise<void> {
  const summary = await notifySeasonalUpdatesForFieldSubmission({ now });
  console.info(
    `[seasonal-updates] due=${summary.due} sent=${summary.sent} skipped=${summary.skipped} optedOut=${summary.optedOut}`
  );
}

async function main(): Promise<void> {
  const once = process.argv.includes('--once');

  await runSeasonalUpdatePass();
  if (once) return;

  const timer = setInterval(() => {
    void runSeasonalUpdatePass().catch((error) => {
      console.error('[seasonal-updates] pass failed:', error);
    });
  }, TWENTY_FOUR_HOURS_MS);
  timer.unref?.();
}

if (process.argv.includes('--once') || process.argv.includes('--interval')) {
  main().catch((error) => {
    console.error('[seasonal-updates] worker crashed:', error);
    process.exitCode = 1;
  });
}
