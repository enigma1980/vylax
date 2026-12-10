// Tests de lógica pura de batería — sin syscalls, sin build tag windows.
// cycleCountDecision, isGenericSerial, chargingStatus y chemistryName están
// en battery_pure.go (sin build tag) y pueden compilarse en cualquier plataforma.

package collector

import (
	"encoding/json"
	"testing"

	"github.com/enigma1980/vylax/agent/report"
)

// ─── isGenericSerial ──────────────────────────────────────────────────────────

func TestIsGenericSerial(t *testing.T) {
	casos := []struct {
		s      string
		espera bool
	}{
		{"", true},
		{"-", true},
		{"N/A", true},
		{"NONE", true},
		{"0", true},
		{"000000000", true},
		{"   ", true},
		{"ASUS-BAT-001", false},
		{"001BDZAHG5TBA9", false},
		{"123", false},
	}
	for _, c := range casos {
		got := isGenericSerial(c.s)
		if got != c.espera {
			t.Errorf("isGenericSerial(%q) = %v, esperado %v", c.s, got, c.espera)
		}
	}
}

// ─── chargingStatus ───────────────────────────────────────────────────────────

func TestChargingStatus(t *testing.T) {
	casos := []struct {
		ps     uint32
		espera string
	}{
		{0x00000004, "charging"},   // batteryCharging
		{0x00000002, "discharging"}, // batteryDischarging
		{0x00000001, "ac"},         // batteryPowerOnLine
		{0x00000000, "unknown"},
		{0x00000006, "charging"},   // charging tiene prioridad sobre discharging
		{0x00000003, "discharging"}, // discharging tiene prioridad sobre ac
	}
	for _, c := range casos {
		got := chargingStatus(c.ps)
		if got != c.espera {
			t.Errorf("chargingStatus(0x%08X) = %q, esperado %q", c.ps, got, c.espera)
		}
	}
}

// ─── chemistryName ────────────────────────────────────────────────────────────

func TestChemistryName(t *testing.T) {
	casos := []struct {
		chem   [4]byte
		espera string
	}{
		{[4]byte{'L', 'I', 'o', 'n'}, "LIon"},
		{[4]byte{'L', 'I', 'P', 'D'}, "LIon"},
		{[4]byte{'N', 'i', 'C', 'd'}, "NiCd"},
		{[4]byte{'N', 'i', 'M', 'H'}, "NiMH"},
		{[4]byte{0, 0, 0, 0}, "unknown"},
	}
	for _, c := range casos {
		got := chemistryName(c.chem)
		if got != c.espera {
			t.Errorf("chemistryName(%v) = %q, esperado %q", c.chem, got, c.espera)
		}
	}
}

// ─── cycleCountDecision ───────────────────────────────────────────────────────

func TestCycleCountDecision_SinCapacidades(t *testing.T) {
	for _, cycles := range []uint32{0, 5, 139} {
		mv := cycleCountDecision(cycles, 0, 0)
		if mv.Status != "not_supported" {
			t.Errorf("cycles=%d design=0: esperado not_supported, obtenido %q", cycles, mv.Status)
		}
	}
}

// Referencia real: ASUS portátil — design=50014, full=39572, cycles=139.
func TestCycleCountDecision_BateriaGastada_Cero(t *testing.T) {
	// full 39572 / design 50014 ≈ 79 % → batería gastada; ciclos=0 imposible
	mv := cycleCountDecision(0, 50014, 39572)
	if mv.Status != "not_supported" {
		t.Errorf("ciclos=0 con batería gastada (79%%): esperado not_supported, obtenido %q", mv.Status)
	}
	if mv.Value != nil {
		t.Error("value debe ser nil cuando status=not_supported")
	}
}

func TestCycleCountDecision_BateriaNueva_Cero(t *testing.T) {
	// full 50000 / design 50014 ≈ 99.97 % → batería nueva; ciclos=0 plausible
	mv := cycleCountDecision(0, 50014, 50000)
	if mv.Status != "ok" {
		t.Errorf("ciclos=0 con batería nueva: esperado ok, obtenido %q", mv.Status)
	}
	if mv.Value == nil || *mv.Value != 0 {
		t.Errorf("value esperado 0, obtenido %v", mv.Value)
	}
}

func TestCycleCountDecision_Real(t *testing.T) {
	mv := cycleCountDecision(139, 50014, 39572)
	if mv.Status != "ok" {
		t.Errorf("cycles=139: esperado ok, obtenido %q", mv.Status)
	}
	if mv.Value == nil || *mv.Value != 139 {
		t.Errorf("value esperado 139, obtenido %v", mv.Value)
	}
}

