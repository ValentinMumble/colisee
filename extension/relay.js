// In Chrome's isolated world, beside each Vinted or Leboncoin page, in every frame. Hands what page-hook.js copied to
// the background worker (background.js), which sends it to Colisée. Page scripts cannot reach the extension
// themselves; this script can.
//
// In the page's top frame it also shows a small notice of what Colisée read, and of the data calls it could not read.
(() => {
  /**
   * False once the extension was reloaded or removed: a page opened before keeps running this old copy, cut off from
   * the extension, and any call to it throws "Extension context invalidated". It then stays quiet until reloaded.
   */
  const connected = () => {
    try {
      return Boolean(chrome.runtime?.id);
    } catch {
      return false;
    }
  };
  if (!connected()) return;
  const TOP = window === window.top;
  /** How long a data call may take to reach the copy before it counts as missed. */
  const MISSED_AFTER_MS = 5000;
  const HIDE_AFTER_MS = 7000;

  const tell = async message => {
    if (!connected()) return;
    try {
      await chrome.runtime.sendMessage(message);
    } catch {
      // The extension was reloaded: this page keeps the old script until it is reloaded too.
    }
  };

  /**
   * The end of the address of a page opened only to be read: Colisée's links to Vinted and Leboncoin (src/sites.ts) and
   * the tabs background.js opens. Such a tab closes once read, unless you start using it: then it is yours.
   */
  const READ_MARK = '#colisee-read';
  let closes = TOP && READ_MARK === location.hash;
  const keepIfUsed = () => {
    const used = new AbortController();
    for (const type of ['pointerdown', 'keydown', 'wheel']) {
      window.addEventListener(
        type,
        event => {
          if (!event.isTrusted) return;
          used.abort();
          closes = false;
          void tell({type: 'keep-tab'});
        },
        {capture: true, passive: true, signal: used.signal},
      );
    }
  };
  if (closes) {
    history.replaceState(history.state, '', location.pathname + location.search);
    keepIfUsed();
  }
  /** Before it closes: time to read its notice, and for the calls still under way (your ads) to end. */
  const CLOSES_AFTER_MS = 3000;

  /**
   * A tab opened behind the one you look at, to be read, closes by itself after this long, whenever you are not looking
   * at it: background.js closes it too, but not when it forgot the tab (the extension was reloaded or Safari dropped its
   * session data) and the read never ended (a robot check). One you started using stays.
   */
  const READ_AT_MOST_MS = 3 * 60 * 1000;
  if (closes && document.hidden) {
    setTimeout(() => {
      const leave = () => {
        if (!closes || !document.hidden) return;
        document.removeEventListener('visibilitychange', leave);
        void tell({type: 'sweep-done', close: true});
      };
      document.addEventListener('visibilitychange', leave);
      leave();
    }, READ_AT_MOST_MS);
  }

  /** The read ended, or there was none to do. A tab you are looking at stays when it read nothing, so you see why. */
  const endRead = async finished => {
    await new Promise(resolve => setTimeout(resolve, CLOSES_AFTER_MS));
    await tell({type: 'sweep-done', close: closes && (finished || document.hidden)});
  };

  /** A Track page is read once nothing more was copied for this long, or given up on after a while (nothing to copy). */
  const TRACK_QUIET_MS = 8000;
  const TRACK_GIVE_UP_MS = 45000;
  const IS_OPENED_TRIES = 10;
  let copiedAt = 0;

  /**
   * A carrier's Track page, or Amazon's: when background.js opened it to be read, says when that is done, so its tab
   * closes. Asked a moment after it opens, once background.js has noted which tab it is.
   */
  const endTrackPage = async () => {
    const start = Date.now();
    // Asked again for a while: a page that redirects first (Vinted Go) can ask before background.js noted its tab.
    // Marked (background.js opens Track pages with READ_MARK): opened to be read, whatever background.js remembers.
    let opened = closes;
    for (let attempt = 0; attempt < IS_OPENED_TRIES && !opened; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 1500));
      if (!connected()) return;
      try {
        opened = true === (await chrome.runtime.sendMessage({type: 'is-opened'}))?.opened;
      } catch {
        return;
      }
    }
    if (!opened) return;
    if (!closes) {
      closes = true;
      keepIfUsed();
    }
    const timer = setInterval(() => {
      const isRead = 0 < copiedAt && TRACK_QUIET_MS < Date.now() - copiedAt;
      if (!isRead && Date.now() - start < TRACK_GIVE_UP_MS) return;
      clearInterval(timer);
      if (closes) void tell({type: 'sweep-done', close: document.hidden});
    }, 1000);
  };
  if (TOP && !/(^|\.)(vinted|leboncoin)\.fr$/.test(location.hostname)) void endTrackPage();

  /** page-hook.js asks for this site's open orders to read again: background.js says which, when it is time. */
  const askSweep = async () => {
    if (!connected()) return;
    try {
      const answer = await chrome.runtime.sendMessage({type: 'sweep', asked: closes});
      if (Array.isArray(answer?.ids)) {
        window.postMessage({source: 'colisee-relay', kind: 'sweep-ids', ids: answer.ids}, window.origin);
      } else {
        await endRead(false);
      }
    } catch {
      // The extension was reloaded: no sweep from this page.
    }
  };

  /**
   * Puts a note in the page's bottom right corner, where all of Colisée's go (copy.js's panel too): the panel at the
   * bottom, this script's notice above it, so the panel stays in place when the notice fades.
   */
  globalThis.coliseeCorner = (note, atBottom = false) => {
    const COLUMN = 'colisee-notes';
    let column = document.getElementById(COLUMN);
    if (!column) {
      column = document.createElement('div');
      column.id = COLUMN;
      // The column lets clicks through to the page: only the notes themselves take them.
      column.style.cssText =
        'position: fixed; right: 16px; bottom: 16px; z-index: 2147483647; display: flex; flex-direction: column; ' +
        'align-items: flex-end; gap: 8px; pointer-events: none;';
      (document.body ?? document.documentElement).append(column);
    }
    if (atBottom) column.append(note);
    else column.prepend(note);
  };

  const notice = (() => {
    const reads = new Map();
    const handled = new Set();
    const missed = new Set();
    let state = 'saved';
    let host = null;
    let box = null;
    let hideTimer = 0;
    let dismissed = false;
    /** What page-hook.js is reading by itself (Amazon's other years), and whether it still is. */
    let progressText = null;
    let reading = false;

    const STYLE = `
      .box { font: 12px/1.4 -apple-system, BlinkMacSystemFont, system-ui, sans-serif; color: #f4f4f2;
        background: #0b0b0b; border-left: 4px solid #00c46a; padding: 9px 12px; max-width: 320px;
        box-shadow: 0 0 0 0.5px rgba(255, 255, 255, 0.16), 0 8px 24px rgba(0, 0, 0, 0.3); cursor: pointer;
        transition: opacity 300ms, transform 300ms; pointer-events: auto; }
      .box.kept { border-left-color: #ffd400; }
      .box.paused { border-left-color: #5c5c58; }
      .box.unsaved, .box.missed { border-left-color: #ff2d2d; }
      .box.hidden { opacity: 0; transform: translateY(8px); pointer-events: none; }
      .title { font-weight: 800; letter-spacing: -0.01em; }
      .state { font-weight: 500; letter-spacing: 0; color: #8c8c88; margin-left: 6px; }
      .state.bad { color: #f4f4f2; }
      .line { margin-top: 3px; color: #c9c9c5; }
      .warn { margin-top: 3px; }`;

    const STATES = {
      saved: 'saved',
      unsaved: "not saved: Colisée didn't answer",
      kept: 'kept, no reader yet',
      paused: 'paused',
    };

    const ensure = () => {
      if (host?.isConnected) return;
      host = document.createElement('div');
      const shadow = host.attachShadow({mode: 'closed'});
      const style = document.createElement('style');
      style.textContent = STYLE;
      box = document.createElement('div');
      box.className = 'box hidden';
      box.setAttribute('role', 'status');
      box.title = 'Colisée. Click to hide on this page.';
      box.addEventListener('click', () => {
        dismissed = true;
        host.remove();
      });
      shadow.append(style, box);
      coliseeCorner(host);
    };

    const line = (className, text) => {
      const element = document.createElement('div');
      element.className = className;
      element.textContent = text;

      return element;
    };

    const render = () => {
      if (dismissed) return;
      ensure();
      const title = line('title', 'Colisée');
      const stateText = document.createElement('span');
      stateText.className = 'unsaved' === state ? 'state bad' : 'state';
      stateText.textContent = STATES[state];
      title.append(stateText);
      const parts = [title];
      if (reads.size > 0) {
        const labels = [...reads].slice(-5).map(([label, count]) => (count > 1 ? `${label} ×${count}` : label));
        parts.push(line('line', `Read: ${labels.join(', ')}`));
      }
      if (missed.size > 0) {
        const calls = 1 === missed.size ? 'data call' : 'data calls';
        parts.push(line('warn', `Couldn't read ${missed.size} ${calls} on this page`));
      }
      if (progressText) parts.push(line('line', progressText));
      box.replaceChildren(...parts);
      box.className = `box ${missed.size > 0 && 'saved' === state ? 'missed' : state}`;
      clearTimeout(hideTimer);
      // Stays up while reading by itself, so you know to keep the tab open.
      if (!reading) hideTimer = setTimeout(() => box.classList.add('hidden'), HIDE_AFTER_MS);
    };

    return {
      progress(text, ongoing) {
        progressText = text;
        reading = ongoing;
        render();
      },
      handled(url) {
        handled.add(url);
        if (missed.delete(url)) render();
      },
      seen(url) {
        setTimeout(() => {
          if (handled.has(url) || missed.has(url)) return;
          missed.add(url);
          void tell({type: 'missed', url});
          render();
        }, MISSED_AFTER_MS);
      },
      read({url, label, state: newState}) {
        notice.handled(url);
        const count = (reads.get(label) ?? 0) + 1;
        reads.delete(label);
        reads.set(label, count);
        state = newState;
        render();
      },
    };
  })();

  window.addEventListener('message', event => {
    if (event.source !== window || 'colisee-capture' !== event.data?.source) return;
    const {kind, url, status, body, request} = event.data;
    if ('string' !== typeof url) return;
    if ('seen' === kind) {
      if (TOP) notice.seen(url);
      return;
    }
    if ('skip' === kind) {
      if (TOP) notice.handled(url);
      return;
    }
    if ('progress' === kind) {
      if (TOP && 'string' === typeof event.data.text) notice.progress(event.data.text, Boolean(event.data.ongoing));
      return;
    }
    if ('sweep-ask' === kind) {
      if (TOP) void askSweep();
      return;
    }
    if ('sweep-done' === kind) {
      if (TOP) void endRead(true === event.data.finished);
      return;
    }
    if ('can-save-ask' === kind) {
      void (async () => {
        let ok = false;
        try {
          ok = connected() && true === (await chrome.runtime.sendMessage({type: 'can-save'}))?.ok;
        } catch {
          // The extension was reloaded: nothing would be kept.
        }
        window.postMessage({source: 'colisee-relay', kind: 'can-save', ok}, window.origin);
      })();
      return;
    }
    if ('member' === kind) {
      if (/^\d+$/.test(String(event.data.id))) void tell({type: 'member', id: String(event.data.id)});
      return;
    }
    if ('ad-list' === kind) {
      const {call} = event.data;
      if ('string' === typeof call && call.length < 8000) void tell({type: 'ad-list', call});
      return;
    }
    if ('headers' === kind) {
      const {host, headers} = event.data;
      if ('string' === typeof host && 'string' === typeof headers && headers.length < 8000) {
        void tell({type: 'headers', host, headers});
      }
      return;
    }
    if (!['api', 'page'].includes(kind) || 'string' !== typeof body) return;
    if (TOP) notice.handled(url);
    copiedAt = Date.now();
    const asked = 'string' === typeof request && request.length < 20000 ? {request} : {};
    void tell({type: 'capture', kind, url, status: Number(status) || 0, body, ...asked});
  });

  // What background.js made of each copy, from any frame of this tab.
  if (TOP) {
    try {
      chrome.runtime.onMessage.addListener(message => {
        if ('read' === message?.type) notice.read(message);
      });
    } catch {
      // Cut off from the extension already: no notices.
    }
  }
})();
