import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';

const { mockSend, mockSetApiKey } = vi.hoisted(() => ({
  mockSend: vi.fn(),
  mockSetApiKey: vi.fn(),
}));

vi.mock('@sendgrid/mail', () => ({
  default: {
    send: mockSend,
    setApiKey: mockSetApiKey,
  },
}));

describe('tree verification email deduplication', () => {
  beforeEach(async () => {
    vi.resetModules();
    mockSend.mockReset();
    mockSend.mockResolvedValue([{ statusCode: 202 }]);
    process.env.SENDGRID_API_KEY = 'SG.test-key';
    delete process.env.DATABASE_URL;
  });

  it('sends only one email when both db_trigger and webhook fire for the same tree', async () => {
    const { sendTreeVerifiedEmail } = await import('@/lib/email/sendgrid');
    const { resetInMemoryDedupStore } = await import('@/lib/email/notification-dedup');
    resetInMemoryDedupStore();

    const baseParams = {
      sponsorEmail: 'sponsor@example.com',
      sponsorName: 'Ada',
      treeId: 'tree-101',
      species: 'Moringa',
      co2KgPerYear: 22,
    };

    await sendTreeVerifiedEmail({ ...baseParams, source: 'db_trigger' });
    await sendTreeVerifiedEmail({ ...baseParams, source: 'webhook' });

    expect(mockSend).toHaveBeenCalledTimes(1);
  });

  it('deduplicates case-insensitively and ignores surrounding whitespace', async () => {
    const { sendTreeVerifiedEmail } = await import('@/lib/email/sendgrid');
    const { resetInMemoryDedupStore } = await import('@/lib/email/notification-dedup');
    resetInMemoryDedupStore();

    await sendTreeVerifiedEmail({
      sponsorEmail: 'Sponsor@Example.com',
      sponsorName: 'Ada',
      treeId: 'tree-202',
      species: 'Acacia',
      co2KgPerYear: 18,
      source: 'db_trigger',
    });

    await sendTreeVerifiedEmail({
      sponsorEmail: '  sponsor@example.com  ',
      sponsorName: 'Ada',
      treeId: ' tree-202 ',
      species: 'Acacia',
      co2KgPerYear: 18,
      source: 'webhook',
    });

    expect(mockSend).toHaveBeenCalledTimes(1);
  });

  it('deduplicates concurrent calls for the same tree verification', async () => {
    const { sendTreeVerifiedEmail } = await import('@/lib/email/sendgrid');
    const { resetInMemoryDedupStore } = await import('@/lib/email/notification-dedup');
    resetInMemoryDedupStore();

    const params = {
      sponsorEmail: 'concurrent@example.com',
      sponsorName: 'Sam',
      treeId: 'tree-303',
      species: 'Baobab',
      co2KgPerYear: 35,
    };

    await Promise.all([
      sendTreeVerifiedEmail({ ...params, source: 'db_trigger' }),
      sendTreeVerifiedEmail({ ...params, source: 'webhook' }),
    ]);

    expect(mockSend).toHaveBeenCalledTimes(1);
  });

  it('sends separate emails for different trees or different sponsors', async () => {
    const { sendTreeVerifiedEmail } = await import('@/lib/email/sendgrid');
    const { resetInMemoryDedupStore } = await import('@/lib/email/notification-dedup');
    resetInMemoryDedupStore();

    await sendTreeVerifiedEmail({
      sponsorEmail: 'a@example.com',
      sponsorName: 'Alice',
      treeId: 'tree-401',
      species: 'Neem',
      co2KgPerYear: 20,
    });

    await sendTreeVerifiedEmail({
      sponsorEmail: 'a@example.com',
      sponsorName: 'Alice',
      treeId: 'tree-402',
      species: 'Neem',
      co2KgPerYear: 20,
    });

    await sendTreeVerifiedEmail({
      sponsorEmail: 'b@example.com',
      sponsorName: 'Bob',
      treeId: 'tree-401',
      species: 'Neem',
      co2KgPerYear: 20,
    });

    expect(mockSend).toHaveBeenCalledTimes(3);
  });

  it('releases the dedup claim if SendGrid fails so a retry can succeed', async () => {
    const { sendTreeVerifiedEmail } = await import('@/lib/email/sendgrid');
    const { resetInMemoryDedupStore } = await import('@/lib/email/notification-dedup');
    resetInMemoryDedupStore();

    mockSend.mockRejectedValueOnce(new Error('SendGrid transient 503'));

    const params = {
      sponsorEmail: 'retry@example.com',
      sponsorName: 'Grace',
      treeId: 'tree-505',
      species: 'Shea',
      co2KgPerYear: 25,
    };

    await expect(sendTreeVerifiedEmail(params)).rejects.toThrow('SendGrid transient 503');

    await sendTreeVerifiedEmail(params);
    expect(mockSend).toHaveBeenCalledTimes(2);
  });

  it('uses PostgreSQL ON CONFLICT DO NOTHING when a pool is provided', async () => {
    const {
      buildTreeVerifiedDedupKey,
      claimNotificationSend,
      releaseNotificationClaim,
      resetInMemoryDedupStore,
    } = await import('@/lib/email/notification-dedup');
    resetInMemoryDedupStore();

    const dedupKey = buildTreeVerifiedDedupKey('tree-606', 'db@example.com');
    const mockQuery = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ dedup_key: dedupKey }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });
    const mockPool = { query: mockQuery } as unknown as Pool;

    const first = await claimNotificationSend(
      {
        dedupKey,
        notificationType: 'tree_verified',
        treeId: 'tree-606',
        recipientEmail: 'db@example.com',
        source: 'db_trigger',
      },
      mockPool
    );
    expect(first).toBe(true);

    // Simulate another process where in-memory set is empty, but DB already has the row.
    resetInMemoryDedupStore();
    const second = await claimNotificationSend(
      {
        dedupKey,
        notificationType: 'tree_verified',
        treeId: 'tree-606',
        recipientEmail: 'db@example.com',
        source: 'webhook',
      },
      mockPool
    );
    expect(second).toBe(false);

    await releaseNotificationClaim(dedupKey, mockPool);
    expect(mockQuery).toHaveBeenCalledTimes(3);
    expect(mockQuery.mock.calls[0][0]).toContain('ON CONFLICT (dedup_key) DO NOTHING');
    expect(mockQuery.mock.calls[2][0]).toContain('DELETE FROM email_notification_dedup');
  });
});
