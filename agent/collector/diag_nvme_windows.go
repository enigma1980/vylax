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

// DiagNvme imprime diagnóstico detallado de acceso NVMe Intel RST/VMD.
// Prueba múltiples variantes y muestra el dispositivo abierto, campos del SRB,
// ReturnCode, error de Windows y primeros bytes de DataBuffer si tiene éxito.
func DiagNvme() {
	const nvmeBus = uint16(17)

	fmt.Println("=== Diagnóstico NVMe Intel RST/VMD ===")
	fmt.Println()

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
		var addrErr error
		addr, addrErr = getScsiAddress(d.DeviceId)
		if addrErr != nil {
			fmt.Printf("  IOCTL_SCSI_GET_ADDRESS: ERROR %v\n", addrErr)
		} else {
			scsiOK = true
			fmt.Printf("  IOCTL_SCSI_GET_ADDRESS: puerto=%d pathId=%d targetId=%d lun=%d\n",
				addr.portNumber, addr.pathId, addr.targetId, addr.lun)
		}
		fmt.Println()

		// ── 3. Variantes base ─────────────────────────────────────────────
		type variant struct {
			label       string
			version     byte
			pathId      byte
			targetId    byte
			lun         byte
			opcode      byte
			nsid        uint32
			cdw10       uint32
			controlCode uint32
		}

		baseP := byte(0)
		baseT := byte(0)
		if scsiOK {
			baseP = addr.pathId
			baseT = addr.targetId
		}

		variants := []variant{
			// IDENTIFY CONTROLLER (opcode=0x06, CDW10.CNS=1, NSID=0)
			{"IDENTIFY_CTRL v=1 pathId=addr tgt=0  CC=F0002808", 1, baseP, 0, 0, 0x06, 0, 0x00000001, 0xF0002808},
			{"IDENTIFY_CTRL v=1 pathId=addr tgt=addr CC=F0002808", 1, baseP, baseT, 0, 0x06, 0, 0x00000001, 0xF0002808},
			{"IDENTIFY_CTRL v=1 pathId=0   tgt=0  CC=F0002808", 1, 0, 0, 0, 0x06, 0, 0x00000001, 0xF0002808},
			{"IDENTIFY_CTRL v=0 pathId=addr tgt=0  CC=F0002808", 0, baseP, 0, 0, 0x06, 0, 0x00000001, 0xF0002808},
			{"IDENTIFY_CTRL v=1 pathId=addr tgt=0  CC=E0002000", 1, baseP, 0, 0, 0x06, 0, 0x00000001, 0xE0002000},
			// GET LOG PAGE 0x02 (opcode=0x02, CDW10: LID=2 NUMD=0x7F, NSID=ALL)
			{"GET_LOG_PAGE v=1 pathId=addr tgt=0  nsid=ALL  CC=F0002808", 1, baseP, 0, 0, 0x02, 0xFFFFFFFF, 0x007F0002, 0xF0002808},
			{"GET_LOG_PAGE v=1 pathId=addr tgt=0  nsid=1    CC=F0002808", 1, baseP, 0, 0, 0x02, 1, 0x007F0002, 0xF0002808},
			{"GET_LOG_PAGE v=1 pathId=0   tgt=0  nsid=ALL  CC=F0002808", 1, 0, 0, 0, 0x02, 0xFFFFFFFF, 0x007F0002, 0xF0002808},
		}

		// ── 4. Escanear adaptadores SCSI 0..15 ────────────────────────────
		for port := 0; port <= 15; port++ {
			scsiPath := fmt.Sprintf(`\\.\Scsi%d:`, port)
			pathPtr, _ := windows.UTF16PtrFromString(scsiPath)
			testH, openErr := windows.CreateFile(pathPtr,
				windows.GENERIC_READ|windows.GENERIC_WRITE,
				windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE,
				nil, windows.OPEN_EXISTING, 0, 0)
			if openErr != nil {
				continue
			}
			windows.CloseHandle(testH)

			// Añadir variantes con el número de puerto actual
			portVariants := append(variants, variant{
				fmt.Sprintf("IDENTIFY_CTRL v=1 pathId=port(%d) tgt=0 CC=F0002808", port),
				1, byte(port), 0, 0, 0x06, 0, 0x00000001, 0xF0002808,
			})

			fmt.Printf("  ── %s ──\n", scsiPath)
			for _, v := range portVariants {
				rc, werr, dataBytes := tryIntelRstVariant(scsiPath, v.version, v.pathId, v.targetId, v.lun,
					v.opcode, v.nsid, v.cdw10, v.controlCode)

				status := ""
				if werr != nil {
					status = fmt.Sprintf("WinErr: %v", werr)
				} else if rc != 0 {
					status = fmt.Sprintf("SRB_ReturnCode=%d", rc)
				} else {
					status = "OK"
				}

				fmt.Printf("    [%-65s] → %s\n", v.label, status)

				if rc == 0 && werr == nil && len(dataBytes) >= 64 {
					fmt.Printf("      DataBuffer[0:64]: %s\n", hex.EncodeToString(dataBytes[:64]))
					if v.opcode == 0x06 {
						fmt.Printf("      Serial (bytes 4-23): %q\n", strings.TrimSpace(string(dataBytes[4:24])))
						fmt.Printf("      Model  (bytes 24-63): %q\n", strings.TrimSpace(string(dataBytes[24:64])))
					} else if v.opcode == 0x02 && len(dataBytes) >= 10 {
						tempK := uint16(dataBytes[1]) | uint16(dataBytes[2])<<8
						tempC := int(tempK) - 273
						fmt.Printf("      CriticalWarning=%d Temp=%dK→%d°C Spare=%d%% Used=%d%%\n",
							dataBytes[0], tempK, tempC, dataBytes[3], dataBytes[5])
					}
				}
			}
			fmt.Println()
		}

		// ── 5. Volcado del buffer enviado (variante de referencia) ────────
		fmt.Println("  ── Volcado buffer (IDENTIFY_CTRL, pathId=addr, CC=F0002808) ──")
		buf := buildIntelRstBuf(1, baseP, 0, 0, 0x06, 0, 0x00000001, 0xF0002808)
		fmt.Printf("  Tamaño: %d bytes  Sig=%q  CC=0x%08X  Timeout=%d  Length=%d\n",
			len(buf),
			strings.TrimRight(string(buf[4:12]), "\x00"),
			binary.LittleEndian.Uint32(buf[16:20]),
			binary.LittleEndian.Uint32(buf[12:16]),
			binary.LittleEndian.Uint32(buf[24:28]))
		fmt.Printf("  SRB    [0:28]:   %s\n", hex.EncodeToString(buf[0:28]))
		fmt.Printf("  VPTLu  [28:32]:  %s  (Version,PathId,TargetId,Lun)\n", hex.EncodeToString(buf[28:32]))
		fmt.Printf("  CDW0   [32:36]:  %s  = opcode 0x%02X\n", hex.EncodeToString(buf[32:36]), buf[32])
		fmt.Printf("  NSID   [36:40]:  %s  = 0x%08X\n", hex.EncodeToString(buf[36:40]),
			binary.LittleEndian.Uint32(buf[36:40]))
		fmt.Printf("  CDW10  [72:76]:  %s  = 0x%08X\n", hex.EncodeToString(buf[72:76]),
			binary.LittleEndian.Uint32(buf[72:76]))
		fmt.Printf("  PBufL  [116:120]: %s  = %d\n", hex.EncodeToString(buf[116:120]),
			binary.LittleEndian.Uint32(buf[116:120]))
		fmt.Printf("  RBufL  [120:124]: %s  = %d\n", hex.EncodeToString(buf[120:124]),
			binary.LittleEndian.Uint32(buf[120:124]))
		fmt.Println()
	}
}

