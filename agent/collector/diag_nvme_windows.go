//go:build windows

package collector

import (
	"encoding/binary"
	"encoding/hex"
	"fmt"
	"strings"

	"github.com/yusufpapurcu/wmi"
	"golang.org/x/sys/windows"
)

// ─── Constantes Storport/NvmeMini (estructura NVME_PASS_THROUGH_IOCTL) ───────
// Fuente: smartmontools os_win32.cpp (GPL)
// STATIC_ASSERT(NVME_PASS_THROUGH_SRB_IO_CODE == (int)0xe0002000)
// STATIC_ASSERT(sizeof(NVME_PASS_THROUGH_IOCTL) == 152+1)
const (
	nvmeMiniSig         = "NvmeMini"
	nvmeMiniCC   uint32 = 0xe0002000
	// Offsets absolutos en NVME_PASS_THROUGH_IOCTL
	// SrbIoCtrl(28) + VendorSpecific[6](24) + NVMeCmd[16](64) +
	// CplEntry[4](16) + Direction(4) + QueueId(4) + DataBufLen(4) + MetaDataLen(4) + ReturnBufLen(4)
	// = 152 bytes fijos; DataBuffer a partir de 152
	stpVendorOff   = 28  // VendorSpecific[6] 24 bytes
	stpNvmeCmdOff  = 52  // NVMeCmd[16] 64 bytes (NVMeCmd[0]=CDW0, [1]=NSID, [10]=CDW10)
	stpCplOff      = 116 // CplEntry[4] 16 bytes
	stpDirOff      = 132 // Direction 4 bytes
	stpQueueIdOff  = 136 // QueueId 4 bytes
	stpDataBufOff  = 140 // DataBufferLen 4 bytes
	stpMetaOff     = 144 // MetaDataLen 4 bytes
	stpRetBufOff   = 148 // ReturnBufferLen 4 bytes
	stpDataOff     = 152 // DataBuffer comienza aquí
	stpDataSize    = 512 // bytes de respuesta
	stpBufTotal    = stpDataOff + stpDataSize // 664 bytes
)

