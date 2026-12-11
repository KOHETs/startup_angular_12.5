export type MainMode = 'onsite' | 'online';
export type MainStatus = 'confirmed' | 'waiting' | 'offered' | 'cancelled' | 'absent' | 'ended';
export type WorkshopId = 'X' | 'Y';
export type WorkshopStatus = 'confirmed' | 'waiting' | 'offered' | 'cancelled' | 'ended';

export interface Person { id: string; name: string; kind: 'participant' | 'speaker' | 'staff'; }
export interface MainSignup {
  id: string; personId: string; mode: MainMode; status: MainStatus; route: 'general' | 'reserved' | 'day';
  created: number; waitOrder?: number; offerToken?: string; offerUntil?: number; checkedIn: boolean;
  absentReason?: string; version: number;
}
export interface WorkshopSignup { id: string; personId: string; workshop: WorkshopId; status: WorkshopStatus; waitOrder?: number; offerToken?: string; offerUntil?: number; }
export interface Notice { id: string; personId: string; at: number; title: string; body: string; read: boolean; answered: boolean; actionToken?: string; }
export interface LogEntry { at: number; actor: string; message: string; detail?: string; }
export interface Invite { id: string; personId: string; status: 'pending' | 'accepted' | 'declined' | 'expired'; until: number; token: string; }
export interface Preview { fingerprint: string; personIds: string[]; }

export interface MeetupState {
  now: number; openAt: number; closeAt: number; checkinAt: number; dayReleaseAt: number;
  mode: 'onsite' | 'online-only'; allocation: 'first-come' | 'lottery'; lotteryPublished: boolean; lotterySeed: string;
  capacity: { onsite: number; reserved: number; online: number; X: number; Y: number };
  signups: MainSignup[]; workshops: WorkshopSignup[]; notices: Notice[]; log: LogEntry[]; invites: Invite[];
  venueDraft: string; venuePublished: string; venueVersion: number; eventVersion: number;
  nextWait: number; nextId: number; lastMessage: string;
}

export const PEOPLE: Person[] = [
  { id: 'A', name: '佐藤 葵', kind: 'participant' }, { id: 'B', name: '田中 蓮', kind: 'participant' },
  { id: 'C', name: '鈴木 凛', kind: 'participant' }, { id: 'D', name: '高橋 湊', kind: 'participant' },
  { id: 'E', name: '伊藤 陽菜', kind: 'participant' }, { id: 'F', name: '山本 悠', kind: 'participant' },
  { id: 'G', name: '小林 葵', kind: 'participant' }, { id: 'H', name: '佐藤 葵', kind: 'participant' },
  { id: 'S1', name: '森 運営', kind: 'staff' }, { id: 'S2', name: '森 運営', kind: 'staff' }
];

const ACTIVE: MainStatus[] = ['confirmed', 'waiting', 'offered'];
const WACTIVE: WorkshopStatus[] = ['confirmed', 'waiting', 'offered'];
const minute = 60_000;
const idOf = (n: number) => `M-${String(n).padStart(4, '0')}`;

export function initialState(): MeetupState {
  const signups: MainSignup[] = [
    ['A', 'onsite', 'confirmed', 'general'], ['B', 'onsite', 'confirmed', 'general'],
    ['C', 'onsite', 'waiting', 'general'], ['D', 'onsite', 'waiting', 'general'], ['E', 'online', 'confirmed', 'general']
  ].map(([personId, mode, status, route], index) => ({
    id: idOf(index + 1), personId: personId!, mode: mode as MainMode, status: status as MainStatus,
    route: route as MainSignup['route'], created: index, ...(status === 'waiting' ? { waitOrder: index - 1 } : {}), checkedIn: false, version: 0
  }));
  return {
    now: 18 * 60, openAt: 17 * 60, closeAt: 19 * 60, checkinAt: 19 * 60 + 10, dayReleaseAt: 19 * 60 + 30,
    mode: 'onsite', allocation: 'first-come', lotteryPublished: false, lotterySeed: 'meetup-2026',
    capacity: { onsite: 2, reserved: 1, online: 2, X: 1, Y: 1 }, signups,
    workshops: [
      { id: 'W-001', personId: 'A', workshop: 'X', status: 'confirmed' },
      { id: 'W-002', personId: 'B', workshop: 'Y', status: 'confirmed' }
    ], notices: [], log: [], invites: [], venueDraft: '渋谷テックラウンジ 3F（受付は正面入口）', venuePublished: '',
    venueVersion: 0, eventVersion: 0, nextWait: 3, nextId: 6, lastMessage: 'デモを開始しました。Aをキャンセルして繰り上げの動きを試せます。'
  };
}

