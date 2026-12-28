import { inject } from '@angular/core';
import { Router, type CanActivateFn, type Routes } from '@angular/router';
import { SessionService } from './core/session.service';
import { phoneBackStepsBack } from './ui/back';

/** Set up and unlocked, or sent to the right first step. */
export const signedIn: CanActivateFn = async () => {
  const s = inject(SessionService);
  const router = inject(Router);
  await s.whenReady;
  if (s.device() && s.isSite()) return router.parseUrl('/tablet');
  // A visitor whose phone isn't set up sees what the app is first; a half-set-up phone goes on to its PIN.
  if (!s.device()) return router.parseUrl('/intro');
  if (!s.hasPin()) return router.parseUrl('/welcome');
  if (!s.unlocked()) return router.parseUrl('/lock');
  return true;
};

/** The shared site tablet: set up by Jomz, shows only the loader screens, no phone PIN. */
const siteTablet: CanActivateFn = async () => {
  const s = inject(SessionService);
  const router = inject(Router);
  await s.whenReady;
  if (!s.device()) return router.parseUrl('/intro');
  return s.isSite() ? true : router.parseUrl('/');
};

const ownerOnly: CanActivateFn = async () => {
  const s = inject(SessionService);
  const router = inject(Router);
  await s.whenReady;
  return s.isOwner() ? true : router.parseUrl('/');
};

/** The setup screens are for a phone that isn't set up yet; a set-up phone goes into the app. */
export const notSetUp: CanActivateFn = async () => {
  const s = inject(SessionService);
  const router = inject(Router);
  await s.whenReady;
  if (s.device() && s.isSite()) return router.parseUrl('/tablet');
  return s.device() && s.hasPin() ? router.parseUrl('/') : true;
};

/** Every screen: the phone's Back steps back inside a screen that is part-way through. */
function withPhoneBack(list: Routes): Routes {
  return list.map((r) => ({ ...r, canDeactivate: [...(r.canDeactivate ?? []), phoneBackStepsBack] }));
}

export const routes: Routes = [
  { path: 'intro', loadComponent: () => import('./pages/intro.page').then((m) => m.IntroPage) },
  { path: 'welcome', canActivate: [notSetUp], loadComponent: () => import('./pages/welcome.page').then((m) => m.WelcomePage) },
  { path: 'lock', loadComponent: () => import('./pages/lock.page').then((m) => m.LockPage) },
  { path: 'setup', canDeactivate: [phoneBackStepsBack], loadComponent: () => import('./pages/setup.page').then((m) => m.SetupPage) },
  { path: 'tablet', canActivate: [siteTablet], loadComponent: () => import('./pages/tablet.page').then((m) => m.TabletPage) },
  {
    path: '',
    canActivate: [signedIn],
    children: withPhoneBack([
      { path: '', loadComponent: () => import('./pages/home.page').then((m) => m.HomePage) },
      { path: 'buy', loadComponent: () => import('./pages/buy.page').then((m) => m.BuyPage) },
      { path: 'deliver', loadComponent: () => import('./pages/deliver.page').then((m) => m.DeliverPage) },
      { path: 'cash-out', loadComponent: () => import('./pages/cash-out.page').then((m) => m.CashOutPage) },
      { path: 'advance', loadComponent: () => import('./pages/advance.page').then((m) => m.AdvancePage) },
      { path: 'shareholders', loadComponent: () => import('./pages/shareholders.page').then((m) => m.ShareholdersPage) },
      { path: 'shareholders/pay/:id', loadComponent: () => import('./pages/share-pay.page').then((m) => m.SharePayPage) },
      { path: 'paid-back/:id', loadComponent: () => import('./pages/paid-back.page').then((m) => m.PaidBackPage) },
      { path: 'advance/:id/sign', loadComponent: () => import('./pages/sign.page').then((m) => m.SignPage) },
      { path: 'approvals', canActivate: [ownerOnly], loadComponent: () => import('./pages/approvals.page').then((m) => m.ApprovalsPage) },
      { path: 'more', loadComponent: () => import('./pages/more.page').then((m) => m.MorePage) },
      { path: 'price', loadComponent: () => import('./pages/price.page').then((m) => m.PricePage) },
      { path: 'capital', canActivate: [ownerOnly], loadComponent: () => import('./pages/capital.page').then((m) => m.CapitalPage) },
      { path: 'count', loadComponent: () => import('./pages/count.page').then((m) => m.CountPage) },
      { path: 'workers', loadComponent: () => import('./pages/workers.page').then((m) => m.WorkersPage) },
      { path: 'loaders', loadComponent: () => import('./pages/loaders.page').then((m) => m.LoadersPage) },
      { path: 'pay', loadComponent: () => import('./pages/pay.page').then((m) => m.PayPage) },
      { path: 'bodega', loadComponent: () => import('./pages/bodega.page').then((m) => m.BodegaPage) },
      { path: 'delivery/:id', loadComponent: () => import('./pages/delivery.page').then((m) => m.DeliveryPage) },
      { path: 'farmers', loadComponent: () => import('./pages/farmers.page').then((m) => m.FarmersPage) },
      { path: 'farmer/:id', loadComponent: () => import('./pages/farmers.page').then((m) => m.FarmerPage) },
      { path: 'summary', canActivate: [ownerOnly], loadComponent: () => import('./pages/summary.page').then((m) => m.SummaryPage) },
      { path: 'pca', canActivate: [ownerOnly], loadComponent: () => import('./pages/summary.page').then((m) => m.PcaPage) },
      { path: 'list/:kind', loadComponent: () => import('./pages/list.page').then((m) => m.ListPage) },
      { path: 'whats-new', loadComponent: () => import('./pages/whats-new.page').then((m) => m.WhatsNewPage) },
      { path: 'checks', loadComponent: () => import('./pages/checks.page').then((m) => m.ChecksPage) },
      { path: 'settings', loadComponent: () => import('./pages/settings.page').then((m) => m.SettingsPage) },
      { path: 'receipt/:kind/:id', loadComponent: () => import('./pages/receipt.page').then((m) => m.ReceiptPage) },
    ]),
  },
  { path: '**', redirectTo: '' },
];
