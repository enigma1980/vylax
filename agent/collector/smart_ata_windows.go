//go:build windows

package collector

import (
	"encoding/binary"
	"errors"
	"fmt"
	"strings"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Lectura ATA (SMART + IDENTIFY) para discos no NVMe. Los formatos de los comandos
// Prolific y SAT siguen CrystalDiskInfo (AtaSmart.cpp, licencia MIT, (c) hiyohiyo).

const (
	ioctlSmartRcvDriveData uint32 = 0x0007C088 // = DFP_RECEIVE_DRIVE_DATA
	ioctlAtaPassThrough    uint32 = 0x0004D02C
	ioctlScsiPassThrough   uint32 = 0x0004D004
	storageAdapterProperty uint32 = 1

	ataTimeoutSec  uint32 = 2
	ataFlagsDataIn        = 0x02
)

type ataTransportFn func(h windows.Handle, r ataRegs) ([512]byte, error)

func ataTransport(method string) ataTransportFn {
	switch method {
	case ataMethodSmartRcv:
		return ataViaSmartRcv
	case ataMethodAtaPT:
		return ataViaAtaPassThrough
	case ataMethodSAT12:
		return func(h windows.Handle, r ataRegs) ([512]byte, error) { return scsiDataIn(h, cdbSAT12(r)) }
	case ataMethodSAT16:
		return func(h windows.Handle, r ataRegs) ([512]byte, error) { return scsiDataIn(h, cdbSAT16(r)) }
	case ataMethodProlific:
		return func(h windows.Handle, r ataRegs) ([512]byte, error) { return scsiDataIn(h, cdbProlific(r)) }
	}
	return nil
}

// ─── SMART_RCV_DRIVE_DATA ─────────────────────────────────────────────────────

func ataViaSmartRcv(h windows.Handle, r ataRegs) ([512]byte, error) {
	// SENDCMDINPARAMS sin el byte bBuffer[1]: cBufferSize(4) + IDEREGS(8) + resto.
	var in [32]byte
	binary.LittleEndian.PutUint32(in[0:], 512)
	in[4], in[5], in[6], in[7], in[8], in[9], in[10] =
		r.Feature, r.Count, r.LBALow, r.CylLow, r.CylHigh, ataDeviceHead, r.Command

	// SENDCMDOUTPARAMS: cBufferSize(4) + DRIVERSTATUS(12) + bBuffer[512].
	var out [528]byte
	var ret uint32
	if err := windows.DeviceIoControl(h, ioctlSmartRcvDriveData,
		&in[0], uint32(len(in)), &out[0], uint32(len(out)), &ret, nil); err != nil {
		return [512]byte{}, winErr(err)
	}
	if out[4] != 0 {
		return [512]byte{}, fmt.Errorf("bDriverError=%d bIDEError=0x%02X", out[4], out[5])
	}
	var res [512]byte
	copy(res[:], out[16:])
	return res, nil
}

// ─── IOCTL_ATA_PASS_THROUGH ───────────────────────────────────────────────────

type ataPassThroughEx struct {
	Length             uint16
	AtaFlags           uint16
	PathId             uint8
	TargetId           uint8
	Lun                uint8
	ReservedAsUchar    uint8
	DataTransferLength uint32
	TimeOutValue       uint32
	ReservedAsUlong    uint32
	DataBufferOffset   uintptr
	PreviousTaskFile   [8]uint8
	CurrentTaskFile    [8]uint8
}

type ataPassThroughExWithBuffers struct {
	Apt    ataPassThroughEx
	Filler uint32
	Buf    [512]byte
}

func ataViaAtaPassThrough(h windows.Handle, r ataRegs) ([512]byte, error) {
	var b ataPassThroughExWithBuffers
	b.Apt.Length = uint16(unsafe.Sizeof(b.Apt))
	b.Apt.AtaFlags = ataFlagsDataIn
	b.Apt.DataTransferLength = 512
	b.Apt.TimeOutValue = ataTimeoutSec
	b.Apt.DataBufferOffset = unsafe.Offsetof(b.Buf)
	tf := &b.Apt.CurrentTaskFile
	tf[0], tf[1], tf[2], tf[3], tf[4], tf[5], tf[6] =
		r.Feature, r.Count, r.LBALow, r.CylLow, r.CylHigh, ataDeviceHead, r.Command

	size := uint32(unsafe.Sizeof(b))
	p := (*byte)(unsafe.Pointer(&b))
	var ret uint32
	if err := windows.DeviceIoControl(h, ioctlAtaPassThrough, p, size, p, size, &ret, nil); err != nil {
		return [512]byte{}, winErr(err)
	}
	if status := b.Apt.CurrentTaskFile[6]; status&0x01 != 0 {
		return [512]byte{}, fmt.Errorf("ATA status=0x%02X error=0x%02X", status, b.Apt.CurrentTaskFile[0])
	}
	return b.Buf, nil
}

// ─── IOCTL_SCSI_PASS_THROUGH (SAT y Prolific) ─────────────────────────────────

type scsiPassThrough struct {
	Length             uint16
	ScsiStatus         uint8
	PathId             uint8
	TargetId           uint8
	Lun                uint8
	CdbLength          uint8
	SenseInfoLength    uint8
	DataIn             uint8
	DataTransferLength uint32
	TimeOutValue       uint32
	DataBufferOffset   uintptr
	SenseInfoOffset    uint32
	Cdb                [16]uint8
}

type sptWithBuffers struct {
	Spt   scsiPassThrough
	Sense [32]byte
	Data  [512]byte
}

func init() {
	// Comprobación del layout C de SCSI_PASS_THROUGH y ATA_PASS_THROUGH_EX.
	ptr := unsafe.Sizeof(uintptr(0))
	wantSpt, wantCdb, wantApt := uintptr(56), uintptr(36), uintptr(48)
	if ptr == 4 {
		wantSpt, wantCdb, wantApt = 44, 28, 40
	}
	var s scsiPassThrough
	var a ataPassThroughEx
	if unsafe.Sizeof(s) != wantSpt || unsafe.Offsetof(s.Cdb) != wantCdb || unsafe.Sizeof(a) != wantApt {
		panic(fmt.Sprintf("layout pass-through inesperado: spt=%d cdb@%d apt=%d",
			unsafe.Sizeof(s), unsafe.Offsetof(s.Cdb), unsafe.Sizeof(a)))
	}
}

func scsiDataIn(h windows.Handle, cdb []byte) ([512]byte, error) {
	var b sptWithBuffers
	b.Spt.Length = uint16(unsafe.Sizeof(b.Spt))
	b.Spt.CdbLength = uint8(len(cdb))
	b.Spt.SenseInfoLength = uint8(len(b.Sense))
	b.Spt.DataIn = 1 // SCSI_IOCTL_DATA_IN
	b.Spt.DataTransferLength = uint32(len(b.Data))
	b.Spt.TimeOutValue = ataTimeoutSec
	b.Spt.DataBufferOffset = unsafe.Offsetof(b.Data)
	b.Spt.SenseInfoOffset = uint32(unsafe.Offsetof(b.Sense))
	copy(b.Spt.Cdb[:], cdb)

	size := uint32(unsafe.Sizeof(b))
	p := (*byte)(unsafe.Pointer(&b))
	var ret uint32
	if err := windows.DeviceIoControl(h, ioctlScsiPassThrough, p, size, p, size, &ret, nil); err != nil {
		return [512]byte{}, winErr(err)
	}
	if b.Spt.ScsiStatus != 0 {
		return [512]byte{}, fmt.Errorf("SCSI status=0x%02X %s", b.Spt.ScsiStatus, senseString(b.Sense[:]))
	}
	if b.Spt.DataTransferLength < 512 {
		return [512]byte{}, fmt.Errorf("transferidos %d bytes de 512", b.Spt.DataTransferLength)
	}
	return b.Data, nil
}

func senseString(s []byte) string {
	switch s[0] & 0x7F {
	case 0x70, 0x71:
		return fmt.Sprintf("sense key=0x%X ASC=0x%02X ASCQ=0x%02X", s[2]&0x0F, s[12], s[13])
	case 0x72, 0x73:
		return fmt.Sprintf("sense key=0x%X ASC=0x%02X ASCQ=0x%02X", s[1]&0x0F, s[2], s[3])
	}
	return "sin sense"
}

// ─── Descriptores de Windows ──────────────────────────────────────────────────

// readStorageIDs devuelve vendor y producto de STORAGE_DEVICE_DESCRIPTOR
// (VendorIdOffset en 12, ProductIdOffset en 16).
func readStorageIDs(h windows.Handle) (vendor, product string) {
	buf := make([]byte, 1024)
	binary.LittleEndian.PutUint32(buf[0:], storageDeviceProperty)
	var ret uint32
	if err := windows.DeviceIoControl(h, ioctlStorageQueryProperty,
		&buf[0], 8, &buf[0], uint32(len(buf)), &ret, nil); err != nil || ret < 36 {
		return "", ""
	}
	str := func(off uint32) string {
		if off == 0 || off >= ret {
			return ""
		}
		return strings.TrimSpace(readNullTerminatedASCII(buf[off:ret]))
	}
	return str(binary.LittleEndian.Uint32(buf[12:16])), str(binary.LittleEndian.Uint32(buf[16:20]))
}

// readAdapterBusType devuelve el BusType de STORAGE_ADAPTER_DESCRIPTOR (offset 24).
// Con Intel RST en modo RAID el adaptador informa RAID aunque el disco diga SATA.
func readAdapterBusType(h windows.Handle) uint16 {
	buf := make([]byte, 64)
	binary.LittleEndian.PutUint32(buf[0:], storageAdapterProperty)
	var ret uint32
	if err := windows.DeviceIoControl(h, ioctlStorageQueryProperty,
		&buf[0], 8, &buf[0], uint32(len(buf)), &ret, nil); err != nil || ret < 25 {
		return stBusUnknown
	}
	return uint16(buf[24])
}

// ─── Cascada ──────────────────────────────────────────────────────────────────

type ataAttempt struct {
	Method string `json:"method"`
	Step   string `json:"step"` // open | smart_data | identify | smart_thresholds
	OK     bool   `json:"ok"`
	Error  string `json:"error,omitempty"`
}

type ataReadResult struct {
	Method       string // método que funcionó; "" si ninguno
	Fields       ataSmartFields
	Identity     ataIdentity
	IdentityOK   bool
	Vendor       string // de Windows (puede ser el del puente)
	Product      string
	AdapterBus   uint16
	Prolific     bool
	AccessDenied bool
	Attempts     []ataAttempt
}

// readATA prueba los métodos en orden hasta que uno devuelve datos válidos.
// Con wantSMART=false solo busca IDENTIFY (identidad para el inventario).
func readATA(deviceNum string, devBus uint16, winSerial string, wantSMART bool) ataReadResult {
	var res ataReadResult
	h, err := openPhysDrive(deviceNum, windows.GENERIC_READ|windows.GENERIC_WRITE)
	if err != nil {
		res.AccessDenied = errors.Is(err, windows.ERROR_ACCESS_DENIED)
		res.Attempts = append(res.Attempts, ataAttempt{Step: "open", Error: winErr(err).Error()})
		return res
	}
	defer windows.CloseHandle(h) //nolint:errcheck

	res.Vendor, res.Product = readStorageIDs(h)
	res.AdapterBus = readAdapterBusType(h)
	res.Prolific = isProlificBridge(winSerial, res.Vendor, res.Product)

	record := func(m, step string, err error) {
		a := ataAttempt{Method: m, Step: step, OK: err == nil}
		if err != nil {
			a.Error = err.Error()
		}
		res.Attempts = append(res.Attempts, a)
	}
	identify := func(m string, do ataTransportFn) bool {
		buf, err := do(h, ataRegsIdentify)
		if err == nil {
			if id, ok := ParseATAIdentify(buf); ok {
				res.Identity, res.IdentityOK = id, true
			} else {
				err = errors.New("IDENTIFY sin modelo legible")
			}
		}
		record(m, "identify", err)
		return err == nil
	}

	denied, tried := 0, 0
	for _, m := range ataMethodsFor(devBus, res.Prolific) {
		do := ataTransport(m)
		if !wantSMART {
			tried++
			if identify(m, do) {
				res.Method = m
				return res
			}
			continue
		}

		tried++
		vals, err := do(h, ataRegsSmart(smartReadData))
		if err == nil && !SMARTDataValid(vals) {
			err = errors.New("datos SMART vacíos o sin atributos")
		}
		record(m, "smart_data", err)
		if err != nil {
			if errors.Is(err, windows.ERROR_ACCESS_DENIED) {
				denied++
			}
			continue
		}

		res.Method = m
		identify(m, do)
		thr, err := do(h, ataRegsSmart(smartReadThresholds))
		record(m, "smart_thresholds", err)
		if err != nil {
			thr = [512]byte{} // sin umbrales no se evalúa predict_failure
		}
		model := res.Identity.Model
		if !res.IdentityOK && !res.Prolific {
			model = res.Product
		}
		res.Fields = MapATAAttributes(ParseATASMARTBuffers(vals, thr), model)
		return res
	}
	res.AccessDenied = tried > 0 && denied == tried
	return res
}

// winErr añade el código Win32 al mensaje localizado para que el diagnóstico sea exacto.
func winErr(err error) error {
	var errno windows.Errno
	if errors.As(err, &errno) {
		return fmt.Errorf("%w (Win32 %d)", errno, uint32(errno))
	}
	return err
}
