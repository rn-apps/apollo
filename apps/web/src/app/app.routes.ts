import { Route } from '@angular/router';

const placeholder = () =>
  import('./shell/placeholder-page').then((m) => m.PlaceholderPage);

export const appRoutes: Route[] = [
  {
    path: '',
    loadComponent: () => import('./features/home/home').then((m) => m.Home),
  },
  ...[
    'library',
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
    'jobs',
    'jobs/:id',
    'history',
    'apple',
    'maintenance',
    'settings',
    'settings/annotations',
  ].map((path): Route => ({ path, loadComponent: placeholder })),
  { path: '**', redirectTo: '' },
];
