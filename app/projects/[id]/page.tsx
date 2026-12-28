import * as React from 'react';
import type { Metadata, ResolvingMetadata } from 'next';
import { notFound } from 'next/navigation';

import { ProjectDetailView } from '@/components/organisms/ProjectDetailView/ProjectDetailView';
import { ForestRegenerationSimulation } from '@/components/organisms/ForestRegenerationSimulation/ForestRegenerationSimulation';
import { ForestProtectionZone } from '@/components/organisms/ForestProtectionZone/ForestProtectionZone';
import { SatelliteCanopyTimelapse } from '@/components/organisms/SatelliteCanopyTimelapse/SatelliteCanopyTimelapse';
import { BeforeAfterSlider, useBeforeAfterComparison } from '@/molecules/BeforeAfterSlider';
import { fetchAnnualSatelliteSnapshots } from '@/lib/satellite/timelapse';
import { mockAdminProjectDetails } from '@/lib/api/mock/adminProjectDetails';
import { mockCarbonProjects } from '@/lib/api/mock/carbonProjects';
import { getMockProjectCoverage } from '@/lib/api/mock/projectCoverage';
import {
  ensureDeforestationAlertsSeeded,
  getProjectAlerts,
  isAlertInsideBufferZone,
} from '@/lib/deforestation/service';
import { getProjectSurvivalStatistic } from '@/lib/census/survival';
import { SurvivalRateStat } from '@/components/molecules/SurvivalRateStat';
import { FireRiskIndicator } from '@/components/molecules/FireRiskIndicator';
import { getProjectFireRisk } from '@/lib/fire-risk';

interface Props {
  params: Promise<{ id: string }>;
}

export async function generateMetadata(
  { params }: Props,
  parent: ResolvingMetadata
): Promise<Metadata> {
  const { id } = await params;
  const project = mockAdminProjectDetails.find((p) => p.id === id || p.slug === id);

  if (!project) {
    return {
      title: 'Project Not Found | FarmCredit',
    };
  }

  const previousImages = (await parent).openGraph?.images || [];

  return {
    title: `${project.name} | FarmCredit`,
    description: project.description,
    openGraph: {
      title: project.name,
      description: project.description,
      images: [
        'https://images.unsplash.com/photo-1542601906990-b4d3fb778b09?auto=format&fit=crop&q=80&w=1200',
        ...previousImages,
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title: project.name,
      description: project.description,
      images: [
        'https://images.unsplash.com/photo-1542601906990-b4d3fb778b09?auto=format&fit=crop&q=80&w=1200',
      ],
    },
  };
}

export default async function ProjectPage({ params }: Props) {
  const { id } = await params;
  const adminProject = mockAdminProjectDetails.find((p) => p.id === id || p.slug === id);

  if (!adminProject) {
    notFound();
  }

  const carbonProject = mockCarbonProjects.find((p) => p.id === adminProject.id);

  if (!carbonProject) {
    notFound();
  }

  const bufferZone = adminProject.bufferZone;
  const protectionZoneAreaHa = bufferZone?.areaHectares;

  // Live satellite alerts for this project's monitored zone (issue #672).
  await ensureDeforestationAlertsSeeded();
  const deforestationAlerts = getProjectAlerts(adminProject.id);
  const bufferZoneAlerts = bufferZone
    ? deforestationAlerts.filter((alert) => isAlertInsideBufferZone(alert, bufferZone))
    : deforestationAlerts;
  const latestAlert = bufferZoneAlerts[0];
  const hasDeforestationAlert =
    Boolean(bufferZone?.deforestationAlert) || bufferZoneAlerts.length > 0;

  const satelliteTimelapse = await fetchAnnualSatelliteSnapshots({
    projectId: adminProject.id,
    projectName: adminProject.name,
    startDate: adminProject.startDate,
    polygonCoordinates: bufferZone?.polygonCoordinates,
    baselineCanopyPercent: bufferZone?.forestBaseline?.forestCoverPercent,
  });

  const { photos, loading, fetchPhotos, uploadPhoto } = useBeforeAfterComparison(
    adminProject.id
  );

  // Fetch comparison photos on mount
  React.useEffect(() => {
    void fetchPhotos();
  }, [fetchPhotos]);

  return (
    <>
      {hasDeforestationAlert && (
        <div
          role="alert"
          className="mx-auto mt-4 max-w-7xl rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          <strong className="font-semibold">Deforestation alert:</strong>{' '}
          {latestAlert ? (
            <>
              Canopy loss of{' '}
              {latestAlert.areaHectares > 0
                ? `${latestAlert.areaHectares.toLocaleString()} ha `
                : ''}
              detected on {latestAlert.detectedOn} inside this project&apos;s forest protection
              buffer zone (confidence: {latestAlert.confidence}). The affected area is highlighted
              on the map below.
            </>
          ) : (
            <>
              Deforestation has been detected inside this project&apos;s forest protection buffer
              zone.
            </>
          )}
        </div>
      )}

      {typeof protectionZoneAreaHa === 'number' && (
        <div className="mx-auto mt-4 max-w-7xl rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <strong className="font-semibold">Protection zone area:</strong>{' '}
          {protectionZoneAreaHa.toLocaleString()} hectares
        </div>
      )}

      <ProjectDetailView
        adminProject={adminProject}
        carbonProject={carbonProject}
        coverage={getMockProjectCoverage(adminProject.id)}
      />

      <div className="mx-auto max-w-7xl space-y-6 px-4 py-6">
        <FireRiskIndicator {...getProjectFireRisk(adminProject.id)} />
        {/* Survival rate per project (issue #1645) */}
        <SurvivalRateStat
          initial={getProjectSurvivalStatistic(adminProject.id)}
          refreshQuery={{ projectId: adminProject.id }}
        />

        <ForestRegenerationSimulation
          species={adminProject.primarySpecies ?? 'Mixed Native Species'}
          climateZone={adminProject.climateZone ?? 'Tropical'}
        />

        <SatelliteCanopyTimelapse
          projectId={adminProject.id}
          projectName={adminProject.name}
          location={adminProject.location}
          initialData={satelliteTimelapse}
        />

        <BeforeAfterSlider
          beforeImageUrl={`/before-after-placeholder-before.jpg?project=${adminProject.id}`}
          afterImageUrl={`/before-after-placeholder-after.jpg?project=${adminProject.id}`}
          beforeDate="Project Start"
          afterDate="Current"
          projectId={adminProject.id}
          className="mt-6"
        />

        {bufferZone && (
          <ForestProtectionZone bufferZone={bufferZone} alerts={deforestationAlerts} />
        )}
      </div>
    </>
  );
}
