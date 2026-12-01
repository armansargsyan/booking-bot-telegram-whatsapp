import { ChangeDetectionStrategy, Component } from '@angular/core';

/**
 * The product mark: a chat bubble with a check ("booked in chat") on a
 * rounded tile, in the theme's primary colours. Decorative (the name sits
 * next to it). public/favicon.svg and the PNG/ICO icons are the same drawing;
 * re-export them if it changes (see docs/PLAN.md → Admin shell).
 */
@Component({
  selector: 'app-logo',
  // No size here: each use sets one (`size-7`, …). A host default would fight
  // an override by Tailwind's class order instead of by intent.
  host: { class: 'inline-flex shrink-0', 'aria-hidden': 'true' },
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg class="size-full" viewBox="2 2 28 28" fill="none">
      <rect x="2" y="2" width="28" height="28" rx="6" class="fill-primary" />
      <path
        d="M9.5 8.5h13a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3H15l-4.5 3.5v-3.5h-1a3 3 0 0 1-3-3v-7a3 3 0 0 1 3-3Z"
        class="fill-primary-foreground"
      />
      <path
        d="M12 15.2l2.8 2.8 5.4-5.6"
        class="stroke-primary"
        stroke-width="2.6"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  `,
})
export class AppLogo {}
