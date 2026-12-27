export type CreditInventoryEventType = 'purchase' | 'retirement';

export interface CreditInventoryChangeInput {
  projectId: string;
  quantity: number;
  transactionHash: string;
  type: CreditInventoryEventType;
}

export interface CreditInventoryChangeResponse {
  applied: boolean;
  projectId: string;
  type: CreditInventoryEventType;
  quantity: number;
}

export async function recordCreditInventoryChange(
  change: CreditInventoryChangeInput,
  fetchImpl: typeof fetch = fetch
): Promise<CreditInventoryChangeResponse> {
  const response = await fetchImpl('/api/credits/inventory', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(change),
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `Failed to update credit inventory (${response.status})`);
  }

  return (await response.json()) as CreditInventoryChangeResponse;
}
