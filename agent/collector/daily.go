//go:build windows

package collector

import (
	"fmt"
	"log"
	"sort"
	"strconv"
	"strings"
	"time"
	"unsafe"

	"github.com/enigma1980/vylax/agent/report"
	"github.com/go-ole/go-ole"
	"github.com/go-ole/go-ole/oleutil"
	"github.com/yusufpapurcu/wmi"
)

func CollectDaily() report.Daily {
	now := time.Now().UTC()
	return report.Daily{
		Type:        "daily",
		CollectedAt: now.Format(time.RFC3339),
		PhysicalDisks: withTimeout("disk_health", 30*time.Second,
			collectDiskHealth, nil),
		WindowsUpdate: withTimeout("windows_update", 90*time.Second,
			collectWindowsUpdate, report.WindowsUpdate{}),
		Batteries: withTimeout("batteries", 15*time.Second,
			collectBatteries, report.BatteryCollection{Status: "inaccessible"}),
	}
}

// --- SMART / salud de discos ---

type msftPhysicalDisk struct {
	ObjectId     string // clave WMI para ASSOCIATORS OF
	DeviceId     string // número de disco físico (ej. "0") para \\.\PhysicalDriveN
	SerialNumber string
	HealthStatus uint16
	BusType      uint16 // 17 = NVMe
}

type msftReliabilityCounter struct {
	Temperature  uint32
	Wear         uint32
	PowerOnHours uint64
}

type msStorageFailurePredict struct {
	PredictFailure bool
	InstanceName   string
}

var healthStatusNames = map[uint16]string{
	0: "Healthy", 1: "Warning", 2: "Unhealthy",
}

// isAccessDenied devuelve true cuando el error indica falta de privilegios.
func isAccessDenied(err error) bool {
	if err == nil {
		return false
	}
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "access denied") ||
		strings.Contains(msg, "acceso denegado") ||
		strings.Contains(msg, "0x80070005") ||
		strings.Contains(msg, "access is denied")
}

