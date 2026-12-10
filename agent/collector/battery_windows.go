//go:build windows

package collector

import (
	"fmt"
	"log"
	"strings"
	"unsafe"

	"github.com/enigma1980/vylax/agent/report"
	"github.com/yusufpapurcu/wmi"
	"golang.org/x/sys/windows"
)

// ─── Constantes IOCTL batería ─────────────────────────────────────────────────

const (
	// FILE_DEVICE_BATTERY = 0x00000029
	// IOCTL_BATTERY_QUERY_TAG             = CTL_CODE(0x29, 0x10, METHOD_BUFFERED, FILE_READ_ACCESS)
	// IOCTL_BATTERY_QUERY_INFORMATION     = CTL_CODE(0x29, 0x11, METHOD_BUFFERED, FILE_READ_ACCESS)
	// IOCTL_BATTERY_QUERY_STATUS          = CTL_CODE(0x29, 0x13, METHOD_BUFFERED, FILE_READ_ACCESS)
	ioctlBatteryQueryTag         uint32 = 0x00294040
	ioctlBatteryQueryInformation uint32 = 0x00294044
	ioctlBatteryQueryStatus      uint32 = 0x0029404C

	// BatteryInformationLevel values
	batteryInformation        uint32 = 0
	batteryManufactureName    uint32 = 1 // nolint: misspelling es el nombre real de la constante Windows
	batteryDeviceName         uint32 = 2
	batteryManufactureDate    uint32 = 3
	batterySerialNumber       uint32 = 4
	batteryTemperature        uint32 = 5
	batteryEstimatedTime      uint32 = 6
	batteryUniqueID           uint32 = 7
	batteryManufacturerDate   uint32 = 8

	// GUID_DEVCLASS_BATTERY
	guidBatteryClass = "{72631e54-78a4-11d0-bcf7-00aa00b7b32a}"

	// DIGCF_PRESENT | DIGCF_DEVICEINTERFACE
	digcfPresent         uint32 = 0x00000002
	digcfDeviceInterface uint32 = 0x00000010

)

// ─── Structs IOCTL ────────────────────────────────────────────────────────────

// BATTERY_QUERY_INFORMATION
type batteryQueryInformation struct {
	BatteryTag      uint32
	InformationLevel uint32
	AtRate          int32
}

// BATTERY_INFORMATION
type batteryInformationStruct struct {
	Capabilities       uint32
	Technology         byte
	Reserved           [3]byte
	Chemistry          [4]byte
	DesignedCapacity   uint32 // mWh
	FullChargedCapacity uint32 // mWh
	DefaultAlert1      uint32
	DefaultAlert2      uint32
	CriticalBias       uint32
	CycleCount         uint32
}

// BATTERY_STATUS
type batteryStatus struct {
	PowerState uint32
	Capacity   uint32
	Voltage    uint32 // mV (BATTERY_UNKNOWN_VOLTAGE = 0xFFFFFFFF)
	Rate       int32
}

// BATTERY_WAIT_STATUS
type batteryWaitStatus struct {
	BatteryTag uint32
	Timeout    uint32
	PowerState uint32
	LowCapacity uint32
	HighCapacity uint32
}

// ─── Helpers de SetupAPI ──────────────────────────────────────────────────────

var (
	dllSetupAPI = windows.NewLazySystemDLL("setupapi.dll")
	// SetupDiGetClassDevsW: tiene variante W (segundo parámetro PCWSTR).
	procSetupDiGetClassDevsW = dllSetupAPI.NewProc("SetupDiGetClassDevsW")
	// SetupDiEnumDeviceInterfaces: sin sufijo W (no recibe cadenas).
	procSetupDiEnumDeviceInterfaces = dllSetupAPI.NewProc("SetupDiEnumDeviceInterfaces")
	// SetupDiGetDeviceInterfaceDetailW: tiene variante W (rellena ruta WCHAR).
	procSetupDiGetDeviceInterfaceDetailW = dllSetupAPI.NewProc("SetupDiGetDeviceInterfaceDetailW")
	// SetupDiDestroyDeviceInfoList: sin sufijo W (no recibe cadenas).
	procSetupDiDestroyDeviceInfoList = dllSetupAPI.NewProc("SetupDiDestroyDeviceInfoList")
)

