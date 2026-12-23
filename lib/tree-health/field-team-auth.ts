import { timingSafeEqual } from 'node:crypto';

export function isAuthorizedFieldTeamRequest(header: string | null): boolean {
  const expected = process.env.FIELD_TEAM_API_TOKEN?.trim();
  if (!expected) return false;
  const supplied = header?.startsWith('Bearer ') ? header.slice('Bearer '.length) : '';
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function fieldTeamApiConfigured(): boolean {
  return Boolean(process.env.FIELD_TEAM_API_TOKEN?.trim());
}