func collectDiskHealth() []report.DiskHealth {
	var disks []msftPhysicalDisk
	if err := wmi.QueryNamespace(
		"SELECT ObjectId, DeviceId, SerialNumber, HealthStatus, BusType FROM MSFT_PhysicalDisk",
		&disks, `ROOT\Microsoft\Windows\Storage`); err != nil {
		log.Printf("aviso daily: MSFT_PhysicalDisk: %v", err)
		return nil
	}

	// Predicción de fallo SMART via ROOT\WMI (requiere administrador).
	failPredDenied := false
	var failPred []msStorageFailurePredict
	if err := wmi.QueryNamespace(
		"SELECT PredictFailure, InstanceName FROM MSStorageDriver_FailurePredictStatus",
		&failPred, `ROOT\WMI`); err != nil {
		log.Printf("aviso daily: MSStorageDriver_FailurePredictStatus: %v", err)
		failPredDenied = isAccessDenied(err)
	}
	failByInstance := make(map[string]bool, len(failPred))
	for _, f := range failPred {
		failByInstance[strings.ToLower(f.InstanceName)] = f.PredictFailure
	}

	const (
		busTypeNVMe = 17
		busTypeSATA = 7
		busTypeUSB  = 15
	)

	out := make([]report.DiskHealth, 0, len(disks))
	for _, d := range disks {
		health := healthStatusNames[d.HealthStatus]
		if health == "" {
			health = "Unknown"
		}

		serial := strings.TrimSpace(d.SerialNumber)
		predictFail := false
		if serial != "" {
			lserial := strings.ToLower(serial)
			for instKey, pf := range failByInstance {
				if strings.Contains(instKey, lserial) {
					predictFail = pf
					break
				}
			}
		}

		// Para NVMe: obtener serial y modelo reales del hardware (pueden diferir del MSFT).
		// Prioridad: 1) IDENTIFY_CTRL Intel RST  2) STORAGE_DEVICE_DESCRIPTOR  3) MSFT.
		serialWindows := ""
		nvmeModel := ""
		if d.BusType == busTypeNVMe && d.DeviceId != "" {
			if id, err := readNvmeIdentifyIntelRST(d.DeviceId); err == nil {
				nvmeModel = id.Model
				log.Printf("info daily: NVMe Intel RST disco %s → serial=%s modelo=%s",
					d.DeviceId, id.Serial, id.Model)
				if id.Serial != serial {
					serialWindows = serial
					serial = id.Serial
				}
			} else if realSerial := readRealSerial(d.DeviceId); realSerial != "" && realSerial != serial {
				serialWindows = serial
				serial = realSerial
			}
		}

		busLabel := busTypeName(d.BusType)
		dh := report.DiskHealth{
			Serial:         serial,
			SerialWindows:  serialWindows,
			NvmeModel:      nvmeModel,
			Bus:            busLabel,
			Health:         health,
			PredictFailure: predictFail,
			TemperatureC:   report.MeasuredValueStatus("absent"),
			WearPct:        report.MeasuredValueStatus("absent"),
		}

		switch {
		case d.BusType == busTypeNVMe && d.DeviceId != "":
			// NVMe: estándar Windows → Intel RST miniport → MSFT fallback.
			if !setNvmeHealth(&dh, d.DeviceId, serial) && d.ObjectId != "" {
				setMSFTCounters(&dh, d.ObjectId, serial, true)
			}

		case d.BusType == busTypeSATA && d.DeviceId != "":
			// SATA nativo: SMART_RCV_DRIVE_DATA.
			fields, model, err := ReadATASMARTDirect(d.DeviceId)
			if err == nil {
				fillATAData(&dh, fields, model, "ata_smart_direct")
			} else if isAccessDenied(err) {
				log.Printf("aviso daily: SATA SMART disco %s: acceso denegado", serial)
				dh.TemperatureC = report.MeasuredValueStatus("inaccessible")
				dh.WearPct = report.MeasuredValueStatus("inaccessible")
			} else {
				log.Printf("aviso daily: SATA SMART disco %s: %v; fallback MSFT", serial, err)
				if d.ObjectId != "" {
					setMSFTCounters(&dh, d.ObjectId, serial, false)
				}
			}

		case d.BusType == busTypeUSB && d.DeviceId != "":
			// USB SAT: ATA PASS-THROUGH (12 bytes; fallback 16 bytes).
			fields, model, err := ReadATASMARTUSB(d.DeviceId)
			if err == nil {
				fillATAData(&dh, fields, model, "ata_smart_usb_sat")
			} else if isAccessDenied(err) {
				log.Printf("aviso daily: USB SMART disco %s: acceso denegado", serial)
				dh.TemperatureC = report.MeasuredValueStatus("inaccessible")
				dh.WearPct = report.MeasuredValueStatus("inaccessible")
			} else {
				log.Printf("aviso daily: USB SMART disco %s: %v; sin datos SMART", serial, err)
				dh.TemperatureC = report.MeasuredValueStatus("not_supported")
				dh.WearPct = report.MeasuredValueStatus("not_supported")
			}

		case d.ObjectId != "":
			// Otros bus (SAS, iSCSI, etc.): fallback MSFT.
			setMSFTCounters(&dh, d.ObjectId, serial, false)

		case failPredDenied:
			// ObjectId vacío por falta de privilegios.
			dh.TemperatureC = report.MeasuredValueStatus("inaccessible")
			dh.WearPct = report.MeasuredValueStatus("inaccessible")
		}
		// ObjectId=="" sin error de permisos: "absent" legítimo (disco virtual, iSCSI, etc.)

		out = append(out, dh)
	}

	sort.Slice(out, func(i, j int) bool { return out[i].Serial < out[j].Serial })
	return out
}

