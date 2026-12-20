import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import SeasonalUpdateSettings from './SeasonalUpdateSettings';

const EMAIL = 'sponsor@example.org';

function stubFetch(preferenceFrequency: string) {
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'PUT') {
        const body = JSON.parse(String(init?.body ?? '{}'));
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              preference: {
                sponsorEmail: body.email,
                frequency: body.frequency,
                updatedAt: '2026-12-20T00:00:00.000Z',
              },
            }),
        } as Response);
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            preference: {
              sponsorEmail: EMAIL,
              frequency: preferenceFrequency,
              updatedAt: '2026-12-20T00:00:00.000Z',
            },
          }),
      } as Response);
    })
  );
}

beforeEach(() => {
  stubFetch('semiannual');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('SeasonalUpdateSettings (#1628)', () => {
  it('loads the saved cadence and offers every frequency', async () => {
    render(<SeasonalUpdateSettings email={EMAIL} />);

    await waitFor(() => {
      expect(screen.getByLabelText(/every 6 months/i)).toBeChecked();
    });

    expect(screen.getByLabelText(/every 3 months/i)).not.toBeChecked();
    expect(screen.getByLabelText(/once a year/i)).not.toBeChecked();
    expect(screen.getByLabelText(/opted out/i)).not.toBeChecked();
    expect(
      screen.getByRole('button', { name: /save seasonal update preferences/i })
    ).toBeInTheDocument();
  });

  it('saves the chosen cadence', async () => {
    render(<SeasonalUpdateSettings email={EMAIL} />);

    await waitFor(() => {
      expect(screen.getByLabelText(/every 6 months/i)).toBeChecked();
    });

    fireEvent.click(screen.getByLabelText(/every 3 months/i));
    fireEvent.click(screen.getByRole('button', { name: /save seasonal update preferences/i }));

    await waitFor(() => {
      expect(screen.getByTestId('seasonal-update-status')).toHaveTextContent(
        /seasonal tree update cadence saved: every 3 months/i
      );
    });

    const putCall = vi
      .mocked(fetch)
      .mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'PUT');
    expect(putCall).toBeDefined();
    expect(JSON.parse(String((putCall![1] as RequestInit).body))).toEqual({
      email: EMAIL,
      frequency: 'quarterly',
    });
  });

  it('confirms when the sponsor opts out', async () => {
    render(<SeasonalUpdateSettings email={EMAIL} />);

    await waitFor(() => {
      expect(screen.getByLabelText(/every 6 months/i)).toBeChecked();
    });

    fireEvent.click(screen.getByLabelText(/opted out/i));
    fireEvent.click(screen.getByRole('button', { name: /save seasonal update preferences/i }));

    await waitFor(() => {
      expect(screen.getByTestId('seasonal-update-status')).toHaveTextContent(
        /seasonal tree update emails turned off/i
      );
    });
  });

  it('falls back to the default cadence when the API is unreachable', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('offline')))
    );

    render(<SeasonalUpdateSettings email={EMAIL} />);

    await waitFor(() => {
      expect(screen.getByLabelText(/every 3 months/i)).toBeChecked();
    });
    expect(warn).toHaveBeenCalled();
  });
});
