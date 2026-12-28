import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { CommunityPlanterOnboardingWizard } from './CommunityPlanterOnboardingWizard';

describe('CommunityPlanterOnboardingWizard', () => {
  it('renders the steward-type step and the progress indicator', () => {
    render(<CommunityPlanterOnboardingWizard />);

    expect(
      screen.getByRole('heading', { name: /welcome to the community planter onboarding wizard/i })
    ).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /urban gardener/i })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /^school/i })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /youth group/i })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /community organisation/i })).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '25');
  });

  it('asks for a steward type before moving on', async () => {
    const user = userEvent.setup();
    render(<CommunityPlanterOnboardingWizard />);

    await user.click(screen.getByRole('button', { name: /continue/i }));

    expect(
      screen.getByText(/please choose the steward type that fits you best/i)
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /steward type/i })).toBeInTheDocument();
  });

  it('onboards a school through every step', async () => {
    const user = userEvent.setup();
    render(<CommunityPlanterOnboardingWizard />);

    await user.click(screen.getByRole('radio', { name: /^school/i }));
    await user.click(screen.getByRole('button', { name: /continue/i }));

    await user.type(screen.getByLabelText(/contact person/i), 'Amina Diallo');
    await user.type(screen.getByLabelText(/email address/i), 'amina@example.org');
    await user.type(screen.getByLabelText(/phone number/i), '254712345678');
    await user.type(screen.getByLabelText(/school name/i), 'Green Roots Primary School');
    await user.type(screen.getByLabelText(/city or town/i), 'Nairobi');
    await user.type(screen.getByLabelText(/^country$/i), 'Kenya');
    await user.click(screen.getByRole('button', { name: /continue/i }));

    await user.type(screen.getByLabelText(/site name/i), 'Kilimani school garden');
    await user.selectOptions(screen.getByLabelText(/site type/i), 'school-grounds');
    await user.type(screen.getByLabelText(/planned trees/i), '25');
    await user.click(screen.getByLabelText(/permission to plant on this site/i));
    await user.click(screen.getByRole('button', { name: /continue/i }));

    expect(screen.getByText(/green roots primary school/i)).toBeInTheDocument();
    await user.click(screen.getByLabelText(/details are accurate/i));
    await user.click(screen.getByRole('button', { name: /submit for review/i }));

    expect(
      (await screen.findAllByText(/community planter profile ready for review/i)).length
    ).toBeGreaterThan(0);
  });

  it('requires adult supervision for youth groups', async () => {
    const user = userEvent.setup();
    render(<CommunityPlanterOnboardingWizard />);

    await user.click(screen.getByRole('radio', { name: /youth group/i }));
    await user.click(screen.getByRole('button', { name: /continue/i }));

    await user.type(screen.getByLabelText(/contact person/i), 'Tunde Bello');
    await user.type(screen.getByLabelText(/email address/i), 'tunde@example.org');
    await user.type(screen.getByLabelText(/phone number/i), '254700000000');
    await user.type(screen.getByLabelText(/group name/i), 'Mwangaza Youth Club');
    await user.type(screen.getByLabelText(/city or town/i), 'Mombasa');
    await user.type(screen.getByLabelText(/^country$/i), 'Kenya');
    await user.click(screen.getByRole('button', { name: /continue/i }));

    await user.type(screen.getByLabelText(/site name/i), 'Mwangaza plot');
    await user.selectOptions(screen.getByLabelText(/site type/i), 'community-garden');
    await user.type(screen.getByLabelText(/planned trees/i), '10');
    await user.click(screen.getByLabelText(/permission to plant on this site/i));
    await user.click(screen.getByRole('button', { name: /continue/i }));

    await user.click(screen.getByLabelText(/details are accurate/i));
    await user.click(screen.getByRole('button', { name: /submit for review/i }));

    expect(
      screen.getByText(/confirm that an adult supervisor will be present/i)
    ).toBeInTheDocument();
  });
});
