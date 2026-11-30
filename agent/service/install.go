//go:build windows

package service

import (
	"fmt"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/svc"
	"golang.org/x/sys/windows/svc/mgr"
)

var (
	modAdvapi32              = windows.NewLazySystemDLL("advapi32.dll")
	procChangeServiceConfig2 = modAdvapi32.NewProc("ChangeServiceConfig2W")
)

const (
	serviceConfigPreshutdownInfo    = 9 // SERVICE_CONFIG_PRESHUTDOWN_INFO
	serviceConfigDelayedAutoStart   = 3 // SERVICE_CONFIG_DELAYED_AUTO_START_INFO
)

type servicePreshutdownInfo struct {
	PreshutdownTimeout uint32
}

type serviceDelayedAutoStartInfo struct {
	DelayedAutoStart uint32 // BOOL: 1 = retrasado, 0 = normal
}

// ConfigureOnStartup configura inicio retrasado y preshutdown timeout del propio
// servicio. Se llama una vez desde dentro del proceso de servicio en su primer
// arranque; no es fatal si falla (el servicio sigue funcionando).
func ConfigureOnStartup() {
	m, err := mgr.Connect()
	if err != nil {
		return
	}
	defer m.Disconnect()
	s, err := m.OpenService(ServiceName)
	if err != nil {
		return
	}
	defer s.Close()
	_ = setPreshutdownTimeout(s.Handle, 15000)
	_ = setDelayedAutoStart(s.Handle, true)
}

// QueryStatus devuelve el estado del servicio como cadena legible.
func QueryStatus() (string, error) {
	m, err := mgr.Connect()
	if err != nil {
		return "", fmt.Errorf("conectar con SCM: %w", err)
	}
	defer m.Disconnect()
	s, err := m.OpenService(ServiceName)
	if err != nil {
		return "", fmt.Errorf("servicio no encontrado (¿instalado?): %w", err)
	}
	defer s.Close()
	st, err := s.Query()
	if err != nil {
		return "", err
	}
	return serviceStateString(st.State), nil
}

func serviceStateString(state svc.State) string {
	switch state {
	case svc.Stopped:
		return "detenido"
	case svc.StartPending:
		return "iniciando"
	case svc.StopPending:
		return "deteniéndose"
	case svc.Running:
		return "en ejecución"
	case svc.ContinuePending:
		return "reanudando"
	case svc.PausePending:
		return "pausando"
	case svc.Paused:
		return "pausado"
	default:
		return fmt.Sprintf("estado desconocido (%d)", state)
	}
}

func setPreshutdownTimeout(handle windows.Handle, timeoutMs uint32) error {
	info := servicePreshutdownInfo{PreshutdownTimeout: timeoutMs}
	r, _, err := procChangeServiceConfig2.Call(
		uintptr(handle),
		serviceConfigPreshutdownInfo,
		uintptr(unsafe.Pointer(&info)),
	)
	if r == 0 {
		return fmt.Errorf("ChangeServiceConfig2 preshutdown: %w", err)
	}
	return nil
}

func setDelayedAutoStart(handle windows.Handle, delayed bool) error {
	var val uint32
	if delayed {
		val = 1
	}
	info := serviceDelayedAutoStartInfo{DelayedAutoStart: val}
	r, _, err := procChangeServiceConfig2.Call(
		uintptr(handle),
		serviceConfigDelayedAutoStart,
		uintptr(unsafe.Pointer(&info)),
	)
	if r == 0 {
		return fmt.Errorf("ChangeServiceConfig2 delayed auto-start: %w", err)
	}
	return nil
}
