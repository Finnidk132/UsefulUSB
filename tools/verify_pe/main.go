package main

import (
	"debug/pe"
	"fmt"
	"os"
)

func main() {
	if len(os.Args) < 2 {
		fmt.Fprintln(os.Stderr, "usage: verify_pe <file.exe>...")
		os.Exit(1)
	}
	for _, p := range os.Args[1:] {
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
		f.Close()
		if !hasRsrc {
			fmt.Fprintf(os.Stderr, "FAIL %s: missing .rsrc section\n", p)
			os.Exit(1)
		}
		fi, _ := os.Stat(p)
		fmt.Printf("OK   %s (PE32+ AMD64, WINDOWS_GUI, .rsrc OK, %.2f MB)\n", p, float64(fi.Size())/1048576)
	}
}
