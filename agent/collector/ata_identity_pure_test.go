package collector

import (
	"testing"

	"github.com/enigma1980/vylax/agent/report"
)

// putATAString escribe s como cadena ATA (bytes intercambiados por palabra, relleno con espacios).
func putATAString(dst []byte, s string) {
	b := make([]byte, len(dst))
	for i := range b {
		b[i] = ' '
	}
	copy(b, s)
	for i := 0; i+1 < len(b); i += 2 {
		dst[i], dst[i+1] = b[i+1], b[i]
	}
}

func identifyBuf(serial, fw, model string) [512]byte {
	var buf [512]byte
	putATAString(buf[20:40], serial)
	putATAString(buf[46:54], fw)
	putATAString(buf[54:94], model)
	return buf
}

func TestParseATAIdentify_Kingston(t *testing.T) {
	id, ok := ParseATAIdentify(identifyBuf("50026B7784A1B2C3", "SBFKB1D2", "KINGSTON SA400S37240G"))
	if !ok {
		t.Fatal("IDENTIFY válido rechazado")
	}
	if id.Serial != "50026B7784A1B2C3" || id.Firmware != "SBFKB1D2" || id.Model != "KINGSTON SA400S37240G" {
		t.Fatalf("identidad incorrecta: %+v", id)
	}
	if !isKingstonSA400(id.Model) {
		t.Error("el modelo de IDENTIFY con prefijo KINGSTON debe reconocerse como SA400")
	}
}

func TestParseATAIdentify_InvalidBuffers(t *testing.T) {
	var zero, ff [512]byte
	for i := range ff {
		ff[i] = 0xFF
	}
	for name, b := range map[string][512]byte{"ceros": zero, "0xFF": ff} {
		if _, ok := ParseATAIdentify(b); ok {
			t.Errorf("buffer %s aceptado como IDENTIFY", name)
		}
	}
	bad := identifyBuf("X", "1", "MODEL")
	bad[55] = 0x01 // carácter de control en el modelo
	if _, ok := ParseATAIdentify(bad); ok {
		t.Error("modelo con caracteres no imprimibles aceptado")
	}
}

func TestSMARTDataValid(t *testing.T) {
	var zero [512]byte
	if SMARTDataValid(zero) {
		t.Error("buffer vacío aceptado")
	}
	var v [512]byte
	v[2], v[5] = 0x09, 100 // atributo 09 con current=100
	if !SMARTDataValid(v) {
		t.Error("buffer con un atributo rechazado")
	}
}

func TestBusTypeName_WindowsEnum(t *testing.T) {
	cases := map[uint16]string{7: "usb", 11: "sata", 8: "raid", 10: "sas", 15: "virtual", 17: "nvme"}
	for bt, want := range cases {
		if got := busTypeName(bt); got != want {
			t.Errorf("BusType %d: %q, esperado %q", bt, got, want)
		}
	}
}

func TestATAMethodsOrder(t *testing.T) {
	sata := ataMethodsFor(stBusSATA, false)
	want := []string{ataMethodSmartRcv, ataMethodAtaPT, ataMethodSAT12, ataMethodSAT16}
	if len(sata) != len(want) {
		t.Fatalf("SATA: %v", sata)
	}
	for i := range want {
		if sata[i] != want[i] {
			t.Fatalf("orden SATA: %v", sata)
		}
	}
	usb := ataMethodsFor(stBusUSB, false)
	if usb[len(usb)-1] != ataMethodProlific {
		t.Errorf("USB debe acabar probando Prolific: %v", usb)
	}
	if !isProlificBridge("PROLIFICM000000020") {
		t.Error("serial Prolific no detectado")
	}
}

func TestATABusLabel(t *testing.T) {
	cases := []struct {
		method       string
		dev, adapter uint16
		want         string
	}{
		{ataMethodProlific, stBusUSB, stBusUSB, "usb_prolific"},
		{ataMethodSAT12, stBusUSB, stBusUSB, "usb_sat"},
		{ataMethodSmartRcv, stBusSATA, stBusRAID, "sata_raid"},
		{ataMethodAtaPT, stBusSAS, stBusSAS, "sata_raid"},
		{ataMethodSmartRcv, stBusSATA, stBusSATA, "sata"},
	}
	for _, c := range cases {
		if got := ataBusLabel(c.method, c.dev, c.adapter); got != c.want {
			t.Errorf("%s dev=%d adapter=%d: %q, esperado %q", c.method, c.dev, c.adapter, got, c.want)
		}
	}
}

