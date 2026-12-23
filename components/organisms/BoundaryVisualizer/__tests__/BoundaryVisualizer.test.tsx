import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BoundaryVisualizer } from '../BoundaryVisualizer';
import { BoundaryVisualizerErrorBoundary } from '../BoundaryVisualizerErrorBoundary';

const VALID_GEOJSON = JSON.stringify({
  type: 'FeatureCollection',
  name: 'Test Restoration Plot',
  features: [
    {
      type: 'Feature',
      properties: { name: 'Plot Alpha' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [9.349, 12.154, 340],
            [9.351, 12.154, 341],
            [9.351, 12.156, 342],
            [9.349, 12.156, 340],
            [9.349, 12.154, 340],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      properties: { name: 'Drone Sweep' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [9.3492, 12.1542, 410],
          [9.3508, 12.1558, 415],
        ],
      },
    },
    {
      type: 'Feature',
      properties: { name: 'Launch Pad' },
      geometry: {
        type: 'Point',
        coordinates: [9.3492, 12.1542, 340],
      },
    },
  ],
});

const VALID_KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>Uploaded KML Survey</name>
    <Placemark>
      <name>KML Plot</name>
      <Polygon>
        <outerBoundaryIs>
          <LinearRing>
            <coordinates>
              8.500,12.000,300 8.502,12.000,302 8.502,12.002,304 8.500,12.002,301 8.500,12.000,300
            </coordinates>
          </LinearRing>
        </outerBoundaryIs>
      </Polygon>
    </Placemark>
  </Document>
