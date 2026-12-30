'use client';

import { useEffect, useMemo } from 'react';
import { CircleMarker, MapContainer, Popup, TileLayer, useMap } from 'react-leaflet';
import Link from 'next/link';
import type { ForestProject } from '@/lib/portfolio/multi-forest';
import 'leaflet/dist/leaflet.css';

function FitMarkers({ points }: { points: [number, number][] }) {
  const map = useMap();
  useEffect(() => {
    if (points.length > 0) map.fitBounds(points, { padding: [24, 24], maxZoom: 12 });
  }, [map, points]);
  return null;
}

export default function ForestPortfolioMap({
  projects,
  onProjectSelect,
}: {
  projects: Array<
    Pick<ForestProject, 'name' | 'color'> & {
      trees: Array<{
        id: string;
        treeId: string;
        species: string;
        location: [number, number] | null;
      }>;
    }
  >;
  onProjectSelect: (name: string) => void;
}) {
  const markers = useMemo(
    () =>
      projects.flatMap((project) =>
        project.trees.flatMap((tree) =>
          tree.location ? [{ project, tree, location: tree.location }] : []
        )
      ),
    [projects]
  );
  const points = useMemo(() => markers.map((marker) => marker.location), [markers]);
  if (!markers.length) return <p>No mapped locations are available for these trees.</p>;
  return (
    <div className="h-80 overflow-hidden rounded-xl border" aria-label="Portfolio map">
      <MapContainer
        center={markers[0].location}
        zoom={4}
        scrollWheelZoom={false}
        className="h-full w-full"
      >
        <TileLayer
          attribution="© OpenStreetMap contributors"
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <FitMarkers points={points} />
        {markers.map(({ project, tree, location }) => (
          <CircleMarker
            key={tree.id}
            center={location}
            radius={8}
            pathOptions={{ color: project.color, fillColor: project.color, fillOpacity: 0.85 }}
          >
            <Popup>
              <strong>{project.name}</strong>
              <p>
                {tree.species} · {tree.treeId}
              </p>
              <button
                type="button"
                className="underline"
                onClick={() => onProjectSelect(project.name)}
              >
                View project
              </button>
              <br />
              <Link href={`/trees/${encodeURIComponent(tree.id)}`}>Open tree</Link>
            </Popup>
          </CircleMarker>
        ))}
      </MapContainer>
    </div>
  );
}
