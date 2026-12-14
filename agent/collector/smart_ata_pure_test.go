package collector

import (
	"testing"
)

// buildSMARTBuffers construye buffers SMART de prueba con atributos específicos.
func buildSMARTBuffers(attrs []struct {
	id, current, worst uint8
	raw                [6]byte
}, thresholds map[uint8]uint8) ([512]byte, [512]byte) {
	var valBuf, thrBuf [512]byte

	for i, a := range attrs {
		off := 2 + i*12
		valBuf[off] = a.id
		// flags = 0 (offset off+1, off+2)
		valBuf[off+3] = a.current
		valBuf[off+4] = a.worst
		copy(valBuf[off+5:off+11], a.raw[:])
	}

	j := 0
	for id, thr := range thresholds {
		off := 2 + j*12
		thrBuf[off] = id
		thrBuf[off+1] = thr
		j++
	}

	return valBuf, thrBuf
}

func TestParseSMARTBuffers_temperature_C2(t *testing.T) {
	// C2 con raw[0]=20 → temperatura 20 °C
	var raw [6]byte
	raw[0] = 0x14 // 20 decimal
	vals, thrs := buildSMARTBuffers(
		[]struct {
			id, current, worst uint8
			raw                [6]byte
		}{{0xC2, 50, 45, raw}},
		map[uint8]uint8{0xC2: 10},
	)
	attrs := ParseATASMARTBuffers(vals, thrs)
	if len(attrs) != 1 {
		t.Fatalf("esperado 1 atributo, got %d", len(attrs))
	}
	a := attrs[0]
	if a.ID != 0xC2 {
		t.Errorf("ID esperado 0xC2, got 0x%02X", a.ID)
	}
	if a.Raw[0] != 0x14 {
		t.Errorf("Raw[0] esperado 0x14, got 0x%02X", a.Raw[0])
	}

	fields := MapATAAttributes(attrs, "")
	if fields.Temperature == nil || fields.Temperature.Value == nil {
		t.Fatal("Temperature nil")
	}
	if *fields.Temperature.Value != 20 {
		t.Errorf("temperatura esperada 20, got %d", *fields.Temperature.Value)
	}
}

func TestParseSMARTBuffers_E7_Kingston(t *testing.T) {
	// E7 current=0x5F=95 → HealthPct=95 en disco Kingston SA400
	attrs := []struct {
		id, current, worst uint8
		raw                [6]byte
	}{{0xE7, 0x5F, 0x5F, [6]byte{}}}
	vals, thrs := buildSMARTBuffers(attrs, map[uint8]uint8{0xE7: 1})
	raw := ParseATASMARTBuffers(vals, thrs)
	fields := MapATAAttributes(raw, "SA400S37/120G")

	if fields.HealthPct == nil || fields.HealthPct.Value == nil {
		t.Fatal("HealthPct nil")
	}
	if *fields.HealthPct.Value != 95 {
		t.Errorf("HealthPct esperado 95, got %d", *fields.HealthPct.Value)
	}
}

func TestParseSMARTBuffers_E7_NonKingston(t *testing.T) {
	// E7 en disco no Kingston → HealthPct NO se extrae
	attrs := []struct {
		id, current, worst uint8
		raw                [6]byte
	}{{0xE7, 0x5F, 0x5F, [6]byte{}}}
	vals, thrs := buildSMARTBuffers(attrs, map[uint8]uint8{})
	raw := ParseATASMARTBuffers(vals, thrs)
	fields := MapATAAttributes(raw, "SAMSUNG MZ7LN256HAJQ")

	if fields.HealthPct != nil {
		t.Error("HealthPct debería ser nil para disco no Kingston")
	}
}