// SP_DEVICE_INTERFACE_DATA
type spDeviceInterfaceData struct {
	CbSize        uint32
	InterfaceClassGuid windows.GUID
	Flags         uint32
	Reserved      uintptr
}

// SP_DEVICE_INTERFACE_DETAIL_DATA_W (tamaño variable; usamos buffer fijo)
// cbSize en 64 bits = 8 bytes; en 32 bits = 6 bytes.
// En Go en Windows/amd64, cbSize = 8.
const spDetailHdrSize = 8
const spDetailBufSize = 512 // suficiente para cualquier ruta de dispositivo

type spDeviceInterfaceDetailBuf struct {
	CbSize uint32
	_      uint32 // alineación a 8 bytes en 64 bits
	DevicePath [spDetailBufSize / 2]uint16
}

// ─── Colección principal ──────────────────────────────────────────────────────

func collectBatteries() report.BatteryCollection {
	paths, err := enumBatteryDevicePaths()
	if err != nil {
		log.Printf("aviso battery: enumerar dispositivos: %v; intentando WMI", err)
		return collectBatteriesWMI()
	}
	if len(paths) == 0 {
		return report.BatteryCollection{Status: "absent"}
	}

	items := make([]report.BatteryInfo, 0, len(paths))
	for i, path := range paths {
		bi, err := readBatteryIOCTL(path, i)
		if err != nil {
			log.Printf("aviso battery: IOCTL batería %d (%s): %v", i, path, err)
			// Intento WMI campo a campo para esta batería queda en manos de
			// collectBatteriesWMI() si todos fallan; aquí añadimos entrada parcial.
			items = append(items, report.BatteryInfo{
				Name:                  fmt.Sprintf("Battery%d", i),
				DesignCapacityMwh:     report.MeasuredValueStatus("inaccessible"),
				FullChargeCapacityMwh: report.MeasuredValueStatus("inaccessible"),
				CycleCount:            report.MeasuredValueStatus("inaccessible"),
				VoltageNowMv:          report.MeasuredValueStatus("inaccessible"),
				ChargingStatus:        "unknown",
				Source:                "inaccessible",
			})
			continue
		}
		items = append(items, *bi)
	}

	// Si todas las baterías están inaccessible, intentar WMI como fallback total.
	allInaccessible := true
	for _, it := range items {
		if it.Source != "inaccessible" {
			allInaccessible = false
			break
		}
	}
	if allInaccessible {
		log.Printf("aviso battery: todos los IOCTLs fallaron; usando WMI completo")
		return collectBatteriesWMI()
	}

	return report.BatteryCollection{Status: "ok", Items: items}
}

