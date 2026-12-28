import { beforeEach, describe, expect, it, vi } from 'vitest';

const { configuredMock, authorizedMock, correctMock } = vi.hoisted(() => ({
  configuredMock: vi.fn(),
  authorizedMock: vi.fn(),
  correctMock: vi.fn(),
}));

vi.mock('@/lib/tree-health/field-team-auth', () => ({
  fieldTeamApiConfigured: configuredMock,
  isAuthorizedFieldTeamRequest: authorizedMock,
}));

vi.mock('@/lib/tree-health/image-prediction', () => ({
  correctTreeHealthPrediction: correctMock,
}));

import { PATCH } from './route';

const context = { params: Promise.resolve({ predictionId: 'prediction-1' }) };
const request = (body: unknown) =>
  new Request('http://localhost/api/field-team/tree-health-predictions/prediction-1', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', authorization: 'Bearer field-token' },
    body: JSON.stringify(body),
  });

describe('PATCH /api/field-team/tree-health-predictions/[predictionId]', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    configuredMock.mockReturnValue(true);
    authorizedMock.mockReturnValue(true);
    correctMock.mockResolvedValue({
      id: 'prediction-1',
      reviewerCorrection: 'pest_damage',
      reviewedBy: 'Field Reviewer',
    });
  });

  it('rejects unauthorized and invalid corrections', async () => {
    authorizedMock.mockReturnValue(false);
    const unauthorized = await PATCH(
      request({ treeId: 'tree-1', reviewer: 'Field Reviewer', correction: 'pest_damage' }),
      context
    );
    expect(unauthorized.status).toBe(401);

    authorizedMock.mockReturnValue(true);
    const invalid = await PATCH(
      request({ treeId: 'tree-1', reviewer: 'Field Reviewer', correction: 'unknown' }),
      context
    );
    expect(invalid.status).toBe(400);
    expect(correctMock).not.toHaveBeenCalled();
  });

  it('records a valid field-team correction', async () => {
    const response = await PATCH(
      request({ treeId: 'tree-1', reviewer: ' Field Reviewer ', correction: 'pest_damage' }),
      context
    );
    expect(response.status).toBe(200);
    expect(correctMock).toHaveBeenCalledWith({
      treeId: 'tree-1',
      predictionId: 'prediction-1',
      reviewedBy: 'Field Reviewer',
      correction: 'pest_damage',
    });
    await expect(response.json()).resolves.toMatchObject({
      prediction: { reviewerCorrection: 'pest_damage' },
    });
  });
});
