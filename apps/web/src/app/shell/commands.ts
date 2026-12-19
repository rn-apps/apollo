import type { Router } from '@angular/router';
import type { Command } from '@rn-forge/ng/core';
import { NAV_SECTIONS } from './navigation';

/** One `Navigate`/section command per navigation item, in sidebar order. */
export function navigationCommands(router: Router): Command[] {
  return NAV_SECTIONS.flatMap((section) =>
    section.items.map((item) => ({
      id: `nav:${item.href}`,
      label: item.label,
      group: section.title ?? 'Navigate',
      run: () => void router.navigateByUrl(item.href),
    })),
  );
}
