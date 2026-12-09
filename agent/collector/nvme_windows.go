//go:build windows

package collector

import (
	"encoding/binary"
	"fmt"

	"golang.org/x/sys/windows"
)

// Constantes para IOCTL_STORAGE_QUERY_PROPERTY con NVMe Health Log.
const (
	ioctlStorageQueryProperty         uint32 = 0x002D1400
	storageDeviceProtocolSpecificProp uint32 = 49
	propertyStandardQuery             uint32 = 0
	protocolTypeNvme                  uint32 = 3
	nvmeDataTypeLogPage               uint32 = 2
	nvmeHealthLogPage                 uint32 = 0x02
	sizeProtocolSpecificData          uint32 = 40  // sizeof(STORAGE_PROTOCOL_SPECIFIC_DATA)
	sizeNvmeHealthLog                 uint32 = 512 // NVMe spec: Health Info Log = 512 bytes
)

// nvmeHealthLog contiene los campos del NVMe Health Information Log (página 0x02).
type nvmeHealthLog struct {
	CriticalWarning    uint8
	TemperatureC       int    // Kelvin - 273
	AvailableSpare     int    // %
	PercentageUsed     int    // % desgaste acumulado
	PowerOnHours       uint64
	DataUnitsReadGB    uint64
	DataUnitsWrittenGB uint64
	UnsafeShutdowns    uint64
	MediaErrors        uint64
}

// readNvmeHealthLog lee el Health Information Log (página 0x02) directamente
// del disco NVMe mediante IOCTL_STORAGE_QUERY_PROPERTY sin binarios externos.
// deviceNum es el número de disco físico (ej. "0" para \\.\PhysicalDrive0).
// Requiere privilegios de administrador para abrir el handle.
func readNvmeHealthLog(deviceNum string) (*nvmeHealthLog, error) {
	path := `\\.\PhysicalDrive` + deviceNum
	pathPtr, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return nil, err
	}
	h, err := windows.CreateFile(
		pathPtr,
		windows.GENERIC_READ,
		windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE,
		nil,
		windows.OPEN_EXISTING,
		0,
		0,
	)
	if err != nil {
		return nil, fmt.Errorf("abrir %s: %w", path, err)
	}
	defer windows.CloseHandle(h) //nolint:errcheck

	// Buffer único para entrada y salida:
	//   8 bytes  — STORAGE_PROPERTY_QUERY (PropertyId + QueryType)
	//  40 bytes  — STORAGE_PROTOCOL_SPECIFIC_DATA
	// 512 bytes  — datos del Health Information Log
	const bufSize = 8 + sizeProtocolSpecificData + sizeNvmeHealthLog
	buf := make([]byte, bufSize)

	// Cabecera STORAGE_PROPERTY_QUERY
	binary.LittleEndian.PutUint32(buf[0:], storageDeviceProtocolSpecificProp) // PropertyId
	binary.LittleEndian.PutUint32(buf[4:], propertyStandardQuery)             // QueryType

	// STORAGE_PROTOCOL_SPECIFIC_DATA en buf[8:]
	const off = 8
	binary.LittleEndian.PutUint32(buf[off+0:], protocolTypeNvme)             // ProtocolType
	binary.LittleEndian.PutUint32(buf[off+4:], nvmeDataTypeLogPage)          // DataType
	binary.LittleEndian.PutUint32(buf[off+8:], nvmeHealthLogPage)            // ProtocolDataRequestValue
	binary.LittleEndian.PutUint32(buf[off+12:], 0)                           // ProtocolDataRequestSubValue
	binary.LittleEndian.PutUint32(buf[off+16:], sizeProtocolSpecificData)    // ProtocolDataOffset
	binary.LittleEndian.PutUint32(buf[off+20:], sizeNvmeHealthLog)           // ProtocolDataLength
	// FixedProtocolReturnData y Reserved[3] quedan a 0 (make ya inicializa)

	var bytesReturned uint32
	err = windows.DeviceIoControl(
		h,
		ioctlStorageQueryProperty,
		&buf[0], bufSize,
		&buf[0], bufSize,
		&bytesReturned, nil,
	)
	if err != nil {
		return nil, fmt.Errorf("IOCTL_STORAGE_QUERY_PROPERTY NVMe: %w", err)
	}

	// Los datos del Health Log empiezan tras la cabecera (8) y el STORAGE_PROTOCOL_SPECIFIC_DATA (40).
	const logOffset = 8 + sizeProtocolSpecificData
	logData := buf[logOffset:]
	return parseNvmeHealthLog(logData), nil
}

// parseNvmeHealthLog extrae los campos del NVMe Health Information Log.
// Formato según NVMe Base Spec §5.14.1.2 (Log Page 02h).
func parseNvmeHealthLog(b []byte) *nvmeHealthLog {
	h := &nvmeHealthLog{}
	h.CriticalWarning = b[0]

	// Temperatura compuesta: bytes 1-2, uint16 Kelvin little-endian.
	tempK := uint16(b[1]) | uint16(b[2])<<8
	if tempK >= 273 {
		h.TemperatureC = int(tempK) - 273
	}

	h.AvailableSpare = int(b[3])
	h.PercentageUsed = int(b[5])

	// Campos de 128 bits (16 bytes) LE; tomamos los primeros 8 bytes (suficiente hasta ~9000 PB).
	//   DataUnitsRead     bytes 32-47  → unidades de 512 KB → dividir entre 2048 para GB
	//   DataUnitsWritten  bytes 48-63
	//   PowerOnHours      bytes 128-143
	//   UnsafeShutdowns   bytes 144-159
	//   MediaErrors       bytes 160-175
	h.DataUnitsReadGB    = binary.LittleEndian.Uint64(b[32:40]) / 2048
	h.DataUnitsWrittenGB = binary.LittleEndian.Uint64(b[48:56]) / 2048
	h.PowerOnHours       = binary.LittleEndian.Uint64(b[128:136])
	h.UnsafeShutdowns    = binary.LittleEndian.Uint64(b[144:152])
	h.MediaErrors        = binary.LittleEndian.Uint64(b[160:168])

	return h
}
