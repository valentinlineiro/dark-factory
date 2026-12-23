import { ComponentFixture, TestBed } from '@angular/core/testing';
import { App } from './app';
import { row, serve, sheet } from './testing';

let fixture: ComponentFixture<App>;
const el = () => fixture.nativeElement as HTMLElement;
const settle = async () => { for (let i = 0; i < 5; i++) { await new Promise((r) => setTimeout(r)); fixture.detectChanges(); } };
const open = async () => { fixture = TestBed.createComponent(App); await settle(); };
const buttons = () => [...el().querySelectorAll('button')].map((b) => b.textContent!.trim());
const press = async (label: string, root: ParentNode = el()) => {
  const button = [...root.querySelectorAll('button')].find((b) => b.textContent!.trim() === label);
  expect(button, `button ${label} among ${buttons().join(', ')}`).toBeTruthy();
  button!.click();
  await settle();
};
const type = async (selector: string, value: string) => {
  const field = el().querySelector<HTMLTextAreaElement>(selector)!;
  field.value = value;
  field.dispatchEvent(new Event('input'));
  await settle();
};
const text = () => el().textContent!.replace(/\s+/g, ' ');
const actions = () => [...el().querySelectorAll('.sign button')].map((b) => b.textContent!.trim());

beforeEach(() => { sessionStorage.clear(); location.hash = '#k=key'; });
afterEach(() => { fixture?.destroy(); vi.unstubAllGlobals(); });

