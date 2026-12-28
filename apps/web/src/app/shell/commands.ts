import type { Router } from '@angular/router';
import type { Command } from '@rn-forge/ng/core';
import { BUILT_SECTIONS, NAV_ITEMS } from './navigation';

const commandId = (href: string) => `nav:${href}`;

/** The navigation icon of a command, as SVG path data; empty for any other command. */
export function navigationIcon(id: string): string[] {
  return NAV_ITEMS.find((item) => commandId(item.href) === id)?.icon ?? [];
}

/** One `Navigate`/section command per navigation item, in sidebar order. */
export function navigationCommands(router: Router): Command[] {
  return BUILT_SECTIONS.flatMap((section) =>
    section.items.map((item) => ({
      id: commandId(item.href),
      label: item.label,
      group: section.title ?? 'Navigate',
      run: () => void router.navigateByUrl(item.href),
    })),
  );
}
