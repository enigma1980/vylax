package collector

import (
	"encoding/binary"
	"fmt"
	"strings"

	"github.com/enigma1980/vylax/agent/report"
)

// rawATAAttr es un atributo SMART ATA parseado de los buffers de 512 bytes.
type rawATAAttr struct {
	ID        uint8
	Current   uint8
	Worst     uint8
	Threshold uint8
	Raw       [6]byte
}

// ParseATASMARTBuffers parsea los dos buffers de 512 bytes SMART (D0=valores, D1=umbrales)
// y devuelve los atributos emparejados (solo ID > 0).
//
// Layout SMART READ DATA (D0h):
//   offset 2, 30 × 12 bytes: ID(1) + flags(2) + current(1) + worst(1) + raw(6) + rsvd(1)
//
// Layout SMART READ THRESHOLDS (D1h):
//   offset 2, 30 × 12 bytes: ID(1) + threshold(1) + rsvd(10)
func ParseATASMARTBuffers(values [512]byte, thresholds [512]byte) []rawATAAttr {
	threshMap := make(map[uint8]uint8, 30)
	for i := 0; i < 30; i++ {
		off := 2 + i*12
		id := thresholds[off]
		if id == 0 {
			continue
		}
		threshMap[id] = thresholds[off+1]
	}

	out := make([]rawATAAttr, 0, 30)
	for i := 0; i < 30; i++ {
		off := 2 + i*12
		id := values[off]
		if id == 0 {
			continue
		}
		attr := rawATAAttr{
			ID:        id,
			Current:   values[off+3],
			Worst:     values[off+4],
			Threshold: threshMap[id],
		}
		copy(attr.Raw[:], values[off+5:off+11])
		out = append(out, attr)
	}
	return out
}

// ataAttributeNames es una tabla de nombres en castellano para atributos ATA SMART.
// Los nombres siguen la convención de CrystalDiskInfo en español y no incluyen unidades.
var ataAttributeNames = map[uint8]string{
	0x01: "Tasa de errores de lectura",
	0x03: "Tiempo de giro",
	0x04: "Recuento de inicio/parada",
	0x05: "Sectores reasignados",
	0x07: "Tasa de errores de búsqueda",
	0x09: "Horas de alimentación",
	0x0A: "Reintentos de giro",
	0x0C: "Ciclos de alimentación",
	0xAA: "Bloques defectuosos disponibles",
	0xBB: "Errores ECC no corregibles",
	0xBE: "Temperatura del flujo de aire",
	0xBF: "Tasa de errores del sensor G",
	0xC0: "Retracción de cabeza no guardada",
	0xC1: "Ciclos de carga/descarga",
	0xC2: "Temperatura",
	0xC4: "Eventos de reasignación",
	0xC5: "Sectores pendientes",
	0xC6: "Sectores incorregibles",
	0xC7: "Errores CRC Ultra DMA",
	0xE7: "Vida útil de SSD restante",
	0xF1: "Escrituras del host",
	0xF2: "Lecturas del host",
}

// ataSmartFields contiene los campos extraídos de un disco ATA.
type ataSmartFields struct {
	Temperature          *report.MeasuredValue
	PowerOnHours         *report.MeasuredValue
	PowerCycles          *report.MeasuredValue
	ReallocatedSectors   *report.MeasuredValue
	ReallocatedEvents    *report.MeasuredValue
	PendingSectors       *report.MeasuredValue
	UncorrectableSectors *report.MeasuredValue
	CRCErrors            *report.MeasuredValue
	HealthPct            *report.MeasuredValue
	DataWrittenGB        *report.MeasuredValue
	DataReadGB           *report.MeasuredValue
	PredictFailure       bool
	PredictFailureAttr   string
	Attributes           []report.ATAAttribute
}

// mvOK crea un puntero a MeasuredValue con estado ok.
func mvOK(v int) *report.MeasuredValue {
	mv := report.MeasuredValueOK(v)
	return &mv
}

// mvStatus crea un puntero a MeasuredValue con estado sin valor.
func mvStatus(s string) *report.MeasuredValue {
	mv := report.MeasuredValueStatus(s)
	return &mv
}

// isKingstonSA400 devuelve true si el modelo es de la familia Kingston SA400.
func isKingstonSA400(model string) bool {
	m := strings.ToUpper(strings.TrimSpace(model))
	m = strings.TrimPrefix(m, "KINGSTON ")
	return strings.HasPrefix(m, "SA400")
}

