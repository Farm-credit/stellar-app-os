import { NextRequest, NextResponse } from 'next/server';
import { fetchAnnualSatelliteSnapshots } from '@/lib/satellite/timelapse';
import { mockAdminProjectDetails } from '@/lib/api/mock/adminProjectDetails';

/**
 * GET /api/satellite/timelapse
 *
 * Returns annual open-access Earth observation satellite snapshots and computed
 * canopy coverage percentages for a project since its start date.
 *
 * Query parameters:
 *   - projectId (required): project identifier or slug
 *   - startDate (optional): ISO start date override
 *   - lat, lng (optional): center coordinates override
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const projectId = searchParams.get('projectId')?.trim();

  if (!projectId) {
    return NextResponse.json(
      { error: 'Missing required query parameter: projectId' },
      { status: 400 }
    );
  }

  const project = mockAdminProjectDetails.find((p) => p.id === projectId || p.slug === projectId);
  const startDate = searchParams.get('startDate') ?? project?.startDate;
  const latParam = searchParams.get('lat');
  const lngParam = searchParams.get('lng');

  const lat = latParam !== null ? Number(latParam) : undefined;
  const lng = lngParam !== null ? Number(lngParam) : undefined;

  const data = await fetchAnnualSatelliteSnapshots({
    projectId: project?.id ?? projectId,
    projectName: project?.name,
    startDate,
    polygonCoordinates: project?.bufferZone?.polygonCoordinates,
    lat: Number.isFinite(lat) ? lat : undefined,
    lng: Number.isFinite(lng) ? lng : undefined,
    baselineCanopyPercent: project?.bufferZone?.forestBaseline?.forestCoverPercent,
  });

  return NextResponse.json(data, {
    status: 200,
    headers: {
      'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
    },
  });
}
