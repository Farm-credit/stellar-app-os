import { verifyPlanterJwt } from '@/lib/auth/jwt';

/** A connected public key alone is not authentication. Reuse signed wallet login. */
export async function verifiedWallet(request: Request): Promise<string | null> {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET === 'dev-secret-replace-before-production') {
    return null;
  }
  const token = request.headers.get('Authorization')?.match(/^Bearer (\S+)$/)?.[1];
  if (!token) return null;
  const payload = await verifyPlanterJwt(token);
  return payload?.type === 'access' && /^G[A-Z2-7]{55}$/.test(payload.sub)
    ? payload.sub
    : null;
}
