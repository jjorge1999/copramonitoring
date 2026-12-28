import { Component, DestroyRef, ElementRef, afterNextRender, computed, effect, input, model, output, signal, viewChild } from '@angular/core';
import { StepBackService } from './back';
import { Location } from '@angular/common';
import { inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { crumbsFor, type Crumb } from '../core/crumbs';
import { parseNumber } from '../core/format';
import { TPipe } from '../core/i18n';
import type { Key } from '../core/dict';

/** Screen title with a big Back button. */
@Component({
  selector: 'app-top',
  imports: [TPipe, RouterLink],
  template: `
    <header class="top">
      <!-- A big, labelled Back on every inner page: the installed app has no browser Back. -->
      @if (back()) {
        <button type="button" class="top-back" (click)="goBack()"><span class="top-back-arrow" aria-hidden="true">‹</span>{{ 'common.back' | t }}</button>
      } @else if (parent) {
        <a class="top-back" [routerLink]="parent.link"><span class="top-back-arrow" aria-hidden="true">‹</span>{{ 'common.back' | t }}</a>
      } @else {
        <a class="top-back" routerLink="/"><span class="top-back-arrow" aria-hidden="true">‹</span>{{ 'common.home' | t }}</a>
      }
      <div class="top-titles">
        @if (crumbs.length) {
          <nav class="crumbs" [attr.aria-label]="'common.you_are_here' | t">
            @for (c of crumbs; track c.link) {
              <a [routerLink]="c.link">{{ c.key | t }}</a>
              <span class="crumb-sep" aria-hidden="true">›</span>
            }
          </nav>
        }
        <h1>{{ title() }}</h1>
      </div>
    </header>
  `,
})
export class TopBar {
  title = input.required<string>();
  /** When set, Back calls this instead of going to the previous page (used for steps inside one screen). */
  back = input<(() => void) | null>(null);
  private location = inject(Location);
  /** The pages above this one, each a tap away: Home › More › Farmers. */
  readonly crumbs: Crumb[] = crumbsFor(
    '/' + inject(ActivatedRoute).snapshot.pathFromRoot.flatMap((r) => r.url.map((u) => u.path)).join('/'),
  );
  /** Where Back goes when the page isn't part-way through: one level up. */
  readonly parent: Crumb | null = this.crumbs.at(-1) ?? null;

  constructor() {
    // The phone's Back does the same as this one while a screen is part-way through.
    const steps = inject(StepBackService);
    let mine: (() => void) | null = null;
    effect(() => {
      mine = this.back();
      steps.current = mine;
    });
    inject(DestroyRef).onDestroy(() => {
      if (steps.current === mine) steps.current = null;
    });
  }
  goBack() {
    const fn = this.back();
    if (fn) fn();
    else this.location.back();
  }
}

/** One big number to type, with its unit. */
@Component({
  selector: 'app-number',
  template: `
    <label class="q">
      <span class="q-text">{{ label() }}</span>
      <span class="num-row">
        <input
          #box
          class="num"
          type="text"
          inputmode="decimal"
          enterkeyhint="next"
          autocomplete="off"
          [value]="text()"
          (input)="onInput($any($event.target).value)"
          (keydown.enter)="enter.emit()"
        />
        <span class="unit">{{ unit() }}</span>
      </span>
      @if (hint()) {
        <span class="hint">{{ hint() }}</span>
      }
    </label>
  `,
})
export class NumberInput {
  label = input.required<string>();
  unit = input('');
  hint = input('');
  value = model<number | null>(null);
  enter = output<void>();
  text = signal('');
  box = viewChild<ElementRef<HTMLInputElement>>('box');

  constructor() {
    afterNextRender(() => {
      const v = this.value();
      if (v != null) this.text.set(String(v));
      const box = this.box()?.nativeElement;
      box?.focus();
      // The iPhone's number keypad has no Enter key and covers the bottom of the
      // screen, so once it is up, bring the question to the top: its Next button
      // then sits just under the box, above the keypad.
      setTimeout(() => box?.closest('.q')?.scrollIntoView?.({ block: 'start', behavior: 'smooth' }), 350);
    });
  }

  onInput(t: string) {
    this.text.set(t);
    this.value.set(parseNumber(t));
  }
}

export interface PickItem {
  id: string;
  label: string;
  sub?: string;
}

/** Pick from a short list, most recent first. Adding a new name is one more tap. */
@Component({
  selector: 'app-pick',
  imports: [TPipe],
  template: `
    <div class="q">
      <span class="q-text">{{ label() }}</span>
      @if (items().length > 8) {
        <input class="search" type="search" [placeholder]="'common.search' | t" [value]="query()" (input)="query.set($any($event.target).value)" />
      }
      <div class="pick-list">
        @for (item of shown(); track item.id) {
          <button type="button" class="pick" [class.on]="item.id === selected()" (click)="picked.emit(item.id)">
            <span>{{ item.label }}</span>
            @if (item.sub) {
              <small>{{ item.sub }}</small>
            }
          </button>
        }
        @if (allowNone()) {
          <button type="button" class="pick" [class.on]="selected() === ''" (click)="picked.emit('')">{{ noneLabel() }}</button>
        }
      </div>
      @if (addLabel()) {
        @if (adding()) {
          <div class="add-row">
            <input class="search" [placeholder]="'common.name' | t" [value]="newName()" (input)="newName.set($any($event.target).value)" (keydown.enter)="saveNew()" />
            <button type="button" class="btn primary" [disabled]="!newName().trim()" (click)="saveNew()">
              {{ 'common.save' | t }}
            </button>
          </div>
        } @else {
          <button type="button" class="btn" (click)="adding.set(true)">+ {{ addLabel() }}</button>
        }
      }
    </div>
  `,
})
export class PickList {
  label = input.required<string>();
  items = input.required<PickItem[]>();
  selected = input<string | null>(null);
  addLabel = input('');
  allowNone = input(false);
  noneLabel = input('');
  picked = output<string>();
  added = output<string>();
  query = signal('');
  adding = signal(false);
  newName = signal('');

  saveNew(): void {
    const name = this.newName().trim();
    if (!name) return;
    this.added.emit(name);
    this.adding.set(false);
    this.newName.set('');
  }
  shown = computed(() => {
    const q = this.query().trim().toLowerCase();
    return q ? this.items().filter((i) => i.label.toLowerCase().includes(q)) : this.items();
  });
}

export interface ReadLine {
  label: string;
  value: string;
  strong?: boolean;
}

/** The plain read-back before saving, with big Yes and No buttons. */
@Component({
  selector: 'app-readback',
  imports: [TPipe],
  template: `
    <section class="readback">
      <p class="sentence">{{ sentence() }}</p>
      <dl>
        @for (l of lines(); track l.label) {
          <div class="line" [class.strong]="l.strong">
            <dt>{{ l.label }}</dt>
            <dd>{{ l.value }}</dd>
          </div>
        }
      </dl>
      @for (w of warnings(); track w) {
        <p class="warn">{{ w }}</p>
      }
      @if (error()) {
        <p class="error">{{ error() }}</p>
      }
      <p class="q-text">{{ question() || ('common.is_right' | t) }}</p>
      <div class="yes-no">
        <button type="button" class="btn no" (click)="no.emit()">{{ 'common.no' | t }}</button>
        <button type="button" class="btn yes" [disabled]="busy() || blocked()" (click)="yes.emit()">{{ yesLabel() || ('common.yes' | t) }}</button>
      </div>
    </section>
  `,
})
export class ReadBack {
  sentence = input.required<string>();
  lines = input<ReadLine[]>([]);
  warnings = input<string[]>([]);
  error = input('');
  question = input('');
  yesLabel = input('');
  busy = input(false);
  /** Yes stays off until something above it is filled in, like a reason. */
  blocked = input(false);
  yes = output<void>();
  no = output<void>();
}

/** Sign with a finger. Gives a PNG data URL, or null while empty. */
@Component({
  selector: 'app-signature',
  imports: [TPipe],
  template: `
    <div class="q">
      <span class="q-text">{{ label() }}</span>
      <canvas
        #pad
        class="sig"
        (pointerdown)="start($event)"
        (pointermove)="move($event)"
        (pointerup)="end()"
        (pointercancel)="end()"
        (pointerleave)="end()"
      ></canvas>
      <button type="button" class="btn small" (click)="clear()">{{ 'common.clear' | t }}</button>
    </div>
  `,
})
export class SignaturePad {
  label = input.required<string>();
  signed = output<string | null>();
  pad = viewChild.required<ElementRef<HTMLCanvasElement>>('pad');
  private drawing = false;
  private strokes = 0;
  private ctx: CanvasRenderingContext2D | null = null;

  constructor() {
    afterNextRender(() => {
      const c = this.pad().nativeElement;
      const ratio = window.devicePixelRatio || 1;
      c.width = c.clientWidth * ratio;
      c.height = c.clientHeight * ratio;
      this.ctx = c.getContext('2d');
      if (this.ctx) {
        this.ctx.scale(ratio, ratio);
        this.ctx.lineWidth = 3;
        this.ctx.lineCap = 'round';
        this.ctx.strokeStyle = '#111';
        this.ctx.fillStyle = '#fff';
        this.ctx.fillRect(0, 0, c.width, c.height);
      }
    });
  }

  private point(e: PointerEvent) {
    const r = this.pad().nativeElement.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  start(e: PointerEvent) {
    e.preventDefault();
    this.pad().nativeElement.setPointerCapture(e.pointerId);
    this.drawing = true;
    const p = this.point(e);
    this.ctx?.beginPath();
    this.ctx?.moveTo(p.x, p.y);
  }

  move(e: PointerEvent) {
    if (!this.drawing || !this.ctx) return;
    const p = this.point(e);
    this.ctx.lineTo(p.x, p.y);
    this.ctx.stroke();
  }

  end() {
    if (!this.drawing) return;
    this.drawing = false;
    this.strokes++;
    this.signed.emit(this.strokes > 0 ? this.pad().nativeElement.toDataURL('image/png') : null);
  }

  clear() {
    const c = this.pad().nativeElement;
    if (this.ctx) {
      this.ctx.fillRect(0, 0, c.width, c.height);
    }
    this.strokes = 0;
    this.signed.emit(null);
  }
}

/** Translated label for an error code from the rules. */
export function errorKey(code: string): Key {
  const known = [
    'bad_input',
    'not_allowed',
    'not_found',
    'wrong_state',
    'moisture_reject',
    'duplicate_ticket',
    'too_much',
    'rate_not_accepted',
    'clock_wrong',
    'offline',
    'bad_code',
    'too_many_tries',
    'nothing_due',
    'week_paid',
    'removed',
    'has_advance',
    'pay_owed',
    'on_site',
    'copra_on_truck',
  ];
  return (known.includes(code) ? `err.${code}` : 'err.other') as Key;
}

/**
 * What a number means, shown by colour and by a small mark, so colour is
 * never the only sign: good (money in, profit) green with ▲, bad (money out,
 * a loss, below zero) red with ▼, warn (something to look at) amber with !.
 */
export type Tone = 'good' | 'bad' | 'warn';
export const TONE_MARK: Record<Tone, string> = { good: '▲', bad: '▼', warn: '!' };

/** Above zero is good, below zero is bad, zero has no tone. */
export function signTone(n: number | null | undefined): Tone | undefined {
  if (n == null || n === 0) return undefined;
  return n > 0 ? 'good' : 'bad';
}
