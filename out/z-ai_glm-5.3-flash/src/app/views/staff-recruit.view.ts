import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AppStore } from '../state/app-store';
import { DISPLAY_SLOT_ORDER } from '../core/fixtures';
import { SLOT_DEFS, SlotId, fmtTime, personName } from '../core/models';
import { hasActiveBodyApplication, phases, slotStats, statusJa, waitlistOf } from '../core/engine';

/**
 * 運営・募集タブ。
 * 方式選択: setGeneralMode / 抽選: previewLottery・publishLottery / 招待: invite /
 * 確保枠移管: moveReservedToGeneral / ハンズオン中止: cancelHandsOnSlot / 定員変更: changeCapacity
 */
@Component({
  selector: 'app-staff-recruit',
  imports: [FormsModule],
  template: `
    @if (!store.isStaff()) {
      <div class="banner"><span class="label">運営スタッフ(堀口/水野)に切り替えて操作してください。</span> 現在: {{ store.actor()?.name }}</div>
    }

    <div class="grid2">
      <div>
        <div class="card">
          <h2>現地一般枠の方式 <span class="coderef">engine.ts › setGeneralMode</span></h2>
          @if (ph().beforeRecruitment) {
            <div class="row">
              <label><input type="radio" name="mode" value="first-come" [ngModel]="modeDraft()" (ngModelChange)="modeDraft.set($event)" /> 先着</label>
              <label><input type="radio" name="mode" value="lottery" [ngModel]="modeDraft()" (ngModelChange)="modeDraft.set($event)" /> 抽選</label>
              <button class="btn primary" (click)="applyMode()" [disabled]="!store.isStaff()">この方式で確定</button>
            </div>
            <p class="hint">募集開始({{ fmt(s().settings.recruitmentStart) }})後に変更はできません。</p>
          } @else {
            <p>
              現在の方式:
              <span class="badge info">{{ s().generalMode === 'lottery' ? '抽選' : '先着' }}</span>
              <span class="hint"> (募集開始後のため選択画面は表示されません)</span>
            </p>
          }
        </div>

        <div class="card">
          <h2>時刻の設定 <span class="coderef">engine.ts › updateSettings</span></h2>
          <div class="row">
            <label class="small">募集開始 <input type="text" style="width:70px" [(ngModel)]="setStart" /></label>
            <label class="small">募集締切 <input type="text" style="width:70px" [(ngModel)]="setDeadline" /></label>
            <label class="small">受付開始 <input type="text" style="width:70px" [(ngModel)]="setReception" /></label>
            <label class="small">当日枠の開放可能 <input type="text" style="width:70px" [(ngModel)]="setDayRelease" /></label>
            <label class="small">案内の猶予(分) <input type="number" style="width:64px" [(ngModel)]="setWindow" /></label>
            <button class="btn" (click)="applySettings()" [disabled]="!store.isStaff()">設定を保存</button>
          </div>
          <p class="hint">現在: 募集開始 {{ fmt(s().settings.recruitmentStart) }} / 締切 {{ fmt(s().settings.recruitmentDeadline) }} / 受付開始 {{ fmt(s().settings.receptionStart) }} / 当日枠の開放可能 {{ fmt(s().settings.daySlotReleaseTime) }}</p>
        </div>

        <div class="card">
          <h2>抽選(現地一般枠) <span class="coderef">lottery.ts › drawLottery / engine.ts › previewLottery</span></h2>
          @if (s().generalMode !== 'lottery') {
            <p class="muted">抽選方式でないため操作できません。</p>
          } @else if (s().lotteryPublication; as pub) {
            <p><span class="badge ok">公開済み</span> seed={{ pub.seed }} / 定員{{ pub.capacity }} / 応募{{ pub.applicantIds.length }}名</p>
            <p class="hint">公開後のキャンセル・増枠でも抽選順位を維持します。再公開は拒否され、結果と通知は二重になりません。</p>
          } @else {
            <dl class="kv">
              <dt>応募者</dt>
              <dd>
                @if (s().lotteryEntries.length === 0) { <span class="muted">いません</span> }
                @for (e of s().lotteryEntries; track e.personId) { <span class="badge">{{ name(e.personId) }}</span> }
              </dd>
            </dl>
            <div class="row">
              <input type="text" style="width:110px" [(ngModel)]="seed" placeholder="シード" />
              <button class="btn" (click)="store.previewLottery(seed())" [disabled]="!store.isStaff()" title="engine.ts › previewLottery">プレビュー</button>
              <button class="btn primary" (click)="store.publishLottery()" [disabled]="!store.isStaff() || !s().lotteryPreview" title="engine.ts › publishLottery">この結果で公開</button>
            </div>
            @if (s().lotteryPreview; as pv) {
              <table style="margin-top:8px">
                <thead><tr><th>順位</th><th>応募者</th><th>判定</th></tr></thead>
                <tbody>
                  @for (r of pv.rows; track r.personId) {
                    <tr>
                      <td class="num">{{ r.rank }}</td>
                      <td>{{ name(r.personId) }}</td>
                      <td>@if (r.status === 'winner') { <span class="badge ok">当選</span> } @else { <span class="badge">待ち</span> }</td>
                    </tr>
                  }
                </tbody>
              </table>
              <p class="hint mono">fingerprint={{ pv.fingerprint }} — 応募者・定員・シードが変わると公開は拒否されます(stale)</p>
            } @else {
              <p class="hint">シードを入れてプレビュー→同じ応募者・定員・シードなら同じ結果になります。</p>
            }
          }
        </div>

        <div class="card">
          <h2>登壇者・スタッフ枠(確保枠) <span class="coderef">engine.ts › invite / moveReservedToGeneral</span></h2>
          <p class="small">
            定員 {{ spStats().capacity }} / 確定 {{ spStats().confirmed }} / 招待中(取り置き) {{ spStats().holds }} /
            未使用 <b>{{ unused() }}</b> 席
          </p>
          <div class="row">
            <select [(ngModel)]="inviteTarget">
              @for (c of inviteCandidates(); track c.id) { <option [value]="c.id">{{ name(c.id) }}({{ c.appNumber }})</option> }
            </select>
            <select [(ngModel)]="inviteWindow">
              <option [value]="10">10分後まで</option>
              <option [value]="30">30分後まで</option>
              <option [value]="60">60分後まで</option>
            </select>
            <button class="btn primary" (click)="doInvite()" [disabled]="!store.isStaff() || !ph().recruiting" title="engine.ts › invite">招待を発行</button>
          </div>
          <p class="hint">招待は承諾まで席を取り置きします。辞退・期限切れで解放。</p>
          <button class="btn" (click)="store.moveReserved(1)" [disabled]="!store.isStaff() || unused() < 1 || !ph().recruiting"
                  title="engine.ts › moveReservedToGeneral">未使用の確保枠1席を一般枠へ移管</button>
          <p class="hint">移管で空いた一般席は待ち列(先着順/公開済み抽選順位)に従って案内されます。</p>
        </div>
      </div>

      <div>
        <div class="card">
          <h2>枠の状況と定員変更 <span class="coderef">engine.ts › changeCapacity</span></h2>
          <table>
            <thead><tr><th>枠</th><th class="num">定員</th><th class="num">確定</th><th class="num">取置</th><th class="num">待ち</th><th class="num">残席</th><th>定員変更</th></tr></thead>
            <tbody>
              @for (row of rows(); track row.id) {
                <tr>
                  <td>{{ row.name }} @if (row.cancelled) { <span class="badge bad">中止済み</span> }</td>
                  <td class="num">{{ row.capacity }}</td>
                  <td class="num">{{ row.confirmed }}</td>
                  <td class="num">{{ row.holds }}</td>
                  <td class="num">{{ row.waiting }}</td>
                  <td class="num"><b>{{ row.remaining }}</b> @if (row.excess > 0) { <span class="badge bad">超過{{ row.excess }}</span> }</td>
                  <td>
                    <input type="number" class="small" style="width:64px" [ngModel]="row.capacity" (ngModelChange)="setCapDraft(row.id, $event)" min="0" />
                    <button class="btn small" (click)="applyCapacity(row.id)" [disabled]="!store.isStaff()">変更</button>
                  </td>
                </tr>
              }
            </tbody>
          </table>
          <p class="hint">減員で超過しても既存の確定と有効な取り置きは残し、超過数を表示します。空席ができるまで新規確定と追加の繰り上げを停止します。</p>
        </div>

        <div class="card">
          <h2>ハンズオンの中止 <span class="coderef">engine.ts › cancelHandsOnSlot</span></h2>
          <div class="row">
            <select [(ngModel)]="cancelSlot">
              <option value="handson-x">ハンズオンX</option>
              <option value="handson-y">ハンズオンY</option>
            </select>
            <input type="text" style="flex:1" [(ngModel)]="cancelReason" placeholder="中止の理由" />
            <button class="btn danger" (click)="doCancelHandsOn()" [disabled]="!store.isStaff()">中止する</button>
          </div>
          <p class="hint">確定・待ち・回答待ちへ通知し、その枠への操作を終了します。イベント本体の申込は維持されます。</p>
        </div>

        <div class="card">
          <h2>待ち列(現地一般枠 / オンライン) <span class="coderef">engine.ts › waitlistOf・runPromotions</span></h2>
          <table>
            <thead><tr><th>順位</th><th>人</th><th>状態</th></tr></thead>
            <tbody>
              @for (a of waitRows(); track a.id) {
                <tr>
                  <td class="num">{{ a.pos }}</td>
                  <td>{{ name(a.personId) }}</td>
                  <td>{{ statusJa(a.status) }} @if (a.status === 'hold') { (期限 {{ fmt(a.holdDeadline!) }}) }</td>
                </tr>
              }
              @if (waitRows().length === 0) { <tr><td colspan="3" class="muted">待ちはありません</td></tr> }
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `,
})
export class StaffRecruitView {
  readonly store = inject(AppStore);
  readonly statusJa = statusJa;

