'use strict';

(() => {
  function credentials() {
    const key = document.getElementById('speech-key').value.trim();
    const region = document.getElementById('speech-region').value.trim().toLowerCase();
    if (!/^[\x21-\x7e]{16,256}$/.test(key) || !/^[a-z][a-z0-9]{1,39}$/.test(region)) return null;
    return { key, region };
  }

  function escapeXml(value) {
    return value.replace(/[<>&'"]/g, (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[ch]);
  }

  function ssml(voice, style, text, useLangTag) {
    const content = escapeXml(text);
    let body = useLangTag ? `<lang xml:lang="tr-TR">${content}</lang>` : content;
    if (style) body = `<mstts:express-as style="${escapeXml(style)}">${body}</mstts:express-as>`;
    return '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" '
      + 'xmlns:mstts="http://www.w3.org/2001/mstts" xml:lang="tr-TR">'
      + `<voice name="${escapeXml(voice)}">${body}</voice></speak>`;
  }

  async function synthesize(voice, style, text, signal) {
    const config = credentials();
    if (!config) throw new Error('Azure Speech bağlantısı gerekli.');
    const value = text.trim();
    if (!value || value.length > 500 || (style && !voice.styles.includes(style))) {
      throw new Error('Metin veya ton seçimi geçersiz.');
    }
    const endpoint = `https://${config.region}.tts.speech.microsoft.com/cognitiveservices/v1`;
    const request = (useLangTag) => fetch(endpoint, {
      method: 'POST',
      headers: {
        'Ocp-Apim-Subscription-Key': config.key,
        'Content-Type': 'application/ssml+xml',
        'X-Microsoft-OutputFormat': 'audio-24khz-96kbitrate-mono-mp3',
      },
      body: ssml(voice.id, style, value, useLangTag),
      signal: AbortSignal.any([signal, AbortSignal.timeout(90000)]),
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    });
    const native = voice.native ?? voice.category === 'native';
    let response = await request(!native);
    if (response.status === 400 && !native) response = await request(false);
    if (response.status === 401 || response.status === 403) {
      const error = new Error('Azure Speech erişime izin vermedi.');
      error.name = 'SpeechCredentialError';
      throw error;
    }
    return response;
  }

  window.SesVitriniSpeech = Object.freeze({ isConfigured: () => Boolean(credentials()), synthesize });
})();
