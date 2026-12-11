package collector

import (
	"strings"

	"github.com/enigma1980/vylax/agent/report"
)

// STORAGE_BUS_TYPE (winioctl.h), mismo valor que MSFT_PhysicalDisk.BusType.
const (
	stBusUnknown    uint16 = 0
	stBusSCSI       uint16 = 1
	stBusATAPI      uint16 = 2
	stBusATA        uint16 = 3
	stBusUSB        uint16 = 7
	stBusRAID       uint16 = 8
	stBusISCSI      uint16 = 9
	stBusSAS        uint16 = 10
	stBusSATA       uint16 = 11
	stBusSD         uint16 = 12
	stBusMMC        uint16 = 13
	stBusVirtual    uint16 = 14
	stBusFileBacked uint16 = 15
	stBusSpaces     uint16 = 16
	stBusNVMe       uint16 = 17
)

// Métodos de lectura ATA, en el orden en que se prueban. El nombre es también la smart_source.
const (
	ataMethodSmartRcv = "ata_smart_rcv"    // SMART_RCV_DRIVE_DATA
	ataMethodAtaPT    = "ata_pass_through" // IOCTL_ATA_PASS_THROUGH
	ataMethodSAT12    = "ata_sat12"        // SCSI ATA PASS-THROUGH (12), 0xA1
	ataMethodSAT16    = "ata_sat16"        // SCSI ATA PASS-THROUGH (16), 0x85
	ataMethodProlific = "ata_prolific"     // comando propietario Prolific 0xD8 (CrystalDiskInfo)
)

// Comandos ATA. Formatos SAT y Prolific según CrystalDiskInfo (AtaSmart.cpp, MIT, (c) hiyohiyo).
const (
	ataCmdIdentify      = 0xEC
	ataCmdSmart         = 0xB0
	smartReadData       = 0xD0
	smartReadThresholds = 0xD1
	smartCylLow         = 0x4F
	smartCylHigh        = 0xC2
	ataDeviceHead       = 0xA0
)

// ataRegs son los registros ATA del comando (28 bits, PIO data-in de 512 bytes).
type ataRegs struct{ Feature, Count, LBALow, CylLow, CylHigh, Command byte }

var ataRegsIdentify = ataRegs{Count: 1, Command: ataCmdIdentify}

func ataRegsSmart(feature byte) ataRegs {
	return ataRegs{Feature: feature, Count: 1, LBALow: 1, CylLow: smartCylLow, CylHigh: smartCylHigh, Command: ataCmdSmart}
}

// ATA PASS-THROUGH (12): protocolo 4 (PIO data-in), T_DIR=1, BYT_BLOK=1, T_LENGTH=2.
func cdbSAT12(r ataRegs) []byte {
	return []byte{0xA1, 0x08, 0x0E, r.Feature, r.Count, r.LBALow, r.CylLow, r.CylHigh,
		ataDeviceHead, r.Command, 0, 0}
}

// ATA PASS-THROUGH (16): byte 13 = DEVICE, 14 = COMMAND, 15 = CONTROL.
func cdbSAT16(r ataRegs) []byte {
	return []byte{0x85, 0x08, 0x0E, 0, r.Feature, 0, r.Count, 0, r.LBALow, 0, r.CylLow, 0, r.CylHigh,
		ataDeviceHead, r.Command, 0}
}

// Prolific (CMD_TYPE_PROLIFIC): D8 15 00 FEAT 06 7B, bytes 6-9 = longitud de
// transferencia big-endian (512), luego COUNT, LBA low/mid/high, DEVICE, COMMAND.
func cdbProlific(r ataRegs) []byte {
	return []byte{0xD8, 0x15, 0x00, r.Feature, 0x06, 0x7B, 0x00, 0x00, 0x02, 0x00,
		r.Count, r.LBALow, r.CylLow, r.CylHigh, ataDeviceHead, r.Command}
}

// busTypeName traduce STORAGE_BUS_TYPE a la etiqueta "bus" del contrato.
func busTypeName(bt uint16) string {
	switch bt {
	case stBusSCSI:
		return "scsi"
	case stBusATA:
		return "ata"
	case stBusUSB:
		return "usb"
	case stBusRAID:
		return "raid"
	case stBusISCSI:
		return "iscsi"
	case stBusSAS:
		return "sas"
	case stBusSATA:
		return "sata"
	case stBusVirtual, stBusFileBacked:
		return "virtual"
	case stBusSpaces:
		return "storage_spaces"
	case stBusNVMe:
		return "nvme"
	default:
		return ""
	}
}

// ataEligibleBus indica si merece la pena probar comandos ATA en el disco.
// Se excluyen NVMe (tiene su propia vía) y los discos virtuales/remotos/tarjetas.
func ataEligibleBus(bt uint16) bool {
	switch bt {
	case stBusNVMe, stBusISCSI, stBusSD, stBusMMC, stBusVirtual, stBusFileBacked, stBusSpaces:
		return false
	}
	return true
}

// ataMethodsFor devuelve los métodos a probar. El comando propietario Prolific solo
// se envía a discos USB o a puentes identificados como Prolific.
func ataMethodsFor(devBus uint16, prolific bool) []string {
	m := []string{ataMethodSmartRcv, ataMethodAtaPT, ataMethodSAT12, ataMethodSAT16}
	if devBus == stBusUSB || prolific {
		m = append(m, ataMethodProlific)
	}
	return m
}

