//go:build windows

package collector

import (
	"errors"
	"fmt"
	"log"
	"strings"
	"unsafe"

	"github.com/enigma1980/vylax/agent/report"
	"github.com/yusufpapurcu/wmi"
	"golang.org/x/sys/windows"
)

// Referencias: ejemplo de Microsoft "Enumerating Battery Devices",
// distatus/battery (battery_windows.go) y Chromium battery_level_provider_win.cc.

const (
	// CTL_CODE(FILE_DEVICE_BATTERY=0x29, fn, METHOD_BUFFERED, FILE_READ_ACCESS)
	ioctlBatteryQueryTag         uint32 = 0x00294040 // fn 0x10
	ioctlBatteryQueryInformation uint32 = 0x00294044 // fn 0x11
	ioctlBatteryQueryStatus      uint32 = 0x0029404C // fn 0x13

	// BATTERY_QUERY_INFORMATION_LEVEL (batclass.h)
	levelBatteryInformation     uint32 = 0
	levelBatteryDeviceName      uint32 = 4
	levelBatteryManufactureDate uint32 = 5
	levelBatteryManufactureName uint32 = 6
	levelBatteryUniqueID        uint32 = 7
	levelBatterySerialNumber    uint32 = 8

	// BATTERY_INFORMATION.Capabilities
	batteryCapacityRelative uint32 = 0x40000000
	batterySystemBattery    uint32 = 0x80000000

	guidDevclassBattery         = "{72631e54-78a4-11d0-bcf7-00aa00b7b32a}"
	digcfPresent         uint32 = 0x00000002
	digcfDeviceInterface uint32 = 0x00000010
	maxBatteryInterfaces        = 8
)

type batteryQueryInformation struct {
	BatteryTag       uint32
	InformationLevel uint32
	AtRate           int32
}

type batteryInformationStruct struct {
	Capabilities        uint32
	Technology          byte
	Reserved            [3]byte
	Chemistry           [4]byte
	DesignedCapacity    uint32
	FullChargedCapacity uint32
	DefaultAlert1       uint32
	DefaultAlert2       uint32
	CriticalBias        uint32
	CycleCount          uint32
}

type batteryManufactureDate struct {
	Day   byte
	Month byte
	Year  uint16
}

type batteryWaitStatus struct {
	BatteryTag   uint32
	Timeout      uint32
	PowerState   uint32
	LowCapacity  uint32
	HighCapacity uint32
}

type batteryStatus struct {
	PowerState uint32
	Capacity   uint32
	Voltage    uint32 // mV
	Rate       int32
}

type spDeviceInterfaceData struct {
	CbSize             uint32
	InterfaceClassGuid windows.GUID
	Flags              uint32
	Reserved           uintptr
}

var (
	dllSetupAPI = windows.NewLazySystemDLL("setupapi.dll")
	// Con sufijo W: reciben o devuelven cadenas.
	procSetupDiGetClassDevsW             = dllSetupAPI.NewProc("SetupDiGetClassDevsW")
	procSetupDiGetDeviceInterfaceDetailW = dllSetupAPI.NewProc("SetupDiGetDeviceInterfaceDetailW")
	// Sin sufijo: no tienen variantes A/W.
	procSetupDiEnumDeviceInterfaces  = dllSetupAPI.NewProc("SetupDiEnumDeviceInterfaces")
	procSetupDiDestroyDeviceInfoList = dllSetupAPI.NewProc("SetupDiDestroyDeviceInfoList")
)

// ─── Colección principal ──────────────────────────────────────────────────────

func collectBatteries() report.BatteryCollection {
	paths, err := enumBatteryDevicePaths()
	if err != nil {
		log.Printf("aviso battery: SetupAPI: %v; usando WMI", err)
		return collectBatteriesWMI()
	}
	if len(paths) == 0 {
		return report.BatteryCollection{Status: "absent"}
	}

	var items []report.BatteryInfo
	failures := 0
	for _, path := range paths {
		bi, err := readBatteryIOCTL(path)
		if err != nil {
			failures++
			log.Printf("aviso battery: IOCTL %s: %v", path, err)
			continue
		}
		if bi != nil {
			items = append(items, *bi)
		}
	}

	if len(items) == 0 {
		if failures > 0 {
			log.Printf("aviso battery: lectura nativa fallida en %d interfaz(es); usando WMI", failures)
			return collectBatteriesWMI()
		}
		return report.BatteryCollection{Status: "absent"}
	}
	if failures > 0 {
		log.Printf("aviso battery: %d interfaz(es) sin leer; se envían %d batería(s)", failures, len(items))
	}
	return report.BatteryCollection{Status: "ok", Items: items}
}

