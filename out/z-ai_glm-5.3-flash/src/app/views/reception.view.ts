import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AppStore } from '../state/app-store';
import { Person, fmtTime, personName } from '../core/models';
import {
  BatchRow,
  activeCheckIn,
  attendanceCsv,
  checkInStatusOf,
  classifyBatch,
  daySlotInfo,
  hasActiveBodyApplication,
  isAbsent,
  phases,
} from '../core/engine';

/**
 * 運営・当日受付タブ。
 * 検索受付: checkInByAppNumber / 一括受付: batchCheckIn(実行時に最新状態で再判定) /
 * CSV: attendanceCsv / 欠席扱い: markAbsent / 復活: restoreFromAbsent / 当日枠確定: confirmWalkIn / 受付取消: revokeCheckIn
 */
@Component({
  selector: 'app-reception',
  imports: [FormsModule],
  template: `
    @if (!store.isStaff()) {
      <div class="banner"><span class="label">運営スタッフに切り替えて操作してください。</span> 現在: {{ store.actor()?.name }}</div>
    }
    @if (!ph().receptionOpen) {
      <div class="banner"><span class="label">受付開始({{ fmt(s().settings.receptionStart) }})前です。</span> ヘッダーでデモ時刻を進めると試せます(受付デモプリセットも利用可)。</div>
    }

    <div class="grid2">
      <div>
        <div class="card">
          <h2>検索してチェックイン <span class="coderef">engine.ts › checkInByAppNumber / checkInStatusOf</span></h2>
          <div class="row">
            <input type="text" style="flex:1" [(ngModel)]="query" placeholder="申込番号または名前(例: 1004 / 山田)" (ngModelChange)="onQuery()" />
          </div>
          @if (matches().length > 0) {
            <table style="margin-top:8px">
              <thead><tr><th>番号</th><th>名前</th><th>状態</th><th></th></tr></thead>
              <tbody>
                @for (m of matches(); track m.id) {
                  <tr>
                    <td class="mono">{{ m.appNumber }}</td>
                    <td>{{ m.name }}</td>
                    <td class="small">{{ m.message }}</td>
                    <td>
                      @if (m.status === 'receivable') {
                        <button class="btn primary small" (click)="store.checkIn(m.appNumber)" title="engine.ts › checkInByAppNumber">チェックイン</button>
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
            @if (sameNameWarning()) { <p class="small" style="color:var(--warn)">⚠ 同姓同名がいます。名前だけでは1人に決められないため、申込番号で選んでください。</p> }
          } @else {
            <p class="hint">申込番号(1001〜1008)または名前の一部で検索します。</p>
          }
        </div>

        <div class="card">
          <h2>一括受付(申込番号を複数行貼り付け) <span class="coderef">engine.ts › classifyBatch / batchCheckIn</span></h2>
          <textarea rows="4" [(ngModel)]="batchText" placeholder="1001&#10;1002&#10;1004"></textarea>
          <div class="row" style="margin-top:6px">
            <button class="btn" (click)="doPreview()" title="engine.ts › classifyBatch">プレビュー</button>
            <button class="btn primary" (click)="doExecute()" title="engine.ts › batchCheckIn(実行時に再判定)">実行</button>
            <button class="btn small" (click)="fillSample()">サンプル入力</button>
          </div>
          @if (batchPreview(); as rows) {
            <table style="margin-top:8px">
              <thead><tr><th>行</th><th>番号</th><th>判定</th><th>内容</th></tr></thead>
              <tbody>
                @for (r of rows; track r.line) {
                  <tr [class.muted]="r.status !== 'receivable'">
                    <td class="num">{{ r.line }}</td>
                    <td class="mono">{{ r.input }}</td>
                    <td><span class="badge" [class.ok]="r.status === 'receivable'" [class.warn]="r.status === 'received'" [class.bad]="r.status === 'blocked'">{{ rowLabel(r.status) }}</span></td>
                    <td class="small">{{ r.name !== '-' ? r.name + ' — ' : '' }}{{ r.message }}</td>
                  </tr>
                }
              </tbody>
            </table>
            <p class="hint">実行時にも最新状態で再判定し、受付可能な行だけを反映します(プレビュー後の変化にも安全)。</p>
          }
        </div>
      </div>

      <div>
        <div class="card">
          <h2>当日枠の開放 <span class="coderef">engine.ts › markAbsent / restoreFromAbsent / confirmWalkIn</span></h2>
          <p class="small">
            開放可能時刻: {{ fmt(s().settings.daySlotReleaseTime) }}(@if (ph().dayReleasable) { <span class="badge ok">開放可能</span> } @else { <span class="badge">未達</span> })<br />
            空いた席: {{ day().freed }} / 当日受付枠から入場: {{ day().walkIns }} / 当日受付枠の空き: <b>{{ day().free }}</b>
          </p>
          <table>
            <thead><tr><th>番号</th><th>名前</th><th>状態</th><th>操作</th></tr></thead>
            <tbody>
              @for (p of onsiteConfirmed(); track p.appId) {
                <tr>
                  <td class="mono">{{ p.appNumber }}</td>
                  <td>{{ p.name }}</td>
                  <td class="small">
                    @if (p.received) { <span class="badge ok">受付済み</span> }
                    @else if (p.absent) { <span class="badge bad">欠席扱い</span> }
                    @else { <span class="badge">未受付</span> }
                    @if (p.excessNote) { <span class="badge warn">{{ p.excessNote }}</span> }
                  </td>
                  <td class="small">
                    @if (absentArmed() === p.personId) {
                      <div class="stack">
                        <input type="text" [(ngModel)]="absentReason" placeholder="理由" style="width:180px" />
                        <div class="row">
                          <button class="btn danger small" (click)="doAbsent(p.personId)" title="engine.ts › markAbsent">欠席扱いを確定</button>
                          <button class="btn small" (click)="absentArmed.set(null)">やめる</button>
                        </div>
                      </div>
                    } @else if (p.received) {
                      <button class="btn small" (click)="armRevoke(p.personId)" title="engine.ts › revokeCheckIn">受付を取り消し</button>
                    } @else if (p.absent) {
                      <button class="btn small" (click)="store.restoreFromAbsent(p.personId)" title="engine.ts › restoreFromAbsent">復活させる</button>
                    } @else {
                      <button class="btn warn small" [disabled]="!ph().dayReleasable || !isGeneral(p.personId)" (click)="absentArmed.set(p.personId)"
                              title="engine.ts › absenceEligibility">欠席扱いに…</button>
                    }
                  </td>
                </tr>
              }
              @if (onsiteConfirmed().length === 0) { <tr><td colspan="4" class="muted">現地確定者はいません</td></tr> }
            </tbody>
          </table>
          @if (revokeTarget(); as rid) {
            <div class="row" style="margin-top:6px">
              <span class="small">{{ name(rid) }} の受付取消:</span>
              <input type="text" [(ngModel)]="revokeReason" placeholder="理由" style="width:170px" />
              <button class="btn danger small" (click)="doRevoke(rid)">取消実行</button>
              <button class="btn small" (click)="revokeTarget.set(null)">閉じる</button>
            </div>
          }
          <p class="hint">受付済み・登壇者・スタッフ・すでに欠席扱いの人は欠席扱いの対象外です。空いた席は「当日受付枠」に回り、募集時の待ち列は再開しません。</p>
        </div>

        <div class="card">
          <h2>当日受付枠へ確定(その場の未申込者) <span class="coderef">engine.ts › confirmWalkIn</span></h2>
          <div class="row">
            <select [(ngModel)]="walkInTarget">
              <option value="">選択してください</option>
              @for (c of walkInCandidates(); track c.id) { <option [value]="c.id">{{ c.name }}({{ c.appNumber }})</option> }
            </select>
            <button class="btn primary" [disabled]="!walkInTarget() || !ph().dayReleasable || day().free < 1" (click)="doWalkIn()"
                    title="engine.ts › confirmWalkIn">確定して受付</button>
          </div>
          <p class="hint">当日受付枠の空きがあるときだけ確定できます(確定と受付を同時に完了)。</p>
        </div>

        <div class="card">
          <h2>受付名簿CSV <span class="coderef">engine.ts › attendanceCsv</span></h2>
          <div class="row">
            <button class="btn" (click)="downloadCsv()" title="Blob download">CSVをダウンロード</button>
            <span class="hint">現地確定者全員(画面の検索条件に影響されません)</span>
          </div>
          <textarea rows="5" readonly [value]="csv()"></textarea>
        </div>
      </div>
    </div>
  `,
})
export class ReceptionView {
  readonly store = inject(AppStore);