func TestResolveATAIdentity(t *testing.T) {
	id := ataIdentity{Serial: "50026B77", Model: "KINGSTON SA400S37240G", Firmware: "SBFK"}

	s, sw, m, fw := resolveATAIdentity("PROLIFICM000000020", "USB DISK", id, true, true)
	if s != "50026B77" || sw != "PROLIFICM000000020" || m != id.Model || fw != "SBFK" {
		t.Errorf("IDENTIFY por puente: %q %q %q %q", s, sw, m, fw)
	}

	// Sin IDENTIFY detrás de Prolific: el serial del puente no es identidad del disco.
	s, sw, m, _ = resolveATAIdentity("PROLIFICM000000020", "USB DISK", ataIdentity{}, false, true)
	if s != "" || sw != "PROLIFICM000000020" || m != "" {
		t.Errorf("puente sin IDENTIFY: %q %q %q", s, sw, m)
	}

	// SATA sin IDENTIFY: se conserva lo de Windows.
	s, sw, _, _ = resolveATAIdentity("1504F0021170", "CT240BX100SSD1", ataIdentity{}, false, false)
	if s != "1504F0021170" || sw != "" {
		t.Errorf("SATA sin IDENTIFY: %q %q", s, sw)
	}

	// Mismo serial en IDENTIFY y Windows: sin serial_windows.
	_, sw, _, _ = resolveATAIdentity("50026B77", "", id, true, false)
	if sw != "" {
		t.Errorf("serial_windows debe quedar vacío si coincide: %q", sw)
	}
}

func TestDedupeDiskIdentities_TwoBridges(t *testing.T) {
	// Dos discos tras dos puentes con el mismo identificador: ninguno conserva identidad.
	disks := []report.DiskHealth{
		{Serial: "", SerialWindows: "BRIDGE0001"},
		{Serial: "", SerialWindows: "BRIDGE0001"},
		{Serial: "REAL-A", SerialWindows: "PROLIFICM000000020"},
		{Serial: "REAL-B", SerialWindows: "PROLIFICM000000021"},
	}
	cleared := dedupeDiskHealthIdentities(disks)
	if len(cleared) != 2 {
		t.Fatalf("se esperaban 2 discos sin identidad, %v", cleared)
	}
	if disks[0].SerialWindows != "" || disks[1].SerialWindows != "" {
		t.Error("los duplicados deben quedar sin identidad")
	}
	if disks[2].Serial != "REAL-A" || disks[3].Serial != "REAL-B" {
		t.Error("los discos con serial real distinto no deben tocarse")
	}

	inv := []report.PhysicalDisk{{Serial: "X"}, {Serial: "X"}, {Serial: "Y"}}
	if c := dedupePhysicalDiskIdentities(inv); len(c) != 2 || inv[2].Serial != "Y" {
		t.Errorf("inventario: %v %+v", c, inv)
	}
}

func TestCDBLayouts(t *testing.T) {
	r := ataRegsSmart(smartReadData)
	c16 := cdbSAT16(r)
	if len(c16) != 16 || c16[13] != ataDeviceHead || c16[14] != ataCmdSmart || c16[10] != smartCylLow || c16[12] != smartCylHigh {
		t.Errorf("SAT16 mal formado: % X", c16)
	}
	c12 := cdbSAT12(r)
	if len(c12) != 12 || c12[8] != ataDeviceHead || c12[9] != ataCmdSmart || c12[3] != smartReadData {
		t.Errorf("SAT12 mal formado: % X", c12)
	}
	pl := cdbProlific(ataRegsIdentify)
	want := []byte{0xD8, 0x15, 0x00, 0x00, 0x06, 0x7B, 0x00, 0x00, 0x02, 0x00, 0x01, 0x00, 0x00, 0x00, 0xA0, 0xEC}
	for i := range want {
		if pl[i] != want[i] {
			t.Fatalf("Prolific IDENTIFY distinto de CrystalDiskInfo: % X", pl)
		}
	}
}
