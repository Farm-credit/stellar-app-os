import { beforeEach, describe, expect, it, vi } from 'vitest';

const { configuredMock, authorizedMock, listMock, accuracyMock } = vi.hoisted(() => ({
  configuredMock: vi.fn(),
  authorizedMock: vi.fn(),
  listMock: vi.fn(),
  accuracyMock: vi.fn(),
}));

vi.mock('@/lib/tree-health/field-team-auth', () => ({
  fieldTeamApiConfigured: configuredMock,
  isAuthorizedFieldTeamRequest: authorizedMock,
}));

vi.mock('@/lib/tree-health/image-prediction', () => ({
  getTreeHealthPredictionAccuracy: accuracyMock,
  listPendingTreeHealthPredictions: listMock,
}));

import { GET } from './route';

describe('GET /api/field-team/tree-health-predictions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    configuredMock.mockReturnValue(true);
    authorizedMock.mockReturnValue(true);
    listMock.mockResolvedValue([{ id: 'prediction-1', predictedIssue: 'disease' }]);
    accuracyMock.mockResolvedValue({ reviewed: 4, correct: 3, accuracy: 75 });
  });

  it('requires field-team access configuration and a valid bearer token', async () => {
    configuredMock.mockReturnValue(false);
    const unconfigured = await GET(new Request('http://localhost'));
    expect(unconfigured.status).toBe(503);

    configuredMock.mockReturnValue(true);
    authorizedMock.mockReturnValue(false);
    const unauthorized = await GET(new Request('http://localhost'));
    expect(unauthorized.status).toBe(401);
    expect(listMock).not.toHaveBeenCalled();
  });

  it('returns pending predictions with accuracy metrics', async () => {
    const response = await GET(
      new Request('http://localhost/api/field-team/tree-health-predictions', {
        headers: { authorization: 'Bearer field-token' },
      })
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    await expect(response.json()).resolves.toEqual({
      predictions: [{ id: 'prediction-1', predictedIssue: 'disease' }],
      accuracy: { reviewed: 4, correct: 3, accuracy: 75 },
    });
  });
});
