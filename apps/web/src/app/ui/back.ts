import { Injectable, inject } from '@angular/core';
import { Router, type CanDeactivateFn } from '@angular/router';

/**
 * The phone's own Back (Android's back button or gesture) on a screen with
 * steps goes back one step, like the ‹ at the top, instead of leaving the
 * screen and losing what was typed. The top bar tells this service which
 * step-back the screen is showing, if any.
 */
@Injectable({ providedIn: 'root' })
export class StepBackService {
  current: (() => void) | null = null;
}

export const phoneBackStepsBack: CanDeactivateFn<unknown> = (_component, _route, _state, next) => {
  const steps = inject(StepBackService);
  const fn = steps.current;
  if (!fn) return true;
  // Only the phone's Back: links, buttons and the lock screen leave as usual.
  if (inject(Router).currentNavigation()?.trigger !== 'popstate') return true;
  const url = next?.url ?? '';
  if (url.startsWith('/lock') || url.startsWith('/welcome')) return true;
  fn();
  return false;
};
