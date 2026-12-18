import { type NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { enqueueDigests } from '@/lib/alert-outbox';
import { processOutbox } from '@/lib/alert-outbox';

// Protegido igual que /api/internal/evaluate.
export async function POST(req: NextRequest): Promise<NextResponse> {
  const secret = process.env.INTERNAL_SECRET;
  if (!secret) {
    const fwd     = req.headers.get('x-forwarded-for') ?? '';
    const isLocal = !fwd || fwd.startsWith('127.') || fwd === '::1';
    if (!isLocal) {
      return NextResponse.json({ error: 'INTERNAL_SECRET not configured' }, { status: 500 });
    }
  } else {
    const auth = req.headers.get('authorization') ?? '';
    if (auth !== `Bearer ${secret}`) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
  }

  const now      = new Date();
  const enqueued = await enqueueDigests(db, now);
  const outbox   = await processOutbox(db, now);

  return NextResponse.json({ at: now.toISOString(), enqueued, outbox });
}