</kml>`;

describe('BoundaryVisualizer', () => {
  it('renders upload dropzone and sample action buttons', () => {
    render(<BoundaryVisualizer projectId="proj-101" />);

    expect(
      screen.getByRole('heading', { name: /drone flight log & plot boundary visualizer/i })
    ).toBeInTheDocument();
    expect(screen.getByText('proj-101')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /sample kml/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /sample geojson/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /select flight log/i })).toBeInTheDocument();
  });

  it('loads and visualizes sample KML flight log with metrics and commitment hash', async () => {
    const user = userEvent.setup();
    const onParsed = vi.fn();
    render(<BoundaryVisualizer onParsed={onParsed} />);

    await user.click(screen.getByRole('button', { name: /sample kml/i }));

    expect(onParsed).toHaveBeenCalledTimes(1);
    expect(screen.getByText('kml')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /plot perimeter visualization/i })).toBeInTheDocument();
    expect(screen.getByTestId('boundary-polygon-polygon-1')).toBeInTheDocument();
    expect(screen.getByTestId('flight-track-track-1')).toBeInTheDocument();
    expect(screen.getByTestId('waypoint-waypoint-1')).toBeInTheDocument();
    expect(screen.getByTestId('metric-area')).toHaveTextContent(/ha/);
    expect(screen.getByTestId('perimeter-commitment-hash').textContent).toMatch(/^[0-9a-f]{64}$/);
  });

  it('loads and visualizes sample GeoJSON flight log and clears on reset', async () => {
    const user = userEvent.setup();
    render(<BoundaryVisualizer />);

    await user.click(screen.getByRole('button', { name: /sample geojson/i }));
    expect(screen.getByText('geojson')).toBeInTheDocument();
    expect(screen.getByTestId('boundary-polygon-polygon-1')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /clear/i }));
    expect(screen.queryByTestId('boundary-polygon-polygon-1')).not.toBeInTheDocument();
  });

  it('parses an uploaded .kml file via file input', async () => {
    const onParsed = vi.fn();
    render(<BoundaryVisualizer onParsed={onParsed} />);

    const input = screen.getByLabelText(/upload kml or geojson drone flight log/i);
    const file = new File([VALID_KML], 'drone-plot.kml', {
      type: 'application/vnd.google-earth.kml+xml',
    });

    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(onParsed).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByText('Loaded: drone-plot.kml')).toBeInTheDocument();
    expect(screen.getByTestId('boundary-polygon-polygon-1')).toBeInTheDocument();
  });

  it('shows accessible validation errors for unsupported, empty, oversized, and malformed files', async () => {
    render(<BoundaryVisualizer maxFileSizeBytes={200} />);
    const input = screen.getByLabelText(/upload kml or geojson drone flight log/i);

    // Unsupported extension
    fireEvent.change(input, {
      target: { files: [new File(['hello'], 'notes.txt', { type: 'text/plain' })] },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(/unsupported file/i);

    // Empty file
    fireEvent.change(input, {
      target: { files: [new File([], 'empty.kml', { type: 'application/xml' })] },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(/empty/i);

    // Oversized file
    fireEvent.change(input, {
      target: {
        files: [new File(['x'.repeat(300)], 'huge.geojson', { type: 'application/geo+json' })],
      },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(/exceeds maximum/i);

    // Malformed GeoJSON
    fireEvent.change(input, {
      target: {
        files: [new File(['{not valid json'], 'broken.geojson', { type: 'application/geo+json' })],
      },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(/invalid json syntax/i);
  });

  it('supports layer toggles, zoom controls, and interactive vertex selection', async () => {
    const user = userEvent.setup();
    render(<BoundaryVisualizer initialContent={VALID_GEOJSON} initialFileName="plot.geojson" />);

    expect(screen.getByTestId('boundary-polygon-polygon-1')).toBeInTheDocument();
    expect(screen.getByTestId('flight-track-track-1')).toBeInTheDocument();
    expect(screen.getByTestId('waypoint-waypoint-1')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /flight path/i }));
    expect(screen.queryByTestId('flight-track-track-1')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /zoom in/i }));
    expect(screen.getByText('125%')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /reset zoom/i }));
    expect(screen.getByText('100%')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /plot alpha · vertex 1/i }));
    expect(screen.getByText(/12\.154000° N/i)).toBeInTheDocument();
    expect(screen.getByText(/Alt: 340\.0 m/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /dismiss/i }));
    expect(screen.queryByText(/Alt: 340\.0 m/i)).not.toBeInTheDocument();
  });

  it('compares surveyed boundary against expectedBoundary prop', () => {
    const expectedMatch: [number, number][] = [
      [12.154, 9.349],
      [12.154, 9.351],
      [12.156, 9.351],
      [12.156, 9.349],
    ];

    const { rerender } = render(
      <BoundaryVisualizer
        initialContent={VALID_GEOJSON}
        initialFileName="plot.geojson"
        expectedBoundary={expectedMatch}
      />
    );

    expect(screen.getByTestId('expected-boundary-path')).toBeInTheDocument();
    expect(screen.getByTestId('boundary-comparison-badge')).toHaveTextContent(/perimeter match/i);

    rerender(
      <BoundaryVisualizer
        initialContent={VALID_GEOJSON}
        initialFileName="plot.geojson"
        expectedBoundary={[
          [0, 0],
          [0, 0.01],
          [0.01, 0.01],
          [0.01, 0],
        ]}
      />
    );

    expect(screen.getByTestId('boundary-comparison-badge')).toHaveTextContent(
      /outside expected boundary/i
    );
  });

  it('does not report an on-chain verification when no Soroban verifier is connected', async () => {
    const user = userEvent.setup();
    render(<BoundaryVisualizer initialContent={VALID_GEOJSON} />);

    await user.click(screen.getByRole('button', { name: /prepare perimeter commitment/i }));

    expect(screen.getByRole('status')).toHaveTextContent(/no soroban verifier is connected/i);
    expect(screen.queryByText(/verified on stellar/i)).not.toBeInTheDocument();
  });

  it('handles Stellar/Soroban perimeter verification loading, success, and failure states', async () => {
    const user = userEvent.setup();
    let resolveVerify!: (value: { transactionHash: string; message: string }) => void;
    const onVerifyPerimeter = vi.fn(
      () =>
        new Promise<{ transactionHash: string; message: string }>((resolve) => {
          resolveVerify = resolve;
        })
    );

    render(
      <BoundaryVisualizer
        projectId="proj-stellar-1"
        contractId="CBUILD0000000000000000000000000000000000000000000000000000"
        network="testnet"
        initialContent={VALID_GEOJSON}
        initialFileName="plot.geojson"
        onVerifyPerimeter={onVerifyPerimeter}
      />
    );

    const verifyBtn = screen.getByRole('button', { name: /verify plot perimeter on stellar/i });
    await user.click(verifyBtn);

    expect(screen.getByRole('button', { name: /verifying on testnet/i })).toBeDisabled();
    expect(onVerifyPerimeter).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: 'proj-stellar-1',
        network: 'testnet',
        perimeterCommitmentHash: expect.stringMatching(/^[0-9a-f]{64}$/),
      })
    );

    resolveVerify({
      transactionHash: '0xstellar_tx_999',
      message: 'Verified on Soroban testnet',
    });

    expect(await screen.findByText(/verified on soroban testnet/i)).toBeInTheDocument();
    expect(screen.getByText(/0xstellar_tx_999/i)).toBeInTheDocument();

    // Test failure state
    const failingVerifier = vi.fn().mockRejectedValue(new Error('Soroban RPC simulation failed'));
    render(
      <BoundaryVisualizer
        initialContent={VALID_GEOJSON}
        initialFileName="plot.geojson"
        onVerifyPerimeter={failingVerifier}
      />
    );

    const verifyButtons = screen.getAllByRole('button', {
      name: /verify plot perimeter on stellar/i,
    });
    await user.click(verifyButtons[verifyButtons.length - 1]);
    expect(await screen.findByText(/soroban rpc simulation failed/i)).toBeInTheDocument();
  });

  it('catches rendering errors in BoundaryVisualizerErrorBoundary and allows recovery', async () => {
    const user = userEvent.setup();
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let shouldThrow = true;

    function FaultyChild() {
      if (shouldThrow) {
        throw new Error('SVG projection crashed');
      }
      return <div>Recovered Visualizer</div>;
    }

    const onReset = vi.fn(() => {
      shouldThrow = false;
    });

    render(
      <BoundaryVisualizerErrorBoundary onReset={onReset}>
        <FaultyChild />
      </BoundaryVisualizerErrorBoundary>
    );

    expect(screen.getByRole('alert')).toHaveTextContent(/boundary visualizer unavailable/i);
    expect(screen.getByText(/svg projection crashed/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /try again/i }));
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Recovered Visualizer')).toBeInTheDocument();

    consoleErrorSpy.mockRestore();
  });
});