// ─── Serialización JSON de BatteryCollection y BatteryInfo ──────────────────

func TestBatteryCollectionAbsent(t *testing.T) {
	bc := report.BatteryCollection{Status: "absent"}
	b, err := json.Marshal(bc)
	if err != nil {
		t.Fatal(err)
	}
	var got map[string]any
	json.Unmarshal(b, &got) //nolint:errcheck
	if got["status"] != "absent" {
		t.Errorf("status esperado 'absent', obtenido %q", got["status"])
	}
	if items, ok := got["items"]; ok {
		if arr, ok2 := items.([]any); ok2 && len(arr) > 0 {
			t.Error("items debe estar vacío o ausente cuando no hay batería")
		}
	}
}

func TestBatteryCollectionInaccessible(t *testing.T) {
	bc := report.BatteryCollection{Status: "inaccessible"}
	b, _ := json.Marshal(bc)
	var got map[string]any
	json.Unmarshal(b, &got) //nolint:errcheck
	if got["status"] != "inaccessible" {
		t.Errorf("status esperado 'inaccessible', obtenido %q", got["status"])
	}
}

func TestBatterySerialGenericoOmitido(t *testing.T) {
	bi := report.BatteryInfo{
		Name:                  "ASUS Battery",
		Manufacturer:          "ASUSTeK",
		Chemistry:             "LIon",
		Serial:                "", // omitempty → ausente del JSON
		DesignCapacityMwh:     report.MeasuredValueOK(50014),
		FullChargeCapacityMwh: report.MeasuredValueOK(39572),
		CycleCount:            report.MeasuredValueOK(139),
		VoltageNowMv:          report.MeasuredValueOK(12300),
		ChargingStatus:        "ac",
		Source:                "ioctl_battery",
	}
	b, err := json.Marshal(bi)
	if err != nil {
		t.Fatal(err)
	}
	var got map[string]any
	json.Unmarshal(b, &got) //nolint:errcheck
	if _, hasSerial := got["serial"]; hasSerial {
		t.Error("campo 'serial' presente en JSON cuando debería estar omitido")
	}
}

func TestBatteryConCamposCompletos(t *testing.T) {
	bi := report.BatteryInfo{
		Name:                  "ASUS Battery",
		Manufacturer:          "ASUSTeK",
		Chemistry:             "LIon",
		DesignCapacityMwh:     report.MeasuredValueOK(50014),
		FullChargeCapacityMwh: report.MeasuredValueOK(39572),
		CycleCount:            report.MeasuredValueOK(139),
		VoltageNowMv:          report.MeasuredValueOK(12300),
		ChargingStatus:        "discharging",
		Source:                "ioctl_battery",
	}
	b, err := json.Marshal(bi)
	if err != nil {
		t.Fatal(err)
	}
	var got map[string]any
	json.Unmarshal(b, &got) //nolint:errcheck

	for _, campo := range []string{"name", "manufacturer", "chemistry",
		"design_capacity_mwh", "full_charge_capacity_mwh", "cycle_count",
		"voltage_now_mv", "charging_status", "source"} {
		if _, ok := got[campo]; !ok {
			t.Errorf("campo obligatorio %q ausente en JSON", campo)
		}
	}

	dc, _ := got["design_capacity_mwh"].(map[string]any)
	if dc["status"] != "ok" || dc["value"] != float64(50014) {
		t.Errorf("design_capacity_mwh inesperado: %v", dc)
	}
	cc, _ := got["cycle_count"].(map[string]any)
	if cc["status"] != "ok" || cc["value"] != float64(139) {
		t.Errorf("cycle_count inesperado: %v", cc)
	}
}

func TestDailyConBateriasSerializa(t *testing.T) {
	d := report.Daily{
		Type:        "daily",
		CollectedAt: "2026-12-10T10:00:00Z",
		Batteries:   report.BatteryCollection{Status: "absent"},
	}
	b, err := json.Marshal(d)
	if err != nil {
		t.Fatal(err)
	}
	var got map[string]any
	json.Unmarshal(b, &got) //nolint:errcheck
	if _, ok := got["batteries"]; !ok {
		t.Error("campo 'batteries' ausente en JSON de Daily")
	}
	batt, _ := got["batteries"].(map[string]any)
	if batt["status"] != "absent" {
		t.Errorf("batteries.status esperado 'absent', obtenido %q", batt["status"])
	}
}
