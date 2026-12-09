//go:build windows

package collector

import (
	"encoding/binary"
	"fmt"
	"strings"

	"golang.org/x/sys/windows"
)

// ─── Constantes estándar Windows NVMe ────────────────────────────────────────

const (
	ioctlStorageQueryProperty         uint32 = 0x002D1400
	storageDeviceProperty             uint32 = 0  // STORAGE_DEVICE_DESCRIPTOR
	storageDeviceProtocolSpecificProp uint32 = 49 // STORAGE_PROTOCOL_SPECIFIC_DATA
	propertyStandardQuery             uint32 = 0
	protocolTypeNvme                  uint32 = 3
	nvmeDataTypeLogPage               uint32 = 2
	nvmeHealthLogPage                 uint32 = 0x02
	sizeProtocolSpecificData          uint32 = 40  // sizeof(STORAGE_PROTOCOL_SPECIFIC_DATA)
	sizeNvmeHealthLog                 uint32 = 512 // NVMe spec: Health Info Log = 512 bytes
)

// ─── Constantes Intel RST miniport ───────────────────────────────────────────

const (
	ioctlScsiMiniport       uint32 = 0x0004D008
	intelRstControlCode     uint32 = 0xE0002000
	intelRstSig                    = "NvmeMini" // 8 bytes exactos
	srbIoControlSize        uint32 = 28         // sizeof(SRB_IO_CONTROL)
	intelVendorSpecificSize        = 6 * 4      // VendorSpecific[6] DWORDs = 24 bytes
	nvmeAdminCmdSize               = 16 * 4     // NVMeCmd[16] DWORDs = 64 bytes
	nvmeCplEntrySize               = 4 * 4      // CplEntry[4] DWORDs = 16 bytes
	// Tras SRB+VendorSpecific+NVMeCmd+CplEntry: campos de control (5×4=20 bytes) + DataBuffer
	intelRstDataOffset = srbIoControlSize + intelVendorSpecificSize + nvmeAdminCmdSize + nvmeCplEntrySize + 5*4
	// = 28 + 24 + 64 + 16 + 20 = 152 bytes hasta el DataBuffer
	intelRstBufSize = intelRstDataOffset + sizeNvmeHealthLog // = 664 bytes
)

// ─── Tipo resultado ───────────────────────────────────────────────────────────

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

// ─── Lector de serial real (STORAGE_DEVICE_DESCRIPTOR) ───────────────────────

// readRealSerial devuelve el número de serie que reporta el hardware directamente
// (distinto del identificador Windows de MSFT_PhysicalDisk.SerialNumber).
// Devuelve "" si no es posible leerlo o está vacío.
func readRealSerial(deviceNum string) string {
	h, err := openPhysDrive(deviceNum, windows.GENERIC_READ)
	if err != nil {
		return ""
	}
	defer windows.CloseHandle(h) //nolint:errcheck

	const bufSize uint32 = 512
	buf := make([]byte, bufSize)
	binary.LittleEndian.PutUint32(buf[0:], storageDeviceProperty) // PropertyId
	// QueryType = 0, ya es 0 tras make

	var bytesReturned uint32
	if err := windows.DeviceIoControl(h, ioctlStorageQueryProperty,
		&buf[0], 8, &buf[0], bufSize, &bytesReturned, nil); err != nil {
		return ""
	}
	if bytesReturned < 36 {
		return ""
	}

	// STORAGE_DEVICE_DESCRIPTOR layout (offsets en bytes):
	// 24: SerialNumberOffset (uint32) → posición dentro del buffer de la cadena ASCII
	// 16: ProductIdOffset (uint32)    → modelo
	serialOff := binary.LittleEndian.Uint32(buf[24:28])
	if serialOff == 0 || serialOff >= bufSize {
		return ""
	}
	serial := readNullTerminatedASCII(buf[serialOff:])
	return strings.TrimSpace(serial)
}

// ─── Método 1: IOCTL estándar Windows NVMe ───────────────────────────────────