describe('the list', () => {
  it('shouldSelectTheOldestWaitingRunWhenThePageOpens', async () => {
    const server = serve([sheet({ id: 'old', goal: 'older goal' }), sheet({ id: 'new', goal: 'newer goal', since: '2026-12-02T00:00:00Z' })]);
    server.rows.unshift(row({ id: 'done', need: null }));
    await open();
    expect(el().querySelector('[aria-current="true"]')!.textContent).toContain('older goal');
    expect(el().querySelector('main')!.textContent).toContain('older goal');
  });

  it('shouldTakeTheKeyFromTheLinkAndRemoveItFromTheAddress', async () => {
    serve([sheet()]);
    await open();
    expect(sessionStorage.getItem('factory-key')).toBe('key');
    expect(location.hash).toBe('');
  });

  it('shouldOfferALinkToTheBuildWhenItIsBeingTried', async () => {
    serve([sheet({ need: 'ship', trying: 'http://127.0.0.1:4200' })]);
    await open();
    expect(text()).toContain('Open the build');
    expect(text()).toContain('Stop trying');
    expect(text()).not.toContain('Try the build');
  });

  it('shouldShowTheCleanShipTallyAndShippedChangesWithoutAVerdictBeforeTheRecordIsOpened', async () => {
    serve([sheet()]);
    await open();
    expect(text()).toContain('Clean ships: 2 of 17');
    expect(text()).toContain('4 shipped without a verdict');
  });

  it('shouldShowWhatIsLeftOfTheWeekPerToolAndWarnBelowTheReserve', async () => {
    const at = new Date().toISOString();
    const server = serve([sheet()]);
    server.quota = { reserve: 20, tools: [
      { tool: 'claude', at, windows: [{ scope: 'all models', window: 'five-hour', left: 10, resets: null }, { scope: 'all models', window: 'weekly', left: 71, resets: 'Dec 26' }] },
      { tool: 'agy', at, windows: [{ scope: 'Gemini Models', window: 'weekly', left: 0, resets: null }, { scope: 'Claude and GPT models', window: 'weekly', left: 100, resets: null }] },
      { tool: 'opencode', at, windows: [] },
    ] };
    await open();
    expect(text()).toContain('claude: 71% of the week');
    expect(text()).not.toContain('claude: 71% of the week (below');
    expect(text()).toContain('agy: 0% of the week (below your reserve)'); // the scarcest limit, not the first
    expect(text()).not.toContain('opencode');
    expect(text()).not.toContain(' ago'); // read just now
  });

  it('shouldSayHowOldAReadingIsOnceItIsAnHourOldOrMore', async () => {
    const server = serve([sheet()]);
    const old = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
    server.quota = { reserve: 20, tools: [
      { tool: 'claude', at: old(3), windows: [{ scope: 'all models', window: 'weekly', left: 71, resets: null }] },
      { tool: 'agy', at: old(72), windows: [{ scope: 'Gemini Models', window: 'weekly', left: 50, resets: null }] },
    ] };
    await open();
    expect(text()).toContain('claude: 71% of the week, read 3 h ago');
    expect(text()).toContain('agy: 50% of the week, read 3 days ago');
  });

  it('shouldShowTheRecordWithUnknownKeptApartFromYesWhenRecordIsOpened', async () => {
    serve([sheet()]);
    await open();
    await press('Record');
    expect(text()).toContain('No verdict yet is not a yes');
    expect(text()).toContain('2 of 17 approved goals');
    expect(text()).toContain('Wrong ships: 1. Waiting for your verdict: 3.');
    expect(text()).toContain('80-89');
    expect(text()).toContain('piano-coach');
  });

  it('shouldChooseNoProjectForYouWhenStartingARun', async () => {
    localStorage.removeItem('factory-project');
    serve([sheet()]);
    await open();
    await press('New run');
    expect(el().querySelector<HTMLSelectElement>('select')!.value).toBe('');
    await type('textarea', 'a goal');
    expect(el().querySelector<HTMLButtonElement>('button[type=submit]')!.disabled).toBe(true);
  });

  it('shouldOpenTheNewRunAsSoonAsItExistsWhenARunIsStarted', async () => {
    const server = serve([sheet({ id: 'old' })]);
    await open();
    await press('New run');
    const select = el().querySelector<HTMLSelectElement>('select')!;
    select.value = 'meridian';
    select.dispatchEvent(new Event('change'));
    await type('textarea', 'a goal');
    const fresh = sheet({ id: 'fresh', goal: 'a goal', since: '2026-12-09T00:00:00Z' });
    server.rows = [...server.rows, fresh];
    server.sheets['fresh'] = fresh;
    await press('Start');
    await new Promise((r) => setTimeout(r, 1200));
    await settle();
    expect(server.posted.at(-1)).toEqual({ url: '/api/new', body: { project: 'meridian', goal: 'a goal' } });
    expect(el().querySelector('dl.record')!.textContent).toContain('fresh');
    expect(localStorage.getItem('factory-project')).toBe('meridian');
  });

  it('shouldSayARunIsStartingAndNotUnreachableWhenItHasNoStateYet', async () => {
    const server = serve([sheet({ id: 'old' })]);
    server.rows = [...server.rows, { ...sheet({ id: 'new', need: null, busy: true, project: '', goal: '' }) }];
    delete server.sheets['new']; // the server has nothing to send for it: a 404
    await open();
    const starting = [...el().querySelectorAll('nav button')].find((b) => b.textContent!.trim().startsWith('new'))!;
    (starting as HTMLButtonElement).click();
    await settle();
    expect(text()).toContain('This run is starting');
    expect(text()).not.toContain('cannot be reached');
  });

  it('shouldOfferToTryTheBuildWhenAShipDecisionWaits', async () => {
    serve([sheet({ need: 'ship' })]);
    await open();
    expect(text()).toContain('Try the build');
  });

  it('shouldSayNothingIsWaitingWhenNoRunNeedsYou', async () => {
    serve([]);
    await open();
    expect(text()).toContain('Nothing is waiting for you');
  });

  it('shouldSayTheFactoryIsUnreachableAndKeepTheLastSheetWhenAPollFails', async () => {
    const server = serve([sheet()]);
    await open();
    server.down = true;
    await fixture.componentInstance.refresh();
    await settle();
    expect(text()).toContain('cannot be reached');
    expect(text()).toContain('Keys move with the sound');
    expect(el().querySelector<HTMLButtonElement>('.sign button')!.disabled).toBe(true);
  });

  it('shouldAskForTheLinkAgainWhenTheKeyIsRefused', async () => {
    const server = serve([sheet()]);
    server.status = 401;
    await open();
    expect(text()).toContain('Open the link that factory ui printed');
  });

  it('shouldSayWhenEachRunStartedWaiting', async () => {
    serve([sheet({ since: '2026-12-01T10:05:00Z' })]);
    await open();
    expect(el().querySelector('nav time')!.getAttribute('datetime')).toBe('2026-12-01T10:05:00Z');
  });

  it('shouldListRunsThatCannotBeReadWithTheirReason', async () => {
    const server = serve([sheet()]);
    server.rows.push(row({ id: 'broken', need: null, error: 'state.json is not JSON' }));
    await open();
    expect(text()).toContain('broken');
    expect(text()).toContain('state.json is not JSON');
  });
});

