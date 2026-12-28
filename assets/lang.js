// The header and homepage banner set the site's language preference.
// Switching a legal document only changes the translation being read.
(function () {
  var STORE = 'cg-lang';
  function save(code) {
    try { localStorage.setItem(STORE, code); } catch (e) {}
  }

  // Whether German wins: the saved choice, else whichever of German and
  // English the browser ranks first.
  function prefersGerman() {
    var choice;
    try { choice = localStorage.getItem(STORE); } catch (e) {}
    if (choice === 'de' || choice === 'en') return choice === 'de';
    var prefs = navigator.languages || [navigator.language || ''];
    for (var i = 0; i < prefs.length; i++) {
      var code = prefs[i].slice(0, 2).toLowerCase();
      if (code === 'de' || code === 'en') return code === 'de';
    }
    return false;
  }

  document.addEventListener('click', function (ev) {
    var link = ev.target.closest('a[hreflang]');
    if (!link || ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.altKey) return;
    if (link.classList.contains('lang-switch')) {
      ev.preventDefault();
      location.replace(link.href);
    } else {
      save(link.hreflang);
    }
  });

  // Below only applies to a page carrying the banner (the EN root). Never
  // redirect: every URL keeps its language.
  var bar = document.getElementById('langbar');
  if (!bar) return;
  bar.hidden = !prefersGerman();
  // Back can restore a snapshot from before the visitor chose a language.
  addEventListener('pageshow', function (ev) {
    if (ev.persisted) bar.hidden = !prefersGerman();
  });
  bar.querySelector('.langbar__dismiss').addEventListener('click', function () {
    bar.hidden = true;
    save('en');
  });
})();
