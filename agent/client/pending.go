//go:build windows

package client

import (
	"encoding/json"
	"os"
)

// PendingEnroll guarda el token y servidor para un alta pendiente.
// Se cifra con DPAPI (ambito maquina) igual que credential.bin.
type PendingEnroll struct {
	Token        string `json:"token"`
	Server       string `json:"server"`
	InstallMode  string `json:"install_mode,omitempty"`
	TermsVersion string `json:"terms_version,omitempty"`
}

// SavePendingEnroll cifra y guarda el alta pendiente en PendingEnrollFile.
func SavePendingEnroll(token, server, installMode, termsVersion string) error {
	plain, err := json.Marshal(PendingEnroll{
		Token:        token,
		Server:       server,
		InstallMode:  installMode,
		TermsVersion: termsVersion,
	})
	if err != nil {
		return err
	}
	encrypted, err := dpApiEncrypt(plain)
	if err != nil {
		return err
	}
	return os.WriteFile(PendingEnrollFile, encrypted, 0640)
}

// LoadPendingEnroll lee y descifra el alta pendiente.
func LoadPendingEnroll() (*PendingEnroll, error) {
	data, err := os.ReadFile(PendingEnrollFile)
	if err != nil {
		return nil, err
	}
	plain, err := dpApiDecrypt(data)
	if err != nil {
		return nil, err
	}
	var pe PendingEnroll
	if err := json.Unmarshal(plain, &pe); err != nil {
		return nil, err
	}
	return &pe, nil
}

// HasPendingEnroll informa si existe un archivo de alta pendiente.
func HasPendingEnroll() bool {
	_, err := os.Stat(PendingEnrollFile)
	return err == nil
}

// DeletePendingEnroll elimina el archivo de alta pendiente (si existe).
func DeletePendingEnroll() {
	_ = os.Remove(PendingEnrollFile)
}
