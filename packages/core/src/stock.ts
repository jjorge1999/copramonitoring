import { live, type State } from './types';

export interface DeliveryCost {
  /** Cost of the copra that went on this truck, at the average cost per kilo when it was loaded. */
  costCents: number;
  /** Average moisture of the stock it came from, weighted by weight. */
  avgMoistureTenths: number;
}

export interface StockSummary {
  boughtG: number;
  deliveredG: number;
  /** Weight that dried off in drying batches (negative). */
  driedG: number;
  /** Weight lost (negative) or found (positive) by stock counts the owners used. */
  countedG: number;
  /** bought − delivered + dried + counted. */
  onHandG: number;
  /** What the copra on hand cost (moving average). */
  valueCents: number;
  /** Average cost per kilo of the copra on hand (weighed kilos). */
  avgCentsPerKg: number;
  avgMoistureTenths: number;
  /** When the oldest copra still in the bodega was bought (first in, first out). */
  oldestUnsoldAt: string | null;
  lastDeliveryAt: string | null;
  /** True if at some point more was loaded than was on hand (a missing or late purchase). */
  wentNegative: boolean;
  deliveryCosts: Map<string, DeliveryCost>;
}

type Ev =
  | { kind: 'buy'; at: string; id: string; g: number; cents: number; moisture: number }
  | { kind: 'load'; at: string; id: string; g: number }
  /** Weight change that keeps the cost: drying (with the dried part's moisture going from → to) or a used count. */
  | { kind: 'adjust'; at: string; id: string; g: number; source: 'dry' | 'count'; inG?: number; from?: number; to?: number };

/**
 * Replays every purchase and loaded delivery in time order. Purchases add
 * weighed kilos and their cost; a delivery takes kilos out at the average
 * cost of what is in the bodega at that moment.
 */
export function stockSummary(state: Pick<State, 'purchase' | 'delivery'> & Partial<Pick<State, 'drying' | 'stock_count'>>): StockSummary {
  const events: Ev[] = [];
  for (const p of live(state.purchase)) {
    // Hauling to the warehouse is part of what the copra cost.
    events.push({ kind: 'buy', at: p.createdAt, id: p.id, g: p.grossG, cents: p.amountCents + p.haulCents, moisture: p.moistureTenths });
  }
  for (const d of live(state.delivery)) {
    if (d.status === 'planned' || d.loadedG == null || !d.loadedAt) continue;
    events.push({ kind: 'load', at: d.loadedAt, id: d.id, g: d.loadedG });
  }
  for (const b of live(state.drying ?? [])) {
    if (b.outG == null || !b.doneAt || b.outMoistureTenths == null) continue;
    events.push({ kind: 'adjust', at: b.doneAt, id: b.id, g: b.outG - b.inG, source: 'dry', inG: b.inG, from: b.inMoistureTenths, to: b.outMoistureTenths });
  }
  for (const c of live(state.stock_count ?? [])) {
    if (!c.acceptedAt || c.countedG === c.systemG) continue;
    events.push({ kind: 'adjust', at: c.countedAt, id: c.id, g: c.countedG - c.systemG, source: 'count' });
  }
  const order = { buy: 0, adjust: 1, load: 2 } as const;
  events.sort((a, b) => {
    const t = Date.parse(a.at) - Date.parse(b.at);
    if (t !== 0) return t;
    if (a.kind !== b.kind) return order[a.kind] - order[b.kind];
    return a.id.localeCompare(b.id);
  });

  let boughtG = 0;
  let deliveredG = 0;
  let driedG = 0;
  let countedG = 0;
  let g = 0;
  let cents = 0;
  let moistureG = 0; // sum of grams × tenths
  let lastAvgPerG = 0;
  let lastAvgMoisture = 60;
  let wentNegative = false;
  let lastDeliveryAt: string | null = null;
  const fifo: { at: string; g: number }[] = [];
  const deliveryCosts = new Map<string, DeliveryCost>();

  for (const ev of events) {
    if (ev.kind === 'buy') {
      boughtG += ev.g;
      if (g < 0) {
        // Copra was loaded before this purchase was recorded; settle the shortfall first.
        const cover = Math.min(ev.g, -g);
        const coverCents = Math.round((ev.cents * cover) / ev.g);
        g += cover;
        cents += coverCents;
        moistureG += cover * ev.moisture;
        const rest = ev.g - cover;
        if (rest > 0) {
          g += rest;
          cents += ev.cents - coverCents;
          moistureG += rest * ev.moisture;
          fifo.push({ at: ev.at, g: rest });
        }
      } else {
        g += ev.g;
        cents += ev.cents;
        moistureG += ev.g * ev.moisture;
        fifo.push({ at: ev.at, g: ev.g });
      }
      if (g > 0) {
        lastAvgPerG = cents / g;
        lastAvgMoisture = moistureG / g;
      }
    } else if (ev.kind === 'adjust') {
      // Weight changes, cost stays: the copra left carries the whole cost.
      if (ev.source === 'dry') driedG += ev.g;
      else countedG += ev.g;
      if (ev.source === 'dry' && ev.inG != null && ev.from != null && ev.to != null) {
        moistureG += ev.inG * (ev.to - ev.from) + ev.g * ev.to;
      } else {
        moistureG += ev.g * (g > 0 ? moistureG / g : lastAvgMoisture);
      }
      g += ev.g;
      if (g > 0) {
        lastAvgPerG = cents / g;
        lastAvgMoisture = moistureG / g;
      }
      // Take lost weight off the oldest copra first; found weight joins the newest.
      if (ev.g < 0) {
        let take = -ev.g;
        while (take > 0 && fifo.length) {
          const head = fifo[0]!;
          if (head.g <= take) {
            take -= head.g;
            fifo.shift();
          } else {
            head.g -= take;
            take = 0;
          }
        }
      } else if (fifo.length) fifo[fifo.length - 1]!.g += ev.g;
      else fifo.push({ at: ev.at, g: ev.g });
    } else {
      deliveredG += ev.g;
      lastDeliveryAt = ev.at;
      const avgPerG = g > 0 ? cents / g : lastAvgPerG;
      const avgMoisture = g > 0 ? moistureG / g : lastAvgMoisture;
      const cost = Math.round(ev.g * avgPerG);
      deliveryCosts.set(ev.id, { costCents: cost, avgMoistureTenths: Math.round(avgMoisture) });
      g -= ev.g;
      cents -= cost;
      moistureG -= ev.g * avgMoisture;
      if (g < 0) wentNegative = true;
      if (g <= 0) {
        // Nothing left (or a shortfall): carry no leftover rounding into the next lot.
        cents = g < 0 ? Math.round(g * avgPerG) : 0;
        moistureG = g < 0 ? g * avgMoisture : 0;
      }
      let take = ev.g;
      while (take > 0 && fifo.length) {
        const head = fifo[0]!;
        if (head.g <= take) {
          take -= head.g;
          fifo.shift();
        } else {
          head.g -= take;
          take = 0;
        }
      }
    }
  }

  const onHandG = boughtG - deliveredG + driedG + countedG;
  return {
    boughtG,
    deliveredG,
    driedG,
    countedG,
    onHandG,
    valueCents: onHandG > 0 ? cents : 0,
    avgCentsPerKg: onHandG > 0 ? Math.round((cents / g) * 1000) : 0,
    avgMoistureTenths: onHandG > 0 ? Math.round(moistureG / g) : 0,
    oldestUnsoldAt: onHandG > 0 && fifo.length ? fifo[0]!.at : null,
    lastDeliveryAt,
    wentNegative,
    deliveryCosts,
  };
}
