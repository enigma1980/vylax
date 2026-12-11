//go:build windows

package collector

import (
	"encoding/binary"
	"fmt"
	"log"
	"strings"
	"unsafe"

	"golang.org/x/sys/windows"
)

// ─── Constantes ATA SMART ─────────────────────────────────────────────────────

const (
	// SMART_RCV_DRIVE_DATA = CTL_CODE(IOCTL_DISK_BASE=7, 0x0022, METHOD_BUFFERED=0, FILE_READ_ACCESS|FILE_WRITE_ACCESS=3)
	// = (7 << 16) | (3 << 14) | (0x22 << 2) | 0 = 0x0007C088
	smartRcvDriveData uint32 = 0x0007C088

	// IOCTL_SCSI_PASS_THROUGH_DIRECT = CTL_CODE(FILE_DEVICE_CONTROLLER=4, 0x0405, METHOD_BUFFERED=0, FILE_READ_ACCESS|FILE_WRITE_ACCESS=3)
	// = (4 << 16) | (3 << 14) | (0x405 << 2) | 0 = 0x0004D014
	ioctlScsiPassThroughDirect uint32 = 0x0004D014

	smartCmdReadData       = 0xD0 // SMART READ DATA (atributos)
	smartCmdReadThresholds = 0xD1 // SMART READ THRESHOLDS
	smartMagicCylLow       = 0x4F
	smartMagicCylHigh      = 0xC2
	smartCmd               = 0xB0 // comando ATA SMART

	// Tamaño de SCSI_PASS_THROUGH_DIRECT en Windows x64
	spthDirectSize = 56
	senseBufferLen = 32
)

// ─── Lectura de modelo por STORAGE_DEVICE_DESCRIPTOR ─────────────────────────

// readATAModel lee el modelo del disco de STORAGE_DEVICE_DESCRIPTOR.
func readATAModel(deviceNum string) string {
	h, err := openPhysDrive(deviceNum, windows.GENERIC_READ)
	if err != nil {
		return ""
	}
	defer windows.CloseHandle(h) //nolint:errcheck

	const bufSize uint32 = 1024
	buf := make([]byte, bufSize)
	binary.LittleEndian.PutUint32(buf[0:], storageDeviceProperty)

	var bytesReturned uint32
	if err := windows.DeviceIoControl(h, ioctlStorageQueryProperty,
		&buf[0], 8, &buf[0], bufSize, &bytesReturned, nil); err != nil {
		return ""
	}
	if bytesReturned < 36 {
		return ""
	}
	// STORAGE_DEVICE_DESCRIPTOR: offset 28 = ProductIdOffset
	modelOff := binary.LittleEndian.Uint32(buf[28:32])
	if modelOff == 0 || modelOff >= bufSize {
		return ""
	}
	raw := strings.TrimSpace(readNullTerminatedASCII(buf[modelOff:]))
	return strings.ToUpper(raw)
}

// ─── Método 1: SMART_RCV_DRIVE_DATA (SATA nativo) ────────────────────────────

// sendSmartCmd envía un comando SMART al disco y devuelve el buffer de 512 bytes resultante.
func sendSmartCmd(h windows.Handle, feature byte) ([512]byte, error) {
	// SENDCMDINPARAMS (32 bytes): cBufferSize(4) + IDEREGS(7) + bDriveNumber(1) + bReserved[3](3) + dwReserved[4](16) + bBuffer[1](1)
	var in [32]byte
	binary.LittleEndian.PutUint32(in[0:], 512)   // cBufferSize
	in[4] = feature                               // IDEREGS.bFeaturesReg: D0 o D1
	in[5] = 1                                     // IDEREGS.bSectorCountReg
	in[6] = 1                                     // IDEREGS.bSectorNumberReg
	in[7] = smartMagicCylLow                      // IDEREGS.bCylLowReg
	in[8] = smartMagicCylHigh                     // IDEREGS.bCylHighReg
	in[9] = 0xA0                                  // IDEREGS.bDriveHeadReg (device 0)
	in[10] = smartCmd                             // IDEREGS.bCommandReg: 0xB0

	// SENDCMDOUTPARAMS: cBufferSize(4) + DRIVERSTATUS(12) + bBuffer[512] = 528 bytes
	const outSize = 528
	var out [outSize]byte
	var bytesReturned uint32
	if err := windows.DeviceIoControl(h, smartRcvDriveData,
		&in[0], 32, &out[0], outSize, &bytesReturned, nil); err != nil {
		return [512]byte{}, fmt.Errorf("SMART_RCV_DRIVE_DATA feature=%02X: %w", feature, err)
	}

	// Comprobar DriverStatus.bDriverError (offset 4+1 = byte 5 del output... espera)
	// SENDCMDOUTPARAMS: [0:4] cBufferSize, [4:16] DRIVERSTATUS, [16:528] bBuffer
	// DRIVERSTATUS: [0] bDriverError, [1] bIDEError
	if out[4] != 0 {
		return [512]byte{}, fmt.Errorf("SMART_RCV_DRIVE_DATA: bDriverError=%d bIDEError=%d", out[4], out[5])
	}

	var result [512]byte
	copy(result[:], out[16:528])
	return result, nil
}

