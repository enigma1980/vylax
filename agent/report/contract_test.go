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
