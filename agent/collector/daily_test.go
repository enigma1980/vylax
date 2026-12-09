//go:build windows

package collector

import (
	"bytes"
	"encoding/binary"
	"errors"
	"testing"
)

// TestIsAccessDenied verifica que isAccessDenied reconoce los mensajes de error
// de permisos que devuelven WMI y CreateFile en Windows.
func TestIsAccessDenied(t *testing.T) {
	casos := []struct {
		msg    string
		espera bool
	}{
		{"Access is denied.", true},
		{"Access denied", true},
		{"acceso denegado", true},
		{"Acceso Denegado", true},               // mayúsculas
		{"Error 0x80070005 access denied", true}, // código hexadecimal
		{"The parameter is incorrect.", false},
		{"not supported", false},
		{"", false},
	}
	for _, c := range casos {
		got := isAccessDenied(errors.New(c.msg))
		if got != c.espera {
			t.Errorf("isAccessDenied(%q) = %v, se esperaba %v", c.msg, got, c.espera)
		}
	}
	// nil no es error de acceso
	if isAccessDenied(nil) {
		t.Error("isAccessDenied(nil) = true, se esperaba false")
	}
}

// ─── Helpers para construir buffers de prueba ────────────────────────────────

// makeHealthBuf construye un buffer NVMe Health Log de 512 bytes con los valores dados.
// Valores basados en la respuesta real del disco INTEL SSDPEKNU512GZ (PHKA223602QS512A)
// obtenida con diag-nvme (temp 301 K, spare 100 %, used 2 %, critical warning 0).
func makeHealthBuf(critWarn byte, tempK uint16, spare, threshold, used byte) []byte {
	b := make([]byte, 512)
	b[0] = critWarn
	b[1] = byte(tempK & 0xFF)
	b[2] = byte(tempK >> 8)
	b[3] = spare
	b[4] = threshold
	b[5] = used
	return b
}

// makeIdentifyBuf construye un buffer IDENTIFY CONTROLLER de 4096 bytes con los valores dados.
// NVMe spec: bytes 4-23 = Serial Number, 24-63 = Model Number (ASCII, relleno con espacios).
func makeIdentifyBuf(serial, model string) []byte {
	b := make([]byte, 4096)
	copyPadded(b[4:24], serial)
	copyPadded(b[24:64], model)
	return b
}

func copyPadded(dst []byte, s string) {
	for i := range dst {
		dst[i] = ' '
	}
	copy(dst, []byte(s))
}

// ─── Tests de parseNvmeHealthLog ─────────────────────────────────────────────

func TestParseNvmeHealthLog_Valid(t *testing.T) {
	// Buffer con valores reales del disco INTEL SSDPEKNU512GZ (confirmados con diag-nvme):
	// temp 301 K → 28 °C, spare 100 %, threshold 10 %, used 2 %, power_cycles 729.
	b := makeHealthBuf(0, 301, 100, 10, 2)
	// PowerOnHours en bytes 128-135 (little-endian uint64)
	binary.LittleEndian.PutUint64(b[128:], 150)
	// PowerCycles en bytes 112-119 (confirmado CDI: 729 ciclos)
	binary.LittleEndian.PutUint64(b[112:], 729)

	h := parseNvmeHealthLog(b)
	if h.CriticalWarning != 0 {
		t.Errorf("CriticalWarning = %d, esperado 0", h.CriticalWarning)
	}
	if h.TemperatureC != 28 { // 301 - 273
		t.Errorf("TemperatureC = %d, esperado 28", h.TemperatureC)
	}
	if h.AvailableSpare != 100 {
		t.Errorf("AvailableSpare = %d, esperado 100", h.AvailableSpare)
	}
	if h.AvailableSpareThreshold != 10 {
		t.Errorf("AvailableSpareThreshold = %d, esperado 10", h.AvailableSpareThreshold)
	}
	if h.PercentageUsed != 2 {
		t.Errorf("PercentageUsed = %d, esperado 2", h.PercentageUsed)
	}
	if h.PowerOnHours != 150 {
		t.Errorf("PowerOnHours = %d, esperado 150", h.PowerOnHours)
	}
	if h.PowerCycles != 729 {
		t.Errorf("PowerCycles = %d, esperado 729", h.PowerCycles)
	}
}

