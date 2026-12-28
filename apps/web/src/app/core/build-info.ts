/**
 * When this copy of the app was built, set at build time with
 * `ng build --define BUILD_TIME=...` (see apps/web/package.json). Empty in
 * tests and local runs. Shown in Settings next to the Update button, so anyone
 * can tell which version a phone is on.
 */
declare const BUILD_TIME: string | undefined;
export const BUILT_AT: string = typeof BUILD_TIME === 'string' ? BUILD_TIME : '';
