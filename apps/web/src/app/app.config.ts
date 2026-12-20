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

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(appRoutes),
    provideHttpClient(withFetch()),
    ...provideApiClient(),
    provideRnForgeCoreConfig({ appName: 'apollo' }),
    provideCommandRegistry({ groupOrder: ['Navigate', 'Library', 'Admin'] }),
    provideRnfToasts({ closeLabel: 'Dismiss' }),
  ],
};