  readonly modeDraft = signal<'first-come' | 'lottery'>('first-come');
  readonly seed = signal('42');
  readonly inviteTarget = signal('');
  readonly inviteWindow = signal<number>(30);
  readonly cancelSlot = signal<'handson-x' | 'handson-y'>('handson-x');
  readonly cancelReason = signal('機材故障のため');
  readonly capDraft = signal<Partial<Record<SlotId, number>>>({});
  readonly setStart = signal('18:00');
  readonly setDeadline = signal('19:00');
  readonly setReception = signal('19:10');
  readonly setDayRelease = signal('19:30');
  readonly setWindow = signal(10);

  readonly s = computed(() => this.store.state());
  readonly ph = computed(() => phases(this.s()));
  readonly spStats = computed(() => slotStats(this.s(), 'onsite-speaker'));
  readonly unused = computed(() => this.spStats().capacity - this.spStats().confirmed - this.spStats().holds);

  readonly rows = computed(() =>
    DISPLAY_SLOT_ORDER.map((id) => {
      const st = slotStats(this.s(), id);
      const cancelled = id === 'handson-x' || id === 'handson-y' ? this.s().handsonCancelled[id] : false;
      return { id, name: SLOT_DEFS[id].name, ...st, cancelled };
    }),
  );

  readonly waitRows = computed(() => {
    const s = this.s();
    const rows = [
      ...waitlistOf(s, 'onsite-general').map((a) => ({ ...a })),
      ...waitlistOf(s, 'online').map((a) => ({ ...a })),
    ];
    return rows
      .sort((a, b) => (a.waitOrder ?? 0) - (b.waitOrder ?? 0))
      .map((a, i) => ({ ...a, pos: i + 1 }));
  });

