import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { App } from './app';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';

describe('App', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [provideHttpClient()]
    }).compileComponents();
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('should render dashboard title', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('h1')?.textContent).toContain('Listen to your text.');
  });
});

describe('Manual text playback', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [provideHttpClient(), provideHttpClientTesting()]
    }).compileComponents();
  });

  function setup(text: string) {
    const fixture = TestBed.createComponent(App);
    fixture.componentInstance['connected'].set(true);
    fixture.componentInstance['manualText'].set(text);
    fixture.detectChanges();
    TestBed.inject(HttpTestingController).expectOne('http://127.0.0.1:17832/api/health')
      .flush({}, { status: 503, statusText: 'Unavailable' });
    return fixture;
  }

  it('queues trimmed text once, clears and collapses the draft, and reports success', async () => {
    const fixture = setup('  Hello\nworld  ');
    const http = TestBed.inject(HttpTestingController);
    const pending = fixture.componentInstance['readManualText']();
    await fixture.componentInstance['readManualText']();
    const request = http.expectOne('http://127.0.0.1:17832/api/speech/text');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ text: 'Hello\nworld' });
    expect(fixture.componentInstance['manualBusy']()).toBe(true);
    request.flush({ queued: true, messageId: 1 });
    await pending;
    expect(fixture.componentInstance['manualText']()).toBe('');
    expect(fixture.componentInstance['composerOpen']()).toBe(false);
    expect(fixture.componentInstance['manualStatus']()).toContain('added to the speech queue');
    expect(fixture.componentInstance['manualBusy']()).toBe(false);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('textarea')).toBeNull();
    const newText = fixture.nativeElement.querySelector('.new-text-bar button') as HTMLButtonElement;
    expect(newText.textContent).toContain('New text');
    expect(newText.classList.contains('primary')).toBe(true);
    expect(fixture.nativeElement.querySelector('.word-reader').textContent).toBe('Hello\nworld');
    newText.click();
    fixture.detectChanges();
    const draft = fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement;
    expect(draft.value).toBe('');
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    expect(document.activeElement).toBe(draft);
    expect(fixture.nativeElement.querySelector('.history .source-label').textContent).not.toContain('PASTED TEXT');
    http.verify();
  });

  it('offers Play now and Add to queue while paused, and switches before submitting new text', async () => {
    const fixture = setup('New text');
    const app = fixture.componentInstance;
    app['connected'].set(true);
    const oldTracker = { currentMessageId: '5', currentText: 'Old text', isPaused: true,
      currentWord: { start: 0, length: 3 }, positionSeconds: 20, bufferedSeconds: 100,
      isFullyBuffered: true };
    app['speechTracker'].set(oldTracker as never);
    const poll = app['loadTracker']();
    const http = TestBed.inject(HttpTestingController);
    const staleTracker = http.expectOne('http://127.0.0.1:17832/api/speech/tracker');
    fixture.detectChanges();
    const actions = fixture.nativeElement.querySelector('.composer-actions');
    expect(actions.textContent).toContain('Play now');
    expect(actions.textContent).toContain('Add to queue');
    actions.querySelector('.primary').click();
    http.expectNone('http://127.0.0.1:17832/api/speech/text');
    http.expectOne('http://127.0.0.1:17832/api/speech/stop').flush(null);
    await new Promise(resolve => setTimeout(resolve, 0));
    http.expectOne('http://127.0.0.1:17832/api/speech/text').flush({ messageId: 6 });
    await fixture.whenStable();
    staleTracker.flush(oldTracker);
    await poll;
    fixture.detectChanges();
    expect(app['readerText']()).toBe('New text');
    expect(fixture.nativeElement.querySelector('mark').textContent).toBe('');
    expect(app['readerStatus']()).toBe('Preparing audio');
    expect(app['manualText']()).toBe('');
    expect(app['composerOpen']()).toBe(false);
    http.expectNone('http://127.0.0.1:17832/api/speech/resume');
    http.verify();
  });

  it('adds new text to the queue without stopping or resuming paused playback', async () => {
    const fixture = setup('Queue this');
    const app = fixture.componentInstance;
    app['speechTracker'].set({ currentMessageId: '5', currentText: 'Old text', isPaused: true } as never);
    const pending = app['readManualText']('queue');
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('http://127.0.0.1:17832/api/speech/text').flush({ messageId: 6 });
    await pending;
    expect(app['speechTracker']()?.currentMessageId).toBe('5');
    expect(app['speechTracker']()?.isPaused).toBe(true);
    expect(app['manualText']()).toBe('');
    expect(app['composerOpen']()).toBe(false);
    http.expectNone('http://127.0.0.1:17832/api/speech/stop');
    http.expectNone('http://127.0.0.1:17832/api/speech/resume');
    http.verify();
  });

  it('retains the draft if switching playback fails', async () => {
    const fixture = setup('Keep my draft');
    const app = fixture.componentInstance;
    app['speechTracker'].set({ currentMessageId: '5', currentText: 'Old text', isPaused: true } as never);
    const pending = app['readManualText']('now');
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('http://127.0.0.1:17832/api/speech/stop').flush({}, { status: 500, statusText: 'Failed' });
    await pending;
    http.expectNone('http://127.0.0.1:17832/api/speech/text');
    expect(app['manualText']()).toBe('Keep my draft');
    expect(app['composerOpen']()).toBe(true);
    expect(app['manualBusy']()).toBe(false);
    http.verify();
  });

  it('keeps an empty reader hidden and provides floating voice and language controls', async () => {
    const fixture = setup('');
    expect(fixture.nativeElement.querySelector('.reader-panel')).toBeNull();
    expect(fixture.nativeElement.querySelector('.topbar button')).toBeNull();
    expect(fixture.nativeElement.querySelector('.voice-bubble').getAttribute('popovertarget')).toBe('quick-voice');
    const panel = fixture.nativeElement.querySelector('#quick-voice');
    expect(panel.getAttribute('popover')).toBe('auto');
    const englishVoice = panel.querySelector('select[name="english-voice"]');
    englishVoice.value = 'af_bella';
    englishVoice.dispatchEvent(new Event('change'));
    const http = TestBed.inject(HttpTestingController);
    const save = http.expectOne('http://127.0.0.1:17832/api/settings');
    expect(save.request.body).toEqual({ key: 'speech.kokoro.voice', value: 'af_bella' });
    save.flush({});
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('.voice-bubble').textContent).toContain('Bella');
    expect(panel.textContent).toContain('English (US)');
    fixture.componentInstance['speechMode'].set('local');
    fixture.componentInstance['voices'].set([{ name: 'Local voice', culture: 'bg-BG' }] as never);
    fixture.componentInstance['selectedVoice'].set('Local voice');
    fixture.detectChanges();
    expect(panel.textContent).toContain('bg-BG');
    http.verify();
  });

  it('rejects blank and oversized drafts without a request', async () => {
    const fixture = setup(' \n ');
    await fixture.componentInstance['readManualText']();
    fixture.componentInstance['manualText'].set('a'.repeat(50001));
    await fixture.componentInstance['readManualText']();
    TestBed.inject(HttpTestingController).expectNone('http://127.0.0.1:17832/api/speech/text');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('textarea').value.length).toBe(50001);
  });

  it('does not replay when Play is pressed during or after playback', async () => {
    const fixture = setup('');
    await fixture.componentInstance['start']();
    TestBed.inject(HttpTestingController).expectNone('http://127.0.0.1:17832/api/speech/repeat');
  });

  it('does not submit the same pasted text again while it is being read', async () => {
    const fixture = setup('Same text');
    fixture.componentInstance['speechTracker'].set({ isSpeaking: true, currentText: 'Same text' } as never);
    await fixture.componentInstance['readManualText']();
    TestBed.inject(HttpTestingController).expectNone('http://127.0.0.1:17832/api/speech/text');
  });

  it('distinguishes generating the next audio part from active reading', () => {
    const fixture = setup('');
    fixture.componentInstance['connected'].set(true);
    fixture.componentInstance['speechTracker'].set({ isSpeaking: true, isPreparingAudio: true, currentCharIndex: 100 } as never);
    expect(fixture.componentInstance['playbackLabel']()).toBe('Preparing next part');
    fixture.componentInstance['speechTracker'].update(value => ({ ...value!, isPreparingAudio: false }));
    expect(fixture.componentInstance['playbackLabel']()).toBe('Reading aloud');
  });

  it('defaults to Kokoro Heart and offers Bella without Edge', () => {
    const fixture = setup('');
    expect(fixture.componentInstance['speechMode']()).toBe('kokoro');
    expect(fixture.componentInstance['kokoroVoice']()).toBe('af_heart');
    expect(fixture.componentInstance['readingLanguage']()).toBe('auto');
    expect(fixture.componentInstance['bulgarianVoice']()).toBe('woman');
    const html = fixture.nativeElement as HTMLElement;
    const options = Array.from(html.querySelectorAll('option')).map(option => option.textContent);
    expect(options).toContain('Heart US (default)');
    expect(options).toContain('Bella US');
    expect(options).toContain('Bulgarian');
    expect(options.some(option => option?.includes('Edge'))).toBe(false);
    expect(fixture.componentInstance['parseSpeechMode']('edge')).toBe('kokoro');
    expect(fixture.componentInstance['parseSpeechMode']('local')).toBe('local');
  });

  it('describes automatic language selection in both settings surfaces', () => {
    const fixture = setup('');
    const page = fixture.nativeElement as HTMLElement;
    const selectors = page.querySelectorAll<HTMLSelectElement>('select[name="reading-language"]');
    const descriptionIds = Array.from(selectors, select => select.getAttribute('aria-describedby'));
    expect(new Set(descriptionIds).size).toBe(2);
    for (const id of descriptionIds) {
      expect(page.querySelector(`#${id}`)?.textContent).toContain('Bulgarian voice for mostly Bulgarian Cyrillic text');
    }

    fixture.componentInstance['readingLanguage'].set('en');
    fixture.detectChanges();
    expect(page.querySelector('select[name="bulgarian-voice"]')).toBeNull();
    for (const select of selectors) expect(select.hasAttribute('aria-describedby')).toBe(false);
  });

  it('reports Bulgarian startup status and stops requesting health when the voices are ready', async () => {
    const fixture = setup('');
    const app = fixture.componentInstance;
    const page = fixture.nativeElement as HTMLElement;
    const dialog = page.querySelector('.settings-dialog')!;
    const http = TestBed.inject(HttpTestingController);
    const api = 'http://127.0.0.1:17832/api';
    const reportHealth = async (status?: string) => {
      const request = app['checkHealth']();
      http.expectOne(`${api}/health`).flush({ status: 'ok', bulgarianStatus: status });
      await request;
      fixture.detectChanges();
    };

    await reportHealth();
    expect(dialog.textContent).toContain('Bulgarian voices need a one-time setup');
    await reportHealth('not-installed');
    expect(dialog.textContent).toContain('Bulgarian voices are not installed');
    expect(dialog.querySelector('code')?.textContent).toBe('.\\scripts\\setup-bulgarian.ps1');
    await reportHealth('failed');
    expect(dialog.textContent).toContain('Bulgarian voices could not load');
    await reportHealth('loading');
    expect(dialog.textContent).toContain('Bulgarian voices are loading');

    const refresh = app['refreshLiveData']();
    http.expectOne(`${api}/speech/diagnostics`).flush({ latestEvent: null });
    http.expectOne(`${api}/speech/queue`).flush([]);
    http.expectOne(`${api}/health`).flush({ status: 'ok', bulgarianStatus: 'ready' });
    await refresh;
    fixture.detectChanges();
    expect(dialog.querySelector('[role="status"]')).toBeNull();
    expect(dialog.querySelector('select[name="bulgarian-voice"]')).toBeTruthy();

    const refreshReady = app['refreshLiveData']();
    http.expectOne(`${api}/speech/diagnostics`).flush({ latestEvent: null });
    http.expectOne(`${api}/speech/queue`).flush([]);
    http.expectNone(`${api}/health`);
    await refreshReady;
    http.verify();
  });

  it('saves Bulgarian settings from the voice dialog and restores them on reload', async () => {
    const fixture = setup('');
    const page = fixture.nativeElement as HTMLElement;
    const dialog = page.querySelector('.settings-dialog')!;
    const http = TestBed.inject(HttpTestingController);
    const settingsUrl = 'http://127.0.0.1:17832/api/settings';
    const readingLanguage = dialog.querySelector<HTMLSelectElement>('select[name="reading-language"]')!;
    readingLanguage.value = 'bg';
    readingLanguage.dispatchEvent(new Event('change'));
    const languageSave = http.expectOne(settingsUrl);
    expect(languageSave.request.body).toEqual({ key: 'speech.kokoro.language', value: 'bg' });
    languageSave.flush({});
    await fixture.whenStable();
    expect(dialog.querySelector('select[name="english-voice"]')).toBeNull();

    const bulgarianVoice = dialog.querySelector<HTMLSelectElement>('select[name="bulgarian-voice"]')!;
    bulgarianVoice.value = 'man';
    bulgarianVoice.dispatchEvent(new Event('change'));
    const voiceSave = http.expectOne(settingsUrl);
    expect(voiceSave.request.body).toEqual({ key: 'speech.bulgarian.voice', value: 'man' });
    voiceSave.flush({});

    const load = fixture.componentInstance['loadSettings']();
    http.expectOne(settingsUrl).flush([
      { key: 'speech.kokoro.language', value: ' BG ' },
      { key: 'speech.bulgarian.voice', value: 'man' },
    ]);
    await load;
    fixture.detectChanges();
    expect(page.querySelector('.voice-bubble small')?.textContent).toBe('Male voice / Bulgarian');
    expect(page.querySelector<HTMLSelectElement>('#quick-voice select[name="reading-language"]')?.value).toBe('bg');
    expect(page.querySelector<HTMLSelectElement>('#quick-voice select[name="bulgarian-voice"]')?.value).toBe('man');
    http.verify();
  });

  it('saves the selected Bella voice and restores it from settings', async () => {
    const fixture = setup('');
    const http = TestBed.inject(HttpTestingController);
    const save = fixture.componentInstance['setKokoroVoice']('af_bella');
    const request = http.expectOne('http://127.0.0.1:17832/api/settings');
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual({ key: 'speech.kokoro.voice', value: 'af_bella' });
    request.flush({});
    await save;
    const load = fixture.componentInstance['loadSettings']();
    http.expectOne('http://127.0.0.1:17832/api/settings').flush([
      { key: 'speech.mode', value: 'kokoro' }, { key: 'speech.kokoro.voice', value: 'af_bella' },
      { key: 'speech.kokoro.speed', value: '1.25' }
    ]);
    await load;
    expect(fixture.componentInstance['kokoroVoice']()).toBe('af_bella');
    expect(fixture.componentInstance['kokoroSpeed']()).toBe(1.25);
    http.verify();
  });

  it('resumes paused playback without enqueuing a repeat', async () => {
    const fixture = setup('');
    fixture.componentInstance['speechTracker'].set({ isPaused: true } as never);
    const pending = fixture.componentInstance['start']();
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('http://127.0.0.1:17832/api/speech/resume').flush(null);
    await pending;
    http.expectNone('http://127.0.0.1:17832/api/speech/repeat');
    http.verify();
  });

  it('only repeats explicitly after playback has finished', async () => {
    const fixture = setup('');
    const http = TestBed.inject(HttpTestingController);
    fixture.componentInstance['speechTracker'].set({ isSpeaking: true } as never);
    await fixture.componentInstance['repeat']();
    http.expectNone('http://127.0.0.1:17832/api/speech/repeat');
    fixture.componentInstance['speechTracker'].set(null);
    const pending = fixture.componentInstance['repeat']();
    http.expectOne('http://127.0.0.1:17832/api/speech/repeat').flush(null);
    await pending;
    http.verify();
  });

  it('keeps text on failure and allows retry, then clears the draft', async () => {
    const fixture = setup('Keep this text');
    const http = TestBed.inject(HttpTestingController);
    const pending = fixture.componentInstance['readManualText']();
    http.expectOne('http://127.0.0.1:17832/api/speech/text').flush({}, { status: 503, statusText: 'Unavailable' });
    await pending;
    expect(fixture.componentInstance['manualText']()).toBe('Keep this text');
    expect(fixture.componentInstance['manualBusy']()).toBe(false);
    expect(fixture.componentInstance['manualStatus']()).toContain('Could not queue');
    fixture.componentInstance['clearManualText']();
    expect(fixture.componentInstance['manualText']()).toBe('');
    expect(fixture.componentInstance['manualStatus']()).toBe('');
    http.verify();
  });

  it('separates pasted text and ChatGPT history between the two tabs', () => {
    const fixture = setup('Draft remains when switching tabs');
    const base = { sourceMessageId: null, createdAt: '2026-11-11T10:00:00Z', updatedAt: '2026-11-11T10:00:00Z', spokeAt: null };
    fixture.componentInstance['history'].set([
      { ...base, id: 1, role: 'manual', text: 'Pasted sample' },
      { ...base, id: 2, role: 'assistant', text: 'ChatGPT sample' }
    ]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.history').textContent).toContain('Pasted sample');
    expect(fixture.nativeElement.querySelector('.history').textContent).not.toContain('ChatGPT sample');
    fixture.nativeElement.querySelectorAll('.tabs button')[1].click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.history').textContent).toContain('ChatGPT sample');
    expect(fixture.nativeElement.querySelector('.history').textContent).not.toContain('Pasted sample');
    expect(fixture.componentInstance['manualText']()).toBe('Draft remains when switching tabs');
  });

  it('tailors the heading to each tab and keeps ChatGPT setup help collapsed', () => {
    const fixture = setup('');
    const heading = () => fixture.nativeElement.querySelector('.page-heading').textContent;
    expect(heading()).toContain('Listen to your text.');
    expect(heading()).toContain('press Play now');
    expect(fixture.nativeElement.querySelector('.chatgpt-help')).toBeNull();
    fixture.nativeElement.querySelectorAll('.tabs button')[1].click();
    fixture.detectChanges();
    expect(heading()).toContain('Listen to your ChatGPT conversations.');
    expect(heading()).toContain('browser extension');
    expect(heading()).not.toContain('Paste a text');
    const help = fixture.nativeElement.querySelector('.chatgpt-help') as HTMLDetailsElement;
    expect(help.open).toBe(false);
    expect(help.querySelector('summary')?.textContent).toContain('How does ChatGPT listening work?');
    expect(help.textContent).toContain('17832');
    expect(help.textContent).toContain('Api:ApiKey');
    expect(help.textContent).toContain('refresh your ChatGPT tab');
    fixture.nativeElement.querySelectorAll('.tabs button')[0].click();
    fixture.detectChanges();
    expect(heading()).toContain('Listen to your text.');
    expect(fixture.nativeElement.querySelector('.chatgpt-help')).toBeNull();
  });

  it('switches playback to a selected row and suppresses duplicate clicks', async () => {
    const fixture = setup('');
    const http = TestBed.inject(HttpTestingController);
    const pending = fixture.componentInstance['playCapturedMessage'](12);
    await fixture.componentInstance['playCapturedMessage'](12);
    http.expectOne('http://127.0.0.1:17832/api/speech/stop').flush(null);
    await new Promise(resolve => setTimeout(resolve, 0));
    http.expectOne('http://127.0.0.1:17832/api/speech/play/12').flush({ queued: true });
    await pending;
    expect(fixture.componentInstance['playbackBusy']()).toBe(false);
    http.verify();
  });

  it('shows pause, resume and stop only on the active history row', () => {
    const fixture = setup('');
    fixture.componentInstance['history'].set([{ id: 5, role: 'manual', text: 'Test text', sourceMessageId: null,
      createdAt: '2026-11-11T10:00:00Z', updatedAt: '2026-11-11T10:00:00Z', spokeAt: null }]);
    fixture.componentInstance['speechTracker'].set({ currentMessageId: '5', isSpeaking: true, isPaused: false } as never);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[aria-label="Pause message 5"]')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('[aria-label="Stop message 5"]')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('[aria-label="Play message 5"]')).toBeNull();
    fixture.componentInstance['speechTracker'].update(value => ({ ...value!, isPaused: true }));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[aria-label="Resume message 5"]')).toBeTruthy();
  });

  it('uses the playing engine to highlight words when the next engine changes', () => {
    const fixture = setup('');
    const app = fixture.componentInstance;
    const text = '😀 First, second-word and last.';
    app['speechTracker'].set({ currentMessageId: '1', currentMode: 'kokoro', currentText: text,
      currentCharIndex: text.indexOf('word'),
      currentWord: { start: text.indexOf('second-word'), length: 'second-word'.length } } as never);
    app['speechMode'].set('local');
    fixture.detectChanges();
    const word = () => fixture.nativeElement.querySelector('mark').textContent;
    expect(word()).toBe('second-word');

    app['speechTracker'].update(tracker => ({ ...tracker!, currentWord: null }));
    fixture.detectChanges();
    expect(word()).toBe('');

    app['speechTracker'].update(tracker => ({ ...tracker!, currentMessageId: '2', currentMode: 'local' }));
    app['speechMode'].set('kokoro');
    fixture.detectChanges();
    expect(word()).toBe('word');
  });

  it('keeps the Bulgarian timeline seekable without guessing the active word', () => {
    const fixture = setup('');
    const app = fixture.componentInstance;
    const text = 'Добро утро. Днес е чудесен ден.';
    app['connected'].set(true);
    app['speechTracker'].set({ currentMessageId: '1', currentMode: 'bulgarian', currentText: text,
      isSpeaking: true, isFullyBuffered: true, positionSeconds: 2, bufferedSeconds: 8,
      currentCharIndex: 0, currentWord: null } as never);
    fixture.detectChanges();
    const page = fixture.nativeElement as HTMLElement;
    expect(page.querySelector('mark')?.textContent).toBe('');
    expect(page.querySelector('.follow-toggle')).toBeNull();
    expect(page.querySelector<HTMLInputElement>('.audio-seek')?.disabled).toBe(false);
    expect(app['playbackLabel']()).toBe('Reading aloud');
    expect(app['trackerHighlight']()).toEqual({ before: text, current: '', after: '' });
  });

  it('exposes an installation failure before there is an active reading', async () => {
    const fixture = setup('');
    const app = fixture.componentInstance;
    const page = fixture.nativeElement as HTMLElement;
    const http = TestBed.inject(HttpTestingController);
    const diagnosticsUrl = 'http://127.0.0.1:17832/api/speech/diagnostics';
    const error = 'Bulgarian voices are not installed. Run scripts/setup-bulgarian.ps1 and restart Voice Companion.';
    const diagnostics = app['loadDiagnostics']();
    http.expectOne(diagnosticsUrl).flush({
      latestEvent: { id: 1, messageId: 7, status: 'failed', error }
    });
    await diagnostics;
    fixture.detectChanges();
    expect(page.querySelector('.reader-panel')).toBeNull();
    expect(page.querySelector('.error-note summary')?.textContent).toContain('Playback failed');
    expect(page.querySelector('details.error-note p')?.textContent).toBe(error);

    const dismiss = app['clearLatestError']();
    http.expectOne(`${diagnosticsUrl}/clear-latest-error`).flush({});
    await Promise.resolve();
    http.expectOne(diagnosticsUrl).flush({ latestEvent: { id: 1, messageId: 7, status: 'failed', error: null } });
    await dismiss;
    fixture.detectChanges();
    expect(page.querySelector('details.error-note')).toBeNull();
    http.verify();
  });

  it('follows the rendered word and resets the reader scroll on a recording switch', () => {
    const fixture = setup('');
    const app = fixture.componentInstance;
    const state = { currentMessageId: '1', currentText: 'First late', currentWord: { start: 0, length: 5 } };
    app['speechTracker'].set(state as never);
    fixture.detectChanges();
    const reader = fixture.nativeElement.querySelector('.word-reader') as HTMLElement;
    const mark = reader.querySelector('mark')!;
    Object.defineProperty(reader, 'clientHeight', { value: 100 });
    mark.getBoundingClientRect = () => new DOMRect(0, (mark.textContent === 'late' ? 200 : 0) - reader.scrollTop, 30, 20);
    app['speechTracker'].update(tracker => ({ ...tracker!, currentWord: { start: 6, length: 4 } }));
    fixture.detectChanges();
    expect(mark.textContent).toBe('late');
    expect(reader.scrollTop).toBe(150);

    app['speechTracker'].set({ ...state, currentMessageId: '2', currentText: 'Next',
      currentWord: { start: 0, length: 4 } } as never);
    fixture.detectChanges();
    expect(mark.textContent).toBe('Next');
    expect(reader.scrollTop).toBe(0);
  });

  it('adds history to the queue without interrupting current audio', async () => {
    const fixture = setup('');
    const http = TestBed.inject(HttpTestingController);
    const pending = fixture.componentInstance['enqueueMessage'](7);
    http.expectOne('http://127.0.0.1:17832/api/speech/play/7').flush({ queued: true });
    await Promise.resolve();
    http.expectOne('http://127.0.0.1:17832/api/speech/queue').flush([{ id: 'q1', messageId: '7', text: 'Next text', status: 'ready', bufferedParts: 1, totalParts: 1, voice: 'af_heart' }]);
    await pending;
    expect(fixture.componentInstance['pendingSpeech']().length).toBe(1);
    http.expectNone('http://127.0.0.1:17832/api/speech/stop');
    http.verify();
  });

  it('shows queue readiness and can remove or clear waiting texts during a reading', async () => {
    const fixture = setup('');
    const app = fixture.componentInstance;
    const http = TestBed.inject(HttpTestingController);
    app['speechTracker'].set({ currentMessageId: '5', currentText: 'Active recording', isSpeaking: true } as never);
    app['pendingSpeech'].set([
      { id: 'waiting-6', messageId: '6', text: 'First queued text', status: 'ready', bufferedParts: 1, totalParts: 1 },
      { id: 'waiting-7', messageId: '7', text: 'Second queued text', status: 'buffering', bufferedParts: 1, totalParts: 2 }
    ] as never);
    fixture.detectChanges();
    const queue = fixture.nativeElement.querySelector('.up-next') as HTMLElement;
    expect(queue.textContent).toContain('Audio ready');
    expect(queue.textContent).toContain('Buffering 1/2');

    queue.querySelector<HTMLButtonElement>('[aria-label="Remove queued message 6"]')!.click();
    const removal = http.expectOne('http://127.0.0.1:17832/api/speech/queue/waiting-6');
    expect(removal.request.method).toBe('DELETE');
    removal.flush(null);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(queue.textContent).not.toContain('First queued text');
    expect(queue.textContent).toContain('Second queued text');

    queue.querySelector<HTMLButtonElement>('.section-heading button')!.click();
    const clear = http.expectOne('http://127.0.0.1:17832/api/speech/queue');
    expect(clear.request.method).toBe('DELETE');
    clear.flush(null);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.up-next')).toBeNull();
    expect(app['speechTracker']()?.currentMessageId).toBe('5');
    http.expectNone('http://127.0.0.1:17832/api/speech/stop');
    http.verify();
  });

  it('sends real audio seek commands and uses the returned position', async () => {
    const fixture = setup('');
    const http = TestBed.inject(HttpTestingController);
    const pending = fixture.componentInstance['seekAudio'](-15, true);
    const request = http.expectOne('http://127.0.0.1:17832/api/speech/seek');
    expect(request.request.body).toEqual({ seconds: -15, relative: true });
    request.flush({ positionSeconds: 12, bufferedSeconds: 40 });
    await pending;
    expect(fixture.componentInstance['speechTracker']()?.positionSeconds).toBe(12);
    http.verify();
  });

  it('keeps the dragged slider position while playback updates arrive', async () => {
    const fixture = setup('');
    fixture.componentInstance['speechTracker'].set({ currentMessageId: '1', isFullyBuffered: true, positionSeconds: 5, bufferedSeconds: 40 } as never);
    fixture.componentInstance['previewSeek']('25');
    fixture.componentInstance['speechTracker'].set({ currentMessageId: '1', isFullyBuffered: true, positionSeconds: 6, bufferedSeconds: 40 } as never);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('#audio-position').value).toBe('25');
    const pending = fixture.componentInstance['commitSeek']('25');
    TestBed.inject(HttpTestingController).expectOne('http://127.0.0.1:17832/api/speech/seek').flush({ currentMessageId: '1', isFullyBuffered: true, positionSeconds: 25, bufferedSeconds: 40 });
    await pending;
    expect(fixture.componentInstance['seekDraft']()).toBeNull();
  });

  it('does not resize the timeline as generated audio grows', () => {
    const fixture = setup('');
    const state = { currentMessageId: '1', currentText: 'The complete text is visible here.', positionSeconds: 5, bufferedSeconds: 20, isFullyBuffered: false };
    fixture.componentInstance['speechTracker'].set(state as never);
    fixture.detectChanges();
    const slider = fixture.nativeElement.querySelector('#audio-position') as HTMLInputElement;
    expect(slider.disabled).toBe(true);
    expect(slider.max).toBe('100');
    fixture.componentInstance['speechTracker'].set({ ...state, positionSeconds: 6, bufferedSeconds: 40 } as never);
    fixture.detectChanges();
    expect(slider.max).toBe('100');
    expect(slider.value).toBe('0');
    expect(fixture.nativeElement.querySelector('.buffering-note').textContent).toContain('0:40 ready');
    expect(fixture.nativeElement.querySelector('.time-caption').textContent).toContain('--:--');
    fixture.componentInstance['speechTracker'].set({ ...state, positionSeconds: 6, bufferedSeconds: 120, isFullyBuffered: true } as never);
    fixture.detectChanges();
    expect(slider.disabled).toBe(false);
    expect(slider.max).toBe('120');
    expect(slider.value).toBe('6');
    expect(fixture.nativeElement.querySelector('.time-caption').textContent).toContain('2:00');
  });

  it('combines text and controls, hiding percentages until paused', () => {
    const fixture = setup('');
    const app = fixture.componentInstance;
    const text = 'First sentence. The current sentence is here. Last sentence.';
    app['history'].set([{ id: 1, role: 'manual', text }] as never);
    app['speechTracker'].set({ currentMessageId: '1', currentText: text,
      currentWord: { start: text.indexOf('current'), length: 7 },
      isSpeaking: true, isPaused: false, positionSeconds: 31, bufferedSeconds: 100, isFullyBuffered: true } as never);
    fixture.detectChanges();
    const card = fixture.nativeElement.querySelector('.reader-panel') as HTMLElement;
    expect(card.querySelector('.player-controls')).toBeTruthy();
    expect(card.querySelector('.word-reader')?.textContent).toBe(text);
    expect(card.querySelector('mark')?.textContent).toBe('current');
    app['speechTracker'].update(value => ({ ...value!, currentWord: { start: text.indexOf('sentence is'), length: 8 } }));
    fixture.detectChanges();
    expect(card.querySelector('mark')?.textContent).toBe('sentence');
    expect(card.querySelector('progress')).toBeNull();
    expect(card.querySelectorAll('input[type=range]')).toHaveLength(1);
    expect((card.querySelector('.audio-seek') as HTMLInputElement).value).toBe('31');
    expect(fixture.nativeElement.querySelector('.history progress')).toBeNull();
    expect(card.textContent).not.toContain('%');
    expect(fixture.nativeElement.querySelector('.history .source-label').textContent).not.toContain('%');
    expect(fixture.nativeElement.querySelector('aside.player')).toBeNull();
    app['speechTracker'].update(value => ({ ...value!, isPaused: true }));
    fixture.detectChanges();
    expect(card.querySelector('.reader-status')?.textContent).toContain('31% read');
    expect(card.querySelector('.player-main')?.textContent).toContain('Resume');
    app['autoScroll'].set(false);
    fixture.detectChanges();
    expect(card.querySelector('mark')?.textContent).toBe('');
    expect(card.querySelector('.word-reader')?.textContent).toBe(text);
  });

  it('resets the stopped player and starts from the beginning on Play', async () => {
    const fixture = setup('');
    const app = fixture.componentInstance;
    app['history'].set([{ id: 1, role: 'manual', text: 'Keep reading this.' }] as never);
    app['speechTracker'].set({ currentMessageId: '1', currentText: 'Keep reading this.',
      isSpeaking: true, positionSeconds: 42, bufferedSeconds: 100, isFullyBuffered: true } as never);
    fixture.detectChanges();
    expect((fixture.nativeElement.querySelector('.audio-seek') as HTMLInputElement).value).toBe('42');
    const seeking = app['seekAudio'](50);
    const stopped = app['stop']();
    const http = TestBed.inject(HttpTestingController);
    const pendingSeek = http.expectOne('http://127.0.0.1:17832/api/speech/seek');
    http.expectOne('http://127.0.0.1:17832/api/speech/stop').flush(null);
    await stopped;
    pendingSeek.flush({ currentMessageId: '1', positionSeconds: 50, bufferedSeconds: 100, isFullyBuffered: true });
    await seeking;
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.word-reader').textContent).toBe('Keep reading this.');
    expect(fixture.nativeElement.querySelector('.reader-status').textContent.trim()).toBe('Stopped');
    expect((fixture.nativeElement.querySelector('.audio-seek') as HTMLInputElement).value).toBe('0');
    expect(fixture.nativeElement.querySelector('.time-caption span').textContent).toBe('0:00');
    expect(app['history']()[0].playbackPositionSeconds).toBe(42);
    expect(fixture.nativeElement.querySelector('.history .source-label').textContent).toContain('42% read');
    const playButton = fixture.nativeElement.querySelector('.player-main') as HTMLButtonElement;
    expect(playButton.textContent?.trim()).toBe('Play');
    expect(playButton.getAttribute('aria-label')).toBe('Play text');
    const playing = app['toggleReaderPlayback']();
    http.expectOne('http://127.0.0.1:17832/api/speech/stop').flush(null);
    await new Promise(resolve => setTimeout(resolve, 0));
    http.expectOne('http://127.0.0.1:17832/api/speech/play/1?restart=true').flush({ queued: true });
    await playing;
    http.verify();
  });

  it('keeps the finished text and replays it from the beginning', async () => {
    const fixture = setup('');
    const app = fixture.componentInstance;
    app['speechTracker'].set({ currentMessageId: '1', currentText: 'Finished text.',
      isSpeaking: true, positionSeconds: 99, bufferedSeconds: 100, isFullyBuffered: true } as never);
    const http = TestBed.inject(HttpTestingController);
    const refresh = app['loadTracker']();
    http.expectOne('http://127.0.0.1:17832/api/speech/tracker').flush({ currentMessageId: null, currentText: null });
    await refresh;
    http.expectOne('http://127.0.0.1:17832/api/history?limit=50').flush([
      { id: 1, role: 'manual', text: 'Finished text.', playbackCompleted: true, playbackProgressPercent: 100 }
    ]);
    await Promise.resolve();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.word-reader').textContent).toBe('Finished text.');
    expect(fixture.nativeElement.querySelector('.reader-status').textContent).toBe('Finished');
    expect(fixture.nativeElement.querySelector('.player-main').textContent).toBe('Replay');
    expect(fixture.nativeElement.querySelector('.reader-panel').textContent).not.toContain('%');
    const replay = app['toggleReaderPlayback']();
    http.expectOne('http://127.0.0.1:17832/api/speech/stop').flush(null);
    await new Promise(resolve => setTimeout(resolve, 0));
    http.expectOne('http://127.0.0.1:17832/api/speech/play/1?restart=true').flush({ queued: true });
    await replay;
    http.verify();
  });

  it('shows saved partial progress, Finished, Resume and Replay', () => {
    const fixture = setup('');
    const base = { role: 'manual' as const, text: 'Saved sample', sourceMessageId: null,
      createdAt: '2026-11-11T10:00:00Z', updatedAt: '2026-11-11T10:00:00Z', spokeAt: null };
    fixture.componentInstance['history'].set([
      { ...base, id: 41, playbackPositionSeconds: 12, playbackProgressPercent: 37, playbackCompleted: false },
      { ...base, id: 42, playbackProgressPercent: 100, playbackCompleted: true }
    ]);
    fixture.detectChanges();
    const labels = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.source-label')).map(node => node.textContent);
    expect(labels[0]).toContain('37%');
    expect(labels[1]).toContain('Finished');
    expect(labels[1]).not.toContain('%');
    expect(fixture.nativeElement.querySelector('[aria-label="Play message 42"]').textContent).toContain('Replay');
    expect(fixture.nativeElement.querySelector('[aria-label="Play message 41"]').textContent).toContain('Resume');
  });
  it('confirms deletion and removes the text, queue copies and current reader', async () => {
    const fixture = setup('');
    const app = fixture.componentInstance;
    const base = { role: 'manual', text: 'Delete me', updatedAt: '2026-11-11T10:00:00Z' };
    app['history'].set([{ ...base, id: 41 }, { ...base, id: 42 }] as never);
    app['pendingSpeech'].set([{ id: 'a', messageId: '41', text: 'Delete me' }, { id: 'b', messageId: '42', text: 'Keep me' }] as never);
    app['speechTracker'].set({ currentMessageId: '41', currentText: 'Delete me' } as never);
    fixture.detectChanges();
    fixture.nativeElement.querySelector('[aria-label="Delete message 41"]').click();
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    http.expectNone('http://127.0.0.1:17832/api/history/41');
    expect(fixture.nativeElement.querySelector('.delete-confirmation')).toBeTruthy();
    const pending = app['deleteText'](41);
    const request = http.expectOne('http://127.0.0.1:17832/api/history/41');
    expect(request.request.method).toBe('DELETE');
    request.flush(null, { status: 204, statusText: 'No Content' });
    await pending;
    expect(app['history']().map(item => item.id)).toEqual([42]);
    expect(app['pendingSpeech']().map(item => item.messageId)).toEqual(['42']);
    expect(app['speechTracker']()).toBeNull();
    expect(app['pendingDeleteId']()).toBeNull();
  });

  it('keeps a text when deletion fails', async () => {
    const fixture = setup('');
    await fixture.whenStable();
    fixture.componentInstance['history'].set([{ id: 41, role: 'manual', text: 'Keep me' }] as never);
    const pending = fixture.componentInstance['deleteText'](41);
    TestBed.inject(HttpTestingController).expectOne('http://127.0.0.1:17832/api/history/41')
      .flush({}, { status: 500, statusText: 'Error' });
    await pending;
    expect(fixture.componentInstance['history']().length).toBe(1);
    expect(fixture.componentInstance['message']()).toContain('Could not delete');
    expect(fixture.componentInstance['deletingId']()).toBeNull();
  });

  it('removes decorative connection badges and the footer', () => {
    const fixture = setup('');
    expect(fixture.nativeElement.querySelector('.connection, .local-tag, .once-note, footer')).toBeNull();
    expect(fixture.nativeElement.querySelector('.close-button').getAttribute('aria-label')).toBe('Close voice settings');
  });

});
