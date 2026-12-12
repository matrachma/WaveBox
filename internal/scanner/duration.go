package scanner

import (
	"bytes"
	"encoding/binary"
	"io"
	"os"
)

// probeDuration returns the duration in seconds of an audio file, or 0 when
// it cannot be determined. Parsers are deliberately small and pure Go; the
// client reports durations for anything missed here.
func probeDuration(f *os.File, size int64, format string) float64 {
	var d float64
	switch format {
	case "mp3":
		d = mp3Duration(f, size)
	case "flac":
		d = flacDuration(f)
	case "wav":
		d, _ = parseWAV(f, size)
	case "m4a":
		d = mp4Duration(f, size)
	case "ogg", "opus":
		d = oggDuration(f, size)
	}
	if d < 0 || d > 7*24*3600 || d != d {
		return 0
	}
	return d
}

func readAt(r io.ReaderAt, off int64, n int) []byte {
	buf := make([]byte, n)
	m, _ := r.ReadAt(buf, off)
	return buf[:m]
}

// id3v2Size returns the total size of a leading ID3v2 tag, or 0.
func id3v2Size(r io.ReaderAt) int64 {
	h := readAt(r, 0, 10)
	if len(h) < 10 || string(h[:3]) != "ID3" {
		return 0
	}
	sz := int64(h[6]&0x7f)<<21 | int64(h[7]&0x7f)<<14 | int64(h[8]&0x7f)<<7 | int64(h[9]&0x7f)
	total := 10 + sz
	if h[5]&0x10 != 0 {
		total += 10 // footer
	}
	return total
}

var (
	mp3BitratesV1 = [3][16]int{
		{0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448, 0}, // L1
		{0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, 0},    // L2
		{0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0},     // L3
	}
	mp3BitratesV2 = [3][16]int{
		{0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256, 0}, // L1
		{0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0},      // L2
		{0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0},      // L3
	}
	mp3SampleRates = map[int][3]int{
		3: {44100, 48000, 32000}, // MPEG-1
		2: {22050, 24000, 16000}, // MPEG-2
		0: {11025, 12000, 8000},  // MPEG-2.5
	}
)

type mp3Frame struct {
	version    int // 3=V1, 2=V2, 0=V2.5
	layer      int // 1..3
	bitrate    int // kbps
	sampleRate int
	mono       bool
}

func parseMP3Header(h []byte) (mp3Frame, bool) {
	if len(h) < 4 || h[0] != 0xFF || h[1]&0xE0 != 0xE0 {
		return mp3Frame{}, false
	}
	ver := int(h[1]>>3) & 3
	layerBits := int(h[1]>>1) & 3
	brIdx := int(h[2]>>4) & 0xF
	srIdx := int(h[2]>>2) & 3
	if ver == 1 || layerBits == 0 || brIdx == 0 || brIdx == 15 || srIdx == 3 {
		return mp3Frame{}, false
	}
	layer := 4 - layerBits
	fr := mp3Frame{version: ver, layer: layer, mono: (h[3]>>6)&3 == 3}
	if ver == 3 {
		fr.bitrate = mp3BitratesV1[layer-1][brIdx]
	} else {
		fr.bitrate = mp3BitratesV2[layer-1][brIdx]
	}
	fr.sampleRate = mp3SampleRates[ver][srIdx]
	return fr, true
}

func (f mp3Frame) samplesPerFrame() int {
	switch {
	case f.layer == 1:
		return 384
	case f.layer == 3 && f.version != 3:
		return 576
	default:
		return 1152
	}
}

