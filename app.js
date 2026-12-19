'use strict';

const byId = (id) => document.getElementById(id);
const models = {
  'MAI-Voice-2.1': '2.1', 'MAI-Voice-2.1-Flash': '2.1 Flash',
  'MAI-Voice-2': '2', 'MAI-Voice-2-Flash': '2 Flash', hd: 'Dragon HD', neural: 'Neural',
};
const tones = {
  adventurous: 'Maceracı', caringempathy: 'Empatik', curious: 'Meraklı',
  encouraging: 'Cesaretlendirici', excited: 'Heyecanlı', friendlycheerful: 'Neşeli',
  nostalgic: 'Nostaljik', reflective: 'Düşünceli', saddisappointed: 'Üzgün',
  serious: 'Ciddi', educational: 'Eğitici', narrator: 'Anlatıcı',
  agent: 'Asistan', audiobook: 'Sesli kitap', customer_call_center: 'Çağrı merkezi',
};
// TODO: Seslere ilişkin bu kısa açıklamaları sunuma göre güncelleyin.
const featured = new Map([
  ['Elif', 'En geniş duygu tonu seçeneği'],
  ['Aydın', 'En geniş duygu tonu seçeneği'],
  ['Harper', 'Çağrı merkezi ve asistan konuşmaları'],
  ['Grant', 'Anlatım ve bilgilendirme'],
]);
const NO_TONE = 'Bu modelde ton seçimi yok';
const PAGE_SIZE = 12;
const CACHE_LIMIT = 24;
const cache = new Map();
const voiceSelect = byId('voice');
const modelSelect = byId('model');
const toneSelect = byId('style');
const text = byId('text');
const search = byId('search');
const category = byId('category');
const localeFilter = byId('locale-filter');
const other = byId('other-voices');
const pagesSpeech = window.SesVitriniSpeech;
let groups = new Map();
let extraVoices = [];
let extraPlayers = [];
let sampleText = '';
let page = 0;
let activePlayer;
let liveAvailable = false;
let catalogAllowsLive = false;

function add(parent, tag, content, className) {
  const el = document.createElement(tag);
  if (content !== undefined) el.textContent = content;
  if (className) el.className = className;
  parent.append(el);
  return el;
}

function modelOf(voice) {
  const suffix = voice.id.split(':').at(-1);
  if (Object.hasOwn(models, suffix)) return suffix;
  return /Dragon(?:HD|Latest)/i.test(voice.id) ? 'hd' : 'neural';
}

function featuredName(voice) {
  const match = /^tr-TR-(Elif|Ayd[iı]n|Harper|Grant):MAI-Voice-/.exec(voice.id);
  return match && (match[1].startsWith('Ayd') ? 'Aydın' : match[1]);
}

function visibleName(voice) {
  const name = voice.name || voice.id;
  return featuredName(voice) || name.replace(/[:\s]+(?:MAI[- ]Voice|Dragon(?:HD|Latest)|Neural).*$/i, '')
    .replace(/\bAydin\b/gi, 'Aydın') || name;
}

const toneName = (tone) => tone ? (tones[tone] || tone) : 'Varsayılan ton';
const playerLabel = (voice, tone) => `${visibleName(voice)}, ${models[modelOf(voice)]}, ${toneName(tone)}`;
const searchable = (value) => value.toLocaleLowerCase('tr').normalize('NFD').replace(/\p{M}/gu, '').replace(/ı/g, 'i');

function setTones(select, voice, selected = '') {
  const styles = voice?.styles || [];
  select.replaceChildren(new Option('Varsayılan ton', ''), ...styles.map((tone) => new Option(toneName(tone), tone)));
  select.value = styles.includes(selected) ? selected : '';
  select.disabled = !styles.length;
  return styles.length > 0;
}

function highlightSample(value) {
  const el = byId('sample');
  el.replaceChildren();
  const parts = value.split(/(15 Aralık 2026|\b(?:[01]?\d|2[0-3]):[0-5]\d\b|4827|24\.850,75 TL|TR-2026-508193)/g);
  parts.forEach((part, index) => {
    if (index % 2) add(el, 'mark', part);
    else el.append(document.createTextNode(part));
  });
}