// enumBatteryDevicePaths devuelve las rutas \\.\Battery0, \\.\Battery1, etc.
// usando SetupAPI (igual que powercfg).
func enumBatteryDevicePaths() ([]string, error) {
	// Verificar que las funciones están disponibles antes de llamarlas;
	// Find() devuelve error si la DLL no existe o si el nombre del proc es incorrecto.
	for _, p := range []*windows.LazyProc{
		procSetupDiGetClassDevsW,
		procSetupDiEnumDeviceInterfaces,
		procSetupDiGetDeviceInterfaceDetailW,
		procSetupDiDestroyDeviceInfoList,
	} {
		if err := p.Find(); err != nil {
			return nil, fmt.Errorf("setupapi.dll: %w", err)
		}
	}

	guid, err := windows.GUIDFromString(guidBatteryClass)
	if err != nil {
		return nil, fmt.Errorf("GUID batería: %w", err)
	}

	hDevInfo, _, err := procSetupDiGetClassDevsW.Call(
		uintptr(unsafe.Pointer(&guid)),
		0,
		0,
		uintptr(digcfPresent|digcfDeviceInterface),
	)
	if hDevInfo == ^uintptr(0) { // INVALID_HANDLE_VALUE
		return nil, fmt.Errorf("SetupDiGetClassDevs: %w", err)
	}
	defer procSetupDiDestroyDeviceInfoList.Call(hDevInfo) //nolint:errcheck

	var paths []string
	for idx := uint32(0); ; idx++ {
		var ifaceData spDeviceInterfaceData
		ifaceData.CbSize = uint32(unsafe.Sizeof(ifaceData))

		r, _, _ := procSetupDiEnumDeviceInterfaces.Call(
			hDevInfo,
			0,
			uintptr(unsafe.Pointer(&guid)),
			uintptr(idx),
			uintptr(unsafe.Pointer(&ifaceData)),
		)
		if r == 0 {
			break // ERROR_NO_MORE_ITEMS
		}

		var detBuf spDeviceInterfaceDetailBuf
		detBuf.CbSize = spDetailHdrSize
		r, _, err2 := procSetupDiGetDeviceInterfaceDetailW.Call(
			hDevInfo,
			uintptr(unsafe.Pointer(&ifaceData)),
			uintptr(unsafe.Pointer(&detBuf)),
			uintptr(unsafe.Sizeof(detBuf)),
			0,
			0,
		)
		if r == 0 {
			log.Printf("aviso battery: SetupDiGetDeviceInterfaceDetail idx=%d: %v", idx, err2)
			continue
		}
		path := windows.UTF16ToString(detBuf.DevicePath[:])
		if path != "" {
			paths = append(paths, path)
		}
	}
	return paths, nil
}

// readBatteryIOCTL lee todos los campos de una batería por ruta de dispositivo.
func readBatteryIOCTL(path string, idx int) (*report.BatteryInfo, error) {
	pathUTF16, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return nil, fmt.Errorf("convertir ruta: %w", err)
	}
	h, err := windows.CreateFile(
		pathUTF16,
		windows.GENERIC_READ,
		windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE,
		nil,
		windows.OPEN_EXISTING,
		windows.FILE_ATTRIBUTE_NORMAL,
		0,
	)
	if err != nil {
		return nil, fmt.Errorf("CreateFile: %w", err)
	}
	defer windows.CloseHandle(h) //nolint:errcheck

	// 1. Obtener tag de la batería.
	tag, err := batteryQueryTag(h)
	if err != nil {
		return nil, fmt.Errorf("BATTERY_QUERY_TAG: %w", err)
	}

	// 2. Leer BATTERY_INFORMATION (capacidades, ciclos, química).
	bi := report.BatteryInfo{Source: "ioctl_battery"}
	var info batteryInformationStruct
	if err := batteryQueryInfo(h, tag, batteryInformation, unsafe.Pointer(&info), uint32(unsafe.Sizeof(info))); err != nil {
		bi.DesignCapacityMwh     = report.MeasuredValueStatus("inaccessible")
		bi.FullChargeCapacityMwh = report.MeasuredValueStatus("inaccessible")
		bi.CycleCount            = report.MeasuredValueStatus("inaccessible")
	} else {
		bi.Chemistry = chemistryName(info.Chemistry)
		if info.DesignedCapacity == 0 || info.DesignedCapacity == 0xFFFFFFFF {
			bi.DesignCapacityMwh = report.MeasuredValueStatus("not_supported")
		} else {
			bi.DesignCapacityMwh = report.MeasuredValueOK(int(info.DesignedCapacity))
		}
		if info.FullChargedCapacity == 0 || info.FullChargedCapacity == 0xFFFFFFFF {
			bi.FullChargeCapacityMwh = report.MeasuredValueStatus("not_supported")
		} else {
			bi.FullChargeCapacityMwh = report.MeasuredValueOK(int(info.FullChargedCapacity))
		}
		bi.CycleCount = cycleCountDecision(info.CycleCount, info.DesignedCapacity, info.FullChargedCapacity)
	}

	// 3. Nombre del dispositivo.
	if name := batteryQueryString(h, tag, batteryDeviceName); name != "" {
		bi.Name = name
	} else {
		bi.Name = fmt.Sprintf("Battery%d", idx)
	}

	// 4. Fabricante.
	bi.Manufacturer = batteryQueryString(h, tag, batteryManufactureName)

	// 5. Serial.
	rawSerial := batteryQueryString(h, tag, batterySerialNumber)
	if !isGenericSerial(rawSerial) {
		bi.Serial = rawSerial
	}

	// 6. Estado y voltaje.
	var status batteryStatus
	waitStatus := batteryWaitStatus{BatteryTag: tag}
	var bytesRet uint32
	err = windows.DeviceIoControl(h,
		ioctlBatteryQueryStatus,
		(*byte)(unsafe.Pointer(&waitStatus)), uint32(unsafe.Sizeof(waitStatus)),
		(*byte)(unsafe.Pointer(&status)), uint32(unsafe.Sizeof(status)),
		&bytesRet, nil,
	)
	if err != nil {
		bi.ChargingStatus = "unknown"
		bi.VoltageNowMv   = report.MeasuredValueStatus("inaccessible")
	} else {
		bi.ChargingStatus = chargingStatus(status.PowerState)
		if status.Voltage == 0xFFFFFFFF {
			bi.VoltageNowMv = report.MeasuredValueStatus("not_supported")
		} else {
			bi.VoltageNowMv = report.MeasuredValueOK(int(status.Voltage))
		}
	}

	return &bi, nil
}

