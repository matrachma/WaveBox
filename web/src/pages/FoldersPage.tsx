import { ChevronRight, Folder, FolderOpen } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { FolderListing } from '../api/types';
import { LibraryTabs, PlayShuffleButtons } from '../components/Common';
import { PageHeader, useDocumentTitle } from '../components/Shell';
import { TrackList } from '../components/TrackList';
import { EmptyState } from '../components/ui';
import { plural } from '../lib/format';
import { folderPath, navigate } from '../lib/router';
import { useLibrary } from '../store/library';
import { Loading } from './AlbumsPage';

export function FoldersPage({ path }: { path: string }) {
  const [data, setData] = useState<FolderListing | null>(null);
  const [error, setError] = useState('');
  const version = useLibrary((s) => s.version);
  useDocumentTitle(data?.name && path ? data.name : 'Folders');

  useEffect(() => {
    setError('');
    api
      .folders(path || undefined)
      .then(setData)
      .catch((e) => setError(e.message));
  }, [path, version]);

  const crumbs = data?.display_path ? data.display_path.split('/') : [];
  // Map each breadcrumb back to an absolute path by trimming the tail.
  const crumbPath = (i: number) => {
    if (!data?.path) return '';
    const up = crumbs.length - 1 - i;
    let p = data.path;
    for (let k = 0; k < up; k++) p = p.slice(0, Math.max(p.lastIndexOf('/'), 1));
    return p;
  };

  return (
    <>
      <PageHeader title={path && data ? data.name : 'Folders'}>
        <div className="flex flex-col gap-3">
          <LibraryTabs />
          <nav aria-label="Breadcrumb" className="no-scrollbar flex items-center gap-1 overflow-x-auto text-sm text-muted">
            <button type="button" className="shrink-0 rounded px-1 py-1 hover:text-fg" onClick={() => navigate(folderPath())}>
              All folders
            </button>
            {crumbs.map((c, i) => (
              <span key={i} className="flex shrink-0 items-center gap-1">
                <ChevronRight size={14} className="text-subtle" />
                <button
                  type="button"
                  aria-current={i === crumbs.length - 1 ? 'page' : undefined}
                  className={'rounded px-1 py-1 hover:text-fg ' + (i === crumbs.length - 1 ? 'text-fg' : '')}
                  onClick={() => navigate(folderPath(crumbPath(i)))}
                >
                  {c}
                </button>
              </span>
            ))}
          </nav>
        </div>
      </PageHeader>
      {!data && !error && <Loading />}
      {error && <EmptyState icon={<Folder size={28} />} title="Couldn't open folder">{error}</EmptyState>}
      {data && (
        <>
          {data.folders.length > 0 && (
            <ul className="py-2">
              {data.folders.map((f) => (
                <li key={f.path}>
                  <a
                    href={folderPath(f.path)}
                    onClick={(e) => {
                      e.preventDefault();
                      navigate(folderPath(f.path));
                    }}
                    className="flex min-h-[56px] items-center gap-3 px-4 transition-colors hover:bg-hover/50 md:px-6"
                  >
                    <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-elevated text-accent">
                      <FolderOpen size={20} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[15px] font-medium">{f.name}</div>
                      <div className="text-xs text-muted">{plural(f.track_count, 'track')}</div>
                    </div>
                    <ChevronRight size={18} className="text-subtle" />
                  </a>
                </li>
              ))}
            </ul>
          )}
          {data.tracks.length > 0 && (
            <>
              <div className="flex items-center justify-between px-4 pb-2 pt-4 md:px-6">
                <h2 className="text-sm font-semibold text-muted">{plural(data.tracks.length, 'track')} in this folder</h2>
                <PlayShuffleButtons tracks={data.tracks} compact />
              </div>
              <div className="pb-4 md:px-2">
                <TrackList tracks={data.tracks} sortable />
              </div>
            </>
          )}
          {data.folders.length === 0 && data.tracks.length === 0 && (
            <EmptyState icon={<Folder size={28} />} title="Empty folder" />
          )}
        </>
      )}
    </>
  );
}