export class MeetupEngine {
  state: MeetupState;
  private storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

  constructor(storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>, restore = true) {
    this.storage = storage;
    const saved = restore ? storage?.getItem('meetup-desk-state') : null;
    this.state = saved ? this.parseState(saved) : initialState();
  }

  private parseState(saved: string): MeetupState {
    try { return JSON.parse(saved) as MeetupState; } catch { return initialState(); }
  }
  persist(): void { this.storage?.setItem('meetup-desk-state', JSON.stringify(this.state)); }
  reset(): void { this.state = initialState(); this.persist(); }
  person(id: string): Person { return PEOPLE.find((person) => person.id === id) ?? PEOPLE[0]!; }
  signupFor(personId: string): MainSignup | undefined { return this.state.signups.find((signup) => signup.personId === personId && ACTIVE.includes(signup.status)); }
  mainCapacity(mode: MainMode): number { return mode === 'onsite' ? this.state.capacity.onsite : this.state.capacity.online; }
  occupancy(mode: MainMode): number { return this.state.signups.filter((item) => item.mode === mode && (item.status === 'confirmed' || item.status === 'offered') && item.route !== 'day' && item.route !== 'reserved').length; }
  remaining(mode: MainMode): number { return Math.max(0, this.mainCapacity(mode) - this.occupancy(mode)); }
  overCapacity(mode: MainMode): number { return Math.max(0, this.occupancy(mode) - this.mainCapacity(mode)); }
  open(): boolean { return this.state.now >= this.state.openAt && this.state.now < this.state.closeAt; }
  message(text: string): void { this.state.lastMessage = text; this.persist(); }
  private log(actor: string, message: string, detail = ''): void { this.state.log.unshift({ at: this.state.now, actor, message, ...(detail ? { detail } : {}) }); }
  private notify(personId: string, title: string, body: string, answered = false, actionToken?: string): void {
    this.state.notices.unshift({ id: `N-${this.state.nextId++}`, personId, at: this.state.now, title, body, read: false, answered, ...(actionToken ? { actionToken } : {}) });
  }
  private addSignup(personId: string, mode: MainMode, status: MainStatus, route: MainSignup['route'], waitOrder?: number): MainSignup {
    const signup: MainSignup = { id: idOf(this.state.nextId++), personId, mode, status, route, created: this.state.now, checkedIn: false, version: 0, ...(waitOrder === undefined ? {} : { waitOrder }) };
    this.state.signups.push(signup); return signup;
  }

  apply(personId: string, mode: MainMode): boolean {
    if (!this.open()) return this.fail('募集時間外です');
    if (this.state.mode === 'online-only' && mode === 'onsite') return this.fail('現地開催は終了しています');
    if (this.signupFor(personId) || this.state.invites.some((invite) => invite.personId === personId && invite.status === 'pending')) return this.fail('有効な申込または招待があります');
    if (mode === 'onsite' && this.state.allocation === 'lottery' && !this.state.lotteryPublished) {
      this.addSignup(personId, mode, 'waiting', 'general', this.state.nextWait++);
      this.log(personId, '現地抽選に応募', '抽選結果の公開待ち'); this.message(`${this.person(personId).name}さんの抽選応募を受け付けました。`); return true;
    }
    if (this.remaining(mode) > 0 && !this.hasWaiting(mode)) {
      const signup = this.addSignup(personId, mode, 'confirmed', 'general');
      this.notify(personId, '申込確定', `${mode === 'onsite' ? '現地' : 'オンライン'}参加が確定しました。申込番号 ${signup.id}`);
      this.log(personId, '申込確定', `${signup.id} / ${mode}`); this.message(`${signup.id} で申込が確定しました。`); return true;
    }
    const signup = this.addSignup(personId, mode, 'waiting', 'general', this.state.nextWait++);
    this.log(personId, 'キャンセル待ち登録', `${signup.id} / 待ち順 ${signup.waitOrder}`); this.message(`${mode === 'onsite' ? '現地' : 'オンライン'}のキャンセル待ちに登録しました。`); return true;
  }
  private hasWaiting(mode: MainMode): boolean { return this.state.signups.some((item) => item.mode === mode && item.status === 'waiting'); }
  private fail(text: string): false { this.message(text); return false; }

