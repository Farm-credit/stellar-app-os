import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import PlantingEventsError from './error';
import PlantingEventsLoading from './loading';

describe('planting events route states', () => {
  it('renders an accessible loading skeleton', () => {
    render(<PlantingEventsLoading />);
    expect(screen.getByRole('status', { name: 'Loading planting events' })).toBeInTheDocument();
  });

  it('offers a recovery action when the route fails', () => {
    const reset = vi.fn();
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(<PlantingEventsError error={new Error('boom')} reset={reset} />);

    expect(
      screen.getByRole('heading', { name: 'Unable to load planting events' })
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(reset).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });
});