func TestParseSMARTBuffers_F1_Kingston_GB(t *testing.T) {
	// F1 raw=0x12D7 (LE) → data_written_gb=4823 GB (Kingston SA400, verificado)
	var raw [6]byte
	raw[0] = 0xD7
	raw[1] = 0x12
	attrs := []struct {
		id, current, worst uint8
		raw                [6]byte
	}{{0xF1, 100, 100, raw}}
	vals, thrs := buildSMARTBuffers(attrs, map[uint8]uint8{})
	parsed := ParseATASMARTBuffers(vals, thrs)
	fields := MapATAAttributes(parsed, "SA400S37/240G")

	if fields.DataWrittenGB == nil || fields.DataWrittenGB.Value == nil {
		t.Fatal("DataWrittenGB nil")
	}
	if *fields.DataWrittenGB.Value != 4823 {
		t.Errorf("DataWrittenGB esperado 4823, got %d", *fields.DataWrittenGB.Value)
	}
}

func TestParseSMARTBuffers_F2_Kingston_GB(t *testing.T) {
	// F2 raw=0x5FC4 (LE) → data_read_gb=24516 GB (Kingston SA400, verificado)
	var raw [6]byte
	raw[0] = 0xC4
	raw[1] = 0x5F
	attrs := []struct {
		id, current, worst uint8
		raw                [6]byte
	}{{0xF2, 100, 100, raw}}
	vals, thrs := buildSMARTBuffers(attrs, map[uint8]uint8{})
	parsed := ParseATASMARTBuffers(vals, thrs)
	fields := MapATAAttributes(parsed, "SA400S37/240G")

	if fields.DataReadGB == nil || fields.DataReadGB.Value == nil {
		t.Fatal("DataReadGB nil")
	}
	if *fields.DataReadGB.Value != 24516 {
		t.Errorf("DataReadGB esperado 24516, got %d", *fields.DataReadGB.Value)
	}
}

func TestParseSMARTBuffers_PredictFailure(t *testing.T) {
	// C5 current=5, threshold=10 → current ≤ threshold → predict_failure
	var raw [6]byte
	raw[0] = 5 // rawU32 = 5
	attrs := []struct {
		id, current, worst uint8
		raw                [6]byte
	}{{0xC5, 5, 5, raw}}
	vals, thrs := buildSMARTBuffers(attrs, map[uint8]uint8{0xC5: 10})
	parsed := ParseATASMARTBuffers(vals, thrs)
	fields := MapATAAttributes(parsed, "")

	if !fields.PredictFailure {
		t.Error("PredictFailure debería ser true (current=5 ≤ threshold=10)")
	}
	if fields.PredictFailureAttr == "" {
		t.Error("PredictFailureAttr no debería estar vacío")
	}
}

func TestParseSMARTBuffers_NoPredictFailure_ThresholdZero(t *testing.T) {
	// threshold=0 → no se considera predict_failure (aunque current sea 0)
	attrs := []struct {
		id, current, worst uint8
		raw                [6]byte
	}{{0xC5, 0, 0, [6]byte{}}}
	vals, thrs := buildSMARTBuffers(attrs, map[uint8]uint8{0xC5: 0})
	parsed := ParseATASMARTBuffers(vals, thrs)
	fields := MapATAAttributes(parsed, "")

	if fields.PredictFailure {
		t.Error("PredictFailure debería ser false cuando threshold=0")
	}
}

func TestParseSMARTBuffers_TemperatureOutOfRange(t *testing.T) {
	// Temperatura raw[0]=200 → fuera de rango → status="invalid"
	var raw [6]byte
	raw[0] = 200
	attrs := []struct {
		id, current, worst uint8
		raw                [6]byte
	}{{0xC2, 50, 45, raw}}
	vals, thrs := buildSMARTBuffers(attrs, map[uint8]uint8{})
	parsed := ParseATASMARTBuffers(vals, thrs)
	fields := MapATAAttributes(parsed, "")

	if fields.Temperature == nil {
		t.Fatal("Temperature nil")
	}
	if fields.Temperature.Status != "invalid" {
		t.Errorf("status esperado 'invalid', got %q", fields.Temperature.Status)
	}
}

