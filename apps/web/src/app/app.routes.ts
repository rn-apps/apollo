import { Route } from '@angular/router';
import { songsProviders } from './features/library/songs-providers';

const placeholder = () =>
  import('./shell/placeholder-page').then((m) => m.PlaceholderPage);

export const appRoutes: Route[] = [
  {
    path: '',
    loadComponent: () => import('./features/home/home').then((m) => m.Home),
  },
  {
    path: 'jobs',
    loadComponent: () =>
      import('./features/jobs/jobs-page').then((m) => m.JobsPage),
  },
  {
    path: 'jobs/:id',
    loadComponent: () =>
      import('./features/jobs/job-detail-page').then((m) => m.JobDetailPage),
  },
  {
    path: 'library',
    providers: songsProviders(),
    loadComponent: () =>
      import('./features/library/songs-page').then((m) => m.SongsPage),
  },
  ...[
    'library/artists',
    'library/artists/:name',
    'library/genres',
    'library/genres/:name',
    'library/composers',
    'library/composers/:name',
    'albums',
    'albums/:id',
    'searches',
    'playlists',
    'playlists/:id',
    'errors',
    'inbox',
    'history',
    'apple',
    'maintenance',
    'settings',
    'settings/annotations',
  ].map((path): Route => ({ path, loadComponent: placeholder })),
  { path: '**', redirectTo: '' },
];