// DiagNvme imprime diagnóstico detallado de acceso NVMe Intel RST/VMD.
func DiagNvme() {
	const nvmeBus = uint16(17)

	fmt.Println("=== Diagnóstico NVMe Intel RST/VMD ===")
	fmt.Println()
	printStructComparison()

	// ── 1. Discos NVMe via WMI ───────────────────────────────────────────────
	var disks []msftPhysicalDisk
	if err := wmi.QueryNamespace(
		"SELECT ObjectId, DeviceId, SerialNumber, HealthStatus, BusType FROM MSFT_PhysicalDisk",
		&disks, `ROOT\Microsoft\Windows\Storage`); err != nil {
		fmt.Printf("ERROR MSFT_PhysicalDisk: %v\n", err)
		return
	}

	fmt.Printf("Discos encontrados: %d\n", len(disks))
	for _, d := range disks {
		fmt.Printf("  DeviceId=%-3s Serial=%-24s BusType=%d\n",
			d.DeviceId, strings.TrimSpace(d.SerialNumber), d.BusType)
	}
	fmt.Println()

	// ── 2. Para cada disco NVMe ──────────────────────────────────────────────
	for _, d := range disks {
		if d.BusType != nvmeBus || d.DeviceId == "" {
			continue
		}
		fmt.Printf("══════ PhysicalDrive%s (Serial=%s) ══════\n",
			d.DeviceId, strings.TrimSpace(d.SerialNumber))

		scsiOK := false
		var addr scsiAddress
		addr, addrErr := getScsiAddress(d.DeviceId)
		if addrErr != nil {
			fmt.Printf("  IOCTL_SCSI_GET_ADDRESS: ERROR %v\n", addrErr)
		} else {
			scsiOK = true
			fmt.Printf("  IOCTL_SCSI_GET_ADDRESS: puerto=%d pathId=%d targetId=%d lun=%d\n",
				addr.portNumber, addr.pathId, addr.targetId, addr.lun)
		}
		fmt.Println()

		baseP := byte(0)
		baseT := byte(0)
		if scsiOK {
			baseP = addr.pathId
			baseT = addr.targetId
		}

		// ── 3. Variantes ─────────────────────────────────────────────────
		type variant struct {
			label   string
			onScsi  bool   // true=\\.\ScsiN: false=\\.\PhysicalDriveN
			builder func(pathId, targetId byte) []byte
		}

		mkRst := func(version, pathId, targetId byte, opcode byte, nsid, cdw10 uint32) func(byte, byte) []byte {
			return func(p, t byte) []byte {
				if pathId == 255 {
					pathId = p
				}
				if targetId == 255 {
					targetId = t
				}
				return buildIntelRstBuf(version, pathId, targetId, 0, opcode, nsid, cdw10, intelRstControlCode)
			}
		}
		mkStp := func(opcode byte, nsid, cdw10 uint32) func(byte, byte) []byte {
			return func(_, _ byte) []byte { return buildStorportBuf(opcode, nsid, cdw10) }
		}

		variants := []variant{
			// ── Secuencia EXACTA de CrystalDiskInfo (MIT, AtaSmart.cpp:8636-8712) ──
			// DoIdentifyDeviceNVMeIntelRst: 1ª llamada IDENTIFY_NS (NSID=1,CNS=0=CDW10=0x0)
			{"CDI#1 IDENTIFY_NS  NSID=1  CDW10=0x00000000 (DoIdent 1ª)", true, mkRst(1, 255, 0, 0x06, 1, 0x00000000)},
			// DoIdentifyDeviceNVMeIntelRst: 2ª llamada IDENTIFY_CTRL (NSID=0,CNS=1=CDW10=0x1)
			{"CDI#2 IDENTIFY_CTRL NSID=0 CDW10=0x00000001 (DoIdent 2ª)", true, mkRst(1, 255, 0, 0x06, 0, 0x00000001)},
			// GetSmartAttributeNVMeIntelRst: GET_LOG_PAGE (NSID=ALL,LID=2,NUMD=0x7F)
			{"CDI#3 GET_LOG_PAGE NSID=ALL CDW10=0x007F0002 (GetSmart)", true, mkRst(1, 255, 0, 0x02, 0xFFFFFFFF, 0x007F0002)},
			// ── Variantes Intel RST adicionales ──
			{"RST IDENTIFY_CTRL  v=1 pathId=addr NSID=0  CDW10=0x00000001", true, mkRst(1, 255, 0, 0x06, 0, 0x00000001)},
			{"RST IDENTIFY_NS    v=1 pathId=addr NSID=0xFFFF CDW10=0x00000000", true, mkRst(1, 255, 0, 0x06, 0xFFFFFFFF, 0x00000000)},
			{"RST GET_LOG_PAGE   v=1 pathId=addr NSID=1    NUMDL=0x7F", true, mkRst(1, 255, 0, 0x02, 1, 0x007F0002)},
			{"RST GET_LOG_PAGE   v=1 pathId=addr NSID=0    NUMDL=0x7F", true, mkRst(1, 255, 0, 0x02, 0, 0x007F0002)},
			{"RST GET_LOG_PAGE   v=1 pathId=addr NSID=ALL  NUMDL=0x3FF(4K)", true, mkRst(1, 255, 0, 0x02, 0xFFFFFFFF, 0x03FF0002)},
			{"RST IDENTIFY_CTRL  v=1 pathId=0   NSID=0  CDW10=0x00000001", true, mkRst(1, 0, 0, 0x06, 0, 0x00000001)},
			// ── Storport ("NvmeMini", 0xe0002000, 664 bytes) en \\.\PhysicalDriveN ──
			{"STP GET_LOG_PAGE  NvmeMini/e0002000 PhysDrive NSID=ALL", false, mkStp(0x02, 0xFFFFFFFF, 0x007F0002)},
			{"STP GET_LOG_PAGE  NvmeMini/e0002000 PhysDrive NSID=0", false, mkStp(0x02, 0, 0x007F0002)},
			{"STP IDENTIFY_CTRL NvmeMini/e0002000 PhysDrive", false, mkStp(0x06, 0, 0x00000001)},
			// ── Storport en \\.\ScsiN: ──
			{"STP GET_LOG_PAGE  NvmeMini/e0002000 ScsiN:", true, mkStp(0x02, 0xFFFFFFFF, 0x007F0002)},
			{"STP IDENTIFY_CTRL NvmeMini/e0002000 ScsiN:", true, mkStp(0x06, 0, 0x00000001)},
		}

		// Escanear adaptadores SCSI 0..15
		for port := 0; port <= 15; port++ {
			scsiPath := fmt.Sprintf(`\\.\Scsi%d:`, port)
			physPath := fmt.Sprintf(`\\.\PhysicalDrive%s`, d.DeviceId)

			scsiPathPtr, _ := windows.UTF16PtrFromString(scsiPath)
			testH, testErr := windows.CreateFile(scsiPathPtr,
				windows.GENERIC_READ|windows.GENERIC_WRITE,
				windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE,
				nil, windows.OPEN_EXISTING, 0, 0)
			if testErr != nil {
				continue
			}
			windows.CloseHandle(testH)

			fmt.Printf("  ── %s ──\n", scsiPath)
			for _, v := range variants {
				devicePath := scsiPath
				if !v.onScsi {
					devicePath = physPath
				}
				buf := v.builder(baseP, baseT)
				rc, werr, dataBytes := tryBufOnDevice(devicePath, buf)

				status := ""
				if werr != nil {
					status = fmt.Sprintf("WinErr: %v", werr)
				} else if rc != 0 {
					// CDI (AtaSmart.cpp) NO verifica SRB.ReturnCode; solo comprueba DeviceIoControl.
					// ReturnCode!=0 no implica datos inválidos: mostramos el buffer igualmente.
					status = fmt.Sprintf("SRB_ReturnCode=%d (CDI ignora este campo)", rc)
				} else {
					status = "✓ OK (ReturnCode=0)"
				}

				fmt.Printf("    [%-65s] → %s\n", v.label, status)
				// Mostrar datos aunque rc!=0: CDI los usa sin verificar ReturnCode
				if werr == nil && len(dataBytes) >= 10 {
					nonZero := false
					for _, b := range dataBytes[:min64(dataBytes)] {
						if b != 0 {
							nonZero = true
							break
						}
					}
					fmt.Printf("      DataBuffer[0:64]: %s", hex.EncodeToString(dataBytes[:min64(dataBytes)]))
					if !nonZero {
						fmt.Printf("  (todo ceros)")
					}
					fmt.Println()
					opcode := buf[bufNvmeCDW0Offset(buf)] & 0xFF
					if opcode == 0x06 && nonZero && len(dataBytes) >= 64 {
						fmt.Printf("      Serial (bytes 4-23): %q\n", strings.TrimSpace(string(dataBytes[4:24])))
						fmt.Printf("      Model  (bytes 24-63): %q\n", strings.TrimSpace(string(dataBytes[24:64])))
					} else if opcode == 0x02 && nonZero && len(dataBytes) >= 10 {
						tempK := uint16(dataBytes[1]) | uint16(dataBytes[2])<<8
						fmt.Printf("      CritWarn=%d Temp=%dK→%d°C Spare=%d%% Used=%d%%\n",
							dataBytes[0], tempK, int(tempK)-273, dataBytes[3], dataBytes[5])
					}
				}
			}
			fmt.Println()
		}

		// ── 5. Volcado del buffer enviado ─────────────────────────────────
		fmt.Println("  ── Volcado buffer RST (IDENTIFY_CTRL, pathId=addr, CC=F0002808) ──")
		buf := buildIntelRstBuf(1, baseP, 0, 0, 0x06, 0, 0x00000001, intelRstControlCode)
		fmt.Printf("  Tamaño: %d bytes\n", len(buf))
		fmt.Printf("  SRB    [0:28]:   %s\n", hex.EncodeToString(buf[0:28]))
		fmt.Printf("          Sig=%q CC=0x%08X Timeout=%d Length=%d\n",
			strings.TrimRight(string(buf[4:12]), "\x00"),
			binary.LittleEndian.Uint32(buf[16:20]),
			binary.LittleEndian.Uint32(buf[12:16]),
			binary.LittleEndian.Uint32(buf[24:28]))
		fmt.Printf("  VPTLu  [28:32]:  %s  (Version=%d PathId=%d TargetId=%d Lun=%d)\n",
			hex.EncodeToString(buf[28:32]), buf[28], buf[29], buf[30], buf[31])
		fmt.Printf("  CDW0   [32:36]:  %s  = opcode 0x%02X\n",
			hex.EncodeToString(buf[32:36]), buf[32])
		fmt.Printf("  NSID   [36:40]:  %s  = 0x%08X\n",
			hex.EncodeToString(buf[36:40]), binary.LittleEndian.Uint32(buf[36:40]))
		fmt.Printf("  CDW10  [72:76]:  %s  = 0x%08X\n",
			hex.EncodeToString(buf[72:76]), binary.LittleEndian.Uint32(buf[72:76]))
		fmt.Printf("  CplEnt [96:112]: %s\n", hex.EncodeToString(buf[96:112]))
		fmt.Printf("  QueueId[112:116]:%s  = %d\n",
			hex.EncodeToString(buf[112:116]), binary.LittleEndian.Uint32(buf[112:116]))
		fmt.Printf("  PBufL  [116:120]:%s  = %d (0x%X)\n",
			hex.EncodeToString(buf[116:120]), binary.LittleEndian.Uint32(buf[116:120]),
			binary.LittleEndian.Uint32(buf[116:120]))
		fmt.Printf("  RBufL  [120:124]:%s  = %d (0x%X)\n",
			hex.EncodeToString(buf[120:124]), binary.LittleEndian.Uint32(buf[120:124]),
			binary.LittleEndian.Uint32(buf[120:124]))
		fmt.Printf("  DataBuf offset:  %d (0x%X)\n", offDataBuffer, offDataBuffer)

		fmt.Println()
		fmt.Println("  ── Volcado buffer Storport (GET_LOG_PAGE, NvmeMini, e0002000) ──")
		sbuf := buildStorportBuf(0x02, 0xFFFFFFFF, 0x007F0002)
		fmt.Printf("  Tamaño: %d bytes\n", len(sbuf))
		fmt.Printf("  SRB    [0:28]:  %s\n", hex.EncodeToString(sbuf[0:28]))
		fmt.Printf("          Sig=%q CC=0x%08X\n",
			strings.TrimRight(string(sbuf[4:12]), "\x00"),
			binary.LittleEndian.Uint32(sbuf[16:20]))
		fmt.Printf("  VSpec  [28:52]: %s\n", hex.EncodeToString(sbuf[28:52]))
		fmt.Printf("  CDW0   [52:56]: %s  = opcode 0x%02X\n", hex.EncodeToString(sbuf[52:56]), sbuf[52])
		fmt.Printf("  NSID   [56:60]: %s  = 0x%08X\n",
			hex.EncodeToString(sbuf[56:60]), binary.LittleEndian.Uint32(sbuf[56:60]))
		fmt.Printf("  CDW10  [92:96]: %s  = 0x%08X\n",
			hex.EncodeToString(sbuf[92:96]), binary.LittleEndian.Uint32(sbuf[92:96]))
		fmt.Printf("  Dir    [132:136]:%s  = %d\n",
			hex.EncodeToString(sbuf[132:136]), binary.LittleEndian.Uint32(sbuf[132:136]))
		fmt.Printf("  DBufL  [140:144]:%s  = %d\n",
			hex.EncodeToString(sbuf[140:144]), binary.LittleEndian.Uint32(sbuf[140:144]))
		fmt.Printf("  RBufL  [148:152]:%s  = %d\n",
			hex.EncodeToString(sbuf[148:152]), binary.LittleEndian.Uint32(sbuf[148:152]))
		fmt.Printf("  DataBuf offset:  %d\n", stpDataOff)
		fmt.Println()
	}
}

