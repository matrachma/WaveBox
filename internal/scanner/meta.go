package scanner

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"

	"github.com/dhowden/tag"
)

// Supported extensions mapped to WaveBox format names.
var audioExts = map[string]string{
	".mp3":  "mp3",
	".flac": "flac",
	".m4a":  "m4a",
	".m4b":  "m4a",
	".mp4":  "m4a",
	".aac":  "aac",
	".ogg":  "ogg",
	".oga":  "ogg",
	".opus": "opus",
	".wav":  "wav",
}

// FormatForPath returns the WaveBox format for a file path, or "".
func FormatForPath(p string) string {
	return audioExts[strings.ToLower(filepath.Ext(p))]
}

// ContentType returns the MIME type used when streaming a format.
func ContentType(format string) string {
	switch format {
	case "mp3":
		return "audio/mpeg"
	case "flac":
		return "audio/flac"
	case "m4a":
		return "audio/mp4"
	case "aac":
		return "audio/aac"
	case "ogg", "opus":
		return "audio/ogg"
	case "wav":
		return "audio/wav"
	}
	return "application/octet-stream"
}

// TrackID returns the stable identifier for a canonical file path.
func TrackID(path string) string {
	sum := sha256.Sum256([]byte(path))
	return hex.EncodeToString(sum[:16])
}

// UnknownArtist is used when no artist tag is present.
const UnknownArtist = "Unknown Artist"

// Metadata is the normalized tag information for a file.
type Metadata struct {
	Title, Artist, Album, AlbumArtist, Genre string
	TrackNum, DiscNum, Year                  int
	DurationSec                              float64
	Picture                                  []byte
	PictureExt                               string
}

var leadingTrackNum = regexp.MustCompile(`^\s*(?:(\d{1,2})[-.])?(\d{1,3})\s*(?:[-._)]\s*|\s+)`)

// TitleFromFilename strips the extension and a leading track number.
func TitleFromFilename(p string) (title string, trackNum int) {
	base := filepath.Base(p)
	name := strings.TrimSuffix(base, filepath.Ext(base))
	if m := leadingTrackNum.FindStringSubmatchIndex(name); m != nil {
		rest := strings.TrimSpace(name[m[1]:])
		if rest != "" {
			n, _ := strconv.Atoi(name[m[4]:m[5]])
			return rest, n
		}
	}
	return strings.TrimSpace(name), 0
}

func clean(s string) string {
	s = strings.ReplaceAll(s, "\x00", "")
	return strings.TrimSpace(s)
}

func atoiPrefix(s string) int {
	s = strings.TrimSpace(s)
	end := 0
	for end < len(s) && s[end] >= '0' && s[end] <= '9' {
		end++
	}
	n, _ := strconv.Atoi(s[:end])
	return n
}

// ReadMetadata extracts tags, duration and embedded art, falling back to
// filename/folder-derived values for anything missing.
func ReadMetadata(path, format string) (Metadata, error) {
	var md Metadata
	f, err := os.Open(path)
	if err != nil {
		return md, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return md, err
	}

	if m, err := tag.ReadFrom(f); err == nil {
		applyTag(&md, m)
	}
	if format == "wav" {
		d, info := parseWAV(f, st.Size())
		md.DurationSec = d
		if len(info.id3) > 0 {
			if m, err := tag.ReadID3v2Tags(bytes.NewReader(info.id3)); err == nil {
				applyTag(&md, m)
			}
		}
		fill(&md.Title, info.title)
		fill(&md.Artist, info.artist)
		fill(&md.Album, info.album)
		fill(&md.Genre, info.genre)
		if md.Year == 0 {
			md.Year = atoiPrefix(info.year)
		}
		if md.TrackNum == 0 {
			md.TrackNum = atoiPrefix(info.track)
		}
	} else {
		md.DurationSec = probeDuration(f, st.Size(), format)
	}

	applyFallbacks(&md, path)
	return md, nil
}

func fill(dst *string, v string) {
	if *dst == "" {
		*dst = clean(v)
	}
}

func applyTag(md *Metadata, m tag.Metadata) {
	fill(&md.Title, m.Title())
	fill(&md.Artist, m.Artist())
	fill(&md.Album, m.Album())
	fill(&md.AlbumArtist, m.AlbumArtist())
	fill(&md.Genre, m.Genre())
	if md.Year == 0 {
		md.Year = m.Year()
	}
	if md.TrackNum == 0 {
		md.TrackNum, _ = m.Track()
	}
	if md.DiscNum == 0 {
		md.DiscNum, _ = m.Disc()
	}
	if md.Picture == nil {
		if p := m.Picture(); p != nil && len(p.Data) > 0 {
			md.Picture = p.Data
			md.PictureExt = imageExt(p.Data, p.MIMEType, p.Ext)
		}
	}
}

func applyFallbacks(md *Metadata, path string) {
	if md.Title == "" || md.TrackNum == 0 {
		t, n := TitleFromFilename(path)
		if md.Title == "" {
			md.Title = t
		}
		if md.TrackNum == 0 {
			md.TrackNum = n
		}
	}
	if md.Album == "" {
		md.Album = filepath.Base(filepath.Dir(path))
	}
	if md.Artist == "" {
		if md.AlbumArtist != "" {
			md.Artist = md.AlbumArtist
		} else {
			md.Artist = UnknownArtist
		}
	}
	if md.Year < 0 || md.Year > 9999 {
		md.Year = 0
	}
}
