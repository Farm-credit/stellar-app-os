import type { LeafShape } from '@/lib/species/plantingGuide';

const LABELS: Record<LeafShape, string> = {
  broad: 'Broad simple leaf',
  compound: 'Compound leaf with paired leaflets',
  palmate: 'Hand-shaped leaf with leaflets from one point',
  needle: 'Bundle of long needles',
  grass: 'Narrow grass-like leaves on a jointed stem',
  succulent: 'Thick, glossy oval leaves',
};

/** Simple line illustration of a species' leaf form for field identification. */
export function LeafIllustration({ shape, className }: { shape: LeafShape; className?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      role="img"
      aria-label={LABELS[shape]}
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {shape === 'broad' && (
        <>
          <path
            d="M32 6C16 18 14 40 32 58C50 40 48 18 32 6Z"
            fill="currentColor"
            fillOpacity={0.15}
          />
          <path d="M32 10V58M32 24L23 18M32 24L41 18M32 36L22 29M32 36L42 29M32 48L25 42M32 48L39 42" />
        </>
      )}
      {shape === 'compound' && (
        <>
          <path d="M32 4V60" />
          {[12, 22, 32, 42].map((y) => (
            <g key={y}>
              <ellipse cx={22} cy={y} rx={9} ry={3.5} fill="currentColor" fillOpacity={0.15} />
              <ellipse cx={42} cy={y} rx={9} ry={3.5} fill="currentColor" fillOpacity={0.15} />
            </g>
          ))}
          <ellipse cx={32} cy={6} rx={3.5} ry={5} fill="currentColor" fillOpacity={0.15} />
        </>
      )}
      {shape === 'palmate' && (
        <>
          <path d="M32 60V36" />
          {[-60, -30, 0, 30, 60].map((angle) => (
            <ellipse
              key={angle}
              cx={32}
              cy={20}
              rx={5}
              ry={14}
              transform={`rotate(${angle} 32 34)`}
              fill="currentColor"
              fillOpacity={0.15}
            />
          ))}
        </>
      )}
      {shape === 'needle' && (
        <>
          <path d="M32 60V50" />
          <path d="M32 50L18 6M32 50L32 4M32 50L46 6" />
          <path d="M28 50H36" strokeWidth={4} />
        </>
      )}
      {shape === 'grass' && (
        <>
          <path d="M26 62V4" strokeWidth={4} />
          <path d="M22 18H30M22 36H30M22 54H30" />
          <path d="M26 18C36 14 48 14 58 8M26 36C38 32 48 34 58 28M26 36C20 30 12 30 6 24" />
        </>
      )}
      {shape === 'succulent' && (
        <>
          <path d="M32 60V8" />
          <ellipse cx={21} cy={22} rx={10} ry={6} fill="currentColor" fillOpacity={0.25} />
          <ellipse cx={43} cy={22} rx={10} ry={6} fill="currentColor" fillOpacity={0.25} />
          <ellipse cx={21} cy={42} rx={10} ry={6} fill="currentColor" fillOpacity={0.25} />
          <ellipse cx={43} cy={42} rx={10} ry={6} fill="currentColor" fillOpacity={0.25} />
        </>
      )}
    </svg>
  );
}