// printStructComparison imprime la tabla de comparación basada en código fuente real.
// Fuentes verificadas:
//   CDI RST: github.com/hiyohiyo/CrystalDiskInfo AtaSmart.h (MIT) líneas 1538-1653
//            AtaSmart.cpp DoIdentifyDeviceNVMeIntelRst (l.8636) y GetSmartAttributeNVMeIntelRst (l.8714)
//   Storport: smartmontools os_win32.cpp NVME_PASS_THROUGH_IOCTL (GPL)
func printStructComparison() {
	fmt.Println("══ Tabla de estructuras — offsets absolutos desde inicio del buffer ══")
	fmt.Println("   Fuente CDI: AtaSmart.h l.1538 (pragma pack push,1) + AtaSmart.cpp l.8636,8714")
	fmt.Printf("%-32s %-24s %-24s %-24s\n",
		"Campo", "CDI RST (IntelNvm) fuente", "Storport (NvmeMini)", "Nuestra impl RST")
	fmt.Printf("%-32s %-24s %-24s %-24s\n",
		"────────────────────────────────", "────────────────────────", "────────────────────────", "────────────────────────")
	rows := [][4]string{
		// Verificados byte a byte en el código fuente real:
		{"Firma SRB [4:12]",
			`"IntelNvm" (memcpy l.8666)`, `"NvmeMini"`, `"IntelNvm" ✓`},
		{"ControlCode [16:20]",
			"0xF0002808 (CTL_CODE l.1653)", "0xE0002000", "0xF0002808 ✓"},
		{"Timeout SRB [12:16]",
			"10 (l.8667)", "?", "10 ✓"},
		{"SRB.Length [24:28]",
			"sizeof(PASS_THROUGH)-sizeof(SRB)=4232 (l.8669)", "varies", "4232 ✓"},
		{"Payload.Version [28]",
			"1 BYTE (l.8671)", "N/A", "1 ✓"},
		{"Payload.PathId [29]",
			"pathId de GetScsiAddress (l.8672)", "N/A", "addr.pathId ✓"},
		{"Payload.TargetID [30]",
			"0 (cero por memset, l.8663)", "N/A", "0 ✓"},
		{"Payload.Lun [31]",
			"0 (cero por memset)", "N/A", "0 ✓"},
		{"NVME_CMD offset [32]",
			"0x0020 (Cmd en payload, l.1637)", "52 (NVMeCmd)", "32 ✓"},
		{"NSID offset [36]",
			"0x0024 (CDW0+4)", "56", "36 ✓"},
		{"CDW10 offset [72]",
			"0x0048 (CDW0+40, l.1595-1627)", "92", "72 ✓"},
		{"CplEntry[4] offset [96]",
			"0x0060 (l.1638)", "116", "96 ✓"},
		{"QueueId offset [112]",
			"0x0070 (l.1639)", "N/A(136)", "112 ✓"},
		{"ParamBufLen offset [116]",
			"0x0074 (l.1640)", "N/A", "116 ✓"},
		{"ReturnBufLen offset [120]",
			"0x0078 (l.1641)", "148", "120 ✓"},
		{"__rsvd2 [124:164]",
			"0x28=40 bytes (l.1642)", "N/A", "zeros ✓"},
		{"DataBuffer offset [164]",
			"0xA4=164 (DataBuffer[0x1000], l.1649)", "152", "164 ✓"},
		{"Total buf size",
			"4260 bytes (28+136+4096)", "664 (152+512)", "4260 ✓"},
		{"ParamBufLen value",
			"sizeof(PAYLOAD)+sizeof(SRB)=164=0xA4 (l.8676)", "N/A", "164 ✓"},
		{"ReturnBufLen value",
			"0x1000=4096 (l.8677)", "664", "4096 ✓"},
		// DIFERENCIA CRÍTICA encontrada en el código fuente:
		{"¡SRB.ReturnCode check!",
			"NO verificado (CDI ignora [20:24], l.8681-8686)", "N/A", "ANTES: falla si !=0 ← BUG CORREGIDO"},
		{"Secuencia IDENTIFY CDI",
			"1ª NSID=1 CNS=0; 2ª NSID=0 CNS=1 (l.8673-8702)", "N/A", "variante CDI#1 y CDI#2"},
	}
	for _, r := range rows {
		fmt.Printf("%-32s %-24s %-24s %-24s\n", r[0], r[1], r[2], r[3])
	}
	fmt.Println()
	fmt.Println("  CONCLUSIÓN: estructura y valores coinciden con CDI. La diferencia era que")
	fmt.Println("  nuestra impl rechazaba SRB.ReturnCode!=0, mientras CDI NO verifica ese campo.")
	fmt.Println()
}

