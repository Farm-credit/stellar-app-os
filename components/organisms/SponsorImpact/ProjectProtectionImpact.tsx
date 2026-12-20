'use client';

/**
 * Deforestation prevention impact per sponsored grove — Issue #1700
 *
 *  ✓ Protected area in hectares displayed on the project page
 *  ✓ Map overlay showing the buffer protection zone
 *  ✓ Methodology sourced from peer-reviewed conservation science
 */

import dynamic from 'next/dynamic';
import { BookOpen, ShieldCheck } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/molecules/Card';
import {
  calculateDeforestationPreventionImpact,
  PREVENTION_METHODOLOGY_REFERENCES,
} from '@/lib/deforestation/preventionImpact';
import type { ProjectBufferZone } from '@/lib/types/adminProject';
import type { ProjectCoordinates } from '@/lib/types/carbon';
import 'leaflet/dist/leaflet.css';

const MapContainer = dynamic(() => import('react-leaflet').then((mod) => mod.MapContainer), {
  ssr: false,
});
const TileLayer = dynamic(() => import('react-leaflet').then((mod) => mod.TileLayer), {
  ssr: false,
});
const Polygon = dynamic(() => import('react-leaflet').then((mod) => mod.Polygon), { ssr: false });
const Tooltip = dynamic(() => import('react-leaflet').then((mod) => mod.Tooltip), { ssr: false });
const CircleMarker = dynamic(() => import('react-leaflet').then((mod) => mod.CircleMarker), {
  ssr: false,
});

const formatHa = (value: number) =>
  value.toLocaleString('en-US', { maximumFractionDigits: value < 10 ? 2 : 1 });

/** Bounds of a [lng, lat] ring as Leaflet [[south, west], [north, east]]. */
function leafletBounds(ring: Array<[number, number]>): [[number, number], [number, number]] {
  const lngs = ring.map(([lng]) => lng);
  const lats = ring.map(([, lat]) => lat);
  return [
    [Math.min(...lats), Math.min(...lngs)],
    [Math.max(...lats), Math.max(...lngs)],
  ];
}

export function ProjectProtectionImpact({
  projectName,
  bufferZone,
  coordinates,
}: {
  projectName: string;
  bufferZone: ProjectBufferZone;
  coordinates?: ProjectCoordinates;
}) {
  const impact = calculateDeforestationPreventionImpact(bufferZone);
  const positions = bufferZone.polygonCoordinates.map(
    ([lng, lat]) => [lat, lng] as [number, number]
  );
  const hasPolygon = positions.length >= 3;
  const site: [number, number] | undefined = coordinates
    ? [coordinates.latitude, coordinates.longitude]
    : undefined;

  return (
    <Card className="overflow-hidden border-stellar-green/20">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-stellar-green" aria-hidden />
          Deforestation prevention impact
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          Existing forest inside this grove&apos;s protection buffer zone, and the forest loss that
          protection is estimated to prevent compared with similar unprotected land.
        </p>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="rounded-xl bg-stellar-green/10 p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Protected forest
            </p>
            {impact.hasBaseline ? (
              <>
                <p className="mt-1 text-3xl font-black text-stellar-green">
                  {formatHa(impact.protectedForestHectares)} ha
                </p>
                <p className="text-xs text-muted-foreground">
                  {impact.baseline?.forestCoverPercent}% forest cover of{' '}
                  {formatHa(impact.bufferAreaHectares)} ha buffer
                </p>
              </>
            ) : (
              <>
                <p className="mt-1 text-lg font-bold text-muted-foreground">Assessment pending</p>
                <p className="text-xs text-muted-foreground">
                  Forest cover baseline not yet assessed
                </p>
              </>
            )}
          </div>
          <div className="rounded-xl bg-stellar-blue/10 p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Avoided loss
            </p>
            <p className="mt-1 text-3xl font-black text-stellar-blue">
              {impact.hasBaseline ? `${formatHa(impact.avoidedLossHectaresPerYear)} ha/yr` : '—'}
            </p>
            <p className="text-xs text-muted-foreground">
              {impact.hasBaseline
                ? `${formatHa(impact.cumulativeAvoidedLossHectares)} ha avoided over ${impact.yearsProtected.toFixed(1)} yrs`
                : 'Estimated once a baseline exists'}
            </p>
          </div>
          <div className="rounded-xl bg-muted/60 p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Buffer zone
            </p>
            <p className="mt-1 text-3xl font-black text-foreground">
              {formatHa(impact.bufferAreaHectares)} ha
            </p>
            <p className="text-xs text-muted-foreground">Designated protection area</p>
          </div>
        </div>

        {hasPolygon && (
          <div className="h-64 overflow-hidden rounded-xl">
            <MapContainer
              bounds={leafletBounds(bufferZone.polygonCoordinates)}
              boundsOptions={{ padding: [16, 16] }}
              scrollWheelZoom={false}
              className="h-full w-full"
              aria-label={`Buffer protection zone map for ${projectName}`}
            >
              <TileLayer
                attribution="© OpenStreetMap contributors"
                url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              />
              <Polygon
                positions={positions}
                pathOptions={{
                  color: '#16a34a',
                  fillColor: '#22c55e',
                  fillOpacity: 0.22,
                  weight: 2,
                  dashArray: '6 4',
                }}
              >
                <Tooltip sticky>
                  {bufferZone.designationLabel ?? 'Buffer protection zone'} ·{' '}
                  {formatHa(impact.bufferAreaHectares)} ha
                  {impact.hasBaseline
                    ? ` · ${formatHa(impact.protectedForestHectares)} ha forest protected`
                    : ''}
                </Tooltip>
              </Polygon>
              {site && (
                <CircleMarker
                  center={site}
                  radius={7}
                  pathOptions={{ color: '#0d0b21', fillColor: '#16a34a', fillOpacity: 1 }}
                />
              )}
            </MapContainer>
          </div>
        )}

        <div className="space-y-2 text-xs leading-5 text-muted-foreground">
          <p className="flex gap-2">
            <BookOpen className="mt-0.5 h-4 w-4 shrink-0 text-stellar-blue" aria-hidden />
            <span>
              Methodology: protected forest = buffer area × baseline tree cover. Avoided loss
              compares forest remaining under the counterfactual loss rate of matched unprotected
              land with forest remaining under protection, using compound annual rates.
              {impact.baseline && (
                <>
                  {' '}
                  Inputs: {impact.baseline.baselineAnnualLossPercent}%/yr baseline loss,{' '}
                  {impact.baseline.protectionEffectivenessPercent}% protection effectiveness (
                  {impact.baseline.dataSource}).
                </>
              )}
            </span>
          </p>
          <ul className="list-disc space-y-1 pl-10">
            {PREVENTION_METHODOLOGY_REFERENCES.map((ref) => (
              <li key={ref.doi}>
                {ref.citation}{' '}
                <a
                  href={`https://doi.org/${ref.doi}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-stellar-blue underline-offset-2 hover:underline"
                >
                  doi:{ref.doi}
                </a>
              </li>
            ))}
          </ul>
        </div>
      </CardContent>
    </Card>
  );
}
