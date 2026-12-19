/**
 * GET /api/sponsors/annual-impact/image — Issue #1712
 * 1200x630 PNG year-in-review share card embedded in the December annual
 * impact email. Query values are HMAC-signed by the email builder; unsigned
 * or tampered requests get 403.
 */
import { ImageResponse } from 'next/og';
import { type NextRequest, NextResponse } from 'next/server';
import { verifyAnnualImpactImageQuery } from '@/lib/sponsorship/annual-impact-image';

export const runtime = 'nodejs';

function formatCo2(kg: number): string {
  return kg >= 1000
    ? `${(kg / 1000).toFixed(1)} t`
    : `${Math.round(kg).toLocaleString('en-US')} kg`;
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        flex: 1,
        padding: '28px 24px',
        borderRadius: 20,
        background: 'rgba(134,239,172,0.12)',
      }}
    >
      <div style={{ display: 'flex', fontSize: 64, fontWeight: 800, color: '#ffffff' }}>
        {value}
      </div>
      <div style={{ display: 'flex', fontSize: 24, marginTop: 6, color: '#bbf7d0' }}>{label}</div>
    </div>
  );
}

export function GET(request: NextRequest) {
  const result = verifyAnnualImpactImageQuery(request.nextUrl.searchParams);
  if (!result.ok) {
    return result.reason === 'unconfigured'
      ? NextResponse.json(
          { success: false, error: 'Image signing not configured' },
          { status: 503 }
        )
      : NextResponse.json({ success: false, error: 'Invalid signature' }, { status: 403 });
  }
  const { name, year, trees, co2Kg, species, milestones } = result.params;

  return new ImageResponse(
    <div
      style={{
        width: '1200px',
        height: '630px',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        padding: '56px 72px',
        background: 'linear-gradient(135deg, #052e16 0%, #14532d 50%, #166534 100%)',
        color: '#ffffff',
        fontFamily: 'sans-serif',
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        <div style={{ display: 'flex', fontSize: 26, color: '#86efac', letterSpacing: '0.08em' }}>
          {`🌳 ${year} YEAR IN REVIEW`}
        </div>
        <div style={{ display: 'flex', fontSize: 64, fontWeight: 800, marginTop: 12 }}>
          {`${name}'s impact`}
        </div>
      </div>

      <div style={{ display: 'flex', gap: 24 }}>
        <Stat value={trees.toLocaleString('en-US')} label={trees === 1 ? 'tree' : 'trees'} />
        <Stat value={formatCo2(co2Kg)} label={`CO₂ absorbed in ${year}`} />
        <Stat value={String(species)} label="species" />
        <Stat value={String(milestones)} label={milestones === 1 ? 'milestone' : 'milestones'} />
      </div>

      <div style={{ display: 'flex', fontSize: 24, color: '#86efac' }}>
        FarmCredit tree sponsorship · Decentralized reforestation on Stellar
      </div>
    </div>,
    { width: 1200, height: 630 }
  );
}
