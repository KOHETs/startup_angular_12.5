import { Component, Input } from '@angular/core';
const paths: Record<string, string> = {
  grid: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  users:
    'M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M14 4a4 4 0 0 1 0 8 M20 21v-2a4 4 0 0 0-3-3.8 M14 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  ticket: 'M3 6h18v4a2 2 0 0 0 0 4v4H3v-4a2 2 0 0 0 0-4z M15 7v2m0 2v2m0 2v2',
  bell: 'M5 16c2-2 2-4 2-7a5 5 0 0 1 10 0c0 3 0 5 2 7v1H5z M10 20h4',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 M12 6v6l4 2',
  desk: 'M4 4h16v16H4z M8 12l3 3 5-6',
  settings: 'M3 6h8m4 0h6M3 12h3m4 0h11M3 18h10m4 0h4 M11 3v6M6 9v6m7 0v6',
  code: 'm8 7-5 5 5 5m8-10 5 5-5 5m-3-14-2 18',
  layers: 'm12 3 10 5-10 5L2 8z M2 12l10 5 10-5 M2 16l10 5 10-5',
  pin: 'M19 9c0 5-7 12-7 12S5 14 5 9a7 7 0 1 1 14 0 M14 9a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
  calendar: 'M3 5h18v16H3z M3 10h18 M7 3v5m10-5v5',
  monitor: 'M2 4h20v13H2z M12 17v4m-5 0h10',
  arrow: 'M4 12h15m-6-6 6 6-6 6',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h1m-1 6h1m-1 6h1',
  activity: 'M2 12h5l3-8 4 16 3-8h5',
  flag: 'M4 21V4q4-3 8 0t8 0v10q-4 3-8 0t-8 0',
  menu: 'M3 6h18M3 12h18M3 18h18',
  play: 'm8 4 12 8-12 8z',
  refresh: 'M20 10a8 8 0 1 0 0 6 M20 4v6h-6',
};
@Component({
  selector: 'mi',
  template:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path [attr.d]="path"/></svg>',
  styles: [
    ':host{display:inline-flex;width:1.15em;height:1.15em;flex:none}svg{width:100%;height:100%}',
  ],
})
export class Icon {
  @Input() name = 'grid';
  get path() {
    return paths[this.name] || paths['grid'];
  }
}
