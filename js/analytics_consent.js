(() => {
  const CLARITY_ID = '100phhppsqj';
  const COOKIE = 'mk_analytics_consent';
  const host = location.hostname;
  const prod = host === 'maheshkakde.com' || host.endsWith('.maheshkakde.com');

  const read = () => {
    const m = document.cookie.match(new RegExp(`(?:^|;\\s*)${COOKIE}=(granted|denied)(?:;|$)`));
    return m ? m[1] : null;
  };

  const write = (v) => {
    const d = prod ? '; Domain=.maheshkakde.com; Secure' : location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${COOKIE}=${v}; Path=/; Max-Age=31536000; SameSite=Lax${d}`;
  };

  const clarity = (v) => {
    if (!prod) return;
    if (typeof window.clarity !== 'function') {
      const f = (...a) => (f.q = f.q || []).push(a);
      f.q = [];
      window.clarity = f;
    }
    // queue consentv2 before tag loads so no cookies drop prior to consent
    window.clarity('consentv2', { ad_Storage: 'denied', analytics_Storage: v });
    const src = `https://www.clarity.ms/tag/${CLARITY_ID}`;
    if (!document.querySelector(`script[src="${src}"]`)) {
      const s = document.createElement('script');
      s.async = true;
      s.src = src;
      document.head.appendChild(s);
    }
  };

  const saved = read();
  clarity(saved || 'denied');

  const bar = document.querySelector('[data-consent-bar]');
  if (!bar) return;

  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  let closing = false;

  const hide = () => {
    if (closing) return;
    closing = true;
    if (reduced()) { bar.hidden = true; return; }
    let done = false;
    const end = () => { if (!done) { done = true; bar.hidden = true; } };
    bar.addEventListener('transitionend', (e) => {
      if (e.target === bar && e.propertyName === 'transform') end();
    });
    setTimeout(end, 400);
    bar.classList.remove('is-visible');
  };

  if (!saved) {
    bar.hidden = false;
    if (reduced()) bar.classList.add('is-visible');
    else requestAnimationFrame(() => requestAnimationFrame(() => { if (!closing) bar.classList.add('is-visible'); }));
  }

  bar.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-consent-action]');
    const v = b?.dataset.consentAction;
    if (v !== 'granted' && v !== 'denied') return;
    write(v);
    hide();
    clarity(v);
  });
})();