// MapATAAttributes mapea los atributos SMART crudos a los campos de salud del disco.
// modelName se usa para la interpretación de atributos específicos del fabricante.
func MapATAAttributes(attrs []rawATAAttr, modelName string) ataSmartFields {
	var f ataSmartFields
	isKingston := isKingstonSA400(modelName)

	for _, a := range attrs {
		name := ataAttributeNames[a.ID]

		// Detectar predict_failure: current ≤ threshold y threshold > 0
		if a.Threshold > 0 && a.Current <= a.Threshold && !f.PredictFailure {
			f.PredictFailure = true
			if name != "" {
				f.PredictFailureAttr = fmt.Sprintf("Atributo %02Xh (%s)", a.ID, name)
			} else {
				f.PredictFailureAttr = fmt.Sprintf("Atributo %02Xh", a.ID)
			}
		}

		// Raw como uint32 LE (primeros 4 bytes)
		var rawPad [8]byte
		copy(rawPad[:], a.Raw[:])
		rawU32 := int(binary.LittleEndian.Uint32(rawPad[0:4]))

		// Tabla completa de atributos (para mostrar en el panel)
		f.Attributes = append(f.Attributes, report.ATAAttribute{
			ID:        a.ID,
			IDHex:     fmt.Sprintf("%02X", a.ID),
			Name:      name,
			Current:   a.Current,
			Worst:     a.Worst,
			Threshold: a.Threshold,
			RawHex: fmt.Sprintf("%02X%02X%02X%02X%02X%02X",
				a.Raw[0], a.Raw[1], a.Raw[2], a.Raw[3], a.Raw[4], a.Raw[5]),
		})

		switch a.ID {
		case 0xC2, 0xBE: // Temperatura: raw[0] = °C
			temp := int(a.Raw[0])
			if temp >= 0 && temp <= 100 {
				f.Temperature = mvOK(temp)
			} else {
				f.Temperature = mvStatus("invalid")
			}

		case 0x09: // Power-On Hours
			f.PowerOnHours = mvOK(rawU32)

		case 0x0C: // Power Cycle Count
			f.PowerCycles = mvOK(rawU32)

		case 0x05: // Reallocated Sectors Count
			if rawU32 >= 0 && rawU32 <= 10_000_000 {
				f.ReallocatedSectors = mvOK(rawU32)
			} else {
				f.ReallocatedSectors = mvStatus("invalid")
			}

		case 0xC4: // Reallocated Event Count
			if rawU32 >= 0 && rawU32 <= 10_000_000 {
				f.ReallocatedEvents = mvOK(rawU32)
			} else {
				f.ReallocatedEvents = mvStatus("invalid")
			}

		case 0xC5: // Current Pending Sector Count
			if rawU32 >= 0 && rawU32 <= 10_000_000 {
				f.PendingSectors = mvOK(rawU32)
			} else {
				f.PendingSectors = mvStatus("invalid")
			}

		case 0xAA: // Bloques defectuosos disponibles (Kingston SA400: verificado)
			if isKingston {
				if rawU32 >= 0 && rawU32 <= 10_000_000 {
					f.ReallocatedSectors = mvOK(rawU32)
				} else {
					f.ReallocatedSectors = mvStatus("invalid")
				}
			}

		case 0xBB: // Errores ECC no corregibles (Kingston SA400: verificado)
			if isKingston {
				if rawU32 >= 0 && rawU32 <= 10_000_000 {
					f.UncorrectableSectors = mvOK(rawU32)
				} else {
					f.UncorrectableSectors = mvStatus("invalid")
				}
			}

		case 0xC6: // Sectores incorregibles (genérico)
			if rawU32 >= 0 && rawU32 <= 10_000_000 {
				f.UncorrectableSectors = mvOK(rawU32)
			} else {
				f.UncorrectableSectors = mvStatus("invalid")
			}

		case 0xC7: // UltraDMA CRC Error Count
			if rawU32 >= 0 && rawU32 <= 10_000_000 {
				f.CRCErrors = mvOK(rawU32)
			} else {
				f.CRCErrors = mvStatus("invalid")
			}

		case 0xE7: // SSD Life Remaining (Kingston: current = % restante, verificado)
			if isKingston {
				pct := int(a.Current)
				if pct >= 0 && pct <= 100 {
					f.HealthPct = mvOK(pct)
				}
			}

		case 0xF1: // Total LBAs Written (Kingston SA400: raw[0:4] = GB directamente, verificado)
			if isKingston {
				f.DataWrittenGB = mvOK(rawU32)
			}

		case 0xF2: // Total LBAs Read (Kingston SA400: raw[0:4] = GB directamente, verificado)
			if isKingston {
				f.DataReadGB = mvOK(rawU32)
			}
		}
	}

	return f
}
