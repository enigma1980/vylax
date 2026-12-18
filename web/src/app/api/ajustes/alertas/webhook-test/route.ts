import { NextResponse } from 'next/server';
import { db } from '@/db';
import { orgAlertConfig } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { getSession, UnauthenticatedError } from '@/lib/dal';
import { decryptValue } from '@/lib/crypto';
import { sendWebhook } from '@/lib/alert-webhook';
import { appUrl } from '@/lib/app-url';

function handleErr(e: unknown) {
  const err = e as { httpStatus?: number; message?: string };
  return NextResponse.json({ error: err.message ?? 'Error interno' }, { status: err.httpStatus ?? 500 });
}

/** POST /api/ajustes/alertas/webhook-test — envía prueba al webhook (solo admin) */
export async function POST() {
  let session;
  try { session = await getSession('route'); }
  catch (e) {
    if (e instanceof UnauthenticatedError) return NextResponse.json({ error: 'no autorizado' }, { status: 401 });
    throw e;
  }
  if (session.role !== 'admin') return NextResponse.json({ error: 'prohibido' }, { status: 403 });

  const cfg = await db.query.orgAlertConfig.findFirst({
    where: eq(orgAlertConfig.orgId, session.orgId),
  });

  if (!cfg?.webhookUrl) {
    return NextResponse.json({ error: 'No hay URL de webhook configurada' }, { status: 422 });
  }

  const secret = cfg.webhookSecretEncrypted ? decryptValue(cfg.webhookSecretEncrypted) : '';

  try {
    await sendWebhook(cfg.webhookUrl, secret, {
      event:           'alert.test',
      alert_id:        null,
      device_id:       null,
      device_hostname: 'TEST-DEVICE',
      client_name:     'Test',
      type:            'no_report',
      severity:        'aviso',
      subject:         '',
      detail:          'Prueba de webhook de Guaitiq',
      opened_at:       new Date().toISOString(),
      resolved_at:     null,
      url:             `${appUrl()}/alertas`,
    });
    return NextResponse.json({ ok: true });
  } catch (e) { return handleErr(e); }
}
