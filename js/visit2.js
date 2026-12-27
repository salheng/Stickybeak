/*
 * Stickybeak second visit: "Check my replies".
 * Signs in again with temporary access, finds the person's Stickybeak requests, finds replies sent to
 * their +stickybeak address, sorts them with simple rules, drafts follow-ups, sends them in the same
 * thread, then removes our access and clears the page.
 *
 * Rules kept here:
 *  - The summary email is only trusted if Gmail's own Authentication-Results shows DKIM pass for our
 *    exact domain. Companies come from our own list; links and addresses in the summary are never used.
 *  - Only email sent to the +stickybeak address, or with one of our request references in its subject, is
 *    searched. (Automatic replies go back to the plain address, not the +stickybeak one.) A company's
 *    other inbox mail is only searched when the person presses "Check my inbox for this company".
 *  - A request is only sent again to an address the person can see and change. One taken from a reply is
 *    filled in for them only when it is at the same business; never a personal mailbox.
 *  - Links in replies are never opened. Reply text is only shown with textContent.
 *  - "Deleted" is never guessed. Unclear replies are shown to the person to decide.
 *  - One follow-up per company per visit, never sent twice.
 */
(function () {
  'use strict';
  var A = window.DBApp, DB = window.DB;
  if (!A) return;
  var CFG = A.CFG, DEMO = A.DEMO, $ = A.$, el = A.el, clear = A.clear, plural = DB.plural;
  var READ = 'https://www.googleapis.com/auth/gmail.readonly';
  var SEND = 'https://www.googleapis.com/auth/gmail.send';
  var DAY = 864e5;
  // The updated summary needs our service; hidden in a build without it.
  function serviceOn() { return !!DEMO || window.DBService.configured(); }
  var SUMMARY_DOMAIN = DEMO ? 'stickybeak.example' : String(CFG.SUMMARY_DOMAIN || '').toLowerCase();
  var GROUPS = [
    ['needs', 'They need something', 'Answer with details we already have. We never send ID.'],
    ['weak', 'Sent to the wrong kind of address', 'These went to a marketing, automatic or job-site address, because it was the only one we found. If our list now has their privacy address, we send the same request there.'],
    ['moved', 'Went to the wrong inbox', 'An automatic reply said the person has left, nobody reads that mailbox, or another team handles it. Send the same request to the right address.'],
    ['refused', 'They said no', 'Some businesses must keep records by law. Ask them to delete everything else, and the rest when the time is up.'],
    ['unsure', 'Not sure: you tell us', 'We couldn’t tell what these replies mean. Read them and choose.'],
    ['promised', 'They said they will', 'They’ve agreed but haven’t confirmed it’s done. After 30 days we ask them to confirm.'],
    ['noreply', 'No reply yet', 'A polite chase-up, if it’s been at least 7 days.'],
    ['bounced', 'Didn’t arrive', 'The email bounced. The address may be out of date. Check the business’s website for a current one.'],
    ['deleted', 'They say it’s deleted', 'Nothing more to do. Keep their reply in case you need it.'],
    ['nothing', 'They hold nothing on you', 'They looked and found no account or details. Nothing more to do.'],
    ['notsent', 'Not sent last time', 'These requests didn’t go out. Start again from the home page to send them.']
  ];
  var STATUS_OPTIONS = [['deleted', 'They deleted it'], ['promised', 'They said they will'], ['nothing', 'They hold nothing'], ['needs', 'They need something'],
    ['moved', 'Wrong inbox'], ['refused', 'They said no'], ['noreply', 'Still waiting']];
  // 'weak' is never chosen by the person: it comes from the address the request went to.

  var S, V, idx, byId = {};

  $('checkReplies').onclick = startCheck;
  $('checkStop').onclick = function () { if (S && S.gmail && S.gmail.stop) S.gmail.stop(); V && (V.stopped = true); A.revoke(); A.show('start'); };
  $('again2').onclick = function () { A.wipe(); };
  $('checkFinish').onclick = function () { finish(); };
  $('sendAll').onclick = sendAll;

  function step(text, frac) {
    $('checkStep').textContent = text;
    var bar = $('prog2').firstElementChild;
    bar.style.transform = 'scaleX(' + Math.max(0, Math.min(1, frac)) + ')';
    $('prog2').setAttribute('aria-valuenow', Math.round(frac * 100));
  }

  /* ---------- Sign in again (temporary, read only) ---------- */

  function startCheck() {
    $('connectErr').textContent = '';
    if (A.LIMITED) { $('connectErr').textContent = 'Checking replies needs full read access, which this build doesn’t ask for.'; return; }
    S = A.fresh();
    S.mode = 'check';
    S.provider = 'google'; // Check my replies is Gmail only for now
    A.resetShare();
    V = { requests: [], source: '', fakeIgnored: 0, followSent: {}, queue: null, sendClient: null, bounces: 0 };
    if (DEMO) { S.gmail = A.newClient('second'); return run(); }
    if (!CFG.GOOGLE_CLIENT_ID) { $('connectErr').textContent = 'This copy of Stickybeak isn’t set up for Gmail yet.'; return; }
    if (!(window.google && google.accounts && google.accounts.oauth2)) {
      A.loadGis().then(function () { $('connectErr').textContent = 'Ready. Press Check my replies again.'; }, function () { $('connectErr').textContent = 'Google’s sign-in didn’t load.'; });
      return;
    }
    google.accounts.oauth2.initTokenClient({
      client_id: CFG.GOOGLE_CLIENT_ID, scope: READ,
      callback: function (resp) {
        if (resp.error || !google.accounts.oauth2.hasGrantedAllScopes(resp, READ)) {
          if (resp.access_token) { S.token = resp.access_token; A.revoke(); }
          $('connectErr').textContent = 'Google didn’t give read access, so we couldn’t check your replies. Nothing was read.';
          return;
        }
        S.token = resp.access_token;
        S.tokenExpires = Date.now() + (resp.expires_in || 3600) * 1000;
        S.gmail = new window.GmailClient({ getToken: function () { return S.token; }, concurrency: 4, rate: CFG.REQUESTS_PER_SECOND || 35 });
        run();
      },
      error_callback: A.tokenError('read')
    }).requestAccessToken();
  }

  /* ---------- Find requests and replies ---------- */

  function run() {
    A.show('check');
    $('checkTitle').textContent = 'Checking your replies';
    $('checkLede').textContent = 'We only look for your Stickybeak requests and their replies, then remove our access.';
    $('checkProgress').hidden = false;
    $('checkActs').hidden = true; $('checkDone').hidden = true; $('sum2Label').hidden = !serviceOn();
    clear($('checkGroups')); $('checkErr').textContent = ''; $('checkSource').textContent = '';
    A.renderShare($('checkShare'));
    A.setConn();
    step('Starting', 0.02);
    A.dataReady.then(function (list) {
      S.companies = list;
      idx = DB.domainIndex(list);
      list.forEach(function (c) { byId[c.id] = c; });
      return S.gmail.profile();
    }).then(function (p) {
      S.user.email = String(p.emailAddress || '').toLowerCase();
      V.plus = DB.plusAddress(S.user.email);
      A.setConn();
      step('Looking for your Stickybeak summary', 0.1);
      return findSummary();
    }).then(function (summary) {
      step('Looking for your requests in Sent mail', 0.3);
      return findSent().then(function (sent) { buildRequests(summary, sent); });
    }).then(function () {
      if (V.stopped) return;
      if (!V.requests.length) {
        A.revoke();
        A.problem('We couldn’t find any Stickybeak requests', 'We didn’t find a Stickybeak summary or any Stickybeak requests in your Sent mail. We’ve disconnected Gmail.', 'If you sent them from a different Gmail address, sign in with that one.', 'Back to the start');
        return;
      }
      step('Looking for replies in your Stickybeak folder', 0.55);
      return findReplies().then(findBounces).then(function () {
        if (V.stopped) return;
        step('Done', 1);
        render();
      });
    }).catch(function (err) {
      if (err && err.code === 'stopped') return;
      A.revoke();
      A.problem('Something went wrong', 'We couldn’t finish checking your replies. We’ve disconnected Gmail and nothing was saved.', '(' + ((err && err.message) || 'unknown error') + ')');
    });
  }

  // Newest summary (first or update) that Gmail says is DKIM-signed by our exact domain. Anything else is ignored.
  // Only names, dates and references are read from it. Its links and addresses are never used.
  function findSummary() {
    if (!SUMMARY_DOMAIN) return Promise.resolve(null);
    var subjects = window.DBSummary.SUBJECTS.map(function (x) { return '"' + x + '"'; }).join(' OR ');
    var q = 'from:@' + SUMMARY_DOMAIN + ' subject:(' + subjects + ')';
    return S.gmail.search(q, 10).then(function (r) {
      var ids = r.ids.map(function (m) { return m.id; });
      var i = 0;
      function next() {
        if (i >= ids.length) return null;
        return S.gmail.read(ids[i++]).then(function (m) {
          if (!DB.trustedSummary(m.headers, SUMMARY_DOMAIN)) { V.fakeIgnored++; return next(); }
          var parsed = window.DBSummary.parse(m.text);
          return parsed ? { items: parsed.items, failed: parsed.failed, date: m.date } : next();
        });
      }
      return next();
    });
  }

  // Our sent requests, found by their [DB-XXXXX] reference. Needed to reply in the same thread.
  function findSent() {
    return S.gmail.search('in:sent subject:"Privacy request"', 200).then(function (r) {
      var out = {}, i = 0, ids = r.ids;
      function next() {
        if (i >= ids.length || V.stopped) return out;
        step('Reading your sent requests (' + (i + 1) + ' of ' + ids.length + ')', 0.3 + 0.2 * (i / ids.length));
        return S.gmail.read(ids[i++].id).then(function (m) {
          var ref = DB.refIn(m.subject);
          if (ref && !out[ref]) out[ref] = m;
          return next();
        });
      }
      return next();
    });
  }

  function companyForAddress(addr) {
    var f = DB.parseFrom(addr);
    if (!f) return null;
    var exact = S.companies.filter(function (c) { return c.privacyEmail && c.privacyEmail.toLowerCase() === f.email; })[0];
    return exact || DB.matchCompany(f.domain, idx);
  }
  function companyByName(name) {
    var n = String(name || '').toLowerCase();
    return n ? S.companies.filter(function (c) { return c.name.toLowerCase() === n; })[0] || null : null;
  }
  // A business that isn't on our list: the address the person actually emailed, and its name.
  function synthetic(name, addr) {
    var f = DB.parseFrom(addr);
    var nm = window.DBSummary.cleanName(name || (f && f.name) || (f ? window.DBFind.nameFromDomain(f.domain) : '') || 'This business');
    return { id: 'x:' + (f ? f.email : nm.toLowerCase()), name: nm, domains: f ? [f.domain] : [], privacyEmail: f ? f.email : '', requestFormUrl: null, synthetic: true };
  }

  function isoDay(ts) { return new Date(ts).toISOString().slice(0, 10); }

  function buildRequests(summary, sent) {
    var list = [];
    function fromSent(m) {
      var ch = DB.choiceFromSubject(m.subject) || { choice: 'delete', guest: false };
      return ch.guest ? 'guest' : ch.choice;
    }
    if (summary) {
      V.source = 'summary';
      summary.items.forEach(function (it) {
        var m = sent[it.ref] || null;
        // Our own list first, matched by name; otherwise who the Sent request actually went to.
        var c = companyByName(it.name) || (m && companyForAddress(m.to)) || synthetic(it.name, m ? m.to : '');
        var ask = it.section === 'strip' || it.section === 'delete' ? it.section : m ? fromSent(m) : 'delete';
        list.push({ ref: it.ref, company: c, ask: ask, date: it.date, status: 'sent', sent: m, missing: !m });
      });
      (summary.failed || []).forEach(function (name, k) {
        list.push({ ref: 'failed-' + k, company: companyByName(name) || synthetic(name, ''), ask: 'delete', date: isoDay(summary.date), status: 'failed', sent: null });
      });
    } else {
      V.source = 'sent';
      Object.keys(sent).forEach(function (ref) {
        var m = sent[ref];
        // Prefer the company we can tell from the address it went to; never trust names in the email.
        var c = companyForAddress(m.to) || synthetic('', m.to);
        list.push({ ref: ref, company: c, ask: fromSent(m), date: isoDay(m.date), status: 'sent', sent: m });
      });
    }
    V.requests = list.map(function (r) {
      r.replies = []; r.result = null; r.follow = null; r.followOn = false; r.bounce = null;
      weakCheck(r);
      r.shared = !!(r.sent && A.review() && String(r.sent.replyTo || '').toLowerCase().indexOf(A.review()) !== -1);
      return r;
    });
    var fake = V.fakeIgnored ? ' We ignored ' + plural(V.fakeIgnored, 'email', 'emails') + ' that looked like a Stickybeak summary but wasn’t from us.' : '';
    $('checkSource').textContent = (V.source === 'summary' ? 'We found your Stickybeak summary.' : 'We didn’t find a summary we could trust, so we used your Sent mail.') + fake;
  }

  /*
   * A request that went to a marketing, automatic or job-site address (never a personal one: those were typed on purpose).
   * r.weak is what's wrong with the address. r.better is the business's privacy address, if our list has one now:
   * found by the address's web address, or by the business name we put on the To line for job-site sends.
   */
  function weakCheck(r) {
    r.weak = ''; r.better = null;
    var f = r.sent && DB.parseFrom(r.sent.to);
    if (!f) return;
    var issue = window.DBFind.addressIssue(f.email);
    if (!issue || issue === 'personal') return;
    r.weak = issue;
    var F = window.DBFind, c = r.company;
    var hit = !c.synthetic ? c : F.isPlatform(f.domain) ? F.companyByName(f.name || c.name, S.companies) : DB.matchCompany(f.domain, idx);
    var dir = !hit && !F.isPlatform(f.domain) ? (S.contactDir || {})[DB.baseDomain(f.domain)] : null;
    var email = String((hit && hit.privacyEmail) || (dir && dir.privacyEmail) || '').toLowerCase();
    if (email && DB.isEmail(email) && email !== f.email && !F.addressIssue(email)) r.better = { email: email, name: (hit || dir).name };
    if (r.better && c.synthetic && hit) r.company = Object.assign({}, c, { name: hit.name });
  }

  function after(dateIso) {
    var d = new Date(Date.parse(dateIso + 'T00:00:00Z') - DAY);
    return d.getUTCFullYear() + '/' + (d.getUTCMonth() + 1) + '/' + d.getUTCDate();
  }

  // Email sent to the +stickybeak address, plus anything with one of our references in its subject: automatic
  // replies ("I've left", "this mailbox isn't monitored") go back to the plain address and would be missed.
  function findReplies() {
    var since = V.requests.reduce(function (a, r) { return r.date < a ? r.date : a; }, '9999-12-31');
    var tail = ' after:' + after(since);
    var was = DB.plusAddress(S.user.email, DB.OLD_TAG); // replies to requests sent under the old name
    var queries = ['(to:' + V.plus + ' OR deliveredto:' + V.plus + ' OR to:' + was + ' OR deliveredto:' + was + ')' + tail].concat(
      DB.refFilterQueries(V.requests.map(function (r) { return r.ref; })).map(function (q) { return q + ' -in:sent -in:drafts' + tail; }));
    var seen = {}, ids = [];
    function gather(k) {
      if (k >= queries.length || V.stopped) return Promise.resolve();
      return S.gmail.search(queries[k], 200).then(function (r) {
        r.ids.forEach(function (m) { if (!seen[m.id]) { seen[m.id] = true; ids.push(m); } });
        return gather(k + 1);
      }, function (err) { if (k === 0 || (err && err.code === 'stopped')) throw err; return gather(k + 1); });
    }
    return gather(0).then(function () {
      var i = 0;
      function next() {
        if (i >= ids.length || V.stopped) return;
        step('Reading replies (' + (i + 1) + ' of ' + ids.length + ')', 0.55 + 0.4 * (i / ids.length));
        return S.gmail.read(ids[i++].id).then(function (m) { attach(m); return next(); });
      }
      return next();
    });
  }

  // "Couldn't deliver" notices only mention our reference, so they're found by sender and matched by reference.
  function findBounces() {
    var withSent = V.requests.filter(function (r) { return r.sent; });
    if (!withSent.length) return;
    var since = withSent.reduce(function (a, r) { return r.date < a ? r.date : a; }, '9999-12-31');
    return S.gmail.search('from:(mailer-daemon OR postmaster) after:' + after(since), 50).then(function (r) {
      var i = 0, ids = r.ids;
      function next() {
        if (i >= ids.length || V.stopped) return;
        return S.gmail.read(ids[i++].id).then(function (m) {
          var ref = DB.refIn(m.subject) || DB.refIn(m.text);
          var req = ref && V.requests.filter(function (x) { return x.ref === ref; })[0];
          // A notice from before the request was last sent is about the old address, not the new one.
          if (req && !req.bounce && !(req.sent && m.date < req.sent.date - 60000)) { req.bounce = { date: m.date }; V.bounces++; }
          return next();
        });
      }
      return next();
    });
  }

  // Which request a reply belongs to: its reference, then its thread, then the sender's domain.
  function attach(m, onlyReq) {
    var f = DB.parseFrom(m.from);
    if (!f || f.email === S.user.email || /^(mailer-daemon|postmaster)@/.test(f.email)) return false;
    var ref = DB.refIn(m.subject);
    var req = onlyReq || V.requests.filter(function (r) { return r.ref === ref; })[0] ||
      V.requests.filter(function (r) { return r.sent && r.sent.threadId === m.threadId; })[0];
    if (!req) {
      var c = DB.matchCompany(f.domain, idx);
      req = c && V.requests.filter(function (r) { return r.company.id === c.id; })[0] ||
        V.requests.filter(function (r) { return r.company.synthetic && r.company.domains.indexOf(f.domain) !== -1; })[0];
    }
    if (!req || req.replies.some(function (x) { return x.id === m.id; })) return false;
    req.replies.push(m);
    return true;
  }

  /* ---------- Sorting ---------- */

  function classify(req) {
    if (req.status === 'failed') return { status: 'notsent' };
    // Replies from before the request was last sent belong to the old address.
    var replies = req.replies.filter(function (m) { return !req.sent || m.date >= req.sent.date - 60000; })
      .sort(function (a, b) { return b.date - a.date; });
    // A weak address with no real answer: the address is the problem, whether it bounced or just went quiet.
    if (!replies.length && req.weak) return { status: 'weak', bounced: !!req.bounce };
    if (!replies.length && req.bounce) return { status: 'bounced' };
    if (!replies.length) return { status: 'noreply', received: false };
    // The newest reply that says something. An automatic "we got it" means still waiting.
    var ticket = '';
    for (var i = 0; i < replies.length; i++) {
      var c = DB.classifyReply(replies[i]);
      ticket = ticket || c.ticket || '';
      if (c.status !== 'received') { c.reply = replies[i]; c.ticket = c.ticket || ticket; return c; }
    }
    if (req.weak) return { status: 'weak', reply: replies[0] }; // only an automatic "we got it" came back
    return { status: 'noreply', received: true, reply: replies[0], ticket: ticket };
  }

  function hostOf(addr) { var f = DB.parseFrom(addr); return f ? f.domain : ''; }
  function sentTo(req) { var f = req.sent && DB.parseFrom(req.sent.to); return (f && f.email) || req.company.privacyEmail || ''; }
  function personalBox(addr) { return !!addr && window.DBFind.isShared(String(addr).split('@')[1] || ''); }
  // The member number the person gave in the request, so the business never has to ask for it again.
  function memberIn(req) {
    // "My member number is X." in the current wording (customer, frequent flyer and so on too); "Member number: X" in the first one.
    var text = req.sent ? String(req.sent.text || '') : '';
    var m = text.match(/\bMy [A-Za-z ]{0,40}number is ([^\r\n]{1,40}?)\.(?:\s|$)/) || text.match(/^Member number: ([^\r\n]{1,40})$/m);
    return m ? DB.cleanHeader(m[1]) : '';
  }
  // Web addresses in a reply are only shown (never opened), and only when they're on the business's own site.
  function ownLinks(req, res) {
    var F = window.DBFind, home = {};
    (req.company.domains || []).concat([hostOf(res.reply && res.reply.from), (sentTo(req).split('@')[1] || '')]).forEach(function (d) {
      if (d && !F.isShared(d)) home[F.orgDomain(d)] = true;
    });
    return (res.links || []).filter(function (u) {
      var h = (u.match(/^https:\/\/([a-z0-9.-]+)/i) || [])[1] || '';
      return h && home[F.orgDomain(h.toLowerCase())];
    }).slice(0, 2);
  }
  // Where a "wrong inbox" reply points. Our own listed privacy address first, then an address in the reply.
  function suggest(req, res) {
    var c = req.company, was = sentTo(req).toLowerCase();
    if (!c.synthetic && c.privacyEmail && c.privacyEmail.toLowerCase() !== was) return { email: c.privacyEmail.toLowerCase(), same: true, listed: true };
    return window.DBFind.redirectFor(res.addresses || [], { from: (DB.parseFrom(res.reply && res.reply.from) || {}).email, sentTo: was, user: S.user.email, domains: c.domains });
  }
  function redo(res) { return res.status === 'bounced' || res.status === 'moved' || res.status === 'weak'; }

  function draftFollow(req) {
    var res = req.result, c = req.company;
    var last = req.sent ? isoDay(req.sent.date) : req.date; // a request sent again counts from the day it was re-sent
    var days = DB.daysSince(last > req.date ? last : req.date);
    req.follow = null; req.followOn = false; req.note = ''; req.formOnly = false; req.formLink = ''; req.selfDone = false; req.resend = false; req.oaic = false; req.links = [];
    var opts = { noAccount: !!c.synthetic, member: memberIn(req), ticket: res.ticket || '', ask: req.ask, auto: !!res.received, segment: req.segment || '' };
    if (redo(res)) {
      if (res.status === 'moved') {
        req.links = ownLinks(req, res);
        if (req.newAddress === undefined) {
          var sg = suggest(req, res);
          req.suggested = sg;
          req.newAddress = sg && sg.same ? sg.email : '';
        }
      }
      if (res.status === 'weak' && req.newAddress === undefined) req.newAddress = req.better ? req.better.email : '';
      if (res.status === 'moved' && !req.newAddress && req.better && !req.movedTried) { req.movedTried = true; req.newAddress = req.better.email; }
      if (req.closed) { req.note = 'We couldn’t reach them. Nothing more to send.'; return; }
      if (req.newAddress && req.sent) {
        req.resend = true; req.followOn = true;
        // The same request with one opening line saying where it first went, and why it's coming again.
        req.follow = DB.followUp('resend', c, S.user, req,
          { original: req.sent.text, was: sentTo(req), noAccount: opts.noAccount, ask: req.ask, segment: opts.segment,
            why: res.status === 'bounced' ? 'bounce' : res.status === 'weak' ? req.weak : res.kind === 'left' ? 'left' : res.kind === 'unmonitored' ? 'unread' : res.kind === 'wrong' ? 'wrong' : 'other' });
      } else if (res.status === 'weak') req.note = 'We don’t know their privacy email yet. Our list keeps growing, so check again later.';
      return;
    }
    if (req.missing && res.status === 'noreply') { req.note = 'We couldn’t find this request in your Sent mail, so we can’t chase it up from here.'; return; }
    if (res.status === 'needs') {
      req.links = ownLinks(req, res);
      opts.asked = res.asked || [];
      req.follow = DB.followUp(res.need || 'info', c, S.user, req, opts);
      req.followOn = res.need !== 'self';
      if (res.need === 'confirm') req.note = 'They’re asking you to confirm before they go ahead. This reply says yes.';
      else if (res.need === 'self') {
        // Nothing goes until they've deleted it themselves and ticked the box: the follow-up says they have.
        req.selfDone = true;
        req.note = 'They say you can delete this yourself in your account or app. Do that first' + (!c.synthetic && c.deletePageUrl ? ', using the link below' : '') +
          '. Then tick the box, and this asks them to confirm that what they hold outside your account is gone too.';
      }
      else if (res.need === 'id') req.note = 'They asked for proof of identity. This offers another way to confirm it’s you. Never send ID by email.';
      else if (res.need === 'info') req.note = opts.asked.length ? 'They asked for more details: ' + opts.asked.join(', ').toLowerCase() + '. This gives them what we know. Add anything else you’re happy to share, but never ID numbers, card numbers or your date of birth.' :
        'They couldn’t find you or need more details. This gives them what we know.';
      else if (res.need === 'form') {
        // The form link sits next to the follow-up, so the person can use it instead.
        req.formLink = !c.synthetic && c.requestFormUrl ? c.requestFormUrl : '';
        req.note = 'They pointed to a form. This asks them to handle it from your email instead.' + (req.formLink ? ' Or use their form: the link is below.' : '');
      }
    } else if (res.status === 'refused') {
      opts.law = !!res.law;
      req.follow = DB.followUp('refused', c, S.user, req, opts);
      req.followOn = true;
      req.note = res.law ? 'They say the law makes them keep some records. That can be true: lenders, banks and betting sites must keep records for years. This asks which law, what they’re keeping and until when, and to delete everything else.' :
        'They said no without giving a reason. This asks again, and asks for the legal basis in writing.';
    } else if (res.status === 'promised') {
      var since = res.reply ? Math.floor((Date.now() - res.reply.date) / DAY) : days;
      if (since >= 30) { req.follow = DB.followUp('promised', c, S.user, req, opts); req.followOn = true; }
      else req.note = 'They said they’ll do it. If they haven’t confirmed in ' + plural(30 - Math.max(since, 0), 'day', 'days') + ', come back and we’ll ask them to.';
    } else if (res.status === 'deleted' && res.kept) {
      req.note = 'They deleted what they could and say the law makes them keep some records for now.';
    } else if (res.status === 'noreply') {
      if (!c.privacyEmail) { req.formOnly = !!c.requestFormUrl; req.follow = req.formOnly ? formText(req) : null; req.note = req.formOnly ? 'They take requests through a web form.' : ''; return; }
      // One chase-up, at day 30, whether they sent an automatic reply or nothing at all.
      var wait = 30;
      if (days >= wait) {
        req.follow = DB.followUp('chase', c, S.user, req, opts);
        req.followOn = !personalBox(sentTo(req));
        if (!req.followOn) req.note = 'This went to a personal mailbox. We no longer send to those, so the chase-up isn’t selected.';
      } else req.note = (res.received ? 'They’ve logged it' + (res.ticket ? ' (their reference ' + res.ticket + ')' : '') + '. ' : '') +
        'It’s only been ' + plural(Math.max(days, 0), 'day', 'days') + '. You can chase them up after ' + wait + ' days.';
    }
    // The OAIC is the regulator for Australian companies on our list. Government and education answer to others.
    if ((res.status === 'refused' || res.status === 'noreply' || res.status === 'promised') && DB.daysSince(req.date) >= 30 && DB.regionOf(c) === 'AU' && c.segment !== 'gov_edu') {
      req.oaic = true;
    }
  }

  // Text to paste into a company's own form.
  function formText(req) { return DB.followUp('webform', req.company, S.user, req, { noAccount: !!req.company.synthetic, segment: req.segment || '' }); }

  /* ---------- Show results ---------- */

  function render() {
    $('checkProgress').hidden = true;
    // A follow-up the person has typed into is left alone.
    V.requests.forEach(function (r) { r.result = r.result || classify(r); if (!r.edited || !r.follow) draftFollow(r); });
    $('checkTitle').textContent = plural(V.requests.length, 'request', 'requests') + ' checked';
    $('checkLede').textContent = 'Here’s where each one is up to. Read the replies, check the follow-ups, then press Send all.';
    var box = clear($('checkGroups'));
    if (!S.user.name) {
      box.appendChild(el('div', { class: 'field' }, el('label', { for: 'v2Name', text: 'Sign the follow-ups as' }),
        el('input', { id: 'v2Name', autocomplete: 'name', maxlength: 80, oninput: function (e) {
          S.user.name = DB.cleanHeader(e.target.value);
          V.requests.forEach(function (r) { if (r.follow && !r.edited) draftFollow(r); });
          V.requests.forEach(repaintRow);
        } })));
    }
    GROUPS.forEach(function (g) {
      var rows = V.requests.filter(function (r) { return r.result.status === g[0]; });
      if (!rows.length) return;
      box.appendChild(el('section', { class: 'group' }, A.headMore('h2', null, g[1], g[2]),
        el('div', { class: 'rows' }, rows.map(rowNode))));
    });
    updateActs();
  }

  function rowNode(req) {
    var row = el('article', { class: 'row reply', 'data-ref': req.ref });
    fillRow(row, req);
    return row;
  }
  function repaintRow(req) {
    var row = document.querySelector('#checkGroups [data-ref="' + req.ref + '"]');
    if (row) fillRow(clear(row), req);
  }

  function fillRow(row, req) {
    var c = req.company, res = req.result;
    var meta = req.status === 'failed' ? 'Didn’t send on ' + A.formatDate(req.date) + '.' :
      'Asked ' + A.formatDate(req.date) + ' (' + req.ref + ')' + (res.received ? '. They’ve confirmed they got it.' : '');
    row.append(el('div', null, el('h3', { text: c.name }), el('p', { class: 'meta', text: meta })));
    if (res.reply) {
      row.append(el('details', { class: 'preview' }, el('summary', { text: 'Read their reply' }),
        el('pre', { text: 'From: ' + res.reply.from + '\nDate: ' + new Date(res.reply.date).toLocaleString('en-AU') + '\nSubject: ' + res.reply.subject + '\n\n' + res.reply.text })));
      row.append(el('p', { class: 'meta', text: 'Links in replies aren’t opened. If you need one, check it carefully in Gmail first.' }));
    }
    if (res.status === 'unsure' || res.chosen) {
      row.append(el('fieldset', { class: 'yesno' }, el('legend', { text: 'What did they say?' }),
        STATUS_OPTIONS.map(function (o) {
          return el('label', null, el('input', { type: 'radio', name: 'st-' + req.ref, value: o[0], checked: res.chosen && res.status === o[0],
            onchange: function () {
              // Their choice, keeping what the reply itself contained (addresses, their reference, what they asked for).
              req.result = { status: o[0], need: o[0] === 'needs' ? (res.need || 'info') : '', reply: res.reply, chosen: true, kind: o[0] === 'moved' ? (res.kind || 'other') : '',
                addresses: res.addresses, links: res.links, ticket: res.ticket, asked: res.asked, law: res.law };
              req.edited = false; req.newAddress = undefined;
              draftFollow(req); render();
            } }), el('span', { text: o[1] }));
        })));
    }
    if (res.status === 'noreply' && !req.inboxChecked && !res.received) {
      row.append(el('button', { class: 'link', text: 'Check my inbox for this company', onclick: function () { checkInbox(req); } }));
    }
    if (redo(res)) {
      var moved = res.status === 'moved', weak = res.status === 'weak', sg = moved ? req.suggested : null, was = sentTo(req) || 'them';
      var aid = 'addr-' + req.ref, hint = el('small', { text:
        weak ? (req.better ? 'Their privacy address, from their own privacy page.' : 'If you know their privacy address, type it in.') :
        moved ? (sg && sg.listed ? 'Their privacy address, from their own privacy page.' :
          sg && sg.same ? 'This address was in their reply. Check it against the reply before sending.' :
          sg ? 'Their reply mentions ' + sg.email + ', which is at a different web address. Type it in only if you’re sure it’s theirs.' :
          'Their reply didn’t give another address. Look for “privacy” at the bottom of their website.') :
        c.synthetic ? 'From your emails, so it may be out of date.' : 'The address on our list. Tell us if you find a newer one.' });
      row.append(el('p', { class: 'meta', text: weak ?
        'Your request went to ' + was + ', ' + window.DBFind.ISSUE_WORDS[req.weak] + (res.bounced ? ', and it bounced.' : ', so it may never be read.') : moved ?
        (res.kind === 'left' ? 'The person at ' + was + ' has left, so nobody will act on your request there.' :
          res.kind === 'wrong' ? was + ' isn’t the team that handles this. They pointed somewhere else.' :
          res.kind === 'other' ? 'Your request needs to go somewhere other than ' + was + '.' :
          'Nobody reads ' + was + ', so your request won’t be acted on there.') :
        'Your email to ' + (c.privacyEmail || 'them') + ' came back undelivered on ' + A.formatDate(isoDay(req.bounce.date)) + '.' }));
      if (moved && !c.synthetic && c.requestFormUrl) row.append(el('div', { class: 'btnrow' },
        el('a', { class: 'btn sm', href: c.requestFormUrl, target: '_blank', rel: 'noreferrer', text: 'Open their web form' }),
        req.sent ? A.copyBtn('Copy text to paste', req.sent.text) : ''));
      if (!req.closed && req.sent) {
        row.append(el('div', { class: 'field' }, el('label', { for: aid, text: 'Send it again to a new address' }),
          el('input', { id: aid, type: 'email', maxlength: 120, autocomplete: 'off', value: req.newAddress || '', disabled: !!V.followSent[req.ref],
            onchange: function (e) {
              var v = DB.cleanHeader(e.target.value).toLowerCase();
              if (v && (!DB.isEmail(v) || window.DBFind.isNoReply(v))) { hint.textContent = 'Use a real address that a person reads, not a no-reply one.'; return; }
              if (v && v === sentTo(req).toLowerCase()) { hint.textContent = 'That’s the address it already went to.'; return; }
              req.newAddress = v; draftFollow(req); setTimeout(render, 0);
            } }), hint));
      }
      row.append(el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: !!req.closed, disabled: !!V.followSent[req.ref],
        onchange: function (e) { req.closed = e.target.checked; draftFollow(req); setTimeout(render, 0); } }), el('span', { text: 'They’ve closed or been sold' })));
    }
    (req.links || []).forEach(function (u) {
      row.append(el('p', { class: 'meta' }, 'Their reply points to their own site: ', el('code', { text: u }), ' ', A.copyBtn('Copy', u)));
    });
    if (req.inboxNote) row.append(el('p', { class: 'meta', text: req.inboxNote }));
    if (req.note) row.append(el('p', { class: 'meta', text: req.note }));
    if (req.oaic) row.append(el('p', { class: 'meta' }, 'It’s been over 30 days. If they refuse or ignore you, you can complain to the ',
      el('a', { href: 'https://www.oaic.gov.au/privacy/privacy-complaints', target: '_blank', rel: 'noreferrer', text: 'OAIC' }), ', the privacy regulator.'));
    if (req.selfDone && !req.company.synthetic && req.company.deletePageUrl) row.append(el('div', { class: 'btnrow' },
      el('a', { class: 'btn sm', href: req.company.deletePageUrl, target: '_blank', rel: 'noreferrer', text: 'Open their delete page' })));
    if (req.formLink) row.append(el('div', { class: 'btnrow' },
      el('a', { class: 'btn sm', href: req.formLink, target: '_blank', rel: 'noreferrer', text: 'Open their web form' }),
      A.copyBtn('Copy text to paste', DB.withTag(formText(req)))));
    if (req.follow && req.formOnly) {
      row.append(el('div', { class: 'btnrow' },
        el('a', { class: 'btn sm', href: req.company.requestFormUrl, target: '_blank', rel: 'noreferrer', text: 'Open their web form' }),
        A.copyBtn('Copy text to paste', DB.withTag(req.follow))));
    } else if (req.follow) {
      var tid = 'fu-' + req.ref;
      var sentState = V.followSent[req.ref];
      row.append(el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: req.followOn, disabled: !!sentState,
        onchange: function (e) { req.followOn = e.target.checked; updateActs(); } }), el('span', { text: req.resend ? 'Send the request again to ' + req.newAddress : req.selfDone ? 'I\u2019ve deleted it. Send this follow-up' : 'Send this follow-up' })));
      row.append(el('label', { class: 'vh', for: tid, text: 'Follow-up to ' + c.name }));
      row.append(el('textarea', { id: tid, value: req.follow, readOnly: !!sentState, oninput: function (e) { req.follow = e.target.value; req.edited = true; } }));
      row.append(el('p', { class: 'tagprev' }, 'Always added as the last line: ', el('b', { text: DB.tagLine() })));
      row.append(el('p', { class: 'status' + (sentState === 'sent' ? ' ok' : sentState ? ' bad' : ''), role: 'status',
        text: sentState ? statusText(sentState) : '' }));
    }
  }

  function statusText(st) {
    return { sending: 'Sending', sent: S.dryRun ? 'Would be sent (sending is off)' : 'Sent', failed: 'Not sent', unknown: 'Not sure it went. We won’t send it again.' }[st] || '';
  }

  // Only when pressed: that company's domains, since the request was sent.
  function checkInbox(req) {
    req.inboxChecked = true;
    req.inboxNote = 'Checking your inbox…';
    repaintRow(req);
    var q = window.GmailClient.fromQuery(req.company.domains) + ' after:' + after(req.date);
    var run = S.gmail.search ? S.gmail.search(q, 20) : Promise.resolve({ ids: [] });
    run.then(function (r) {
      return Promise.all(r.ids.slice(0, 20).map(function (m) { return S.gmail.read(m.id); }));
    }).then(function (msgs) {
      var added = 0;
      msgs.forEach(function (m) { if (attach(m, req)) added++; });
      req.result = classify(req);
      req.inboxNote = added ? 'Found ' + plural(added, 'email', 'emails') + ' from them in your inbox.' : 'Nothing from them in your inbox since you asked.';
      draftFollow(req);
      render();
    }, function (err) {
      req.inboxNote = 'We couldn’t check: ' + ((err && err.message) || 'unknown error') + '.';
      repaintRow(req);
    });
  }

  function chosen() { return V.requests.filter(function (r) { return r.follow && r.followOn && !r.formOnly && !V.followSent[r.ref]; }); }
  function updateActs() {
    var n = chosen().length;
    $('checkActs').hidden = false;
    S.dryRun = !DEMO && !CFG.SENDING_ENABLED;
    $('sendAll').textContent = n ? (S.dryRun ? 'Show what would be sent (' + n + ')' : 'Send all (' + n + ')') : 'Send all';
    $('sendAll').disabled = !n || (V.queue && V.queue.running);
    $('checkFinish').textContent = n ? 'Finish without sending' : 'Finish';
  }

  /* ---------- Send follow-ups in the same thread ---------- */

  function threadInfo(req) {
    var last = req.result && req.result.reply ? req.result.reply : req.sent;
    if (!last) return { threadId: '', inReplyTo: '', references: '' };
    var refs = (DB.cleanHeader(last.references || '') + ' ' + (last.messageId || '')).trim();
    return { threadId: (req.sent && req.sent.threadId) || last.threadId || '', inReplyTo: last.messageId || '', references: refs };
  }

  function sendAll() {
    var list = chosen();
    if (!list.length || (V.queue && V.queue.running)) return;
    if (!S.user.name) { $('checkErr').textContent = 'Add your name first, so the follow-ups are signed.'; var n = $('v2Name'); if (n) n.focus(); return; }
    if (A.needShareChoice($('checkShare'))) { $('checkErr').textContent = 'Please answer “Help make Stickybeak better?” first.'; return; }
    // Every follow-up is checked before it can go: length, no ID or card numbers, no blanks, and the Stickybeak line.
    var stuck = list.filter(function (r) { return DB.checkEmail(DB.withTag(r.follow), { resend: r.resend }).length; })[0];
    if (stuck) {
      $('checkErr').textContent = 'The follow-up to ' + stuck.company.name + ' can’t be sent yet. ' + DB.checkEmail(DB.withTag(stuck.follow), { resend: stuck.resend }).map(function (p) { return p.text; }).join(' ');
      var ta = $('fu-' + stuck.ref); if (ta) ta.focus();
      return;
    }
    var items = list.map(function (req) {
      var t = req.resend ? { threadId: '', inReplyTo: '', references: '' } : threadInfo(req);
      var test = DEMO ? null : DB.testRecipient(CFG.TEST_RECIPIENT, S.user.email);
      var to = test !== null ? test : req.resend ? req.newAddress : req.company.privacyEmail;
      var subject = req.resend ? DB.cleanHeader(req.sent.subject) : DB.reSubject(req.sent ? req.sent.subject : DB.subjectFor(req.ask === 'strip' ? 'strip' : 'delete', req.ask === 'guest', req.ref, !!req.company.synthetic));
      return { key: req.ref + ':followup:' + new Date().toISOString().slice(0, 10), req: req, to: to, subject: subject, body: DB.withTag(req.follow),
        thread: t, replyTo: DB.replyToList(S.user.email, A.shareAddress()) };
    });
    var go = function () {
      V.queue = new DB.SendQueue(items, sendOne);
      $('checkErr').textContent = '';
      updateActs();
      V.queue.run(function (e) {
        V.followSent[e.item.req.ref] = e.status === 'sending' ? 'sending' : e.status;
        repaintRow(e.item.req);
      }).then(function () {
        var c = V.queue.counts();
        if (c.failed) $('checkErr').textContent = plural(c.failed, 'follow-up was', 'follow-ups were') + ' not sent. Gmail refused them, so nothing went.';
        updateActs();
        finish();
      });
    };
    if (S.dryRun || DEMO) return go();
    withSend(go);
  }

  function sendOne(it) {
    if (V.followSent[it.req.ref] === 'sent' || V.followSent[it.req.ref] === 'unknown') return Promise.resolve(); // one per company per visit
    if (S.dryRun) return Promise.resolve();
    var raw = DB.rawForGmail(it.to, it.subject, it.body, { replyTo: it.replyTo, inReplyTo: it.thread.inReplyTo, references: it.thread.references });
    return S.gmail.send(raw, it.thread.threadId);
  }

  // Send permission, asked for only when they press Send. Must run straight from the click.
  function withSend(then) {
    if (!(window.google && google.accounts && google.accounts.oauth2)) { $('checkErr').textContent = 'Google’s sign-in isn’t loaded.'; return; }
    google.accounts.oauth2.initTokenClient({
      client_id: CFG.GOOGLE_CLIENT_ID, scope: SEND, include_granted_scopes: true, hint: S.user.email || undefined,
      callback: function (resp) {
        if (resp.error || !google.accounts.oauth2.hasGrantedAllScopes(resp, SEND)) {
          $('checkErr').textContent = 'You didn’t allow sending, so nothing was sent.';
          return;
        }
        S.token = resp.access_token;
        S.tokenExpires = Date.now() + (resp.expires_in || 3600) * 1000;
        then();
      },
      error_callback: function () { $('checkErr').textContent = 'The Google window closed before you finished. Nothing was sent.'; }
    }).requestAccessToken();
  }

  /* ---------- Finish: updated summary, shared replies, remove access ---------- */

  function finish() {
    $('checkActs').hidden = true;
    $('sum2Label').hidden = true;
    $('checkDone').hidden = false;
    $('summaryBox2').hidden = true;
    paintShareFwd();
    if (!V.pendingForward) removeAccess();
  }

  // The update summary: where each request is up to, with the original references and dates.
  var UPDATE_STATUS = { deleted: 'deleted', nothing: 'deleted', needs: 'needs', refused: 'refused', noreply: 'noreply', unsure: 'noreply', bounced: 'noreply', moved: 'noreply', weak: 'noreply', promised: 'noreply' };
  function updatePayload() {
    var items = V.requests.filter(function (r) { return r.status !== 'failed' && r.result && UPDATE_STATUS[r.result.status]; }).map(function (r) {
      var o = { ref: r.ref, ask: r.ask === 'strip' ? 'strip' : 'delete', date: r.date, status: UPDATE_STATUS[r.result.status] };
      if (r.company.synthetic) o.name = window.DBSummary.cleanName(r.company.name); else o.companyId = r.company.id;
      return o;
    });
    return { kind: 'update', firstName: window.DBSummary.cleanName(S.user.name).split(' ')[0], items: items, finish: [], folder: true, accessRemoved: S.revoked === true || DEMO, checkins: false };
  }
  function sendUpdate() {
    if (V.updateCtx || !serviceOn() || !$('sum2On').checked) return;
    V.updateCtx = { box: $('summaryBox2'), payload: updatePayload(), summary: true, checkins: false };
    A.deliverSummary(V.updateCtx);
  }

  function removeAccess() {
    var box = $('revokeBox2');
    box.className = 'revoke';
    if (DEMO) { box.textContent = 'In the real thing, your Gmail access would end here.'; sendUpdate(); return; }
    box.textContent = 'Disconnecting Gmail…';
    A.revoke(function (ok) {
      sendUpdate();
      clear(box);
      if (ok) {
        box.append(el('strong', { text: 'Gmail access is gone. ' }), 'Stickybeak can no longer read or send your email.' + (S.revokeChecked ? ' We checked: the old access no longer works.' : ''));
      } else {
        box.className = 'revoke bad';
        box.append(el('strong', { text: 'We couldn’t confirm Gmail access was removed. ' }), 'Remove Stickybeak in your ',
          el('a', { href: 'https://myaccount.google.com/permissions', target: '_blank', rel: 'noreferrer', text: 'Google account permissions' }), '.');
      }
    });
  }

  // For people who chose to share: replies that didn't reach our team, sent only when they press the button.
  function paintShareFwd() {
    var box = clear($('shareFwd'));
    var review = A.shareAddress(); // only if they said Yes on this visit too
    var missed = [];
    V.requests.forEach(function (r) {
      if (!r.shared) return;
      r.replies.forEach(function (m) {
        var reached = (String(m.to) + ',' + String(m.cc)).toLowerCase().indexOf(review) !== -1;
        if (!reached) missed.push({ req: r, msg: m });
      });
    });
    box.hidden = !(review && missed.length);
    if (box.hidden) return;
    V.pendingForward = true;
    var list = el('ul', { class: 'sum' }, missed.map(function (x) {
      return el('li', null, el('strong', { text: x.req.company.name + ': ' + x.msg.subject }),
        el('details', { class: 'preview' }, el('summary', { text: 'Exactly what we’d send' }),
          el('pre', { text: forwardBody(x) })));
    }));
    var btn = el('button', { class: 'btn', text: 'Send my replies to Stickybeak' });
    var skip = el('button', { class: 'btn alt', text: 'Don’t send them' });
    var status = el('p', { class: 'note', role: 'status' });
    box.append(el('h2', { text: 'Share these replies with our team?' }),
      el('p', { text: 'You chose to share replies. ' + plural(missed.length, 'reply', 'replies') + ' didn’t reach us. These are the exact emails we’d send, to ' + review + '. We delete them within 7 days.' }),
      list, el('div', { class: 'acts left' }, skip, btn), status);
    skip.onclick = function () { V.pendingForward = false; box.hidden = true; removeAccess(); };
    btn.onclick = function () {
      btn.disabled = skip.disabled = true;
      var go = function () {
        var q = new DB.SendQueue(missed.map(function (x) {
          var test = DEMO ? null : DB.testRecipient(CFG.TEST_RECIPIENT, S.user.email);
          return { key: 'fwd:' + x.msg.id, to: test !== null ? test : review, subject: 'Fwd: ' + DB.cleanHeader(x.msg.subject), body: forwardBody(x) };
        }), function (it) {
          if (S.dryRun) return Promise.resolve();
          return S.gmail.send(DB.rawForGmail(it.to, it.subject, it.body));
        });
        q.run().then(function () {
          var c = q.counts();
          status.textContent = S.dryRun ? 'Sending is off, so nothing was sent.' : plural(c.sent, 'reply', 'replies') + ' sent to our team.' + (c.failed + c.unknown ? ' Some didn’t go.' : '');
          V.pendingForward = false;
          removeAccess();
        });
      };
      if (S.dryRun || DEMO) go(); else withSend(go);
    };
  }

  function forwardBody(x) {
    return 'Shared by a Stickybeak user who chose to share replies. Delete within 7 days.\n\n---------- Forwarded message ----------\nFrom: ' +
      DB.cleanHeader(x.msg.from) + '\nDate: ' + new Date(x.msg.date).toUTCString() + '\nSubject: ' + DB.cleanHeader(x.msg.subject) + '\n\n' + x.msg.text;
  }
})();