function clock(seconds) {
  if (!Number.isFinite(seconds)) return '0:00';
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}

function createPlayer(host, onPlay, onState = () => {}) {
  const el = add(host, 'div', undefined, 'player');
  const bar = add(el, 'div', undefined, 'player-bar');
  const button = add(bar, 'button', 'Dinle', 'primary');
  button.type = 'button';
  const seek = add(bar, 'input');
  Object.assign(seek, { type: 'range', min: '0', max: '0', step: '0.1', value: '0', disabled: true });
  const time = add(bar, 'span', '0:00 / –', 'player-time');
  const status = add(el, 'p', undefined, 'player-status');
  status.setAttribute('role', 'status');
  const audio = new Audio();
  audio.preload = 'none';
  let state = 'idle';
  let label = '';
  let version = 0;
  let objectUrl;
  let controller;

  function setState(next, message = '') {
    state = next;
    const action = next === 'playing' ? 'Duraklat' : 'Dinle';
    button.textContent = action;
    button.setAttribute('aria-label', label ? `${action}: ${label}` : action);
    button.setAttribute('aria-disabled', String(next === 'loading'));
    seek.setAttribute('aria-label', label ? `Oynatma konumu: ${label}` : 'Oynatma konumu');
    status.classList.toggle('error', next === 'error');
    status.replaceChildren();
    if (next === 'loading') {
      const spinner = add(status, 'span', undefined, 'spinner');
      spinner.setAttribute('aria-hidden', 'true');
    }
    status.append(message);
    onState(next);
  }

  function syncTime() {
    const duration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
    const elapsed = duration ? Math.min(audio.currentTime, duration) : 0;
    seek.disabled = !duration;
    seek.max = String(duration);
    seek.value = String(elapsed);
    time.textContent = `${clock(elapsed)} / ${duration ? clock(duration) : '–'}`;
    seek.setAttribute('aria-valuetext', `${clock(elapsed)} / ${clock(duration)}`);
  }

  function reset(nextLabel = label) {
    version++;
    controller?.abort();
    controller = undefined;
    if (activePlayer === player) activePlayer = undefined;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = undefined;
    label = nextLabel;
    syncTime();
    setState('idle');
  }

  function pause() {
    if (state === 'loading') reset();
    else if (!audio.paused) {
      audio.pause();
      setState('paused', 'Duraklatıldı.');
    }
  }

  function activate() {
    if (activePlayer && activePlayer !== player) activePlayer.pause();
    activePlayer = player;
  }

  function playbackError(err) {
    const message = err?.name === 'NotAllowedError' ? 'Ses hazır. Dinle düğmesine basın.'
      : err?.name === 'SpeechCredentialError' ? 'Azure Speech isteği reddedildi. Anahtarı, kaynak bölgesini ve kaynağın anahtarla erişime açık olduğunu kontrol edin.'
        : 'Ses oluşturulamadı, lütfen tekrar deneyin.';
    if (err?.name === 'NotAllowedError') setState('paused', message);
    else {
      reset();
      setState('error', message);
    }
  }

  async function load(source) {
    reset();
    activate();
    const request = version;
    controller = new AbortController();
    setState('loading', 'Hazırlanıyor…');
    try {
      const clip = typeof source === 'string' ? source : await source(controller.signal);
      if (request !== version) return;
      if (typeof clip !== 'string') objectUrl = URL.createObjectURL(clip);
      audio.src = objectUrl || clip;
      await audio.play();
      if (request === version) setState('playing', 'Oynatılıyor.');
    } catch (err) {
      if (request === version) playbackError(err);
    } finally {
      if (request === version) controller = undefined;
    }
  }

  for (const event of ['timeupdate', 'durationchange', 'loadedmetadata']) audio.addEventListener(event, syncTime);
  audio.addEventListener('ended', () => {
    audio.currentTime = 0;
    setState('paused', 'Oynatma tamamlandı.');
  });
  audio.addEventListener('error', () => {
    if (state !== 'loading' && audio.hasAttribute('src')) playbackError(audio.error);
  });
  seek.addEventListener('input', () => {
    audio.currentTime = Number(seek.value);
    syncTime();
  });
  button.addEventListener('click', async () => {
    if (state === 'loading') return;
    if (!audio.paused) return pause();
    if (!audio.hasAttribute('src')) return onPlay();
    activate();
    const request = version;
    try {
      await audio.play();
      if (request === version && activePlayer === player && !audio.paused) setState('playing', 'Oynatılıyor.');
    } catch (err) {
      if (request === version && activePlayer === player) playbackError(err);
    }
  });

  const player = { reset, pause, load, destroy: reset };
  reset();
  return player;
}

