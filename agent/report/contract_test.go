package report_test

import (
	"encoding/json"
	"testing"

	"github.com/enigma1980/vylax/agent/report"
)

// TestMeasuredValueOK verifica que un valor conocido se serializa con status "ok" y value presente.
func TestMeasuredValueOK(t *testing.T) {
	mv := report.MeasuredValueOK(42)
	b, err := json.Marshal(mv)
	if err != nil {
		t.Fatal(err)
	}
	var got map[string]any
	if err := json.Unmarshal(b, &got); err != nil {
		t.Fatal(err)
	}
	if got["status"] != "ok" {
		t.Errorf("status esperado 'ok', obtenido %q", got["status"])
	}
	if got["value"] != float64(42) {
		t.Errorf("value esperado 42, obtenido %v", got["value"])
	}
}

// TestMeasuredValueCeroEsDistintoDeAusente es el test central del contrato:
// el valor 0 (p.ej. desgaste NVMe nuevo) no es "ausente" ni "not_supported";
// debe transmitirse con status "ok" y value 0 de forma explícita.
func TestMeasuredValueCeroEsDistintoDeAusente(t *testing.T) {
	mv := report.MeasuredValueOK(0)
	b, err := json.Marshal(mv)
	if err != nil {
		t.Fatal(err)
	}
	var got map[string]any
	if err := json.Unmarshal(b, &got); err != nil {
		t.Fatal(err)
	}
	if got["status"] != "ok" {
		t.Errorf("status esperado 'ok', obtenido %q", got["status"])
	}
	if _, ok := got["value"]; !ok {
		t.Error("campo 'value' ausente en JSON para MeasuredValueOK(0): 0 no es ausente")
	}
	if got["value"] != float64(0) {
		t.Errorf("value esperado 0, obtenido %v", got["value"])
	}
}

// TestMeasuredValueStatusOmiteValue verifica que los estados sin valor
// (not_supported, absent, inaccessible, invalid) no incluyen el campo "value".
func TestMeasuredValueStatusOmiteValue(t *testing.T) {
	for _, status := range []string{"not_supported", "absent", "inaccessible", "invalid"} {
		mv := report.MeasuredValueStatus(status)
		b, err := json.Marshal(mv)
		if err != nil {
			t.Fatalf("status %q: %v", status, err)
		}
		var got map[string]any
		if err := json.Unmarshal(b, &got); err != nil {
			t.Fatalf("status %q: %v", status, err)
		}
		if got["status"] != status {
			t.Errorf("status esperado %q, obtenido %q", status, got["status"])
		}
		if _, ok := got["value"]; ok {
			t.Errorf("status %q: campo 'value' presente en JSON cuando no debería estarlo", status)
		}
	}
}

// TestMeasuredValueRoundTrip verifica deserialización desde JSON.
func TestMeasuredValueRoundTrip(t *testing.T) {
	original := report.MeasuredValueOK(37)
	b, _ := json.Marshal(original)
	var decoded report.MeasuredValue
	if err := json.Unmarshal(b, &decoded); err != nil {
		t.Fatal(err)
	}
	if decoded.Status != "ok" {
		t.Errorf("status esperado 'ok', obtenido %q", decoded.Status)
	}
	if decoded.Value == nil || *decoded.Value != 37 {
		t.Errorf("value esperado 37, obtenido %v", decoded.Value)
	}
}

// TestMeasuredValueOKPtr verifica que el helper de puntero conserva el valor.
func TestMeasuredValueOKPtr(t *testing.T) {
	p := report.MeasuredValueOKPtr(99)
	if p == nil {
		t.Fatal("MeasuredValueOKPtr devolvió nil")
	}
	if p.Status != "ok" {
		t.Errorf("status esperado 'ok', obtenido %q", p.Status)
	}
	if p.Value == nil || *p.Value != 99 {
		t.Errorf("value esperado 99, obtenido %v", p.Value)
	}
}

// TestMeasuredValueStatusPtr verifica que el helper de puntero sin valor no incluye value.
func TestMeasuredValueStatusPtr(t *testing.T) {
	p := report.MeasuredValueStatusPtr("inaccessible")
	if p == nil {
		t.Fatal("MeasuredValueStatusPtr devolvió nil")
	}
	if p.Status != "inaccessible" {
		t.Errorf("status esperado 'inaccessible', obtenido %q", p.Status)
	}
	if p.Value != nil {
		t.Errorf("value debe ser nil, obtenido %v", *p.Value)
	}
}

// TestDiskHealthCamposOpcionalesOmitidos verifica que los campos *MeasuredValue
// no aparecen en el JSON cuando son nil (omitempty correcto).
func TestDiskHealthCamposOpcionalesOmitidos(t *testing.T) {
	dh := report.DiskHealth{
		Serial:       "X1",
		Health:       "Healthy",
		TemperatureC: report.MeasuredValueStatus("absent"),
		WearPct:      report.MeasuredValueStatus("absent"),
		// PowerOnHours, AvailableSpare, etc. → nil por defecto
	}
	b, err := json.Marshal(dh)
	if err != nil {
		t.Fatal(err)
	}
	var got map[string]any
	if err := json.Unmarshal(b, &got); err != nil {
		t.Fatal(err)
	}
	for _, campo := range []string{"power_on_hours", "available_spare", "critical_warning",
		"unsafe_shutdowns", "media_errors", "data_units_read_gb", "data_units_written_gb", "smart_source"} {
		if _, ok := got[campo]; ok {
			t.Errorf("campo %q presente en JSON cuando debería estar omitido (nil)", campo)
		}
	}
}