  cancel(personId: string): boolean {
    const signup = this.signupFor(personId);
    if (!signup) return this.fail('有効な申込がありません');
    if (signup.checkedIn) return this.fail('受付済みの申込は本人からキャンセルできません');
    if (signup.status === 'confirmed' && this.state.now >= this.state.closeAt) return this.fail('募集締切後はキャンセルできません');
    const oldStatus = signup.status; signup.status = 'cancelled'; signup.version++;
    this.state.workshops.filter((workshop) => workshop.personId === personId && WACTIVE.includes(workshop.status)).forEach((workshop) => { workshop.status = 'cancelled'; this.log(personId, `${workshop.workshop}ハンズオンを解放`, '本体申込のキャンセル'); this.promoteWorkshop(workshop.workshop); });
    this.log(personId, '申込をキャンセル', `${signup.id} / ${oldStatus} → ${signup.mode}枠を解放`);
    this.promoteMain(signup.mode); this.message(`${signup.id} をキャンセルしました。`); return true;
  }

  private promoteMain(mode: MainMode): void {
    if (!this.open() || this.state.mode === 'online-only' && mode === 'onsite' || this.state.allocation === 'lottery' && mode === 'onsite' && !this.state.lotteryPublished) return;
    if (this.overCapacity(mode) > 0 || this.remaining(mode) < 1) return;
    const next = this.state.signups.filter((item) => item.mode === mode && item.status === 'waiting').sort((a, b) => (a.waitOrder ?? 0) - (b.waitOrder ?? 0))[0];
    if (!next) return;
    this.issueOffer(next); this.log('system', `${mode}枠を解放 → ${this.person(next.personId).name}さんへ案内`, `${next.id} / 10分以内に回答`);
    if (this.remaining(mode) > 0) this.promoteMain(mode);
  }
  private issueOffer(signup: MainSignup): void {
    signup.status = 'offered'; signup.offerToken = `T-${this.state.nextId++}`;
    signup.offerUntil = Math.min(this.state.now + 10, this.state.closeAt); signup.version++;
    this.notify(signup.personId, 'キャンセル待ちのご案内', `${signup.mode === 'onsite' ? '現地' : 'オンライン'}の席をご用意しました。${this.clock(signup.offerUntil)}までに回答してください。`, false, signup.offerToken);
  }
  acceptOffer(personId: string, token?: string): boolean {
    const signup = this.state.signups.find((item) => item.personId === personId && item.status === 'offered');
    if (!signup || token && signup.offerToken !== token) return this.fail('この案内は最新ではありません。通知と現在の申込を確認してください。');
    if (this.state.now >= (signup.offerUntil ?? 0) || this.state.now >= this.state.closeAt) { this.expireOne(signup); return this.fail('回答期限が過ぎたため、この案内は承諾できません'); }
    signup.status = 'confirmed'; signup.offerToken = undefined; signup.offerUntil = undefined; signup.version++;
    this.markAnswered(personId, 'キャンセル待ちのご案内'); this.log(personId, '繰り上げを承諾', `${signup.id} / ${signup.mode}確定`); this.message(`${signup.id} の参加が確定しました。`); return true;
  }
  declineOffer(personId: string, token?: string): boolean {
    const signup = this.state.signups.find((item) => item.personId === personId && item.status === 'offered');
    if (!signup || token && signup.offerToken !== token) return this.fail('この案内は最新ではありません');
    signup.status = 'cancelled'; signup.offerToken = undefined; signup.offerUntil = undefined; signup.version++;
    this.markAnswered(personId, 'キャンセル待ちのご案内'); this.log(personId, '繰り上げを辞退', `${signup.id} / 席を解放`); this.promoteMain(signup.mode); this.message('案内を辞退し、次の方へ案内しました。'); return true;
  }
  private expireOne(signup: MainSignup): void {
    signup.status = 'cancelled'; signup.offerToken = undefined; signup.offerUntil = undefined; signup.version++;
    this.markAnswered(signup.personId, 'キャンセル待ちのご案内');
    this.notify(signup.personId, '案内の期限切れ', '回答期限を過ぎたため、案内は終了しました。', true);
    this.log('system', `${this.person(signup.personId).name}さんの案内が期限切れ`, `${signup.id} / ${signup.mode}枠を解放`);
    this.promoteMain(signup.mode);
  }
  private closeWaiting(): void {
    this.state.signups.filter((item) => item.status === 'waiting' || item.status === 'offered').forEach((signup) => {
      const wasOffered = signup.status === 'offered'; signup.status = 'ended'; signup.offerToken = undefined; signup.offerUntil = undefined; signup.version++;
      if (wasOffered) this.notify(signup.personId, '募集終了', '募集締切により未回答の案内は終了しました。', true);
    });
    this.state.workshops.filter((item) => item.status === 'waiting' || item.status === 'offered').forEach((item) => { item.status = 'ended'; item.offerToken = undefined; });
    this.log('system', '募集を締切', '待ち列と未回答の案内を終了');
  }
  advance(minutes: number): void {
    const startingTime = this.state.now;
    const target = this.state.now + minutes;
    const crossedClose = startingTime < this.state.closeAt && target >= this.state.closeAt;
    while (true) {
      const nextDeadline = this.state.signups.filter((item) => item.status === 'offered' && item.offerUntil !== undefined).reduce((min, item) => Math.min(min, item.offerUntil!), Infinity);
      const workshopDeadline = this.state.workshops.filter((item) => item.status === 'offered' && item.offerUntil !== undefined).reduce((min, item) => Math.min(min, item.offerUntil!), Infinity);
      const inviteDeadline = this.state.invites.filter((invite) => invite.status === 'pending').reduce((min, invite) => Math.min(min, invite.until), Infinity);
      const deadline = Math.min(nextDeadline, workshopDeadline, inviteDeadline);
      if (deadline > target || deadline > this.state.closeAt || deadline === Infinity) break;
      this.state.now = Math.max(this.state.now, deadline);
      this.state.signups.filter((item) => item.status === 'offered' && item.offerUntil === deadline).forEach((item) => this.expireOne(item));
      this.state.workshops.filter((item) => item.status === 'offered' && item.offerUntil === deadline).forEach((item) => {
        item.status = 'cancelled'; item.offerToken = undefined; item.offerUntil = undefined;
        this.notify(item.personId, `${item.workshop}ハンズオン案内の期限切れ`, '回答期限を過ぎたため案内は終了しました。', true);
        this.log('system', `${item.workshop}ハンズオン案内が期限切れ`, `${item.id} / 枠を解放`); this.promoteWorkshop(item.workshop);
      });
      this.state.invites.filter((invite) => invite.status === 'pending' && invite.until === deadline).forEach((invite) => { invite.status = 'expired'; this.notify(invite.personId, '招待の期限切れ', '招待期限を過ぎました。', true); this.log('system', '招待が期限切れ', `${this.person(invite.personId).name} / 確保席を解放`); });
    }
    this.state.now = target;
    if (crossedClose) this.closeWaiting();
    this.log('system', `${minutes}分進める`, `現在時刻 ${this.clock(this.state.now)}`); this.message(`デモ時刻を ${this.clock(this.state.now)} に進めました。`);
  }
  clock(value = this.state.now): string { return `${String(Math.floor(value / 60) % 24).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`; }

