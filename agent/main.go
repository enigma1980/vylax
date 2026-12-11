//go:build windows

package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"runtime"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
	winsvc "golang.org/x/sys/windows/svc"

	"github.com/enigma1980/vylax/agent/client"
	"github.com/enigma1980/vylax/agent/collector"
	"github.com/enigma1980/vylax/agent/logger"
	"github.com/enigma1980/vylax/agent/report"
	"github.com/enigma1980/vylax/agent/scheduler"
	"github.com/enigma1980/vylax/agent/service"
)

const agentVersion = "0.1.0"

var procSetPriorityClass = windows.NewLazySystemDLL("kernel32.dll").NewProc("SetPriorityClass")
var procMessageBoxW     = windows.NewLazySystemDLL("user32.dll").NewProc("MessageBoxW")

func main() {
	// diagStartup escribe siempre, incluso antes de que fallen otras cosas.
	diagStartup(os.Args)

	// Si hay argumentos, es modo CLI o custom action del MSI: nunca entrar en modo
	// servicio aunque IsWindowsService() devuelva true (los CAs diferidos con
	// Impersonate="no" corren en sesión 0 y pueden ser detectados como servicio).
	if len(os.Args) >= 2 {
		diagLogf("modo CLI, subcomando=%q", os.Args[1])
		switch os.Args[1] {
		case "run":
			cmdRun(os.Args[2:])
		case "enroll":
			cmdEnroll(os.Args[2:])
		case "service":
			cmdService(os.Args[2:])
		case "check-token":
			cmdCheckToken(os.Args[2:])
		case "notify-uninstall":
			cmdNotifyUninstall(os.Args[2:])
		case "dump":
			cmdDump(os.Args[2:])
		case "diag-nvme":
			cmdDiagNvme()
		case "diag-smart":
			cmdDiagSmart()
		default:
			diagLogf("subcomando desconocido: %q", os.Args[1])
			fmt.Fprintf(os.Stderr, "subcomando desconocido: %q\n", os.Args[1])
			printUsage()
			os.Exit(1)
		}
		return
	}

	// Sin argumentos: comprobar si arrancó como servicio de Windows.
	isService, err := winsvc.IsWindowsService()
	if err != nil {
		// Error inusual; asumir servicio para no bloquear el SCM.
		diagLogf("IsWindowsService error: %v; asumiendo servicio", err)
		runAsWindowsService()
		return
	}
	diagLogf("IsWindowsService=%v", isService)
	if isService {
		runAsWindowsService()
		return
	}

	diagLogf("sin subcomando y no es servicio; mostrando uso")
	printUsage()
	os.Exit(1)
}

func printUsage() {
	fmt.Fprintln(os.Stderr, "uso: guaitiq-agent.exe <subcomando>")
	fmt.Fprintln(os.Stderr, "  run [--fast]                                          Ejecuta el agente en primer plano")
	fmt.Fprintln(os.Stderr, "  enroll --server <url> --token <token> [--force]       Alta del equipo")
	fmt.Fprintln(os.Stderr, "  check-token --token <token> --server <url>            Verifica un token de alta")
	fmt.Fprintln(os.Stderr, "  service status                                        Estado del servicio de Windows")
	fmt.Fprintln(os.Stderr, "  notify-uninstall [--reason manual|upgrade]            Notifica una desinstalacion")
	fmt.Fprintln(os.Stderr, "                   [--initiated-by <usuario>]")
	fmt.Fprintln(os.Stderr, "  dump [--quick] [--out <archivo>]                      Vuelca metricas por consola")
	fmt.Fprintln(os.Stderr, "  diag-nvme                                             Diagnóstico Intel RST/VMD (admin)")
	fmt.Fprintln(os.Stderr, "  diag-smart                                            Diagnóstico SMART ATA SATA/USB (admin)")
}

// setPriority establece la prioridad del proceso a BELOW_NORMAL.
func setPriority() {
	const belowNormalPriorityClass = 0x00004000
	// Pseudo-handle del proceso actual: (HANDLE)-1
	procSetPriorityClass.Call(^uintptr(0), belowNormalPriorityClass)
}

// ---- modo servicio ----

