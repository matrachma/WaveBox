import { LogOut, Moon, RefreshCw, Smartphone, Sun } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';
import { api } from '../api/client';
import { PageHeader, useDocumentTitle } from '../components/Shell';
import { Button, cx } from '../components/ui';
import { formatBytes, formatDuration, relativeTime } from '../lib/format';
import { useLibrary } from '../store/library';
import { useUI } from '../store/ui';
import { useIsDesktop } from '../hooks/useMediaQuery';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="px-4 py-3 md:px-6">
      <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-subtle">{title}</h2>
      <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">{children}</div>
    </section>
  );
}

function Row({ label, value, children }: { label: string; value?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex min-h-[56px] items-center justify-between gap-4 px-4 py-2">
      <div className="min-w-0">
        <div className="text-[15px] md:text-sm">{label}</div>
        {value && <div className="break-words text-xs text-muted">{value}</div>}
      </div>
      {children && <div className="shrink-0">{children}</div>}
    </div>
  );
}

const SHORTCUTS: [string, string][] = [
  ['Space', 'Play / pause'],
  ['→ / L', 'Seek forward 10s'],
  ['← / J', 'Seek back 10s'],
  ['Shift+→ / N', 'Next track'],
  ['Shift+← / P', 'Previous track'],
  ['↑ / ↓', 'Volume ±5%'],
  ['M', 'Mute / unmute'],
  ['/', 'Focus search'],
  ['Esc', 'Close dialogs & panels'],
];

export function SettingsPage() {
  const theme = useUI((s) => s.theme);
  const setTheme = useUI((s) => s.setTheme);
  const info = useLibrary((s) => s.info);
  const scan = useLibrary((s) => s.scan);
  const loadInfo = useLibrary((s) => s.loadInfo);
  const startScan = useLibrary((s) => s.startScan);
  const desktop = useIsDesktop();
  useDocumentTitle('Settings');

  useEffect(() => {
    loadInfo();
  }, [loadInfo]);

  const scanning = !!scan?.scanning;
  const pct = scan && scan.total_count ? Math.round((scan.scanned_count / scan.total_count) * 100) : 0;
  const standalone = window.matchMedia('(display-mode: standalone)').matches;

  return (
    <>
      <PageHeader title="Settings" />
      <div className="mx-auto max-w-3xl pb-8">
        <Section title="Appearance">
          <Row label="Theme" value={theme === 'dark' ? 'Dark (OLED friendly)' : 'Light'}>
            <div className="flex rounded-full border border-line bg-elevated p-1" role="group" aria-label="Theme">
              {(['dark', 'light'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={theme === t}
                  onClick={() => setTheme(t)}
                  className={cx(
                    'flex h-9 items-center gap-1.5 rounded-full px-3 text-sm font-medium',
                    theme === t ? 'bg-fg text-canvas' : 'text-muted hover:text-fg',
                  )}
                >
                  {t === 'dark' ? <Moon size={14} /> : <Sun size={14} />}
                  {t === 'dark' ? 'Dark' : 'Light'}
                </button>
              ))}
            </div>
          </Row>
        </Section>

        <Section title="Library">
          <Row
            label={scanning ? 'Scanning…' : 'Scan library'}
            value={
              scanning
                ? `${scan!.scanned_count.toLocaleString()} / ${scan!.total_count.toLocaleString()} files`
                : scan?.last_scan_at
                  ? `Last scan ${relativeTime(scan.last_scan_at)}${scan.error ? ` — error: ${scan.error}` : ''}`
                  : 'Never scanned'
            }
          >
            <Button onClick={startScan} disabled={scanning} icon={<RefreshCw size={16} className={scanning ? 'animate-spin' : ''} />}>
              {scanning ? `${pct}%` : 'Scan now'}
            </Button>
          </Row>
          {scanning && (
            <div className="px-4 pb-3">
              <div className="h-1.5 overflow-hidden rounded-full bg-hover" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Scan progress">
                <div className="h-full bg-accent transition-[width]" style={{ width: `${pct}%` }} />
              </div>
            </div>
          )}
          {info && (
            <>
              <Row label="Music folders" value={info.music_dirs.join('\n')} />
              <Row
                label="Library size"
                value={`${info.stats.tracks.toLocaleString()} tracks · ${info.stats.albums.toLocaleString()} albums · ${info.stats.artists.toLocaleString()} artists`}
              />
              <Row
                label="Storage & duration"
                value={`${formatBytes(info.stats.total_size)} · ${formatDuration(info.stats.total_duration_sec)}`}
              />
            </>
          )}
        </Section>

        {!standalone && (
          <Section title="Install">
            <Row
              label="Install as an app"
              value="In Chrome, open the ⋮ menu and choose “Install app” or “Add to Home screen” for a full-screen player with lock-screen controls."
            >
              <Smartphone size={20} className="text-muted" />
            </Row>
          </Section>
        )}

        {desktop && (
          <Section title="Keyboard shortcuts">
            <div className="grid grid-cols-1 gap-x-6 px-4 py-3 sm:grid-cols-2">
              {SHORTCUTS.map(([k, d]) => (
                <div key={k} className="flex items-center justify-between gap-3 py-1.5 text-sm">
                  <span className="text-muted">{d}</span>
                  <kbd className="rounded-md border border-line bg-elevated px-2 py-0.5 font-mono text-xs">{k}</kbd>
                </div>
              ))}
            </div>
          </Section>
        )}

        <Section title="About">
          <Row label="WaveBox" value={`Version ${info?.version ?? '…'} · self-hosted audio player`} />
          {info?.pin_enabled && (
            <Row label="Lock" value="Sign out of this device (PIN required next time).">
              <Button
                variant="danger"
                icon={<LogOut size={16} />}
                onClick={async () => {
                  await api.logout().catch(() => undefined);
                  location.reload();
                }}
              >
                Sign out
              </Button>
            </Row>
          )}
        </Section>
      </div>
    </>
  );
}
