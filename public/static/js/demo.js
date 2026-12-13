(function () {
  var path = location.pathname;
  var tr = function (s) { return window.t ? window.t(s) : s; };

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function post(url, body) {
    return fetch(url, {
      method: 'POST', credentials: 'include', cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { d._ok = r.ok; return d; }); });
  }

  function hoursLeft(iso) {
    var ms = new Date(iso).getTime() - Date.now();
    if (!(ms > 0)) return 0;
    return Math.max(1, Math.round(ms / 3600000));
  }

  var ROLL = {
    duration: 100,       // ms
    travel: 0.44,        // em the glyph moves
    blur: 0.12,          // em of blur at the far end
    enterScale: 0.6,
    leaveScale: 0.45,
    stagger: 25,         // ms left→right
    maxStagger: 34,
  };
  var numericSpeed = 8;
  var numericInstances = new Set();
  var numericMap = new WeakMap();

  function easeInOut(x) {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    var lo = 0, hi = 1, t = x;
    for (var i = 0; i < 20; i++) {
      t = (lo + hi) / 2;
      var u = 1 - t;
      if (3 * u * u * t * .42 + 3 * u * t * t * .58 + t * t * t < x) lo = t; else hi = t;
    }
    return t * t * (3 - 2 * t);
  }
  function lerp(a, b, k) { return a + (b - a) * k; }

  function NumericText(el) {
    this.el = el;
    this.text = "";
    this.slots = [];
    this.leaving = new Set();
    this.frame = 0;
    this.widths = new Map();
    el.textContent = "";
    el.classList.add("fg-roll");
    el.style.position = "relative";
    el.style.display = "inline-block";
    var cs = getComputedStyle(el);
    this.em = parseFloat(cs.fontSize) || 16;
    var lh = parseFloat(cs.lineHeight);
    if (!isFinite(lh)) lh = this.em * 1.2;
    el.style.height = lh + "px";
    this.ruler = document.createElement("span");
    this.ruler.className = "fg-ruler";
    this.ruler.style.visibility = "hidden";
    this.ruler.style.whiteSpace = "pre";
    this.ruler.setAttribute("aria-hidden", "true");
    el.append(this.ruler);
    numericInstances.add(this);
  }
  NumericText.prototype.width = function (ch) {
    if (!this.widths.has(ch)) {
      var self = this;
      var measure = function (c) { self.ruler.textContent = c; return self.ruler.getBoundingClientRect().width; };
      if (/\d/.test(ch)) {
        var m = 0;
        "0123456789".split("").forEach(function (d) { m = Math.max(m, measure(d)); });
        this.widths.set(ch, m);
      } else {
        this.widths.set(ch, measure(ch));
      }
    }
    return this.widths.get(ch);
  };
  NumericText.prototype.layout = function (text) {
    if (this.ruler.parentNode !== this.el) this.el.append(this.ruler);
    var self = this;
    var widths = Array.from(text).map(function (c) { return self.width(c); });
    var total = widths.reduce(function (a, b) { return a + b; }, 0);
    this.el.style.width = total + "px";
    var x = 0;
    var ats = widths.map(function (w) { var at = { x: x, w: w }; x += w; return at; });
    this.ruler.textContent = "\u200b";
    return ats;
  };
  NumericText.prototype.glyph = function (ch, at) {
    var node = document.createElement("span");
    node.className = "fg-g";
    node.textContent = ch;
    node.style.position = "absolute";
    node.style.top = "0";
    node.style.left = "0";
    node.style.whiteSpace = "pre";
    node.style.textAlign = "center";
    this.el.append(node);
    var rest = { y: 0, s: 1, b: 0, o: 1 };
    return { node: node, ch: ch, x: at.x, w: at.w, now: Object.assign({}, rest), from: Object.assign({}, rest), to: rest, start: 0, xFrom: at.x, xStart: -1e9 };
  };
  NumericText.prototype.reorder = function () {
    for (var i = 0; i < this.slots.length; i++) this.el.append(this.slots[i].node);
  };
  NumericText.prototype.away = function (sign, scale) {
    return { y: sign * ROLL.travel, s: scale, b: ROLL.blur, o: 0 };
  };
  NumericText.prototype.set = function (text, animate) {
    if (animate === undefined) animate = true;
    if (text === this.text) return;
    var now = performance.now();
    this.step(now);
    var old = this.text, at = this.layout(text);
    var instant = !animate || !old || (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

    var head = 0, tail = 0;
    while (head < old.length && head < text.length && old[head] === text[head]) head++;
    while (tail < old.length - head && tail < text.length - head && old.at(-1 - tail) === text.at(-1 - tail)) tail++;

    var next = [];
    var order = 0;
    for (var i = 0; i < text.length; i++) {
      var kept = i < head ? this.slots[i]
               : i >= text.length - tail ? this.slots[old.length - (text.length - i)] : null;
      if (kept) {
        if (kept.x !== at[i].x) { kept.xFrom = kept.drawnX !== undefined ? kept.drawnX : kept.x; kept.xStart = instant ? -1e9 : now; kept.x = at[i].x; }
        next.push(kept);
        continue;
      }
      var prev = i < old.length - tail ? this.slots[i] : null;
      var wait = Math.min(order++ * ROLL.stagger, ROLL.maxStagger) * numericSpeed;

      if (!instant && prev && prev.now.o < 0.5) {
        prev.node.textContent = text[i]; prev.ch = text[i];
        prev.x = prev.xFrom = at[i].x; prev.w = at[i].w;
        next.push(prev);
        continue;
      }
      if (prev) this.leave(prev, now + wait, instant);
      var g = this.glyph(text[i], at[i]);
      if (!instant) {
        g.from = this.away(1, ROLL.enterScale);
        g.now = Object.assign({}, g.from);
        g.start = now + wait;
      }
      next.push(g);
    }
    for (var j = text.length - tail; j < old.length - tail; j++) this.leave(this.slots[j], now, instant);

    this.slots = next;
    this.text = text;
    this.reorder();
    this.step(now);
  };
  NumericText.prototype.leave = function (g, start, instant) {
    if (instant) { g.node.remove(); return; }
    g.from = Object.assign({}, g.now);
    g.to = this.away(-1, ROLL.leaveScale);
    g.start = start;
    this.leaving.add(g);
  };
  NumericText.prototype.step = function (now) {
    cancelAnimationFrame(this.frame);
    var duration = ROLL.duration * numericSpeed, em = this.em;
    var busy = false;
    var self = this;
    var draw = function (g) {
      var t = (now - g.start) / duration, k = easeInOut(t);
      for (var key in g.now) g.now[key] = lerp(g.from[key], g.to[key], k);
      var xt = (now - g.xStart) / duration;
      g.drawnX = lerp(g.xFrom, g.x, easeInOut(xt));
      if (t < 1 || xt < 1) busy = true;
      var s = g.node.style;
      s.width = g.w + "px";
      s.transform = "translate(" + g.drawnX + "px, " + (g.now.y * em) + "px) scale(" + g.now.s + ")";
      s.filter = g.now.b > 0.001 ? "blur(" + (g.now.b * em) + "px)" : "none";
      s.opacity = g.now.o;
      return t >= 1;
    };
    this.slots.forEach(draw);
    this.leaving.forEach(function (g) { if (draw(g)) { g.node.remove(); self.leaving.delete(g); } });
    if (busy) this.frame = requestAnimationFrame(function (t) { self.step(t); });
  };
  NumericText.prototype.clear = function () {
    var all = this.slots.concat(Array.from(this.leaving));
    for (var i = 0; i < all.length; i++) all[i].node.remove();
    this.slots = [];
    this.leaving.clear();
    this.text = "";
    cancelAnimationFrame(this.frame);
  };
  NumericText.prototype.seed = function (text) {
    this.clear();
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      this.set(text, false);
      return;
    }
    var now = performance.now();
    var at = this.layout(text);
    var next = [];
    var order = 0;
    for (var i = 0; i < text.length; i++) {
      var g = this.glyph(text[i], at[i]);
      var wait = Math.min(order++ * ROLL.stagger, ROLL.maxStagger) * numericSpeed;
      g.from = this.away(1, ROLL.enterScale);
      g.now = Object.assign({}, g.from);
      g.start = now + wait;
      next.push(g);
    }
    this.slots = next;
    this.text = text;
    this.reorder();
    this.step(now);
  };
  NumericText.prototype.isValid = function () {
    if (this.ruler.parentNode !== this.el) return false;
    for (var i = 0; i < this.slots.length; i++) {
      if (this.slots[i].node.parentNode !== this.el) return false;
    }
    return true;
  };
  NumericText.prototype.destroy = function () {
    cancelAnimationFrame(this.frame);
    var all = this.slots.concat(Array.from(this.leaving));
    for (var i = 0; i < all.length; i++) all[i].node.remove();
    if (this.ruler.parentNode === this.el) this.ruler.remove();
    this.slots = [];
    this.leaving.clear();
    this.text = "";
    numericInstances.delete(this);
  };
  NumericText.prototype.relayout = function () {
    var text = this.text;
    var cs = getComputedStyle(this.el);
    this.em = parseFloat(cs.fontSize) || this.em;
    var lh = parseFloat(cs.lineHeight);
    if (!isFinite(lh)) lh = this.em * 1.2;
    this.el.style.height = lh + "px";
    this.widths.clear();
    this.clear();
    if (text) this.set(text, false);
  };

  function formatNumber(value, decimals) {
    var v = Number(value);
    if (!isFinite(v)) v = 0;
    var d = decimals > 0 ? decimals : 0;
    return v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  function rollNumber(elem, target, decimals, suffix) {
    if (!elem) return;
    var text = formatNumber(target, decimals) + (suffix || "");
    var inst = numericMap.get(elem);
    if (inst && !inst.isValid()) {
      inst.destroy();
      numericMap.delete(elem);
      inst = null;
    }
    if (!inst) {
      var cur = (elem.textContent || "").trim();
      inst = new NumericText(elem);
      numericMap.set(elem, inst);
      if (/^[0-9][0-9,.]*$/.test(cur)) inst.set(cur, false);
    }
    if (!inst.text) inst.seed(text);
    else inst.set(text, true);
  }
  function seedNumber(elem) {
    if (!elem) return;
    var inst = numericMap.get(elem);
    if (inst && !inst.isValid()) {
      inst.destroy();
      numericMap.delete(elem);
      inst = null;
    }
    if (inst) return;
    var txt = (elem.textContent || "").trim();
    if (!/^[0-9][0-9,.]*$/.test(txt)) return;
    var num = parseFloat(txt.replace(/,/g, ""));
    if (!isFinite(num)) return;
    var dec = (txt.split(".")[1] || "").length;
    inst = new NumericText(elem);
    numericMap.set(elem, inst);
    inst.seed(formatNumber(num, dec));
  }
  function installNumericText() {
    var original = window.anCountTo;
    if (typeof original === "function" && !original._fgWrapped) {
      var wrapped = function (elem, target, duration, decimals, suffix) {
        if (elem && elem.classList && elem.classList.contains("fg-num")) {
          rollNumber(elem, target, decimals, suffix);
          return;
        }
        return original(elem, target, duration, decimals, suffix);
      };
      wrapped._fgWrapped = true;
      window.anCountTo = wrapped;
    }
    var nodes = ["ov-earned", "mt-val"];
    for (var i = 0; i < nodes.length; i++) seedNumber(document.getElementById(nodes[i]));
    if (!installNumericText._bound) {
      installNumericText._bound = true;
      var relayout = function () {
        numericInstances.forEach(function (inst) { inst.relayout(); });
      };
      window.addEventListener("resize", relayout);
      setTimeout(relayout, 150);
    }
  }

  function dashboard() {
    var main = document.querySelector('main.main');
    if (!main) return;
    var bar = el('div', 'dm-bar');
    var left = el('div', 'dm-bar-l');
    left.appendChild(el('span', 'dm-tag', tr('Demo')));
    var txt = el('span', 'dm-txt', tr('No real FIRO.'));
    left.appendChild(txt);
    var end = el('button', 'dm-end', tr('End demo'));
    end.type = 'button';
    end.addEventListener('click', function () {
      end.disabled = true;
      post('/api/auth/logout').then(function () { location.href = '/'; });
    });

    bar.appendChild(left);
    bar.appendChild(end);
    main.insertBefore(bar, main.firstChild);

    fetch('/api/demo/session', { credentials: 'include', cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d || !d.expires_at) return;
        txt.textContent = tr('No real FIRO.') + ' ' + tr('Deleted in') + ' ' + hoursLeft(d.expires_at) + 'h';
      }).catch(function () {});

    keyButton('spark-viewkey-input', 'spark');
    keyButton('xp-input', 'xpub');
    webhookLog();
    mintTools();
    mintsHint();
  }

  function keyButton(inputId, kind) {
    var input = document.getElementById(inputId);
    if (!input || input.dataset.dmKey) return;
    input.dataset.dmKey = '1';
    var b = el('button', 'dm-key', tr('Use demo key'));
    b.type = 'button';
    b.addEventListener('click', function () {
      fetch('/api/demo/keys', { credentials: 'include', cache: 'no-store' })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          input.value = kind === 'spark' ? d.spark_view_key : d.xpub;
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.focus();
        }).catch(function () {});
    });
    input.insertAdjacentElement('afterend', b);
  }

  function checkout() {
    var id = path.split('/')[2];
    var token = new URLSearchParams(location.search).get('t') || '';
    if (!id || id === 'preview' || !token) return;
    var box = el('div', 'dm-pay');
    var head = el('div', 'dm-pay-head');
    head.appendChild(el('span', 'dm-tag', tr('Demo')));
    head.appendChild(el('span', 'dm-txt', tr('No real FIRO. Pay with one tap.')));
    box.appendChild(head);
    var row = el('div', 'dm-pay-row');
    var full = el('button', 'dm-btn dm-btn-main', tr('Simulate payment'));
    var part = el('button', 'dm-btn', tr('Pay half'));
    full.type = part.type = 'button';
    row.appendChild(full);
    row.appendChild(part);
    box.appendChild(row);
    var note = el('div', 'dm-note');
    box.appendChild(note);
    box.hidden = true;
    document.body.appendChild(box);

    var watch = setInterval(function () {
      var step = document.getElementById('step-payment');
      var stripeReady = step && step.offsetParent !== null;
      var themed = document.querySelector('#v2-themes .theme.on');
      var emailStep = document.getElementById('step-email');
      var asking = emailStep && emailStep.offsetParent !== null;
      box.hidden = !(stripeReady || (themed && !asking));
      document.body.classList.toggle('dm-has-pay', !box.hidden);
    }, 600);

    function send(mode) {
      full.disabled = part.disabled = true;
      post('/api/demo/simulate/' + encodeURIComponent(id) + '?t=' + encodeURIComponent(token), { mode: mode })
        .then(function (d) {
          if (!d._ok) {
            note.textContent = d.detail || tr('Could not send.');
            full.disabled = part.disabled = false;
            return;
          }
          note.textContent = mode === 'half' ? tr('Half sent. Waiting for the rest.') : tr('Sent. Confirming…');
          full.disabled = part.disabled = mode !== 'half';
        }).catch(function () { full.disabled = part.disabled = false; });
    }
    full.addEventListener('click', function () { send('full'); });
    part.addEventListener('click', function () { send('half'); });

    var tries = 0;
    function showResult(r) {
      clearInterval(watch);
      row.remove();
      box.hidden = false;
      document.body.classList.add('dm-has-pay');
      note.className = 'dm-note dm-result';
      note.textContent = '';
      var line = el('span', '', '');
      if (!r.configured) {
        line.textContent = tr('Paid. No webhook set.') + ' ';
        var a = el('a', 'dm-link', tr('Add one'));
        a.href = '/dashboard#api';
        line.appendChild(a);
      } else if (!r.delivery) {
        line.textContent = tr('Paid. Sending to your webhook…');
      } else if (r.delivery.ok) {
        line.textContent = tr('Paid. Sent to your webhook') + ' · ' + r.delivery.status_code;
      } else {
        line.className = 'dm-bad';
        line.textContent = tr('Paid. Webhook failed') + ' · ' + (r.delivery.status_code || r.delivery.error || '');
      }
      note.appendChild(line);
    }

    var poll = setInterval(function () {
      fetch('/api/demo/webhook-result/' + encodeURIComponent(id) + '?t=' + encodeURIComponent(token), { cache: 'no-store' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (d) {
          if (!d) return;
          if (d.status === 'expired' || d.status === 'cancelled') {
            clearInterval(poll); clearInterval(watch);
            box.remove();
            document.body.classList.remove('dm-has-pay');
            return;
          }
          if (d.status !== 'confirmed') return;
          showResult(d);
          tries++;
          if (!d.configured || d.delivery || tries > 6) clearInterval(poll);
        }).catch(function () {});
    }, 2500);
  }

  function mintsHint() {
    var tab = document.getElementById('t-mints');
    if (!tab || tab.querySelector('.dm-inline')) return;
    var box = el('div', 'dm-inline');
    box.appendChild(el('span', 'dm-tag', tr('Demo')));
    box.appendChild(el('span', 'dm-txt', tr('Connect the demo xpub in Wallet, make a transparent invoice and pay it. Then open the payment to simulate a mint.')));
    var head = tab.querySelector('.ph');
    if (head && head.nextSibling) tab.insertBefore(box, head.nextSibling);
    else tab.appendChild(box);
  }

  function mintTools() {
    var target = document.getElementById('pv-mnt');
    if (!target) return;
    var timer = null;
    function current() { return typeof window._pvId_cur === 'function' ? window._pvId_cur() : null; }
    function refresh(id) { if (typeof window._pvMints === 'function' && id === current()) window._pvMints(id); }
    function check() {
      var id = current();
      var old = document.querySelector('.dm-mint');
      if (!id) { if (old) old.remove(); return; }
      fetch('/api/spark-mints/payments/' + encodeURIComponent(id), { credentials: 'include', cache: 'no-store' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (d) {
          var o = document.querySelector('.dm-mint');
          var ready = d && d.items && d.items.length && d.items[0].state === 'not_minted';
          if (!ready || id !== current()) { if (o) o.remove(); return; }
          if (o && o.dataset.id === id) return;
          if (o) o.remove();
          var box = el('div', 'dm-inline dm-mint');
          box.dataset.id = id;
          box.appendChild(el('span', 'dm-tag', tr('Demo')));
          box.appendChild(el('span', 'dm-txt', tr('In a real store you mint in your own wallet. Try it here:')));
          var row = el('div', 'dm-pay-row');
          [['full', 'Simulate mint', true], ['partial', 'Mint part', false], ['other', 'Mint to another wallet', false]].forEach(function (k) {
            var b = el('button', 'dm-btn' + (k[2] ? ' dm-btn-main' : ''), tr(k[1]));
            b.type = 'button';
            b.addEventListener('click', function () {
              row.querySelectorAll('button').forEach(function (x) { x.disabled = true; });
              post('/api/demo/mint/' + encodeURIComponent(id), { kind: k[0] }).then(function (res) {
                box.remove();
                refresh(id);
                clearInterval(timer);
                var n = 0;
                timer = setInterval(function () { n += 1; refresh(id); if (n > 8 || id !== current()) clearInterval(timer); }, 8000);
              });
            });
            row.appendChild(b);
          });
          box.appendChild(row);
          var sec = document.getElementById('pv-mnt-sec');
          if (sec) sec.appendChild(box);
        }).catch(function () {});
    }
    new MutationObserver(function () { check(); }).observe(target, { childList: true });
  }

  function webhookLog() {
    var input = document.getElementById('webhook-url');
    var card = input && input.closest('.card');
    if (!card || card.querySelector('.dm-log')) return;
    var wrap = el('div', 'dm-log');
    var head = el('div', 'dm-log-head');
    head.appendChild(el('b', '', tr('Recent deliveries')));
    var refresh = el('button', 'dm-end', tr('Refresh'));
    refresh.type = 'button';
    head.appendChild(refresh);
    wrap.appendChild(head);
    var list = el('div', 'dm-log-list');
    wrap.appendChild(list);
    card.appendChild(wrap);

    function ago(iso) {
      var s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
      if (s < 60) return s + 's';
      if (s < 3600) return Math.round(s / 60) + 'm';
      return Math.round(s / 3600) + 'h';
    }

    function load() {
      fetch('/api/demo/webhooks', { credentials: 'include', cache: 'no-store' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (d) {
          if (!d) return;
          list.textContent = '';
          if (!d.deliveries.length) {
            list.appendChild(el('div', 'dm-empty', d.configured ? tr('Nothing sent yet. Pay a checkout to see it here.') : tr('Save an endpoint, then pay a checkout.')));
            return;
          }
          d.deliveries.forEach(function (x) {
            var item = el('details', 'dm-log-item');
            var sum = el('summary', '');
            sum.appendChild(el('span', 'dm-code ' + (x.ok ? 'ok' : 'bad'), x.status_code ? String(x.status_code) : '—'));
            sum.appendChild(el('span', 'dm-ev', x.event));
            sum.appendChild(el('span', 'dm-ago', ago(x.created_at)));
            item.appendChild(sum);
            if (x.error) item.appendChild(el('div', 'dm-err', x.error));
            var pre = el('pre', 'dm-pre');
            try { pre.textContent = JSON.stringify(JSON.parse(x.payload), null, 2); } catch (e) { pre.textContent = x.payload || ''; }
            item.appendChild(pre);
            list.appendChild(item);
          });
        }).catch(function () {});
    }
    refresh.addEventListener('click', load);
    load();
    setInterval(function () { if (card.offsetParent !== null && !list.querySelector('details[open]')) load(); }, 6000);
  }

  function start() {
    if (path === '/dashboard' || path.indexOf('/dashboard/') === 0) dashboard();
    else if (path.indexOf('/invoice/') === 0) checkout();
  }

  installNumericText();

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