// batteryQueryTag obtiene el tag ULONG de la batería (necesario para las siguientes queries).
func batteryQueryTag(h windows.Handle) (uint32, error) {
	var timeout uint32 = 0
	var tag uint32
	var bytesRet uint32
	err := windows.DeviceIoControl(h,
		ioctlBatteryQueryTag,
		(*byte)(unsafe.Pointer(&timeout)), 4,
		(*byte)(unsafe.Pointer(&tag)), 4,
		&bytesRet, nil,
	)
	if err != nil {
		return 0, err
	}
	return tag, nil
}

// batteryQueryInfo es un wrapper genérico para IOCTL_BATTERY_QUERY_INFORMATION.
func batteryQueryInfo(h windows.Handle, tag, level uint32, outBuf unsafe.Pointer, outSize uint32) error {
	qi := batteryQueryInformation{BatteryTag: tag, InformationLevel: level}
	var bytesRet uint32
	return windows.DeviceIoControl(h,
		ioctlBatteryQueryInformation,
		(*byte)(unsafe.Pointer(&qi)), uint32(unsafe.Sizeof(qi)),
		(*byte)(outBuf), outSize,
		&bytesRet, nil,
	)
}

// batteryQueryString lee un campo de cadena UTF-16 de la batería.
func batteryQueryString(h windows.Handle, tag, level uint32) string {
	var buf [128]uint16
	if err := batteryQueryInfo(h, tag, level, unsafe.Pointer(&buf[0]), uint32(unsafe.Sizeof(buf))); err != nil {
		return ""
	}
	return strings.TrimSpace(windows.UTF16ToString(buf[:]))
}

// ─── Fallback WMI ROOT\WMI ───────────────────────────────────────────────────

type wmiBatteryStaticData struct {
	InstanceName     string
	UniqueID         string
	ManufactureName  string
	DeviceName       string
	SerialNumber     string
	ManufactureDate  string
	DesignedCapacity uint32
	Chemistry        uint32
}

