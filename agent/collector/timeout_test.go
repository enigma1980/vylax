//go:build windows

package collector

import (
	"testing"
	"time"

	"github.com/enigma1980/vylax/agent/report"
)

// TestWithTimeoutRecoverPanic verifica que un colector que hace panic
// no tumba el agente: withTimeout recupera el panic y devuelve el valor vacío.
func TestWithTimeoutRecoverPanic(t *testing.T) {
	empty := report.BatteryCollection{Status: "inaccessible"}
	result := withTimeout("test_panic", 5*time.Second, func() report.BatteryCollection {
		panic("error simulado en colector")
	}, empty)
	if result.Status != "inaccessible" {
		t.Errorf("tras panic: esperado status 'inaccessible', obtenido %q", result.Status)
	}
}

// TestWithTimeoutRecoverPanicNoTumbaDailyCompleto verifica que un panic en
// un colector individual no impide que el resto del Daily siga funcionando.
func TestWithTimeoutRecoverPanicNoTumbaDailyCompleto(t *testing.T) {
	emptyBatt := report.BatteryCollection{Status: "inaccessible"}
	emptyDisks := []report.DiskHealth(nil)

	// Colector que hace panic
	batt := withTimeout("colector_panico", 5*time.Second, func() report.BatteryCollection {
		panic("fallo inesperado")
	}, emptyBatt)

	// Colector que funciona con normalidad
	disks := withTimeout("colector_ok", 5*time.Second, func() []report.DiskHealth {
		return []report.DiskHealth{{Serial: "TEST01", Health: "Healthy",
			TemperatureC: report.MeasuredValueStatus("absent"),
			WearPct:      report.MeasuredValueStatus("absent")}}
	}, emptyDisks)

	if batt.Status != "inaccessible" {
		t.Errorf("colector con panic: esperado 'inaccessible', obtenido %q", batt.Status)
	}
	if len(disks) != 1 || disks[0].Serial != "TEST01" {
		t.Errorf("colector ok no devolvió el resultado esperado: %v", disks)
	}
}
