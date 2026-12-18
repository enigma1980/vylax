/**
 * Formato y envío de correos de alerta y resumen diario.
 */
import { sendEmail } from './mail';
import { appUrl } from './app-url';
import { formatAlertText, formatAlertResolvedText, fmtShortDate, type AlertMeta } from './alert-text';

// ---------------------------------------------------------------------------
// Tipos compartidos (también usados por alert-outbox)
// ---------------------------------------------------------------------------

export interface AlertEmailPayload extends AlertMeta {
  deviceId:    string;
  hostname:    string;
  clientName:  string | null;
  alertId:     string;
  type:        string;
  severity:    string;
  subject:     string;
  openedAt:    string;
  resolvedAt?: string;
  url:         string;
}

export interface DigestAlertItem {
  alertId:    string;
  type:       string;
  subject:    string;
  severity:   string;
  text:       string;    // formatAlertText result
  openedAt:   string;
  sinceAt:    string;    // when the problem started (condition_since or openedAt)
  isNew:      boolean;
  url:        string;
}

export interface DigestDeviceGroup {
  hostname:    string;
  deviceType:  string | null;
  deviceUrl:   string;
  alerts:      DigestAlertItem[];
}

export interface DigestClientGroup {
  clientName:      string;
  clientAlertsUrl: string;
  criticalCount:   number;
  warningCount:    number;
  devices:         DigestDeviceGroup[];
}