  switchMode(personId: string, mode: MainMode): boolean {
    const signup = this.signupFor(personId);
    if (!signup || signup.status !== 'confirmed') return this.fail('確定済みの申込だけ参加方法を変更できます');
    if (!this.open() || this.state.now >= this.state.closeAt) return this.fail('募集締切後は変更できません');
    if (mode === signup.mode) return true;
    if (mode === 'onsite' && this.state.mode === 'online-only') return this.fail('現地開催は終了しています');
    if (mode === 'onsite' && this.state.allocation === 'lottery' && !this.state.lotteryPublished) return this.fail('抽選結果の公開後に変更できます');
    if (this.remaining(mode) < 1 || this.hasWaiting(mode)) return this.fail('変更先に空席がないか、待っている方がいます');
    const previousMode = signup.mode;
    signup.mode = mode; signup.version++; this.log(personId, '参加方法を変更', `${signup.id} / ${previousMode} → ${mode}`); this.promoteMain(previousMode); this.message(`${mode === 'onsite' ? '現地' : 'オンライン'}に変更しました。`); return true;
  }

  previewLottery(): { winners: string[]; waiters: string[]; fingerprint: string } {
    const applicants = this.state.signups.filter((item) => item.mode === 'onsite' && item.route === 'general' && item.status === 'waiting').sort((a, b) => this.hash(`${this.state.lotterySeed}:${a.personId}`).localeCompare(this.hash(`${this.state.lotterySeed}:${b.personId}`)));
    const fingerprint = JSON.stringify([this.state.lotterySeed, this.state.capacity.onsite, applicants.map((item) => item.personId)]);
    return { winners: applicants.slice(0, this.state.capacity.onsite).map((item) => item.personId), waiters: applicants.slice(this.state.capacity.onsite).map((item) => item.personId), fingerprint };
  }
  private hash(input: string): string { let hash = 2166136261; for (let i = 0; i < input.length; i++) hash = Math.imul(hash ^ input.charCodeAt(i), 16777619); return (hash >>> 0).toString(16); }
  publishLottery(fingerprint: string): boolean {
    const current = this.previewLottery();
    if (current.fingerprint !== fingerprint) return this.fail('応募者・定員・シードが変わりました。最新の抽選プレビューを確認してください。');
    if (this.state.lotteryPublished) return this.fail('抽選結果は公開済みです');
    current.winners.forEach((personId) => { const signup = this.signupFor(personId); if (signup) { signup.status = 'confirmed'; this.notify(personId, '抽選結果：当選', '現地参加が確定しました。'); } });
    current.waiters.forEach((personId, index) => { const signup = this.signupFor(personId); if (signup) signup.waitOrder = index + 1; });
    this.state.lotteryPublished = true; this.state.allocation = 'lottery'; this.state.eventVersion++;
    this.log('運営', '抽選結果を公開', `当選 ${current.winners.join(', ') || 'なし'} / 待ち ${current.waiters.join(', ') || 'なし'}`); this.message('抽選結果を公開しました。'); return true;
  }
  setAllocation(allocation: 'first-come' | 'lottery'): boolean {
    if (this.state.now >= this.state.openAt || this.state.signups.some((s) => s.mode === 'onsite' && s.route === 'general')) return this.fail('現地枠の募集開始前に、応募がない状態で設定してください');
    this.state.allocation = allocation; this.state.eventVersion++; this.log('運営', '現地の募集方式を変更', allocation === 'lottery' ? '抽選' : '先着'); return true;
  }
  loadLotteryDemo(): void {
    this.reset();
    this.state.allocation = 'lottery';
    this.state.signups.filter((signup) => signup.personId === 'A' || signup.personId === 'B').forEach((signup) => { signup.status = 'cancelled'; });
    this.state.workshops.forEach((workshop) => { workshop.status = 'cancelled'; });
    this.apply('F', 'onsite'); this.apply('G', 'onsite'); this.apply('H', 'onsite');
    this.log('運営', '抽選デモデータを読み込み', 'C・D・F・G・Hが応募中');
    this.message('抽選デモを読み込みました。応募者・定員・シードでプレビューできます。');
  }