describe('the sheets', () => {
  it('shouldStopOnlyAfterConfirmingWhenTheRunCanBeStopped', async () => {
    const server = serve([sheet({ need: null, busy: true, phase: 'building', stoppable: true })]);
    await open();
    await fixture.componentInstance.open('r1'); // a working run is picked from the list
    await settle();
    await press('Stop');
    expect(server.posted).toEqual([]);
    server.sheets['r1'] = sheet({ need: null, busy: true, phase: 'verifying', stoppable: true, version: 'v2' });
    await fixture.componentInstance.refresh();
    await settle();
    await press('Yes, stop');
    expect(server.posted.map((p) => p.url)).toEqual(['/api/runs/r1/stop']);
  });

  const cases = [
    ['approval', { need: 'approval', stopKind: null }, ['Approve and build', 'Send back', 'Set aside']],
    ['answer', { need: 'answer', stopKind: 'question' }, ['Answer', 'Set aside']],
    ['builds', { need: 'answer', stopKind: 'builds' }, ['Answer', 'Check this build again', 'Set aside']],
    ['ship', { need: 'ship' }, ['Ship', 'Send back', 'Try the build', 'Set aside']],
    ['test-fix', { need: 'test-fix', stopKind: 'faulty-test', diff: '-a\n+b' }, ['Use the fix', 'Build again', 'Set aside']],
    ['stopped-ship', { need: 'stopped-ship', stopKind: 'ship', pushed: 'abc' }, ['Try again', 'Roll back', 'Try the build', 'Set aside']],
    ['verdict', { need: 'verdict', phase: 'shipped', pushed: 'abc' }, ['It worked', 'It did not', 'Roll back', 'Try the build', 'Set aside']],
    ['resume', { need: 'resume', phase: 'building' }, ['Resume', 'Set aside']],
  ] as const;
  for (const [need, over, expected] of cases) {
    it(`shouldOfferExactlyTheseActionsWhenWaitingFor ${need}`, async () => {
      serve([sheet(over)]);
      await open();
      expect(actions()).toEqual([...expected]);
    });
  }

  it('shouldShowMarkupAsTextWhenARunFileHoldsIt', async () => {
    const markup = '<img src=x onerror=alert(1)>';
    serve([sheet({ need: 'approval', done: markup, sketch: markup, goal: markup, rehearsal: markup })]);
    await open();
    expect(el().querySelector('img')).toBeNull();
    expect(text()).toContain(markup);
  });

  it('shouldShowDoneAndTheSketchAsADocumentWhenTheyAreMarkdown', async () => {
    serve([sheet({ need: 'approval', done: '# Done: it\n\n1. first `x`, then\n2. second\n\n- a **bold** one', sketch: 'Nothing new.\n\n    Qué repasar\n    Antes: 3' })]);
    await open();
    const done = el().querySelector('section div.prose')!;
    expect(done.querySelectorAll('ol li')).toHaveLength(2);
    expect(done.querySelector('ol li code')!.textContent).toBe('x');
    expect(done.querySelector('ul li strong')!.textContent).toBe('bold');
    expect(done.textContent).not.toContain('# Done');
    expect(done.querySelector('ol li')!.textContent).toBe('first x, then');
    expect(el().querySelector('pre.md-code')!.textContent).toBe('Qué repasar\nAntes: 3');
  });

  it('shouldShowTheFiveHourWindowNextToTheWeekAndSaySpentWhenItIsEmpty', async () => {
    const at = new Date().toISOString();
    const server = serve([sheet()]);
    server.quota = { reserve: 20, tools: [
      { tool: 'claude', at, windows: [{ scope: 'all models', window: 'five-hour', left: 10, resets: null }, { scope: 'all models', window: 'weekly', left: 71, resets: null }] },
      { tool: 'agy', at, windows: [{ scope: 'all models', window: 'five-hour', left: 0, resets: null }, { scope: 'all models', window: 'weekly', left: 90, resets: null }] },
    ] };
    await open();
    expect(text()).toContain('claude: 71% of the week · 10% of the 5 h window');
    expect(text()).toContain('agy: 90% of the week · 0% of the 5 h window (spent)');
  });

  it('shouldShowWhatARunPrintsAsWorkingNowWhileBusyAndFoldedOtherwise', async () => {
    serve([sheet({ busy: true, need: 'answer', log: '10:00  building\n10:05  verifying' })]);
    await open();
    expect(el().querySelector('pre.log[aria-live]')!.textContent).toBe('10:00  building\n10:05  verifying');
    expect(text()).toContain('Working now');
    fixture.destroy();
    serve([sheet({ busy: false, log: '10:00  building' })]);
    await open();
    expect(el().querySelector('details pre.log')!.textContent).toBe('10:00  building');
    expect(text()).not.toContain('Working now');
  });

  it('shouldSayWhetherTheQuotaCoversTheRunBeforeApprovingAndWhyNotWhenItDoesNot', async () => {
    const at = new Date(Date.now() - 5 * 60_000).toISOString();
    serve([sheet({ need: 'approval', forecast: { fits: true, lines: [], readAt: at } })]);
    await open();
    expect(text()).toContain('Quota: covers this run and keeps your reserve.');
    expect(text()).toContain('read 5 min ago; approving reads it again');
    fixture.destroy();
    serve([sheet({ need: 'approval', forecast: { fits: false, lines: ['definer: no tool fits the quota\n  claude: all models weekly 25% left'], readAt: null } })]);
    await open();
    expect(text()).toContain('Quota: would not cover this run.');
    expect(text()).toContain('definer: no tool fits the quota claude: all models weekly 25% left');
    expect(text()).toContain('no reading yet');
  });

  const healthy = { image: null, tools: [{ tool: 'claude', ready: true, detail: 'in the image, can authenticate' }], problems: [], warnings: [], blocked: false };

  it('shouldOfferTheMachineViewAndPointToUpgradeWhenANewerReleaseExists', async () => {
    const server = serve([sheet()]);
    server.machine = { version: 'v0.1.1', latest: 'v0.1.2', health: healthy };
    await open();
    expect(buttons()).toContain('Machine (update available)');
    await press('Machine (update available)');
    expect(text()).toContain('Installed: v0.1.1');
    expect(text()).toContain('The newest is v0.1.2');
    expect(el().querySelector('main code')!.textContent).toBe('factory upgrade');
    expect(text()).toContain('ready claude: in the image, can authenticate');
    expect(text()).toContain('No problems');
    expect(text()).not.toContain('Is this what'); // the machine view replaces the sheet while open
  });

  it('shouldSayBrokenAndGiveTheReasonWhenTheImageCannotBeTrusted', async () => {
    const server = serve([sheet()]);
    server.machine = { version: 'v0.1.1', latest: 'v0.1.1', health: { ...healthy, tools: [], image: 'the image has not been recorded: run factory init', blocked: true } };
    await open();
    await press('Machine (broken)');
    expect(el().querySelector('main [role=alert]')!.textContent).toContain('run factory init');
  });

  it('shouldListEachProblemAndSignInWarningAndMarkTheToolThatIsNotReady', async () => {
    const server = serve([sheet()]);
    server.machine = { version: 'v0.1.1', latest: 'v0.1.1', health: { image: null, blocked: false,
      tools: [{ tool: 'agy', ready: false, detail: 'not signed in: run factory login agy' }],
      problems: ['definer: one tool ready, no fallback'], warnings: ['claude: the sign-in ends between A and B'] } };
    await open();
    await press('Machine (needs a look)');
    expect(text()).toContain('not ready agy: not signed in: run factory login agy');
    expect(text()).toContain('definer: one tool ready, no fallback');
    expect(text()).toContain('claude: the sign-in ends between A and B');
    expect(text()).toContain('It is the newest.');
  });

  it('shouldShowNoMachineButtonWhenTheFactoryHasNoMachineView', async () => {
    serve([sheet()]); // an older factory answers 404
    await open();
    expect(buttons().some((b) => b.startsWith('Machine'))).toBe(false);
  });

  it('shouldNotSayAllPassWhenACriterionFailsOrIsUnjudged', async () => {
    serve([sheet({ criteria: [
      { id: 1, kind: 'test', text: 'a', status: 'pass', evidence: null },
      { id: 2, kind: 'test', text: 'b', status: null, evidence: null },
      { id: 3, kind: 'test', text: 'c', status: 'fail', evidence: null }] })]);
    await open();
    expect(text()).not.toContain('All 3');
    expect(text()).toContain('1 of 3 criteria pass');
    expect(text()).toContain('Failing: 3');
    expect(text()).toContain('Not judged: 2');
  });

  it('shouldSayNotCheckedWhenThereAreNoResultsScreenshotsOrAttack', async () => {
    serve([sheet({ criteria: [], shots: [], attack: null })]);
    await open();
    for (const line of ['No criteria results', 'No screenshots', 'Not attacked', 'No confidence score'])
      expect(text()).toContain(line);
  });

  it('shouldFoldALongGoalUntilAsked', async () => {
    serve([sheet({ goal: 'word '.repeat(80) })]);
    await open();
    expect(el().querySelector('.goal')!.classList).toContain('folded');
    await press('Show the whole goal');
    expect(el().querySelector('.goal')!.classList).not.toContain('folded');
  });

  it('shouldShowTheScreenshotsOfThisBuild', async () => {
    serve([sheet({ shots: [{ viewport: 'ipad', name: 'a.png' }] })]);
    await open();
    expect(el().querySelector('img')!.getAttribute('src')).toBe('blob:shot');
    expect(el().querySelector('img')!.getAttribute('alt')).toBe('a.png on ipad');
  });

  it('shouldAskAgainNamingProjectBranchAndCommitWhenShipOrRollBackIsPressed', async () => {
    for (const [over, label] of [[{ need: 'ship' }, 'Ship'], [{ need: 'verdict', phase: 'shipped', pushed: 'dda6887x' }, 'Roll back']] as const) {
      const server = serve([sheet(over)]);
      await open();
      await press(label);
      expect(server.posted).toEqual([]);
      const dialog = el().querySelector('dialog')!;
      for (const word of ['piano-coach', 'main', label === 'Ship' ? 'abc12345' : 'dda6887x']) expect(dialog.textContent).toContain(word);
      await press('Cancel', dialog);
      expect(server.posted).toEqual([]);
      await press(label);
      await press(`Yes, ${label.toLowerCase()}`, el().querySelector('dialog')!);
      expect(server.posted).toEqual([{ url: `/api/runs/r1/${label === 'Ship' ? 'ship' : 'rollback'}`, body: { version: 'v1' } }]);
      fixture.destroy();
    }
  });

  it('shouldCloseTheConfirmationAndSendNothingWhenTheRunMovesOn', async () => {
    const server = serve([sheet()]);
    await open();
    await press('Ship');
    server.sheets['r1'] = sheet({ version: 'v2', commit: 'other123' });
    await fixture.componentInstance.refresh();
    await settle();
    expect(el().querySelector('dialog')).toBeNull();
    expect(server.posted).toEqual([]);
    expect(el().querySelector('[role="alert"]')!.textContent).toContain('changed');
  });

  it('shouldSendTheVersionTheUserWasReadingWhenTheyStartedTyping', async () => {
    const server = serve([sheet({ need: 'answer', stopKind: 'question' })]);
    await open();
    await type('textarea', 'my answer');
    server.sheets['r1'] = sheet({ need: 'answer', stopKind: 'question', version: 'v2' });
    await fixture.componentInstance.refresh();
    await settle();
    await press('Answer');
    expect(server.posted[0].body.version).toBe('v1');
  });

  it('shouldAskBeforeResumingARunThatWasShipping', async () => {
    const server = serve([sheet({ need: 'resume', phase: 'shipping' })]);
    await open();
    await press('Resume');
    expect(server.posted).toEqual([]);
    expect(el().querySelector('dialog')!.textContent).toContain('main');
    await press('Yes, resume shipping', el().querySelector('dialog')!);
    expect(server.posted[0].url).toBe('/api/runs/r1/resume');
  });

  it('shouldStateWhatIsOpenAboveTheShipButton', async () => {
    serve([sheet({ attack: { confidence: null, protected: ['src/app.ts'], notes:
      'Attack tests:\na.spec.ts "one": passed\nb.spec.ts "two; three": failed, judged unsure\nc.spec.ts "four": failed, judged wrong\n' +
      'The judge could not tell.\nNot checked: real speakers; Safari\nConcerns: clock may stall' } })]);
    await open();
    const notes = el().querySelector('.margin')!;
    const open_ = [...notes.querySelectorAll('.open li')].map((li) => li.textContent!.trim());
    expect(open_).toEqual(['2 of 3 attack tests failed (1 unsure, 1 wrong).', 'Protected files changed: src/app.ts', 'No confidence score.']);
    expect([...notes.querySelectorAll('.unchecked li')].map((li) => li.textContent)).toEqual(['real speakers', 'Safari']);
    expect([...notes.querySelectorAll('.concerns li')].map((li) => li.textContent)).toEqual(['clock may stall']);
    expect(notes.querySelector('details')!.textContent).toContain('The judge could not tell.');
  });

  it('shouldPutTheSignOffAfterWhatIsOpenAndBeforeTheLongLists', async () => {
    serve([sheet({ attack: { confidence: null, protected: [], notes: 'Not checked: speakers; Safari\nConcerns: clock' } })]);
    await open();
    const order = [...el().querySelectorAll('.margin .open, .margin .sign, .margin .unchecked')].map((e) => e.className);
    expect(order).toEqual(['open', 'sign', 'unchecked']);
    expect(el().querySelector('.margin .more')!.textContent).toBe('Below: 2 not checked, 1 concern.');
  });

  it('shouldWordTheStopAndSayWhatIsOnTheBranch', async () => {
    serve([sheet({ need: 'stopped-ship', stopKind: 'ship', pushed: 'dda6887aaaaa', progress: '14:56 shipped' })]);
    await open();
    const notes = el().querySelector('.margin')!.textContent!;
    expect(notes).toContain('On main: commit dda6887.');
    expect(notes).toContain('Last progress line: 14:56 shipped');
    expect(notes).not.toContain('Stopped: ship');
  });

  it('shouldPutTheScreenshotsFirstAndOpenThemFullSize', async () => {
    serve([sheet({ shots: [{ viewport: 'ipad', name: 'a.png' }] })]);
    await open();
    const headings = [...el().querySelectorAll('.body h2')].map((h) => h.textContent);
    expect(headings).toEqual(['This build', 'Criteria']);
    const body = [...el().querySelectorAll('.body .tally, .body h2')].map((e) => e.textContent);
    expect(body[0]).toBe('All 1 criteria pass.');
    const link = el().querySelector('figure a')!;
    expect([link.getAttribute('href'), link.getAttribute('target')]).toEqual(['blob:shot', '_blank']);
  });

  it('shouldSendTheVersionTheTextAndTheRulingsWhenAnUnsureStopIsAnswered', async () => {
    const server = serve([sheet({ need: 'answer', stopKind: 'unsure',
      criteria: [{ id: 2, kind: 'judged', text: 'hands', status: 'unsure', evidence: 'blurry' }] })]);
    await open();
    el().querySelector<HTMLInputElement>('input[type="radio"][value="pass"]')!.click();
    await type('textarea', 'looks fine');
    await press('Answer');
    expect(server.posted).toEqual([{ url: '/api/runs/r1/answer', body: { version: 'v1', text: 'looks fine', rulings: { 2: 'pass' } } }]);
  });

  it('shouldSendMoreRunsAndHoursWhenALimitStopIsAnswered', async () => {
    const server = serve([sheet({ need: 'answer', stopKind: 'limit' })]);
    await open();
    await type('input[name="addRuns"]', '5');
    await type('textarea', 'go on');
    await press('Answer');
    expect(server.posted[0].body).toEqual({ version: 'v1', text: 'go on', addRuns: 5 });
  });

  it('shouldDisableActionsWhileOneIsBeingSent', async () => {
    const server = serve([sheet({ need: 'verdict', phase: 'shipped', pushed: 'abc' })]);
    let release!: () => void;
    server.hold = new Promise((r) => { release = r; });
    await open();
    await press('It worked');
    expect([...el().querySelectorAll<HTMLButtonElement>('.sign button')].every((b) => b.disabled)).toBe(true);
    release();
    await settle();
    expect(server.posted).toHaveLength(1);
  });

  it('shouldShowTheReasonAndKeepTheTypedTextWhenAnActionIsRefused', async () => {
    const server = serve([sheet({ need: 'answer', stopKind: 'question' })]);
    server.reply = { status: 409, body: { reason: 'the run changed since you opened it: look again' } };
    await open();
    await type('textarea', 'my answer');
    await press('Answer');
    expect(el().querySelector('[role="alert"]')!.textContent).toContain('changed since');
    expect(el().querySelector('textarea')!.value).toBe('my answer');
  });

  it('shouldShowTheOutputWhenTheLastActionFailed', async () => {
    serve([sheet({ failed: 'ship', output: 'factory: gh is not signed in' })]);
    await open();
    expect(text()).toContain('The last action (ship) failed');
    expect(text()).toContain('gh is not signed in');
  });
});
