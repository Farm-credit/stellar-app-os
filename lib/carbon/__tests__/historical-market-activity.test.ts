import { describe, expect, it, vi } from 'vitest';

import { createPgMarketActivitySource } from '../historical-market-activity';

describe('Postgres market activity source (#1285)', () => {
  it('queries settled purchases and retirements and maps numeric columns', async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({
        rows: [
          {
            day: '2026-08-02',
            buyer: 'GA',
            project_id: 'PROJ-002',
            project_type: null,
            purchased: '10.0000',
            retired: '0',
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          { buyer: 'GA', project_id: 'PROJ-002', project_type: null, first_day: '2026-03-01' },
        ],
      });

    const activity = await createPgMarketActivitySource({ query } as never).load(
      '2026-07-01',
      '2026-09-30'
    );

    expect(activity.rows).toEqual([
      {
        day: '2026-08-02',
        buyer: 'GA',
        projectId: 'PROJ-002',
        projectType: null,
        purchased: 10,
        retired: 0,
      },
    ]);
    expect(activity.firstSeen).toEqual([
      { buyer: 'GA', projectId: 'PROJ-002', projectType: null, firstDay: '2026-03-01' },
    ]);

    const [rowsSql, rowsParams] = query.mock.calls[0];
    expect(rowsSql).toContain("status = 'submitted'");
    expect(rowsSql).toContain('retirement_receipts');
    // The end bound is exclusive: the day after `to`.
    expect(rowsParams).toEqual(['2026-07-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z']);
    expect(query.mock.calls[1][1]).toEqual(['2026-10-01T00:00:00.000Z']);
  });
});
