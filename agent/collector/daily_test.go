//go:build windows

package collector

import (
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
