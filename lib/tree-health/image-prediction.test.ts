import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { queryMock } = vi.hoisted(() => ({ queryMock: vi.fn() }));

vi.mock('@/lib/db/client', () => ({
  getPool: () => ({ query: queryMock }),
}));

import {
  getTreeHealthPredictionAccuracy,
  listPendingTreeHealthPredictions,
  predictTreeHealthFromUrl,
  saveTreeHealthPrediction,
} from './image-prediction';

const predictionRow = {
  id: 'prediction-1',
  tree_id: 'tree-1',
  checkin_id: 'checkin-1',
  status: 'review_required' as const,
  predicted_issue: 'disease' as const,
  confidence: '88.5',
  model_version: 'version-3',
  reviewer_correction: null,
  reviewed_by: null,
  reviewed_at: null,
  created_at: '2026-11-20T10:00:00.000Z',
};

describe('tree health image predictions', () => {
  const originalModelArn = process.env.AWS_REKOGNITION_TREE_HEALTH_MODEL_ARN;

  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.AWS_REKOGNITION_TREE_HEALTH_MODEL_ARN;
  });

  afterEach(() => {
    if (originalModelArn === undefined) delete process.env.AWS_REKOGNITION_TREE_HEALTH_MODEL_ARN;
    else process.env.AWS_REKOGNITION_TREE_HEALTH_MODEL_ARN = originalModelArn;
  });

  it('returns a visible unavailable status if no custom model is configured', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await expect(predictTreeHealthFromUrl('https://example.test/tree.jpg')).resolves.toEqual({
      status: 'model_unavailable',
      predictedIssue: null,
      confidence: null,
      modelVersion: null,
    });
    expect(warning).toHaveBeenCalledOnce();
    warning.mockRestore();
  });

  it('persists a prediction and maps database fields for the review queue', async () => {
    queryMock.mockResolvedValueOnce({ rows: [predictionRow] }).mockResolvedValueOnce({
      rows: [{ ...predictionRow, image_url: 'https://images.example.test/tree.jpg' }],
    });
    const saved = await saveTreeHealthPrediction({
      treeId: 'tree-1',
      checkInId: 'checkin-1',
      prediction: {
        status: 'review_required',
        predictedIssue: 'disease',
        confidence: 88.5,
        modelVersion: 'version-3',
      },
    });
    const pending = await listPendingTreeHealthPredictions();

    expect(saved).toMatchObject({ id: 'prediction-1', treeId: 'tree-1', confidence: 88.5 });
    expect(pending[0]).toMatchObject({
      id: 'prediction-1',
      imageUrl: 'https://images.example.test/tree.jpg',
      predictedIssue: 'disease',
    });
    expect(queryMock).toHaveBeenCalledTimes(2);
  });

  it('computes accuracy only from reviewed predictions', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ reviewed: '5', correct: '4' }] });
    await expect(getTreeHealthPredictionAccuracy()).resolves.toEqual({
      reviewed: 5,
      correct: 4,
      accuracy: 80,
    });
  });
});