func runAsWindowsService() {
	setPriority()
	// Toda la inicialización (config, credencial, log) ocurre de forma diferida
	// dentro de service.RunAsService → guaitiqSvc.Execute.
	_ = service.RunAsService(agentVersion)
}

// ---- subcomando: run ----

func cmdRun(args []string) {
	if !client.IsElevated() {
		fmt.Fprintln(os.Stderr, "Guaitiq Agent necesita ejecutarse como administrador.")
		os.Exit(1)
	}
	setPriority()

	fs := flag.NewFlagSet("run", flag.ExitOnError)
	fast := fs.Bool("fast", false, "intervalos cortos (1 min mÃ©tricas/status, 5 min daily)")
	_ = fs.Parse(args)

	// Comprobar ACL (advertencia, no error fatal)
	if err := client.CheckDirACL(); err != nil {
		fmt.Fprintln(os.Stderr, "ADVERTENCIA ACL:", err)
	}

	cfg, err := client.LoadConfig()
	if err != nil {
		if os.IsNotExist(err) {
			fmt.Fprintln(os.Stderr, "sin credenciales â€” ejecuta primero:")
			fmt.Fprintln(os.Stderr, "  guaitiq-agent.exe enroll --server <url> --token <token>")
		} else {
			fmt.Fprintln(os.Stderr, "error al leer config.json:", err)
		}
		os.Exit(1)
	}

	secret, err := client.LoadCredential()
	if err != nil {
		fmt.Fprintln(os.Stderr, "error al leer credencial:", err)
		fmt.Fprintln(os.Stderr, "ejecuta: guaitiq-agent.exe enroll --server <url> --token <token>")
		os.Exit(1)
	}

	log, err := logger.New(client.LogFile)
	if err != nil {
		fmt.Fprintln(os.Stderr, "error al abrir log:", err)
		os.Exit(1)
	}
	defer log.Close()

	log.Printf("Guaitiq Agent %s arrancando (device=%s server=%s fast=%v)",
		agentVersion, cfg.DeviceID, cfg.ServerURL, *fast)

	hc, err := client.New(cfg.ServerURL, cfg.DeviceID, secret)
	if err != nil {
		log.Printf("URL del servidor invÃ¡lida: %v", err)
		os.Exit(1)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	sched := scheduler.New(hc, cfg, log, agentVersion, *fast)
	sched.Run(ctx)

	log.Printf("Guaitiq Agent detenido.")
}

// ---- diagnóstico de inicio ----

// diagLogf escribe en C:\Windows\Temp\guaitiq-enroll.log desde la primera línea
// de main(). Nunca escribe el TOKEN. Falla silenciosamente si no puede abrir el archivo.
func diagLogf(format string, v ...any) {
	f, err := os.OpenFile(`C:\Windows\Temp\guaitiq-enroll.log`, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0640)
	if err != nil {
		return
	}
	defer f.Close()
	// Escribir BOM UTF-8 si el archivo acaba de crearse (tamaño 0).
	// Permite que PowerShell y el Bloc de notas lo abran correctamente con acentos.
	if info, err2 := f.Stat(); err2 == nil && info.Size() == 0 {
		_, _ = f.Write([]byte{0xEF, 0xBB, 0xBF})
	}
	line := fmt.Sprintf("%s  "+format+"\n", append([]any{time.Now().Format("2006/01/02 15:04:05")}, v...)...)
	_, _ = fmt.Fprint(f, line)
}

// maskArgsForLog devuelve una copia de args con el valor de --token sustituido por ***.
func maskArgsForLog(args []string) []string {
	out := make([]string, len(args))
	copy(out, args)
	for i, a := range out {
		if i > 0 && (out[i-1] == "--token" || out[i-1] == "-token") {
			out[i] = "***"
		}
		_ = a
	}
	return out
}

// currentUserForLog devuelve el usuario real del proceso leyendo el token de Windows.
// os.Getenv("USERNAME") hereda el env del proceso padre (msiexec) y muestra el
// usuario interactivo aunque el proceso corra como SYSTEM.
func currentUserForLog() string {
	var token windows.Token
	if err := windows.OpenProcessToken(windows.CurrentProcess(), windows.TOKEN_QUERY, &token); err != nil {
		return os.Getenv("USERNAME")
	}
	defer token.Close()
	u, err := token.GetTokenUser()
	if err != nil {
		return os.Getenv("USERNAME")
	}
	account, domain, _, err := u.User.Sid.LookupAccount("")
	if err != nil {
		return u.User.Sid.String()
	}
	if domain != "" {
		return domain + `\` + account
	}
	return account
}

// diagStartup registra el inicio del proceso: pid, args (sin token), cwd y privilegios.
func diagStartup(args []string) {
	wd, _ := os.Getwd()
	diagLogf("INICIO pid=%d args=%v cwd=%q elevated=%v system=%v user=%s",
		os.Getpid(),
		maskArgsForLog(args),
		wd,
		client.IsElevated(),
		client.IsSystem(),
		currentUserForLog(),
	)
}

// ---- subcomando: enroll ----

func cmdEnroll(args []string) {
	diagLogf("enroll: inicio")

	// SYSTEM (custom action MSI diferida con Impersonate=no) tiene privilegios
	// suficientes aunque IsElevated() devuelva false (UAC no aplica a SYSTEM).
	if !client.IsElevated() && !client.IsSystem() {
		diagLogf("enroll: ERROR proceso no elevado")
		fmt.Fprintln(os.Stderr, "Guaitiq Agent necesita ejecutarse como administrador.")
		os.Exit(1)
	}
	diagLogf("enroll: privilegios OK")

	fs := flag.NewFlagSet("enroll", flag.ContinueOnError)
	server       := fs.String("server",        "", "URL base del servidor (ej: https://guaitiq.example.com)")
	token        := fs.String("token",         "", "token de alta (proporcionado en el panel)")
	force        := fs.Bool("force",        false, "sobrescribir credencial existente")
	installMode  := fs.String("install-mode", "silent", "modo de instalacion: ui|silent")
	termsVersion := fs.String("terms-version",    "", "version de los terminos aceptados (vacio = no aplica)")
	if err := fs.Parse(args); err != nil {
		diagLogf("enroll: ERROR al parsear argumentos: %v (args=%v)", err, maskArgsForLog(args))
		fmt.Fprintln(os.Stderr, "error en los parametros de enroll:", err)
		os.Exit(1)
	}
	diagLogf("enroll: install-mode=%s terms-version-vacio=%v", *installMode, *termsVersion == "")

	if *server == "" || *token == "" {
		diagLogf("enroll: ERROR falta --server o --token (server=%q token_vacio=%v)", *server, *token == "")
		fmt.Fprintln(os.Stderr, "uso: guaitiq-agent.exe enroll --server <url> --token <token>")
		os.Exit(1)
	}
	diagLogf("enroll: server=%s", *server)

	if err := client.SetupDataDir(); err != nil {
		diagLogf("enroll: ERROR SetupDataDir: %v", err)
		fmt.Fprintln(os.Stderr, "error al crear directorio de datos:", err)
		os.Exit(1)
	}
	diagLogf("enroll: directorio de datos OK")

	if !*force && client.CredentialExists() {
		diagLogf("enroll: ERROR credencial existente (usa --force para sobrescribir)")
		fmt.Fprintln(os.Stderr, "este equipo ya está registrado.")
		fmt.Fprintln(os.Stderr, "Para volver a darlo de alta usa --force (sobrescribe la credencial actual):")
		fmt.Fprintln(os.Stderr, "  guaitiq-agent.exe enroll --server <url> --token <token> --force")
		os.Exit(1)
	}

	diagLogf("enroll: recopilando datos del equipo")
	fmt.Println("recopilando datos del equipo...")
	inv, _ := collector.CollectInventory()
	hostname, _ := os.Hostname()

	enrollReq := &report.EnrollRequest{
		SchemaVersion:   1,
		EnrollmentToken: *token,
		AgentVersion:    agentVersion,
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

	diagLogf("enroll: llamando a /v1/enroll en %s", *server)
	fmt.Printf("registrando en %s...\n", *server)
	resp, err := client.Enroll(*server, enrollReq)
	if err != nil {
		diagLogf("enroll: ERROR /v1/enroll: %v", err)
		// Guardar alta pendiente para que el servicio la reintente al arrancar.
		// Solo si el token es valido (error de red, no 401).
		if err != client.ErrEnroll401 {
			if perr := client.SavePendingEnroll(*token, *server, *installMode, *termsVersion); perr != nil {
				diagLogf("enroll: ERROR guardar alta pendiente: %v", perr)
			} else {
				diagLogf("enroll: alta pendiente guardada (servicio reintentara)")
			}
			fmt.Fprintln(os.Stderr, "ADVERTENCIA: alta no completada (sin conexion). El servicio reintentara al arrancar.")
			os.Exit(0)
		}
		fmt.Fprintln(os.Stderr, "error en el alta:", err)
		os.Exit(1)
	}
	diagLogf("enroll: alta OK device_id=%s", resp.DeviceID)

	localCfg := &client.LocalConfig{
		ServerURL:     *server,
		DeviceID:      resp.DeviceID,
		ConfigVersion: resp.Config.ConfigVersion,
	}
	if err := client.SaveConfig(localCfg); err != nil {
		diagLogf("enroll: ERROR guardar config.json: %v", err)
		fmt.Fprintln(os.Stderr, "error al guardar config.json:", err)
		os.Exit(1)
	}
	if err := client.SaveCredential(resp.DeviceSecret); err != nil {
		diagLogf("enroll: ERROR guardar credencial: %v", err)
		fmt.Fprintln(os.Stderr, "error al guardar credencial:", err)
		os.Exit(1)
	}
	diagLogf("enroll: credencial guardada OK")

	// Limpiar cache, marcador y alta pendiente de instalaciones anteriores.
	client.ClearCache()
	client.DeleteUninstallMarker()
	client.DeletePendingEnroll()
	diagLogf("enroll: cache, marcador y alta pendiente limpiados")

	fmt.Println("alta completada.")
	fmt.Printf("  device_id: %s\n", resp.DeviceID)
	fmt.Printf("  estado:    %s\n", resp.Status)
	fmt.Printf("  config:    v%d\n", resp.Config.ConfigVersion)
	fmt.Println("el instalador MSI gestiona el servicio de Windows automáticamente.")

	// Enviar evento installed (best-effort)
	hc, err := client.New(*server, resp.DeviceID, resp.DeviceSecret)
	if err == nil {
		eventData := map[string]any{
			"install_mode": *installMode,
		}
		if *termsVersion != "" {
			eventData["terms_version"] = *termsVersion
		}
		env := &report.Envelope{
			SchemaVersion: 1,
			AgentVersion:  agentVersion,
			SentAt:        time.Now().UTC().Format(time.RFC3339),
			Reports: []report.Report{report.Event{
				Type:       "event",
				Event:      "installed",
				OccurredAt: time.Now().UTC().Format(time.RFC3339),
				Data:       eventData,
			}},
		}
		if outcome, _, _ := hc.SendReports(env); outcome.Result != client.SendOK {
			fmt.Fprintln(os.Stderr, "advertencia: no se pudo enviar evento 'installed' al servidor")
		}
	}
}

// ---- subcomando: service ----

func cmdService(args []string) {
	if !client.IsElevated() {
		fmt.Fprintln(os.Stderr, "Guaitiq Agent necesita ejecutarse como administrador.")
		os.Exit(1)
	}
	if len(args) == 0 {
		fmt.Fprintln(os.Stderr, "uso: guaitiq-agent.exe service status")
		os.Exit(1)
	}
	switch args[0] {
	case "status":
		st, err := service.QueryStatus()
		if err != nil {
			fmt.Fprintln(os.Stderr, "error:", err)
			os.Exit(1)
		}
		fmt.Printf("GuaitiqAgent: %s\n", st)
	default:
		fmt.Fprintf(os.Stderr, "subcomando desconocido: %q\n", args[0])
		fmt.Fprintln(os.Stderr, "uso: guaitiq-agent.exe service status")
		fmt.Fprintln(os.Stderr, "  El servicio se instala y gestiona únicamente mediante el MSI.")
		os.Exit(1)
	}
}

// ---- subcomando: check-token ----

// cmdCheckToken verifica un token de alta llamando a POST /v1/enroll/check.
//
// Salida estándar: JSON con el resultado.
// Código de salida:
//   0 = token válido
//   1 = token inválido o revocado (401)
//   2 = servidor no responde o límite de intentos superado
// cmdCheckToken verifica un token de alta llamando a POST /v1/enroll/check.
//
// Salida estándar: JSON con el resultado.
// Código de salida:
//
//	0 = token válido  (siempre con --installer cuando el servidor no responde)
//	1 = token inválido o revocado (401)
//	2 = servidor no responde o límite de intentos superado (sin --installer)
func cmdCheckToken(args []string) {
	fs        := flag.NewFlagSet("check-token", flag.ExitOnError)
	token     := fs.String("token",     "", "token de alta a comprobar")
	server    := fs.String("server",    "", "URL base del servidor")
	installer := fs.Bool("installer",  false, "modo instalador: salida 0 cuando el servidor no responde")
	ui        := fs.Bool("ui",         false, "modo UI: MessageBoxW con Si/No para token valido")
	uiInfo    := fs.Bool("ui-info",    false, "modo UI informativo: solo Aceptar, sin pregunta")
	_ = fs.Parse(args)

	if *token == "" || *server == "" {
		fmt.Fprintln(os.Stderr, "uso: guaitiq-agent.exe check-token --token <token> --server <url> [--installer] [--ui] [--ui-info]")
		os.Exit(2)
	}

	if *uiInfo {
		cmdCheckTokenUIInfo(*server, *token)
		return
	}

	if *ui {
		cmdCheckTokenUI(*server, *token)
		return
	}

	result, retryAfter, err := client.CheckToken(*server, *token)
	if err != nil {
		if err == client.ErrCheckUnauthorized {
			out, _ := json.Marshal(map[string]any{"valid": false, "error": "token invalido o revocado"})
			fmt.Println(string(out))
			os.Exit(1)
		}
		// Servidor no responde o límite de intentos: en modo instalador continuamos
		if *installer {
			msg := err.Error()
			out, _ := json.Marshal(map[string]any{"valid": false, "unreachable": true, "error": msg})
			fmt.Println(string(out))
			os.Exit(0)
		}
		if err == client.ErrCheckRateLimited {
			out, _ := json.Marshal(map[string]any{"valid": false, "error": "limite de intentos", "retry_after": int(retryAfter.Seconds())})
			fmt.Println(string(out))
			os.Exit(2)
		}
		out, _ := json.Marshal(map[string]any{"valid": false, "error": err.Error()})
		fmt.Println(string(out))
		os.Exit(2)
	}

	out, _ := json.Marshal(result)
	fmt.Println(string(out))
	os.Exit(0)
}

// ---- subcomando: notify-uninstall ----

func cmdNotifyUninstall(args []string) {
	fs := flag.NewFlagSet("notify-uninstall", flag.ExitOnError)
	reason := fs.String("reason", "manual", "motivo de la desinstalaciÃ³n (manual|upgrade)")
	initiatedBy := fs.String("initiated-by", "", "usuario que inicia la desinstalaciÃ³n (lo pasa el MSI)")
	_ = fs.Parse(args)

	// Escribir el archivo de marca ANTES de enviar el evento.
	// Esto indica al servicio (en STOP) que no envÃ­e service_stopped.
	if err := client.WriteUninstallMarker(*reason); err != nil {
		fmt.Fprintln(os.Stderr, "advertencia: no se pudo escribir marca:", err)
	}

	// Si no estÃ¡ registrado, no hay nada que enviar.
	cfg, err := client.LoadConfig()
	if err != nil {
		os.Exit(0)
	}
	secret, err := client.LoadCredential()
	if err != nil {
		os.Exit(0)
	}
	hc, err := client.New(cfg.ServerURL, cfg.DeviceID, secret)
	if err != nil {
		os.Exit(1)
	}

	// Usuario que inicia la desinstalaciÃ³n.
	by := *initiatedBy
	if by == "" {
		by = collector.LoggedOnUser()
	}

	// logged_on_user es siempre la sesiÃ³n activa vÃ­a WTS; initiated_by puede ser
	// distinto si el MSI pasa --initiated-by (p.ej. la cuenta de Intune).
	loggedOnUser := collector.LoggedOnUser()

	env := &report.Envelope{
		SchemaVersion: 1,
		AgentVersion:  agentVersion,
		SentAt:        time.Now().UTC().Format(time.RFC3339),
		Reports: []report.Report{report.Event{
			Type:       "event",
			Event:      "uninstall",
			OccurredAt: time.Now().UTC().Format(time.RFC3339),
			Data: map[string]any{
				"reason":          *reason,
				"initiated_by":    by,
				"logged_on_user":  loggedOnUser,
			},
		}},
	}

	// Reintentar durante 20 s (con pausas de 2 s).
	deadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) {
		outcome, _, err := hc.SendReports(env)
		if outcome.Result == client.SendOK {
			fmt.Println("evento de desinstalaciÃ³n enviado.")
			return
		}
		if outcome.Result == client.SendRetry || err != nil {
			time.Sleep(2 * time.Second)
			continue
		}
		break // 401, 410, etc.: no reintentar
	}

	// Si no se pudo enviar, guardar en cachÃ© para el prÃ³ximo arranque.
	_ = client.SaveToCache(env, 10)
	fmt.Fprintln(os.Stderr, "no se pudo enviar el evento; guardado en cachÃ©.")
}

// ---- subcomando: dump ----

func cmdDump(args []string) {
	fs := flag.NewFlagSet("dump", flag.ExitOnError)
	quick := fs.Bool("quick", false, "muestras de CPU de 1 s durante 10 s")
	outFile := fs.String("out", "", "archivo de salida JSON (vacÃ­o = stdout)")
	_ = fs.Parse(args)

	sampleInterval := 30 * time.Second
	sampleCount := 10
	if *quick {
		sampleInterval = 1 * time.Second
		fmt.Fprintln(os.Stderr, "modo --quick: 10 muestras de 1 s")
	} else {
		fmt.Fprintln(os.Stderr, "modo normal: 10 Ã— 30 s (usa --quick para pruebas rÃ¡pidas)")
	}

	var w io.Writer = os.Stdout
	if *outFile != "" {
		f, err := os.Create(*outFile)
		if err != nil {
			fmt.Fprintln(os.Stderr, "error al crear archivo:", err)
			os.Exit(1)
		}
		defer f.Close()
		w = f
	}

	fmt.Fprintln(os.Stderr, "recopilando inventario...")
	inv, invHash := collector.CollectInventory()
	fmt.Fprintln(os.Stderr, "tomando muestras de CPU y RAM...")
	metrics := collector.CollectMetrics(sampleInterval, sampleCount, nil, nil)
	fmt.Fprintln(os.Stderr, "recopilando estado...")
	status := collector.CollectStatus(invHash)
	fmt.Fprintln(os.Stderr, "recopilando daily...")
	daily := collector.CollectDaily()

	envelope := report.Envelope{
		SchemaVersion: 1,
		AgentVersion:  agentVersion,
		SentAt:        time.Now().UTC().Format(time.RFC3339),
		Reports:       []report.Report{metrics, status, daily, inv},
	}

	enc := json.NewEncoder(w)
	enc.SetIndent("", "  ")
	if err := enc.Encode(envelope); err != nil {
		fmt.Fprintln(os.Stderr, "error al serializar JSON:", err)
		os.Exit(1)
	}
}

// ---- interfaz gráfica (check-token --ui) ----

// showMsgBox muestra un cuadro de diálogo de Windows (user32.MessageBoxW).
// Devuelve el identificador del botón pulsado (IDOK=1, IDYES=6, IDNO=7).
func showMsgBox(text, title string, style uint32) int32 {
	textUTF16, _    := syscall.UTF16PtrFromString(text)
	captionUTF16, _ := syscall.UTF16PtrFromString(title)
	ret, _, _ := procMessageBoxW.Call(
		0,
		uintptr(unsafe.Pointer(textUTF16)),
		uintptr(unsafe.Pointer(captionUTF16)),
		uintptr(style))
	return int32(ret)
}

// cmdCheckTokenUIInfo verifica el token y muestra el resultado con un único botón Aceptar.
// Salida: 0 (válido), 1 (inválido), 2 (sin conexión). Sin pregunta Sí/No.
func cmdCheckTokenUIInfo(server, token string) {
	const title = "Instalación de Guaitiq Agent"
	const (
		mbOK   uint32 = 0x00
		mbInfo uint32 = 0x40
		mbWarn uint32 = 0x30
	)

	result, _, err := client.CheckToken(server, token)
	if err != nil {
		if err == client.ErrCheckUnauthorized {
			showMsgBox("El token no es válido o ha sido revocado.", title, mbOK|mbWarn)
			os.Exit(1)
		}
		showMsgBox("No se puede conectar con el servidor.\nComprueba la dirección y la conexión.", title, mbOK|mbWarn)
		os.Exit(2)
	}

	var msg string
	switch result.Scope {
	case "site":
		cliente := "Pendiente de asignar"
		if result.ClientName != nil {
			cliente = *result.ClientName
		}
		sede := "Pendiente de asignar"
		if result.SiteName != nil {
			sede = *result.SiteName
		}
		msg = fmt.Sprintf("Token válido: cliente %s · sede %s", cliente, sede)
	case "client":
		cliente := "Pendiente de asignar"
		if result.ClientName != nil {
			cliente = *result.ClientName
		}
		msg = fmt.Sprintf("Token válido: cliente %s · sede Pendiente de asignar", cliente)
	default:
		msg = "Token válido (el equipo quedará en Pendientes de asignar)"
	}
	showMsgBox(msg, title, mbOK|mbInfo)
	os.Exit(0)
}

// cmdCheckTokenUI verifica el token y muestra el resultado en un MessageBoxW.
// Salida: 0 (válido y usuario confirmó Sí), 1 (inválido o No), 2 (sin conexión).
// Nunca muestra el token ni el detalle técnico del error.
func cmdCheckTokenUI(server, token string) {
	const title = "Instalación de Guaitiq Agent"
	const (
		mbOK    uint32 = 0x00
		mbYesNo uint32 = 0x04
		mbWarn  uint32 = 0x30
		mbQ     uint32 = 0x20
		idYes   int32  = 6
	)

	result, _, err := client.CheckToken(server, token)
	if err != nil {
		if err == client.ErrCheckUnauthorized {
			showMsgBox("El token no es válido o ha sido revocado.", title, mbOK|mbWarn)
			os.Exit(1)
		}
		showMsgBox("No se puede conectar con el servidor.\nComprueba la dirección y la conexión.", title, mbOK|mbWarn)
		os.Exit(2)
	}

	var linea1 string
	switch result.Scope {
	case "site":
		cliente := "Pendiente de asignar"
		if result.ClientName != nil {
			cliente = *result.ClientName
		}
		sede := "Pendiente de asignar"
		if result.SiteName != nil {
			sede = *result.SiteName
		}
		linea1 = fmt.Sprintf("Token válido: cliente %s · sede %s", cliente, sede)
	case "client":
		cliente := "Pendiente de asignar"
		if result.ClientName != nil {
			cliente = *result.ClientName
		}
		linea1 = fmt.Sprintf("Token válido: cliente %s · sede Pendiente de asignar", cliente)
	default:
		linea1 = "Token válido (el equipo quedará en Pendientes de asignar)"
	}

	msg := linea1 + "\n\n¿Instalar Guaitiq Agent en este equipo?"
	ret := showMsgBox(msg, title, mbYesNo|mbQ)
	if ret == idYes {
		os.Exit(0)
	}
	os.Exit(1)
}

// ---- subcomando: diag-nvme ----

func cmdDiagNvme() {
	if !client.IsElevated() {
		fmt.Fprintln(os.Stderr, "diag-nvme requiere privilegios de administrador.")
		os.Exit(1)
	}
	collector.DiagNvme()
}

// ---- subcomando: diag-smart ----

func cmdDiagSmart() {
	if !client.IsElevated() {
		fmt.Fprintln(os.Stderr, "diag-smart requiere privilegios de administrador.")
		os.Exit(1)
	}
	collector.DiagSmart()
}

// ---- helpers ----