  readonly query = signal('');
  readonly batchText = signal('1001\n1002\n1004\n1004\n9999');
  readonly batchPreview = signal<BatchRow[] | null>(null);
  readonly batchResults = signal<BatchRow[] | null>(null);
  readonly absentArmed = signal<string | null>(null);
  readonly absentReason = signal('来場確認が取れないため');
  readonly revokeTarget = signal<string | null>(null);
  readonly revokeReason = signal('本人が戻られたため');
  readonly walkInTarget = signal('');

  readonly s = computed(() => this.store.state());
  readonly ph = computed(() => phases(this.s()));
  readonly day = computed(() => daySlotInfo(this.s()));

  readonly matches = computed(() => {
    const q = this.query().trim();
    if (!q) return [];
    const s = this.s();
    return s.people
      .filter((p) => p.kind === 'participant' && (p.appNumber === q || p.name.includes(q)))
      .map((p) => {
        const st = checkInStatusOf(s, p.appNumber);
        return { id: p.id, appNumber: p.appNumber, name: p.name, status: st.status, message: st.message };
      });
  });

  readonly sameNameWarning = computed(() => {
    const names = this.matches().map((m) => m.name);
    return new Set(names).size < names.length;
  });

  readonly onsiteConfirmed = computed(() => {
    const s = this.s();
    return s.applications
      .filter((a) => a.status === 'confirmed' && (a.slotId === 'onsite-general' || a.slotId === 'onsite-speaker'))
      .map((a) => {
        const p = s.people.find((x) => x.id === a.personId)!;
        const received = activeCheckIn(s, a.personId) != null;
        const absent = isAbsent(s, a.personId);
        return {
          appId: a.id,
          personId: a.personId,
          appNumber: p.appNumber,
          name: p.name,
          received,
          absent,
          isGeneral: a.slotId === 'onsite-general',
          excessNote: a.slotId === 'onsite-speaker' ? '登壇者・スタッフ' : '',
        };
      })
      .sort((x, y) => x.appNumber.localeCompare(y.appNumber));
  });

