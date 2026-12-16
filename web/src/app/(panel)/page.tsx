import { getSession } from '@/lib/dal';
import { getOverviewData } from '@/lib/dashboard';
import { AttentionList } from './AttentionList';
import { OnboardingWizard } from './OnboardingWizard';
import Link from 'next/link';
import { db } from '@/db';
import { organizations, enrollmentTokens } from '@/db/schema';
import { eq } from 'drizzle-orm';

export default async function PanelHome() {
  const session = await getSession('page');
  const data    = await getOverviewData(session.orgId);

  const {
    totalDevices, onlineCount, onlinePct,
    noRepCount, noRepServers,
    pendingCount,
    attentionItems, attentionCrit, attentionWarn,
    clientList,
    updatePct, atDay, withDaily,
    dayCountArr,
    avOkCount, avTotal, diskOkCount, diskTotal,
  } = data;

  const attentionTotal = attentionCrit + attentionWarn;
  const chartPoints    = buildChartPoints(dayCountArr);

  // Asistente de primeros pasos: para admin mientras no se haya completado
  const hasClients = clientList.length > 0;
  let showWizard = false;
  let wizStep:   2 | 3 | undefined;
  let wizClient: string | undefined;
  let wizToken:  string | undefined;
  let wizPrefix: string | undefined;

  if (session.role === 'admin') {
    const org = await db.query.organizations.findFirst({
      columns: { onboardingCompletedAt: true, onboardingStep: true, onboardingClientId: true, onboardingTokenId: true },
      where:   eq(organizations.id, session.orgId),
    });
    if (!org?.onboardingCompletedAt) {
      const hasProgress = org?.onboardingStep != null;
      showWizard = !hasClients || hasProgress;
      if (hasProgress) {
        wizStep   = (org!.onboardingStep as 2 | 3);
        wizClient = org!.onboardingClientId ?? undefined;
        wizToken  = org!.onboardingTokenId  ?? undefined;
        if (wizToken) {
          const tok = await db.query.enrollmentTokens.findFirst({
            columns: { tokenPrefix: true },
            where:   eq(enrollmentTokens.id, wizToken),
          });
          if (tok) wizPrefix = `gq_enr_${tok.tokenPrefix}`;
        }
      }
    }
  }

  // Clientes para aside: max 8, el resto son los "sin incidencias"
  const withIssues = clientList.filter(c => c.semaphore !== 'ok');
  const withoutIssues = clientList.filter(c => c.semaphore === 'ok');
  const shownClients = clientList.slice(0, 8);
  const hiddenOk     = withoutIssues.length - Math.max(0, withoutIssues.length - Math.max(0, clientList.length - 8));

  return (
    <div style={{ maxWidth: '1680px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '20px' }}>

      {showWizard && (
        <OnboardingWizard
          orgId={session.orgId}
          hasClients={hasClients}
          savedStep={wizStep}
          savedClientId={wizClient}
          savedTokenId={wizToken}
          savedPrefix={wizPrefix}
          agentServerUrl={process.env.AGENT_SERVER_URL ?? (process.env.NODE_ENV === 'production' ? '' : 'http://localhost:3000')}
        />
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
        <h1 style={{ margin: 0, fontSize: '22px', fontWeight: 600 }}>Vista general</h1>
      </div>

      {/* Fila de 5 cifras */}
      <section
        aria-label="Resumen"
        style={{
          background: 'var(--card)', border: '1px solid var(--border)',
          borderRadius: '12px', padding: '18px 20px',
        }}
      >
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: '0' }}>
          <StatCell
            href="/equipos"
            label="Equipos"
            value={totalDevices}
            sub={`en ${clientList.length} cliente${clientList.length !== 1 ? 's' : ''}`}
          />
          <StatCell
            href="/equipos"
            label="En línea"
            value={onlineCount}
            sub={`${onlinePct} % de la flota`}
            color="var(--green)"
            sep
          />
          <StatCell
            href="/equipos?filter=no_report"
            label="Sin reportar"
            value={noRepCount}
            sub={noRepServers > 0 ? `${noRepServers} servidor${noRepServers !== 1 ? 'es' : ''}` : 'ningún servidor'}
            color={noRepCount > 0 ? 'var(--red)' : undefined}
            sep
          />
          <StatCell
            href="/equipos?filter=con_avisos"
            label="Requieren atención"
            value={attentionTotal}
            sub={attentionTotal > 0 ? `${attentionCrit} críticos · ${attentionWarn} avisos` : 'todo correcto'}
            color={attentionCrit > 0 ? 'var(--red)' : attentionWarn > 0 ? 'var(--amber)' : undefined}
            sep
          />
          <StatCell
            href="/pendientes"
            label="Pendientes de asignar"
            value={pendingCount}
            sub="equipos sin cliente"
            color={pendingCount > 0 ? 'var(--amber)' : undefined}
            sep
          />
        </div>
      </section>

      {/* Columnas: lista de atención + aside */}
      <div className="dash-cols">

        {/* Lista Requieren atención */}
        <div style={{
          flex: '999 1 500px', minWidth: 0,
          background: 'var(--card)', border: '1px solid var(--border)',
          borderRadius: '12px', padding: '18px 20px',
          display: 'flex', flexDirection: 'column', gap: '14px',
        }}>
          <h2 style={{ margin: 0, fontSize: '15px', fontWeight: 600 }}>Requieren atención</h2>
          <AttentionList items={attentionItems} />
        </div>

        {/* Aside derecho */}
        <aside className="dash-aside">

          {/* Clientes */}
          <div style={{
            background: 'var(--card)', border: '1px solid var(--border)',
            borderRadius: '12px', padding: '18px',
            display: 'flex', flexDirection: 'column', gap: '10px',
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
              <h2 style={{ margin: 0, fontSize: '15px', fontWeight: 600 }}>Clientes</h2>
              <Link href="/clientes" style={{ fontSize: '12px', color: 'var(--accent)', textDecoration: 'none' }}>
                Ver todos
              </Link>
            </div>
            {shownClients.length === 0 ? (
              <p style={{ fontSize: '13px', color: 'var(--text-sec)', margin: 0 }}>Sin clientes</p>
            ) : (
              <>
                {shownClients.map(c => (
                  <Link key={c.id} href={`/clientes/${c.id}`}
                    style={{ textDecoration: 'none', color: 'inherit' }}>
                    <div className="hw-item" style={{
                      display: 'flex', alignItems: 'center', gap: '10px',
                      padding: '7px 8px', borderRadius: '8px',
                    }}>
                      <span style={{
                        width: '8px', height: '8px', borderRadius: '50%', flexShrink: 0,
                        background: SEM_COLOR[c.semaphore],
                      }} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{
                          fontSize: '13px', fontWeight: 500,
                          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                        }}>
                          {c.name}
                        </div>
                        <div style={{ fontSize: '12px', color: 'var(--text-sec)' }}>
                          {c.total} equipo{c.total !== 1 ? 's' : ''} · {c.online} en línea
                          {c.semaphore !== 'ok' && (
                            <span style={{ color: SEM_COLOR[c.semaphore], marginLeft: '6px' }}>
                              {c.reason}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </Link>
                ))}
                {hiddenOk > 0 && (
                  <p style={{ fontSize: '12px', color: 'var(--text-sec)', margin: '4px 0 0 8px' }}>
                    + {hiddenOk} cliente{hiddenOk !== 1 ? 's' : ''} sin incidencias
                  </p>
                )}
              </>
            )}
          </div>

          {/* Estado de la flota */}
          <div style={{
            background: 'var(--card)', border: '1px solid var(--border)',
            borderRadius: '12px', padding: '18px',
            display: 'flex', flexDirection: 'column', gap: '12px',
          }}>
            <h2 style={{ margin: 0, fontSize: '15px', fontWeight: 600 }}>Estado de la flota</h2>
            <FleetBar
              label="Actualizaciones al día"
              ok={atDay} total={withDaily}
              pct={updatePct}
            />
            <FleetBar
              label="Antivirus correcto"
              ok={avOkCount} total={avTotal}
              pct={avTotal > 0 ? Math.round((avOkCount / avTotal) * 100) : 0}
            />
            <FleetBar
              label="Discos sanos"
              ok={diskOkCount} total={diskTotal}
              pct={diskTotal > 0 ? Math.round((diskOkCount / diskTotal) * 100) : 0}
            />
          </div>

          {/* Gráfica 7 días */}
          <div style={{
            background: 'var(--card)', border: '1px solid var(--border)',
            borderRadius: '12px', padding: '18px',
            display: 'flex', flexDirection: 'column', gap: '8px',
          }}>
            <h2 style={{ margin: 0, fontSize: '15px', fontWeight: 600 }}>En línea · 7 días</h2>
            <svg viewBox="0 0 300 110" role="img" aria-label="Equipos en línea por día" style={{ width: '100%', height: 'auto' }}>
              <defs>
                <linearGradient id="g7d" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor="var(--accent)" stopOpacity="0.35" />
                  <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
                </linearGradient>
              </defs>
              <g stroke="var(--border)" strokeDasharray="4 4">
                <line x1="0" y1="20" x2="300" y2="20" />
                <line x1="0" y1="55" x2="300" y2="55" />
                <line x1="0" y1="90" x2="300" y2="90" />
              </g>
              {chartPoints && (
                <>
                  <path d={`${chartPoints} L300 95 L0 95 Z`} fill="url(#g7d)" />
                  <path d={chartPoints} fill="none" stroke="var(--accent)" strokeWidth="2.5" />
                </>
              )}
            </svg>
          </div>

        </aside>
      </div>
    </div>
  );
}

// ─── Helpers de UI ────────────────────────────────────────────────────────────

const SEM_COLOR: Record<string, string> = {
  ok:   'var(--green)',
  warn: 'var(--amber)',
  crit: 'var(--red)',
};

function StatCell({
  href, label, value, sub, color, sep,
}: {
  href:   string;
  label:  string;
  value:  number;
  sub:    string;
  color?: string;
  sep?:   boolean;
}) {
  return (
    <Link href={href} style={{ textDecoration: 'none', color: 'inherit' }}>
      <div
        className="hw-item"
        style={{
          display: 'flex', flexDirection: 'column', gap: '4px',
          padding: '8px 16px', borderRadius: '8px',
          ...(sep ? { borderLeft: '1px solid var(--border)' } : {}),
        }}
      >
        <span style={{ fontSize: '12px', color: 'var(--text-sec)' }}>{label}</span>
        <span style={{ fontSize: '26px', fontWeight: 700, color: color ?? 'var(--text)', lineHeight: 1 }}>
          {value}
        </span>
        <span style={{ fontSize: '11px', color: 'var(--text-sec)' }}>{sub}</span>
      </div>
    </Link>
  );
}

function FleetBar({ label, ok, total, pct }: { label: string; ok: number; total: number; pct: number }) {
  const barColor = pct >= 90 ? 'var(--green)' : pct >= 70 ? 'var(--amber)' : 'var(--red)';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px' }}>
        <span style={{ color: 'var(--text-sec)' }}>{label}</span>
        <span style={{ color: 'var(--text-sec)' }}>
          {total > 0 ? `${ok} / ${total}` : 'Sin datos'}
        </span>
      </div>
      {total > 0 && (
        <div style={{ height: '5px', background: 'var(--border)', borderRadius: '999px', overflow: 'hidden' }}>
          <div style={{ height: '100%', borderRadius: '999px', background: barColor, width: `${pct}%` }} />
        </div>
      )}
    </div>
  );
}

function buildChartPoints(dayCountArr: Array<{ day: string; count: number }>): string | null {
  if (dayCountArr.length === 0) return null;

  const counts = dayCountArr.map(d => d.count);
  const max    = Math.max(...counts, 1);
  const min    = Math.min(...counts, 0);
  const range  = max - min || 1;

  const n    = dayCountArr.length;
  const step = n > 1 ? 300 / (n - 1) : 0;
  const toY  = (v: number) => 90 - Math.round(((v - min) / range) * 70);

  const pts = dayCountArr
    .map((d, i) => `${Math.round(i * step)} ${toY(d.count)}`)
    .join(' L');

  return `M${pts}`;
}
