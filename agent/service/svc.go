//go:build windows

package service

import (
	"context"
	"errors"
	golog "log"
	"os"
	"runtime"
	"time"

	"golang.org/x/sys/windows/svc"

	"github.com/enigma1980/vylax/agent/client"
	"github.com/enigma1980/vylax/agent/collector"
	"github.com/enigma1980/vylax/agent/logger"
	"github.com/enigma1980/vylax/agent/report"
	"github.com/enigma1980/vylax/agent/scheduler"
)

// Constantes de eventos de energía de Windows (WM_POWERBROADCAST wParam).
const (
	pbtApmSuspend         = 0x0004 // PBT_APMSUSPEND: el sistema va a suspenderse
	pbtApmResumeSuspend   = 0x0007 // PBT_APMRESUMESUSPEND: reanudación tras suspensión manual
	pbtApmResumeAutomatic = 0x0012 // PBT_APMRESUMEAUTOMATIC: reanudación automática
)

const (
	ServiceName        = "GuaitiqAgent"
	ServiceDisplayName = "Guaitiq Agent"
	ServiceDescription = "Monitorización remota de equipos Windows"
)

type guaitiqSvc struct {
	agentVer string
	// Inicializados de forma diferida por tryInit() al detectar config.json y credential.bin.
	hc           *client.Client
	cfg          *client.LocalConfig
	log          *logger.Logger
	sched        *scheduler.Scheduler
	lastResumeAt time.Time
	// Control de reintentos de alta pendiente.
	nextEnrollRetry  time.Time
	enrollRetryCount int
}

// tryInit intenta cargar config.json y credential.bin y construir el cliente HTTP.
// Devuelve true solo si todos los componentes están listos. Es seguro llamarla
// varias veces; si ya hay cliente HTTP inicializado devuelve true de inmediato.
// Si existe un alta pendiente, NO usa credenciales antiguas.
func (s *guaitiqSvc) tryInit() bool {
	if s.hc != nil {
		return true
	}
	// Alta pendiente: no usar credenciales viejas que pueden estar revocadas.
	if client.HasPendingEnroll() {
		return false
	}
	cfg, err := client.LoadConfig()
	if err != nil {
		return false
	}
	secret, err := client.LoadCredential()
	if err != nil {
		return false
	}
	log, err := logger.New(client.LogFile)
	if err != nil {
		return false
	}
	hc, err := client.New(cfg.ServerURL, cfg.DeviceID, secret)
	if err != nil {
		return false
	}
	s.cfg = cfg
	s.log = log
	s.hc = hc
	return true
}

// tryPendingEnroll intenta completar un alta pendiente.
// Devuelve true si el alta se completo correctamente.
func (s *guaitiqSvc) tryPendingEnroll() bool {
	pe, err := client.LoadPendingEnroll()
	if err != nil {
		// Archivo corrupto o borrado externamente.
		client.DeletePendingEnroll()
		return false
	}

	// Abrir log si aun no esta abierto.
	if s.log == nil {
		if l, err2 := logger.New(client.LogFile); err2 == nil {
			s.log = l
		}
	}
	if s.log != nil {
		s.log.Printf("alta pendiente: intento %d servidor=%s", s.enrollRetryCount+1, pe.Server)
	}

	inv, _ := collector.CollectInventory()
	hostname, _ := os.Hostname()

	enrollReq := &report.EnrollRequest{
		SchemaVersion:   1,
		EnrollmentToken: pe.Token,
		AgentVersion:    s.agentVer,
		HardwareID: report.HardwareID{
			SMBIOSuuid:   inv.System.SMBIOSuuid,
			SerialNumber: inv.System.SerialNumber,
		},
		Hostname: hostname,
		OS: report.EnrollOS{
			Name:    inv.OS.Name,
			Version: inv.OS.Version,
			Build:   inv.OS.Build,
			Arch:    runtime.GOARCH,
		},
		DeviceTypeHint: client.DetectDeviceType(inv.System.Chassis),
	}

	resp, err := client.Enroll(pe.Server, enrollReq)
	if err != nil {
		if errors.Is(err, client.ErrEnroll401) {
			if s.log != nil {
				s.log.Printf("alta pendiente: token invalido o revocado; cancelando reintentos")
			}
			client.DeletePendingEnroll()
			return false
		}
		if s.log != nil {
			s.log.Printf("alta pendiente: sin conexion (%T); proximo intento en %s",
				err, s.nextEnrollRetryDelay())
		}
		return false
	}

	// Alta completada.
	localCfg := &client.LocalConfig{
		ServerURL:     pe.Server,
		DeviceID:      resp.DeviceID,
		ConfigVersion: resp.Config.ConfigVersion,
	}
	_ = client.SaveConfig(localCfg)
	_ = client.SaveCredential(resp.DeviceSecret)
	client.ClearCache()
	client.DeleteUninstallMarker()
	client.DeletePendingEnroll()
	s.enrollRetryCount = 0
	if s.log != nil {
		s.log.Printf("alta pendiente completada (device_id=%s)", resp.DeviceID)
	}

	// Enviar evento installed con install_mode y terms_version (best-effort).
	if hc, hcErr := client.New(pe.Server, resp.DeviceID, resp.DeviceSecret); hcErr == nil {
		eventData := map[string]any{
			"install_mode": pe.InstallMode,
		}
		if pe.TermsVersion != "" {
			eventData["terms_version"] = pe.TermsVersion
		}
		sendEventWithTimeout(hc, s.agentVer, "installed", eventData, 10*time.Second, s.log)
	}
	return true
}

