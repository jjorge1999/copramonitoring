import { TestBed } from '@angular/core/testing';
import { Router, type RouterStateSnapshot } from '@angular/router';
import { StepBackService, phoneBackStepsBack } from './back';

function run(to = '/') {
  return TestBed.runInInjectionContext(() => phoneBackStepsBack(null, null as never, null as never, { url: to } as RouterStateSnapshot));
}

describe("the phone's Back on a screen with steps", () => {
  let trigger: 'popstate' | 'imperative' = 'popstate';
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [{ provide: Router, useValue: { currentNavigation: () => ({ trigger }) } }] });
  });
  afterEach(() => TestBed.resetTestingModule());

  it('goes back one step instead of leaving, when the screen is part-way through', () => {
    const steps = TestBed.inject(StepBackService);
    let stepped = 0;
    steps.current = () => stepped++;
    trigger = 'popstate';
    expect(run()).toBe(false);
    expect(stepped).toBe(1);
  });

  it('leaves as usual on the first step, from a link, or for the lock screen', () => {
    const steps = TestBed.inject(StepBackService);
    trigger = 'popstate';
    expect(run()).toBe(true); // nothing to step back to
    let stepped = 0;
    steps.current = () => stepped++;
    trigger = 'imperative';
    expect(run()).toBe(true); // a tap on a link
    trigger = 'popstate';
    expect(run('/lock')).toBe(true); // the app locked
    expect(stepped).toBe(0);
  });
});
