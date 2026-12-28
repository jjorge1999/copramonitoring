import { Component, computed, inject, input } from '@angular/core';
import { I18n, TPipe } from '../core/i18n';
import { APK_URL, InstallService } from '../core/install.service';

/**
 * Put the app on the home screen, in plain steps. On Android: one button (or
 * the app file); on iPhone and iPad: Share, then Add to Home Screen, and the
 * one-time setup code the home-screen app asks for. Hidden once installed.
 */
@Component({
  selector: 'app-install',
  imports: [TPipe],
  template: `
    @switch (way()) {
      @case ('prompt') {
        <section class="card install">
          <p class="sentence">{{ 'install.why' | t }}</p>
          <button type="button" class="btn primary big" (click)="install.prompt()">{{ 'install.button' | t }}</button>
          @if (showApk()) {
            <a class="btn big" [href]="apk" download>{{ 'install.apk' | t }}</a>
            <p class="hint">{{ 'install.apk_note' | t }}</p>
          }
          @if (signedIn()) {
            <p class="hint">{{ 'install.android_signed_in' | t }}</p>
          }
        </section>
      }
      @case ('android') {
        <section class="card install">
          <p class="sentence">{{ 'install.why' | t }}</p>
          <ol class="steps">
            <li>{{ 'install.android_1' | t }}</li>
            <li>{{ 'install.android_2' | t }}</li>
          </ol>
          @if (showApk()) {
            <a class="btn big" [href]="apk" download>{{ 'install.apk' | t }}</a>
            <p class="hint">{{ 'install.apk_note' | t }}</p>
          }
        </section>
      }
      @case ('ios') {
        <section class="card install">
          <p class="sentence">{{ 'install.why' | t }}</p>
          <ol class="steps">
            <li>{{ 'install.ios_1' | t }}</li>
            <li>{{ 'install.ios_2' | t }}</li>
            <li>{{ 'install.ios_3' | t }}</li>
          </ol>
          <p class="alert">{{ 'install.ios_code' | t }}</p>
        </section>
      }
    }
  `,
})
export class InstallPanel {
  readonly install = inject(InstallService);
  readonly i18n = inject(I18n);
  /** Whether this phone is already set up, so we can say what carries over. */
  readonly signedIn = input(false);
  /** The Android app file is offered only where it was built (see the Android workflow). */
  /** Shown only once the site serves the Android app file; a page can force it for tests. */
  readonly apkReady = input<boolean | null>(null);
  readonly apk = APK_URL;
  readonly way = computed(() => this.install.way());
  /** More shows the Android app on a card of its own, for every device, so it is left out here. */
  readonly apkFile = input(true);
  readonly showApk = computed(() => this.apkFile() && (this.apkReady() ?? this.install.apkReady()) && this.install.isAndroid());
}
