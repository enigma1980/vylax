//go:build windows

package collector

import (
	"encoding/json"
	"fmt"
	"strings"

	"github.com/enigma1980/vylax/agent/report"
	"github.com/yusufpapurcu/wmi"
)

// DiagSmart imprime diagnóstico detallado de lectura SMART ATA (SATA y USB SAT).
func DiagSmart() {
	const (
		busTypeSATAD = uint16(7)
		busTypeUSBD  = uint16(15)
	)

	fmt.Println("=== Diagnóstico SMART ATA (SATA / USB SAT) ===")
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
		fmt.Printf("  DeviceId=%-3s Serial=%-24s BusType=%d (%s)\n",
			d.DeviceId, strings.TrimSpace(d.SerialNumber), d.BusType, busTypeName(d.BusType))
	}
	fmt.Println()

	for _, d := range disks {
		if d.BusType != busTypeSATAD && d.BusType != busTypeUSBD {
			continue
		}
		if d.DeviceId == "" {
			continue
		}

		fmt.Printf("── PhysicalDrive%s (bus=%s) ──────────────────────────────\n",
			d.DeviceId, busTypeName(d.BusType))

		var fields ataSmartFields
		var model string
		var err error

		if d.BusType == busTypeSATAD {
			fields, model, err = ReadATASMARTDirect(d.DeviceId)
			fmt.Printf("  Método: SMART_RCV_DRIVE_DATA (nativo SATA)\n")
		} else {
			fields, model, err = ReadATASMARTUSB(d.DeviceId)
			fmt.Printf("  Método: ATA PASS-THROUGH (USB SAT)\n")
		}

		if err != nil {
			fmt.Printf("  ERROR: %v\n\n", err)
			continue
		}

		fmt.Printf("  Modelo:         %s\n", model)
		fmt.Printf("  PredictFailure: %v", fields.PredictFailure)
		if fields.PredictFailureAttr != "" {
			fmt.Printf(" (%s)", fields.PredictFailureAttr)
		}
		fmt.Println()

		printMV("  Temperatura", fields.Temperature)
		printMV("  Horas encendido", fields.PowerOnHours)
		printMV("  Ciclos de encendido", fields.PowerCycles)
		printMV("  Vida restante E7 (%)", fields.HealthPct)
		printMV("  Datos escritos F1 (GB)", fields.DataWrittenGB)
		printMV("  Datos leídos  F2 (GB)", fields.DataReadGB)
		printMV("  Sect. reasignados 05", fields.ReallocatedSectors)
		printMV("  Eventos reasig.  C4", fields.ReallocatedEvents)
		printMV("  Sect. pendientes C5", fields.PendingSectors)
		printMV("  Sect. incorreg.  C6", fields.UncorrectableSectors)
		printMV("  Errores CRC      C7", fields.CRCErrors)

		fmt.Printf("\n  Atributos SMART (%d):\n", len(fields.Attributes))
		fmt.Printf("  %-4s %-6s %-6s %-6s %-6s %-14s %-s\n",
			"ID", "Cur", "Worst", "Thres", "Fallo", "Raw (hex)", "Nombre")
		fmt.Printf("  %s\n", strings.Repeat("-", 70))
		for _, attr := range fields.Attributes {
			fail := " "
			if attr.Threshold > 0 && attr.Current <= attr.Threshold {
				fail = "!"
			}
			fmt.Printf("  %02X   %-6d %-6d %-6d %-6s %-14s %s\n",
				attr.ID, attr.Current, attr.Worst, attr.Threshold, fail, attr.RawHex, attr.Name)
		}
		fmt.Println()
	}

	// Dump JSON completo para facilitar diagnóstico
	fmt.Println("── JSON completo ─────────────────────────────────────────────")
	for _, d := range disks {
		if d.BusType != busTypeSATAD && d.BusType != busTypeUSBD {
			continue
		}
		if d.DeviceId == "" {
			continue
		}
		var fields ataSmartFields
		var model string
		var err error
		if d.BusType == busTypeSATAD {
			fields, model, err = ReadATASMARTDirect(d.DeviceId)
		} else {
			fields, model, err = ReadATASMARTUSB(d.DeviceId)
		}
		if err != nil {
			continue
		}
		out := map[string]any{
			"device":          "PhysicalDrive" + d.DeviceId,
			"bus":             busTypeName(d.BusType),
			"model":           model,
			"predict_failure": fields.PredictFailure,
			"predict_failure_attr": fields.PredictFailureAttr,
			"attributes":      fields.Attributes,
		}
		b, _ := json.MarshalIndent(out, "  ", "  ")
		fmt.Printf("  %s\n\n", b)
	}
}

// printMV imprime un MeasuredValue si no es nil.
func printMV(label string, mv *report.MeasuredValue) {
	if mv == nil {
		return
	}
	if mv.Value != nil {
		fmt.Printf("  %-26s %d\n", label+":", *mv.Value)
	} else {
		fmt.Printf("  %-26s (%s)\n", label+":", mv.Status)
	}
}