// ReadATASMARTDirect lee los atributos SMART de un disco SATA nativo.
// Devuelve (fields, model, error).
func ReadATASMARTDirect(deviceNum string) (ataSmartFields, string, error) {
	h, err := openPhysDrive(deviceNum, windows.GENERIC_READ|windows.GENERIC_WRITE)
	if err != nil {
		return ataSmartFields{}, "", fmt.Errorf("abrir PhysicalDrive%s: %w", deviceNum, err)
	}
	defer windows.CloseHandle(h) //nolint:errcheck

	valBuf, err := sendSmartCmd(h, smartCmdReadData)
	if err != nil {
		return ataSmartFields{}, "", err
	}
	thrBuf, err := sendSmartCmd(h, smartCmdReadThresholds)
	if err != nil {
		// Thresholds fallaron: usar buffer vacío (sin umbrales → no predict_failure)
		log.Printf("aviso SMART: disco %s: thresholds: %v (continuando sin umbrales)", deviceNum, err)
		thrBuf = [512]byte{}
	}

	attrs := ParseATASMARTBuffers(valBuf, thrBuf)
	model := readATAModel(deviceNum)
	fields := MapATAAttributes(attrs, model)
	return fields, model, nil
}

// ─── Método 2: ATA PASS-THROUGH (USB SAT) ────────────────────────────────────

// scsiPassThroughDirect representa SCSI_PASS_THROUGH_DIRECT para Windows x64 (56 bytes).
// Layout manual para x64 con padding explícito.
type scsiPassThroughDirect struct {
	Length             uint16
	ScsiStatus         uint8
	PathId             uint8
	TargetId           uint8
	Lun                uint8
	CdbLength          uint8
	SenseInfoLength    uint8
	DataIn             uint8
	_                  [7]uint8  // padding para alinear DataTransferLength a offset 16
	DataTransferLength uint32
	TimeOutValue       uint32
	DataBuffer         uintptr  // PVOID (8 bytes en x64)
	SenseInfoOffset    uint32
	_                  [4]uint8 // padding para alinear Cdb a offset 40
	Cdb                [16]uint8
}

func init() {
	// Verificar en tiempo de compilación que el tamaño es 56 bytes.
	const want = 56
	if unsafe.Sizeof(scsiPassThroughDirect{}) != want {
		panic(fmt.Sprintf("scsiPassThroughDirect: tamaño %d, esperado %d", unsafe.Sizeof(scsiPassThroughDirect{}), want))
	}
}

