import { type NextRequest, NextResponse } from 'next/server';
import { getPool } from '@/lib/db/client';
import { attendanceCheckInSchema, eventIdSchema } from '@/lib/volunteers/schema';
import { checkInAttendance, listAttendance } from '@/lib/volunteers/service';
import { volunteerWallet, volunteerResponse } from '@/lib/volunteers/auth';

export const runtime = 'nodejs';
type Context = { params: Promise<{ eventId: string }> };

/** Lists attendance passes and check-in state for the coordinator or the caller. */
export async function GET(request: NextRequest, context: Context) {
  try {
    const wallet = await volunteerWallet(request);
    const id = eventIdSchema.parse((await context.params).eventId);
    return NextResponse.json({
      attendance: await listAttendance(getPool(), id, wallet),
    });
  } catch (error) {
    return volunteerResponse(error);
  }
}

/** Coordinator scans a volunteer's attendance QR pass to record their arrival. */
export async function POST(request: NextRequest, context: Context) {
  try {
    const wallet = await volunteerWallet(request);
    const id = eventIdSchema.parse((await context.params).eventId);
    const input = attendanceCheckInSchema.parse(await request.json());
    return NextResponse.json({
      attendance: await checkInAttendance(getPool(), id, wallet, input),
    });
  } catch (error) {
    return volunteerResponse(error);
  }
}
