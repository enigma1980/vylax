import { type NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { evaluateAllOrgs } from '@/lib/alert-engine';
import { processOutbox } from '@/lib/alert-outbox';

// Protegido con INTERNAL_SECRET: solo debe ser alcanzable desde localhost (nginx deniega /api/internal/ desde fuera).
export async function POST(req: NextRequest): Promise<NextResponse> {
  const secret = process.env.INTERNAL_SECRET;
  if (!secret) {
    // En desarrollo, si no hay secreto configurado, solo se permite desde localhost.
    const fwd = req.headers.get('x-forwarded-for') ?? '';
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

  const now     = new Date();
  const results = await evaluateAllOrgs(db, now);
  const outbox  = await processOutbox(db, now);

  const summary = {
    at:          now.toISOString(),
    orgs:        results.length,
    lockSkipped: results.filter(r => r.lockSkipped).length,
    opened:      results.reduce((s, r) => s + r.opened, 0),
    escalated:   results.reduce((s, r) => s + r.escalated, 0),
    resolved:    results.reduce((s, r) => s + r.resolved, 0),
    outbox,
    details:     results,
  };

  return NextResponse.json(summary);
}
