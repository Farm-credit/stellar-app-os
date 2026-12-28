'use client';

import { useEffect, useState, type ReactNode, type RefObject } from 'react';
import { getARAssetForSpecies } from '@/components/ar/arSpeciesData';
import { drawProceduralTreeModel } from '@/lib/ar/procedural-tree-model';

interface ProceduralTreeCanvasProps {
  species: string;
  scale: number;
  rotation: number;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  fallback: ReactNode;
}

export function ProceduralTreeCanvas({
  species,
  scale,
  rotation,
  canvasRef,
  fallback,
}: ProceduralTreeCanvasProps) {
  const [canvasUnavailable, setCanvasUnavailable] = useState(false);
  const profile = getARAssetForSpecies(species);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof CanvasRenderingContext2D === 'undefined') {
      setCanvasUnavailable(true);
      return;
    }
    const context = canvas.getContext('2d');
    if (!context) {
      setCanvasUnavailable(true);
      return;
    }

    canvas.width = 440;
    canvas.height = 620;
    const modelProfile = profile ?? getARAssetForSpecies('Teak') ?? undefined;
    if (!modelProfile) {
      setCanvasUnavailable(true);
      return;
    }
    drawProceduralTreeModel(context, modelProfile, canvas.width, canvas.height, scale, rotation);
    setCanvasUnavailable(false);
  }, [canvasRef, profile, rotation, scale]);

  return (
    <>
      <canvas
        ref={canvasRef}
        data-testid="ar-tree-model"
        aria-label={`${profile?.name ?? species} procedural 3D tree model`}
        className="absolute inset-0 h-full w-full"
      />
      {canvasUnavailable ? fallback : null}
    </>
  );
}
