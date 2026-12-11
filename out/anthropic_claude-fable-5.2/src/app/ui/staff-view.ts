import { Component, signal } from '@angular/core';
import { StaffChange } from './staff-change';
import { StaffCheckin } from './staff-checkin';
import { StaffHistory } from './staff-history';
import { StaffRecruit } from './staff-recruit';

type Tab = 'recruit' | 'change' | 'checkin' | 'history';

@Component({
  selector: 'app-staff-view',
  imports: [StaffRecruit, StaffChange, StaffCheckin, StaffHistory],
  template: `
    <nav class="tabs" aria-label="運営メニュー">
      @for (t of tabs; track t.id) {
        <button type="button" [class.on]="tab() === t.id" (click)="tab.set(t.id)">
          {{ t.label }}
        </button>
      }
    </nav>
    @switch (tab()) {
      @case ('recruit') {
        <app-staff-recruit />
      }
      @case ('change') {
        <app-staff-change />
      }
      @case ('checkin') {
        <app-staff-checkin />
      }
      @case ('history') {
        <app-staff-history />
      }
    }
  `,
})
export class StaffView {
  protected readonly tabs: { id: Tab; label: string }[] = [
    { id: 'recruit', label: '募集状況・枠' },
    { id: 'change', label: '日程・開催変更' },
    { id: 'checkin', label: '当日受付' },
    { id: 'history', label: '操作履歴' },
  ];
  protected readonly tab = signal<Tab>('recruit');
}
