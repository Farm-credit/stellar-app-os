import { describe, expect, it, vi } from 'vitest';

import {
  MAX_DELIVERY_ATTEMPTS,
  runNewsletterDispatch,
  type ClaimedDelivery,
  type DispatchDeps,
} from '../dispatch';

const delivery = (overrides: Partial<ClaimedDelivery> = {}): ClaimedDelivery => ({
  id: 1,
  wallet: 'GWALLET1',
  email: 'alice@example.org',
  attempts: 0,
  stillOptedIn: true,
  newsletterId: 'nl-1',
  content: {
    edition: '2026-12',
    subject: 'December in the forest',
    platformNews: 'News',
    featuredStory: '',
    speciesSpotlight: '',
    conservationTip: '',
  },
  ...overrides,
});

function deps(claimed: ClaimedDelivery[], overrides: Partial<DispatchDeps> = {}) {
  return {
    startDueNewsletters: vi.fn(async () => ['nl-1']),
    claimDeliveries: vi.fn(async () => claimed),
    treeSummary: vi.fn(async () => ({
      totalTrees: 1,
      updates: [
        {
          treeRef: 'HRV-1',
          species: 'Teak',
          region: null,
          headline: 'Verified this month',
          heightCm: null,
          photoUrl: null,
        },
      ],
    })),
    markSent: vi.fn(async () => undefined),
    markFailed: vi.fn(async () => undefined),
    markSkipped: vi.fn(async () => undefined),
    finalizeNewsletters: vi.fn(async () => undefined),
    send: vi.fn(async () => true),
    ...overrides,
  } satisfies DispatchDeps;
}

describe('forest health newsletter dispatch (#1703)', () => {
  it('sends each subscriber a copy personalised with their own trees', async () => {
    const d = deps([delivery(), delivery({ id: 2, wallet: 'GWALLET2', email: 'bob@example.org' })]);
    const summary = await runNewsletterDispatch(d, { now: new Date('2026-12-01T09:00:00Z') });

    expect(summary).toEqual({ started: 1, sent: 2, failed: 0, skipped: 0 });
    expect(d.startDueNewsletters).toHaveBeenCalledWith(new Date('2026-12-01T09:00:00Z'));
    expect(d.treeSummary).toHaveBeenCalledWith('GWALLET1', '2026-12');
    expect(d.treeSummary).toHaveBeenCalledWith('GWALLET2', '2026-12');
    const message = vi.mocked(d.send).mock.calls[0][0];
    expect(message.to).toBe('alice@example.org');
    expect(message.text).toContain('HRV-1');
    expect(message.unsubscribeUrl).toContain('wallet=GWALLET1');
    expect(d.markSent).toHaveBeenCalledWith(1);
    expect(d.finalizeNewsletters).toHaveBeenCalledTimes(1);
  });

  it('skips sponsors who opted out after the edition started', async () => {
    const d = deps([delivery({ stillOptedIn: false })]);
    const summary = await runNewsletterDispatch(d);
    expect(summary.skipped).toBe(1);
    expect(d.send).not.toHaveBeenCalled();
    expect(d.markSkipped).toHaveBeenCalledWith(1);
  });

  it('retries failures until the attempt limit', async () => {
    const d = deps([delivery(), delivery({ id: 2, attempts: MAX_DELIVERY_ATTEMPTS - 1 })], {
      send: vi.fn(async () => Promise.reject(new Error('SMTP down'))),
    });
    const summary = await runNewsletterDispatch(d);
    expect(summary.failed).toBe(2);
    expect(d.markFailed).toHaveBeenCalledWith(1, 'SMTP down', true);
    expect(d.markFailed).toHaveBeenCalledWith(2, 'SMTP down', false);
    expect(d.markSent).not.toHaveBeenCalled();
  });

  it('treats an unconfigured mail provider as a failure, not a send', async () => {
    const d = deps([delivery()], { send: vi.fn(async () => false) });
    const summary = await runNewsletterDispatch(d);
    expect(summary).toMatchObject({ sent: 0, failed: 1 });
    expect(d.markSent).not.toHaveBeenCalled();
  });

  it('clamps the batch size', async () => {
    const d = deps([]);
    await runNewsletterDispatch(d, { batchSize: 10_000 });
    expect(d.claimDeliveries).toHaveBeenCalledWith(200);
  });
});
