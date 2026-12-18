import { db } from '@/db';
import { orgAlertConfig } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { getSession } from '@/lib/dal';
import { AlertasConfigView } from './AlertasConfigView';

export const metadata = { title: 'Alertas' };

export default async function AlertasPage() {
  const session = await getSession('page');
  const cfg     = await db.query.orgAlertConfig.findFirst({
    where: eq(orgAlertConfig.orgId, session.orgId),
  });

  return (
    <div className="settings-wrap">
      <h1 className="page-title">Ajustes de alertas</h1>
      <AlertasConfigView
        initialRecipients = {cfg?.emailRecipients ?? []}
        initialDigestHour = {cfg?.digestHour ?? 8}
        initialWebhookUrl = {cfg?.webhookUrl ?? null}
        webhookConfigured = {!!(cfg?.webhookSecretEncrypted)}
        isAdmin           = {session.role === 'admin'}
      />
    </div>
  );
}
