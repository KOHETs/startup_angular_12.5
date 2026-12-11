import { ChangeDetectionStrategy, Component, OnInit, inject, input } from '@angular/core';
import { PanelContext } from '../state/panel-context';
import { ParticipantView } from './participant-view';
import { ResultBox } from './result-box';
import { StaffView } from './staff-view';

/**
 * One operation panel = one independent "screen". Two panels share the store but keep their own
 * previews/dialogs, which is how stale operations are reproduced side by side.
 */
@Component({
  selector: 'app-operation-panel',
  imports: [ParticipantView, StaffView, ResultBox],
  providers: [PanelContext],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="panel-head">
      <strong>{{ title() }}</strong>
      <label>操作する人
        <select [value]="ctx.actorId()" (change)="switchActor($event)">
          <optgroup label="参加者">
            @for (p of participants(); track p.id) { <option [value]="p.id" [selected]="p.id === ctx.actorId()">{{ p.id }} {{ p.name }}</option> }
          </optgroup>
          <optgroup label="運営スタッフ">
            @for (p of staff(); track p.id) { <option [value]="p.id" [selected]="p.id === ctx.actorId()">{{ p.name }}</option> }
          </optgroup>
        </select>
      </label>
    </div>
    <app-result-box [result]="ctx.result()" />
    @if (ctx.actor()?.role === 'staff') {
      <app-staff-view />
    } @else {
      <app-participant-view />
    }
  `,
})
export class OperationPanel implements OnInit {
  protected readonly ctx = inject(PanelContext);
  readonly title = input('パネル');
  readonly initialActor = input('A');

  protected participants() {
    return this.ctx.state().people.filter((p) => p.role === 'participant');
  }
  protected staff() {
    return this.ctx.state().people.filter((p) => p.role === 'staff');
  }

  ngOnInit(): void {
    this.ctx.actorId.set(this.initialActor());
  }

  protected switchActor(ev: Event): void {
    this.ctx.actorId.set((ev.target as HTMLSelectElement).value);
    this.ctx.result.set(null);
  }
}