// readNvmeHealthLogStd lee el Health Information Log usando el IOCTL estándar de Windows.
// Falla con "Incorrect function" (ERROR_INVALID_FUNCTION) en Intel RST/VMD.
func readNvmeHealthLogStd(deviceNum string) (*nvmeHealthLog, error) {
	h, err := openPhysDrive(deviceNum, windows.GENERIC_READ)
	if err != nil {
		return nil, fmt.Errorf("abrir PhysicalDrive%s: %w", deviceNum, err)
	}
	defer windows.CloseHandle(h) //nolint:errcheck

	// Buffer: 8 (STORAGE_PROPERTY_QUERY) + 40 (STORAGE_PROTOCOL_SPECIFIC_DATA) + 512 datos
	const bufSize = 8 + sizeProtocolSpecificData + sizeNvmeHealthLog
	buf := make([]byte, bufSize)

	binary.LittleEndian.PutUint32(buf[0:], storageDeviceProtocolSpecificProp) // PropertyId
	// QueryType[4:] = 0 ya inicializado
	const off = 8
	binary.LittleEndian.PutUint32(buf[off+0:], protocolTypeNvme)
	binary.LittleEndian.PutUint32(buf[off+4:], nvmeDataTypeLogPage)
	binary.LittleEndian.PutUint32(buf[off+8:], nvmeHealthLogPage)
	binary.LittleEndian.PutUint32(buf[off+12:], 0)
	binary.LittleEndian.PutUint32(buf[off+16:], sizeProtocolSpecificData)
	binary.LittleEndian.PutUint32(buf[off+20:], sizeNvmeHealthLog)

	var bytesReturned uint32
	if err := windows.DeviceIoControl(h, ioctlStorageQueryProperty,
		&buf[0], bufSize, &buf[0], bufSize, &bytesReturned, nil); err != nil {
		return nil, fmt.Errorf("IOCTL_STORAGE_QUERY_PROPERTY NVMe: %w", err)
	}
	return parseNvmeHealthLog(buf[8+sizeProtocolSpecificData:]), nil
}

// ─── Método 2: Intel RST/VMD miniport pass-through ───────────────────────────

// readNvmeHealthLogIntelRST lee el Health Information Log mediante IOCTL_SCSI_MINIPORT
// con la firma Intel RST "NvmeMini". Funciona con controladores Intel RST 19.x/VMD.
//
// Buffer (664 bytes):
//
//	[SRB_IO_CONTROL 28][VendorSpecific 24][NVMeCmd 64][CplEntry 16]
//	[Direction 4][QueueId 4][DataBufLen 4][MetaLen 4][RetBufLen 4]
//	[DataBuffer 512]
func readNvmeHealthLogIntelRST(deviceNum string) (*nvmeHealthLog, error) {
	// IOCTL_SCSI_MINIPORT requiere acceso de lectura/escritura.
	h, err := openPhysDrive(deviceNum, windows.GENERIC_READ|windows.GENERIC_WRITE)
	if err != nil {
		return nil, fmt.Errorf("abrir PhysicalDrive%s (RST): %w", deviceNum, err)
	}
	defer windows.CloseHandle(h) //nolint:errcheck

	buf := make([]byte, intelRstBufSize)

	// ── SRB_IO_CONTROL (offsets 0–27) ─────────────────────────────────────────
	binary.LittleEndian.PutUint32(buf[0:], srbIoControlSize)                              // HeaderLength
	copy(buf[4:12], []byte(intelRstSig))                                                   // Signature "NvmeMini"
	binary.LittleEndian.PutUint32(buf[12:], 2)                                             // Timeout
	binary.LittleEndian.PutUint32(buf[16:], intelRstControlCode)                           // ControlCode
	// ReturnCode[20:24] = 0 (output), ya inicializado
	binary.LittleEndian.PutUint32(buf[24:], intelRstBufSize-srbIoControlSize) // Length

	// ── VendorSpecific[6] (offsets 28–51) : zeros ─────────────────────────────

	// ── NVMeCmd[16] (offsets 52–115) ──────────────────────────────────────────
	// NVMe Admin Command: Get Log Page (opcode 0x02)
	const cmdOff = 28 + intelVendorSpecificSize // = 52
	binary.LittleEndian.PutUint32(buf[cmdOff+0:], 0x00010002) // DW0: CID=1, opcode=0x02
	binary.LittleEndian.PutUint32(buf[cmdOff+4:], 0xFFFFFFFF) // DW1: NSID = todos
	// DW2–DW9 (offsets 60–91): zeros (PRP/MPTR, driver los rellena)
	// DW10 (offset 92): CDW10 = LID=0x02 | NUMDL=0x7F (127 DWORDs → 512 bytes)
	binary.LittleEndian.PutUint32(buf[cmdOff+40:], 0x007F0002) // CDW10
	// DW11–DW15 (offsets 96–115): zeros

	// ── CplEntry[4] (offsets 116–131): zeros (output) ─────────────────────────

	// ── Campos de control (offsets 132–151) ───────────────────────────────────
	const ctrlOff = 28 + intelVendorSpecificSize + nvmeAdminCmdSize + nvmeCplEntrySize // = 132
	binary.LittleEndian.PutUint32(buf[ctrlOff+0:], 2)   // Direction = NVME_FROM_DEVICE_TO_HOST
	binary.LittleEndian.PutUint32(buf[ctrlOff+4:], 0)   // QueueId = admin queue
	binary.LittleEndian.PutUint32(buf[ctrlOff+8:], 512)  // DataBufferLen
	binary.LittleEndian.PutUint32(buf[ctrlOff+12:], 0)  // MetaDataLen
	binary.LittleEndian.PutUint32(buf[ctrlOff+16:], 512) // ReturnBufferLen

	var bytesReturned uint32
	if err := windows.DeviceIoControl(h, ioctlScsiMiniport,
		&buf[0], intelRstBufSize, &buf[0], intelRstBufSize, &bytesReturned, nil); err != nil {
		return nil, fmt.Errorf("Intel RST miniport NVMe: %w", err)
	}
	// Verificar ReturnCode del SRB_IO_CONTROL
	if rc := binary.LittleEndian.Uint32(buf[20:24]); rc != 0 {
		return nil, fmt.Errorf("Intel RST miniport: ReturnCode=%d", rc)
	}
	return parseNvmeHealthLog(buf[intelRstDataOffset:]), nil
}

