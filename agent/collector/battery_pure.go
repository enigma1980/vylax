// Funciones de decisión pura para baterías — sin syscalls, sin build tag.

package collector

import (
	"fmt"
	"strings"
	"time"
	"unicode/utf16"

	"github.com/enigma1980/vylax/agent/report"
)

const batteryUnknownValue uint32 = 0xFFFFFFFF

// cycleCountDecision: sin capacidades fiables → not_supported; ciclos=0 con
// full < 95 % de design (batería gastada) → not_supported; ciclos=0 con
// full ≥ 95 % → ok 0 (puede ser nueva); ciclos > 0 → ok.
// Funciona igual con capacidades relativas: solo usa la proporción.
func cycleCountDecision(cycles, design, full uint32) report.MeasuredValue {
	if design == 0 || design == batteryUnknownValue || full == 0 || full == batteryUnknownValue {
		return report.MeasuredValueStatus("not_supported")
	}
	if cycles == batteryUnknownValue {
		return report.MeasuredValueStatus("not_supported")
	}
	if cycles == 0 {
		if float64(full)/float64(design) < 0.95 {
			return report.MeasuredValueStatus("not_supported")
		}
		return report.MeasuredValueOK(0)
	}
	return report.MeasuredValueOK(int(cycles))
}

// capacityValue: capacidades relativas (BATTERY_CAPACITY_RELATIVE) no están en mWh.
func capacityValue(v uint32, relative bool) report.MeasuredValue {
	if relative || v == 0 || v == batteryUnknownValue {
		return report.MeasuredValueStatus("not_supported")
	}
	return report.MeasuredValueOK(int(v))
}

func voltageValue(v uint32) report.MeasuredValue {
	if v == 0 || v == batteryUnknownValue {
		return report.MeasuredValueStatus("not_supported")
	}
	return report.MeasuredValueOK(int(v))
}

// isGenericSerial: vacío, "-", "N/A", "NONE" o solo ceros/espacios no identifican.
func isGenericSerial(s string) bool {
	s = strings.TrimSpace(s)
	switch strings.ToUpper(s) {
	case "", "-", "N/A", "NA", "NONE", "UNKNOWN":
		return true
	}
	for _, c := range s {
		if c != '0' && c != ' ' {
			return false
		}
	}
	return true
}

// batteryIdentitySource elige la identidad física: serial real; si no,
// BatteryUniqueID siempre que aporte algo más que fabricante y nombre
// (Microsoft lo compone con fabricante + nombre + fecha + serial).
func batteryIdentitySource(serial, uniqueID, name, manufacturer string) string {
	if serial != "" {
		return "serial"
	}
	if uniqueID == "" {
		return "none"
	}
	norm := func(s string) string { return strings.ToLower(strings.Join(strings.Fields(s), "")) }
	u := norm(uniqueID)
	for _, weak := range []string{norm(name), norm(manufacturer), norm(manufacturer + name), norm(name + manufacturer)} {
		if u == weak {
			return "none"
		}
	}
	return "unique_id"
}

// chargingStatus: BATTERY_POWER_ON_LINE=0x1, BATTERY_DISCHARGING=0x2, BATTERY_CHARGING=0x4.
func chargingStatus(ps uint32) string {
	switch {
	case ps&0x4 != 0:
		return "charging"
	case ps&0x2 != 0:
		return "discharging"
	case ps&0x1 != 0:
		return "ac"
	default:
		return "unknown"
	}
}

// chemistryString devuelve el ASCII bruto de BATTERY_INFORMATION.Chemistry
// (no necesariamente terminado en cero). Bytes no imprimibles → "".
func chemistryString(chem [4]byte) string {
	b := chem[:]
	if i := strings.IndexByte(string(b), 0); i >= 0 {
		b = b[:i]
	}
	for _, c := range b {
		if c < 0x20 || c > 0x7E {
			return ""
		}
	}
	return strings.TrimSpace(string(b))
}

// chemistryFromUint32 convierte el uint32 de WMI a los 4 bytes en orden de memoria.
func chemistryFromUint32(v uint32) [4]byte {
	return [4]byte{byte(v), byte(v >> 8), byte(v >> 16), byte(v >> 24)}
}

// devicePathFromDetail extrae DevicePath de un SP_DEVICE_INTERFACE_DETAIL_DATA_W:
// cbSize ocupa los bytes 0-3 y DevicePath empieza en el byte 4 (índice uint16 2),
// sin relleno, en 32 y 64 bits.
func devicePathFromDetail(buf []uint16) string {
	if len(buf) < 3 {
		return ""
	}
	s := buf[2:]
	for i, c := range s {
		if c == 0 {
			s = s[:i]
			break
		}
	}
	return string(utf16.Decode(s))
}

// manufactureDate valida BATTERY_MANUFACTURE_DATE (Day, Month binarios; Year USHORT).
func manufactureDate(day, month byte, year uint16) report.MeasuredText {
	return validDate(int(year), int(month), int(day))
}

// parseCIMDate interpreta el DATETIME de WMI ("yyyymmddHHMMSS.mmmmmmsUUU").
func parseCIMDate(s string) report.MeasuredText {
	s = strings.TrimSpace(s)
	if s == "" {
		return report.MeasuredTextStatus("not_supported")
	}
	var y, m, d int
	if len(s) < 8 {
		return report.MeasuredTextStatus("invalid")
	}
	if _, err := fmt.Sscanf(s[:8], "%4d%2d%2d", &y, &m, &d); err != nil {
		return report.MeasuredTextStatus("invalid")
	}
	return validDate(y, m, d)
}

func validDate(y, m, d int) report.MeasuredText {
	if y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31 {
		return report.MeasuredTextStatus("invalid")
	}
	t := time.Date(y, time.Month(m), d, 0, 0, 0, 0, time.UTC)
	if t.Day() != d || int(t.Month()) != m {
		return report.MeasuredTextStatus("invalid") // p.ej. 31 de febrero
	}
	return report.MeasuredTextOK(t.Format("2006-01-02"))
}