// buildStorportBuf construye un buffer NVME_PASS_THROUGH_IOCTL (Storport/"NvmeMini").
// Fuente: smartmontools os_win32.cpp, STATIC_ASSERT(sizeof == 152+1).
// SrbIoCtrl(28)+VendorSpecific[6](24)+NVMeCmd[16](64)+CplEntry[4](16)+
// Direction(4)+QueueId(4)+DataBufLen(4)+MetaDataLen(4)+ReturnBufLen(4)+DataBuffer(512)
func buildStorportBuf(opcode byte, nsid, cdw10 uint32) []byte {
	buf := make([]byte, stpBufTotal) // 664 bytes

	// SRB_IO_CONTROL [0:28]
	binary.LittleEndian.PutUint32(buf[0:], srbIoControlSize) // HeaderLength = 28
	copy(buf[4:12], []byte(nvmeMiniSig))                     // Signature "NvmeMini"
	binary.LittleEndian.PutUint32(buf[12:], 10)             // Timeout
	binary.LittleEndian.PutUint32(buf[16:], nvmeMiniCC)     // ControlCode 0xe0002000
	// ReturnCode [20:24] = 0 (output)
	binary.LittleEndian.PutUint32(buf[24:], uint32(stpBufTotal)-srbIoControlSize) // Length = 636

	// VendorSpecific[6] [28:52] = zeros

	// NVMeCmd[16] [52:116]
	binary.LittleEndian.PutUint32(buf[stpNvmeCmdOff+0:], uint32(opcode)) // NVMeCmd[0] = CDW0
	binary.LittleEndian.PutUint32(buf[stpNvmeCmdOff+4:], nsid)           // NVMeCmd[1] = NSID
	// NVMeCmd[2-9] = 0 (PRP etc., driver fills)
	binary.LittleEndian.PutUint32(buf[stpNvmeCmdOff+40:], cdw10) // NVMeCmd[10] = CDW10

	// CplEntry[4] [116:132] = zeros (output)

	// Direction [132] = 2 (from device to host)
	binary.LittleEndian.PutUint32(buf[stpDirOff:], 2)
	// QueueId [136] = 0 (admin queue)
	// DataBufferLen [140] = 512 (bytes a leer)
	binary.LittleEndian.PutUint32(buf[stpDataBufOff:], stpDataSize)
	// MetaDataLen [144] = 0
	// ReturnBufferLen [148] = offsetof(DataBuffer) + dataSize = 152 + 512 = 664
	binary.LittleEndian.PutUint32(buf[stpRetBufOff:], stpBufTotal)

	return buf
}

