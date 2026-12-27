import { NextResponse } from 'next/server';
import { fetchCarbonProjectInventory } from '@/lib/stellar/queries';
import { toCarbonProject } from '@/lib/credits/project-mapper';
import logger from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const { projects, timestamp } = await fetchCarbonProjectInventory();
    const response = NextResponse.json({
      projects: projects.map(toCarbonProject),
      timestamp,
    });
    response.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    return response;
  } catch (error) {
    logger.error('[api:credits:projects] Failed to load live carbon project inventory', {
      error,
    });
    return NextResponse.json(
      { error: 'Failed to load carbon projects' },
      {
        status: 500,
        headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' },
      }
    );
  }
}