// ─── Parser del Health Information Log ───────────────────────────────────────

// parseNvmeHealthLog extrae los campos del NVMe Health Information Log.
// Formato según NVMe Base Spec §5.14.1.2 (Log Page 02h).
func parseNvmeHealthLog(b []byte) *nvmeHealthLog {
	if len(b) < 176 {
		return &nvmeHealthLog{}
	}
	h := &nvmeHealthLog{}
	h.CriticalWarning = b[0]

	// Temperatura compuesta: bytes 1-2, uint16 Kelvin little-endian.
	tempK := uint16(b[1]) | uint16(b[2])<<8
	if tempK >= 273 {
		h.TemperatureC = int(tempK) - 273
	}

	h.AvailableSpare = int(b[3])
	h.PercentageUsed = int(b[5])

	// Campos de 128 bits (16 bytes) LE; tomamos los primeros 8 bytes.
	// DataUnitsRead    bytes 32-47  → unidades de 512 KB → /2048 para GB
	// DataUnitsWritten bytes 48-63
	// PowerOnHours     bytes 128-143
	// UnsafeShutdowns  bytes 144-159
	// MediaErrors      bytes 160-175
	h.DataUnitsReadGB    = binary.LittleEndian.Uint64(b[32:40]) / 2048
	h.DataUnitsWrittenGB = binary.LittleEndian.Uint64(b[48:56]) / 2048
	h.PowerOnHours       = binary.LittleEndian.Uint64(b[128:136])
	h.UnsafeShutdowns    = binary.LittleEndian.Uint64(b[144:152])
	h.MediaErrors        = binary.LittleEndian.Uint64(b[160:168])
	return h
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

func openPhysDrive(deviceNum string, access uint32) (windows.Handle, error) {
	path := `\\.\PhysicalDrive` + deviceNum
	pathPtr, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return windows.InvalidHandle, err
	}
	return windows.CreateFile(
		pathPtr, access,
		windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE,
		nil, windows.OPEN_EXISTING, 0, 0,
	)
}

// readNullTerminatedASCII lee bytes hasta el primer 0x00.
func readNullTerminatedASCII(b []byte) string {
	for i, c := range b {
		if c == 0 {
			return string(b[:i])
		}
	}
	return string(b)
}