  applyWorkshop(personId: string, workshop: WorkshopId): boolean {
    const main = this.signupFor(personId);
    if (!main || main.mode !== 'onsite' || main.status !== 'confirmed') return this.fail('現地確定者のみハンズオンに申込できます');
    if (this.state.workshops.some((item) => item.personId === personId && WACTIVE.includes(item.status) && item.workshop === workshop)) return this.fail('このハンズオンには申込済みです');
    const otherConfirmed = this.state.workshops.some((item) => item.personId === personId && item.status === 'confirmed' && item.workshop !== workshop);
    const occupancy = this.state.workshops.filter((item) => item.workshop === workshop && (item.status === 'confirmed' || item.status === 'offered')).length;
    const waitOrder = !otherConfirmed && occupancy < this.state.capacity[workshop] && !this.state.workshops.some((item) => item.workshop === workshop && item.status === 'waiting') ? undefined : this.state.nextWait++;
    const signup: WorkshopSignup = { id: `W-${this.state.nextId++}`, personId, workshop, status: waitOrder === undefined ? 'confirmed' : 'waiting', ...(waitOrder === undefined ? {} : { waitOrder }) };
    this.state.workshops.push(signup);
    if (signup.status === 'confirmed') this.notify(personId, `${workshop}ハンズオン確定`, '参加が確定しました。');
    this.log(personId, `${workshop}ハンズオンに${signup.status === 'waiting' ? '待ち登録' : '申込確定'}`, signup.id); this.message(`${workshop}ハンズオンを登録しました。`); return true;
  }
  private promoteWorkshop(workshop: WorkshopId): void {
    if (this.state.now >= this.state.closeAt) return;
    if (this.state.workshops.filter((item) => item.workshop === workshop && (item.status === 'confirmed' || item.status === 'offered')).length >= this.state.capacity[workshop]) return;
    const next = this.state.workshops.filter((item) => item.workshop === workshop && item.status === 'waiting').sort((a, b) => (a.waitOrder ?? 0) - (b.waitOrder ?? 0))[0];
    if (!next) return;
    next.status = 'offered'; next.offerToken = `WT-${this.state.nextId++}`; next.offerUntil = Math.min(this.state.now + 10, this.state.closeAt);
    this.notify(next.personId, `${workshop}ハンズオンのご案内`, '回答をお願いします。'); this.log('system', `${workshop}ハンズオン → ${this.person(next.personId).name}さんへ案内`, next.id);
    if (this.state.workshops.filter((item) => item.workshop === workshop && (item.status === 'confirmed' || item.status === 'offered')).length < this.state.capacity[workshop]) this.promoteWorkshop(workshop);
  }
  acceptWorkshop(personId: string, workshop: WorkshopId): boolean {
    const item = this.state.workshops.find((entry) => entry.personId === personId && entry.workshop === workshop && entry.status === 'offered');
    if (!item || this.state.now >= (item.offerUntil ?? 0)) return this.fail('このハンズオン案内は期限切れまたは最新ではありません');
    item.status = 'confirmed'; item.offerToken = undefined; item.offerUntil = undefined;
    this.state.workshops.filter((entry) => entry.personId === personId && entry.workshop !== workshop && WACTIVE.includes(entry.status)).forEach((entry) => { entry.status = 'cancelled'; entry.offerToken = undefined; entry.offerUntil = undefined; this.log(personId, `${entry.workshop}の確定・待ち・案内を解放`, '別ハンズオン確定'); this.promoteWorkshop(entry.workshop); });
    this.log(personId, `${workshop}ハンズオンを承諾`, item.id); this.message(`${workshop}ハンズオンが確定しました。`); return true;
  }
  cancelWorkshop(personId: string, workshop: WorkshopId): boolean {
    const item = this.state.workshops.find((entry) => entry.personId === personId && entry.workshop === workshop && WACTIVE.includes(entry.status));
    if (!item) return this.fail('有効なハンズオン申込がありません');
    item.status = 'cancelled'; this.log(personId, `${workshop}ハンズオンをキャンセル`, item.id); this.promoteWorkshop(workshop); return true;
  }
  cancelWorkshopByStaff(workshop: WorkshopId): void {
    this.state.workshops.filter((item) => item.workshop === workshop && WACTIVE.includes(item.status)).forEach((item) => { this.notify(item.personId, `${workshop}ハンズオン中止`, '運営判断により中止となりました。'); item.status = 'ended'; item.offerToken = undefined; });
    this.log('運営', `${workshop}ハンズオンを中止`, '確定・待ち・回答待ちへ通知'); this.message(`${workshop}を中止しました。`);
  }
  setCapacity(key: keyof MeetupState['capacity'], value: number): void {
    this.state.capacity[key] = Math.max(0, Math.floor(value)); this.state.eventVersion++;
    const excess = key === 'X' || key === 'Y'
      ? Math.max(0, this.state.workshops.filter((w) => w.workshop === key && (w.status === 'confirmed' || w.status === 'offered')).length - this.state.capacity[key])
      : key === 'reserved' ? 0 : this.overCapacity(key);
    this.log('運営', `${key}の定員を変更`, `定員 ${this.state.capacity[key]} / 超過 ${excess}`);
    if (key === 'onsite' || key === 'online') this.promoteMain(key);
    else if (key === 'X' || key === 'Y') this.promoteWorkshop(key);
  }

