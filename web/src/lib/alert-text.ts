/**
 * Generación de textos de alerta legibles por humanos.
 * Usada por correos, resumen diario y el panel (parte 8).
 */

// ---------------------------------------------------------------------------
// Tipos
// ---------------------------------------------------------------------------

export interface AlertMeta {
  detail?:            string;
  // no_report
  no_report_since?:   string;  // ISO lastSeenAt
  no_report_days?:    number;  // días naturales en Europe/Madrid
  // volume
  free_pct?:          number;
  free_gb?:           number;
  days_left?:         number;
  // disk_bad
  model?:             string;
  disk_level?:        'cambiar' | 'vigilar';
  // battery
  capacity_pct?:      number;
  // antivirus
  product?:           string;
  av_enabled?:        boolean;
  av_uptodate?:       boolean;
  // update
  update_days?:       number;
  // os_eol
  os_name?:           string;
  os_version?:        string;
  eol_date?:          string;
  // service
  service_name?:      string;
  // reboot
  reboot_days?:       number;
  // cpu / ram
  cpu_pct?:           number;
  ram_pct?:           number;
  // resolved volume state
  resolved_free_pct?: number;
  resolved_free_gb?:  number;
  // internal
  close_threshold?:   number;
}

// ---------------------------------------------------------------------------
// Helpers privados
// ---------------------------------------------------------------------------

function fmtGb(gb: number): string {
  if (gb >= 10) return `${Math.round(gb)} GB`;
  if (gb >= 1)  return `${gb.toFixed(1).replace('.', ',')} GB`;
  return `${Math.round(gb * 1024)} MB`;
}

function fmtDateEs(iso: string): string {
  try {
    const d     = new Date(iso);
    const day   = d.getUTCDate().toString().padStart(2, '0');
    const month = (d.getUTCMonth() + 1).toString().padStart(2, '0');
    const year  = d.getUTCFullYear();
    return `${day}/${month}/${year}`;
  } catch { return iso; }
}

function parseDays(detail: string): number | null {
  const m = detail.match(/(\d+)/);
  return m ? parseInt(m[1], 10) : null;
}

// ---------------------------------------------------------------------------
// Texto de alerta abierta
// ---------------------------------------------------------------------------

export function formatAlertText(type: string, subject: string, meta: AlertMeta): string {
  switch (type) {

    case 'no_report': {
      if (meta.no_report_since) {
        const dateStr = fmtShortDate(meta.no_report_since);
        const days    = meta.no_report_days ?? 0;
        const daysStr = `${days} ${days === 1 ? 'día' : 'días'}`;
        return `No reporta desde el ${dateStr} (hace ${daysStr})`;
      }
      const d = meta.detail ?? '';
      if (d === 'Sin contacto conocido') return 'No reporta (sin contacto conocido)';
      if (d.startsWith('Último contacto ')) return `No reporta desde ${d.slice('Último contacto '.length)}`;
      return d || 'No reporta';
    }

    case 'volume': {
      // subject ya incluye el ":" del punto de montaje (ej: "C:"), por eso no se añade otro
      const drive = subject ? `Disco ${subject}` : 'Disco';
      if (meta.free_pct != null) {
        const pct   = Math.round(meta.free_pct);
        const gbStr = meta.free_gb != null ? ` (${fmtGb(meta.free_gb)})` : '';
        if (meta.days_left != null && meta.days_left < 30) {
          const d = Math.round(meta.days_left);
          return `${drive} con ${pct} % libre${gbStr}, se llenará en ~${d} ${d === 1 ? 'día' : 'días'}`;
        }
        return `${drive} con ${pct} % libre${gbStr}`;
      }
      if (meta.days_left != null) {
        const d = Math.round(meta.days_left);
        return `${drive} se llenará en ~${d} ${d === 1 ? 'día' : 'días'}`;
      }
      const d = meta.detail ?? '';
      if (d.includes('Se llena en') || d.includes('se llena en')) return `${drive} ${d.toLowerCase()}`;
      return `${drive} con ${d}`;
    }

    case 'disk_bad': {
      const prefix = meta.model ? `Disco físico ${meta.model}` : 'Disco físico';
      return meta.disk_level === 'cambiar'
        ? `${prefix}: fallo previsto`
        : `${prefix}: señales de desgaste`;
    }

    case 'battery_bad': {
      if (meta.capacity_pct != null) {
        return `Batería al ${Math.round(meta.capacity_pct)} % de su capacidad original`;
      }
      const m = (meta.detail ?? '').match(/(\d[\d,.]*)\s*%/);
      if (m) {
        const pct = Math.round(parseFloat(m[1].replace(',', '.')));
        return `Batería al ${pct} % de su capacidad original`;
      }
      return meta.detail ?? 'Batería degradada';
    }

    case 'antivirus': {
      const prod = meta.product ?? meta.detail ?? '';
      if (meta.av_enabled === false) {
        return prod ? `Antivirus desactivado (${prod})` : 'Antivirus desactivado';
      }
      if (meta.av_uptodate === false) {
        return prod ? `Antivirus desactualizado (${prod})` : 'Antivirus desactualizado';
      }
      return prod ? `Antivirus con problemas (${prod})` : 'Antivirus con problemas';
    }

    case 'update': {
      const days = meta.update_days ?? parseDays(meta.detail ?? '');
      if (days != null) return `Sin actualizaciones desde hace ${days} días`;
      return 'Sin actualizaciones recientes';
    }

    case 'os_eol': {
      const name   = meta.os_name ?? meta.detail ?? 'SO';
      const verStr = meta.os_version ? ` ${meta.os_version}` : '';
      const os     = `${name}${verStr}`;
      if (meta.eol_date) return `${os} sin soporte desde el ${fmtDateEs(meta.eol_date)}`;
      return `${os} sin soporte`;
    }

    case 'service_stopped': {
      const name = meta.service_name ?? subject;
      return name ? `Servicio ${name}: detenido` : 'Servicio crítico detenido';
    }

    case 'reboot_pending': {
      const days = meta.reboot_days ?? parseDays(meta.detail ?? '');
      if (days != null) return `Reinicio pendiente desde hace ${days} ${days === 1 ? 'día' : 'días'}`;
      return 'Reinicio pendiente';
    }

    case 'cpu_sustained': {
      if (meta.cpu_pct != null) return `CPU al ${Math.round(meta.cpu_pct)} % durante los últimos 15 min`;
      return 'CPU alta durante los últimos 15 min';
    }

    case 'ram_sustained': {
      if (meta.ram_pct != null) return `RAM al ${Math.round(meta.ram_pct)} % durante los últimos 15 min`;
      return 'RAM alta durante los últimos 15 min';
    }

    default:
      return meta.detail ?? type;
  }
}

