# Tree health image predictions

Monthly tree check-in photos are sent to an AWS Rekognition Custom Labels model after the check-in is saved. The model is expected to return labels for `pest_damage`, `drought_stress`, `disease`, or `healthy`. Common label aliases are normalized in `lib/tree-health/image-prediction.ts`.

## Deployment configuration

Set `AWS_REKOGNITION_TREE_HEALTH_MODEL_ARN` to the ARN of a deployed Rekognition Custom Labels project version. Configure the server-side AWS credentials and `AWS_REGION` using the repository's existing AWS settings. The model must have been trained and deployed for this feature; general Rekognition label detection is not treated as a tree-health diagnosis.

Apply the database migration with `pnpm db:migrate`. `DATABASE_URL` and `FIELD_TEAM_API_TOKEN` must also be configured. With no model ARN, uploads still succeed, the tree photo remains in the monthly timeline, and the prediction is recorded as unavailable for observability.

## Field review and model reporting

The Field Team Tree Health Dashboard shows predictions that need a field correction. Reviewers authenticate with the existing field-team bearer token and record one of the four labels. The dashboard reports accuracy against the saved field labels. The training export endpoint returns reviewed corrections and source image URLs for the retraining process.

For each quarterly model refresh, export the reviewed corrections, add the labeled images to the configured Rekognition Custom Labels training dataset, train and deploy a new project version, then update `AWS_REKOGNITION_TREE_HEALTH_MODEL_ARN`. Compare accuracy on a held-out set before switching versions. This repository does not include a field-photo dataset or AWS credentials, so model training and deployment remain environment operations rather than a CI job.
