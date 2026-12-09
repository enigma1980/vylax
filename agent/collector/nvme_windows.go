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
// Offsets según NVMe spec 1.4, Figure 207 (Log Identifier 02h).
type nvmeHealthLog struct {
	CriticalWarning         uint8
	TemperatureC            int    // Kelvin - 273
	AvailableSpare          int    // %
	AvailableSpareThreshold int    // % (byte 4)
	PercentageUsed          int    // % desgaste acumulado (byte 5)
	PowerOnHours            uint64 // bytes 128-135
	PowerCycles             uint64 // bytes 112-119
	DataUnitsReadGB         uint64
	DataUnitsWrittenGB      uint64
	UnsafeShutdowns         uint64
	MediaErrors             uint64
}

// nvmeIdentify contiene los campos de IDENTIFY CONTROLLER relevantes para identidad.
type nvmeIdentify struct {
	Serial string
	Model  string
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

// openIntelRstHandle abre \\.\ScsiN: para el disco físico indicado.
func openIntelRstHandle(deviceNum string) (windows.Handle, scsiAddress, string, error) {
	addr, err := getScsiAddress(deviceNum)
	if err != nil {
		return windows.InvalidHandle, scsiAddress{}, "", fmt.Errorf("SCSI address: %w", err)
	}
	scsiPath := fmt.Sprintf(`\\.\Scsi%d:`, addr.portNumber)
	scsiPathPtr, err := windows.UTF16PtrFromString(scsiPath)
	if err != nil {
		return windows.InvalidHandle, scsiAddress{}, scsiPath, fmt.Errorf("path SCSI: %w", err)
	}
	h, err := windows.CreateFile(scsiPathPtr,
		windows.GENERIC_READ|windows.GENERIC_WRITE,
		windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE,
		nil, windows.OPEN_EXISTING, 0, 0)
	if err != nil {
		return windows.InvalidHandle, scsiAddress{}, scsiPath, fmt.Errorf("abrir %s: %w", scsiPath, err)
	}
	return h, addr, scsiPath, nil
}

// buildIntelRstSRB rellena los campos SRB e INTEL_NVME_PAYLOAD comunes en buf.
// buf debe tener tamaño intelRstBufSize. DataBuffer[0:512] se rellena con sentinel 0xA5.
func buildIntelRstSRB(buf []byte, pathId byte, opcode byte, nsid, cdw10 uint32) {
	// SRB_IO_CONTROL
	binary.LittleEndian.PutUint32(buf[0:], srbIoControlSize)
	copy(buf[4:12], []byte(intelRstSig))
	binary.LittleEndian.PutUint32(buf[12:], 10)
	binary.LittleEndian.PutUint32(buf[16:], intelRstControlCode)
	binary.LittleEndian.PutUint32(buf[24:], intelPayloadSize+intelDataBufSize)
	// INTEL_NVME_PAYLOAD
	buf[offVersion] = 1
	buf[offPathId]  = pathId
	binary.LittleEndian.PutUint32(buf[offNvmeCDW0:], uint32(opcode))
	binary.LittleEndian.PutUint32(buf[offNvmeNSID:], nsid)
	binary.LittleEndian.PutUint32(buf[offNvmeCDW10:], cdw10)
	binary.LittleEndian.PutUint32(buf[offParamBufLen:], srbIoControlSize+intelPayloadSize)
	binary.LittleEndian.PutUint32(buf[offReturnBufLen:], intelDataBufSize)
	// Sentinel en DataBuffer: si el driver no lo sobrescribe lo detectamos.
	for i := offDataBuffer; i < offDataBuffer+512; i++ {
		buf[i] = 0xA5
	}
}

// readNvmeHealthLogIntelRST lee el Health Information Log mediante IOCTL_SCSI_MINIPORT
// con el protocolo Intel RST "IntelNvm" (CDI AtaSmart.cpp GetSmartAttributeNVMeIntelRst).
// Si DeviceIoControl tiene éxito los datos son procesados independientemente de ReturnCode
// (CDI tampoco verifica ese campo). Se valida que el buffer haya sido sobrescrito.
func readNvmeHealthLogIntelRST(deviceNum string) (*nvmeHealthLog, error) {
	h, addr, scsiPath, err := openIntelRstHandle(deviceNum)
	if err != nil {
		return nil, err
	}
	defer windows.CloseHandle(h) //nolint:errcheck

	buf := make([]byte, intelRstBufSize)
	// GET_LOG_PAGE (opcode=0x02), NSID=ALL, LID=2 NUMD=0x7F → 512 bytes
	buildIntelRstSRB(buf, addr.pathId, 0x02, 0xFFFFFFFF, 0x007F0002)

	var bytesReturned uint32
	if err := windows.DeviceIoControl(h, ioctlScsiMiniport,
		&buf[0], intelRstBufSize, &buf[0], intelRstBufSize, &bytesReturned, nil); err != nil {
		return nil, fmt.Errorf("Intel RST miniport NVMe (%s): %w", scsiPath, err)
	}
	data := buf[offDataBuffer:]
	if err := validateNvmeHealthLog(data); err != nil {
		return nil, fmt.Errorf("Intel RST health log inválido (%s): %w", scsiPath, err)
	}
	return parseNvmeHealthLog(data), nil
}

// readNvmeIdentifyIntelRST lee IDENTIFY CONTROLLER (opcode=0x06, CNS=1) mediante
// Intel RST miniport y devuelve serial y modelo del disco.
func readNvmeIdentifyIntelRST(deviceNum string) (*nvmeIdentify, error) {
	h, addr, scsiPath, err := openIntelRstHandle(deviceNum)
	if err != nil {
		return nil, err
	}
	defer windows.CloseHandle(h) //nolint:errcheck

	buf := make([]byte, intelRstBufSize)
	// IDENTIFY CONTROLLER: opcode=0x06, NSID=0, CDW10=1 (CNS=1)
	buildIntelRstSRB(buf, addr.pathId, 0x06, 0, 0x00000001)

	var bytesReturned uint32
	if err := windows.DeviceIoControl(h, ioctlScsiMiniport,
		&buf[0], intelRstBufSize, &buf[0], intelRstBufSize, &bytesReturned, nil); err != nil {
		return nil, fmt.Errorf("Intel RST IDENTIFY (%s): %w", scsiPath, err)
	}
	data := buf[offDataBuffer:]
	serial, model, err := validateNvmeIdentify(data)
	if err != nil {
		return nil, fmt.Errorf("Intel RST IDENTIFY inválido (%s): %w", scsiPath, err)
	}
	return &nvmeIdentify{Serial: serial, Model: model}, nil
}

// ─── Validación de respuestas (salvaguardas por no verificar ReturnCode) ───────

const nvmeSentinel = byte(0xA5)

// validateNvmeHealthLog comprueba que el buffer del Health Log ha sido sobrescrito
// por el driver y contiene valores plausibles.
func validateNvmeHealthLog(b []byte) error {
	if len(b) < 10 {
		return fmt.Errorf("buffer demasiado corto (%d bytes)", len(b))
	}
	n := 512
	if len(b) < n {
		n = len(b)
	}
	allSentinel, allZero := true, true
	for _, v := range b[:n] {
		if v != nvmeSentinel {
			allSentinel = false
		}
		if v != 0 {
			allZero = false
		}
		if !allSentinel && !allZero {
			break
		}
	}
	if allSentinel {
		return fmt.Errorf("buffer no sobrescrito (patrón 0xA5): driver no respondió")
	}
	if allZero {
		return fmt.Errorf("buffer todo ceros: datos no disponibles")
	}
	// Temperatura compuesta bytes 1-2: uint16 Kelvin
	tempK := uint16(b[1]) | uint16(b[2])<<8
	if tempK < 200 || tempK > 400 {
		return fmt.Errorf("temperatura fuera de rango: %dK (esperado 200-400 K)", tempK)
	}
	if b[3] > 100 {
		return fmt.Errorf("available_spare=%d%%>100%%", b[3])
	}
	return nil
}

// validateNvmeIdentify comprueba que el buffer de IDENTIFY CONTROLLER ha sido
// sobrescrito y contiene un número de serie ASCII imprimible y no vacío.
func validateNvmeIdentify(b []byte) (serial, model string, err error) {
	if len(b) < 64 {
		return "", "", fmt.Errorf("buffer demasiado corto (%d bytes)", len(b))
	}
	allSentinel := true
	for _, v := range b[:64] {
		if v != nvmeSentinel {
			allSentinel = false
			break
		}
	}
	if allSentinel {
		return "", "", fmt.Errorf("buffer no sobrescrito (patrón 0xA5)")
	}
	// NVMe IDENTIFY CONTROLLER: bytes 4-23 = Serial Number, 24-63 = Model Number
	serial = strings.TrimSpace(string(b[4:24]))
	model = strings.TrimSpace(string(b[24:64]))
	if serial == "" {
		return "", "", fmt.Errorf("número de serie vacío")
	}
	for _, c := range serial {
		if c < 0x20 || c > 0x7E {
			return "", "", fmt.Errorf("serial contiene bytes no ASCII imprimibles")
		}
	}
	return serial, model, nil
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

	h.AvailableSpare          = int(b[3])
	h.AvailableSpareThreshold = int(b[4]) // NVMe spec byte 4
	h.PercentageUsed          = int(b[5])

	// NVMe spec: 1 Data Unit = 1000 × 512 bytes = 512.000 bytes
	// Para GiB: unidades × 512.000 / 1.073.741.824
	raw := binary.LittleEndian.Uint64(b[32:40]) // DataUnitsRead (128-bit LE, tomamos 8 bytes)
	h.DataUnitsReadGB = raw * 512000 / 1073741824
	raw = binary.LittleEndian.Uint64(b[48:56]) // DataUnitsWritten
	h.DataUnitsWrittenGB = raw * 512000 / 1073741824
	h.PowerCycles     = binary.LittleEndian.Uint64(b[112:120]) // bytes 112-127 (uint128, 8 LSB)
	h.PowerOnHours    = binary.LittleEndian.Uint64(b[128:136])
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
