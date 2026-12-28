import { applyChanges, applyCommand, emptyState, type Actor, type CommandEnvelope, type CommandType, type State } from '../src/index';

export const OWNER: Actor = { userId: 'u-owner', role: 'owner', deviceCode: 'A1' };
export const OWNER2: Actor = { userId: 'u-owner2', role: 'owner', deviceCode: 'A2' };
export const MANAGER: Actor = { userId: 'u-manager', role: 'manager', deviceCode: 'M1' };
export const SITE: Actor = { userId: 'u-site', role: 'site', deviceCode: 'T1' };

/** A tiny 1x1 PNG, long enough to pass the signature check. */
export const SIG = 'data:image/png;base64,' + 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='.repeat(2);

export function baseState(): State {
  const s = emptyState();
  s.app_user = [
    { id: OWNER.userId, name: 'Nanay', role: 'owner', disabledAt: null, createdAt: '2026-12-01T00:00:00Z' },
    { id: OWNER2.userId, name: 'Tatay', role: 'owner', disabledAt: null, createdAt: '2026-12-01T00:00:00Z' },
    { id: MANAGER.userId, name: 'Manager', role: 'manager', disabledAt: null, createdAt: '2026-12-01T00:00:00Z' },
    { id: SITE.userId, name: 'Site tablet', role: 'site', disabledAt: null, createdAt: '2026-12-01T00:00:00Z' },
  ];
  return s;
}

let seq = 0;
export function cmdId(): string {
  seq++;
  return `cmd-${String(seq).padStart(8, '0')}`;
}

/** Book keeper for tests: applies commands like the server does and fails loudly on errors. */
export class Books {
  state: State;
  constructor(state: State = baseState()) {
    this.state = state;
  }

  run(actor: Actor, type: CommandType, payload: Record<string, unknown>, at: string, id = cmdId()): string {
    const cmd: CommandEnvelope = { id, type, at, payload };
    const res = applyCommand(this.state, cmd, actor, at);
    if (!res.ok) throw new Error(`${type} failed: ${res.error}${res.detail ? ' ' + res.detail : ''}`);
    this.state = applyChanges(this.state, res.changes);
    return id;
  }

  tryRun(actor: Actor, type: CommandType, payload: Record<string, unknown>, at: string) {
    return applyCommand(this.state, { id: cmdId(), type, at, payload }, actor, at);
  }
}
