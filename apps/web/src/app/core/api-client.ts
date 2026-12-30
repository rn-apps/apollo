import { EnvironmentProviders, provideAppInitializer } from '@angular/core';
import { client } from '../api/client/client.gen';
import { provideHeyApiClient } from '../api/client/client/client.gen';

/** Rejects with the HttpErrorResponse, so ngkit's problem helpers can read it. */
const keepHttpError = (error: unknown, response: unknown) => response ?? error;

/** The generated API client, wired to Angular's HttpClient. */
export function provideApiClient(): EnvironmentProviders[] {
  return [
    provideHeyApiClient(client),
    provideAppInitializer(() => {
      if (!client.interceptors.error.exists(keepHttpError)) {
        client.interceptors.error.use(keepHttpError);
      }
    }),
  ];
}
