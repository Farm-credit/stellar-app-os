import { getPool } from '@/lib/db/client';

export type TreeHealthIssue = 'pest_damage' | 'drought_stress' | 'disease' | 'healthy';
export type TreeHealthPredictionStatus =
  'review_required' | 'no_issue_detected' | 'model_unavailable';

export interface TreeHealthImagePrediction {
  id: string;
  treeId: string;
  checkInId: string;
  status: TreeHealthPredictionStatus;
  predictedIssue: TreeHealthIssue | null;
  confidence: number | null;
  modelVersion: string | null;
  reviewerCorrection: TreeHealthIssue | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface TreeHealthPredictionReviewItem extends TreeHealthImagePrediction {
  imageUrl: string;
}

interface CustomLabel {
  Name?: string;
  Confidence?: number;
}

interface DetectCustomLabelsOutput {
  CustomLabels?: CustomLabel[];
}

const ISSUE_ALIASES: Record<string, TreeHealthIssue> = {
  pest: 'pest_damage',
  pest_damage: 'pest_damage',
  insect_damage: 'pest_damage',
  drought: 'drought_stress',
  drought_stress: 'drought_stress',
  water_stress: 'drought_stress',
  disease: 'disease',
  fungal_disease: 'disease',
  healthy: 'healthy',
  no_issue: 'healthy',
};

function normalizeLabel(label: string): TreeHealthIssue | null {
  return (
    ISSUE_ALIASES[
      label
        .toLowerCase()
        .trim()
        .replace(/[\s-]+/g, '_')
    ] ?? null
  );
}

export async function predictTreeHealthFromUrl(imageUrl: string): Promise<{
  status: TreeHealthPredictionStatus;
  predictedIssue: TreeHealthIssue | null;
  confidence: number | null;
  modelVersion: string | null;
}> {
  const modelArn = process.env.AWS_REKOGNITION_TREE_HEALTH_MODEL_ARN;
  if (!modelArn) {
    console.warn('[tree-health-ai] Custom Labels model ARN is not configured; prediction skipped.');
    return {
      status: 'model_unavailable',
      predictedIssue: null,
      confidence: null,
      modelVersion: null,
    };
  }

  try {
    const response = await fetch(imageUrl);
    if (!response.ok) throw new Error(`Image fetch returned ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const moduleName = '@aws-sdk/client-rekognition';
    const rekognition = (await import(moduleName)) as {
      RekognitionClient: new (config: Record<string, unknown>) => {
        send: (command: unknown) => Promise<DetectCustomLabelsOutput>;
      };
      DetectCustomLabelsCommand: new (input: Record<string, unknown>) => unknown;
    };
    const client = new rekognition.RekognitionClient({
      region: process.env.AWS_REGION || 'us-east-1',
    });
    const result = await client.send(
      new rekognition.DetectCustomLabelsCommand({
        Image: { Bytes: bytes },
        ProjectVersionArn: modelArn,
        MinConfidence: 50,
        MaxResults: 10,
      })
    );
    const candidates = (result.CustomLabels ?? [])
      .map((label) => ({
        issue: normalizeLabel(label.Name ?? ''),
        confidence: label.Confidence ?? 0,
      }))
      .filter(
        (candidate): candidate is { issue: TreeHealthIssue; confidence: number } =>
          candidate.issue !== null
      )
      .sort((a, b) => b.confidence - a.confidence);
    const best = candidates[0];
    return {
      status: best && best.issue !== 'healthy' ? 'review_required' : 'no_issue_detected',
      predictedIssue: best?.issue ?? null,
      confidence: best ? Math.round(best.confidence * 100) / 100 : null,
      modelVersion: modelArn.split('/').at(-1) ?? modelArn,
    };
  } catch (error) {
    console.error('[tree-health-ai] Image prediction failed:', error);
    return {
      status: 'model_unavailable',
      predictedIssue: null,
      confidence: null,
      modelVersion: null,
    };
  }
}

interface PredictionRow {
  id: string;
  tree_id: string;
  checkin_id: string;
  status: TreeHealthPredictionStatus;
  predicted_issue: TreeHealthIssue | null;
  confidence: number | null;
  model_version: string | null;
  reviewer_correction: TreeHealthIssue | null;
  reviewed_by: string | null;
  reviewed_at: Date | string | null;
  created_at: Date | string;
}

function mapPrediction(row: PredictionRow): TreeHealthImagePrediction {
  return {
    id: row.id,
    treeId: row.tree_id,
    checkInId: row.checkin_id,
    status: row.status,
    predictedIssue: row.predicted_issue,
    confidence: row.confidence === null ? null : Number(row.confidence),
    modelVersion: row.model_version,
    reviewerCorrection: row.reviewer_correction,
    reviewedBy: row.reviewed_by,
    reviewedAt: row.reviewed_at ? new Date(row.reviewed_at).toISOString() : null,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

export async function saveTreeHealthPrediction(input: {
  treeId: string;
  checkInId: string;
  prediction: Awaited<ReturnType<typeof predictTreeHealthFromUrl>>;
}): Promise<TreeHealthImagePrediction> {
  const { rows } = await getPool().query<PredictionRow>(
    `INSERT INTO tree_health_image_predictions
       (tree_id, checkin_id, status, predicted_issue, confidence, model_version)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (checkin_id) DO UPDATE SET
       status = EXCLUDED.status, predicted_issue = EXCLUDED.predicted_issue,
       confidence = EXCLUDED.confidence, model_version = EXCLUDED.model_version,
       created_at = NOW()
     RETURNING id, tree_id, checkin_id, status, predicted_issue, confidence,
       model_version, reviewer_correction, reviewed_by, reviewed_at, created_at`,
    [
      input.treeId,
      input.checkInId,
      input.prediction.status,
      input.prediction.predictedIssue,
      input.prediction.confidence,
      input.prediction.modelVersion,
    ]
  );
  return mapPrediction(rows[0]);
}

export async function listTreeHealthPredictions(
  treeId: string
): Promise<TreeHealthImagePrediction[]> {
  const { rows } = await getPool().query<PredictionRow>(
    `SELECT id, tree_id, checkin_id, status, predicted_issue, confidence, model_version,
       reviewer_correction, reviewed_by, reviewed_at, created_at
       FROM tree_health_image_predictions WHERE tree_id = $1 ORDER BY created_at DESC LIMIT 120`,
    [treeId]
  );
  return rows.map(mapPrediction);
}

export async function correctTreeHealthPrediction(input: {
  treeId: string;
  predictionId: string;
  correction: TreeHealthIssue;
  reviewedBy: string;
}): Promise<TreeHealthImagePrediction | null> {
  const { rows } = await getPool().query<PredictionRow>(
    `UPDATE tree_health_image_predictions
       SET reviewer_correction = $3, reviewed_by = $4, reviewed_at = NOW()
     WHERE id = $1 AND tree_id = $2
     RETURNING id, tree_id, checkin_id, status, predicted_issue, confidence,
       model_version, reviewer_correction, reviewed_by, reviewed_at, created_at`,
    [input.predictionId, input.treeId, input.correction, input.reviewedBy]
  );
  return rows[0] ? mapPrediction(rows[0]) : null;
}

export async function listPendingTreeHealthPredictions(): Promise<
  TreeHealthPredictionReviewItem[]
> {
  const { rows } = await getPool().query<PredictionRow & { image_url: string }>(
    `SELECT p.id, p.tree_id, p.checkin_id, p.status, p.predicted_issue, p.confidence,
       p.model_version, p.reviewer_correction, p.reviewed_by, p.reviewed_at, p.created_at,
       c.image_url
       FROM tree_health_image_predictions p
       JOIN tree_monthly_checkins c ON c.id = p.checkin_id
       WHERE p.status <> 'model_unavailable' AND p.reviewed_at IS NULL
       ORDER BY p.created_at DESC LIMIT 100`
  );
  return rows.map((row) => ({ ...mapPrediction(row), imageUrl: row.image_url }));
}

export async function getTreeHealthPredictionAccuracy(): Promise<{
  reviewed: number;
  correct: number;
  accuracy: number | null;
}> {
  const { rows } = await getPool().query<{ reviewed: string; correct: string }>(
    `SELECT COUNT(*)::text AS reviewed,
       COUNT(*) FILTER (WHERE predicted_issue IS NOT DISTINCT FROM reviewer_correction)::text AS correct
       FROM tree_health_image_predictions
       WHERE reviewed_at IS NOT NULL AND predicted_issue IS NOT NULL`
  );
  const reviewed = Number(rows[0]?.reviewed ?? 0);
  const correct = Number(rows[0]?.correct ?? 0);
  return {
    reviewed,
    correct,
    accuracy: reviewed ? Math.round((correct / reviewed) * 10000) / 100 : null,
  };
}

export async function exportReviewedTreeHealthSamples(): Promise<
  Array<{
    treeId: string;
    imageUrl: string;
    predictedIssue: TreeHealthIssue | null;
    correctedIssue: TreeHealthIssue;
    confidence: number | null;
    modelVersion: string | null;
    reviewedAt: string;
  }>
> {
  const { rows } = await getPool().query<{
    tree_id: string;
    image_url: string;
    predicted_issue: TreeHealthIssue | null;
    reviewer_correction: TreeHealthIssue;
    confidence: number | null;
    model_version: string | null;
    reviewed_at: Date | string;
  }>(
    `SELECT p.tree_id, c.image_url, p.predicted_issue, p.reviewer_correction,
       p.confidence, p.model_version, p.reviewed_at
       FROM tree_health_image_predictions p
       JOIN tree_monthly_checkins c ON c.id = p.checkin_id
       WHERE p.reviewed_at IS NOT NULL AND p.reviewer_correction IS NOT NULL
       ORDER BY p.reviewed_at ASC`
  );
  return rows.map((row) => ({
    treeId: row.tree_id,
    imageUrl: row.image_url,
    predictedIssue: row.predicted_issue,
    correctedIssue: row.reviewer_correction,
    confidence: row.confidence === null ? null : Number(row.confidence),
    modelVersion: row.model_version,
    reviewedAt: new Date(row.reviewed_at).toISOString(),
  }));
}