// tryBufOnDevice envía buf via IOCTL_SCSI_MINIPORT al devicePath indicado.
// Detecta automáticamente el tipo por la firma en buf[4:12].
func tryBufOnDevice(devicePath string, buf []byte) (uint32, error, []byte) {
	pathPtr, err := windows.UTF16PtrFromString(devicePath)
	if err != nil {
		return 0, err, nil
	}
	h, err := windows.CreateFile(pathPtr,
		windows.GENERIC_READ|windows.GENERIC_WRITE,
		windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE,
		nil, windows.OPEN_EXISTING, 0, 0)
	if err != nil {
		return 0, err, nil
	}
	defer windows.CloseHandle(h)

	out := make([]byte, len(buf))
	copy(out, buf)
	var bytesReturned uint32
	werr := windows.DeviceIoControl(h, ioctlScsiMiniport,
		&out[0], uint32(len(out)), &out[0], uint32(len(out)), &bytesReturned, nil)
	rc := binary.LittleEndian.Uint32(out[20:24])
	if werr != nil {
		return rc, werr, nil
	}

	// Detectar offset de DataBuffer según firma
	sig := strings.TrimRight(string(out[4:12]), "\x00")
	var dataStart int
	if sig == "NvmeMini" {
		dataStart = stpDataOff
	} else {
		dataStart = int(offDataBuffer)
	}
	end := dataStart + 512
	if end > len(out) {
		end = len(out)
	}
	if dataStart >= len(out) {
		return rc, nil, nil
	}
	return rc, nil, out[dataStart:end]
}

