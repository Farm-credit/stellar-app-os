/**
 * Monthly forest health newsletter worker — Issue #1703
 *
 * Starts editions whose scheduled time has passed and sends their pending
 * deliveries in batches, each personalised with the sponsor's own trees.
 *
 * Usage:
 *   pnpm email:forest-newsletter:send                          # single pass (--once)
 *   tsx lib/workers/forest-health-newsletter.ts --interval     # every 5 minutes
 */
import { getPool } from '@/lib/db/client';
import { sendForestHealthNewsletterEmail } from '@/lib/email/sendgrid';
import logger from '@/lib/logger';
import {
  createPgDispatchDeps,
  runNewsletterDispatch,
} from '@/lib/newsletter/forest-health/dispatch';

const FIVE_MINUTES_MS = 5 * 60 * 1000;

export async function runForestHealthNewsletterPass(): Promise<void> {
  const deps = createPgDispatchDeps(getPool(), sendForestHealthNewsletterEmail);
  const summary = await runNewsletterDispatch(deps);
  logger.info('[forest-newsletter] pass complete', { ...summary });
}

async function main(): Promise<void> {
  await runForestHealthNewsletterPass();
  if (process.argv.includes('--once')) return;
  setInterval(() => {
    void runForestHealthNewsletterPass().catch((error) => {
      logger.error('[forest-newsletter] pass failed', error);
    });
  }, FIVE_MINUTES_MS);
}

if (process.argv.includes('--once') || process.argv.includes('--interval')) {
  main()
    .then(() => {
      if (process.argv.includes('--once')) process.exit(0);
    })
    .catch((error) => {
      logger.error('[forest-newsletter] worker crashed', error);
      process.exit(1);
    });
}
