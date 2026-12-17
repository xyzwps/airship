/*
 * The website's interactions: code-block highlighting/copy, header state, scroll reveals
 * and the tutorial's active-section highlight.
 * Content does not depend on JS: with the script not running, the pages still read and still navigate.
 */

(function () {
  // Only hide reveal targets once this script is actually running (see site.css .js .reveal rules)
  document.documentElement.classList.add('js');

  var reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  /* ---------- Code blocks: lightweight highlighting (no external deps) and a hover copy button ---------- */

  // One combined regex per dialect; numbers borrow a leading "non-word" capture slot so runs of digits inside SHAs, timestamps and version numbers are left alone.
  var RX = {
    ts: /('(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`)|\b(import|from|export|const|let|var|function|return|if|else|new|throw|try|catch|finally|for|while|async|await|interface|type|extends|implements|class|void|null|undefined|true|false|this|typeof|as|of|in|delete|switch|case|break|continue)\b|([^\w.\-:])(\d+(?:\.\d+)?)(?![\w.\-:])/g,
    css: /("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')|([a-zA-Z-]+)(?=\s*:)|([^\w.\-])(\d+(?:\.\d+)?(?:px|em|rem|%|s|ms|fr|vh|vw|deg)?)(?![\w.\-])/g,
    sh: /('(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*")|(\$^)|([^\w.\-:])(\d+(?:\.\d+)?)(?![\w.\-:])/g
  };
  var CLS = { ts: ['tok-str', 'tok-kw', 'tok-num'], css: ['tok-str', 'tok-prop', 'tok-num'], sh: ['tok-str', null, 'tok-num'] };

  function detectLang(t) {
    if (/\b(?:import|export|function|const|interface|async|await|return)\b/.test(t) || t.indexOf('=>') >= 0) return 'ts';
    if (/[{]/.test(t) && /\b(?:display|margin|padding|color|background|border|font|gap|list-style|cursor|max-width|text-decoration|align|justify|flex)\s*:/.test(t)) return 'css';
    return 'sh';
  }

  function wrapText(text, lang) {
    var frag = document.createDocumentFragment();
    var re = RX[lang]; var cls = CLS[lang];
    var last = 0; var m;
    while ((m = re.exec(text)) !== null) {
      if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
      if (m[1]) {
        frag.appendChild(wrap(m[1], cls[0]));
        re.lastIndex = m.index + m[1].length;
      } else if (m[2] && cls[1]) {
        frag.appendChild(wrap(m[2], cls[1]));
      } else if (m[3] && m[4]) {
        frag.appendChild(document.createTextNode(m[3]));
        frag.appendChild(wrap(m[4], cls[2]));
        re.lastIndex = m.index + m[3].length + m[4].length;
      }
      last = re.lastIndex;
    }
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    return frag;
  }

  function wrap(t, c) {
    var s = document.createElement('span');
    s.className = c;
    s.textContent = t;
    return s;
  }

  /* ---------- Header: glass background once the page scrolls ---------- */

  var header = document.querySelector('.site-header');
  if (header) {
    var onScroll = function () { header.classList.toggle('is-scrolled', window.scrollY > 8); };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
  }

  /* ---------- Scroll reveals ---------- */

  var reveals = Array.prototype.slice.call(document.querySelectorAll('.reveal'));
  if (reveals.length && 'IntersectionObserver' in window && !reduceMotion) {
    var revealObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (!e.isIntersecting) return;
        e.target.classList.add('in');
        revealObserver.unobserve(e.target);
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 });
    reveals.forEach(function (el) { revealObserver.observe(el); });
  } else {
    reveals.forEach(function (el) { el.classList.add('in'); });
  }

  var pres = Array.prototype.slice.call(document.querySelectorAll('pre'));
  pres.forEach(function (pre) {
    // Skip the existing comment/emphasis spans (.c/.k) entirely; only touch bare text nodes
    var walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT, null);
    var texts = [];
    while (walker.nextNode()) {
      var p = walker.currentNode.parentElement;
      if (p && p.closest('.c, .k')) continue;
      texts.push(walker.currentNode);
    }
    var lang = detectLang(pre.textContent);
    texts.forEach(function (n) {
      if (n.nodeValue.indexOf('\u00a0') < 0) {
        n.parentNode.replaceChild(wrapText(n.nodeValue, lang), n);
      }
    });

    // Copy button: lights up in the top-right corner on hover or keyboard focus; the content is captured before the button is inserted, so its own label never reaches the clipboard
    var text = pre.textContent;
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'copy-btn';
    b.textContent = 'Copy';
    b.title = 'Copy this block';
    b.setAttribute('aria-label', 'Copy this block');
    b.addEventListener('click', function () {
      function done() {
        b.textContent = 'Copied';
        b.classList.add('done');
        setTimeout(function () { b.textContent = 'Copy'; b.classList.remove('done'); }, 1600);
      }
      function fallback() {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); } catch (e) { /* if copying fails, still do not break the page */ }
        document.body.removeChild(ta);
        done();
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, fallback);
      } else {
        fallback();
      }
    });
    pre.appendChild(b);
  });

  /* ---------- Docs sidebar: the section you scroll into lights up its entry ---------- */

  var links = Array.prototype.slice.call(document.querySelectorAll('.toc a[href^="#"]'));
  if (!links.length || !('IntersectionObserver' in window)) return;

  var byId = {};
  links.forEach(function (a) { byId[a.getAttribute('href').slice(1)] = a; });

  var visible = [];
  var observer = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      var i = visible.indexOf(e.target);
      if (e.isIntersecting && i < 0) visible.push(e.target);
      if (!e.isIntersecting && i >= 0) visible.splice(i, 1);
    });
    if (!visible.length) return;
    var top = visible.reduce(function (best, el) {
      return el.getBoundingClientRect().top < best.getBoundingClientRect().top ? el : best;
    });
    links.forEach(function (a) { a.classList.remove('active'); });
    var link = byId[top.id];
    if (link) link.classList.add('active');
  }, { rootMargin: '-70px 0px -62% 0px', threshold: 0 });

  Object.keys(byId).forEach(function (id) {
    var el = document.getElementById(id);
    if (el) observer.observe(el);
  });
})();