type wmiBatteryFullCharge struct {
	InstanceName    string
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
		"SELECT InstanceName, UniqueID, ManufactureName, DeviceName, SerialNumber, DesignedCapacity, Chemistry FROM BatteryStaticData",
		&statics, `ROOT\WMI`); err != nil {
		log.Printf("aviso battery: WMI BatteryStaticData: %v", err)
		return report.BatteryCollection{Status: "inaccessible"}
	}
	if len(statics) == 0 {
		return report.BatteryCollection{Status: "absent"}
	}

	// Indexar FullCharge, CycleCount y Status por InstanceName.
	fullMap := map[string]uint32{}
	var fulls []wmiBatteryFullCharge
	if err := wmi.QueryNamespace(
		"SELECT InstanceName, FullChargedCapacity FROM BatteryFullChargedCapacity",
		&fulls, `ROOT\WMI`); err != nil {
		log.Printf("aviso battery: WMI BatteryFullChargedCapacity: %v", err)
	}
	for _, f := range fulls {
		fullMap[f.InstanceName] = f.FullChargedCapacity
	}

	cycleMap := map[string]uint32{}
	cycleSupported := false
	var cycles []wmiBatteryCycleCount
	if err := wmi.QueryNamespace(
		"SELECT InstanceName, CycleCount FROM BatteryCycleCount",
		&cycles, `ROOT\WMI`); err == nil {
		cycleSupported = true
		for _, c := range cycles {
			cycleMap[c.InstanceName] = c.CycleCount
		}
	}

	statusMap := map[string]wmiBatteryStatus{}
	var statuses []wmiBatteryStatus
	if err := wmi.QueryNamespace(
		"SELECT InstanceName, PowerState, Voltage FROM BatteryStatus",
		&statuses, `ROOT\WMI`); err != nil {
		log.Printf("aviso battery: WMI BatteryStatus: %v", err)
	}
	for _, s := range statuses {
		statusMap[s.InstanceName] = s
	}

	items := make([]report.BatteryInfo, 0, len(statics))
	for _, s := range statics {
		bi := report.BatteryInfo{
			Name:         s.DeviceName,
			Manufacturer: s.ManufactureName,
			Source:       "wmi_root_wmi",
		}
		if !isGenericSerial(s.SerialNumber) {
			bi.Serial = s.SerialNumber
		}

		// Química: WMI devuelve uint32 con el mismo valor que el [4]byte ASCII
		// del IOCTL (big-endian: MSB='L', ...). Lo descomponemos en big-endian.
		var chemBytes [4]byte
		chemBytes[0] = byte(s.Chemistry >> 24)
		chemBytes[1] = byte(s.Chemistry >> 16)
		chemBytes[2] = byte(s.Chemistry >> 8)
		chemBytes[3] = byte(s.Chemistry)
		bi.Chemistry = chemistryName(chemBytes)

		// Capacidades.
		if s.DesignedCapacity == 0 || s.DesignedCapacity == 0xFFFFFFFF {
			bi.DesignCapacityMwh = report.MeasuredValueStatus("not_supported")
		} else {
			bi.DesignCapacityMwh = report.MeasuredValueOK(int(s.DesignedCapacity))
		}

		full, hasFullCharge := fullMap[s.InstanceName]
		if !hasFullCharge || full == 0 || full == 0xFFFFFFFF {
			bi.FullChargeCapacityMwh = report.MeasuredValueStatus("not_supported")
		} else {
			bi.FullChargeCapacityMwh = report.MeasuredValueOK(int(full))
		}

		// Ciclos.
		if !cycleSupported {
			bi.CycleCount = report.MeasuredValueStatus("not_supported")
		} else {
			cycleVal := cycleMap[s.InstanceName]
			bi.CycleCount = cycleCountDecision(cycleVal, s.DesignedCapacity, full)
		}

		// Estado y voltaje.
		if st, ok := statusMap[s.InstanceName]; ok {
			bi.ChargingStatus = chargingStatus(st.PowerState)
			if st.Voltage == 0 || st.Voltage == 0xFFFFFFFF {
				bi.VoltageNowMv = report.MeasuredValueStatus("not_supported")
			} else {
				bi.VoltageNowMv = report.MeasuredValueOK(int(st.Voltage))
			}
		} else {
			bi.ChargingStatus = "unknown"
			bi.VoltageNowMv   = report.MeasuredValueStatus("inaccessible")
		}

		items = append(items, bi)
	}

	return report.BatteryCollection{Status: "ok", Items: items}
}
