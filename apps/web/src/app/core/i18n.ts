import { Injectable, Pipe, PipeTransform, inject, signal } from '@angular/core';
import { DICT, type Key } from './dict';

export type Lang = 'fil' | 'ceb' | 'en';
export const LANGS: { id: Lang; label: string }[] = [
  { id: 'fil', label: 'Filipino' },
  { id: 'ceb', label: 'Bisaya' },
  { id: 'en', label: 'English' },
];

const INDEX: Record<Lang, number> = { en: 0, fil: 1, ceb: 2 };

@Injectable({ providedIn: 'root' })
export class I18n {
  readonly lang = signal<Lang>((localStorage.getItem('lang') as Lang) || 'fil');

  setLang(lang: Lang) {
    localStorage.setItem('lang', lang);
    document.documentElement.lang = lang;
    this.lang.set(lang);
  }

  /** The label in the chosen language, with {name} values filled in. Falls back to English. */
  t(key: Key, params?: Record<string, string | number>): string {
    return this.tIn(this.lang(), key, params);
  }

  /** The label in a given language, whatever language is chosen. */
  tIn(lang: Lang, key: Key, params?: Record<string, string | number>): string {
    const row = DICT[key];
    let s = (row?.[INDEX[lang]] || row?.[0] || key) as string;
    if (params) for (const [k, v] of Object.entries(params)) s = s.split(`{${k}}`).join(String(v));
    return s;
  }
}

/** {{ 'home.buy' | t }} — re-runs when the language changes. */
@Pipe({ name: 't', pure: false })
export class TPipe implements PipeTransform {
  private i18n = inject(I18n);
  transform(key: Key, params?: Record<string, string | number>): string {
    return this.i18n.t(key, params);
  }
}