// enumBatteryDevicePaths enumera GUID_DEVCLASS_BATTERY y devuelve cada DevicePath.
func enumBatteryDevicePaths() ([]string, error) {
	for _, p := range []*windows.LazyProc{
		procSetupDiGetClassDevsW, procSetupDiEnumDeviceInterfaces,
		procSetupDiGetDeviceInterfaceDetailW, procSetupDiDestroyDeviceInfoList,
	} {
		if err := p.Find(); err != nil {
			return nil, fmt.Errorf("setupapi.dll: %w", err)
		}
	}

	guid, err := windows.GUIDFromString(guidDevclassBattery)
	if err != nil {
		return nil, fmt.Errorf("GUID batería: %w", err)
	}

	hdev, _, e := procSetupDiGetClassDevsW.Call(uintptr(unsafe.Pointer(&guid)), 0, 0,
		uintptr(digcfPresent|digcfDeviceInterface))
	if hdev == uintptr(windows.InvalidHandle) {
		return nil, fmt.Errorf("SetupDiGetClassDevsW: %w", e)
	}
	defer procSetupDiDestroyDeviceInfoList.Call(hdev) //nolint:errcheck

	var paths []string
	for idx := 0; idx < maxBatteryInterfaces; idx++ {
		var did spDeviceInterfaceData
		did.CbSize = uint32(unsafe.Sizeof(did))
		r, _, e := procSetupDiEnumDeviceInterfaces.Call(hdev, 0,
			uintptr(unsafe.Pointer(&guid)), uintptr(idx), uintptr(unsafe.Pointer(&did)))
		if r == 0 {
			if errors.Is(e, windows.ERROR_NO_MORE_ITEMS) {
				break
			}
			return paths, fmt.Errorf("SetupDiEnumDeviceInterfaces[%d]: %w", idx, e)
		}

		// Primera llamada: tamaño necesario (falla con ERROR_INSUFFICIENT_BUFFER).
		var required uint32
		r, _, e = procSetupDiGetDeviceInterfaceDetailW.Call(hdev,
			uintptr(unsafe.Pointer(&did)), 0, 0, uintptr(unsafe.Pointer(&required)), 0)
		if (r == 0 && !errors.Is(e, windows.ERROR_INSUFFICIENT_BUFFER)) || required < 6 {
			log.Printf("aviso battery: tamaño de DevicePath[%d]: %v", idx, e)
			continue
		}

		// Segunda llamada: cbSize = sizeof(SP_DEVICE_INTERFACE_DETAIL_DATA_W)
		// = 8 en 64 bits, 6 en 32 bits; DevicePath empieza en el byte 4.
		buf := make([]uint16, (required+1)/2)
		*(*uint32)(unsafe.Pointer(&buf[0])) = detailCbSize()
		r, _, e = procSetupDiGetDeviceInterfaceDetailW.Call(hdev,
			uintptr(unsafe.Pointer(&did)), uintptr(unsafe.Pointer(&buf[0])),
			uintptr(required), 0, 0)
		if r == 0 {
			log.Printf("aviso battery: DevicePath[%d]: %v", idx, e)
			continue
		}
		if p := devicePathFromDetail(buf); p != "" {
			paths = append(paths, p)
		}
	}
	return paths, nil
}

func detailCbSize() uint32 {
	if unsafe.Sizeof(uintptr(0)) == 8 {
		return 8
	}
	return 6
}