  createInvite(personId: string, duration = 10): boolean {
    if (!this.open() || this.state.invites.some((invite) => invite.personId === personId && invite.status === 'pending') || this.signupFor(personId)) return this.fail('募集期間外、またはこの人はすでに有効な申込があります');
    const reservedInUse = this.state.signups.filter((s) => s.route === 'reserved' && ACTIVE.includes(s.status)).length + this.state.invites.filter((invite) => invite.status === 'pending').length;
    if (reservedInUse >= this.state.capacity.reserved) return this.fail('確保枠に空きがありません');
    const invite: Invite = { id: `I-${this.state.nextId++}`, personId, status: 'pending', until: Math.min(this.state.now + duration, this.state.closeAt), token: `IT-${this.state.nextId++}` };
    this.state.invites.push(invite); this.notify(personId, '登壇者・スタッフ招待', `${this.clock(invite.until)}までに回答してください。`); this.log('運営', '確保枠から招待', `${this.person(personId).name} / ${invite.id}`); return true;
  }
  answerInvite(personId: string, token: string, accept: boolean): boolean {
    const invite = this.state.invites.find((entry) => entry.personId === personId && entry.status === 'pending');
    if (!invite || invite.token !== token || this.state.now >= invite.until) return this.fail('招待は期限切れ、または最新ではありません');
    invite.status = accept ? 'accepted' : 'declined';
    if (accept) { const signup = this.addSignup(personId, 'onsite', 'confirmed', 'reserved'); this.notify(personId, '招待を承諾しました', `現地参加が確定しました。${signup.id}`); }
    this.log(personId, accept ? '招待を承諾' : '招待を辞退', invite.id); return true;
  }
  transferReservedToGeneral(): boolean {
    const pendingSeats = this.state.capacity.reserved - this.state.signups.filter((s) => s.route === 'reserved' && ACTIVE.includes(s.status)).length - this.state.invites.filter((i) => i.status === 'pending').length;
    if (pendingSeats < 1) return this.fail('移管できる未使用の確保枠がありません');
    this.state.capacity.onsite += pendingSeats; this.state.capacity.reserved -= pendingSeats; this.state.eventVersion++;
    this.log('運営', '未使用の確保枠を一般枠へ移管', `${pendingSeats}席`); this.promoteMain('onsite'); return true;
  }