// isProlificBridge detecta el puente USB Prolific por los identificadores que da Windows
// (p. ej. serial "PROLIFICM000000020").
func isProlificBridge(ids ...string) bool {
	for _, s := range ids {
		if strings.Contains(strings.ToUpper(s), "PROLIFIC") {
			return true
		}
	}
	return false
}

// ataBusLabel decide la etiqueta bus real a partir del método que funcionó.
func ataBusLabel(method string, devBus, adapterBus uint16) string {
	if method == ataMethodProlific {
		return "usb_prolific"
	}
	if devBus == stBusUSB {
		return "usb_sat"
	}
	if devBus == stBusRAID || devBus == stBusSAS || devBus == stBusSCSI || adapterBus == stBusRAID {
		return "sata_raid"
	}
	return "sata"
}

// ataIdentity son los campos de identidad de IDENTIFY DEVICE (0xEC).
type ataIdentity struct {
	Serial   string
	Model    string
	Firmware string
}

// ataString decodifica una cadena ATA (bytes intercambiados por palabra).
// Devuelve ok=false si contiene caracteres no imprimibles.
func ataString(b []byte) (string, bool) {
	out := make([]byte, len(b))
	for i := 0; i+1 < len(b); i += 2 {
		out[i], out[i+1] = b[i+1], b[i]
	}
	s := strings.Trim(string(out), " \x00")
	for i := 0; i < len(s); i++ {
		if s[i] < 0x20 || s[i] > 0x7E {
			return "", false
		}
	}
	return s, true
}

// ParseATAIdentify extrae serial (palabras 10-19), firmware (23-26) y modelo (27-46).
// Solo es válido si el modelo es texto imprimible no vacío.
func ParseATAIdentify(buf [512]byte) (ataIdentity, bool) {
	if bufUniform(buf[:]) {
		return ataIdentity{}, false
	}
	model, ok := ataString(buf[54:94])
	if !ok || model == "" {
		return ataIdentity{}, false
	}
	serial, ok := ataString(buf[20:40])
	if !ok {
		serial = ""
	}
	fw, ok := ataString(buf[46:54])
	if !ok {
		fw = ""
	}
	return ataIdentity{Serial: serial, Model: model, Firmware: fw}, true
}

// SMARTDataValid rechaza buffers vacíos o de relleno y exige al menos un atributo.
func SMARTDataValid(values [512]byte) bool {
	if bufUniform(values[:]) {
		return false
	}
	return len(ParseATASMARTBuffers(values, [512]byte{})) > 0
}

func bufUniform(b []byte) bool {
	for _, c := range b[1:] {
		if c != b[0] {
			return false
		}
	}
	return true
}

// resolveATAIdentity decide serial/modelo. El de IDENTIFY manda; el de Windows pasa a
// serial_windows. Si hay puente Prolific sin IDENTIFY, el serial de Windows es del
// puente: no se usa como identidad del disco ni su producto como modelo.
func resolveATAIdentity(winSerial, winModel string, id ataIdentity, idOK, bridge bool) (serial, serialWindows, model, firmware string) {
	serial, model = winSerial, winModel
	if idOK {
		model, firmware = id.Model, id.Firmware
		if id.Serial != "" && id.Serial != winSerial {
			serial, serialWindows = id.Serial, winSerial
		}
		return
	}
	if bridge {
		serial, serialWindows, model = "", winSerial, ""
	}
	return
}

// diskIdentityKey es la clave con la que el servidor identifica el disco.
func diskIdentityKey(serial, serialWindows string) string {
	if serial != "" {
		return serial
	}
	return serialWindows
}

// duplicateKeys devuelve las claves no vacías que aparecen más de una vez.
func duplicateKeys(keys []string) map[string]bool {
	seen := make(map[string]int, len(keys))
	for _, k := range keys {
		if k != "" {
			seen[k]++
		}
	}
	dup := map[string]bool{}
	for k, n := range seen {
		if n > 1 {
			dup[k] = true
		}
	}
	return dup
}

// dedupeDiskHealthIdentities quita la identidad a discos que comparten clave en el mismo
// equipo: es preferible un disco sin identidad a dos discos mezclados en uno.
func dedupeDiskHealthIdentities(disks []report.DiskHealth) []string {
	keys := make([]string, len(disks))
	for i, d := range disks {
		keys[i] = diskIdentityKey(d.Serial, d.SerialWindows)
	}
	dup := duplicateKeys(keys)
	var cleared []string
	for i := range disks {
		if dup[keys[i]] {
			cleared = append(cleared, keys[i])
			disks[i].Serial, disks[i].SerialWindows = "", ""
		}
	}
	return cleared
}

// dedupePhysicalDiskIdentities aplica la misma regla al inventario.
func dedupePhysicalDiskIdentities(disks []report.PhysicalDisk) []string {
	keys := make([]string, len(disks))
	for i, d := range disks {
		keys[i] = diskIdentityKey(d.Serial, d.SerialWindows)
	}
	dup := duplicateKeys(keys)
	var cleared []string
	for i := range disks {
		if dup[keys[i]] {
			cleared = append(cleared, keys[i])
			disks[i].Serial, disks[i].SerialWindows = "", ""
		}
	}
	return cleared
}