async function synthesize(voice, style, value, signal) {
  if (pagesSpeech && !pagesSpeech.isConfigured()) throw new Error('Azure Speech bağlantısı gerekli.');
  // Include text so edits cannot replay audio generated for a different input.
  const key = JSON.stringify([voice.id, style, value]);
  if (cache.has(key)) {
    const blob = cache.get(key);
    cache.delete(key);
    cache.set(key, blob);
    return blob;
  }
  const response = pagesSpeech ? await pagesSpeech.synthesize(voice, style, value, signal) : await fetch('/api/synthesize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: value, voice: voice.id, style }),
    signal,
  });
  if (!response.ok || !response.headers.get('Content-Type')?.startsWith('audio/mpeg')) {
    throw new Error(`Seslendirme isteği başarısız (${response.status}).`);
  }
  const blob = await response.blob();
  if (!blob.size) throw new Error('Seslendirme sonucu boş.');
  signal.throwIfAborted();
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value);
  cache.set(key, blob);
  return blob;
}

function card(name, variants, description) {
  const el = document.createElement('article');
  el.className = 'card';
  add(el, 'h3', name);
  if (description) add(el, 'p', description, 'muted description');

  let voice = variants[0];
  if (description) {
    const picker = add(el, 'fieldset');
    add(picker, 'legend', 'Model');
    const segments = add(picker, 'div', undefined, 'segmented');
    for (const item of variants) {
      const option = add(segments, 'label', undefined, 'segment');
      const input = add(option, 'input');
      Object.assign(input, { type: 'radio', name: `model-${name}`, value: item.id, checked: item === voice });
      add(option, 'span', models[modelOf(item)]);
      input.addEventListener('change', () => {
        voice = item;
        refresh();
      });
    }
  } else add(el, 'p', models[modelOf(voice)], 'muted');

  const slot = add(el, 'div', undefined, 'tone-slot');
  const toneField = add(slot, 'label', 'Ton');
  const select = add(toneField, 'select');
  const note = add(slot, 'div');
  add(note, 'p', 'Ton');
  add(note, 'p', NO_TONE, 'muted tone-note');
  const player = createPlayer(el, () => {
    const style = select.disabled ? '' : select.value;
    const url = style ? voice.styleSamples?.find((clip) => clip.style === style)?.audio : voice.audio;
    if (url) player.load(url);
    else if (!pagesSpeech) player.load((signal) => synthesize(voice, style, sampleText, signal));
    else player.load(() => { throw new Error('Hazır kayıt bulunamadı.'); });
  });

  const link = add(el, 'a', 'Kendi metninizle deneyin', 'card-link');
  link.href = '#canli';
  link.addEventListener('click', () => {
    selectForForm(voice, select.disabled ? '' : select.value);
  });

  const technical = add(el, 'details', undefined, 'technical');
  add(technical, 'summary', 'Teknik ad');
  const technicalBody = add(technical, 'div', undefined, 'technical-body');
  const id = add(technicalBody, 'code');
  const copy = add(technicalBody, 'button', 'Kopyala', 'text-button');
  copy.type = 'button';
  const copyStatus = add(technicalBody, 'span');
  copyStatus.setAttribute('role', 'status');
  copy.addEventListener('click', async () => {
    const currentId = voice.id;
    try {
      await navigator.clipboard.writeText(currentId);
      if (voice.id === currentId) {
        copyStatus.classList.remove('error');
        copyStatus.textContent = 'Kopyalandı.';
      }
    } catch {
      if (voice.id === currentId) {
        copyStatus.classList.add('error');
        copyStatus.textContent = 'Kopyalanamadı. Teknik adı seçip kopyalayabilirsiniz.';
      }
    }
  });

  function refresh() {
    const supported = setTones(select, voice, select.value);
    toneField.hidden = !supported;
    note.hidden = supported;
    id.textContent = voice.id;
    copyStatus.textContent = '';
    player.reset(playerLabel(voice, select.value));
  }

  select.addEventListener('change', () => player.reset(playerLabel(voice, select.value)));
  refresh();
  return { el, player };
}

