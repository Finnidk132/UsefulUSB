package web

import "embed"

// StaticFS embeds the complete offline-capable UsefulUSB desktop web interface.
//
//go:embed static/*
var StaticFS embed.FS