// nextEnrollRetryDelay calcula el intervalo de espera para el proximo reintento
// usando retroceso exponencial: 1, 2, 4, 8, 16, 30 minutos (maximo 30).
func (s *guaitiqSvc) nextEnrollRetryDelay() time.Duration {
	n := s.enrollRetryCount
	if n < 1 {
		n = 1
	}
	if n > 5 {
		n = 5
	}
	return time.Duration(1<<uint(n-1)) * time.Minute
}

// scheduleNextEnrollRetry incrementa el contador y fija la hora del proximo intento.
func (s *guaitiqSvc) scheduleNextEnrollRetry() {
	s.enrollRetryCount++
	delay := s.nextEnrollRetryDelay()
	if delay > 30*time.Minute {
		delay = 30 * time.Minute
	}
	s.nextEnrollRetry = time.Now().Add(delay)
}

// onFirstInit se llama una vez, cuando tryInit() tiene éxito por primera vez.
func (s *guaitiqSvc) onFirstInit() {
	// Redirigir log estándar de Go al archivo del agente.
	golog.SetOutput(s.log.Writer())

	// Limpiar marcador de actualización si existe.
	if m := client.ReadUninstallMarker(); m != nil && m.Reason == "upgrade" {
		client.DeleteUninstallMarker()
		s.log.Printf("marcador de actualizacion eliminado; arrancando tras actualizacion")
	}

	// Configurar inicio retrasado y preshutdown timeout (no fatal).
	ConfigureOnStartup()
}

