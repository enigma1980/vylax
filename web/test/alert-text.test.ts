/**
 * Tests de formatAlertText y formatAlertResolvedText para los 11 tipos de alerta.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { formatAlertText, formatAlertResolvedText } from '../src/lib/alert-text';

// ---------------------------------------------------------------------------
// formatAlertText – tipos abiertos
// ---------------------------------------------------------------------------

describe('formatAlertText – no_report', () => {
  test('formato nuevo: fecha y días (plural)', () => {
    assert.equal(
      formatAlertText('no_report', '', { no_report_since: '2026-12-14T10:00:00.000Z', no_report_days: 4 }),
      'No reporta desde el 14/12 (hace 4 días)',
    );
  });
  test('formato nuevo: 1 día en singular', () => {
    assert.equal(
      formatAlertText('no_report', '', { no_report_since: '2026-12-17T10:00:00.000Z', no_report_days: 1 }),
      'No reporta desde el 17/12 (hace 1 día)',
    );
  });
  test('fallback: desde último contacto en días (sin no_report_since)', () => {
    assert.equal(
      formatAlertText('no_report', '', { detail: 'Último contacto hace 3 días' }),
      'No reporta desde hace 3 días',
    );
  });
  test('fallback: desde último contacto en horas (sin no_report_since)', () => {
    assert.equal(
      formatAlertText('no_report', '', { detail: 'Último contacto hace 2 h' }),
      'No reporta desde hace 2 h',
    );
  });
  test('fallback: sin contacto conocido', () => {
    assert.equal(
      formatAlertText('no_report', '', { detail: 'Sin contacto conocido' }),
      'No reporta (sin contacto conocido)',
    );
  });
});

describe('formatAlertText – volume', () => {
  test('porcentaje y GB libres', () => {
    assert.equal(
      formatAlertText('volume', 'C:', { free_pct: 3, free_gb: 12 }),
      'Disco C: con 3 % libre (12 GB)',
    );
  });
  test('porcentaje + GB + días restantes', () => {
    assert.equal(
      formatAlertText('volume', 'D:', { free_pct: 8, free_gb: 20, days_left: 5 }),
      'Disco D: con 8 % libre (20 GB), se llenará en ~5 días',
    );
  });
  test('solo tasa de llenado sin umbral de % bajo', () => {
    assert.equal(
      formatAlertText('volume', 'E:', { days_left: 4 }),
      'Disco E: se llenará en ~4 días',
    );
  });
  test('GB en MB cuando < 1 GB', () => {
    assert.equal(
      formatAlertText('volume', 'C:', { free_pct: 2, free_gb: 0.5 }),
      'Disco C: con 2 % libre (512 MB)',
    );
  });
  test('1 día en singular', () => {
    assert.equal(
      formatAlertText('volume', 'D:', { days_left: 1 }),
      'Disco D: se llenará en ~1 día',
    );
  });
});

describe('formatAlertText – disk_bad', () => {
  test('fallo previsto con modelo', () => {
    assert.equal(
      formatAlertText('disk_bad', 'SN123', { model: 'WD Blue 1TB', disk_level: 'cambiar' }),
      'Disco físico WD Blue 1TB: fallo previsto',
    );
  });
  test('señales de desgaste con modelo', () => {
    assert.equal(
      formatAlertText('disk_bad', 'SN123', { model: 'Samsung 860 EVO', disk_level: 'vigilar' }),
      'Disco físico Samsung 860 EVO: señales de desgaste',
    );
  });
  test('sin modelo', () => {
    assert.equal(
      formatAlertText('disk_bad', 'SN123', { disk_level: 'cambiar' }),
      'Disco físico: fallo previsto',
    );
  });
});

describe('formatAlertText – battery_bad', () => {
  test('usa capacity_pct estructurado', () => {
    assert.equal(
      formatAlertText('battery_bad', '', { capacity_pct: 60 }),
      'Batería al 60 % de su capacidad original',
    );
  });
  test('parsea porcentaje de "Capacidad muy reducida (41,7 % del diseño)"', () => {
    assert.equal(
      formatAlertText('battery_bad', '', { detail: 'Capacidad muy reducida (41,7 % del diseño)' }),
      'Batería al 42 % de su capacidad original',
    );
  });
  test('parsea porcentaje de "Capacidad al 45 %"', () => {
    assert.equal(
      formatAlertText('battery_bad', '', { detail: 'Capacidad al 45 %' }),
      'Batería al 45 % de su capacidad original',
    );
  });
});

describe('formatAlertText – antivirus', () => {
  test('desactivado con nombre de producto', () => {
    assert.equal(
      formatAlertText('antivirus', '', { product: 'Windows Defender', av_enabled: false }),
      'Antivirus desactivado (Windows Defender)',
    );
  });
  test('desactualizado con nombre de producto', () => {
    assert.equal(
      formatAlertText('antivirus', '', { product: 'ESET NOD32', av_enabled: true, av_uptodate: false }),
      'Antivirus desactualizado (ESET NOD32)',
    );
  });
  test('desactivado sin nombre', () => {
    assert.equal(
      formatAlertText('antivirus', '', { av_enabled: false }),
      'Antivirus desactivado',
    );
  });
  test('usa campo detail como producto si no hay product', () => {
    assert.equal(
      formatAlertText('antivirus', '', { detail: 'Kaspersky', av_uptodate: false }),
      'Antivirus desactualizado (Kaspersky)',
    );
  });
});

describe('formatAlertText – update', () => {
  test('usa update_days estructurado', () => {
    assert.equal(
      formatAlertText('update', '', { update_days: 15 }),
      'Sin actualizaciones desde hace 15 días',
    );
  });
  test('parsea días del campo detail', () => {
    assert.equal(
      formatAlertText('update', '', { detail: 'Hace 30 días' }),
      'Sin actualizaciones desde hace 30 días',
    );
  });
  test('sin datos de días', () => {
    assert.equal(
      formatAlertText('update', '', {}),
      'Sin actualizaciones recientes',
    );
  });
});

describe('formatAlertText – os_eol', () => {
  test('nombre + versión + fecha (formato nuevo)', () => {
    assert.equal(
      formatAlertText('os_eol', '', { os_name: 'Windows 11 Pro', os_version: '22H2', eol_date: '2024-10-08' }),
      'Windows 11 Pro 22H2 sin soporte desde el 08/10/2024',
    );
  });
  test('nombre con versión embebida + fecha (formato antiguo sin os_version)', () => {
    assert.equal(
      formatAlertText('os_eol', '', { os_name: 'Windows 11 Pro 24H2', eol_date: '2026-10-13' }),
      'Windows 11 Pro 24H2 sin soporte desde el 13/10/2026',
    );
  });
  test('sin fecha de EOL', () => {
    assert.equal(
      formatAlertText('os_eol', '', { os_name: 'Windows 10 Pro', os_version: '22H2' }),
      'Windows 10 Pro 22H2 sin soporte',
    );
  });
  test('usa detail si no hay os_name', () => {
    assert.equal(
      formatAlertText('os_eol', '', { detail: 'Windows Server 2012' }),
      'Windows Server 2012 sin soporte',
    );
  });
});

describe('formatAlertText – service_stopped', () => {
  test('con service_name en meta', () => {
    assert.equal(
      formatAlertText('service_stopped', 'SQL Server', { service_name: 'SQL Server' }),
      'Servicio SQL Server: detenido',
    );
  });
  test('usa subject si no hay service_name', () => {
    assert.equal(
      formatAlertText('service_stopped', 'IIS', {}),
      'Servicio IIS: detenido',
    );
  });
  test('sin nombre', () => {
    assert.equal(
      formatAlertText('service_stopped', '', {}),
      'Servicio crítico detenido',
    );
  });
});

describe('formatAlertText – reboot_pending', () => {
  test('usa reboot_days estructurado', () => {
    assert.equal(
      formatAlertText('reboot_pending', '', { reboot_days: 7 }),
      'Reinicio pendiente desde hace 7 días',
    );
  });
  test('1 día en singular', () => {
    assert.equal(
      formatAlertText('reboot_pending', '', { reboot_days: 1 }),
      'Reinicio pendiente desde hace 1 día',
    );
  });
  test('parsea días del campo detail', () => {
    assert.equal(
      formatAlertText('reboot_pending', '', { detail: 'Sin reiniciar desde hace 10 días' }),
      'Reinicio pendiente desde hace 10 días',
    );
  });
});

describe('formatAlertText – cpu_sustained', () => {
  test('con porcentaje', () => {
    assert.equal(
      formatAlertText('cpu_sustained', '', { cpu_pct: 94.5 }),
      'CPU al 95 % durante los últimos 15 min',
    );
  });
  test('sin porcentaje', () => {
    assert.equal(
      formatAlertText('cpu_sustained', '', {}),
      'CPU alta durante los últimos 15 min',
    );
  });
});

describe('formatAlertText – ram_sustained', () => {
  test('con porcentaje', () => {
    assert.equal(
      formatAlertText('ram_sustained', '', { ram_pct: 92 }),
      'RAM al 92 % durante los últimos 15 min',
    );
  });
  test('sin porcentaje', () => {
    assert.equal(
      formatAlertText('ram_sustained', '', {}),
      'RAM alta durante los últimos 15 min',
    );
  });
});

// ---------------------------------------------------------------------------
// formatAlertResolvedText – texto positivo, nunca repite el problema
// ---------------------------------------------------------------------------

test('resolved no_report', () => {
  assert.equal(formatAlertResolvedText('no_report', '', {}), 'El equipo vuelve a reportar');
});

test('resolved volume con espacio libre actual', () => {
  assert.equal(
    formatAlertResolvedText('volume', 'C:', { resolved_free_pct: 18, resolved_free_gb: 45 }),
    'Disco C: vuelve a tener espacio (18 % libre, 45 GB)',
  );
});

test('resolved volume sin datos actuales', () => {
  assert.equal(
    formatAlertResolvedText('volume', 'D:', {}),
    'Disco D: ya tiene espacio suficiente',
  );
});

test('resolved disk_bad', () => {
  assert.equal(formatAlertResolvedText('disk_bad', '', {}), 'El disco ya no reporta problemas');
});

test('resolved battery_bad', () => {
  assert.equal(formatAlertResolvedText('battery_bad', '', {}), 'La batería ya no tiene problemas');
});

test('resolved antivirus', () => {
  assert.equal(formatAlertResolvedText('antivirus', '', {}), 'El antivirus vuelve a estar activo y actualizado');
});

test('resolved update', () => {
  assert.equal(formatAlertResolvedText('update', '', {}), 'Las actualizaciones ya están instaladas');
});

test('resolved os_eol', () => {
  assert.equal(formatAlertResolvedText('os_eol', '', {}), 'El sistema operativo ya tiene soporte');
});

test('resolved service_stopped con nombre', () => {
  assert.equal(
    formatAlertResolvedText('service_stopped', 'SQL Server', { service_name: 'SQL Server' }),
    'Servicio SQL Server: vuelve a funcionar',
  );
});

test('resolved reboot_pending', () => {
  assert.equal(formatAlertResolvedText('reboot_pending', '', {}), 'El equipo ya ha sido reiniciado');
});

test('resolved cpu_sustained', () => {
  assert.equal(formatAlertResolvedText('cpu_sustained', '', {}), 'La CPU ya no está sobrecargada');
});

test('resolved ram_sustained', () => {
  assert.equal(formatAlertResolvedText('ram_sustained', '', {}), 'La RAM ya no está sobrecargada');
});