  readonly walkInCandidates = computed<Person[]>(() =>
    this.s().people.filter((p) => p.kind === 'participant' && !hasActiveBodyApplication(this.s(), p.id)),
  );

  readonly csv = computed(() => attendanceCsv(this.s()));

  isGeneral(personId: string): boolean {
    const app = this.s().applications.find((a) => a.personId === personId && a.status === 'confirmed');
    return app?.slotId === 'onsite-general';
  }

  onQuery() {
    /* matches は computed で自動更新 */
  }

  fillSample() {
    this.batchText.set('1001\n1002\n1004\n1004\n9999\n1005');
  }

  doPreview() {
    this.batchPreview.set(classifyBatch(this.s(), this.batchText()));
    this.batchResults.set(null);
  }

  doExecute() {
    const res = this.store.batchCheckIn(this.batchText());
    if (res.ok) {
      this.batchPreview.set(res.rows ?? []);
      this.batchResults.set(res.rows ?? []);
    }
  }

  doAbsent(personId: string) {
    if (this.store.markAbsent(personId, this.absentReason())) {
      this.absentArmed.set(null);
    }
  }

  armRevoke(personId: string) {
    this.revokeTarget.set(personId);
  }

  doRevoke(personId: string) {
    if (this.store.revokeCheckIn(personId, this.revokeReason())) {
      this.revokeTarget.set(null);
    }
  }

  doWalkIn() {
    const id = this.walkInTarget();
    if (!id) return;
    if (this.store.confirmWalkIn(id)) {
      this.walkInTarget.set('');
    }
  }

  downloadCsv() {
    const blob = new Blob([this.csv()], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'attendance.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  name(id: string): string {
    return personName(this.s(), id);
  }

  fmt(min: number): string {
    return fmtTime(min);
  }

  rowLabel(st: BatchRow['status']): string {
    const map: Record<string, string> = {
      receivable: '受付可能', received: '受付済み', blocked: '対象外', unknown: '不明', 'duplicate-in-input': '入力内で重複',
    };
    return map[st] ?? st;
  }
}
