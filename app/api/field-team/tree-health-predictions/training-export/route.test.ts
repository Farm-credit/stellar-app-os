import { beforeEach, describe, expect, it, vi } from 'vitest';

const { configuredMock, authorizedMock, exportMock } = vi.hoisted(() => ({
  configuredMock: vi.fn(),
  authorizedMock: vi.fn(),
  exportMock: vi.fn(),
}));

vi.mock('@/lib/tree-health/field-team-auth', () => ({
  fieldTeamApiConfigured: configuredMock,
  isAuthorizedFieldTeamRequest: authorizedMock,
}));

vi.mock('@/lib/tree-health/image-prediction', () => ({
  exportReviewedTreeHealthSamples: exportMock,
}));

import { GET } from './route';

describe('GET /api/field-team/tree-health-predictions/training-export', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    configuredMock.mockReturnValue(true);
    authorizedMock.mockReturnValue(true);
    exportMock.mockResolvedValue([
      {
        treeId: 'tree-1',
        imageUrl: 'https://images.example.test/tree.jpg',
        predictedIssue: 'disease',
        correctedIssue: 'pest_damage',
        confidence: 62,
        modelVersion: 'version-2',
        reviewedAt: '2026-11-20T10:00:00.000Z',
      },
    ]);
  });

  it('requires field-team authorization', async () => {
    authorizedMock.mockReturnValue(false);
    const response = await GET(new Request('http://localhost'));
    expect(response.status).toBe(401);
    expect(exportMock).not.toHaveBeenCalled();
  });

  it('exports reviewed corrections as a downloadable training dataset', async () => {
    const response = await GET(
      new Request('http://localhost/api/field-team/tree-health-predictions/training-export', {
        headers: { authorization: 'Bearer field-token' },
      })
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('content-disposition')).toContain(
      'tree-health-training-corrections.json'
    );
    await expect(response.json()).resolves.toMatchObject({
      count: 1,
      samples: [{ treeId: 'tree-1', correctedIssue: 'pest_damage' }],
    });
  });
});
