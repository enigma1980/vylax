// Funciones de decisión pura para baterías — sin syscalls, sin build tag.
// Separadas de battery_windows.go para permitir tests en cualquier plataforma.

package collector

import (
	"strings"

	"github.com/enigma1980/vylax/agent/report"
)

// cycleCountDecision aplica la regla: si design o full son inválidos → not_supported.
// Si cycles=0 y full < 95% de design (batería gastada) → not_supported.
// Si cycles=0 y full ≥ 95% de design (batería nueva) → ok con 0.
// Si cycles > 0 → ok con el valor real.
func cycleCountDecision(cycles, design, full uint32) report.MeasuredValue {
	if design == 0 || design == 0xFFFFFFFF || full == 0 || full == 0xFFFFFFFF {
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

// isGenericSerial devuelve true cuando el serial no identifica la batería.
func isGenericSerial(s string) bool {
	s = strings.TrimSpace(s)
	if s == "" || s == "-" || s == "N/A" || s == "NONE" || s == "0" {
		return true
	}
	for _, c := range s {
		if c != '0' && c != ' ' {
			return false
		}
	}
	return true
}

// chargingStatus traduce el bitmask PowerState a cadena legible.
// Constantes: batteryPowerOnLine=0x01, batteryDischarging=0x02, batteryCharging=0x04.
func chargingStatus(ps uint32) string {
	const (
		psOnLine     uint32 = 0x00000001
		psDischarging uint32 = 0x00000002
		psCharging    uint32 = 0x00000004
	)
	switch {
	case ps&psCharging != 0:
		return "charging"
	case ps&psDischarging != 0:
		return "discharging"
	case ps&psOnLine != 0:
		return "ac"
	default:
		return "unknown"
	}
}

// chemistryName traduce los 4 bytes de Chemistry a cadena legible.
func chemistryName(chem [4]byte) string {
	// Chemistry es ASCII big-endian: chem[0]='L', chem[1]='I', chem[2]='o', chem[3]='n' → 0x4C496F6E
	v := uint32(chem[0])<<24 | uint32(chem[1])<<16 | uint32(chem[2])<<8 | uint32(chem[3])
	const (
		chemNonRechargeable uint32 = 0x4E4F4E52
		chemLeadAcid        uint32 = 0x4C494143
		chemNickelCadmium   uint32 = 0x4E494364
		chemNickelMH        uint32 = 0x4E694D48
		chemLithiumIon      uint32 = 0x4C496F6E
		chemThinLithium     uint32 = 0x4C495044
		chemZincAir         uint32 = 0x5A6E4169
		chemAlkalineMn      uint32 = 0x414C4B41
	)
	switch v {
	case chemLithiumIon, chemThinLithium:
		return "LIon"
	case chemLeadAcid:
		return "LeadAcid"
	case chemNickelCadmium:
		return "NiCd"
	case chemNickelMH:
		return "NiMH"
	case chemNonRechargeable:
		return "NonRechargeable"
	case chemZincAir:
		return "ZnAir"
	case chemAlkalineMn:
		return "Alkaline"
	default:
		s := strings.TrimRight(string(chem[:]), "\x00 ")
		if s == "" {
			return "unknown"
		}
		return s
	}
}