func mp3Duration(r io.ReaderAt, size int64) float64 {
	start := id3v2Size(r)
	buf := readAt(r, start, 64*1024)
	for i := 0; i+4 <= len(buf); i++ {
		fr, ok := parseMP3Header(buf[i:])
		if !ok {
			continue
		}
		frameStart := start + int64(i)
		// Xing/Info header (VBR) sits after the side information.
		side := 32
		switch {
		case fr.version == 3 && fr.mono:
			side = 17
		case fr.version != 3 && fr.mono:
			side = 9
		case fr.version != 3:
			side = 17
		}
		hdr := readAt(r, frameStart, 4+side+16)
		if len(hdr) >= 4+side+12 {
			tag := string(hdr[4+side : 4+side+4])
			if tag == "Xing" || tag == "Info" {
				flags := binary.BigEndian.Uint32(hdr[4+side+4:])
				if flags&1 != 0 {
					frames := binary.BigEndian.Uint32(hdr[4+side+8:])
					if frames > 0 {
						return float64(frames) * float64(fr.samplesPerFrame()) / float64(fr.sampleRate)
					}
				}
			}
		}
		vbri := readAt(r, frameStart+36, 18)
		if len(vbri) == 18 && string(vbri[:4]) == "VBRI" {
			frames := binary.BigEndian.Uint32(vbri[14:])
			if frames > 0 {
				return float64(frames) * float64(fr.samplesPerFrame()) / float64(fr.sampleRate)
			}
		}
		// Constant bitrate estimate.
		audio := size - frameStart
		if tail := readAt(r, size-128, 3); string(tail) == "TAG" {
			audio -= 128
		}
		if fr.bitrate <= 0 || audio <= 0 {
			return 0
		}
		return float64(audio) * 8 / float64(fr.bitrate*1000)
	}
	return 0
}

func flacDuration(r io.ReaderAt) float64 {
	off := id3v2Size(r)
	if string(readAt(r, off, 4)) != "fLaC" {
		return 0
	}
	off += 4
	for i := 0; i < 64; i++ {
		h := readAt(r, off, 4)
		if len(h) < 4 {
			return 0
		}
		typ := h[0] & 0x7f
		length := int64(h[1])<<16 | int64(h[2])<<8 | int64(h[3])
		if typ == 0 {
			d := readAt(r, off+4, 18)
			if len(d) < 18 {
				return 0
			}
			sr := int64(d[10])<<12 | int64(d[11])<<4 | int64(d[12])>>4
			total := int64(d[13]&0x0f)<<32 | int64(binary.BigEndian.Uint32(d[14:18]))
			if sr == 0 {
				return 0
			}
			return float64(total) / float64(sr)
		}
		if h[0]&0x80 != 0 {
			return 0
		}
		off += 4 + length
	}
	return 0
}

// wavInfo carries tags found in a RIFF LIST/INFO chunk.
type wavInfo struct {
	title, artist, album, genre, year, track string
	id3                                      []byte
}

// parseWAV returns the duration and any INFO/ID3 tags of a RIFF WAVE file.
func parseWAV(r io.ReaderAt, size int64) (float64, wavInfo) {
	var info wavInfo
	h := readAt(r, 0, 12)
	if len(h) < 12 || string(h[:4]) != "RIFF" || string(h[8:12]) != "WAVE" {
		return 0, info
	}
	var byteRate uint32
	var dataSize int64 = -1
	off := int64(12)
	for i := 0; i < 256 && off+8 <= size; i++ {
		ch := readAt(r, off, 8)
		if len(ch) < 8 {
			break
		}
		id := string(ch[:4])
		sz := int64(binary.LittleEndian.Uint32(ch[4:]))
		body := off + 8
		switch id {
		case "fmt ":
			b := readAt(r, body, 16)
			if len(b) >= 12 {
				byteRate = binary.LittleEndian.Uint32(b[8:12])
			}
		case "data":
			dataSize = sz
			if sz == 0xFFFFFFFF || body+sz > size {
				dataSize = size - body
			}
		case "LIST":
			if sz < 1<<20 {
				parseInfoList(readAt(r, body, int(sz)), &info)
			}
		case "id3 ", "ID3 ":
			if sz < 16<<20 {
				info.id3 = readAt(r, body, int(sz))
			}
		}
		off = body + sz + sz%2
	}
	if byteRate == 0 || dataSize <= 0 {
		return 0, info
	}
	return float64(dataSize) / float64(byteRate), info
}

