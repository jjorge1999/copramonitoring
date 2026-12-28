import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { crumbsFor } from './crumbs';
import { TopBar } from '../ui/ui';

describe('breadcrumbs', () => {
  it('gives the pages above this one, from Home down', () => {
    const keys = (p: string) => crumbsFor(p).map((c) => c.key);
    expect(keys('/')).toEqual([]);
    expect(keys('/buy')).toEqual(['common.home']);
    expect(keys('/more')).toEqual(['common.home']);
    expect(keys('/advance/abc/sign')).toEqual(['common.home']);
    expect(keys('/workers')).toEqual(['common.home', 'home.more']);
    expect(keys('/list/cash?x=1')).toEqual(['common.home', 'home.more']);
    expect(keys('/farmer/abc')).toEqual(['common.home', 'home.more', 'more.farmers']);
    expect(crumbsFor('/farmer/abc').map((c) => c.link)).toEqual(['/', '/more', '/farmers']);
    expect(crumbsFor('/paid-back/adv1').map((c) => c.link)).toEqual(['/', '/more', '/list/advances']);
    expect(keys('/delivery/abc')).toEqual(['common.home', 'home.more', 'list.deliveries']);
    expect(keys('/setup')).toEqual([]);
    expect(keys('/tablet')).toEqual([]);
  });

  it('shows them above the title as links', async () => {
    @Component({ selector: 'app-x', imports: [TopBar], template: `<app-top title="Pedro Santos" />` })
    class FarmerStub {}
    TestBed.configureTestingModule({ providers: [provideRouter([{ path: 'farmer/:id', component: FarmerStub }])] });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/farmer/abc');
    const el = harness.routeNativeElement!;
    const links = Array.from(el.querySelectorAll('nav.crumbs a')).map((a) => [a.textContent?.trim(), a.getAttribute('href')]);
    expect(links).toEqual([
      ['Home', '/'],
      ['More', '/more'],
      ['Farmers and statements', '/farmers'],
    ]);
    expect(el.querySelector('h1')?.textContent).toBe('Pedro Santos');
    // A labelled Back goes one level up, to the farmers list.
    const back = el.querySelector('.top-back')!;
    expect(back.textContent?.replace('‹', '').trim()).toBe('Back');
    expect(back.getAttribute('href')).toBe('/farmers');
  });
});