func TestParseNvmeHealthLog_AllZeros(t *testing.T) {
	// Buffer todo ceros: parseNvmeHealthLog no debe entrar en pánico
	h := parseNvmeHealthLog(make([]byte, 512))
	if h == nil {
		t.Fatal("parseNvmeHealthLog devolvió nil con buffer de ceros")
	}
	// TemperatureC = 0 - 273 = negativo: no es un fallo del parser, es dato no fiable
	// (la validación posterior lo rechaza)
}

func TestParseNvmeHealthLog_Sentinel(t *testing.T) {
	// Buffer con patrón sentinel 0xA5 (no sobrescrito por el driver)
	b := bytes.Repeat([]byte{0xA5}, 512)
	h := parseNvmeHealthLog(b)
	if h == nil {
		t.Fatal("parseNvmeHealthLog devolvió nil con sentinel")
	}
}

// ─── Tests de validateNvmeHealthLog ─────────────────────────────────────────

func TestValidateNvmeHealthLog_Valid(t *testing.T) {
	b := makeHealthBuf(0, 301, 100, 10, 2)
	if err := validateNvmeHealthLog(b); err != nil {
		t.Errorf("buffer válido rechazado: %v", err)
	}
}

func TestValidateNvmeHealthLog_AllZeros(t *testing.T) {
	if err := validateNvmeHealthLog(make([]byte, 512)); err == nil {
		t.Error("buffer de ceros debería rechazarse")
	}
}

func TestValidateNvmeHealthLog_Sentinel(t *testing.T) {
	b := bytes.Repeat([]byte{0xA5}, 512)
	if err := validateNvmeHealthLog(b); err == nil {
		t.Error("buffer con patrón sentinel debería rechazarse")
	}
}

func TestValidateNvmeHealthLog_TempOutOfRange(t *testing.T) {
	// Temperatura 0 K (todo ceros en temp) → fuera de rango
	b := makeHealthBuf(0, 0, 100, 10, 2)
	b[6] = 1 // byte no-cero para que no sea "todo ceros"
	if err := validateNvmeHealthLog(b); err == nil {
		t.Error("temperatura 0 K debería rechazarse")
	}
	// Temperatura 500 K → fuera de rango
	b2 := makeHealthBuf(0, 500, 100, 10, 2)
	if err := validateNvmeHealthLog(b2); err == nil {
		t.Error("temperatura 500 K debería rechazarse")
	}
}

func TestValidateNvmeHealthLog_SpareOver100(t *testing.T) {
	b := makeHealthBuf(0, 301, 150, 10, 2) // spare=150
	if err := validateNvmeHealthLog(b); err == nil {
		t.Error("spare=150 debería rechazarse")
	}
}

// ─── Tests de validateNvmeIdentify ───────────────────────────────────────────

func TestValidateNvmeIdentify_Valid(t *testing.T) {
	// Valores reales del disco del diagnóstico
	b := makeIdentifyBuf("PHKA223602QS512A", "INTEL SSDPEKNU512GZ")
	serial, model, err := validateNvmeIdentify(b)
	if err != nil {
		t.Fatalf("buffer válido rechazado: %v", err)
	}
	if serial != "PHKA223602QS512A" {
		t.Errorf("serial = %q, esperado %q", serial, "PHKA223602QS512A")
	}
	if model != "INTEL SSDPEKNU512GZ" {
		t.Errorf("model = %q, esperado %q", model, "INTEL SSDPEKNU512GZ")
	}
}

func TestValidateNvmeIdentify_Sentinel(t *testing.T) {
	b := bytes.Repeat([]byte{0xA5}, 4096)
	if _, _, err := validateNvmeIdentify(b); err == nil {
		t.Error("buffer sentinel debería rechazarse")
	}
}

func TestValidateNvmeIdentify_EmptySerial(t *testing.T) {
	b := make([]byte, 4096)
	// Bytes 4-23 = espacios (serial vacío después de TrimSpace)
	for i := 4; i < 24; i++ {
		b[i] = ' '
	}
	copyPadded(b[24:64], "INTEL SSDPEKNU512GZ")
	if _, _, err := validateNvmeIdentify(b); err == nil {
		t.Error("serial vacío debería rechazarse")
	}
}

func TestValidateNvmeIdentify_NonASCII(t *testing.T) {
	b := make([]byte, 4096)
	copy(b[4:24], []byte("SER\x01AL_INVALIDO  ")) // byte de control
	copyPadded(b[24:64], "MODELO OK")
	if _, _, err := validateNvmeIdentify(b); err == nil {
		t.Error("serial con bytes de control debería rechazarse")
	}
}