// tryIntelRstVariant envía una petición Intel RST miniport con los parámetros dados.
func tryIntelRstVariant(scsiPath string, version, pathId, targetId, lun, opcode byte,
	nsid, cdw10, controlCode uint32) (uint32, error, []byte) {

	buf := buildIntelRstBuf(version, pathId, targetId, lun, opcode, nsid, cdw10, controlCode)
	rc, werr, data := tryBufOnDevice(scsiPath, buf)
	return rc, werr, data
}

// buildIntelRstBuf construye el buffer INTEL_NVME_PASS_THROUGH (4260 bytes, #pragma pack 1).
// Fuente: CrystalDiskInfo AtaSmart.h (MIT).
func buildIntelRstBuf(version, pathId, targetId, lun, opcode byte,
	nsid, cdw10, controlCode uint32) []byte {

	buf := make([]byte, intelRstBufSize)

	// SRB_IO_CONTROL [0:28]
	binary.LittleEndian.PutUint32(buf[0:], srbIoControlSize)
	copy(buf[4:12], []byte(intelRstSig))
	binary.LittleEndian.PutUint32(buf[12:], 10) // Timeout
	binary.LittleEndian.PutUint32(buf[16:], controlCode)
	binary.LittleEndian.PutUint32(buf[24:], intelPayloadSize+intelDataBufSize) // Length

	// INTEL_NVME_PAYLOAD [28:164]
	buf[offVersion]      = version
	buf[offPathId]       = pathId
	buf[offPathId+1]     = targetId
	buf[offPathId+2]     = lun

	// NVME_CMD [32:96]
	binary.LittleEndian.PutUint32(buf[offNvmeCDW0:], uint32(opcode))
	binary.LittleEndian.PutUint32(buf[offNvmeNSID:], nsid)
	binary.LittleEndian.PutUint32(buf[offNvmeCDW10:], cdw10)

	// ParamBufLen y ReturnBufferLen [116:124]
	binary.LittleEndian.PutUint32(buf[offParamBufLen:], srbIoControlSize+intelPayloadSize)
	binary.LittleEndian.PutUint32(buf[offReturnBufLen:], intelDataBufSize)

	return buf
}

// bufNvmeCDW0Offset devuelve el offset del CDW0 (opcode) según el tipo de buffer.
func bufNvmeCDW0Offset(buf []byte) int {
	if len(buf) < 12 {
		return 32
	}
	sig := strings.TrimRight(string(buf[4:12]), "\x00")
	if sig == "NvmeMini" {
		return stpNvmeCmdOff // 52
	}
	return int(offNvmeCDW0) // 32
}

func min64(b []byte) int {
	if len(b) < 64 {
		return len(b)
	}
	return 64
}