// setNvmeHealth intenta leer el Health Log NVMe en este orden:
//  1. IOCTL estándar Windows (falla en Intel RST/VMD con "Incorrect function")
//  2. Intel RST miniport pass-through (IOCTL_SCSI_MINIPORT, firma "NvmeMini")
//
// Devuelve true si se obtuvo información (incluso si el motivo fue acceso denegado).
// Devuelve false solo cuando ningún método IOCTL funciona y se debe usar MSFT como fallback.
func setNvmeHealth(dh *report.DiskHealth, deviceNum, serial string) bool {
	// Método 1: IOCTL estándar Windows.
	nl, err := readNvmeHealthLogStd(deviceNum)
	if err == nil {
		fillNvmeData(dh, nl, "nvme_health_log")
		return true
	}
	if isAccessDenied(err) {
		dh.TemperatureC = report.MeasuredValueStatus("inaccessible")
		dh.WearPct = report.MeasuredValueStatus("inaccessible")
		return true
	}

	// Método 2: Intel RST/VMD miniport.
	log.Printf("aviso daily: NVMe IOCTL estándar (disco %s): %v; intentando Intel RST", serial, err)
	nl, err = readNvmeHealthLogIntelRST(deviceNum)
	if err == nil {
		fillNvmeData(dh, nl, "nvme_intel_rst")
		return true
	}
	if isAccessDenied(err) {
		dh.TemperatureC = report.MeasuredValueStatus("inaccessible")
		dh.WearPct = report.MeasuredValueStatus("inaccessible")
		return true
	}

	log.Printf("aviso daily: NVMe Intel RST (disco %s): %v; usando MSFT", serial, err)
	return false // señal para usar MSFT fallback
}

// fillNvmeData rellena dh con los valores del log NVMe y registra la fuente.
func fillNvmeData(dh *report.DiskHealth, nl *nvmeHealthLog, source string) {
	dh.TemperatureC            = report.MeasuredValueOK(nl.TemperatureC)
	dh.WearPct                 = report.MeasuredValueOK(nl.PercentageUsed)
	dh.PowerOnHours            = report.MeasuredValueOKPtr(int(nl.PowerOnHours))
	dh.PowerCycles             = report.MeasuredValueOKPtr(int(nl.PowerCycles))
	dh.AvailableSpare          = report.MeasuredValueOKPtr(nl.AvailableSpare)
	dh.AvailableSpareThreshold = report.MeasuredValueOKPtr(nl.AvailableSpareThreshold)
	dh.CriticalWarning         = report.MeasuredValueOKPtr(int(nl.CriticalWarning))
	dh.UnsafeShutdowns         = report.MeasuredValueOKPtr(int(nl.UnsafeShutdowns))
	dh.MediaErrors             = report.MeasuredValueOKPtr(int(nl.MediaErrors))
	dh.DataUnitsReadGB         = report.MeasuredValueOKPtr(int(nl.DataUnitsReadGB))
	dh.DataUnitsWrittenGB      = report.MeasuredValueOKPtr(int(nl.DataUnitsWrittenGB))
	dh.SmartSource             = source
}

