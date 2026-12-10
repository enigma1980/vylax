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

// ─── chemistryString ──────────────────────────────────────────────────────────

func TestChemistryString(t *testing.T) {
	casos := []struct {
		chem   [4]byte
		espera string
	}{
		{[4]byte{'L', 'I', 'o', 'n'}, "LIon"}, // referencia powercfg del portátil ASUS
		{[4]byte{'L', 'I', 'O', 'N'}, "LION"},
		{[4]byte{'L', 'i', '-', 'I'}, "Li-I"},
		{[4]byte{'R', 'A', 'M', 0}, "RAM"}, // terminado en cero
		{[4]byte{0, 0, 0, 0}, ""},
		{[4]byte{0xFF, 'a', 'b', 'c'}, ""}, // no imprimible
	}
	for _, c := range casos {
		if got := chemistryString(c.chem); got != c.espera {
			t.Errorf("chemistryString(%v) = %q, esperado %q", c.chem, got, c.espera)
		}
	}
	// WMI entrega el mismo campo como uint32 en orden de memoria (little-endian).
	if got := chemistryString(chemistryFromUint32(0x6E6F494C)); got != "LIon" {
		t.Errorf("chemistryFromUint32: obtenido %q, esperado LIon", got)
	}
}

// ─── devicePathFromDetail ─────────────────────────────────────────────────────

// DevicePath empieza en el byte 4 (justo tras cbSize), sin relleno.
func TestDevicePathFromDetail_Offset4(t *testing.T) {
	path := `\\?\acpi#pnp0c0a#1#{72631e54-78a4-11d0-bcf7-00aa00b7b32a}`
	buf := []uint16{8, 0} // cbSize = 8 (uint32 en los bytes 0-3)
	for _, r := range path {
		buf = append(buf, uint16(r))
	}
	buf = append(buf, 0, 0xAAAA) // terminador y basura posterior
	if got := devicePathFromDetail(buf); got != path {
		t.Errorf("devicePathFromDetail = %q, esperado %q", got, path)
	}
	if got := devicePathFromDetail([]uint16{8, 0}); got != "" {
		t.Errorf("buffer sin ruta: esperado vacío, obtenido %q", got)
	}
}

// ─── Fecha de fabricación ─────────────────────────────────────────────────────

func TestManufactureDate(t *testing.T) {
	casos := []struct {
		d, m   byte
		y      uint16
		status string
		value  string
	}{
		{12, 3, 2021, "ok", "2021-03-12"},
		{0, 0, 0, "invalid", ""},
		{31, 2, 2021, "invalid", ""}, // 31 de febrero
		{1, 13, 2021, "invalid", ""},
		{1, 1, 1980, "invalid", ""}, // fecha por defecto de firmware
	}
	for _, c := range casos {
		got := manufactureDate(c.d, c.m, c.y)
		if got.Status != c.status || got.Value != c.value {
			t.Errorf("manufactureDate(%d,%d,%d) = %+v, esperado %s %q", c.d, c.m, c.y, got, c.status, c.value)
		}
	}
}

func TestParseCIMDate(t *testing.T) {
	if got := parseCIMDate("20210312000000.000000+000"); got.Status != "ok" || got.Value != "2021-03-12" {
		t.Errorf("CIM válido: %+v", got)
	}
	if got := parseCIMDate(""); got.Status != "not_supported" {
		t.Errorf("CIM vacío: esperado not_supported, obtenido %+v", got)
	}
	if got := parseCIMDate("****0312000000.000000+000"); got.Status != "invalid" {
		t.Errorf("CIM con comodines: esperado invalid, obtenido %+v", got)
	}
}

// ─── Identidad ────────────────────────────────────────────────────────────────

func TestBatteryIdentitySource(t *testing.T) {
	casos := []struct {
		serial, uid, name, manuf, espera string
	}{
		{"ABC123", "ASUSTeKASUS BatteryABC123", "ASUS Battery", "ASUSTeK", "serial"},
		// Serial vacío: el UniqueID con fecha aporta identidad.
		{"", "ASUSTeKASUS Battery20210312", "ASUS Battery", "ASUSTeK", "unique_id"},
		// UniqueID que solo repite fabricante + nombre: no distingue baterías.
		{"", "ASUSTeK ASUS Battery", "ASUS Battery", "ASUSTeK", "none"},
		{"", "", "ASUS Battery", "ASUSTeK", "none"},
	}
	for _, c := range casos {
		if got := batteryIdentitySource(c.serial, c.uid, c.name, c.manuf); got != c.espera {
			t.Errorf("identidad(%q,%q) = %q, esperado %q", c.serial, c.uid, got, c.espera)
		}
	}
}

// ─── Capacidad relativa ───────────────────────────────────────────────────────

func TestCapacityValue(t *testing.T) {
	if mv := capacityValue(50014, false); mv.Status != "ok" || *mv.Value != 50014 {
		t.Errorf("mWh real: %+v", mv)
	}
	if mv := capacityValue(100, true); mv.Status != "not_supported" {
		t.Errorf("capacidad relativa no es mWh: esperado not_supported, obtenido %q", mv.Status)
	}
	if mv := capacityValue(0xFFFFFFFF, false); mv.Status != "not_supported" {
		t.Errorf("BATTERY_UNKNOWN_CAPACITY: esperado not_supported, obtenido %q", mv.Status)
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