func TestParseSMARTBuffers_01_Kingston_NuncaIncorregibles(t *testing.T) {
	// Kingston SA400: atributo 01 con raw=640000000000 en disco sano.
	// NUNCA debe mapearse a UncorrectableSectors ni provocar PredictFailure.
	// raw LE: {0x00, 0x00, 0xF9, 0x02, 0x95, 0x00} = 640000000000
	raw := [6]byte{0x00, 0x00, 0xF9, 0x02, 0x95, 0x00}
	attrs := []struct {
		id, current, worst uint8
		raw                [6]byte
	}{{0x01, 100, 100, raw}}
	vals, thrs := buildSMARTBuffers(attrs, map[uint8]uint8{0x01: 51})
	parsed := ParseATASMARTBuffers(vals, thrs)
	fields := MapATAAttributes(parsed, "KINGSTON SA400S37/120G")

	if fields.UncorrectableSectors != nil {
		t.Error("UncorrectableSectors debe ser nil para atributo 01 (no es un sector incorrecto)")
	}
	if fields.PredictFailure {
		t.Error("PredictFailure debe ser false: current=100 > threshold=51")
	}
}

func TestParseSMARTBuffers_BB_Kingston_UncorrectableSectors(t *testing.T) {
	// Kingston SA400: atributo BB (errores ECC no corregibles) → UncorrectableSectors
	raw := [6]byte{0x03, 0x00, 0x00, 0x00, 0x00, 0x00} // rawU32 = 3
	attrs := []struct {
		id, current, worst uint8
		raw                [6]byte
	}{{0xBB, 97, 97, raw}}
	vals, thrs := buildSMARTBuffers(attrs, map[uint8]uint8{0xBB: 0})
	parsed := ParseATASMARTBuffers(vals, thrs)
	fields := MapATAAttributes(parsed, "KINGSTON SA400S37/240G")

	if fields.UncorrectableSectors == nil || fields.UncorrectableSectors.Value == nil {
		t.Fatal("UncorrectableSectors nil para Kingston BB")
	}
	if *fields.UncorrectableSectors.Value != 3 {
		t.Errorf("UncorrectableSectors esperado 3, got %d", *fields.UncorrectableSectors.Value)
	}
}

func TestParseSMARTBuffers_BB_NonKingston_NilUncorrectable(t *testing.T) {
	// No Kingston: atributo BB no debe mapearse a UncorrectableSectors
	raw := [6]byte{0x05, 0x00, 0x00, 0x00, 0x00, 0x00}
	attrs := []struct {
		id, current, worst uint8
		raw                [6]byte
	}{{0xBB, 95, 95, raw}}
	vals, thrs := buildSMARTBuffers(attrs, map[uint8]uint8{})
	parsed := ParseATASMARTBuffers(vals, thrs)
	fields := MapATAAttributes(parsed, "WDC WD10EZEX")

	if fields.UncorrectableSectors != nil {
		t.Error("UncorrectableSectors debe ser nil para BB en disco no Kingston")
	}
}

func TestParseSMARTBuffers_AA_Kingston_ReallocatedSectors(t *testing.T) {
	// Kingston SA400: atributo AA (bloques defectuosos disponibles) → ReallocatedSectors
	raw := [6]byte{0x64, 0x00, 0x00, 0x00, 0x00, 0x00} // rawU32 = 100
	attrs := []struct {
		id, current, worst uint8
		raw                [6]byte
	}{{0xAA, 100, 100, raw}}
	vals, thrs := buildSMARTBuffers(attrs, map[uint8]uint8{0xAA: 0})
	parsed := ParseATASMARTBuffers(vals, thrs)
	fields := MapATAAttributes(parsed, "KINGSTON SA400S37/120G")

	if fields.ReallocatedSectors == nil || fields.ReallocatedSectors.Value == nil {
		t.Fatal("ReallocatedSectors nil para Kingston AA")
	}
	if *fields.ReallocatedSectors.Value != 100 {
		t.Errorf("ReallocatedSectors esperado 100, got %d", *fields.ReallocatedSectors.Value)
	}
}