  readonly inviteCandidates = computed(() =>
    this.s()
      .people.filter((p) => p.kind === 'participant' && !hasActiveBodyApplication(this.s(), p.id)),
  );

  name(id: string): string {
    return personName(this.s(), id);
  }

  fmt(min: number): string {
    return fmtTime(min);
  }

  applyMode() {
    if (this.store.setGeneralMode(this.modeDraft())) {
      this.store.lastResult.set({ ok: true, message: '方式を保存しました(募集開始まで変更可能)', at: Date.now() });
    }
  }

  parseTime(text: string): number | null {
    const m = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
    if (!m) return null;
    const v = Number(m[1]) * 60 + Number(m[2]);
    return v >= 0 && v <= 24 * 60 ? v : null;
  }

  applySettings() {
    const start = this.parseTime(this.setStart());
    const deadline = this.parseTime(this.setDeadline());
    const reception = this.parseTime(this.setReception());
    const dayRelease = this.parseTime(this.setDayRelease());
    if (start == null || deadline == null || reception == null || dayRelease == null) {
      this.store.lastResult.set({ ok: false, message: '時刻は HH:MM 形式で入力してください(例: 19:10)', at: Date.now() });
      return;
    }
    this.store.updateSettings({
      recruitmentStart: start,
      recruitmentDeadline: deadline,
      receptionStart: reception,
      daySlotReleaseTime: dayRelease,
      offerWindowMinutes: Number(this.setWindow()),
    });
  }

  doInvite() {
    const target = this.inviteTarget();
    if (!target) {
      this.store.lastResult.set({ ok: false, message: '招待する参加者を選んでください', at: Date.now() });
      return;
    }
    this.store.invite(target, Number(this.inviteWindow()));
  }

  doCancelHandsOn() {
    this.store.cancelHandsOnSlot(this.cancelSlot(), this.cancelReason());
  }

  setCapDraft(id: SlotId, v: number) {
    this.capDraft.update((m) => ({ ...m, [id]: v }));
  }

  applyCapacity(id: SlotId) {
    const v = this.capDraft()[id];
    if (v == null) return;
    this.store.changeCapacity(id, Number(v));
  }
}
