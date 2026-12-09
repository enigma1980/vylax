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
	// IOCTL_SCSI_GET_ADDRESS = CTL_CODE(FILE_DEVICE_CONTROLLER=4, 0x0406, 0, 0)
	ioctlScsiGetAddress uint32 = 0x00041018
	// IOCTL_SCSI_MINIPORT = CTL_CODE(FILE_DEVICE_CONTROLLER=4, 0x0402, 0, FILE_READ|FILE_WRITE)
	ioctlScsiMiniport uint32 = 0x0004D008
	// IOCTL_INTEL_NVME_PASS_THROUGH = CTL_CODE(0xf000, 0xA02, METHOD_BUFFERED, FILE_ANY_ACCESS)
	intelRstControlCode uint32 = 0xF0002808
	intelRstSig                = "IntelNvm" // 8 bytes exactos

	srbIoControlSize uint32 = 28   // sizeof(SRB_IO_CONTROL)
	intelPayloadSize uint32 = 136  // sizeof(INTEL_NVME_PAYLOAD)
	intelDataBufSize uint32 = 4096 // DataBuffer[0x1000]
	// Total INTEL_NVME_PASS_THROUGH = SRB + Payload + DataBuffer
	intelRstBufSize = srbIoControlSize + intelPayloadSize + intelDataBufSize // = 4260 bytes

	// Offsets absolutos dentro del buffer (con #pragma pack(1))
	offVersion        = 28  // Payload.Version (BYTE)
	offPathId         = 29  // Payload.PathId (BYTE)
	offNvmeCDW0       = 32  // NVME_CMD.CDW0 (opcode en byte 32)
	offNvmeNSID       = 36  // NVME_CMD.NSID
	offNvmeCDW10      = 72  // NVME_CMD.u.GET_LOG_PAGE.CDW10
	offCplEntry       = 96  // CplEntry[4]
	offQueueId        = 112 // QueueId
	offParamBufLen    = 116 // ParamBufLen
	offReturnBufLen   = 120 // ReturnBufferLen
	offDataBuffer     = 164 // DataBuffer (= 0xA4)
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

func readRealSerial(deviceNum string) string {
	h, err := openPhysDrive(deviceNum, windows.GENERIC_READ)
	if err != nil {
		return ""
	}
	defer windows.CloseHandle(h) //nolint:errcheck

	const bufSize uint32 = 512
	buf := make([]byte, bufSize)
	binary.LittleEndian.PutUint32(buf[0:], storageDeviceProperty) // PropertyId
	// QueryType[4:] = 0 ya inicializado

	var bytesReturned uint32
	if err := windows.DeviceIoControl(h, ioctlStorageQueryProperty,
		&buf[0], 8, &buf[0], bufSize, &bytesReturned, nil); err != nil {
		return ""
	}
	if bytesReturned < 36 {
		return ""
	}

	// STORAGE_DEVICE_DESCRIPTOR: offset 24 = SerialNumberOffset
	serialOff := binary.LittleEndian.Uint32(buf[24:28])
	if serialOff == 0 || serialOff >= bufSize {
		return ""
	}
	return strings.TrimSpace(readNullTerminatedASCII(buf[serialOff:]))
}

// ─── Método 1: IOCTL estándar Windows NVMe ───────────────────────────────────