// setMSFTCounters rellena dh con datos de MSFT_StorageReliabilityCounter (ASSOCIATORS OF).
// nvmeFallback indica que el disco es NVMe pero los IOCTLs directos han fallado:
// en ese caso la temperatura de MSFT es conocida como no fiable (p.ej. Intel RST).
func setMSFTCounters(dh *report.DiskHealth, objectId, serial string, nvmeFallback bool) {
	q := fmt.Sprintf(
		`ASSOCIATORS OF {MSFT_PhysicalDisk.ObjectId="%s"} WHERE ResultClass=MSFT_StorageReliabilityCounter`,
		wqlEscape(objectId),
	)
	var counters []msftReliabilityCounter
	if err := wmi.QueryNamespace(q, &counters, `ROOT\Microsoft\Windows\Storage`); err != nil {
		log.Printf("aviso daily: StorageReliabilityCounter (disco %s): %v", serial, err)
		dh.TemperatureC = report.MeasuredValueStatus("inaccessible")
		dh.WearPct = report.MeasuredValueStatus("inaccessible")
		return
	}
	if len(counters) == 0 {
		return // "absent" legítimo: WMI no devolvió filas
	}
	rc := counters[0]
	if rc.Temperature == 0 {
		// Sin contadores SMART reales (p.ej. USB, RAID sin soporte).
		dh.TemperatureC = report.MeasuredValueStatus("not_supported")
		dh.WearPct = report.MeasuredValueStatus("not_supported")
		return
	}

	if nvmeFallback {
		// Temperatura de MSFT no fiable para NVMe con Intel RST/VMD.
		// (Verificado: MSFT devuelve 60 °C cuando la temperatura real es 28 °C.)
		dh.TemperatureC = report.MeasuredValueStatus("not_supported")
		dh.SmartSource = "msft_nvme_fallback"
	} else {
		dh.TemperatureC = report.MeasuredValueOK(int(rc.Temperature))
		dh.SmartSource = "msft_reliability"
	}

	// Regla de calidad: Wear=0 solo es fiable si PowerOnHours confirma actividad real.
	if rc.Wear == 0 && rc.PowerOnHours == 0 {
		dh.WearPct = report.MeasuredValueStatus("not_supported")
	} else {
		dh.WearPct = report.MeasuredValueOK(int(rc.Wear))
	}
	if rc.PowerOnHours > 0 {
		dh.PowerOnHours = report.MeasuredValueOKPtr(int(rc.PowerOnHours))
	}
}

// busTypeName convierte el BusType de MSFT_PhysicalDisk a etiqueta de texto.
func busTypeName(bt uint16) string {
	switch bt {
	case 7:
		return "sata"
	case 15:
		return "usb"
	case 17:
		return "nvme"
	case 8:
		return "raid"
	case 11:
		return "sas"
	default:
		return ""
	}
}

// fillATAData rellena dh con los campos SMART ATA y el modelo/fuente.
func fillATAData(dh *report.DiskHealth, f ataSmartFields, model, source string) {
	dh.Model = model
	dh.SmartSource = source
	if f.Temperature != nil {
		dh.TemperatureC = *f.Temperature
	} else {
		dh.TemperatureC = report.MeasuredValueStatus("absent")
	}
	// WearPct: para ATA usamos HealthPct (% restante → desgaste = 100-HealthPct)
	if f.HealthPct != nil && f.HealthPct.Value != nil {
		dh.WearPct = report.MeasuredValueOK(100 - *f.HealthPct.Value)
		dh.HealthPct = f.HealthPct
	} else {
		dh.WearPct = report.MeasuredValueStatus("not_supported")
	}
	dh.PowerOnHours   = f.PowerOnHours
	dh.PowerCycles    = f.PowerCycles
	dh.DataUnitsWrittenGB = f.DataWrittenGB
	dh.DataUnitsReadGB    = f.DataReadGB
	dh.ReallocatedSectors   = f.ReallocatedSectors
	dh.ReallocatedEvents    = f.ReallocatedEvents
	dh.PendingSectors       = f.PendingSectors
	dh.UncorrectableSectors = f.UncorrectableSectors
	dh.CRCErrors            = f.CRCErrors
	dh.AtaAttributes        = f.Attributes
	if f.PredictFailure {
		dh.PredictFailure    = true
		dh.PredictFailureAttr = f.PredictFailureAttr
	}
}

