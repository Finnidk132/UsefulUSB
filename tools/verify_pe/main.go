package main

import (
	"debug/pe"
	"flag"
	"fmt"
	"os"
)

func main() {
	checkSigned := flag.Bool("signed", false, "Verify PE Authenticode certificate table (DataDirectory[4]) is present")
	checkGUI := flag.Bool("gui", true, "Verify WINDOWS_GUI subsystem and .rsrc section")
	flag.Parse()

	if flag.NArg() < 1 {
		fmt.Fprintln(os.Stderr, "usage: verify_pe [-signed] [-gui=true|false] <file.exe>...")
		os.Exit(1)
	}
	for _, p := range flag.Args() {
		f, err := pe.Open(p)
		if err != nil {
			fmt.Fprintf(os.Stderr, "FAIL %s: %v\n", p, err)
			os.Exit(1)
		}
		opt, ok := f.OptionalHeader.(*pe.OptionalHeader64)
		if !ok {
			fmt.Fprintf(os.Stderr, "FAIL %s: not PE32+ (64-bit)\n", p)
			f.Close()
			os.Exit(1)
		}
		if f.Machine != pe.IMAGE_FILE_MACHINE_AMD64 {
			fmt.Fprintf(os.Stderr, "FAIL %s: machine=0x%x (expected AMD64)\n", p, f.Machine)
			f.Close()
			os.Exit(1)
		}
		if *checkGUI {
			if opt.Subsystem != pe.IMAGE_SUBSYSTEM_WINDOWS_GUI {
				fmt.Fprintf(os.Stderr, "FAIL %s: subsystem=%d (expected WINDOWS_GUI=2)\n", p, opt.Subsystem)
				f.Close()
				os.Exit(1)
			}
			hasRsrc := false
			for _, s := range f.Sections {
				if s.Name == ".rsrc" && s.Size > 0 {
					hasRsrc = true
					break
				}
			}
			if !hasRsrc {
				fmt.Fprintf(os.Stderr, "FAIL %s: missing .rsrc section\n", p)
				f.Close()
				os.Exit(1)
			}
		}
		certDir := opt.DataDirectory[pe.IMAGE_DIRECTORY_ENTRY_SECURITY]
		if *checkSigned && (certDir.VirtualAddress == 0 || certDir.Size == 0) {
			fmt.Fprintf(os.Stderr, "FAIL %s: missing Authenticode signature table (DataDirectory[4])\n", p)
			f.Close()
			os.Exit(1)
		}
		f.Close()
		fi, _ := os.Stat(p)
		sigInfo := ""
		if *checkSigned {
			sigInfo = fmt.Sprintf(", Authenticode cert=%d bytes", certDir.Size)
		}
		fmt.Printf("OK   %s (PE32+ AMD64%s, %.2f MB)\n", p, sigInfo, float64(fi.Size())/1048576)
	}
}