  venuePreview(): Preview { return { fingerprint: JSON.stringify([this.state.venueDraft, this.state.venueVersion]), personIds: [...new Set(this.state.signups.filter((s) => ACTIVE.includes(s.status)).map((s) => s.personId))] }; }
  publishVenue(fingerprint: string): boolean {
    const current = this.venuePreview(); if (current.fingerprint !== fingerprint) return this.fail('下書きが更新されました。最新のプレビューを確認してください');
    if (this.state.venuePublished === this.state.venueDraft) return this.fail('同じお知らせは公開済みです');
    this.state.venuePublished = this.state.venueDraft; this.state.venueVersion++;
    current.personIds.forEach((personId) => this.notify(personId, '会場変更のお知らせ', this.state.venuePublished));
    this.log('運営', '会場変更を公開', `${current.personIds.length}人へ通知`); this.message('会場変更を公開しました。'); return true;
  }
  onsiteImpact(): Preview {
    const ids = [...new Set([...this.state.signups.filter((s) => s.mode === 'onsite' && ACTIVE.includes(s.status)).map((s) => s.personId), ...this.state.workshops.filter((w) => WACTIVE.includes(w.status)).map((w) => w.personId), ...this.state.invites.filter((i) => i.status === 'pending').map((i) => i.personId)])].sort();
    return { personIds: ids, fingerprint: JSON.stringify([this.state.eventVersion, ids]) };
  }
  endOnsite(fingerprint: string, reason: string): boolean {
    const current = this.onsiteImpact(); if (current.fingerprint !== fingerprint) return this.fail('対象が更新されました。最新の影響プレビューを確認してください');
    if (this.state.now >= this.state.checkinAt) return this.fail('受付開始後は開催方式を変更できません');
    this.state.mode = 'online-only'; this.state.eventVersion++;
    this.state.signups.filter((s) => s.mode === 'onsite' && ACTIVE.includes(s.status)).forEach((signup) => { signup.status = 'ended'; signup.offerToken = undefined; signup.offerUntil = undefined; signup.version++; });
    this.state.workshops.filter((w) => WACTIVE.includes(w.status)).forEach((workshop) => { workshop.status = 'ended'; workshop.offerToken = undefined; });
    this.state.invites.filter((invite) => invite.status === 'pending').forEach((invite) => { invite.status = 'declined'; });
    current.personIds.forEach((personId) => this.notify(personId, '現地開催中止のお知らせ', `${reason} 募集締切前であればオンラインへお申し込みください。`));
    this.log('運営', '現地開催を中止しオンラインのみに変更', `${reason} / 対象 ${current.personIds.join(', ')}`); this.message('現地開催を終了しました。対象者は募集締切前にオンラインへ申し込めます。'); return true;
  }