// wqlEscape escapa barras y comillas dobles en un literal de cadena WQL.
func wqlEscape(s string) string {
	s = strings.ReplaceAll(s, `\`, `\\`)
	s = strings.ReplaceAll(s, `"`, `\"`)
	return s
}

// --- Windows Update via COM (IUpdateSearcher.QueryHistory) ---

func collectWindowsUpdate() report.WindowsUpdate {
	// Intentamos la API COM primero; si falla, Win32_QuickFixEngineering como fallback.
	wu, err := windowsUpdateViaCOM()
	if err != nil {
		log.Printf("aviso daily: Windows Update COM: %v; usando Win32_QuickFixEngineering", err)
		return windowsUpdateViaQFE()
	}
	return wu
}

func windowsUpdateViaCOM() (report.WindowsUpdate, error) {
	// IUpdateSearcher es un objeto STA; usar ApartmentThreaded.
	hr := ole.CoInitializeEx(0, ole.COINIT_APARTMENTTHREADED)
	if hr != nil {
		oleErr, ok := hr.(*ole.OleError)
		if !ok || (oleErr.Code() != 0x80010106 && oleErr.Code() != 1) {
			// 0x80010106 = ya inicializado en este hilo; 1 = S_FALSE (ya inicializado)
			return report.WindowsUpdate{}, fmt.Errorf("CoInitializeEx: %w", hr)
		}
	}
	defer ole.CoUninitialize()

	unknown, err := oleutil.CreateObject("Microsoft.Update.Session")
	if err != nil {
		return report.WindowsUpdate{}, fmt.Errorf("crear Microsoft.Update.Session: %w", err)
	}
	defer unknown.Release()

	session, err := unknown.QueryInterface(ole.IID_IDispatch)
	if err != nil {
		return report.WindowsUpdate{}, fmt.Errorf("QueryInterface IDispatch: %w", err)
	}
	defer session.Release()

	searcherV, err := oleutil.CallMethod(session, "CreateUpdateSearcher")
	if err != nil {
		return report.WindowsUpdate{}, fmt.Errorf("CreateUpdateSearcher: %w", err)
	}
	searcher := searcherV.ToIDispatch()
	defer searcher.Release()

	// QueryHistory(startIndex=0, count=50): primeros 50 registros del historial.
	histV, err := oleutil.CallMethod(searcher, "QueryHistory", int32(0), int32(50))
	if err != nil {
		return report.WindowsUpdate{}, fmt.Errorf("QueryHistory: %w", err)
	}
	hist := histV.ToIDispatch()
	defer hist.Release()

	countV, err := oleutil.GetProperty(hist, "Count")
	if err != nil {
		return report.WindowsUpdate{}, fmt.Errorf("Count: %w", err)
	}
	count := int(countV.Val)
	if count == 0 {
		return report.WindowsUpdate{}, nil
	}

	var latest time.Time
	var latestKB string

	for i := 0; i < count; i++ {
		itemV, err := oleutil.CallMethod(hist, "Item", int32(i))
		if err != nil {
			continue
		}
		item := itemV.ToIDispatch()

		// ResultCode: 2 = Succeeded, 3 = SucceededWithErrors
		rcV, err := oleutil.GetProperty(item, "ResultCode")
		if err != nil {
			item.Release()
			continue
		}
		if rc := int(rcV.Val); rc != 2 && rc != 3 {
			item.Release()
			continue
		}

		dateV, err := oleutil.GetProperty(item, "Date")
		if err != nil {
			item.Release()
			continue
		}
		titleV, _ := oleutil.GetProperty(item, "Title")

		// Date puede llegar como VT_DATE (float64 OLE) o VT_BSTR (cadena ISO).
		var t2 time.Time
		switch dateV.VT {
		case ole.VT_DATE:
			oleDate := *(*float64)(unsafe.Pointer(&dateV.Val))
			t2 = oleDate2Time(oleDate)
		case ole.VT_BSTR:
			s := dateV.ToString()
			for _, layout := range []string{
				time.RFC3339, "2006-01-02T15:04:05", "2006-01-02",
			} {
				if tt, err := time.Parse(layout, s); err == nil {
					t2 = tt
					break
				}
			}
		default:
			if i == 0 {
				log.Printf("aviso daily: WU COM Date VT inesperado: %d (val=%v)",
					dateV.VT, dateV.Val)
			}
		}
		if !t2.IsZero() && t2.After(latest) {
			latest = t2
			latestKB = extractKB(titleV.ToString())
		}

		item.Release()
	}

	if latest.IsZero() {
		return report.WindowsUpdate{}, fmt.Errorf("historial COM no devolvió actualizaciones correctas (count=%d)", count)
	}
	return report.WindowsUpdate{
		LastInstalledAt: latest.UTC().Format(time.RFC3339),
		LastKB:          latestKB,
	}, nil
}

// oleDate2Time convierte un OLE DATE (float64) a time.Time.
// OLE DATE = días desde 30/12/1899 00:00:00.
func oleDate2Time(oleDate float64) time.Time {
	const oleEpoch = -2209161600 // Unix timestamp de 30/12/1899
	days := int64(oleDate)
	frac := oleDate - float64(days)
	secs := int64(frac * 86400)
	total := oleEpoch + days*86400 + secs
	return time.Unix(total, 0)
}

func extractKB(title string) string {
	// Extrae "KB1234567" del título de la actualización
	for i := 0; i < len(title)-2; i++ {
		if title[i] == 'K' && title[i+1] == 'B' {
			j := i + 2
			for j < len(title) && title[j] >= '0' && title[j] <= '9' {
				j++
			}
			if j > i+2 {
				return title[i:j]
			}
		}
	}
	return ""
}

// --- Fallback: Win32_QuickFixEngineering ---

type win32QFE struct {
	HotFixID    string
	InstalledOn string
}

func windowsUpdateViaQFE() report.WindowsUpdate {
	var qfes []win32QFE
	if err := wmi.Query("SELECT HotFixID, InstalledOn FROM Win32_QuickFixEngineering", &qfes); err != nil {
		log.Printf("aviso daily: Win32_QuickFixEngineering: %v", err)
		return report.WindowsUpdate{}
	}

	var latest time.Time
	var latestKB string

	for _, q := range qfes {
		// InstalledOn tiene formato "M/D/YYYY" o vacío
		t := parseQFEDate(q.InstalledOn)
		if t.After(latest) {
			latest = t
			latestKB = q.HotFixID
		}
	}

	if latest.IsZero() {
		return report.WindowsUpdate{}
	}
	return report.WindowsUpdate{
		LastInstalledAt: latest.UTC().Format(time.RFC3339),
		LastKB:          latestKB,
	}
}

func parseQFEDate(s string) time.Time {
	s = strings.TrimSpace(s)
	if s == "" {
		return time.Time{}
	}

	// Formatos con separador conocido.
	for _, layout := range []string{
		"1/2/2006", "1/2/2006 15:04:05", // americano M/D/YYYY
		"2/1/2006", "2/1/2006 15:04:05", // europeo D/M/YYYY
		"2006-01-02",                     // ISO
	} {
		if t, err := time.Parse(layout, s); err == nil {
			return t
		}
	}

	// Formato genérico con separadores / o - : intentamos detectar si es
	// D/M/YYYY o M/D/YYYY comprobando si el primer número > 12 (solo puede ser día).
	parts := strings.FieldsFunc(s, func(r rune) bool { return r == '/' || r == '-' })
	if len(parts) == 3 {
		p0, _ := strconv.Atoi(parts[0])
		p1, _ := strconv.Atoi(parts[1])
		year, _ := strconv.Atoi(parts[2])
		if year < 100 {
			year += 2000
		}
		// Si el primer campo > 12, es el día (formato europeo D/M/YYYY).
		// Si el segundo campo > 12, es el día (formato americano M/D/YYYY).
		day, month := p0, p1
		if p0 <= 12 && p1 <= 12 {
			// Ambiguo: asumimos europeo (D/M) para localización en español.
			day, month = p0, p1
		} else if p0 > 12 {
			day, month = p0, p1
		} else {
			day, month = p1, p0
		}
		if month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 2000 {
			return time.Date(year, time.Month(month), day, 0, 0, 0, 0, time.UTC)
		}
	}

	return time.Time{}
}