// ---------------------------------------------------------------------------
// Texto de alerta resuelta (mensaje positivo, nunca repite el problema)
// ---------------------------------------------------------------------------

export function formatAlertResolvedText(type: string, subject: string, meta: AlertMeta): string {
  switch (type) {

    case 'no_report':  return 'El equipo vuelve a reportar';

    case 'volume': {
      const drive = subject ? `Disco ${subject}` : 'Disco';
      if (meta.resolved_free_pct != null) {
        const pct   = Math.round(meta.resolved_free_pct);
        const gbStr = meta.resolved_free_gb != null
          ? `, ${fmtGb(meta.resolved_free_gb)}`
          : '';
        return `${drive} vuelve a tener espacio (${pct} % libre${gbStr})`;
      }
      return `${drive} ya tiene espacio suficiente`;
    }

    case 'disk_bad':       return 'El disco ya no reporta problemas';
    case 'battery_bad':    return 'La batería ya no tiene problemas';
    case 'antivirus':      return 'El antivirus vuelve a estar activo y actualizado';
    case 'update':         return 'Las actualizaciones ya están instaladas';
    case 'os_eol':         return 'El sistema operativo ya tiene soporte';

    case 'service_stopped': {
      const name = meta.service_name ?? subject;
      return name ? `Servicio ${name}: vuelve a funcionar` : 'El servicio crítico vuelve a funcionar';
    }

    case 'reboot_pending': return 'El equipo ya ha sido reiniciado';
    case 'cpu_sustained':  return 'La CPU ya no está sobrecargada';
    case 'ram_sustained':  return 'La RAM ya no está sobrecargada';

    default:               return 'La condición ya no está activa';
  }
}

// ---------------------------------------------------------------------------
// Helpers para el resumen diario
// ---------------------------------------------------------------------------

export function deviceTypeLabel(type: string | null | undefined): string | null {
  if (!type) return null;
  const map: Record<string, string> = {
    server:  'servidor',
    nas:     'NAS',
    desktop: 'sobremesa',
    pc:      'sobremesa',
    laptop:  'portátil',
    printer: 'impresora',
    network: 'red',
    sai:     'SAI',
    ups:     'SAI',
  };
  return map[type] ?? type;
}

export function fmtShortDate(isoStr: string): string {
  if (!isoStr) return '';
  try {
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return '';
    const str = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(d); // 'YYYY-MM-DD'
    const [, m, day] = str.split('-');
    return `${day}/${m}`;
  } catch { return ''; }
}
