// The feedback desk (/admin/feedback): reads what players sent from
// /api/feedback-data (api/feedback-data.php, which also checks the password). The
// records are what api/feedback.php stores; its record() is the statement of
// their envelope, and `data` in them is each game's own.
//
// This file is the shell every game shares: the login, the period and game
// filters, the counts, "Did they have fun?" and the comments. What only one
// game can answer is a view in a file of its own (feedback-desk-<game>.js),
// loaded after this one. A view registers itself as FeedbackDesk.views[game]:
//   name        what the game is called on the game switch
//   state       its own filters, { name: value }; the buttons of a
//               [data-filter="name"] group in its markup set them
//   prepare(records)   once per load, with all of its game's records
//   filter(record)     whether its filters let a record through
//   render(list)       draws its panels from the filtered records and returns
//                      { tiles, funLabel, funRows, also, trends }: its headline
//                      tiles, the label of the overall fun bar and further
//                      [label, records] bars under it, what it adds to
//                      the count line ("40 with stats"), and `trends`:
//                      [label, fn, options] charts under fun's on "Is it
//                      getting better?": fn(record) is the record's answer,
//                      options the answers offered, lowest first, as
//                      [value, label, ...]; any other answer is left out
//   chips(record)      the small print under a comment
// All of it is optional, and a game without a view still gets the shell's
// parts. A view's markup is in index.html, marked data-game="<game>", and is
// shown only while that game is.
//
// Every string from a record reaches the page as text (textContent), and
// every colour or size is set on the element: the CSP allows no style
// attribute, so nothing here builds markup from strings.
(function () {
  var D = window.FeedbackDesk = { views: {} };
  var $ = D.$ = function (id) { return document.getElementById(id); };
  var records = [];

  // Keyed by strings from the data, so without Object's own names in the way.
  function map() { return Object.create(null); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  // Days are the server's, in UTC.
  function dayStr(ago) {
    var now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - ago * 864e5).toISOString().slice(0, 10);
  }

  // ======================================================================
  // LOADING + LOGIN
  // ======================================================================
  function say(text) {
    $('status').textContent = text;
    $('status').hidden = !text;
  }

  // The password goes with the request and is not kept: a reload asks again.
  var login = $('login'), password = $('password'), submit = login.querySelector('button');
  login.addEventListener('submit', function (ev) {
    ev.preventDefault();
    if (submit.disabled) return;
    var body = new URLSearchParams();
    body.append('password', password.value);
    password.readOnly = submit.disabled = true;
    say('Loading the feedback.');
    var request = { method: 'POST', body: body };
    if (window.AbortSignal && AbortSignal.timeout) request.signal = AbortSignal.timeout(60000);
    fetch(login.action, request).then(function (res) {
      if (res.status === 409) { say('Another sign-in is being checked. Try again.'); return; }
      password.value = '';
      if (res.status === 401) { say('Wrong password.'); return; }
      if (res.status === 429) { say('Too many tries. Wait an hour.'); return; }
      if (res.status === 503) { say('No password has been set up on the server yet. The top of api/feedback-data.php says how.'); return; }
      if (!res.ok) { say('The feedback could not be loaded (error ' + res.status + ').'); return; }
      return res.json().then(show, unreadable);
    }, function () { say('The feedback could not be loaded. Is the server reachable?'); })
      .then(function () {
        password.readOnly = submit.disabled = false;
        if (!login.hidden) password.focus();
      });
  });

  function unreadable() { say('The stored feedback could not be read.'); }

  function show(data) {
    if (!Array.isArray(data)) { unreadable(); return; }
    records = data.filter(function (r) {
      return r && typeof r.game === 'string' && typeof r.day === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(r.day) && isFinite(Date.parse(r.day));
    });
    if (data.length && !records.length) { unreadable(); return; }
    if (!records.length) { say('No feedback has been sent yet.'); return; }
    records.forEach(function (r) {
      if (!r.answers || typeof r.answers !== 'object') r.answers = {};
      // Where its dots sit inside their day and row on "Is it getting better?", kept until a reload.
      r.jitter = [Math.random(), Math.random()];
    });
    records.sort(function (a, b) { return a.day < b.day ? 1 : a.day > b.day ? -1 : 0; });

    // The games are whichever the records name, the busiest first.
    var perGame = count(records, function (r) { return r.game; });
    var games = Object.keys(perGame).sort(function (a, b) { return perGame[b] - perGame[a]; });
    if (!perGame[state.game]) state.game = games[0];
    games.forEach(function (game) {
      var view = D.views[game];
      if (!view) return;
      for (var name in view.state) if (typeof saved[game + '.' + name] === 'string') view.state[name] = saved[game + '.' + name];
      if (view.prepare) view.prepare(records.filter(function (r) { return r.game === game; }));
    });
    fill($('game-segs'), games.map(function (game) {
      var b = el('button', '', D.views[game] && D.views[game].name || game);
      b.type = 'button';
      b.setAttribute('data-v', game);
      return b;
    }));
    $('game-filter').hidden = games.length < 2;

    say('');
    login.hidden = true;
    $('main').hidden = false;
    render();
  }

  // ======================================================================
  // FILTERS + AGGREGATION
  // ======================================================================
  var state = { period: '30', game: '', tab: 'disliked', q: '', shown: 12 };
  // The filters as they were left: the shell's by name, a view's as "<game>.<name>".
  var saved = {};
  try { saved = JSON.parse(localStorage.getItem('fdesk') || '{}') || {}; } catch (e) {}
  if (['7', '30', 'all'].indexOf(saved.period) >= 0) state.period = saved.period;
  if (typeof saved.game === 'string') state.game = saved.game;

  // The game's records that its view's filters let through, of every day;
  // current() keeps those of the period.
  function scope() {
    var view = D.views[state.game];
    return records.filter(function (r) { return r.game === state.game && (!view || !view.filter || view.filter(r)); });
  }
  function current() {
    var cutoff = state.period === 'all' ? '' : dayStr(Number(state.period) - 1);
    return scope().filter(function (r) { return r.day >= cutoff; });
  }
  // The phones of one couch send the same `session`. A record without one
  // is counted as a couch of its own.
  function couches(list) {
    var seen = map(), n = 0;
    list.forEach(function (r) {
      if (typeof r.session !== 'string') n++;
      else if (!seen[r.session]) { seen[r.session] = 1; n++; }
    });
    return n;
  }
  function count(list, fn) { var m = map(); list.forEach(function (r) { var k = fn(r); if (k != null) m[k] = (m[k] || 0) + 1; }); return m; }
  function total(h) { return h.reduce(function (a, b) { return a + b; }, 0); }
  function pctOf(n, d) { return d ? n / d : 0; }
  function quantity(n, word, plural) { return n + ' ' + (n === 1 ? word : plural || word + 's'); }
  function fmtPct(x) { return Math.round(x * 100) + '%'; }
  function share(list, fn) { return list.length ? list.filter(fn).length / list.length : 0; }
  // The value a share q of a histogram's samples stay under. edges are the
  // buckets' upper ends, the last one Infinity; lastLabel is what to call a
  // value in that last bucket.
  function percentile(h, q, edges, lastLabel) {
    var all = total(h);
    if (!all) return null;
    var target = q * all, cum = 0;
    for (var i = 0; i < h.length; i++) {
      if (cum + h[i] >= target) {
        if (edges[i] === Infinity) return lastLabel;
        var lo = i ? edges[i - 1] : 0, hi = edges[i];
        return Math.round(lo + (target - cum) / h[i] * (hi - lo));
      }
      cum += h[i];
    }
    return lastLabel;
  }

  // ======================================================================
  // RENDER HELPERS
  // ======================================================================
  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }
  function fill(node, children) {
    node.textContent = '';
    children.forEach(function (child) { node.appendChild(child); });
  }
  function tipped(node, tip) {
    node.setAttribute('data-tip', tip);
    node.setAttribute('aria-label', tip);
    node.tabIndex = 0;
    return node;
  }

  // A 100% bar. segs: [{label, n, color, ink}]
  function stackRow(label, segs, extra) {
    var all = segs.reduce(function (a, s) { return a + s.n; }, 0);
    var bar = el('div', 'sbar');
    segs.forEach(function (s) {
      if (!s.n) return;
      var part = s.n / all;
      var seg = tipped(el('div', 'seg ' + (s.ink || ''), part >= 0.1 ? fmtPct(part) : ''), label + ': ' + s.label + ', ' + fmtPct(part) + ' (' + s.n + ')');
      seg.style.flex = s.n + ' 1 0px';
      seg.style.background = s.color;
      bar.appendChild(seg);
    });
    if (!all) {
      var none = el('div', 'seg on-light', 'no answers');
      none.style.flex = '1';
      none.style.background = 'var(--grid)';
      bar.appendChild(none);
    }
    var name = el('div', 'srow__label', label);
    name.appendChild(el('small', '', extra != null ? extra : quantity(all, 'answer')));
    var row = el('div', 'srow');
    row.appendChild(name);
    row.appendChild(bar);
    return row;
  }
  // items: [label, colour]; no colour, no swatch.
  function legend(items) {
    return items.map(function (it) {
      var entry = el('span');
      if (it[1]) { var swatch = el('i'); swatch.style.background = it[1]; entry.appendChild(swatch); }
      entry.appendChild(document.createTextNode(it[0]));
      return entry;
    });
  }
  // defs: [key, label, colour, ink]; counts: what count() returned.
  function segsFrom(defs, counts) {
    return defs.map(function (d) { return { label: d[1], n: counts[d[0]] || 0, color: d[2], ink: d[3] }; });
  }

  // A headline tile: { id, q, big, unit, sub, level }. id is the panel a click
  // scrolls to, level one of LEVEL. blank() is the tile of a section with
  // nothing to go on.
  var LEVEL = { good: 'Good', warn: 'Watch', bad: 'Bad' };
  function blank(id, q, why) { return { id: id, q: q, big: '–', sub: why, level: null }; }

  // What the views build with.
  D.quantity = quantity; D.map = map; D.count = count; D.total = total; D.pctOf = pctOf; D.fmtPct = fmtPct; D.share = share; D.percentile = percentile;
  D.el = el; D.fill = fill; D.tipped = tipped; D.stackRow = stackRow; D.legend = legend; D.segsFrom = segsFrom; D.blank = blank;

  // ======================================================================
  // SECTIONS
  // ======================================================================
  var FUN = [['1', 'var(--bad)', 'on-dark'], ['2', 'var(--bad-soft)', 'on-light'], ['3', 'var(--warn)'], ['4', 'var(--good-soft)', 'on-light'], ['5', 'var(--good)']];
  // What the controller's faces for 1 to 5 are called.
  var FACES = ['Not fun', 'Meh', 'Okay', 'Fun', 'Great fun'];

  function renderShort(list, out, tiles) {
    var written = list.filter(function (r) { return r.liked || r.disliked; }).length;
    $('short-count').textContent = quantity(list.length, 'submission') + ' from ' + quantity(couches(list), 'couch', 'couches') +
      ', ' + written + ' with a comment' + (out.also ? ', ' + out.also : '') + '.';
    fill($('short'), tiles.map(function (o) {
      var tile = el('button', 'tile');
      tile.type = 'button';
      tile.setAttribute('data-go', o.id);
      var label = el('span', 'tile__label', o.q);
      if (o.level) {
        var st = el('em', 'st st--' + o.level);
        st.appendChild(el('i'));
        st.appendChild(document.createTextNode(LEVEL[o.level]));
        label.appendChild(st);
      }
      var value = el('span', 'tile__value', o.big);
      if (o.unit) value.appendChild(el('small', '', o.unit));
      tile.appendChild(label);
      tile.appendChild(value);
      tile.appendChild(el('span', 'tile__sub', o.sub));
      return tile;
    }));
  }

  function renderFun(list, out) {
    var rows = [[out.funLabel || 'All answers', list]].concat(out.funRows || []);
    fill($('ratings'), rows.map(function (row) {
      var fun = count(row[1], function (r) { return r.fun; });
      return stackRow(row[0], FUN.map(function (f) { return { label: f[0] + ' of 5', n: fun[f[0]] || 0, color: f[1], ink: f[2] }; }));
    }));
    fill($('ratings-legend'), legend(FUN.map(function (f, i) { return [FACES[i], f[1]]; })));
    var rated = list.filter(function (r) { return typeof r.fun === 'number'; });
    if (!rated.length) return blank('p-fun', 'Fun', 'no ratings');
    var avg = rated.reduce(function (a, r) { return a + r.fun; }, 0) / rated.length;
    var happy = share(rated, function (r) { return r.fun >= 4; });
    return { id: 'p-fun', q: 'Fun', big: avg.toFixed(1), unit: ' / 5', sub: fmtPct(happy) + ' rated 4 or 5', level: avg >= 4 ? 'good' : avg >= 3.5 ? 'warn' : 'bad' };
  }

  // "Is it getting better?": fun's chart, then one per trend of the view, over
  // one row of days, or of weeks once the span is over LONG days. A chart's
  // rows are the answers as the player was offered them, and every answer is
  // a dot on its day, shifted a little at random so the dots of one day and
  // answer don't hide each other: where a dot sits inside its day means
  // nothing, as days are UTC dates and the service keeps no time of day
  // (api/feedback.php). The line is the average answer of the last WINDOW
  // days (weeks), records from before the period included, drawn where that
  // holds at least LINE_MIN answers. A dashed line is the first day a build
  // sent feedback.
  var DAY = 864e5, LONG = 62, LINE_MIN = 5, ROW = 26;
  var WINDOW = { day: [7, '7 days'], week: [4, '4 weeks'] };
  var LONG_DATE = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' };
  // The chart is drawn to its width, so again when that changes, from what
  // the view last returned.
  var drawnWidth = 0, drawnFrom = {};
  function svg(parent, tag, cls, attrs) {
    var node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    if (cls) node.setAttribute('class', cls);
    for (var k in attrs) node.setAttribute(k, attrs[k]);
    parent.appendChild(node);
    return node;
  }
  function dateOf(ms, opts) {
    var utc = { timeZone: 'UTC' };
    for (var k in opts) utc[k] = opts[k];
    return new Date(ms).toLocaleDateString('en-GB', utc);
  }

  // The average place in opts of the answers counted in per (one list of
  // counts per bucket), and how many there are; null for none.
  function avgOf(per) {
    var s = 0, k = 0;
    per.forEach(function (counts) { counts.forEach(function (m, i) { s += i * m; k += m; }); });
    return k ? { v: s / k, n: k } : null;
  }

  function renderTrend(out) {
    var node = $('trend'), list = scope();
    drawnWidth = node.clientWidth;
    // The newest record's day, should the browser's clock be behind the server's.
    var today = Math.max(Date.parse(dayStr(0)), list.length ? Date.parse(list[0].day) : 0);
    var first = state.period !== 'all' ? Date.parse(dayStr(Number(state.period) - 1)) : list.length ? Date.parse(list[list.length - 1].day) : today;
    var weekly = (today - first) / DAY + 1 > LONG;
    // A week starts on its Monday.
    if (weekly) first -= (new Date(first).getUTCDay() + 6) % 7 * DAY;
    var step = weekly ? 7 * DAY : DAY, n = Math.floor((today - first) / step) + 1;
    var win = WINDOW[weekly ? 'week' : 'day'];
    function bucketOf(day) { return Math.floor((Date.parse(day) - first) / step); }

    // A chart's answers are counted by their place in opts, lowest first, in
    // per: bucket b's counts at b + win - 1, so the window before bucket 0
    // fits. Fun says its average as the 1 to 5 the tile does.
    var charts = [{ q: 'Fun', of: function (r) { return r.fun; }, opts: FACES.map(function (face, i) { return [i + 1, face]; }), avg: function (v) { return (v + 1).toFixed(1); } }]
      .concat((out.trends || []).map(function (t) { return { q: t[0], of: t[1], opts: t[2] }; }));
    charts.forEach(function (c) {
      var keys = c.opts.map(function (o) { return String(o[0]); });
      c.at = function (r) { return keys.indexOf(String(c.of(r))); };
      c.per = [];
      for (var j = 0; j < n + win[0] - 1; j++) c.per.push(c.opts.map(function () { return 0; }));
    });
    var held = [];
    for (var b = 0; b < n; b++) held.push([]);
    list.forEach(function (r) {
      var b = bucketOf(r.day);
      if (b <= -win[0] || b >= n) return;
      if (b >= 0) held[b].push(r);
      charts.forEach(function (c) { var i = c.at(r); if (i >= 0) c.per[b + win[0] - 1][i]++; });
    });
    if (!held.some(function (h) { return h.length; })) {
      fill(node, [el('p', 'empty', 'Nothing was sent in this period.')]);
      fill($('trend-legend'), []);
      return;
    }
    charts.forEach(function (c) {
      c.roll = [];
      for (var b = 0; b < n; b++) c.roll.push(avgOf(c.per.slice(b, b + win[0])));
    });

    // The day each build first sent feedback; the game's very first build is no news.
    var since = map(), earliest = '';
    records.forEach(function (r) {
      if (r.game !== state.game) return;
      if (!earliest || r.day < earliest) earliest = r.day;
      if (!since[r.build] || r.day < since[r.build]) since[r.build] = r.day;
    });
    function isNew(build) { return since[build] !== earliest && Date.parse(since[build]) >= first; }
    var launches = map();
    Object.keys(since).filter(isNew).forEach(function (build) { (launches[since[build]] = launches[since[build]] || []).push(build); });

    // The x-axis ends with today, even when its week goes on.
    var width = drawnWidth, left = 74, right = 36, top = 20, xEnd = width - right;
    var dayW = (xEnd - left) / ((today - first) / DAY + 1), bw = dayW * step / DAY;
    function mid(b) { return Math.min(left + (b + 0.5) * bw, xEnd - dayW / 2); }
    var root = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    var y = top;
    charts.forEach(function (c) {
      svg(root, 'text', 'ttitle', { x: 0, y: y + 12 }).textContent = c.q;
      c.y0 = y + 20; y = c.y0 + c.opts.length * ROW + 22;
      // An answer's row, by its place in opts: the highest on top.
      c.yAt = function (i) { return c.y0 + (c.opts.length - 0.5 - i) * ROW; };
      c.opts.forEach(function (o, i) {
        svg(root, 'line', 'tgrid', { x1: left, x2: xEnd, y1: c.yAt(i), y2: c.yAt(i) });
        svg(root, 'text', 'tlabel', { x: left - 8, y: c.yAt(i) + 4, 'text-anchor': 'end' }).textContent = o[1];
      });
    });
    var bottom = y - 22;

    var labelEnd = -Infinity;
    Object.keys(launches).sort().forEach(function (day) {
      var x = Math.round(left + (Date.parse(day) - first) / step * bw) + 0.5;
      svg(root, 'line', 'tbuild', { x1: x, x2: x, y1: top - 4, y2: bottom });
      var label = launches[day].map(function (build) { return build.replace(/ \(.*$/, ''); })
        .filter(function (v, i, all) { return all.indexOf(v) === i; }).join(', ');
      var w = label.length * 6.5, end = x + 4 + w > width;
      if ((end ? x - 4 - w : x + 4) < labelEnd + 8) return;
      labelEnd = end ? x - 4 : x + 4 + w;
      svg(root, 'text', 'tbuild-label', { x: end ? x - 4 : x + 4, y: 11, 'text-anchor': end ? 'end' : 'start' }).textContent = label;
    });

    // Days: every one when there are few, else Mondays. Weeks: each month's
    // first, with the year on the first label and on January's.
    var tickEnd = -Infinity;
    for (b = 0; b < n; b++) {
      var t = first + b * step, date = new Date(t);
      var at = weekly ? b > 0 && new Date(t - step).getUTCMonth() !== date.getUTCMonth() : n <= 10 || date.getUTCDay() === 1;
      if (!at || mid(b) - tickEnd < 52) continue;
      svg(root, 'text', 'tlabel', { x: mid(b), y: bottom + 18, 'text-anchor': 'middle' }).textContent =
        weekly ? dateOf(t, tickEnd < 0 || date.getUTCMonth() === 0 ? { month: 'short', year: 'numeric' } : { month: 'short' }) : dateOf(t, { day: 'numeric', month: 'short' });
      tickEnd = mid(b);
    }

    // Under the dots: one column per day (week) to hover, with its counts.
    for (b = 0; b < n; b++) {
      var day = first + b * step, sent = held[b], homes = couches(sent);
      if (!sent.length && !charts.some(function (c) { return c.roll[b]; })) continue;
      var lines = [weekly ? 'Week of ' + dateOf(day, { day: 'numeric', month: 'short', year: 'numeric' }) : dateOf(day, LONG_DATE),
        sent.length ? sent.length + ' sent from ' + quantity(homes, 'couch', 'couches') : 'Nothing sent'];
      charts.forEach(function (c) {
        var counts = c.per[b + win[0] - 1], own = avgOf([counts]);
        var parts = c.opts.map(function (o, i) { return counts[i] ? o[1] + ' ' + counts[i] : ''; }).filter(Boolean);
        var line = c.q + ': ' + (parts.length ? parts.join(', ') : 'no answers');
        if (c.avg) line += (own ? ', average ' + c.avg(own.v) : '') + (c.roll[b] ? ', last ' + win[1] + ' ' + c.avg(c.roll[b].v) : '');
        lines.push(line);
      });
      // New as the dashed lines have it, whatever the filters let through.
      var fresh = Object.keys(since).filter(function (build) { return isNew(build) && bucketOf(since[build]) === b; });
      var builds = count(sent, function (r) { return r.build; });
      var names = Object.keys(builds).filter(function (x) { return fresh.indexOf(x) < 0; }).sort(function (x, z) { return builds[z] - builds[x]; });
      if (fresh.length) lines.push('New: ' + fresh.join(', '));
      if (names.length) lines.push((fresh.length ? 'Also: ' : 'Build: ') + names.join(', '));
      var col = tipped(svg(root, 'g', 'tcol', {}), lines.join('\n'));
      svg(col, 'rect', '', { x: left + b * bw, y: top, width: Math.min(bw, xEnd - left - b * bw), height: bottom - top });
      svg(col, 'line', '', { x1: mid(b), x2: mid(b), y1: top, y2: bottom });
    }

    // Every answer, at its day. One submission's dots line up across the charts.
    list.forEach(function (r) {
      var d = Date.parse(r.day), tip = '';
      if (d < first) return;
      var x = (left + ((d - first) / DAY + 0.15 + 0.7 * r.jitter[0]) * dayW).toFixed(1);
      charts.forEach(function (c) {
        var i = c.at(r);
        if (i < 0) return;
        var dot = svg(root, 'circle', 'tpt', { cx: x, cy: (c.yAt(i) + (r.jitter[1] - 0.5) * ROW * 0.7).toFixed(1), r: 3 });
        dot.setAttribute('data-tip', tip || (tip = pointTip(r)));
      });
    });
    function pointTip(r) {
      var lines = [dateOf(Date.parse(r.day), LONG_DATE), charts.map(function (c) { var i = c.at(r); return c.q + ': ' + (i < 0 ? 'no answer' : c.opts[i][1]); }).join(', '), 'Build ' + r.build];
      if (r.liked) lines.push('Liked: ' + r.liked);
      if (r.disliked) lines.push('Bugged them: ' + r.disliked);
      return lines.join('\n');
    }

    charts.forEach(function (c) {
      var d = '', pen = 'M', last = -1;
      c.roll.forEach(function (o, b) {
        if (!o || o.n < LINE_MIN) { pen = 'M'; return; }
        var p = mid(b).toFixed(1) + ' ' + c.yAt(o.v).toFixed(1);
        // A run starts with a line of no length, so a run of one shows as a dot.
        d += pen === 'M' ? 'M' + p + 'L' + p : 'L' + p;
        pen = 'L'; last = b;
      });
      if (!d) return;
      svg(root, 'path', 'tline-halo', { d: d });
      svg(root, 'path', 'tline', { d: d });
      if (c.avg) svg(root, 'text', 'tend', { x: mid(last) + 8, y: c.yAt(c.roll[last].v) + 4 }).textContent = c.avg(c.roll[last].v);
    });

    root.setAttribute('viewBox', '0 0 ' + width + ' ' + (bottom + 26));
    root.setAttribute('width', width);
    root.setAttribute('height', bottom + 26);
    fill(node, [root]);

    var keys = [['key--dot', 'One answer'], ['key--line', 'Average answer of the last ' + win[1]]];
    if (Object.keys(launches).length) keys.push(['key--build', 'First day of a new build']);
    fill($('trend-legend'), keys.map(function (k) {
      var entry = el('span');
      entry.appendChild(el('i', k[0]));
      entry.appendChild(document.createTextNode(k[1]));
      return entry;
    }));
  }

  function renderComments(list) {
    var view = D.views[state.game];
    var key = state.tab, q = state.q.trim().toLowerCase();
    var items = list.filter(function (r) { return typeof r[key] === 'string' && r[key] && (!q || r[key].toLowerCase().indexOf(q) >= 0); });
    fill($('clist'), items.slice(0, state.shown).map(function (r) {
      var item = el('li', 'citem');
      item.appendChild(el('p', '', r[key]));
      var row = el('div', 'chips');
      (view && view.chips ? view.chips(r) : [r.build, r.day]).forEach(function (c) { row.appendChild(el('span', 'chip', c)); });
      item.appendChild(row);
      return item;
    }));
    if (!items.length) {
      var none = el('li');
      none.appendChild(el('p', 'empty', 'No comments match.'));
      $('clist').appendChild(none);
    }
    $('more').hidden = items.length <= state.shown;
    $('more').textContent = 'Show more (' + (items.length - state.shown) + ')';
  }

  // ======================================================================
  // Which of state and the view's state a filter group sets.
  function holder(name) { return name in state ? state : (D.views[state.game] || {}).state || {}; }

  function render() {
    var view = D.views[state.game];
    Array.prototype.forEach.call(document.querySelectorAll('[data-game]'), function (part) { part.hidden = part.getAttribute('data-game') !== state.game; });
    var list = current();
    var out = view && view.render ? view.render(list) : {};
    Array.prototype.forEach.call(document.querySelectorAll('[data-filter]'), function (g) {
      var name = g.getAttribute('data-filter');
      Array.prototype.forEach.call(g.children, function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-v') === holder(name)[name])); });
    });
    Array.prototype.forEach.call($('ctabs').children, function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-v') === state.tab)); });
    renderShort(list, out, [renderFun(list, out)].concat(out.tiles || []));
    drawnFrom = out;
    renderTrend(out);
    renderComments(list);
  }
  window.addEventListener('resize', function () { if (!$('main').hidden && $('trend').clientWidth !== drawnWidth) renderTrend(drawnFrom); });
  $('short').addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-go]');
    if (b) $(b.getAttribute('data-go')).scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  });

  document.querySelector('.filters').addEventListener('click', function (ev) {
    var b = ev.target.closest('button'); if (!b) return;
    var g = b.closest('[data-filter]'); if (!g) return;
    var name = g.getAttribute('data-filter'), value = b.getAttribute('data-v');
    holder(name)[name] = value; state.shown = 12;
    saved[name in state ? name : state.game + '.' + name] = value;
    try { localStorage.setItem('fdesk', JSON.stringify(saved)); } catch (e) {}
    render();
  });
  $('ctabs').addEventListener('click', function (ev) { var b = ev.target.closest('button'); if (!b) return; state.tab = b.getAttribute('data-v'); state.shown = 12; render(); });
  $('search').addEventListener('input', function (ev) { state.q = ev.target.value; state.shown = 12; renderComments(current()); });
  $('more').addEventListener('click', function () { state.shown += 12; renderComments(current()); });

  // one tooltip for every mark
  var tip = $('tip');
  function showTip(el, x, y) {
    tip.textContent = el.getAttribute('data-tip'); tip.hidden = false; tip.style.left = x + 'px'; tip.style.top = y + 'px';
    // Below the pointer when there is no room above it.
    tip.classList.toggle('tip--below', tip.offsetHeight + 10 > y);
  }
  document.addEventListener('pointermove', function (ev) {
    var el = ev.target.closest && ev.target.closest('[data-tip]');
    if (!el) { tip.hidden = true; return; }
    showTip(el, clamp(ev.clientX, 160, window.innerWidth - 160), ev.clientY);
  });
  document.addEventListener('focusin', function (ev) {
    var el = ev.target.closest && ev.target.closest('[data-tip]');
    if (!el) { tip.hidden = true; return; }
    var r = el.getBoundingClientRect();
    showTip(el, clamp(r.left + r.width / 2, 160, window.innerWidth - 160), r.top);
  });
  document.addEventListener('focusout', function () { tip.hidden = true; });
  window.addEventListener('scroll', function () { tip.hidden = true; }, { passive: true });

  // Once the views, loaded after this file, have registered.
  document.addEventListener('DOMContentLoaded', function () {
    login.hidden = false;
    password.focus();
  });
})();