// TestDiskHealthCamposOpcionalesPresentes verifica que los campos *MeasuredValue
// se incluyen en el JSON cuando están rellenos (ruta NVMe).
func TestDiskHealthCamposOpcionalesPresentes(t *testing.T) {
	dh := report.DiskHealth{
		Serial:             "NVME01",
		Health:             "Healthy",
		TemperatureC:       report.MeasuredValueOK(45),
		WearPct:            report.MeasuredValueOK(3),
		PowerOnHours:       report.MeasuredValueOKPtr(12000),
		AvailableSpare:     report.MeasuredValueOKPtr(97),
		CriticalWarning:    report.MeasuredValueOKPtr(0),
		UnsafeShutdowns:    report.MeasuredValueOKPtr(5),
		MediaErrors:        report.MeasuredValueOKPtr(0),
		DataUnitsReadGB:    report.MeasuredValueOKPtr(1024),
		DataUnitsWrittenGB: report.MeasuredValueOKPtr(512),
		SmartSource:        "nvme_health_log",
	}
	b, err := json.Marshal(dh)
	if err != nil {
		t.Fatal(err)
	}
	var got map[string]any
	if err := json.Unmarshal(b, &got); err != nil {
		t.Fatal(err)
	}
	for _, campo := range []string{"power_on_hours", "available_spare", "critical_warning",
		"unsafe_shutdowns", "media_errors", "data_units_read_gb", "data_units_written_gb", "smart_source"} {
		if _, ok := got[campo]; !ok {
			t.Errorf("campo %q ausente en JSON cuando debería estar presente", campo)
		}
	}
	if got["smart_source"] != "nvme_health_log" {
		t.Errorf("smart_source esperado 'nvme_health_log', obtenido %q", got["smart_source"])
	}
}

// TestWearPctCeroConPoHCeroEsNotSupported verifica la regla de calidad MSFT:
// si Wear=0 pero PowerOnHours=0, el desgaste no es fiable → "not_supported".
// (Este test documenta el contrato; la lógica real está en el colector.)
func TestWearPctCeroConPoHCeroEsNotSupported(t *testing.T) {
	// Simulamos lo que el colector produciría para un NVMe con MSFT fallback
	// donde Wear=0 y PowerOnHours=0.
	dh := report.DiskHealth{
		Serial:       "INTEL01",
		Health:       "Healthy",
		TemperatureC: report.MeasuredValueOK(60),
		WearPct:      report.MeasuredValueStatus("not_supported"), // ← regla de calidad
		SmartSource:  "msft_reliability",
	}
	b, err := json.Marshal(dh)
	if err != nil {
		t.Fatal(err)
	}
	var got map[string]any
	if err := json.Unmarshal(b, &got); err != nil {
		t.Fatal(err)
	}
	wearMap, ok := got["wear_pct"].(map[string]any)
	if !ok {
		t.Fatal("wear_pct debe ser un objeto")
	}
	if wearMap["status"] != "not_supported" {
		t.Errorf("wear_pct.status esperado 'not_supported', obtenido %q", wearMap["status"])
	}
	if _, hasVal := wearMap["value"]; hasVal {
		t.Error("wear_pct.value no debe estar presente cuando status='not_supported'")
	}
}

// TestDiskHealthJSONContieneEstados verifica que DiskHealth serializa
// los contadores con estado explícito, nunca como null ni campo ausente.
func TestDiskHealthJSONContieneEstados(t *testing.T) {
	dh := report.DiskHealth{
		Serial:         "ABC123",
		Health:         "Healthy",
		PredictFailure: false,
		TemperatureC:   report.MeasuredValueStatus("not_supported"),
		WearPct:        report.MeasuredValueStatus("not_supported"),
	}
	b, err := json.Marshal(dh)
	if err != nil {
		t.Fatal(err)
	}
	var got map[string]any
	if err := json.Unmarshal(b, &got); err != nil {
		t.Fatal(err)
	}

	// temperature_c debe ser un objeto, no null ni un número
	tc, ok := got["temperature_c"]
	if !ok {
		t.Fatal("campo 'temperature_c' ausente en JSON de DiskHealth")
	}
	tcMap, ok := tc.(map[string]any)
	if !ok {
		t.Fatalf("temperature_c debe ser un objeto, obtenido %T: %v", tc, tc)
	}
	if tcMap["status"] != "not_supported" {
		t.Errorf("temperature_c.status esperado 'not_supported', obtenido %q", tcMap["status"])
	}
	if _, hasVal := tcMap["value"]; hasVal {
		t.Error("temperature_c.value presente cuando no debería estarlo")
	}
}
