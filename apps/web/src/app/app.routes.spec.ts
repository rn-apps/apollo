import type { Route } from '@angular/router';
import { appRoutes } from './app.routes';
import { NAV_ITEMS } from './shell/navigation';

function paths(routes: Route[], base = ''): string[] {
  return routes.flatMap((route) => {
    const full = [base, route.path ?? ''].filter(Boolean).join('/');
    return [full, ...paths(route.children ?? [], full)];
  });
}

it('S2.5.1: every route in the model', () => {
  const hrefs = NAV_ITEMS.map((item) => item.href);
  const pages = paths(appRoutes)
    .filter((path) => path !== '' && path !== '**')
    .filter((path) => !path.split('/').some((part) => part.startsWith(':')))
    .map((path) => `/${path}`);
  for (const page of pages) {
    expect(
      hrefs.some((href) => page === href || page.startsWith(`${href}/`)),
    ).toBe(true);
  }
});
