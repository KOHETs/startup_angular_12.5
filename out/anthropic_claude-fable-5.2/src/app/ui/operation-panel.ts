import { Component, OnInit, computed, inject, input } from '@angular/core';
import { hhmm } from '../domain/labels';
import { PanelContext } from '../state/panel-context';
import { ParticipantView } from './participant-view';
import { StaffView } from './staff-view';

/** One of the two side-by-side seats: pick who you are, optionally freeze the screen. */
@Component({
  selector: 'app-panel',
  imports: [ParticipantView, StaffView],
  providers: [PanelContext],
  templateUrl: './operation-panel.html',
})
export class OperationPanel implements OnInit {
  readonly index = input.required<number>();
  readonly initialActor = input.required<string>();

  protected readonly ctx = inject(PanelContext);
  protected readonly shownAt = computed(() => hhmm(this.ctx.view().now));
  protected readonly last = this.ctx.last;
  ngOnInit(): void {
    this.ctx.actorId.set(this.initialActor());
  }
}
