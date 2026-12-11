import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  STATUS_LABEL,
  SCHEDULE_LABEL,
  Schedule,
  SlotKey,
  cancelHandsonSession,
  freeSeats,
  hhmm,
  invite,
  overflow,
  seated,
  setCapacity,
  setGeneralMode,
  setSchedule,
  transferReserved,
  waitlist,
} from '../domain';
import { PanelContext } from '../state/panel-context';

const SLOT_KEYS: SlotKey[] = ['general', 'reserved', 'online', 'X', 'Y'];

@Component({
  selector: 'app-staff-overview',
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let s = ctx.state();
    <section>
      <h3>日程 <code class="src">settings.ts › setSchedule</code></h3>
      <div class="row wrap">
        @for (k of scheduleKeys; track k) {
          <label class="field">
            {{ scheduleLabel[k] }}
            <input type="time" [value]="hhmm(s.schedule[k])" (change)="changeSchedule(k, $event)" />
          </label>
        }
      </div>
    </section>

    <section>
      <h3>募集状況と定員 <code class="src">core.ts › seated / freeSeats / overflow</code></h3>
      <table>
        <thead><tr><th>枠</th><th>定員</th><th>使用</th><th>空き</th><th>超過</th><th>待ち</th><th>状態</th></tr></thead>
        <tbody>
          @for (r of slotRows(); track r.key) {
            <tr>
              <td>{{ r.label }}
                @if (r.key === 'general') {
                  <select (change)="changeMode($event)" [disabled]="s.now >= s.schedule.recruitStart" title="募集開始前のみ変更可">
                    <option value="fcfs" [selected]="s.generalMode === 'fcfs'">先着</option>
                    <option value="lottery" [selected]="s.generalMode === 'lottery'">抽選</option>
                  </select>
                }
              </td>
              <td><input class="num" type="number" min="0" [value]="r.capacity" (change)="changeCapacity(r.key, $event)" /></td>
              <td>{{ r.seated }}</td>
              <td>{{ r.free }}</td>
              <td [class.ng-text]="r.overflow > 0">{{ r.overflow > 0 ? '超過 ' + r.overflow : '-' }}</td>
              <td>{{ r.waiting }}</td>
              <td class="small">{{ r.closed ? r.closedReason : '受付中' }}</td>
            </tr>
          }
        </tbody>
      </table>
      <p class="muted small">使用 = 確定 + 回答待ちの取り置き。減員で超過したら既存の席は残し、空きが出るまで新規確定と繰り上げを止めます。</p>
    </section>

    <section>
      <h3>待ち順と回答待ち <code class="src">core.ts › waitlist / fillSlot</code></h3>
      <div class="cols">
        @for (q of queues(); track q.key) {
          <div>
            <h4>{{ q.label }}</h4>
            <ol class="small">
              @for (h of q.holds; track h.id) {
                <li class="hold">{{ h.who }}（{{ h.id }}）回答待ち {{ h.until }} まで</li>
              }
              @for (w of q.waiting; track w.id) {
                <li>{{ w.who }}（{{ w.id }}）{{ w.rank }}</li>
              } @empty {
                @if (!q.holds.length) { <li class="muted">なし</li> }
              }
            </ol>
          </div>
        }
      </div>
    </section>

    <section>
      <h3>登壇者・スタッフ枠 <code class="src">registration.ts › invite / transferReserved</code></h3>
      <div class="row wrap">
        <label class="field">招待する人
          <select [(ngModel)]="inviteTo">
            @for (p of participants(); track p.id) { <option [value]="p.id">{{ p.id }} {{ p.name }}</option> }
          </select>
        </label>
        <label class="field">期限（分）<input class="num" type="number" min="1" [(ngModel)]="inviteMinutes" /></label>
        <button (click)="sendInvite()">招待を送る</button>
        <span class="sep"></span>
        <label class="field">未使用の確保枠を一般枠へ<input class="num" type="number" min="1" [(ngModel)]="transferCount" /></label>
        <button class="secondary" (click)="transfer()">移管</button>
      </div>
    </section>

    <section>
      <h3>ハンズオン中止 <code class="src">registration.ts › cancelHandsonSession</code></h3>
      <div class="row wrap">
        <label class="field">理由<input [(ngModel)]="handsonReason" placeholder="例: 講師の体調不良" /></label>
        <button class="danger" (click)="cancelHandson('X')" [disabled]="s.slots.X.closed">Xを中止</button>
        <button class="danger" (click)="cancelHandson('Y')" [disabled]="s.slots.Y.closed">Yを中止</button>
      </div>
    </section>

    <section>
      <h3>全申込</h3>
      <table class="small">
        <thead><tr><th>申込番号</th><th>人</th><th>枠</th><th>状態</th><th>備考</th></tr></thead>
        <tbody>
          @for (e of s.entries; track e.id) {
            <tr>
              <td>{{ e.id }}</td><td>{{ name(e.personId) }}</td><td>{{ s.slots[e.slot].label }}</td>
              <td>{{ statusLabel[e.status] }}@if (e.checkedInAt !== undefined) { ・受付済 }</td>
              <td class="muted">{{ e.note ?? '' }}</td>
            </tr>
          }
        </tbody>
      </table>
    </section>
  `,
})
export class StaffOverview {
  protected readonly ctx = inject(PanelContext);
  protected readonly hhmm = hhmm;
  protected readonly statusLabel = STATUS_LABEL;
  protected readonly scheduleLabel = SCHEDULE_LABEL;
  protected readonly scheduleKeys = Object.keys(SCHEDULE_LABEL) as (keyof Schedule)[];

  protected inviteTo = 'F';
  protected inviteMinutes = 30;
  protected transferCount = 1;
  protected handsonReason = '';

  protected readonly participants = computed(() => this.ctx.state().people.filter((p) => p.role === 'participant' && !p.walkin));

  protected readonly slotRows = computed(() => {
    const s = this.ctx.state();
    return SLOT_KEYS.map((key) => ({
      ...s.slots[key],
      seated: seated(s, key),
      free: freeSeats(s, key),
      overflow: overflow(s, key),
      waiting: waitlist(s, key).length,
    }));
  });

  protected readonly queues = computed(() => {
    const s = this.ctx.state();
    return SLOT_KEYS.map((key) => ({
      key,
      label: s.slots[key].label,
      holds: s.entries
        .filter((e) => e.slot === key && e.hold)
        .map((e) => ({ id: e.id, who: this.name(e.personId), until: hhmm(e.hold!.expiresAt) })),
      waiting: waitlist(s, key).map((e) => ({
        id: e.id,
        who: this.name(e.personId),
        rank: e.lotteryRank ? `抽選順位 ${e.lotteryRank}` : '先着順',
      })),
    }));
  });

  protected name(personId: string): string {
    const p = this.ctx.state().people.find((x) => x.id === personId);
    return p ? `${p.id} ${p.name}` : personId;
  }

  protected changeSchedule(key: keyof Schedule, ev: Event): void {
    const [h, m] = (ev.target as HTMLInputElement).value.split(':').map(Number);
    this.ctx.run((s, id) => setSchedule(s, id, key, h * 60 + m));
  }
  protected changeMode(ev: Event): void {
    const mode = (ev.target as HTMLSelectElement).value as 'fcfs' | 'lottery';
    this.ctx.run((s, id) => setGeneralMode(s, id, mode));
  }
  protected changeCapacity(slot: SlotKey, ev: Event): void {
    const n = Number((ev.target as HTMLInputElement).value);
    this.ctx.run((s, id) => setCapacity(s, id, slot, n));
  }
  protected sendInvite(): void {
    this.ctx.run((s, id) => invite(s, id, this.inviteTo, Number(this.inviteMinutes)));
  }
  protected transfer(): void {
    this.ctx.run((s, id) => transferReserved(s, id, Number(this.transferCount)));
  }
  protected cancelHandson(slot: 'X' | 'Y'): void {
    this.ctx.run((s, id) => cancelHandsonSession(s, id, slot, this.handsonReason));
  }
}
