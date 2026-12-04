// The in-page affordances: a grabber over playing video and the file info panel
// that answers a capture. A click on a link that is itself a file (an archive,
// installer, document or stream, or any link marked `download`) is taken by
// Sucr from the click itself, so the browser never starts a download of its own
// and its Save dialog never stands between the click and the file. Held Alt
// means the browser keeps the file; Ctrl + click on an archive link forces a
// take even on a stood-down site. Nothing is read from the page; each
// affordance carries one URL and one referer, both of which the page already
// knows.
(() => {
  if (window.__sucrChip) return;
  window.__sucrChip = true;

  const api = typeof browser !== 'undefined' ? browser : chrome;

  // This page's address for panel delivery. Zen's MV3 background receives no
  // sender.tab and tabs.query({}) comes back empty, so the panel cannot be
  // addressed by tab id there; the port stays open for the page's lifetime and
  // the background sends this capture's panel notes over it instead.
  const sid = Math.random().toString(36).slice(2) + Date.now().toString(36);
  let pagePort = null;
  try { pagePort = api.runtime.connect({ name: 'page:' + sid }); } catch { /* no port: tab-addressed panels still work */ }
  // A download the browser starts on its own (an attachment navigation with no
  // click in it) carries this page as its referrer; the background resolves the
  // panel sink for such a file through this announcement.
  api.runtime.sendMessage({ op: 'page-open', sid, url: location.href }).catch(() => {});

  // Manifests the background sniffed for this tab (HLS/DASH), href -> true.
  // The grabber lists these; the toast names the file so a page without an
  // open grabber still says what was found. One toast per distinct manifest:
  // a live playlist re-polls the same URL every few seconds, and re-saying
  // it would keep the toast alive forever. The background pushes what it
  // sees after injection; a page whose own document is the manifest is
  // served before this script exists, so it also pulls the tab's ledger.
  const manifests = new Map();
  function rememberManifest(raw) {
    let u;
    try {
      u = new URL(raw);
    } catch {
      return null;
    }
    if (!/\.(m3u8|mpd)$/i.test(u.pathname) || manifests.has(u.href)) return null;
    manifests.set(u.href, true);
    return u;
  }
  const toastManifest = (u) =>
    say(`Sucr detected manifest: ${u.pathname.split('/').filter(Boolean).pop() || u.host}`, null, false);
  api.runtime.onMessage.addListener((msg) => {
    if (!msg || msg.op !== 'manifest-detected') return;
    const u = rememberManifest(msg.url);
    if (u) toastManifest(u);
  });
  api.runtime.sendMessage({ op: 'manifest-list' })
    .then((r) => {
      if (!r || !Array.isArray(r.urls)) return;
      let last = null;
      for (const raw of r.urls) {
        const u = rememberManifest(raw);
        if (u) last = u;
      }
      if (last) toastManifest(last);
    })
    .catch(() => {});

  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none';
  const shadow = host.attachShadow({ mode: 'closed' });

  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    .toast {
      position: fixed;
      display: none;
      align-items: center;
      gap: 6px;
      height: 26px;
      padding: 0 9px;
      border: 1px solid rgba(0, 0, 0, 0.18);
      border-radius: 6px;
      font: 600 12px/1 "Segoe UI", system-ui, -apple-system, sans-serif;
      white-space: nowrap;
      box-shadow: 0 2px 6px rgba(0, 0, 0, 0.28);
      opacity: 0;
      transition: opacity 120ms cubic-bezier(0.2, 0, 0, 1), background 80ms linear;
    }
    .toast {
      background: #202124;
      color: #FFFFFF;
      font-weight: 500;
      max-width: 280px;
      overflow: hidden;
      text-overflow: ellipsis;
      pointer-events: none;
    }
    [data-shown] { display: inline-flex; }
    [data-in] { opacity: 1; }
    .toast[data-bad] { background: #A31515; }
    .vbtn {
      position: fixed;
      display: none;
      align-items: center;
      gap: 6px;
      height: 28px;
      padding: 0 10px;
      border: 1px solid rgba(0, 0, 0, 0.18);
      border-radius: 6px;
      background: #1A73E8;
      color: #FFFFFF;
      font: 600 12px/1 "Segoe UI", system-ui, -apple-system, sans-serif;
      white-space: nowrap;
      cursor: pointer;
      user-select: none;
      box-shadow: 0 2px 6px rgba(0, 0, 0, 0.28);
      pointer-events: auto;
    }
    .vbtn[data-shown] { display: inline-flex; }
    .vbtn:hover { background: #1765CC; }
    .vbtn svg { width: 12px; height: 12px; flex: none; }
    .vlist {
      position: fixed;
      display: none;
      flex-direction: column;
      width: 340px;
      max-height: min(72vh, 560px);
      border: 1px solid rgba(0, 0, 0, 0.18);
      border-radius: 8px;
      background: #FFFFFF;
      color: #202124;
      font: 400 12px/1.4 "Segoe UI", system-ui, -apple-system, sans-serif;
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.28);
      pointer-events: auto;
      overflow: hidden;
    }
    .vlist[data-shown] { display: flex; }
    .vlist[data-dark] { background: #202124; color: #E8EAED; border-color: rgba(255, 255, 255, 0.18); }
    .v-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 10px;
      border-bottom: 1px solid rgba(0, 0, 0, 0.1);
      font-weight: 600;
    }
    .vlist[data-dark] .v-head { border-bottom-color: rgba(255, 255, 255, 0.12); }
    .v-x {
      width: 20px;
      height: 20px;
      padding: 0;
      border: none;
      border-radius: 4px;
      background: transparent;
      color: inherit;
      font: 600 13px/1 "Segoe UI", system-ui, sans-serif;
      cursor: pointer;
    }
    .v-x:hover { background: rgba(0, 0, 0, 0.08); }
    .vlist[data-dark] .v-x:hover { background: rgba(255, 255, 255, 0.12); }
    .v-rows { overflow-y: auto; }
    .v-row {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 8px 10px;
    }
    .v-row + .v-row { border-top: 1px solid rgba(0, 0, 0, 0.06); }
    .vlist[data-dark] .v-row + .v-row { border-top-color: rgba(255, 255, 255, 0.08); }
    .v-langs {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px;
      padding: 6px 10px;
      border-bottom: 1px solid rgba(0, 0, 0, 0.1);
    }
    .vlist[data-dark] .v-langs { border-bottom-color: rgba(255, 255, 255, 0.12); }
    .v-lang-label {
      margin-right: 2px;
      color: #5F6368;
      font-weight: 600;
    }
    .vlist[data-dark] .v-lang-label { color: #9AA0A6; }
    .v-lang {
      height: 20px;
      padding: 0 7px;
      border: 1px solid rgba(0, 0, 0, 0.2);
      border-radius: 10px;
      background: transparent;
      color: inherit;
      font: 400 11px/1 "Segoe UI", system-ui, sans-serif;
      cursor: pointer;
    }
    .v-lang:hover { background: rgba(0, 0, 0, 0.06); }
    .vlist[data-dark] .v-lang:hover { background: rgba(255, 255, 255, 0.1); }
    .v-lang[data-on] {
      border-color: #1A73E8;
      background: #E8F0FE;
      color: #1765CC;
      font-weight: 600;
    }
    .vlist[data-dark] .v-lang[data-on] { background: rgba(26, 115, 232, 0.24); color: #8AB4F8; }
    .v-lang:focus-visible { outline: 2px solid #1A73E8; outline-offset: 1px; }
    .v-text { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .v-name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .v-meta { color: #5F6368; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .vlist[data-dark] .v-meta { color: #9AA0A6; }
    .v-take {
      flex: none;
      height: 24px;
      padding: 0 10px;
      border: none;
      border-radius: 6px;
      background: #1A73E8;
      color: #FFFFFF;
      font: 600 12px/1 "Segoe UI", system-ui, sans-serif;
      cursor: pointer;
    }
    .v-take:hover { background: #1765CC; }
    .v-take:disabled { opacity: 0.6; cursor: default; }
    .v-watch { background: #2f7d4f; }
    .v-watch:hover { background: #266a44; }
    .v-watch:disabled { opacity: 0.8; }
    .v-x:focus-visible, .v-take:focus-visible { outline: 2px solid #1A73E8; outline-offset: 1px; }
    .panel {
      position: fixed;
      right: 16px;
      bottom: 16px;
      display: none;
      flex-direction: column;
      gap: 8px;
      width: 300px;
      padding: 12px;
      border: 1px solid rgba(0, 0, 0, 0.18);
      border-radius: 8px;
      background: #FFFFFF;
      color: #202124;
      font: 400 12px/1.4 "Segoe UI", system-ui, -apple-system, sans-serif;
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.28);
      pointer-events: auto;
    }
    .panel[data-shown] { display: flex; }
    .panel[data-dark] { background: #202124; color: #E8EAED; border-color: rgba(255, 255, 255, 0.18); }
    .p-name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .p-meta { color: #5F6368; }
    .panel[data-dark] .p-meta { color: #9AA0A6; }
    .p-track { height: 4px; border-radius: 2px; background: rgba(0, 0, 0, 0.12); overflow: hidden; }
    .panel[data-dark] .p-track { background: rgba(255, 255, 255, 0.16); }
    .p-bar { height: 100%; width: 0; background: #1A73E8; transition: width 240ms linear; }
    .p-bar[data-ind] { width: 30%; animation: p-slide 1.1s ease-in-out infinite alternate; }
    @keyframes p-slide { from { margin-left: 0; } to { margin-left: 70%; } }
    .p-actions { display: flex; gap: 8px; justify-content: flex-end; }
    .p-btn {
      height: 26px;
      padding: 0 10px;
      border: 1px solid rgba(0, 0, 0, 0.18);
      border-radius: 6px;
      background: transparent;
      color: inherit;
      font: 600 12px/1 "Segoe UI", system-ui, -apple-system, sans-serif;
      cursor: pointer;
    }
    .p-btn:hover { background: rgba(0, 0, 0, 0.06); }
    .panel[data-dark] .p-btn:hover { background: rgba(255, 255, 255, 0.1); }
    .p-btn[data-primary] { background: #1A73E8; border-color: #1A73E8; color: #FFFFFF; }
    .p-btn[data-primary]:hover { background: #1765CC; }
    .panel[data-bad] .p-meta { color: #A31515; }
    .panel[data-dark][data-bad] .p-meta { color: #F28B82; }
    .panel[data-bad] .p-bar { background: #A31515; }
    @media (prefers-reduced-motion: reduce) {
      .toast { transition: none; }
      .p-bar { transition: none; }
      .p-bar[data-ind] { animation: none; width: 100%; }
    }
  `);
  shadow.adoptedStyleSheets = [sheet];

  const DOWN = '<svg viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M6 1v7M3 5.5 6 8.5l3-3M2 10.5h8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.setAttribute('role', 'status');

  // The grabber over playing media: a video panel drawn in-page.
  const vbtn = document.createElement('div');
  vbtn.className = 'vbtn';
  vbtn.setAttribute('role', 'button');
  vbtn.innerHTML = DOWN + '<span>Download this video</span>';

  // The stream list the grabber opens: video/audio candidates only, anchored
  // to the player instead of living in the toolbar popup.
  const vlist = document.createElement('div');
  vlist.className = 'vlist';
  if (matchMedia('(prefers-color-scheme: dark)').matches) vlist.setAttribute('data-dark', '');
  const vHead = document.createElement('div');
  vHead.className = 'v-head';
  const vTitle = document.createElement('span');
  vTitle.textContent = 'Download this video';
  const vX = document.createElement('button');
  vX.className = 'v-x';
  vX.type = 'button';
  vX.setAttribute('aria-label', 'Close');
  vX.textContent = '\u00d7';
  vHead.append(vTitle, vX);
  const vRows = document.createElement('div');
  vRows.className = 'v-rows';
  vlist.append(vHead, vRows);

  // The file info panel: the verdict and live progress of one capture.
  const panel = document.createElement('div');
  panel.className = 'panel';
  panel.setAttribute('role', 'status');
  if (matchMedia('(prefers-color-scheme: dark)').matches) panel.setAttribute('data-dark', '');
  const pName = document.createElement('div');
  pName.className = 'p-name';
  const pMeta = document.createElement('div');
  pMeta.className = 'p-meta';
  const pTrack = document.createElement('div');
  pTrack.className = 'p-track';
  const pBar = document.createElement('div');
  pBar.className = 'p-bar';
  pTrack.appendChild(pBar);
  const pActions = document.createElement('div');
  pActions.className = 'p-actions';
  const pOpen = document.createElement('button');
  pOpen.className = 'p-btn';
  pOpen.type = 'button';
  pOpen.setAttribute('data-primary', '');
  pOpen.textContent = 'Open Sucr';
  const pClose = document.createElement('button');
  pClose.className = 'p-btn';
  pClose.type = 'button';
  pClose.textContent = 'Dismiss';
  pActions.append(pOpen, pClose);
  panel.append(pName, pMeta, pTrack, pActions);

  shadow.append(toast, vbtn, vlist, panel);

  let sayTimer = 0;
  let sayAnchor = null;
  let enabled = true;
  let enabledGlobal = true;
  let siteEnabled = true;
  let vEl = null;
  let panelTimer = 0;

  function applyStored(v) {
    const sites = v && v.sites && typeof v.sites === 'object' ? v.sites : {};
    enabledGlobal = (!v || v.enabled !== false);
    siteEnabled = sites[location.host] !== false;
    enabled = enabledGlobal && siteEnabled;
    if (!enabled) { hideVideo(); hidePanel(false); }
  }
  api.storage.local.get(['enabled', 'sites']).then(applyStored, () => {});
  api.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.enabled || changes.sites) {
      api.storage.local.get(['enabled', 'sites']).then(applyStored, () => {});
    }
  });

  function absolute(raw) {
    try {
      const u = new URL(raw, location.href);
      return /^https?:$/.test(u.protocol) ? u.href : null;
    } catch {
      return null;
    }
  }

  function place(rect, node) {
    if (!rect.width && !rect.height) return false;
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    if (rect.bottom < 0 || rect.top > vh) return false;
    node.setAttribute('data-shown', '');
    const w = node.offsetWidth;
    const h = node.offsetHeight;
    node.style.left = Math.min(Math.max(8, rect.left), Math.max(8, vw - w - 8)) + 'px';
    const below = rect.bottom + 6;
    node.style.top = (below + h > vh - 8 ? Math.max(8, rect.top - h - 6) : below) + 'px';
    return true;
  }

  addEventListener('scroll', () => { placeVideo(); }, { capture: true, passive: true });
  addEventListener('blur', () => {
    api.runtime.sendMessage({ op: 'keys', alt: false }).catch(() => {});
    // Losing focus is not the video ending: hide the button but keep tracking
    // the element, so refocusing the tab brings the grabber back.
    vbtn.removeAttribute('data-shown');
    hideVideoList();
    vRect = null;
  });
  addEventListener('focus', () => { placeVideo(); });

  // Alt is the prevent key: the background keeps the live key state
  // and a held Alt leaves the download to the browser.
  addEventListener('keydown', (e) => {
    if (e.key === 'Alt' && !e.repeat) api.runtime.sendMessage({ op: 'keys', alt: true }).catch(() => {});
  }, true);
  addEventListener('keyup', (e) => {
    if (e.key === 'Alt') api.runtime.sendMessage({ op: 'keys', alt: false }).catch(() => {});
  }, true);

  // A link that is itself a file hands its click to Sucr before the browser
  // starts its own download. The click is the last moment earlier than the
  // browser's machinery: once the browser begins a download, the Save dialog
  // (on a browser that asks where to save) sits between the click and the
  // download event the add-on listens for, so the file only reached Sucr after
  // the user answered it. Taking the href here means the browser never starts
  // a download at all — the same one-hop route the video grabber uses.
  // Alt keeps its meaning: held Alt means the browser keeps the file. Modified
  // clicks (new tab, save link) keep the browser's own behaviour, and so does
  // a site stood down in the add-on: nothing is swallowed where Sucr would not
  // take the file anyway.
  const ARCHIVE_EXT = /\.(iso|img|zip|rar|7z|tar|gz|xz|zst|bz2|bz|tgz|tbz2|txz|cab)$/i;
  // Formats a click is meant to download rather than render. Pages, images and
  // PDFs stay with the browser unless the link itself says `download`.
  const FILE_EXT = /\.(iso|img|zip|rar|7z|tar|gz|xz|zst|bz2|bz|tgz|tbz2|txz|cab|exe|msi|msix|apk|dmg|pkg|deb|rpm|appimage|docx?|xlsx?|pptx?|odt|ods|odp|rtf|epub|mobi|azw3|cbz|cbr|mp4|m4v|webm|mkv|mov|avi|mpg|mpeg|flv|wmv|m4a|mp3|opus|ogg|oga|flac|wav|aac|srt|vtt|ass|nfo)$/i;
  function archiveHref(href) {
    try {
      return ARCHIVE_EXT.test(new URL(href).pathname);
    } catch {
      return false;
    }
  }
  function fileHref(href) {
    try {
      return FILE_EXT.test(new URL(href).pathname);
    } catch {
      return false;
    }
  }

  addEventListener('click', (e) => {
    if (!enabled && !enabledGlobal) return;
    const link = e.target && e.target.closest && e.target.closest('a[href]');
    if (!link) return;
    const href = absolute(link.getAttribute('href'));
    if (!href) return; // in-page anchors, blob:, data: — nothing Sucr can fetch
    // The force key answers to the global toggle only, not the per-site
    // stand-down, because the click itself is the user's override.
    if (e.button === 0 && e.ctrlKey && !e.altKey && archiveHref(href)) {
      e.preventDefault();
      e.stopPropagation();
      take(href, link, undefined, true);
      return;
    }
    if (enabled && e.button === 0 && !e.altKey && !e.shiftKey && !e.metaKey && !e.ctrlKey &&
        (link.hasAttribute('download') || fileHref(href))) {
      e.preventDefault();
      e.stopImmediatePropagation();
      const named = (link.getAttribute('download') || '').trim();
      take(href, link, named || nameOf(href));
      return;
    }
    // Anything left keeps the browser's behaviour; the message only attributes
    // the click, so a download the browser still starts lands in this tab.
    api.runtime.sendMessage({ op: 'page-click', url: href, alt: !!e.altKey, sid }).catch(() => {});
  }, true);

  // A message to a just-slept service worker can be rejected before it is
  // delivered ("Receiving end does not exist"), which used to swallow a click
  // silently. Retry exactly that case once; a closed port means the message did
  // reach the worker and a retry would take the same file twice.
  async function ask(msg) {
    msg.sid = sid;
    try {
      return await api.runtime.sendMessage(msg);
    } catch (e) {
      const text = String((e && e.message) || e);
      if (!/Receiving end does not exist/i.test(text)) return null;
      await new Promise((r) => setTimeout(r, 500));
      try {
        return await api.runtime.sendMessage(msg);
      } catch {
        return null;
      }
    }
  }

  async function take(u, el, fname, force) {
    if (!u || (!enabled && !force)) return;
    const anchor = el;
    sayAnchor = anchor;
    const out = await ask({ op: 'take', url: u, filename: fname || nameOf(u), referer: location.href, ua: navigator.userAgent, force: !!force });
    const ok = !!(out && out.ok);
    const code = out && out.body && out.body.code;
    // A yes opens the file info panel in this tab; only a refusal needs a toast.
    if (!ok) {
      say(
        code === 'not-running' ? 'Sucr is not running'
          : code === 'site-off' ? 'Sucr is standing down on this site'
          : 'Sucr did not take it',
        anchor,
        true,
      );
    }
  }

  // A high-res YouTube stream is DASH: the picture and the sound arrive as two
  // separate adaptive rows. Sucr's muxers join a picture with a sound into one
  // playable file, so a video-only row is paired with a sound row of its own
  // container — MP4 (H.264/AV1) with an m4a sound, WebM (VP9) with a WebM sound
  // — because a container copy cannot cross families. On a video with
  // multi-language audio the same itags repeat once per track, so the pair is
  // chosen by TRACK first: the one the language chips selected, or the track
  // flagged default (the one the page plays). Picking by bitrate alone is how
  // a dub ended up in a download that should have carried the original.
  function pairAudio(c, cands, trackId) {
    if (!c.isVideo || c.muxed) return null;
    const family = c.ext === 'mp4' ? ['mp4', 'm4a'] : c.ext === 'webm' ? ['webm'] : null;
    if (!family) return null;
    const tid = (x) => (x.track && x.track.id) || '';
    const pool = cands.filter((x) => !x.isVideo && family.includes(x.ext));
    if (trackId) return pool.find((x) => tid(x) === trackId) || null;
    return pool.find((x) => x.track && x.track.def) || pool.find((x) => !x.track) || pool[0] || null;
  }

  // A merged file is named after the title; when the sound is not the video's
  // default language the track name rides along, so two takes of one video in
  // two languages cannot land on the same name (the engine would rename the
  // second, but the file itself should say which language it holds).
  function withLanguage(name, lang) {
    if (!lang) return name;
    return name.replace(/(\.[^.]+)$/, ` - ${lang}$1`);
  }

  // One Take is one download: the sound's link rides along with the picture's
  // and Sucr fetches both under the row it opens, so the library never shows
  // the two streams as separate entries. A ladder row is named
  // `<title>-<tier>-<codec>-<itag>.<ext>`; the joined file keeps the title.
  function mergedName(video) {
    return video.filename.replace(/-[^-]+-[a-z0-9]+-\d+(?=\.[^.]+$)/i, '');
  }

  async function takeMerged(video, audio, anchor, lang) {
    if (!enabled) return;
    sayAnchor = anchor;
    const out = await ask({
        op: 'take',
        url: video.url,
        filename: withLanguage(mergedName(video), lang),
        audioUrl: audio.url,
        referer: location.href,
        ua: navigator.userAgent,
      });
    // A yes opens the file info panel on the row that is doing both streams;
    // only a refusal that never reached the panel needs a toast.
    if (!(out && out.ok)) {
      const code = out && out.body && out.body.code;
      say(
        code === 'not-running' ? 'Sucr is not running'
          : code === 'site-off' ? 'Sucr is standing down on this site'
          : 'Sucr did not take it',
        anchor,
        true,
      );
    }
  }

  function nameOf(u) {
    try {
      const path = new URL(u).pathname;
      const last = path.split('/').filter(Boolean).pop() || '';
      return decodeURIComponent(last);
    } catch {
      return '';
    }
  }

  function say(text, el, bad) {
    clearTimeout(sayTimer);
    toast.textContent = text;
    toast.toggleAttribute('data-bad', !!bad);
    const live = el && el.isConnected ? el : sayAnchor && sayAnchor.isConnected ? sayAnchor : null;
    const rect = live ? live.getBoundingClientRect() : null;
    if (!rect || !place(rect, toast)) {
      // A verdict that arrives after the pointer left still gets a place:
      // the foot of the viewport, where nothing else of ours lives.
      const vh = document.documentElement.clientHeight;
      place({ width: 1, height: 1, left: document.documentElement.clientWidth / 2, top: vh - 72, bottom: vh - 72 }, toast);
    }
    requestAnimationFrame(() => toast.setAttribute('data-in', ''));
    sayTimer = setTimeout(() => {
      toast.removeAttribute('data-in');
      setTimeout(() => toast.removeAttribute('data-shown'), 140);
    }, 1800);
  }

  // --- the grabber over playing media ---------------------------------------
  // The download affordance floats over the playing video, not in the
  // toolbar. The button anchors to the player; the stream list it opens
  // carries video/audio candidates only.

  // Media-only evidence: a file extension that reads as video/audio on the
  // URL's path (never in a query value), or a videoplayback stream carrying
  // its mime in the query. Fetches, scripts and tracking pixels never qualify.
  const MEDIA_EXT = /\.(mp4|m4v|webm|mkv|mov|avi|mpg|mpeg|flv|wmv|m4a|mp3|opus|ogg|oga|flac|wav|aac)$/i;

  function streamMime(u) {
    try {
      const url = new URL(u);
      if (!/\/videoplayback$/.test(url.pathname)) return null;
      const mime = url.searchParams.get('mime') || '';
      return /^(video|audio)\//.test(mime) ? mime : null;
    } catch {
      return null;
    }
  }

  function mediaNetUrl(u) {
    if (!u || !/^https?:/i.test(u)) return false;
    if (streamMime(u)) return true;
    try {
      return MEDIA_EXT.test(new URL(u).pathname);
    } catch {
      return false;
    }
  }

  // Blob players (YouTube's MSE) expose no http src on the element; the
  // network log is the evidence. Watch it from injection, and read whatever
  // the resource buffer already holds when the grabber is asked.
  const netMedia = new Map();
  function noteMedia(raw) {
    if (!mediaNetUrl(raw) || netMedia.size >= 60) return;
    let u;
    let key;
    try {
      u = new URL(raw);
      if (streamMime(raw)) {
        // Segments of one stream differ only by range/cpn; keep one URL per
        // itag+mime and let the engine make its own range requests.
        key = 'vp:' + (u.searchParams.get('itag') || '') + ':' + u.searchParams.get('mime');
        u.searchParams.delete('range');
        u.searchParams.delete('cpn');
      } else {
        key = u.href.split('#')[0];
      }
    } catch {
      return;
    }
    if (!netMedia.has(key)) netMedia.set(key, u.href);
  }
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) noteMedia(e.name);
    }).observe({ type: 'resource', buffered: true });
  } catch { /* resource timing unavailable: element srcs still work */ }

  function extOfMime(mime) {
    if (mime === 'video/webm' || mime === 'audio/webm') return 'webm';
    if (mime === 'audio/mp4') return 'm4a';
    if (mime === 'audio/mpeg') return 'mp3';
    return 'mp4';
  }

  function cleanName(s) {
    return String(s).replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  }

  function videoCandidates(el) {
    for (const e of performance.getEntriesByType('resource')) noteMedia(e.name);
    const out = [];
    const seen = new Set();
    const push = (c) => {
      if (!seen.has(c.url)) { seen.add(c.url); out.push(c); }
    };
    const addSrc = (raw, type) => {
      const u = absolute(raw);
      if (!u || !mediaNetUrl(u)) return;
      push({ url: u, filename: nameOf(u), label: type || 'Media file', meta: new URL(u).host });
    };
    // Manifests sniffed for this tab. Taking one hands the manifest URL to
    // Sucr as-is: until the engine parses manifests (Task 292) that saves
    // the playlist file, not a playable video — the label says manifest.
    const mTitle = cleanName(document.title) || 'video';
    for (const u of manifests.keys()) {
      const isHls = /\.m3u8$/i.test(new URL(u).pathname);
      push({
        url: u,
        filename: `${mTitle}.${isHls ? 'm3u8' : 'mpd'}`,
        label: isHls ? 'HLS Manifest · m3u8' : 'DASH Manifest · mpd',
        meta: new URL(u).host,
        isManifest: true,
      });
    }
    if (el) {
      addSrc(el.currentSrc || el.src, el.type || '');
      for (const s of el.querySelectorAll('source')) addSrc(s.src, s.type);
    }
    const title = cleanName(document.title) || 'video';
    for (const u of netMedia.values()) {
      const mime = streamMime(u);
      if (mime) {
        const url = new URL(u);
        const ext = extOfMime(mime);
        const itag = url.searchParams.get('itag');
        const clen = Number(url.searchParams.get('clen'));
        push({
          url: u,
          filename: `${title}.${ext}`,
          label: `${mime.startsWith('video') ? 'Video' : 'Audio'} · ${ext.toUpperCase()}${itag ? ` · ${itag}` : ''}`,
          meta: clen > 0 ? bytes(clen) : url.host,
        });
      } else {
        push({ url: u, filename: nameOf(u), label: 'Media file', meta: new URL(u).host });
      }
    }
    return out.slice(0, 12);
  }

  // YouTube's web player streams over SABR: the videoplayback URLs on the
  // wire carry no per-format query, and the watch page's own player response
  // holds no format URLs. So the ladder is read from the page's own desktop
  // innertube context (the same request the player makes, same origin, same
  // cookies) — it answers status OK with every format the desktop player
  // offers, but only the progressive muxed row carries a `url`; adaptive rows
  // are server-side streaming ids. A second call in the visionOS client fills
  // in the direct URL for each adaptive itag, and it must carry the page's
  // visitorData or Google answers LOGIN_REQUIRED. Both run in the background
  // worker's page-world injection: this script lives in an isolated world and
  // cannot read the page's ytcfg for itself.
  async function playerLadders(id) {
    try {
      return await api.runtime.sendMessage({ op: 'yt-ladders', id });
    } catch {
      return null;
    }
  }

  // The player id for whichever YouTube surface is open: /watch carries it in
  // ?v=, Shorts (and live/embed) put it in the path. Everything downstream —
  // the ladder request, watch enrolment, retry-status — keys on this, and the
  // grabber used to go quiet on Shorts because only /watch was recognised.
  function youtubeVideoId() {
    if (!/(^|\.)youtube\.com$/.test(location.hostname)) return '';
    if (location.pathname === '/watch') {
      return new URL(location.href).searchParams.get('v') || '';
    }
    const m = location.pathname.match(/^\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{11})(?:[/?#]|$)/);
    return m ? m[1] : '';
  }

  // The audio track the chips selected for this video ('' = the default one).
  // The pick is per video: navigating to another video resets it.
  let pickedTrack = '';
  let pickedFor = '';
  // The full ladder behind the open list, so a chip click redraws without
  // another player round-trip: { rows, tracks, sel }.
  let lastList = null;

  const trackIdOf = (f) => (f.track && f.track.id) || '';

  async function youtubeCandidates(id) {
    if (!id) return null;
    const ladders = await playerLadders(id);
    if (!ladders) return null;
    const web = ladders.web || ladders.vision;
    if (!web) return null;
    const title = cleanName(web.title || document.title) || 'video';
    const progressive = new Set((web.formats || []).map((f) => f.itag));
    // A video with multi-language audio repeats every audio itag once per
    // track (dubs included), and each copy carries its own track id and URL.
    // A format's identity is therefore itag + track + variant; keying by itag
    // alone kept whichever track Google listed first — a dub — and the
    // visionOS URL map then pointed that row at yet another track's file,
    // which is how a download came back in the wrong language.
    const keyOf = (f) => `${f.itag}|${trackIdOf(f)}|${f.variant || ''}`;
    const direct = new Map();
    for (const f of [...((ladders.vision && ladders.vision.formats) || []), ...((ladders.vision && ladders.vision.adaptive) || [])]) {
      if (f.url) direct.set(keyOf(f), f.url);
    }
    const all = [...(web.formats || []), ...(web.adaptive || [])]
      .map((f) => ({ ...f, url: f.url || direct.get(keyOf(f)) }))
      .filter((f) => f.url && f.mimeType);
    const seen = new Set();
    const uniq = all.filter((f) => (seen.has(keyOf(f)) ? false : (seen.add(keyOf(f)), true)));
    const isVideo = (f) => /^video\//.test(f.mimeType);
    // A track also ships DRC / voice-boost variants of the same itag; when the
    // untouched variant is offered for that itag the processed ones are noise.
    const plain = new Set();
    for (const f of uniq) if (!f.variant) plain.add(`${f.itag}|${trackIdOf(f)}`);
    const formats = uniq.filter((f) => !f.variant || !plain.has(`${f.itag}|${trackIdOf(f)}`));
    // The audio tracks this video carries, default first. The chips pick which
    // track the audio rows show and which one a merged Take joins.
    const tracks = [];
    for (const f of formats) {
      if (isVideo(f) || !f.track || !f.track.id) continue;
      if (!tracks.some((t) => t.id === f.track.id)) {
        tracks.push({ id: f.track.id, name: f.track.name || f.track.id, def: !!f.track.def });
      }
    }
    tracks.sort((a, b) => (b.def ? 1 : 0) - (a.def ? 1 : 0));
    if (pickedFor !== id) {
      pickedFor = id;
      pickedTrack = '';
    }
    const defTrack = (tracks.find((t) => t.def) || tracks[0] || { id: '' }).id;
    const sel = pickedTrack || defTrack;
    // Every format the player will hand over, one row per itag and track: the
    // ladder is the gift, not a shortlist. Collapsing by quality label hid
    // whole codecs — at a given height the player offers H.264, VP9 and AV1 at
    // different sizes, and a muxed row must not swallow the same tier's
    // video-only rows.
    const codecOf = (f) => {
      const c = ((f.mimeType.match(/codecs="([^"]+)"/) || [])[1] || '').split(',')[0].trim();
      if (/^avc1/.test(c)) return 'H.264';
      if (/^vp0?9/.test(c)) return 'VP9';
      if (/^av01/.test(c)) return 'AV1';
      if (/^mp4a\.40\.5/.test(c)) return 'HE-AAC';
      if (/^mp4a/.test(c)) return 'AAC';
      if (/^opus/.test(c)) return 'Opus';
      if (/^ec-3/.test(c)) return 'E-AC-3';
      if (/^ac-3/.test(c)) return 'AC-3';
      return c || '?';
    };
    const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
    const videos = formats.filter(isVideo).sort((a, b) => (b.height || 0) - (a.height || 0) || (b.fps || 0) - (a.fps || 0) || (b.bitrate || 0) - (a.bitrate || 0));
    // Every audio format of every track; renderList narrows the list to the
    // track the chips have selected.
    const audios = formats.filter((f) => !isVideo(f)).sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
    const rows = [...videos, ...audios].map((f) => {
      const mime = f.mimeType.split(';')[0].trim();
      const ext = extOfMime(mime);
      const clen = Number(f.contentLength) || 0;
      const vid = isVideo(f);
      const muxed = progressive.has(f.itag);
      const codec = codecOf(f);
      const lang = (f.track && f.track.name) || '';
      // qualityLabel already carries the frame rate ("2160p60"); only a row
      // without one needs the fps appended by hand.
      const fps = Number(f.fps) || 0;
      const tier = vid
        ? f.qualityLabel || (f.height ? f.height + 'p' + (fps > 30 ? fps : '') : f.quality || '')
        : '';
      const kbps = f.bitrate ? Math.round(f.bitrate / 1000) + ' kbps' : (f.quality || '');
      const label = vid
        ? `Video · ${ext.toUpperCase()} · ${tier} · ${codec}${muxed ? ' · muxed' : ''}`
        : `Audio · ${ext.toUpperCase()} · ${codec}${lang ? ' · ' + lang : ''} · ${kbps}`;
      // One distinct name per itag and track, or two codecs at the same height
      // (or two languages at the same itag) collide on disk and the second job
      // appears to overwrite the first.
      const stem = vid
        ? `${title}-${tier}-${slug(codec)}-${f.itag}`
        : `${title}-audio${lang ? '-' + slug(lang) : ''}-${slug(codec)}-${f.itag}`;
      // The label already says Video/Audio and marks a muxed row, so the meta
      // carries only what the label cannot: size, itag, and (below) protection.
      // A 340px panel leaves 206px for this line; anything longer clips the one
      // warning that matters.
      const meta = clen > 0 ? `${bytes(clen)} · itag ${f.itag}` : `itag ${f.itag}`;
      return { url: f.url, filename: `${stem}.${ext}`, label, meta, clen, muxed, ext, itag: f.itag, height: f.height || 0, isVideo: vid, track: f.track || null };
    });
    // Show the whole ladder, but mark the formats Google protects. Google
    // guards the adaptive tiers per video with a Proof-of-Origin token: on a
    // gated id the URL answers 206 only for the first ~12-16 MiB "free window"
    // and 403s every range past it, while the progressive muxed row serves the
    // whole file. Sucr's engine fetches in 8 MiB blocks with no cookies and no
    // BotGuard attestation, so a protected row reads the free chunk, the next
    // block 403s, and the row lands at ~2% as `block-failed`. The user asked to
    // see every format up to the video's top quality, so the list is NOT pruned
    // — instead each row is probed when the list opens (offset 0 and, past the
    // free window, near the end) and a row that returns a definite non-206 is
    // labelled protected, so its cost is visible before Take rather than a
    // silent failure. Probing happens in probeRows so switching audio language
    // probes only the rows that became visible.
    // `muxed`, `ext`, `isVideo` and `track` stay on the row so a video-only
    // Take can pair with the right track's sound and hand both to the muxer.
    return {
      rows: rows.map(({ clen, ...c }) => c),
      tracks: tracks.length > 1 ? tracks : [],
      sel,
    };
  }

  let vRect = null;

  // Protected formats the background is re-probing to catch an open window.
  // Keyed `${videoId}:${itag}`, seeded from the worker on each list open so a
  // reopened page still shows which rows are already being watched.
  const watching = new Set();

  function hideVideoList() {
    vlist.removeAttribute('data-shown');
    vRows.textContent = '';
  }

  function hideVideo() {
    vEl = null;
    vRect = null;
    vbtn.removeAttribute('data-shown');
    hideVideoList();
  }

  function showVideo(el) {
    if (!enabled || !el || !(el instanceof HTMLMediaElement)) return;
    vEl = el;
    // Do not reveal the grabber until the video has actually started rendering.
    // A `playing` event can fire during the first buffering stall with the
    // clock still at zero, which read as the button appearing before the video
    // loaded. A later timeupdate reveals it once frames are on screen.
    if (!vbtn.hasAttribute('data-shown') &&
        !(el.readyState >= 2 && !el.paused && el.currentTime > 0)) {
      vRect = null;
      return;
    }
    placeVideo();
  }

  // Position the grabber over the tracked video, or hide it if the video has
  // scrolled out of view. This never clears vEl: scrolling back, or refocusing
  // the tab, brings the grabber again. A detached or replaced player reads as a
  // zero rect and the button goes away on its own; only disabling the extension
  // (hideVideo) lets go of the element.
  function placeVideo() {
    if (!vEl || !enabled) return;
    const r = vEl.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    // Tiny (audio-only) players, detached elements, and a video scrolled past
    // the viewport have nowhere to anchor the button.
    if (r.width < 64 || r.height < 40 || r.bottom <= 0 || r.top >= vh) {
      vbtn.removeAttribute('data-shown');
      hideVideoList();
      vRect = null;
      return;
    }
    vRect = r;
    vbtn.setAttribute('data-shown', '');
    const w = vbtn.offsetWidth;
    vbtn.style.left = Math.min(Math.max(8, r.right - w - 8), Math.max(8, vw - w - 8)) + 'px';
    vbtn.style.top = Math.max(8, r.top + 8) + 'px';
  }

  // Google's free window: past ~12 MiB, a protected adaptive URL 403s.
  const wall = 12582912;
  // Probe each row once (offset 0 and, past the free window, near the end) so
  // a row that answers a definite non-206 is labelled protected before Take.
  // A 0 (googlevideo unreachable from the worker) is inconclusive and is not
  // treated as protection. Probes are per row set: rows for a language that
  // was not selected at open are probed the first time that language shows.
  async function probeRows(todo) {
    const fresh = todo.filter((r) => !r.probed);
    if (!fresh.length) return;
    const probes = [];
    for (const row of fresh) {
      row.probeStart = probes.length;
      probes.push({ url: row.url, offset: 0 });
      if (row.clen > wall) probes.push({ url: row.url, offset: row.clen - 65536 });
    }
    let codes = null;
    try {
      const out = await api.runtime.sendMessage({ op: 'probe', probes, ua: navigator.userAgent });
      if (out && out.ok && Array.isArray(out.codes)) codes = out.codes;
    } catch {}
    for (const row of fresh) {
      row.protected = false;
      row.probed = true;
      if (!codes) continue;
      const n = row.clen > wall ? 2 : 1;
      let prot = false;
      for (let i = 0; i < n; i++) {
        const code = codes[row.probeStart + i];
        if (code && code !== 206) prot = true;
      }
      row.protected = prot;
      if (prot) row.meta = 'protected · ' + row.meta;
    }
  }

  // Audio rows shown are only the selected track's: a video can carry 20+
  // tracks, and 100 audio rows would bury the picture. The chips switch which
  // track's sound is listed and which one a merged Take is joined with.
  function visibleRows(list) {
    const { rows, tracks, sel } = list;
    if (tracks.length <= 1) return rows;
    return rows.filter((c) => c.isVideo || ((c.track && c.track.id) || '') === sel);
  }

  function renderList(list) {
    const { rows, tracks, sel } = list;
    vRows.textContent = '';
    const videoId = youtubeVideoId();
    if (tracks.length > 1) {
      const bar = document.createElement('div');
      bar.className = 'v-langs';
      const lbl = document.createElement('span');
      lbl.className = 'v-lang-label';
      lbl.textContent = 'Audio';
      bar.append(lbl);
      for (const t of tracks) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'v-lang';
        chip.textContent = t.name;
        if (t.id === sel) chip.setAttribute('data-on', '');
        chip.addEventListener('click', async () => {
          // The default track is stored as "no pick" so a page that changes
          // its default is followed instead of being pinned to an old id.
          pickedTrack = t.def ? '' : t.id;
          const next = { ...list, sel: t.id };
          lastList = next;
          renderList(next);
          await probeRows(visibleRows(next));
          renderList(next);
        });
        bar.append(chip);
      }
      vRows.appendChild(bar);
    }
    for (const c of visibleRows(list)) {
      const row = document.createElement('div');
      row.className = 'v-row';
      const text = document.createElement('div');
      text.className = 'v-text';
      const label = document.createElement('span');
      label.className = 'v-name';
      label.textContent = c.label;
      const meta = document.createElement('span');
      meta.className = 'v-meta';
      meta.textContent = c.meta;
      text.append(label, meta);
      const btn = document.createElement('button');
      btn.className = 'v-take';
      btn.type = 'button';
      btn.textContent = 'Take';
      btn.addEventListener('click', () => {
        btn.disabled = true;
        hideVideoList();
        // Pair against the full row set, not the visible subset: the selected
        // track's sound row is what the picture is joined with.
        const audio = pairAudio(c, rows, sel);
        const lang = audio && audio.track && !audio.track.def ? audio.track.name.replace(/[^A-Za-z0-9]+/g, '') : '';
        if (audio) takeMerged(c, audio, vEl, lang);
        else take(c.url, vEl, c.filename);
      });
      row.append(text, btn);
      // A protected row can also be watched: the worker re-probes on a timer
      // and pulls the whole file the first tick the gate opens. Offered only
      // for a real video id with a known format; a watch already running for
      // that format just reads as Watching, never enrolled twice.
      if (c.protected && videoId && c.itag) {
        const key = `${videoId}:${c.itag}`;
        const wbtn = document.createElement('button');
        wbtn.className = 'v-take v-watch';
        wbtn.type = 'button';
        if (watching.has(key)) {
          wbtn.textContent = 'Watching';
          wbtn.disabled = true;
        } else {
          wbtn.textContent = 'Watch';
          wbtn.addEventListener('click', async () => {
            // A watched picture is enrolled with its sound — the selected
            // language's row — so the wait ends in one playable file.
            const sound = pairAudio(c, rows, sel);
            const lang = sound && sound.track && !sound.track.def ? sound.track.name.replace(/[^A-Za-z0-9]+/g, '') : '';
            let out = null;
            try {
              out = await api.runtime.sendMessage({
                op: 'retry',
                sid,
                videoId,
                itag: c.itag,
                filename: c.filename,
                outName: sound ? withLanguage(mergedName(c), lang) : undefined,
                pairItag: sound ? sound.itag : undefined,
                pairTrackId: sound && sound.track ? sound.track.id : undefined,
                pairFilename: sound ? sound.filename : undefined,
                referer: location.href,
              });
            } catch {}
            if (out && out.ok) {
              watching.add(key);
              wbtn.textContent = 'Watching';
              wbtn.disabled = true;
              meta.textContent = c.meta + ' · watching; Sucr pulls it whole when the gate opens';
            }
          });
        }
        row.append(wbtn);
      }
      vRows.appendChild(row);
    }
    const r = vRect || { left: 0, right: 320, top: 0, bottom: 0, width: 320, height: 0 };
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    vlist.setAttribute('data-shown', '');
    const w = vlist.offsetWidth;
    const h = vlist.offsetHeight;
    vlist.style.left = Math.min(Math.max(8, r.right - w - 8), Math.max(8, vw - w - 8)) + 'px';
    const below = r.top + 42;
    vlist.style.top = (below + h > vh - 8 ? Math.max(8, r.top - h - 8) : below) + 'px';
  }

  async function openVideoList(list) {
    lastList = list;
    await probeRows(visibleRows(list));
    renderList(list);
  }

  document.addEventListener('playing', (e) => {
    if (e.target instanceof HTMLMediaElement) showVideo(e.target);
  }, true);
  // Reveal the grabber the moment a tracked video truly starts: timeupdate
  // fires as the clock advances, so a playing event that fired during the
  // first stall (currentTime 0) still brings the button once frames render.
  // It also adopts a video that was already running before this script
  // attached (reload, SPA navigation, restore): no `playing` event will ever
  // arrive for that element, and requiring one left the grabber missing.
  document.addEventListener('timeupdate', (e) => {
    const v = e.target;
    if (!(v instanceof HTMLMediaElement) || vbtn.hasAttribute('data-shown')) return;
    if (v.readyState >= 2 && !v.paused && v.currentTime > 0) showVideo(v);
  }, true);
  // The grabber sticks once the video has genuinely started and stays while the
  // player is on screen. A real YouTube first-load fires transient `pause` /
  // `emptied` events during ad breaks and buffering stalls; tearing the grabber
  // down on those is what made it vanish until the user paused and played again
  // (and left `vEl` null, so a click did nothing). We no longer tear down on
  // playback events at all: `placeVideo()` hides the button when the player
  // scrolls out of view, and a detached or replaced element reads as a zero
  // rect, so the button goes away on its own. A fresh `playing` on a new element
  // re-tracks it via `showVideo`.
  document.addEventListener('ended', () => placeVideo(), true);
  vbtn.addEventListener('click', async (e) => {
    e.preventDefault();
    e.stopPropagation();
    const el = vEl;
    if (!el) return;
    let list = null;
    const ytId = youtubeVideoId();
    if (ytId) {
      try { list = await youtubeCandidates(ytId); } catch { list = null; }
    }
    if (!list || !list.rows.length) list = { rows: videoCandidates(el), tracks: [], sel: '' };
    if (!list.rows.length) {
      say('Sucr found no video stream here', el, true);
      return;
    }
    // Reflect any watch already running for this video so a protected row the
    // worker is re-probing reads as Watching, not as a fresh Watch button.
    const vid = youtubeVideoId();
    if (vid) {
      watching.clear();
      try {
        const st = await api.runtime.sendMessage({ op: 'retry-status', videoId: vid });
        if (st && st.ok && Array.isArray(st.itags)) for (const it of st.itags) watching.add(`${vid}:${it}`);
      } catch {}
    }
    // Always open the format list, even for a single stream: a silent one-click
    // grab hid the other qualities and read as "only 1 format, no dropdown."
    openVideoList(list);
  });
  vX.addEventListener('click', hideVideoList);
  // A click anywhere outside our shadow closes the stream list. Shadow
  // events retarget to the host, so anything else is the page.
  document.addEventListener('pointerdown', (e) => {
    if (vlist.hasAttribute('data-shown') && e.target !== host) hideVideoList();
  }, true);

  // --- the file info panel ---------------------------------------------------

  function bytes(n) {
    if (n == null || !(n >= 0)) return '';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0;
    let v = n;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
  }

  function hidePanel(notify) {
    clearTimeout(panelTimer);
    panel.removeAttribute('data-shown');
    panel.removeAttribute('data-bad');
    host.removeAttribute('data-panel');
    if (notify) api.runtime.sendMessage({ op: 'panel-close', sid }).catch(() => {});
  }

  function showPanel(msg) {
    if (!enabled) return;
    clearTimeout(panelTimer);
    panel.removeAttribute('data-bad');
    pName.textContent = msg.filename || 'This file';
    const size = bytes(msg.totalBytes);
    pMeta.textContent = msg.id == null
      ? 'The browser is fetching this file for Sucr' + (size ? ` · ${size}` : '')
      : (msg.phase === 'adopt' ? 'Sucr is taking the finished file' : 'Sucr is taking this file') + (size ? ` · ${size}` : '') +
        // A positive ride note only. If it shows and the row still stalls, the
        // block is Google's gate, not a missing session. If it never shows, the
        // browser session was not found for this link (play it first, sign in).
        (msg.session === 'id' || msg.session === 'last' ? ' · riding your browser session' : '');
    pBar.removeAttribute('data-ind');
    pBar.style.width = '0%';
    if (msg.id == null) pBar.setAttribute('data-ind', '');
    panel.setAttribute('data-shown', '');
    // The panel is inside a closed shadow; this mirror on the light-DOM host
    // lets anything outside say whether a capture panel is up.
    host.setAttribute('data-panel', '');
  }

  function panelRow(row) {
    if (!panel.hasAttribute('data-shown') || !row) return;
    if (row.filename) pName.textContent = row.filename;
    const total = row.totalBytes || row.wantedBytes;
    const done = row.verifiedBytes;
    const size = bytes(total);
    const running = row.status === 'queued' || row.status === 'downloading' || row.status === 'paused';
    if (row.status === 'needs-attention' || row.status === 'failed' || row.status === 'cancelled') {
      panel.setAttribute('data-bad', '');
      pBar.removeAttribute('data-ind');
      pMeta.textContent = row.errorHint || row.errorCode || 'Sucr could not take this file';
      return;
    }
    panel.removeAttribute('data-bad');
    if (row.status === 'finished' || row.status === 'verified') {
      pBar.removeAttribute('data-ind');
      pBar.style.width = '100%';
      pMeta.textContent = 'Finished' + (size ? ` · ${size}` : '') + (row.folder ? ` · ${row.folder}` : '');
      panelTimer = setTimeout(() => hidePanel(true), 6000);
      return;
    }
    clearTimeout(panelTimer);
    if (running && total > 0 && done != null) {
      pBar.removeAttribute('data-ind');
      pBar.style.width = Math.min(100, Math.round((done / total) * 100)) + '%';
      pMeta.textContent = `${row.status === 'paused' ? 'Paused' : row.status === 'queued' ? 'Queued' : 'Downloading'} · ${bytes(done)} of ${size}`;
    } else if (running) {
      pBar.setAttribute('data-ind', '');
      pMeta.textContent = (row.status === 'paused' ? 'Paused' : row.status === 'queued' ? 'Queued' : 'Downloading') + (size ? ` · ${size}` : '');
    }
  }

  pOpen.addEventListener('click', () => {
    api.runtime.sendMessage({ op: 'wake' }).catch(() => {});
  });
  pClose.addEventListener('click', () => hidePanel(true));

  // The background's verdicts: a toast when no panel is open, the panel itself
  // for a capture this tab asked for. They arrive by tab (Chromium) or on this
  // page's own port (Zen, where the background cannot address tabs).
  function fromBackground(msg) {
    if (!msg) return;
    if (msg.op === 'sucr-say') say(String(msg.text || ''), null, !!msg.bad);
    else if (msg.op === 'sucr-panel') showPanel(msg);
    else if (msg.op === 'sucr-panel-row') panelRow(msg.row);
  }
  api.runtime.onMessage.addListener(fromBackground);
  if (pagePort) pagePort.onMessage.addListener(fromBackground);

  document.documentElement.appendChild(host);
})();