// sendATAPassThrough envía un ATA PASS-THROUGH por USB SAT con CDB de 12 o 16 bytes.
// Devuelve el buffer de datos de 512 bytes.
func sendATAPassThrough(h windows.Handle, feature byte, cdbLen int) ([512]byte, error) {
	dataBuf := make([]byte, 512)

	// Buffer = SCSI_PASS_THROUGH_DIRECT (56) + sense (32)
	spthBuf := make([]byte, spthDirectSize+senseBufferLen)

	spth := (*scsiPassThroughDirect)(unsafe.Pointer(&spthBuf[0]))
	spth.Length = spthDirectSize
	spth.CdbLength = uint8(cdbLen)
	spth.SenseInfoLength = senseBufferLen
	spth.DataIn = 1 // SCSI_IOCTL_DATA_IN
	spth.DataTransferLength = 512
	spth.TimeOutValue = 10
	spth.DataBuffer = uintptr(unsafe.Pointer(&dataBuf[0]))
	spth.SenseInfoOffset = spthDirectSize // sense buffer sigue al struct

	// ATA PASS-THROUGH (12) = opcode 0xA1
	// ATA PASS-THROUGH (16) = opcode 0x85
	if cdbLen == 12 {
		spth.Cdb[0] = 0xA1 // ATA PASS-THROUGH (12)
		spth.Cdb[1] = 0x08 // Protocol=4 (PIO Data-In) << 1
		spth.Cdb[2] = 0x0E // T_DIR=1, BYT_BLOK=1, T_LENGTH=2
		spth.Cdb[3] = feature
		spth.Cdb[4] = 1               // sector count
		spth.Cdb[5] = 1               // sector number
		spth.Cdb[6] = smartMagicCylLow
		spth.Cdb[7] = smartMagicCylHigh
		spth.Cdb[8] = 0xA0            // device
		spth.Cdb[9] = smartCmd        // 0xB0
	} else {
		spth.Cdb[0] = 0x85 // ATA PASS-THROUGH (16)
		spth.Cdb[1] = 0x08 // Protocol=4 (PIO Data-In) << 1
		spth.Cdb[2] = 0x0E // T_DIR=1, BYT_BLOK=1, T_LENGTH=2
		spth.Cdb[3] = 0
		spth.Cdb[4] = feature
		spth.Cdb[5] = 0
		spth.Cdb[6] = 1               // sector count
		spth.Cdb[7] = 0
		spth.Cdb[8] = 1               // LBA low
		spth.Cdb[9] = 0
		spth.Cdb[10] = smartMagicCylLow
		spth.Cdb[11] = 0
		spth.Cdb[12] = smartMagicCylHigh
		spth.Cdb[13] = 0
		spth.Cdb[14] = 0xA0           // device
		spth.Cdb[15] = smartCmd       // 0xB0
	}

	var bytesReturned uint32
	if err := windows.DeviceIoControl(h, ioctlScsiPassThroughDirect,
		&spthBuf[0], uint32(len(spthBuf)), &spthBuf[0], uint32(len(spthBuf)),
		&bytesReturned, nil); err != nil {
		return [512]byte{}, fmt.Errorf("SCSI_PASS_THROUGH_DIRECT cdbLen=%d feature=%02X: %w", cdbLen, feature, err)
	}

	// Verificar SCSI status (byte 2 del struct devuelto)
	if spth.ScsiStatus != 0 {
		return [512]byte{}, fmt.Errorf("SCSI status=%d", spth.ScsiStatus)
	}

	var result [512]byte
	copy(result[:], dataBuf)
	return result, nil
}

// ReadATASMARTUSB intenta leer SMART de un disco USB SAT.
// Prueba ATA PASS-THROUGH de 12 bytes; si falla, prueba 16 bytes.
func ReadATASMARTUSB(deviceNum string) (ataSmartFields, string, error) {
	h, err := openPhysDrive(deviceNum, windows.GENERIC_READ|windows.GENERIC_WRITE)
	if err != nil {
		return ataSmartFields{}, "", fmt.Errorf("abrir PhysicalDrive%s: %w", deviceNum, err)
	}
	defer windows.CloseHandle(h) //nolint:errcheck

	var valBuf [512]byte
	cdbUsed := 0

	for _, cdbLen := range []int{12, 16} {
		valBuf, err = sendATAPassThrough(h, smartCmdReadData, cdbLen)
		if err == nil {
			cdbUsed = cdbLen
			break
		}
		log.Printf("aviso SMART USB: disco %s: ATA PT %d bytes: %v", deviceNum, cdbLen, err)
	}
	if cdbUsed == 0 {
		return ataSmartFields{}, "", fmt.Errorf("ATA PASS-THROUGH (12 y 16 bytes) fallaron para PhysicalDrive%s", deviceNum)
	}

	thrBuf, err := sendATAPassThrough(h, smartCmdReadThresholds, cdbUsed)
	if err != nil {
		log.Printf("aviso SMART USB: disco %s: thresholds: %v (continuando sin umbrales)", deviceNum, err)
		thrBuf = [512]byte{}
	}

	attrs := ParseATASMARTBuffers(valBuf, thrBuf)
	model := readATAModel(deviceNum)
	fields := MapATAAttributes(attrs, model)
	return fields, model, nil
}
