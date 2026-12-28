import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { SatelliteCanopyTimelapse } from '../SatelliteCanopyTimelapse';
import type { SatelliteTimelapseResponse } from '@/lib/satellite/timelapse';

const mockTimelapseData: SatelliteTimelapseResponse = {
  projectId: 'proj-001',
  projectName: 'Amazon Rainforest Reforestation',
  startYear: 2022,
  endYear: 2024,
  bbox: { west: -55.4, south: -4.4, east: -54.5, north: -3.5 },
  dataSources: [
    'NASA GIBS (VIIRS SNPP Open WMS)',
    'ESA Copernicus Sentinel-2 L2A (Earth Search STAC)',
  ],
  snapshots: [
    {
      year: 2022,
      acquisitionDate: '2022-07-15',
      imageUrl: 'https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?TIME=2022-07-15',
      fallbackImageUrl: 'https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?TIME=2022-07-15',
      canopyCoveragePercent: 42.5,
      ndvi: 0.576,
      cloudCoverPercent: 6.4,
      source: 'ESA Sentinel-2 L2A (Open STAC)',
      sceneId: 'S2A_20220715',
      yoyChangePercent: null,
    },
    {
      year: 2023,
      acquisitionDate: '2023-07-15',
      imageUrl: 'https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?TIME=2023-07-15',
      fallbackImageUrl: 'https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?TIME=2023-07-15',
      canopyCoveragePercent: 55.0,
      ndvi: 0.639,
      cloudCoverPercent: 5.1,
      source: 'ESA Sentinel-2 L2A (Open STAC)',
      sceneId: 'S2A_20230715',
      yoyChangePercent: 12.5,
    },
    {
      year: 2024,
      acquisitionDate: '2024-07-15',
      imageUrl: 'https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?TIME=2024-07-15',
      fallbackImageUrl: 'https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?TIME=2024-07-15',
      canopyCoveragePercent: 68.0,
      ndvi: 0.697,
      cloudCoverPercent: 3.8,
      source: 'ESA Sentinel-2 L2A (Open STAC)',
      sceneId: 'S2A_20240715',
      yoyChangePercent: 13.0,
    },
  ],
  summary: {
    baselineYear: 2022,
    latestYear: 2024,
    baselineCanopyPercent: 42.5,
    latestCanopyPercent: 68.0,
    totalCanopyGainPercent: 25.5,
    averageAnnualGainPercent: 12.8,
  },
};

describe('SatelliteCanopyTimelapse', () => {
  it('renders the latest annual snapshot, canopy coverage percentage, and open-access source', () => {
    render(
      <SatelliteCanopyTimelapse
        projectId="proj-001"
        projectName="Amazon Rainforest Reforestation"
        location="Amazon Basin"
        initialData={mockTimelapseData}
      />
    );

    expect(screen.getByText('Satellite Canopy Growth Timelapse')).toBeTruthy();
    expect(screen.getByTestId('active-snapshot-year').textContent).toBe('2024');
    expect(screen.getByTestId('canopy-coverage-value').textContent).toBe('68%');
    expect(screen.getByTestId('canopy-total-gain').textContent).toBe('+25.5%');
    expect(screen.getByText('ESA Sentinel-2 L2A (Open STAC)')).toBeTruthy();
  });

  it('updates the displayed satellite snapshot and canopy coverage when sliding the timelapse slider', () => {
    render(
      <SatelliteCanopyTimelapse
        projectId="proj-001"
        projectName="Amazon Rainforest Reforestation"
        initialData={mockTimelapseData}
      />
    );

    const slider = screen.getByLabelText('Satellite timelapse year');
    fireEvent.change(slider, { target: { value: '0' } });

    expect(screen.getByTestId('active-snapshot-year').textContent).toBe('2022');
    expect(screen.getByTestId('canopy-coverage-value').textContent).toBe('42.5%');
  });

  it('supports stepping between years via year buttons and toggling play/pause', () => {
    render(
      <SatelliteCanopyTimelapse
        projectId="proj-001"
        projectName="Amazon Rainforest Reforestation"
        initialData={mockTimelapseData}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '2023' }));
    expect(screen.getByTestId('active-snapshot-year').textContent).toBe('2023');
    expect(screen.getByTestId('canopy-coverage-value').textContent).toBe('55%');

    const playBtn = screen.getByRole('button', { name: 'Play timelapse' });
    fireEvent.click(playBtn);
    expect(screen.getByRole('button', { name: 'Pause timelapse' })).toBeTruthy();
  });
});
