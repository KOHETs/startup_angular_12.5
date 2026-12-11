import { command, execute } from './engine';
import { Actor, AppState, CommandBody, Entry, Offer, Result, ScenarioId } from './model';
import { createScenario } from './scenarios';

type Rejected = Extract<Result, { ok: false }>;

/** Test driver: holds the current state and sends commands as a named actor. */
export class Desk {
  state: AppState;

  constructor(scenario: ScenarioId = 'standard') {
    this.state = createScenario(scenario);
  }

  send(actor: Actor, body: CommandBody): Result {
    const { state, result } = execute(this.state, command(actor, body));
    this.state = state;
    return result;
  }

  as(personId: string, body: CommandBody): Result {
    return this.send({ kind: 'participant', id: personId }, body);
  }

  staff(body: CommandBody, staffId = 'S1'): Result {
    return this.send({ kind: 'staff', id: staffId }, body);
  }

  advance(minutes: number): Result {
    return this.send({ kind: 'system' }, { type: 'advanceTime', minutes });
  }

  /** Sends a command that must be rejected and returns the rejection. */
  rejected(result: Result): Rejected {
    if (result.ok) throw new Error(`expected a rejection but got: ${result.message}`);
    return result;
  }

  main(personId: string): Entry | undefined {
    return this.state.entries.find(
      (e) => e.personId === personId && e.slot !== 'hx' && e.slot !== 'hy' && e.status !== 'ended',
    );
  }

  entry(id: string): Entry {
    return this.state.entries.find((e) => e.id === id)!;
  }

  pendingOffer(personId: string, slot?: string): Offer | undefined {
    return this.state.offers.find(
      (o) => o.personId === personId && o.status === 'pending' && (!slot || o.slot === slot),
    );
  }

  queue(slot: string): string[] {
    return this.state.entries
      .filter((e) => e.slot === slot && e.status === 'waiting')
      .sort((a, b) => a.seq - b.seq)
      .map((e) => e.personId);
  }

  notes(personId: string): string[] {
    return this.state.notifications.filter((n) => n.personId === personId).map((n) => n.title);
  }
}
