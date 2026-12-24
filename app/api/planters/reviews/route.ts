import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { StrKey } from '@stellar/stellar-sdk';
import { verifyPlanterJwt } from '@/lib/auth/jwt';
import { type Review, type ReviewFormValues } from '@/lib/review-types';

type ReviewSubmission = ReviewFormValues & { planterId: string };

// In-memory review storage is retained for this route; registration records are persisted in PostgreSQL.
const reviewsStore: Review[] = [];

async function getAuthenticatedWallet(request: Request): Promise<string | null> {
  if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET) return null;
  const authorization = request.headers.get('authorization');
  if (!authorization?.startsWith('Bearer ')) return null;

  const payload = await verifyPlanterJwt(authorization.slice(7));
  if (
    payload?.role !== 'planter' ||
    payload.type !== 'access' ||
    typeof payload.sub !== 'string' ||
    !StrKey.isValidEd25519PublicKey(payload.sub)
  ) {
    return null;
  }
  return payload.sub;
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const planterId = searchParams.get('planterId');
    if (!planterId) {
      return NextResponse.json({ error: 'planterId is required' }, { status: 400 });
    }

    const planterReviews = reviewsStore
      .filter((review) => review.planterId === planterId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    return NextResponse.json(planterReviews, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    console.error('Error fetching reviews:', error);
    return NextResponse.json({ error: 'Failed to fetch reviews' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const sponsorId = await getAuthenticatedWallet(request);
  if (!sponsorId) {
    return NextResponse.json(
      { error: 'A verified Stellar wallet session is required to submit a review' },
      { status: 401 }
    );
  }

  try {
    let body: Partial<ReviewSubmission>;
    try {
      body = (await request.json()) as Partial<ReviewSubmission>;
    } catch {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }
    const { planterId, rating, quality, responsiveness, treeHealth, comment } = body;

    if (typeof planterId !== 'string' || !planterId.trim()) {
      return NextResponse.json({ error: 'planterId is required' }, { status: 400 });
    }

    const ratings = [rating, quality, responsiveness, treeHealth];
    if (
      ratings.some(
        (value) => !Number.isInteger(value) || Number(value) < 1 || Number(value) > 5
      )
    ) {
      return NextResponse.json(
        { error: 'All ratings must be whole numbers between 1 and 5' },
        { status: 400 }
      );
    }
    if (comment !== undefined && (typeof comment !== 'string' || comment.length > 2000)) {
      return NextResponse.json(
        { error: 'Comment must be 2,000 characters or fewer' },
        { status: 400 }
      );
    }

    const existingReview = reviewsStore.find(
      (review) => review.planterId === planterId && review.sponsorId === sponsorId
    );
    if (existingReview) {
      return NextResponse.json(
        { error: 'You have already reviewed this planter' },
        { status: 409 }
      );
    }

    const now = new Date().toISOString();
    const newReview: Review = {
      id: `review-${randomUUID()}`,
      planterId,
      sponsorId,
      rating: Number(rating),
      quality: Number(quality),
      responsiveness: Number(responsiveness),
      treeHealth: Number(treeHealth),
      comment: typeof comment === 'string' && comment.trim() ? comment.trim() : undefined,
      createdAt: now,
      updatedAt: now,
    };

    reviewsStore.push(newReview);
    return NextResponse.json(newReview, { status: 201 });
  } catch (error) {
    console.error('Error creating review:', error);
    return NextResponse.json({ error: 'Failed to create review' }, { status: 500 });
  }
}
