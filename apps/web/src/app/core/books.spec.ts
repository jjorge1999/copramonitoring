import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { emptyState } from '@copra/core';
import { BooksService } from './books.service';
import { SessionService } from './session.service';
import { kv } from './store';

function setup() {
  vi.spyOn(kv, 'set').mockResolvedValue();
  const fakeSession = {
    me: signal({ id: 'u-owner', name: 'Nanay', role: 'owner', deviceCode: 'D1' }),
    token: signal<string | null>('tok'),
    updateMe: async () => {},
    deviceRemoved: () => {},
  };
  TestBed.configureTestingModule({ providers: [{ provide: SessionService, useValue: fakeSession }] });
  const books = TestBed.inject(BooksService);
  books.serverState.set(emptyState());
  return books;
}

/** A fake server: each POST waits until released, so a sync can be caught half-way. */
function fakeServer() {
  const posts: string[][] = [];
  const waiting: (() => void)[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.endsWith('/api/commands')) {
      const ids = (JSON.parse(String(init!.body)).commands as { id: string }[]).map((c) => c.id);
      posts.push(ids);
      await new Promise<void>((r) => waiting.push(r));
      return new Response(JSON.stringify({ results: ids.map((id) => ({ id, ok: true })) }), { status: 200 });
    }
    return new Response(JSON.stringify({ state: emptyState(), serverTime: new Date().toISOString(), me: null }), { status: 200 });
  });
  const release = async () => {
    while (waiting.length) waiting.shift()!();
    await new Promise((r) => setTimeout(r, 0));
  };
  return { posts, release };
}

describe('entries on the phone', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    TestBed.resetTestingModule();
  });

  it('records a double tap on Yes once', async () => {
    fakeServer();
    const books = setup();
    const a = await books.submit('cash_in', { category: 'capital_in', amountCents: 50_000_00 });
    const b = await books.submit('cash_in', { category: 'capital_in', amountCents: 50_000_00 });
    expect(a).toEqual(b);
    expect(books.outbox()).toHaveLength(1);
    // A different entry is a new entry.
    await books.submit('cash_in', { category: 'capital_in', amountCents: 20_000_00 });
    expect(books.outbox()).toHaveLength(2);
  });

  it('takes the same entry again once a few seconds have passed', async () => {
    fakeServer();
    const books = setup();
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    await books.submit('cash_in', { category: 'capital_in', amountCents: 50_000_00 });
    clock.mockReturnValue(now + 5_000);
    await books.submit('cash_in', { category: 'capital_in', amountCents: 50_000_00 });
    expect(books.outbox()).toHaveLength(2);
  });

  it('sends an entry made during a sync right after it, not at the next tick', async () => {
    const server = fakeServer();
    const books = setup();
    await books.submit('cash_in', { category: 'capital_in', amountCents: 1_00 });
    await new Promise((r) => setTimeout(r, 0));
    expect(server.posts).toHaveLength(1);
    // Made while the first one is still being sent.
    await books.submit('cash_in', { category: 'capital_in', amountCents: 2_00 });
    expect(server.posts).toHaveLength(1);
    await server.release();
    await new Promise((r) => setTimeout(r, 0));
    expect(server.posts).toHaveLength(2);
    await server.release();
    await new Promise((r) => setTimeout(r, 10));
    expect(books.outbox()).toHaveLength(0);
  });
});