function filter() {
  const query = searchable(search.value.trim());
  const model = category.value;
  const language = localeFilter.value;
  const matches = extraVoices.filter((v) => (!model || (model === 'mai' ? modelOf(v).startsWith('MAI-Voice') : modelOf(v) === model))
    && (!language || v.native === (language === 'primary'))
    && searchable(`${visibleName(v)} ${v.id}`).includes(query));
  const pages = Math.ceil(matches.length / PAGE_SIZE);
  page = Math.max(0, Math.min(page, pages - 1));
  const offset = page * PAGE_SIZE;
  for (const player of extraPlayers) player.destroy();
  const cards = matches.slice(offset, offset + PAGE_SIZE).map((v) => card(visibleName(v), [v]));
  extraPlayers = cards.map(({ player }) => player);
  byId('voice-list').replaceChildren(...cards.map(({ el }) => el));
  byId('pager').hidden = pages <= 1;
  byId('prev-page').setAttribute('aria-disabled', String(page === 0));
  byId('next-page').setAttribute('aria-disabled', String(page + 1 >= pages));
  byId('catalog-status').textContent = !matches.length ? 'Bu filtrelere uyan ses yok.'
    : `${matches.length} ses${pages > 1 ? ` · ${offset + 1}–${Math.min(offset + PAGE_SIZE, matches.length)} gösteriliyor` : ''}`;
}

function changePage(button, delta) {
  if (button.getAttribute('aria-disabled') === 'true') return;
  page += delta;
  filter();
}

const selectedVoice = () => groups.get(voiceSelect.value)?.find((v) => v.id === modelSelect.value);
const submit = byId('submit');
const result = byId('result');
const livePlayer = createPlayer(result, runLive, (state) => {
  submit.setAttribute('aria-disabled', String(state === 'loading'));
});

function updateFormTones(tone = '') {
  const voice = selectedVoice();
  const supported = setTones(toneSelect, voice, tone);
  byId('style-note').textContent = supported ? '' : NO_TONE;
  result.hidden = true;
  livePlayer.reset(voice ? playerLabel(voice, toneSelect.value) : '');
}

function updateFormModels(id) {
  const variants = groups.get(voiceSelect.value) || [];
  modelSelect.replaceChildren(...variants.map((v) => new Option(models[modelOf(v)], v.id)));
  if (variants.some((v) => v.id === id)) modelSelect.value = id;
}

function selectForForm(voice, tone) {
  voiceSelect.value = featuredName(voice) || voice.id;
  updateFormModels(voice.id);
  updateFormTones(tone);
}

function runLive() {
  const form = byId('live-form');
  const voice = selectedVoice();
  if (!liveAvailable || (pagesSpeech && !pagesSpeech.isConfigured()) || !voice
    || submit.getAttribute('aria-disabled') === 'true' || !form.reportValidity()) return;
  const style = toneSelect.disabled ? '' : toneSelect.value;
  const value = text.value;
  result.hidden = false;
  livePlayer.reset(playerLabel(voice, style));
  livePlayer.load((signal) => synthesize(voice, style, value, signal));
}

function count() {
  byId('text-count').textContent = `${text.value.length} / ${text.maxLength} karakter`;
}

function updateLiveAvailability() {
  liveAvailable = Boolean(catalogAllowsLive && groups.size && (!pagesSpeech || pagesSpeech.isConfigured()));
  byId('live-fields').disabled = !liveAvailable;
  byId('live-status').textContent = liveAvailable ? '' : pagesSpeech && catalogAllowsLive
    ? 'Canlı seslendirme için kendi Azure Speech anahtarınızı ve kaynak bölgenizi girin.'
    : 'Canlı seslendirme şu anda kullanılamıyor.';
}