func parseInfoList(b []byte, info *wavInfo) {
	if len(b) < 4 || string(b[:4]) != "INFO" {
		return
	}
	b = b[4:]
	for len(b) >= 8 {
		id := string(b[:4])
		sz := int(binary.LittleEndian.Uint32(b[4:8]))
		if sz < 0 || 8+sz > len(b) {
			return
		}
		val := string(bytes.TrimRight(b[8:8+sz], "\x00 "))
		switch id {
		case "INAM":
			info.title = val
		case "IART":
			info.artist = val
		case "IPRD":
			info.album = val
		case "IGNR":
			info.genre = val
		case "ICRD":
			info.year = val
		case "ITRK", "IPRT":
			info.track = val
		}
		next := 8 + sz + sz%2
		if next > len(b) {
			return
		}
		b = b[next:]
	}
}

func mp4Duration(r io.ReaderAt, size int64) float64 {
	return mp4Walk(r, 0, size, 0)
}

func mp4Walk(r io.ReaderAt, start, end int64, depth int) float64 {
	if depth > 4 {
		return 0
	}
	off := start
	for off+8 <= end {
		h := readAt(r, off, 16)
		if len(h) < 8 {
			return 0
		}
		sz := int64(binary.BigEndian.Uint32(h[:4]))
		typ := string(h[4:8])
		hdr := int64(8)
		switch sz {
		case 1:
			if len(h) < 16 {
				return 0
			}
			sz = int64(binary.BigEndian.Uint64(h[8:16]))
			hdr = 16
		case 0:
			sz = end - off
		}
		if sz < hdr {
			return 0
		}
		switch typ {
		case "moov":
			return mp4Walk(r, off+hdr, off+sz, depth+1)
		case "mvhd":
			b := readAt(r, off+hdr, 32)
			if len(b) < 20 {
				return 0
			}
			if b[0] == 1 {
				if len(b) < 32 {
					return 0
				}
				ts := binary.BigEndian.Uint32(b[20:24])
				dur := binary.BigEndian.Uint64(b[24:32])
				if ts == 0 {
					return 0
				}
				return float64(dur) / float64(ts)
			}
			ts := binary.BigEndian.Uint32(b[12:16])
			dur := binary.BigEndian.Uint32(b[16:20])
			if ts == 0 {
				return 0
			}
			return float64(dur) / float64(ts)
		}
		off += sz
	}
	return 0
}

func oggDuration(r io.ReaderAt, size int64) float64 {
	first := readAt(r, 0, 4096)
	if len(first) < 28 || string(first[:4]) != "OggS" {
		return 0
	}
	nseg := int(first[26])
	dataOff := 27 + nseg
	if len(first) < dataOff+20 {
		return 0
	}
	pkt := first[dataOff:]
	serial := binary.LittleEndian.Uint32(first[14:18])
	var rate float64
	var preSkip int64
	switch {
	case bytes.HasPrefix(pkt, []byte("\x01vorbis")) && len(pkt) >= 16:
		rate = float64(binary.LittleEndian.Uint32(pkt[12:16]))
	case bytes.HasPrefix(pkt, []byte("OpusHead")) && len(pkt) >= 12:
		rate = 48000
		preSkip = int64(binary.LittleEndian.Uint16(pkt[10:12]))
	default:
		return 0
	}
	if rate == 0 {
		return 0
	}
	// Find the last page of the same logical stream and read its granule.
	const window = 64 * 1024
	for back := int64(window); ; back *= 2 {
		from := size - back
		if from < 0 {
			from = 0
		}
		tail := readAt(r, from, int(size-from))
		for i := bytes.LastIndex(tail, []byte("OggS")); i >= 0; i = bytes.LastIndex(tail[:i], []byte("OggS")) {
			if i+18 > len(tail) {
				continue
			}
			if binary.LittleEndian.Uint32(tail[i+14:i+18]) != serial {
				continue
			}
			granule := int64(binary.LittleEndian.Uint64(tail[i+6 : i+14]))
			if granule <= 0 {
				continue
			}
			return float64(granule-preSkip) / rate
		}
		if from == 0 || back >= 4<<20 {
			return 0
		}
	}
}