export interface DigestEmailPayload {
  orgName:        string;
  date:           string;  // 'DD/MM/YYYY'
  criticalCount:  number;
  warningCount:   number;
  annotatedCount: number;
  clients:        DigestClientGroup[];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtDate(isoStr: string | null | undefined): string {
  if (!isoStr) return '—';
  try {
    return new Date(isoStr).toLocaleString('es-ES', {
      timeZone: 'Europe/Madrid',
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    });
  } catch {
    return isoStr;
  }
}

// ---------------------------------------------------------------------------
// Correo de alerta individual (abierta, escalada, resuelta)
// ---------------------------------------------------------------------------

type AlertKind = 'opened' | 'escalated' | 'resolved';

function alertBodyText(kind: AlertKind, p: AlertEmailPayload): string {
  if (kind === 'resolved') return formatAlertResolvedText(p.type, p.subject, p);
  return formatAlertText(p.type, p.subject, p);
}

function alertEmailSubject(kind: AlertKind, p: AlertEmailPayload): string {
  const who  = p.clientName ? `${p.hostname} (${p.clientName})` : p.hostname;
  const text = alertBodyText(kind, p);
  if (kind === 'opened')    return `[Crítica] ${who}: ${text}`;
  if (kind === 'escalated') return `[Escalada a crítica] ${who}: ${text}`;
  return `[Resuelta] ${who}: ${text}`;
}

function alertHtml(kind: AlertKind, p: AlertEmailPayload): string {
  const isResolved = kind === 'resolved';
  const hColor     = isResolved ? '#16a34a' : kind === 'escalated' ? '#d97706' : '#dc2626';
  const hText      = isResolved
    ? 'Alerta resuelta'
    : kind === 'escalated' ? 'Alerta escalada a crítica' : 'Alerta crítica';
  const dateLabel  = isResolved ? 'Resuelta' : 'Detectada';
  const dateVal    = isResolved
    ? fmtDate(p.resolvedAt ?? p.openedAt)
    : fmtDate(p.openedAt);
  const bodyText   = alertBodyText(kind, p);

  return `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"></head>
<body style="font-family:Arial,Helvetica,sans-serif;color:#1a1a1a;max-width:600px;margin:0 auto;padding:24px;">
<h2 style="color:${hColor};margin:0 0 16px;">${hText}</h2>
<table style="border-collapse:collapse;width:100%;margin-bottom:20px;">
<tr><td style="padding:5px 16px 5px 0;color:#666;vertical-align:top;white-space:nowrap;">Equipo</td><td style="padding:5px 0;font-weight:600;">${esc(p.hostname)}</td></tr>
${p.clientName ? `<tr><td style="padding:5px 16px 5px 0;color:#666;">Cliente</td><td style="padding:5px 0;">${esc(p.clientName)}</td></tr>` : ''}
<tr><td style="padding:5px 16px 5px 0;color:#666;">Problema</td><td style="padding:5px 0;">${esc(bodyText)}</td></tr>
<tr><td style="padding:5px 16px 5px 0;color:#666;">Gravedad</td><td style="padding:5px 0;">${isResolved ? '—' : 'Crítica'}</td></tr>
<tr><td style="padding:5px 16px 5px 0;color:#666;">${dateLabel}</td><td style="padding:5px 0;">${esc(dateVal)}</td></tr>
</table>
<p style="margin:0 0 24px;"><a href="${esc(p.url)}" style="color:#2563eb;text-decoration:none;">Ver alerta →</a></p>
<hr style="border:none;border-top:1px solid #eee;margin:0 0 16px;">
<p style="margin:0;color:#999;font-size:12px;">Guaitiq · <a href="${esc(appUrl())}" style="color:#999;">Portal de gestión</a></p>
</body></html>`;
}

function alertText(kind: AlertKind, p: AlertEmailPayload): string {
  const isResolved = kind === 'resolved';
  const headerLine = isResolved
    ? 'Alerta resuelta.'
    : kind === 'escalated' ? 'Alerta escalada a crítica.' : 'Se ha abierto una alerta crítica.';
  const dateLabel  = isResolved ? 'Resuelta' : 'Detectada';
  const dateVal    = isResolved ? fmtDate(p.resolvedAt ?? p.openedAt) : fmtDate(p.openedAt);
  const bodyText   = alertBodyText(kind, p);

  const lines = [headerLine, ''];
  lines.push(`Equipo:    ${p.hostname}`);
  if (p.clientName) lines.push(`Cliente:   ${p.clientName}`);
  lines.push(
    `Problema:  ${bodyText}`,
    `Gravedad:  ${isResolved ? '—' : 'Crítica'}`,
    `${dateLabel}:  ${dateVal}`,
    '',
    `Ver alerta: ${p.url}`,
  );
  return lines.join('\n');
}

export async function sendAlertEmail(
  recipients: string[],
  kind:       AlertKind,
  payload:    AlertEmailPayload,
): Promise<void> {
  if (recipients.length === 0) return;
  const subject = alertEmailSubject(kind, payload);
  for (const to of recipients) {
    await sendEmail({ to, subject, html: alertHtml(kind, payload), text: alertText(kind, payload) });
  }
}

// ---------------------------------------------------------------------------
// Correo de resumen diario
// ---------------------------------------------------------------------------

export function digestEmailSubject(p: DigestEmailPayload): string {
  return `Resumen de alertas – ${p.orgName} – ${p.date}`;
}

function severityLabel(sev: string): string {
  return sev === 'critico' ? '[Crítica]' : '[Aviso]';
}

function digestClientHtmlSection(client: DigestClientGroup): string {
  const header = `<h3 style="margin:20px 0 6px;border-bottom:1px solid #eee;padding-bottom:4px;">` +
    `<a href="${esc(client.clientAlertsUrl)}" style="color:#1a1a1a;text-decoration:none;">${esc(client.clientName)}</a>` +
    ` <span style="font-weight:normal;color:#666;font-size:0.9em;">(` +
    (client.criticalCount ? `<span style="color:#dc2626;">${client.criticalCount} crítica${client.criticalCount !== 1 ? 's' : ''}</span>` : '') +
    (client.criticalCount && client.warningCount ? ' · ' : '') +
    (client.warningCount ? `${client.warningCount} aviso${client.warningCount !== 1 ? 's' : ''}` : '') +
    `)</span></h3>`;

  const rows = client.devices.map(dev => {
    const typeStr = dev.deviceType ? ` <span style="color:#888;font-size:0.85em;">${esc(dev.deviceType)}</span>` : '';
    const devHeader = `<div style="margin:10px 0 4px;"><strong><a href="${esc(dev.deviceUrl)}" style="color:#1a1a1a;text-decoration:none;">${esc(dev.hostname)}</a></strong>${typeStr}</div>`;
    const alertRows = dev.alerts.map(a => {
      const sevColor  = a.severity === 'critico' ? '#dc2626' : '#d97706';
      const newBadge  = a.isNew ? ` <span style="color:#16a34a;font-size:0.8em;font-weight:600;">NUEVO</span>` : '';
      const dateStr   = fmtShortDate(a.sinceAt);
      return `<div style="margin:3px 0 3px 12px;font-size:0.95em;">` +
        `<span style="color:${sevColor};font-weight:600;">${esc(severityLabel(a.severity))}</span> ` +
        `<a href="${esc(a.url)}" style="color:#1a1a1a;text-decoration:none;">${esc(a.text)}</a>` +
        (dateStr ? ` <span style="color:#888;font-size:0.85em;">desde el ${esc(dateStr)}</span>` : '') +
        newBadge +
        `</div>`;
    }).join('');
    return devHeader + alertRows;
  }).join('');

  return header + rows;
}

function digestClientTextSection(client: DigestClientGroup): string {
  const lines: string[] = [];
  const counts = [
    client.criticalCount ? `${client.criticalCount} crítica${client.criticalCount !== 1 ? 's' : ''}` : '',
    client.warningCount  ? `${client.warningCount} aviso${client.warningCount !== 1 ? 's' : ''}` : '',
  ].filter(Boolean).join(' · ');
  lines.push(`${client.clientName.toUpperCase()}${counts ? ` (${counts})` : ''}`);

  for (const dev of client.devices) {
    const typeStr = dev.deviceType ? ` [${dev.deviceType}]` : '';
    lines.push(`  ${dev.hostname}${typeStr}`);
    for (const a of dev.alerts) {
      const dateStr  = fmtShortDate(a.sinceAt);
      const newMark  = a.isNew ? ' NUEVO' : '';
      const datePart = dateStr ? ` — desde el ${dateStr}` : '';
      lines.push(`    ${severityLabel(a.severity)} ${a.text}${datePart}${newMark}`);
    }
  }
  return lines.join('\n');
}

function digestHtml(p: DigestEmailPayload): string {
  const alertasUrl = `${appUrl()}/alertas`;
  const summary    = [
    `<span style="color:#dc2626;font-weight:600;">${p.criticalCount} crítica${p.criticalCount !== 1 ? 's' : ''}</span>`,
    `${p.warningCount} aviso${p.warningCount !== 1 ? 's' : ''}`,
    `${p.annotatedCount} anotada${p.annotatedCount !== 1 ? 's' : ''} en seguimiento`,
  ].join(' · ');

  const clientSections = p.clients.length
    ? p.clients.map(digestClientHtmlSection).join('\n')
    : '<p style="color:#666;">No hay alertas activas.</p>';

  return `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"></head>
<body style="font-family:Arial,Helvetica,sans-serif;color:#1a1a1a;max-width:600px;margin:0 auto;padding:24px;">
<h2 style="margin:0 0 4px;">Resumen de alertas</h2>
<p style="margin:0 0 8px;color:#666;">${esc(p.orgName)} · ${esc(p.date)}</p>
${summary ? `<p style="margin:0 0 20px;">${summary}</p>` : ''}
${clientSections}
<p style="margin:20px 0 24px;"><a href="${esc(alertasUrl)}" style="color:#2563eb;text-decoration:none;">Ver todas las alertas →</a></p>
<hr style="border:none;border-top:1px solid #eee;margin:0 0 16px;">
<p style="margin:0;color:#999;font-size:12px;">Guaitiq · <a href="${esc(appUrl())}" style="color:#999;">Portal de gestión</a></p>
</body></html>`;
}

function digestText(p: DigestEmailPayload): string {
  const counts = [
    `${p.criticalCount} crítica${p.criticalCount !== 1 ? 's' : ''}`,
    `${p.warningCount} aviso${p.warningCount !== 1 ? 's' : ''}`,
    `${p.annotatedCount} anotada${p.annotatedCount !== 1 ? 's' : ''} en seguimiento`,
  ].join(' · ');

  const lines: string[] = [
    `Resumen de alertas`,
    `${p.orgName} · ${p.date}`,
    counts,
    '',
  ];

  for (const client of p.clients) {
    lines.push(digestClientTextSection(client));
    lines.push('');
  }

  if (!p.clients.length) lines.push('No hay alertas activas.', '');

  lines.push(`Ver todas las alertas: ${appUrl()}/alertas`);
  return lines.join('\n');
}

export async function sendDigestEmail(
  recipients: string[],
  payload:    DigestEmailPayload,
): Promise<void> {
  if (recipients.length === 0) return;
  const subject = digestEmailSubject(payload);
  for (const to of recipients) {
    await sendEmail({ to, subject, html: digestHtml(payload), text: digestText(payload) });
  }
}
