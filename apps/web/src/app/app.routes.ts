import { Route } from '@angular/router';
import { inboxEditorProviders } from './domain/media-editor/inbox-editor-providers';
import { trackEditorProviders } from './domain/media-editor/track-editor-providers';
import { provideCheckedDetails } from './features/errors/errors-details';
import { FACETS } from './features/facets/facets';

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
    providers: trackEditorProviders(),
    loadComponent: () =>
      import('./features/library/songs-page').then((m) => m.SongsPage),
  },
  {
    path: 'albums',
    providers: trackEditorProviders(),
    loadComponent: () =>
      import('./features/albums/albums-page').then((m) => m.AlbumsPage),
  },
  {
    path: 'albums/:id',
    providers: trackEditorProviders(),
    loadComponent: () =>
      import('./features/albums/album-page').then((m) => m.AlbumPage),
  },
  {
    path: 'searches',
    providers: trackEditorProviders(),
    loadComponent: () =>
      import('./features/library/searches-page').then((m) => m.SearchesPage),
  },
  {
    path: 'inbox',
    providers: inboxEditorProviders(),
    loadComponent: () =>
      import('./features/inbox/inbox-page').then((m) => m.InboxPage),
  },
  {
    path: 'inbox/promote',
    providers: inboxEditorProviders(),
    loadComponent: () =>
      import('./features/inbox/promote-page').then((m) => m.PromotePage),
  },
  {
    path: 'inbox/parse',
    providers: inboxEditorProviders(),
    loadComponent: () =>
      import('./features/inbox/parse-page').then((m) => m.ParsePage),
  },
  {
    path: 'errors',
    providers: [...trackEditorProviders(), provideCheckedDetails()],
    loadComponent: () =>
      import('./features/errors/errors-page').then((m) => m.ErrorsPage),
  },
  {
    path: 'settings',
    loadComponent: () =>
      import('./features/settings/settings-page').then((m) => m.SettingsPage),
  },
  {
    path: 'apple',
    loadComponent: () =>
      import('./features/apple/apple-page').then((m) => m.ApplePage),
  },
  {
    path: 'settings/annotations',
    loadComponent: () =>
      import('./features/settings/annotations-page').then(
        (m) => m.AnnotationsPage,
      ),
  },
  ...Object.values(FACETS).flatMap((facet): Route[] => [
    {
      path: `library/${facet.slug}`,
      data: { facet },
      providers: trackEditorProviders(),
      loadComponent: () =>
        import('./features/facets/facet-page').then((m) => m.FacetPage),
    },
    {
      path: `library/${facet.slug}/:value`,
      data: { facet },
      providers: trackEditorProviders(),
      loadComponent: () =>
        import('./features/facets/facet-tracks-page').then(
          (m) => m.FacetTracksPage,
        ),
    },
  ]),
  {
    path: 'maintenance',
    loadComponent: () =>
      import('./features/maintenance/maintenance-page').then(
        (m) => m.MaintenancePage,
      ),
  },
  {
    path: 'playlists',
    providers: trackEditorProviders(),
    loadComponent: () =>
      import('./features/playlists/playlists-page').then(
        (m) => m.PlaylistsPage,
      ),
  },
  {
    path: 'playlists/:id',
    providers: trackEditorProviders(),
    loadComponent: () =>
      import('./features/playlists/playlist-page').then((m) => m.PlaylistPage),
  },
  ...['history'].map((path): Route => ({
    path,
    loadComponent: placeholder,
  })),
  { path: '**', redirectTo: '' },
];