// readBatteryIOCTL lee una batería. Devuelve (nil, nil) si la interfaz no tiene
// batería o no es batería del sistema (p.ej. un SAI).
func readBatteryIOCTL(path string) (*report.BatteryInfo, error) {
	p16, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return nil, err
	}
	// Solo lectura: los IOCTL de consulta requieren FILE_READ_ACCESS.
	h, err := windows.CreateFile(p16, windows.GENERIC_READ,
		windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE, nil,
		windows.OPEN_EXISTING, windows.FILE_ATTRIBUTE_NORMAL, 0)
	if err != nil {
		return nil, fmt.Errorf("CreateFile: %w", err)
	}
	defer windows.CloseHandle(h) //nolint:errcheck

	tag, err := batteryQueryTag(h)
	if errors.Is(err, windows.ERROR_FILE_NOT_FOUND) || (err == nil && tag == 0) {
		return nil, nil // interfaz sin batería insertada
	}
	if err != nil {
		return nil, fmt.Errorf("IOCTL_BATTERY_QUERY_TAG: %w", err)
	}

	var info batteryInformationStruct
	if err := batteryQueryInfo(h, tag, levelBatteryInformation,
		unsafe.Pointer(&info), uint32(unsafe.Sizeof(info))); err != nil {
		return nil, fmt.Errorf("BatteryInformation: %w", err)
	}
	if info.Capabilities&batterySystemBattery == 0 {
		log.Printf("info battery: %s no es batería del sistema (Capabilities=0x%08X); omitida", path, info.Capabilities)
		return nil, nil
	}
	relative := info.Capabilities&batteryCapacityRelative != 0
	if relative {
		log.Printf("info battery: %s informa capacidades relativas, no mWh", path)
	}

	bi := report.BatteryInfo{
		Source:                "ioctl_battery",
		Chemistry:             chemistryString(info.Chemistry),
		DesignCapacityMwh:     capacityValue(info.DesignedCapacity, relative),
		FullChargeCapacityMwh: capacityValue(info.FullChargedCapacity, relative),
		CycleCount:            cycleCountDecision(info.CycleCount, info.DesignedCapacity, info.FullChargedCapacity),
	}

	bi.Name, _ = batteryQueryString(h, tag, levelBatteryDeviceName)
	bi.Manufacturer, _ = batteryQueryString(h, tag, levelBatteryManufactureName)
	if s, _ := batteryQueryString(h, tag, levelBatterySerialNumber); !isGenericSerial(s) {
		bi.Serial = s
	}
	if s, _ := batteryQueryString(h, tag, levelBatteryUniqueID); !isGenericSerial(s) {
		bi.UniqueID = s
	}
	bi.IdentitySource = batteryIdentitySource(bi.Serial, bi.UniqueID, bi.Name, bi.Manufacturer)

	var md batteryManufactureDate
	if err := batteryQueryInfo(h, tag, levelBatteryManufactureDate,
		unsafe.Pointer(&md), uint32(unsafe.Sizeof(md))); err != nil {
		bi.ManufactureDate = report.MeasuredTextStatus(statusFromErr(err))
	} else {
		bi.ManufactureDate = manufactureDate(md.Day, md.Month, md.Year)
	}

	var st batteryStatus
	ws := batteryWaitStatus{BatteryTag: tag}
	var n uint32
	if err := windows.DeviceIoControl(h, ioctlBatteryQueryStatus,
		(*byte)(unsafe.Pointer(&ws)), uint32(unsafe.Sizeof(ws)),
		(*byte)(unsafe.Pointer(&st)), uint32(unsafe.Sizeof(st)), &n, nil); err != nil {
		bi.ChargingStatus = "unknown"
		bi.VoltageNowMv = report.MeasuredValueStatus(statusFromErr(err))
	} else {
		bi.ChargingStatus = chargingStatus(st.PowerState)
		bi.VoltageNowMv = voltageValue(st.Voltage)
	}
	return &bi, nil
}

func batteryQueryTag(h windows.Handle) (uint32, error) {
	var wait, tag, n uint32
	err := windows.DeviceIoControl(h, ioctlBatteryQueryTag,
		(*byte)(unsafe.Pointer(&wait)), 4, (*byte)(unsafe.Pointer(&tag)), 4, &n, nil)
	return tag, err
}

func batteryQueryInfo(h windows.Handle, tag, level uint32, out unsafe.Pointer, outSize uint32) error {
	q := batteryQueryInformation{BatteryTag: tag, InformationLevel: level}
	var n uint32
	return windows.DeviceIoControl(h, ioctlBatteryQueryInformation,
		(*byte)(unsafe.Pointer(&q)), uint32(unsafe.Sizeof(q)),
		(*byte)(out), outSize, &n, nil)
}

func batteryQueryString(h windows.Handle, tag, level uint32) (string, error) {
	var buf [256]uint16
	if err := batteryQueryInfo(h, tag, level, unsafe.Pointer(&buf[0]), uint32(unsafe.Sizeof(buf))); err != nil {
		return "", err
	}
	return strings.TrimSpace(windows.UTF16ToString(buf[:])), nil
}

// statusFromErr: falta de permisos → inaccessible; nivel no implementado por
// el driver → not_supported; cualquier otro error → inaccessible.
func statusFromErr(err error) string {
	switch {
	case errors.Is(err, windows.ERROR_ACCESS_DENIED):
		return "inaccessible"
	case errors.Is(err, windows.ERROR_INVALID_FUNCTION),
		errors.Is(err, windows.ERROR_NOT_SUPPORTED),
		errors.Is(err, windows.ERROR_INVALID_PARAMETER):
		return "not_supported"
	default:
		return "inaccessible"
	}
}