  markRead(noticeId: string): void { const notice = this.state.notices.find((item) => item.id === noticeId); if (notice) notice.read = true; }
  markAnswered(personId: string, title: string): void { const notice = this.state.notices.find((item) => item.personId === personId && item.title === title && !item.answered); if (notice) notice.answered = true; }
  checkinOpen(): boolean { return this.state.now >= this.state.checkinAt; }
  searchCheckin(query: string): MainSignup[] {
    const normalized = query.trim().toLocaleLowerCase();
    return this.state.signups.filter((s) => s.mode === 'onsite' && s.status === 'confirmed' && s.route !== 'day' && (!normalized || s.id.toLowerCase().includes(normalized) || this.person(s.personId).name.toLocaleLowerCase().includes(normalized)));
  }
  checkIn(signupId: string): boolean {
    if (!this.checkinOpen()) return this.fail(`受付は ${this.clock(this.state.checkinAt)} からです`);
    const signup = this.state.signups.find((item) => item.id === signupId);
    if (!signup || signup.mode !== 'onsite' || signup.status !== 'confirmed') return this.fail('現地の確定申込ではないため受付できません');
    if (signup.checkedIn) return this.fail('受付済みです（人数は増えません）');
    signup.checkedIn = true; signup.version++; this.log('運営', `${signup.id}を受付`, this.person(signup.personId).name); this.message(`${this.person(signup.personId).name}さんを受付しました。`); return true;
  }
  undoCheckin(signupId: string, reason: string): boolean {
    const signup = this.state.signups.find((item) => item.id === signupId && item.checkedIn);
    if (!signup) return this.fail('受付済みの申込がありません');
    signup.checkedIn = false; signup.version++; this.log('運営', '受付を取り消し', `${signup.id} / ${reason}`); return true;
  }
  previewBatch(raw: string): Array<{ value: string; status: '受付可能' | '受付済み' | '対象外' | '不明' | '入力内で重複'; signupId?: string }> {
    const seen = new Set<string>();
    return raw.split(/[\n,\s]+/).map((value) => value.trim()).filter(Boolean).map((value) => {
      if (seen.has(value)) return { value, status: '入力内で重複' as const }; seen.add(value);
      const signup = this.state.signups.find((item) => item.id === value);
      if (!signup) return { value, status: '不明' as const };
      if (signup.mode !== 'onsite' || signup.status !== 'confirmed' || signup.route === 'day' && signup.checkedIn) return { value, status: '対象外' as const, signupId: signup.id };
      if (signup.checkedIn) return { value, status: '受付済み' as const, signupId: signup.id };
      if (!this.checkinOpen()) return { value, status: '対象外' as const, signupId: signup.id };
      return { value, status: '受付可能' as const, signupId: signup.id };
    });
  }
  runBatch(raw: string): Array<{ value: string; result: string }> {
    const preview = this.previewBatch(raw);
    const results = preview.map((row) => ({ value: row.value, result: row.status === '受付可能' && row.signupId ? (this.checkIn(row.signupId) ? '受付完了' : this.state.lastMessage) : row.status }));
    this.log('運営', '一括受付を実行', `${results.filter((row) => row.result === '受付完了').length}件を受付`); return results;
  }
  csv(): string {
    const rows = this.state.signups.filter((item) => item.mode === 'onsite' && item.status === 'confirmed' && item.route !== 'day');
    return ['申込番号,名前,受付状態', ...rows.map((item) => `${item.id},"${this.person(item.personId).name}",${item.checkedIn ? '受付済み' : '未受付'}`)].join('\n');
  }
  markAbsent(signupId: string, expectedVersion: number, reason: string): boolean {
    if (this.state.now < this.state.dayReleaseAt) return this.fail(`欠席枠の開放は ${this.clock(this.state.dayReleaseAt)} からです`);
    const signup = this.state.signups.find((item) => item.id === signupId);
    if (!signup || signup.mode !== 'onsite' || signup.status !== 'confirmed' || signup.route === 'reserved' || signup.route === 'day' || signup.checkedIn || signup.absentReason) return this.fail('欠席扱いにできない申込状態です');
    if (signup.version !== expectedVersion) return this.fail('別のスタッフが状態を更新しました。最新の名簿を確認してください');
    signup.status = 'absent'; signup.absentReason = reason; signup.version++;
    this.state.capacity.onsite = Math.max(this.state.capacity.onsite - 1, this.occupancy('onsite'));
    this.log('運営', `${signup.id}を欠席扱い`, `${reason} / 席を当日受付枠へ移動`); this.message('欠席扱いにし、当日受付枠を1席開放しました。'); return true;
  }
  acceptWalkIn(personId: string): boolean {
    if (this.state.now < this.state.dayReleaseAt) return this.fail(`当日受付枠は ${this.clock(this.state.dayReleaseAt)} からです`);
    if (this.state.mode === 'online-only' || this.signupFor(personId) || this.state.signups.some((item) => item.personId === personId && item.status === 'absent')) return this.fail('すでに有効な申込があるか、現地受付を終了しています');
    const daySeats = this.state.signups.filter((item) => item.route === 'day' && item.status === 'confirmed').length;
    const dayCapacity = this.state.signups.filter((item) => item.status === 'absent' && item.mode === 'onsite').length;
    if (daySeats >= dayCapacity) return this.fail('当日受付枠に空きがありません');
    const signup = this.addSignup(personId, 'onsite', 'confirmed', 'day'); signup.checkedIn = true;
    this.log('運営', '当日受付枠で申込・受付', `${this.person(personId).name} / ${signup.id}`); this.message(`${signup.id} で当日受付を完了しました。`); return true;
  }
}