func readNvmeHealthLogStd(deviceNum string) (*nvmeHealthLog, error) {
	h, err := openPhysDrive(deviceNum, windows.GENERIC_READ)
	if err != nil {
		return nil, fmt.Errorf("abrir PhysicalDrive%s: %w", deviceNum, err)
	}
	defer windows.CloseHandle(h) //nolint:errcheck

	const bufSize = 8 + sizeProtocolSpecificData + sizeNvmeHealthLog
	buf := make([]byte, bufSize)

	binary.LittleEndian.PutUint32(buf[0:], storageDeviceProtocolSpecificProp)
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

// scsiAddress contiene la dirección SCSI de un dispositivo.
type scsiAddress struct {
	portNumber byte
	pathId     byte
	targetId   byte
	lun        byte
}

// getScsiAddress obtiene la dirección SCSI de \\.\PhysicalDriveN.
// Replica exactamente CAtaSmart::GetScsiAddress de CrystalDiskInfo.
func getScsiAddress(deviceNum string) (scsiAddress, error) {
	h, err := openPhysDrive(deviceNum, windows.GENERIC_READ|windows.GENERIC_WRITE)
	if err != nil {
		return scsiAddress{}, fmt.Errorf("abrir PhysicalDrive%s: %w", deviceNum, err)
	}
	defer windows.CloseHandle(h) //nolint:errcheck

	// SCSI_ADDRESS: Length(4) + PortNumber(1) + PathId(1) + TargetId(1) + Lun(1) = 8 bytes
	var buf [8]byte
	var bytesReturned uint32
	if err := windows.DeviceIoControl(h, ioctlScsiGetAddress,
		nil, 0, &buf[0], 8, &bytesReturned, nil); err != nil {
		return scsiAddress{}, fmt.Errorf("IOCTL_SCSI_GET_ADDRESS: %w", err)
	}
	return scsiAddress{
		portNumber: buf[4],
		pathId:     buf[5],
		targetId:   buf[6],
		lun:        buf[7],
	}, nil
}

// readNvmeHealthLogIntelRST lee el Health Information Log mediante IOCTL_SCSI_MINIPORT
// con el protocolo Intel RST "IntelNvm". Abre \\.\ScsiN: (el adaptador SCSI),
// replica exactamente CAtaSmart::GetSmartAttributeNVMeIntelRst de CrystalDiskInfo.
func readNvmeHealthLogIntelRST(deviceNum string) (*nvmeHealthLog, error) {
	addr, err := getScsiAddress(deviceNum)
	if err != nil {
		return nil, fmt.Errorf("SCSI address: %w", err)
	}

	// Abrir el adaptador SCSI (\\.\ScsiN:), no el disco físico
	scsiPath := fmt.Sprintf(`\\.\Scsi%d:`, addr.portNumber)
	scsiPathPtr, err := windows.UTF16PtrFromString(scsiPath)
	if err != nil {
		return nil, fmt.Errorf("path SCSI: %w", err)
	}
	h, err := windows.CreateFile(scsiPathPtr,
		windows.GENERIC_READ|windows.GENERIC_WRITE,
		windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE,
		nil, windows.OPEN_EXISTING, 0, 0)
	if err != nil {
		return nil, fmt.Errorf("abrir %s: %w", scsiPath, err)
	}
	defer windows.CloseHandle(h) //nolint:errcheck

	buf := make([]byte, intelRstBufSize)

	// ── SRB_IO_CONTROL (offsets 0–27) ─────────────────────────────────────────
	binary.LittleEndian.PutUint32(buf[0:], srbIoControlSize)                   // HeaderLength
	copy(buf[4:12], []byte(intelRstSig))                                        // Signature "IntelNvm"
	binary.LittleEndian.PutUint32(buf[12:], 10)                                 // Timeout = 10
	binary.LittleEndian.PutUint32(buf[16:], intelRstControlCode)               // ControlCode
	// ReturnCode[20:24] = 0 (output)
	binary.LittleEndian.PutUint32(buf[24:], intelPayloadSize+intelDataBufSize) // Length

	// ── INTEL_NVME_PAYLOAD (offsets 28–163) ───────────────────────────────────
	buf[offVersion] = 1              // Version = 1
	buf[offPathId] = addr.pathId     // PathId (de GetScsiAddress)
	// TargetID y Lun = 0

	// ── NVME_CMD (offsets 32–95) ───────────────────────────────────────────────
	binary.LittleEndian.PutUint32(buf[offNvmeCDW0:], 0x00000002) // CDW0: opcode=0x02 (Get Log Page)
	binary.LittleEndian.PutUint32(buf[offNvmeNSID:], 0xFFFFFFFF) // NSID = todos
	// _Rsvd, MPTR, PRP1, PRP2 = 0 (el driver los rellena)
	// CDW10: LID=0x02, NUMD=0x7F (127 DWORDs → 512 bytes)
	binary.LittleEndian.PutUint32(buf[offNvmeCDW10:], 0x007F0002)

	// ── Campos de Payload tras NVME_CMD (offsets 96–163) ──────────────────────
	// CplEntry[4] = 0 (output), QueueId = 0
	binary.LittleEndian.PutUint32(buf[offParamBufLen:], srbIoControlSize+intelPayloadSize) // = 164 = 0xA4
	binary.LittleEndian.PutUint32(buf[offReturnBufLen:], intelDataBufSize)                // = 0x1000

	var bytesReturned uint32
	if err := windows.DeviceIoControl(h, ioctlScsiMiniport,
		&buf[0], intelRstBufSize, &buf[0], intelRstBufSize, &bytesReturned, nil); err != nil {
		return nil, fmt.Errorf("Intel RST miniport NVMe (%s): %w", scsiPath, err)
	}
	// Verificar ReturnCode del SRB_IO_CONTROL
	if rc := binary.LittleEndian.Uint32(buf[20:24]); rc != 0 {
		return nil, fmt.Errorf("Intel RST miniport: ReturnCode=%d", rc)
	}
	return parseNvmeHealthLog(buf[offDataBuffer:]), nil
}

// ─── Parser del Health Information Log ───────────────────────────────────────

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

	// NVMe spec: 1 Data Unit = 1000 × 512 bytes = 512.000 bytes
	// Para GiB: unidades × 512.000 / 1.073.741.824
	raw := binary.LittleEndian.Uint64(b[32:40]) // DataUnitsRead (128-bit LE, tomamos 8 bytes)
	h.DataUnitsReadGB = raw * 512000 / 1073741824
	raw = binary.LittleEndian.Uint64(b[48:56]) // DataUnitsWritten
	h.DataUnitsWrittenGB = raw * 512000 / 1073741824
	h.PowerOnHours   = binary.LittleEndian.Uint64(b[128:136])
	h.UnsafeShutdowns = binary.LittleEndian.Uint64(b[144:152])
	h.MediaErrors     = binary.LittleEndian.Uint64(b[160:168])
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

func readNullTerminatedASCII(b []byte) string {
	for i, c := range b {
		if c == 0 {
			return string(b[:i])
		}
	}
	return string(b)
}