func (s *guaitiqSvc) Execute(_ []string, r <-chan svc.ChangeRequest, status chan<- svc.Status) (bool, uint32) {
	const fullAccepts = svc.AcceptStop | svc.AcceptShutdown | svc.AcceptPreShutdown | svc.AcceptPowerEvent
	const minAccepts  = svc.AcceptStop | svc.AcceptShutdown

	status <- svc.Status{State: svc.StartPending}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	done := make(chan struct{})
	var schedStarted bool

	startSched := func() {
		sched := scheduler.New(s.hc, s.cfg, s.log, s.agentVer, false)
		// El handler del servicio decide qué evento de parada se envía.
		sched.DisableShutdownEvent()
		s.sched = sched
		schedStarted = true
		go func() {
			defer close(done)
			sched.Run(ctx)
		}()
	}

	if s.tryInit() {
		s.onFirstInit()
		startSched()
		status <- svc.Status{State: svc.Running, Accepts: fullAccepts}
		s.log.Printf("servicio en marcha (v%s)", s.agentVer)
	} else {
		// Sin config todavía: señalar RUNNING y esperar a que aparezca.
		status <- svc.Status{State: svc.Running, Accepts: minAccepts}
	}

	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()

	for {
		select {

		case c, ok := <-r:
			if !ok {
				cancel()
				if schedStarted {
					<-done
				}
				return false, 0
			}
			switch c.Cmd {
			case svc.Interrogate:
				status <- c.CurrentStatus

			case svc.Stop:
				status <- svc.Status{State: svc.StopPending, WaitHint: 12000}
				if s.hc != nil {
					if m := client.ReadUninstallMarker(); m == nil {
						s.log.Printf("STOP recibido (manual); enviando service_stopped")
						sendEventWithTimeout(s.hc, s.agentVer, "service_stopped", nil, 10*time.Second, s.log)
					} else {
						s.log.Printf("STOP recibido (desinstalacion reason=%s); omitiendo service_stopped", m.Reason)
					}
				}
				cancel()
				if schedStarted {
					<-done
				}
				return false, 0

			case svc.PreShutdown:
				// Windows nos da 15 s configurados en SERVICE_CONFIG_PRESHUTDOWN_INFO.
				status <- svc.Status{State: svc.StopPending, WaitHint: 15000}
				if s.hc != nil {
					s.log.Printf("PRESHUTDOWN recibido; enviando shutdown (max 5 s)")
					sendEventWithTimeout(s.hc, s.agentVer, "shutdown", nil, 5*time.Second, s.log)
				}
				cancel()
				if schedStarted {
					<-done
				}
				return false, 0

			case svc.Shutdown:
				// Sin tiempo para red; guardar en caché y salir de inmediato.
				if s.log != nil {
					s.log.Printf("SHUTDOWN recibido; guardando en cache y saliendo")
				}
				saveEventToCache(s.agentVer, "shutdown")
				cancel()
				return false, 0

			case svc.PowerEvent:
				if s.sched != nil {
					switch c.EventType {
					case pbtApmSuspend:
						s.log.Printf("SUSPEND recibido; enviando evento suspend (max 3 s)")
						sendEventWithTimeout(s.hc, s.agentVer, "suspend", nil, 3*time.Second, s.log)
					case pbtApmResumeSuspend, pbtApmResumeAutomatic:
						if time.Since(s.lastResumeAt) < 60*time.Second {
							s.log.Printf("RESUME tipo %d ignorado (deduplicado; ultimo hace %s)",
								c.EventType, time.Since(s.lastResumeAt).Round(time.Second))
						} else {
							s.lastResumeAt = time.Now()
							s.log.Printf("RESUME recibido (tipo %d); notificando al scheduler", c.EventType)
							s.sched.NotifyResume()
						}
					}
				}
				status <- c.CurrentStatus

			}

		case <-ticker.C:
			if !schedStarted {
				if client.HasPendingEnroll() {
					// Reintentar alta pendiente con retroceso exponencial.
					if time.Now().After(s.nextEnrollRetry) {
						if s.tryPendingEnroll() {
							// Alta completada: iniciar el scheduler.
							if s.tryInit() {
								s.onFirstInit()
								startSched()
								status <- svc.Status{State: svc.Running, Accepts: fullAccepts}
								if s.log != nil {
									s.log.Printf("servicio en marcha tras alta pendiente (v%s)", s.agentVer)
								}
							}
						} else {
							s.scheduleNextEnrollRetry()
						}
					}
				} else if s.tryInit() {
					// config.json aparecio (caso: instalacion sin TOKEN).
					s.onFirstInit()
					startSched()
					status <- svc.Status{State: svc.Running, Accepts: fullAccepts}
					s.log.Printf("config detectada; servicio en marcha (v%s)", s.agentVer)
				}
			}

		case <-done:
			// El scheduler ha terminado por sí solo (p. ej. el servidor devolvió 410).
			if s.log != nil {
				s.log.Printf("ATENCION: el scheduler ha parado. " +
					"Si el servidor respondio 410, este equipo ha sido eliminado del panel. " +
					"Reinstala el agente con TOKEN para volver a registrarlo.")
			}
			return false, 0

		}
	}
}

// RunAsService arranca el bucle del agente como servicio de Windows.
func RunAsService(agentVer string) error {
	return svc.Run(ServiceName, &guaitiqSvc{agentVer: agentVer})
}

// sendEventWithTimeout envía un evento con timeout; si falla lo guarda en caché.
func sendEventWithTimeout(hc *client.Client, agentVer, eventName string, data map[string]any, timeout time.Duration, log *logger.Logger) {
	env := buildEventEnvelope(agentVer, eventName, data)
	type res struct {
		outcome client.SendOutcome
		err     error
	}
	ch := make(chan res, 1)
	go func() {
		o, _, e := hc.SendReports(env)
		ch <- res{o, e}
	}()
	select {
	case r := <-ch:
		if r.outcome.Result != client.SendOK {
			log.Printf("evento '%s' no enviado (%v); guardado en cache", eventName, r.err)
			_ = client.SaveToCache(env, 10)
		}
	case <-time.After(timeout):
		log.Printf("timeout enviando '%s'; guardado en cache", eventName)
		_ = client.SaveToCache(env, 10)
	}
}

func saveEventToCache(agentVer, eventName string) {
	env := buildEventEnvelope(agentVer, eventName, nil)
	_ = client.SaveToCache(env, 10)
}

func buildEventEnvelope(agentVer, eventName string, data map[string]any) *report.Envelope {
	now := time.Now().UTC().Format(time.RFC3339)
	return &report.Envelope{
		SchemaVersion: 1,
		AgentVersion:  agentVer,
		SentAt:        now,
		Reports: []report.Report{report.Event{
			Type:       "event",
			Event:      eventName,
			OccurredAt: now,
			Data:       data,
		}},
	}
}
