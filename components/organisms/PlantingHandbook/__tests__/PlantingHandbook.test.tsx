import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { PlantingHandbook } from '../PlantingHandbook';
import { getHandbookEntries } from '@/lib/species/plantingGuide';

describe('PlantingHandbook (#1920)', () => {
  const entries = getHandbookEntries();

  it('renders the soil, watering and pruning basics', () => {
    render(<PlantingHandbook entries={entries} />);
    expect(screen.getByRole('heading', { name: 'Soil preparation' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Watering intervals' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Pruning techniques' })).toBeInTheDocument();
  });

  it('lists every species with an illustrated leaf and a link to its species page', () => {
    render(<PlantingHandbook entries={entries} />);
    expect(screen.getAllByRole('img')).toHaveLength(entries.length);
    expect(screen.getByRole('link', { name: 'Baobab' })).toHaveAttribute('href', '/species/baobab');
    expect(screen.getByRole('status')).toHaveTextContent(`Showing all ${entries.length} species`);
  });

  it('filters species by identification cue and announces the result', () => {
    render(<PlantingHandbook entries={entries} />);
    fireEvent.change(screen.getByLabelText(/search species/i), { target: { value: 'latex' } });
    expect(screen.getByRole('link', { name: 'Iroko' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Baobab' })).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/of \d+ species match/);
  });

  it('shows an accessible notice when nothing matches', () => {
    render(<PlantingHandbook entries={entries} />);
    fireEvent.change(screen.getByLabelText(/search species/i), { target: { value: 'zzzz' } });
    expect(screen.getByRole('status')).toHaveTextContent('No species match “zzzz”');
    expect(screen.queryAllByRole('img')).toHaveLength(0);
  });

  it('shows tidal watering guidance for mangroves', () => {
    render(<PlantingHandbook entries={entries} />);
    expect(screen.getByText(/Tidal: no hand watering/)).toBeInTheDocument();
  });
});
