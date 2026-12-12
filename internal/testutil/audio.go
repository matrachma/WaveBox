// Package testutil generates tiny audio fixtures for tests.
package testutil

import (
	"bytes"
	"encoding/binary"
	"os"
	"path/filepath"
	"testing"
)

// WAV returns a PCM WAV file (mono, 8 kHz, 16-bit) of the given duration.
func WAV(seconds float64) []byte {
	const rate, channels, bits = 8000, 1, 16
	byteRate := rate * channels * bits / 8
	dataLen := int(seconds * float64(byteRate))
	var b bytes.Buffer
	b.WriteString("RIFF")
	binary.Write(&b, binary.LittleEndian, uint32(36+dataLen))
	b.WriteString("WAVEfmt ")
	binary.Write(&b, binary.LittleEndian, uint32(16))
	binary.Write(&b, binary.LittleEndian, uint16(1))
	binary.Write(&b, binary.LittleEndian, uint16(channels))
	binary.Write(&b, binary.LittleEndian, uint32(rate))
	binary.Write(&b, binary.LittleEndian, uint32(byteRate))
	binary.Write(&b, binary.LittleEndian, uint16(channels*bits/8))
	binary.Write(&b, binary.LittleEndian, uint16(bits))
	b.WriteString("data")
	binary.Write(&b, binary.LittleEndian, uint32(dataLen))
	for i := 0; i < dataLen; i++ {
		b.WriteByte(byte(i % 251))
	}
	return b.Bytes()
}

// MP3 returns an ID3v2.3-tagged CBR MP3 (MPEG-1 Layer III, 128 kbps,
// 44.1 kHz) consisting of the given number of frames.
func MP3(title, artist, album string, frames int) []byte {
	var tags bytes.Buffer
	frame := func(id, val string) {
		if val == "" {
			return
		}
		tags.WriteString(id)
		binary.Write(&tags, binary.BigEndian, uint32(len(val)+1))
		tags.Write([]byte{0, 0, 0}) // flags + ISO-8859-1 encoding
		tags.WriteString(val)
	}
	frame("TIT2", title)
	frame("TPE1", artist)
	frame("TALB", album)
	frame("TRCK", "3")
	sz := tags.Len()
	var b bytes.Buffer
	b.WriteString("ID3")
	b.Write([]byte{3, 0, 0, byte(sz >> 21 & 0x7f), byte(sz >> 14 & 0x7f), byte(sz >> 7 & 0x7f), byte(sz & 0x7f)})
	b.Write(tags.Bytes())
	const frameLen = 417 // 144 * 128000 / 44100
	for i := 0; i < frames; i++ {
		fr := make([]byte, frameLen)
		copy(fr, []byte{0xFF, 0xFB, 0x90, 0x44})
		b.Write(fr)
	}
	return b.Bytes()
}

// Write writes data to dir/rel, creating parent directories.
func Write(t testing.TB, dir, rel string, data []byte) string {
	t.Helper()
	p := filepath.Join(dir, rel)
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, data, 0o644); err != nil {
		t.Fatal(err)
	}
	return p
}
