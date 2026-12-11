//go:build windows

package collector

import (
	"encoding/json"
	"fmt"
	"os"
	"strings"

	"github.com/enigma1980/vylax/agent/report"
	"github.com/yusufpapurcu/wmi"
	"golang.org/x/sys/windows"
)

type diagSmartDisk struct {
	Device         string                `json:"device"`
	WindowsSerial  string                `json:"windows_serial"`
	WindowsBusType uint16                `json:"windows_bus_type"`
	AdapterBusType uint16                `json:"adapter_bus_type"`
	WindowsVendor  string                `json:"windows_vendor"`
	WindowsProduct string                `json:"windows_product"`
	ProlificBridge bool                  `json:"prolific_bridge"`
	Method         string                `json:"method"`
	Bus            string                `json:"bus"`
	IdentifyOK     bool                  `json:"identify_ok"`
	Serial         string                `json:"serial"`
	SerialWindows  string                `json:"serial_windows"`
	Model          string                `json:"model"`
	Firmware       string                `json:"firmware"`
	PredictFailure bool                  `json:"predict_failure"`
	PredictAttr    string                `json:"predict_failure_attr,omitempty"`
	Attributes     []report.ATAAttribute `json:"attributes"`
	Attempts       []ataAttempt          `json:"attempts"`
}

