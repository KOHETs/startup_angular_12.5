import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { StaffCheckin } from './staff-checkin';
import { StaffHistory } from './staff-history';
import { StaffLottery } from './staff-lottery';
import { StaffOverview } from './staff-overview';
import { StaffVenue } from './staff-venue';

type Tab = 'overview' | 'lottery' | 'venue' | 'checkin' | 'history';

@Component({
  selector: 'app-staff-view',
  imports: [StaffOverview, StaffLottery, StaffVenue, StaffCheckin, StaffHistory],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <nav class="tabs">
      @for (t of tabs; track t.id) {
        <button [class.active]="tab() === t.id" (click)="tab.set(t.id)">{{ t.label }}</button>
      }
    </nav>
    @switch (tab()) {
      @case ('overview') { <app-staff-overview /> }
      @case ('lottery') { <app-staff-lottery /> }
      @case ('venue') { <app-staff-venue /> }
      @case ('checkin') { <app-staff-checkin /> }
      @case ('history') { <app-staff-history /> }
    }
  `,
})
export class StaffView {
  protected readonly tabs: { id: Tab; label: string }[] = [
    { id: 'overview', label: '募集状況・待ち順' },
    { id: 'lottery', label: '抽選' },
    { id: 'venue', label: '開催変更' },
    { id: 'checkin', label: '当日受付' },
    { id: 'history', label: '操作履歴' },
  ];
  protected readonly tab = signal<Tab>('overview');
}
