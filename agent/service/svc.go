//go:build windows

package service

import (
	"context"
	golog "log"
	"time"

	"golang.org/x/sys/windows/svc"

	"github.com/enigma1980/vylax/agent/client"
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
}

// tryInit intenta cargar config.json y credential.bin y construir el cliente HTTP.
// Devuelve true solo si todos los componentes están listos. Es seguro llamarla
// varias veces; si ya hay cliente HTTP inicializado devuelve true de inmediato.
func (s *guaitiqSvc) tryInit() bool {
	if s.hc != nil {
		return true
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
			// Comprobar si ha aparecido config.json (caso: instalación sin TOKEN).
			if !schedStarted && s.tryInit() {
				s.onFirstInit()
				startSched()
				status <- svc.Status{State: svc.Running, Accepts: fullAccepts}
				s.log.Printf("config detectada; servicio en marcha (v%s)", s.agentVer)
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