// ─── Alternativa WMI ROOT\WMI ────────────────────────────────────────────────

type wmiBatteryStaticData struct {
	InstanceName     string
	UniqueID         string
	ManufactureName  string
	ManufactureDate  string
	DeviceName       string
	SerialNumber     string
	DesignedCapacity uint32
	Chemistry        uint32
	Capabilities     uint32
}

type wmiBatteryFullCharge struct {
	InstanceName        string
	FullChargedCapacity uint32
}

type wmiBatteryCycleCount struct {
	InstanceName string
	CycleCount   uint32
}

type wmiBatteryStatus struct {
	InstanceName string
	PowerState   uint32
	Voltage      uint32
}

func collectBatteriesWMI() report.BatteryCollection {
	var statics []wmiBatteryStaticData
	if err := wmi.QueryNamespace(
		"SELECT InstanceName, UniqueID, ManufactureName, ManufactureDate, DeviceName, SerialNumber, DesignedCapacity, Chemistry, Capabilities FROM BatteryStaticData",
		&statics, `ROOT\WMI`); err != nil {
		log.Printf("aviso battery: WMI BatteryStaticData: %v", err)
		return report.BatteryCollection{Status: "inaccessible"}
	}
	if len(statics) == 0 {
		return report.BatteryCollection{Status: "absent"}
	}

	fullMap := map[string]uint32{}
	var fulls []wmiBatteryFullCharge
	if err := wmi.QueryNamespace("SELECT InstanceName, FullChargedCapacity FROM BatteryFullChargedCapacity",
		&fulls, `ROOT\WMI`); err != nil {
		log.Printf("aviso battery: WMI BatteryFullChargedCapacity: %v", err)
	}
	for _, f := range fulls {
		fullMap[f.InstanceName] = f.FullChargedCapacity
	}

	cycleMap := map[string]uint32{}
	var cycles []wmiBatteryCycleCount
	cycleErr := wmi.QueryNamespace("SELECT InstanceName, CycleCount FROM BatteryCycleCount",
		&cycles, `ROOT\WMI`)
	for _, c := range cycles {
		cycleMap[c.InstanceName] = c.CycleCount
	}

	statusMap := map[string]wmiBatteryStatus{}
	var statuses []wmiBatteryStatus
	statusErr := wmi.QueryNamespace("SELECT InstanceName, PowerState, Voltage FROM BatteryStatus",
		&statuses, `ROOT\WMI`)
	for _, s := range statuses {
		statusMap[s.InstanceName] = s
	}

	items := make([]report.BatteryInfo, 0, len(statics))
	for _, s := range statics {
		relative := s.Capabilities&batteryCapacityRelative != 0
		bi := report.BatteryInfo{
			Name:              strings.TrimSpace(s.DeviceName),
			Manufacturer:      strings.TrimSpace(s.ManufactureName),
			Chemistry:         chemistryString(chemistryFromUint32(s.Chemistry)),
			ManufactureDate:   parseCIMDate(s.ManufactureDate),
			DesignCapacityMwh: capacityValue(s.DesignedCapacity, relative),
			Source:            "wmi_root_wmi",
		}
		if !isGenericSerial(s.SerialNumber) {
			bi.Serial = strings.TrimSpace(s.SerialNumber)
		}
		if !isGenericSerial(s.UniqueID) {
			bi.UniqueID = strings.TrimSpace(s.UniqueID)
		}
		bi.IdentitySource = batteryIdentitySource(bi.Serial, bi.UniqueID, bi.Name, bi.Manufacturer)

		full, ok := fullMap[s.InstanceName]
		if ok {
			bi.FullChargeCapacityMwh = capacityValue(full, relative)
		} else {
			bi.FullChargeCapacityMwh = report.MeasuredValueStatus("not_supported")
		}

		if c, ok := cycleMap[s.InstanceName]; cycleErr == nil && ok {
			bi.CycleCount = cycleCountDecision(c, s.DesignedCapacity, full)
		} else {
			bi.CycleCount = report.MeasuredValueStatus("not_supported")
		}

		if st, ok := statusMap[s.InstanceName]; ok {
			bi.ChargingStatus = chargingStatus(st.PowerState)
			bi.VoltageNowMv = voltageValue(st.Voltage)
		} else {
			if statusErr != nil {
				log.Printf("aviso battery: WMI BatteryStatus: %v", statusErr)
			}
			bi.ChargingStatus = "unknown"
			bi.VoltageNowMv = report.MeasuredValueStatus("inaccessible")
		}
		items = append(items, bi)
	}
	return report.BatteryCollection{Status: "ok", Items: items}
}