// DiagSmart imprime el diagnóstico de lectura SMART ATA de todos los discos no NVMe.
func DiagSmart() {
	// Los mensajes de error de Windows vienen en UTF-8: la consola debe interpretarlos así.
	_ = windows.SetConsoleOutputCP(65001)

	fmt.Println("=== Diagnostico SMART ATA (discos no NVMe) ===")
	fmt.Println()

	var disks []msftPhysicalDisk
	if err := wmi.QueryNamespace(
		"SELECT ObjectId, DeviceId, SerialNumber, HealthStatus, BusType FROM MSFT_PhysicalDisk",
		&disks, `ROOT\Microsoft\Windows\Storage`); err != nil {
		fmt.Printf("ERROR MSFT_PhysicalDisk: %v\n", err)
		return
	}

	fmt.Printf("Discos encontrados: %d\n", len(disks))
	for _, d := range disks {
		fmt.Printf("  PhysicalDrive%-3s Serial=%-24s BusType=%d (%s)\n",
			d.DeviceId, strings.TrimSpace(d.SerialNumber), d.BusType, busTypeName(d.BusType))
	}
	fmt.Println()

	results := []diagSmartDisk{}
	for _, d := range disks {
		if d.DeviceId == "" {
			continue
		}
		if !ataEligibleBus(d.BusType) {
			fmt.Printf("-- PhysicalDrive%s: BusType=%d (%s), no se prueba ATA\n\n",
				d.DeviceId, d.BusType, busTypeName(d.BusType))
			continue
		}

		winSerial := strings.TrimSpace(d.SerialNumber)
		res := readATA(d.DeviceId, d.BusType, winSerial, true)
		serial, serialWin, model, fw := resolveATAIdentity(winSerial, res.Product, res.Identity, res.IdentityOK, res.Prolific)
		bus := busTypeName(d.BusType)
		if res.Method != "" {
			bus = ataBusLabel(res.Method, d.BusType, res.AdapterBus)
		}

		r := diagSmartDisk{
			Device: "PhysicalDrive" + d.DeviceId, WindowsSerial: winSerial,
			WindowsBusType: d.BusType, AdapterBusType: res.AdapterBus,
			WindowsVendor: res.Vendor, WindowsProduct: res.Product, ProlificBridge: res.Prolific,
			Method: res.Method, Bus: bus, IdentifyOK: res.IdentityOK,
			Serial: serial, SerialWindows: serialWin, Model: model, Firmware: fw,
			PredictFailure: res.Fields.PredictFailure, PredictAttr: res.Fields.PredictFailureAttr,
			Attributes: res.Fields.Attributes, Attempts: res.Attempts,
		}
		if r.Attributes == nil {
			r.Attributes = []report.ATAAttribute{}
		}
		results = append(results, r)

		fmt.Printf("-- PhysicalDrive%s ------------------------------------------\n", d.DeviceId)
		fmt.Printf("  Windows:  serial=%q vendor=%q producto=%q BusType=%d (%s) adaptador=%d (%s)\n",
			winSerial, res.Vendor, res.Product, d.BusType, busTypeName(d.BusType),
			res.AdapterBus, busTypeName(res.AdapterBus))
		if res.Prolific {
			fmt.Println("  Puente Prolific detectado por los identificadores de Windows")
		}
		fmt.Println("  Intentos:")
		for _, a := range res.Attempts {
			st := "OK   "
			if !a.OK {
				st = "FALLO"
			}
			fmt.Printf("    [%s] %-17s %-16s %s\n", st, a.Method, a.Step, a.Error)
		}
		if res.Method == "" {
			fmt.Printf("  Resultado: ningun metodo devolvio datos SMART validos (acceso denegado=%v)\n\n", res.AccessDenied)
			continue
		}
		fmt.Printf("  Metodo:   %s  ->  bus=%s\n", res.Method, bus)
		fmt.Printf("  Identidad: serial=%q serial_windows=%q modelo=%q firmware=%q (IDENTIFY ok=%v)\n",
			serial, serialWin, model, fw, res.IdentityOK)
		fmt.Printf("  PredictFailure: %v %s\n", res.Fields.PredictFailure, res.Fields.PredictFailureAttr)
		printMV("Temperatura (C)", res.Fields.Temperature)
		printMV("Horas encendido", res.Fields.PowerOnHours)
		printMV("Ciclos encendido", res.Fields.PowerCycles)
		printMV("Vida restante E7 (%)", res.Fields.HealthPct)
		printMV("Escritos F1 (GB)", res.Fields.DataWrittenGB)
		printMV("Leidos F2 (GB)", res.Fields.DataReadGB)
		printMV("Reasignados 05", res.Fields.ReallocatedSectors)
		printMV("Eventos reasig. C4", res.Fields.ReallocatedEvents)
		printMV("Pendientes C5", res.Fields.PendingSectors)
		printMV("Incorregibles C6", res.Fields.UncorrectableSectors)
		printMV("Errores CRC C7", res.Fields.CRCErrors)

		fmt.Printf("\n  Atributos SMART (%d):\n", len(res.Fields.Attributes))
		fmt.Printf("  %-4s %-6s %-6s %-6s %-5s %-14s %s\n", "ID", "Cur", "Worst", "Thres", "Fallo", "Raw (hex)", "Nombre")
		fmt.Printf("  %s\n", strings.Repeat("-", 70))
		for _, at := range res.Fields.Attributes {
			fail := ""
			if at.Threshold > 0 && at.Current <= at.Threshold {
				fail = "!"
			}
			fmt.Printf("  %02X   %-6d %-6d %-6d %-5s %-14s %s\n",
				at.ID, at.Current, at.Worst, at.Threshold, fail, at.RawHex, at.Name)
		}
		fmt.Println()
	}

	enc := json.NewEncoder(os.Stdout)
	enc.SetIndent("", "  ")
	enc.SetEscapeHTML(false)

	fmt.Println("-- JSON del diagnostico ------------------------------------------")
	_ = enc.Encode(results)

	fmt.Println("-- JSON de physical_disks tal como lo enviaria el informe diario --")
	_ = enc.Encode(collectDiskHealth())
}

// printMV imprime un MeasuredValue si no es nil.
func printMV(label string, mv *report.MeasuredValue) {
	if mv == nil {
		return
	}
	if mv.Value != nil {
		fmt.Printf("  %-22s %d\n", label+":", *mv.Value)
	} else {
		fmt.Printf("  %-22s (%s)\n", label+":", mv.Status)
	}
}