// tryIntelRstVariant envía una petición Intel RST miniport con los parámetros dados.
// Devuelve: ReturnCode del SRB, error de Windows, y DataBuffer[0:512] si éxito.
func tryIntelRstVariant(scsiPath string, version, pathId, targetId, lun, opcode byte,
	nsid, cdw10, controlCode uint32) (uint32, error, []byte) {

	pathPtr, err := windows.UTF16PtrFromString(scsiPath)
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

	buf := buildIntelRstBuf(version, pathId, targetId, lun, opcode, nsid, cdw10, controlCode)
	var bytesReturned uint32
	werr := windows.DeviceIoControl(h, ioctlScsiMiniport,
		&buf[0], uint32(len(buf)), &buf[0], uint32(len(buf)), &bytesReturned, nil)
	rc := binary.LittleEndian.Uint32(buf[20:24])
	if werr != nil {
		return rc, werr, nil
	}
	end := int(offDataBuffer) + 512
	if end > len(buf) {
		end = len(buf)
	}
	return rc, nil, buf[offDataBuffer:end]
}

// buildIntelRstBuf construye el buffer INTEL_NVME_PASS_THROUGH (4260 bytes, #pragma pack 1).
func buildIntelRstBuf(version, pathId, targetId, lun, opcode byte,
	nsid, cdw10, controlCode uint32) []byte {

	buf := make([]byte, intelRstBufSize)

	// SRB_IO_CONTROL [0:28]
	binary.LittleEndian.PutUint32(buf[0:], srbIoControlSize)
	copy(buf[4:12], []byte(intelRstSig))
	binary.LittleEndian.PutUint32(buf[12:], 10) // Timeout
	binary.LittleEndian.PutUint32(buf[16:], controlCode)
	// ReturnCode [20:24] = 0 (output)
	binary.LittleEndian.PutUint32(buf[24:], intelPayloadSize+intelDataBufSize) // Length

	// INTEL_NVME_PAYLOAD [28:164]
	buf[offVersion]      = version
	buf[offPathId]       = pathId
	buf[offPathId+1]     = targetId // TargetID
	buf[offPathId+2]     = lun      // Lun

	// NVME_CMD [32:96]
	binary.LittleEndian.PutUint32(buf[offNvmeCDW0:], uint32(opcode))
	binary.LittleEndian.PutUint32(buf[offNvmeNSID:], nsid)
	binary.LittleEndian.PutUint32(buf[offNvmeCDW10:], cdw10)

	// ParamBufLen y ReturnBufferLen [116:124]
	binary.LittleEndian.PutUint32(buf[offParamBufLen:], srbIoControlSize+intelPayloadSize)
	binary.LittleEndian.PutUint32(buf[offReturnBufLen:], intelDataBufSize)

	return buf
}
