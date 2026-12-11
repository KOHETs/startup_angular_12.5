import { Component, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HeaderComponent } from './features/header/header.component';
import { StepperGuideComponent } from './features/stepper-guide/stepper-guide.component';
import { CodeInspectorComponent } from './features/code-inspector/code-inspector.component';
import { OrganizerPanelComponent } from './features/organizer/organizer-panel.component';
import { AttendeePanelComponent } from './features/attendee/attendee-panel.component';
import { DualPanelComponent } from './features/dual-panel/dual-panel.component';
import { MeetupStoreService } from './core/services/meetup-store.service';
import { CodeReferenceService } from './core/services/code-reference.service';

type SingleViewRole = 'organizer' | 'attendee';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [
    CommonModule,
    HeaderComponent,
    StepperGuideComponent,
    CodeInspectorComponent,
    OrganizerPanelComponent,
    AttendeePanelComponent,
    DualPanelComponent,
  ],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  showDualPanel = signal<boolean>(false);
  showGuide = signal<boolean>(true);
  singleViewRole = signal<SingleViewRole>('attendee');

  constructor(
    public store: MeetupStoreService,
    public codeService: CodeReferenceService
  ) {}

  toggleDualPanel() {
    this.showDualPanel.update((v) => !v);
  }

  toggleGuide() {
    this.showGuide.update((v) => !v);
  }

  setSingleRole(role: SingleViewRole) {
    this.singleViewRole.set(role);
  }
}
