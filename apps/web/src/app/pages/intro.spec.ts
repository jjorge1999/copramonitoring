import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { I18n } from '../core/i18n';
import { InstallService } from '../core/install.service';
import { SessionService } from '../core/session.service';
import { IntroPage } from './intro.page';

function mount(device: unknown, way: string) {
  TestBed.configureTestingModule({
    imports: [IntroPage],
    providers: [
      provideRouter([]),
      { provide: SessionService, useValue: { device: signal(device) } },
      { provide: InstallService, useValue: { way: () => way, isAndroid: () => way === 'prompt' || way === 'android', apkReady: signal(false), prompt: async () => true } },
    ],
  });
  TestBed.inject(I18n).setLang('en');
  const f = TestBed.createComponent(IntroPage);
  f.detectChanges();
  return f.nativeElement as HTMLElement;
}

describe('introduction page', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('tells a visitor what the app is and how to set up this phone', () => {
    const el = mount(null, 'other');
    const text = el.textContent ?? '';
    expect(text).toContain('Copra buying and selling, kept simple');
    expect(text).toContain('Advances with a signature');
    expect(text).toContain('Get a setup code.');
    expect(Array.from(el.querySelectorAll('a')).some((a) => a.textContent?.includes('Set up this phone'))).toBe(true);
  });

  it('sends a phone that is already set up into the app', () => {
    const el = mount({ token: 't', me: { id: 'u', role: 'owner' } }, 'installed');
    expect(Array.from(el.querySelectorAll('a')).some((a) => a.textContent?.includes('Open the app'))).toBe(true);
  });

  it("gives iPhone users the Share steps and says the home-screen app needs a new setup code once", () => {
    const text = mount(null, 'ios').textContent ?? '';
    expect(text).toContain('Add to Home Screen');
    expect(text).toContain('asks for a setup code again');
  });

  it('offers the install button on Android, and nothing once installed', () => {
    expect(mount(null, 'prompt').textContent).toContain('Install the app');
    TestBed.resetTestingModule();
    expect(mount(null, 'installed').querySelector('.install')).toBeNull();
  });
});