async function load() {
  const featuredStatus = byId('featured-status');
  try {
    const response = await fetch(pagesSpeech ? './catalog.json' : '/api/catalog');
    if (!response.ok) throw new Error(`Katalog isteği başarısız (${response.status}).`);
    const data = await response.json();
    if (typeof data.text !== 'string' || !Array.isArray(data.voices)) throw new Error('Katalog biçimi geçersiz.');
    sampleText = data.text;
    highlightSample(sampleText);
    const order = Object.keys(models);
    const sorted = data.voices.sort((a, b) => Number(b.native) - Number(a.native)
      || order.indexOf(modelOf(a)) - order.indexOf(modelOf(b))
      || visibleName(a).localeCompare(visibleName(b), 'tr'));
    for (const [name, description] of featured) {
      const variants = sorted.filter((v) => featuredName(v) === name);
      if (!variants.length) continue;
      groups.set(name, variants);
      byId('featured-voices').append(card(name, variants, description).el);
      voiceSelect.append(new Option(name, name));
    }
    extraVoices = sorted.filter((v) => !featuredName(v));
    for (const voice of extraVoices) {
      groups.set(voice.id, [voice]);
      voiceSelect.append(new Option(`${visibleName(voice)} · ${models[modelOf(voice)]} · ${voice.locale}`, voice.id));
    }
    featuredStatus.textContent = [...featured.keys()].every((name) => groups.has(name))
      ? '' : 'Bazı öne çıkan sesler şu anda kullanılamıyor.';
    search.disabled = category.disabled = localeFilter.disabled = !extraVoices.length;
    if (other.open) filter();
    text.maxLength = Math.min(500, data.maxChars || 500);
    text.value = sampleText.slice(0, text.maxLength);
    count();
    updateFormModels();
    updateFormTones();
    catalogAllowsLive = Boolean(data.live);
    updateLiveAvailability();
  } catch (err) {
    console.error(err);
    byId('sample').textContent = 'Örnek metin yüklenemedi.';
    featuredStatus.textContent = 'Katalog yüklenemedi. Lütfen sayfayı yenileyin.';
    byId('catalog-status').textContent = featuredStatus.textContent;
    byId('live-status').textContent = 'Canlı seslendirme şu anda kullanılamıyor.';
    for (const id of ['sample', 'featured-status', 'catalog-status', 'live-status']) byId(id).classList.add('error');
  } finally {
    byId('sample').removeAttribute('aria-busy');
  }
}

for (const [el, event] of [[search, 'input'], [category, 'change'], [localeFilter, 'change']]) {
  el.addEventListener(event, () => { page = 0; filter(); });
}
other.addEventListener('toggle', () => {
  if (other.open && !search.disabled) filter();
  if (!other.open) for (const player of extraPlayers) player.pause();
});
byId('prev-page').addEventListener('click', (event) => changePage(event.currentTarget, -1));
byId('next-page').addEventListener('click', (event) => changePage(event.currentTarget, 1));
voiceSelect.addEventListener('change', () => { updateFormModels(); updateFormTones(); });
modelSelect.addEventListener('change', () => updateFormTones(toneSelect.value));
toneSelect.addEventListener('change', () => updateFormTones(toneSelect.value));
byId('reset-text').addEventListener('click', () => {
  text.value = sampleText.slice(0, text.maxLength);
  count();
  text.focus();
});
text.addEventListener('input', count);
byId('live-form').addEventListener('submit', (event) => { event.preventDefault(); runLive(); });
if (pagesSpeech) {
  const fields = byId('speech-credentials');
  fields.hidden = false;
  fields.disabled = false;
  fields.addEventListener('input', () => {
    cache.clear();
    livePlayer.reset();
    result.hidden = true;
    updateLiveAvailability();
  });
  window.addEventListener('pagehide', () => {
    byId('speech-key').value = '';
    cache.clear();
    livePlayer.reset();
    result.hidden = true;
    updateLiveAvailability();
  });
}
load();
