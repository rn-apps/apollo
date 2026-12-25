import { provideHttpClient, withFetch } from '@angular/common/http';
import {
  ApplicationConfig,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { provideRouter } from '@angular/router';
import {
  provideCommandRegistry,
  provideRnForgeCoreConfig,
} from '@rn-forge/ng/core';
import { provideRnfToasts } from '@rn-forge/ng-tailwind';
import { appRoutes } from './app.routes';
import { provideApiClient } from './core/api-client';
import { ApiUndoAdapter } from './domain/dry-run/api-undo-adapter';
import { UNDO_ADAPTER } from './domain/dry-run/dry-run-flow';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(appRoutes),
    provideHttpClient(withFetch()),
    ...provideApiClient(),
    provideRnForgeCoreConfig({ appName: 'apollo' }),
    provideCommandRegistry({ groupOrder: ['Navigate', 'Library', 'Admin'] }),
    provideRnfToasts({ closeLabel: 'Dismiss' }),
    { provide: UNDO_ADAPTER, useClass: ApiUndoAdapter },
  ],
};
