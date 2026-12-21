/*
 * Stickybeak core logic. No DOM, no network. Tested in Node (tests/).
 *
 * Everything that comes from an inbox is untrusted:
 *  - esc() before it goes into HTML
 *  - cleanHeader() before it goes into an email header
 * Simple pattern rules only. When unsure, leave a detail out.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DB = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- Safety helpers ---------- */

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // For anything that goes into an email header: no line breaks or control characters.
  function cleanHeader(s) {
    return String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

  // The part before @: letters, digits and . _ + - and a few rarer safe marks. Never ? & = # % / ' or spaces,
  // which could add a Cc or change a mailto: link.
  var EMAIL_RE = /^[A-Za-z0-9._+!*^`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
  function isEmail(s) { return EMAIL_RE.test(String(s || '')); }

  /* ---------- Senders and domains ---------- */

  var SECOND_LEVEL = ['com', 'net', 'org', 'gov', 'edu', 'asn', 'id', 'co', 'ac', 'on'];

  // Personal mailbox providers. Mail from these is from people, not companies,
  // unless it comes from an obviously automated address (noreply@iinet.net.au).
  var PERSONAL_DOMAINS = [
    'gmail.com', 'googlemail.com', 'outlook.com', 'outlook.com.au', 'hotmail.com', 'hotmail.com.au', 'live.com',
    'live.com.au', 'msn.com', 'yahoo.com', 'yahoo.com.au', 'icloud.com', 'me.com', 'mac.com', 'bigpond.com',
    'bigpond.net.au', 'optusnet.com.au', 'iinet.net.au', 'tpg.com.au', 'internode.on.net', 'westnet.com.au',
    'proton.me', 'protonmail.com', 'aol.com', 'gmx.com', 'fastmail.com', 'bigpond.com.au', 'ymail.com', 'dodo.com.au',
    'pm.me', 'fastmail.fm', 'zoho.com', 'mail.com', 'hey.com', 'tutanota.com', 'tuta.com', 'yandex.com', 'qq.com', '163.com',
    'netspace.net.au', 'ozemail.com.au', 'people.net.au', 'adam.com.au', 'aapt.net.au', 'internode.net.au'
  ];

  var SYSTEM_LOCAL = /^(no-?reply|do-?not-?reply|donotreply|notifications?|notify|alerts?|billing|accounts?|support|info|service|customer(service|care)?|welcome|hello|team|news|mail|email|statements?|bills?|admin|security|verify|verification|orders?|receipts?)([._+-].*)?$/;

  function parseFrom(header) {
    var h = String(header || '').trim();
    var lt = h.lastIndexOf('<'), gt = h.lastIndexOf('>');
    var m = lt !== -1 && gt > lt ? [h.slice(lt, gt + 1), h.slice(lt + 1, gt)] : null; // the address is the last <...>
    var email = (m ? m[1] : h).trim().replace(/^mailto:/i, '');
    var at = email.lastIndexOf('@');
    if (at < 1) return null;
    var domain = email.slice(at + 1).toLowerCase().replace(/[^a-z0-9.-]/g, '');
    if (!domain || domain.indexOf('.') === -1) return null;
    var name = m ? h.slice(0, lt).trim().replace(/^"(.*)"$/, '$1').trim() : '';
    return { name: name, email: email.toLowerCase(), domain: domain };
  }

  // email.coles.com.au -> coles.com.au ; e.qantas.com -> qantas.com
  function baseDomain(domain) {
    var parts = String(domain || '').toLowerCase().split('.').filter(Boolean);
    if (parts.length <= 2) return parts.join('.');
    var tld = parts[parts.length - 1], sld = parts[parts.length - 2];
    if (tld.length === 2 && SECOND_LEVEL.indexOf(sld) !== -1) return parts.slice(-3).join('.');
    return parts.slice(-2).join('.');
  }

  // The big mailbox brands under any country ending (yahoo.co.uk, hotmail.fr, outlook.co.nz).
  var PERSONAL_BRAND = /^(gmail|googlemail|outlook|hotmail|live|msn|yahoo|ymail|rocketmail|icloud|aol|protonmail|gmx)\.(com|net|[a-z]{2}|com?\.[a-z]{2})$/;
  function isPersonal(domain) {
    domain = String(domain || '').toLowerCase();
    var base = baseDomain(domain);
    return PERSONAL_DOMAINS.indexOf(domain) !== -1 || PERSONAL_DOMAINS.indexOf(base) !== -1 || PERSONAL_BRAND.test(base);
  }

  function isSystemSender(email) { return SYSTEM_LOCAL.test(String(email || '').split('@')[0]); }

  function domainIndex(companies) {
    var idx = {};
    companies.forEach(function (c) { (c.domains || []).forEach(function (d) { idx[d.toLowerCase()] = c; }); });
    return idx;
  }

  // Exact domain, then parent domains. Never matches on a suffix that isn't a whole label.
  function matchCompany(domain, idx) {
    var parts = String(domain || '').toLowerCase().split('.');
    for (var i = 0; i < parts.length - 1; i++) {
      var d = parts.slice(i).join('.');
      if (idx[d]) return idx[d];
    }
    return null;
  }

  /* ---------- Subject signals ---------- */

  function has(s, list) { s = String(s || '').toLowerCase(); return list.some(function (k) { return s.indexOf(k) !== -1; }); }

  var ACCOUNT_WORDS = ['welcome', 'verify your email', 'confirm your email', 'activate your account', 'account created',
    'your account', 'password', 'sign in', 'signed in', 'log in', 'login', 'new device', 'membership', 'member number',
    'thanks for joining', 'thank you for joining', 'thanks for signing up', 'thank you for signing up', 'registration'];
  var ORDER_WORDS = ['order confirm', 'your order', 'order #', 'order number', 'order no', 'receipt', 'tax invoice',
    'has shipped', 'has been shipped', 'on its way', 'delivered', 'ready for pick', 'ready to collect', 'click & collect',
    'click and collect', 'booking confirm', 'your booking', 'your tickets', 'e-ticket', 'itinerary', 'purchase'];

  var ID_WORDS = ['verify your identity', 'identity verification', 'verify your id', 'id check', 'id verification',
    'confirm your identity', 'identity check', 'proof of identity', '100 point', '100-point'];

  function subjectSignals(subject) {
    return { account: has(subject, ACCOUNT_WORDS), order: has(subject, ORDER_WORDS), id: has(subject, ID_WORDS) };
  }

  /* ---------- Grouping a scanned inbox ---------- */

  /*
   * messages: [{ id, from, to, subject, date (ms), listUnsubscribe (bool) }]
   * Returns { matched: [group], unmatched: [group] }, where a group is one company or one main domain.
   */
  function groupInbox(messages, companies, userEmail) {
    var idx = domainIndex(companies);
    var groups = {};
    var me = String(userEmail || '').toLowerCase();

    messages.forEach(function (m) {
      var from = parseFrom(m.from);
      if (!from || from.email === me) return;
      var personal = isPersonal(from.domain);
      if (personal && !isSystemSender(from.email)) return;
      var company = matchCompany(from.domain, idx);
      if (personal && !company) return;
      var key = company ? 'c:' + company.id : 'd:' + baseDomain(from.domain);
      var g = groups[key];
      if (!g) {
        g = groups[key] = {
          key: key, company: company, domain: company ? null : baseDomain(from.domain),
          names: {}, toNames: {}, count: 0, first: 0, last: 0, lastTransactional: 0,
          marketing: 0, orders: 0, accountSignals: 0, idChecks: 0, ids: { account: [], order: [], other: [] }
        };
      }
      g.count++;
      if (m.date) {
        g.first = g.first ? Math.min(g.first, m.date) : m.date;
        g.last = Math.max(g.last, m.date);
      }
      if (from.name) g.names[from.name] = (g.names[from.name] || 0) + 1;
      var toName = recipientName(m.to, me);
      if (toName) g.toNames[toName] = (g.toNames[toName] || 0) + 1;
      if (m.listUnsubscribe) g.marketing++;
      else if (m.date) g.lastTransactional = Math.max(g.lastTransactional, m.date);
      var sig = subjectSignals(m.subject);
      if (sig.order) { g.orders++; push(g.ids.order, m); }
      if (sig.account) { g.accountSignals++; push(g.ids.account, m); }
      if (sig.id) g.idChecks++;
      if (!sig.order && !sig.account && !m.listUnsubscribe) push(g.ids.other, m);
    });

    function push(list, m) {
      if (!m.id) return;
      list.push({ id: m.id, date: m.date || 0 });
    }

    var out = { matched: [], unmatched: [] };
    Object.keys(groups).forEach(function (k) {
      var g = groups[k];
      g.displayName = g.company ? g.company.name : top(g.names) || g.domain;
      g.recipientName = top(g.toNames);
      ['account', 'order', 'other'].forEach(function (t) { g.ids[t].sort(function (a, b) { return b.date - a.date; }); });
      delete g.names; delete g.toNames;
      (g.company ? out.matched : out.unmatched).push(g);
    });
    out.matched.sort(function (a, b) { return b.count - a.count; });
    out.unmatched.sort(function (a, b) { return b.count - a.count; });
    return out;
  }

  function top(counts) {
    var best = '', n = 0;
    Object.keys(counts).forEach(function (k) { if (counts[k] > n) { best = k; n = counts[k]; } });
    return best;
  }

  // "Alex Nguyen <alex@example.com>" -> "Alex Nguyen", only when the address is the user's.
  function recipientName(to, me) {
    if (!to || !me) return '';
    var parts = String(to).split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/);
    for (var i = 0; i < parts.length; i++) {
      var p = parseFrom(parts[i]);
      if (p && p.email === me && p.name && !/@/.test(p.name) && p.name.length <= 60) return cleanHeader(p.name);
    }
    return '';
  }

  // Which messages to open in full for one company: a few, most useful first.
  function bodiesToFetch(group, max) {
    max = max || 4;
    var seen = {}, out = [];
    [group.ids.account, group.ids.other, group.ids.order].forEach(function (list) {
      list.forEach(function (m) { if (out.length < max && !seen[m.id]) { seen[m.id] = true; out.push(m.id); } });
    });
    return out;
  }

  /* ---------- Details from message bodies ---------- */

  var MEMBER_RE = /\b(member(?:ship)?|rewards?|loyalty|frequent flyer|velocity|flybuys|everyday rewards|customer|account)\s*(?:card\s*)?(?:number|no\.?|num|#|id)\s*(?:is|:|#|-)?\s*([A-Z0-9](?:[A-Z0-9 -]{3,22}[A-Z0-9]))/gi;

  function luhn(digits) {
    var sum = 0, alt = false;
    for (var i = digits.length - 1; i >= 0; i--) {
      var n = +digits[i];
      if (alt) { n *= 2; if (n > 9) n -= 9; }
      sum += n; alt = !alt;
    }
    return sum % 10 === 0;
  }

  function looksUnsafe(value) {
    var digits = value.replace(/\D/g, '');
    if (digits.length >= 13 && digits.length <= 19 && luhn(digits)) return true; // card number
    if (/^0?4\d{8}$/.test(digits)) return true; // mobile number
    if (/^(19|20)\d{6}$/.test(digits)) return true; // date
    if (!/\d/.test(value)) return true; // words, not a number
    return false;
  }

  /*
   * texts: plain text of a few emails from ONE company.
   * Returns a membership number only if exactly one distinct value is found. Otherwise null.
   */
  function findMemberNumber(texts) {
    var values = {};
    texts.forEach(function (t) {
      var s = String(t || '');
      var m;
      MEMBER_RE.lastIndex = 0;
      while ((m = MEMBER_RE.exec(s))) {
        // Keep the leading tokens that look like an ID; stop at the first ordinary word.
        var tokens = m[2].replace(/\s+/g, ' ').trim().split(' '), keep = [];
        for (var i = 0; i < tokens.length; i++) {
          if (/[a-z]/.test(tokens[i]) || !/^[A-Z0-9-]+$/.test(tokens[i])) break;
          keep.push(tokens[i]);
        }
        while (keep.length && !/\d/.test(keep[keep.length - 1])) keep.pop();
        var v = keep.join(' ').replace(/-+$/, '');
        if (v.replace(/[\s-]/g, '').length < 5 || looksUnsafe(v)) continue;
        var k = v.replace(/[\s-]/g, '');
        if (!values[k]) values[k] = v;
      }
    });
    var keys = Object.keys(values);
    return keys.length === 1 ? values[keys[0]] : null;
  }

  var CARD_HINT = /\b(card|visa|mastercard|amex|ending|ends)\s+(?:in\s+|with\s+)?(?:x+|\*+|•+)?\s?\d{4}\b|\b(saved|stored) (card|payment method)/i;
  function hasSavedCardHint(texts) { return texts.some(function (t) { return CARD_HINT.test(String(t || '')); }); }

  function htmlToText(html) {
    return String(html || '')
      .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"')
      .replace(/[ \t]+/g, ' ');
  }

  /* ---------- Sorting companies into groups and choices ---------- */

  var YEAR = 365 * 24 * 3600 * 1000;

  // Returns 'safe' | 'guest' | 'active' | 'old'
  function classify(group, now) {
    var c = group.company;
    if (c && c.sensitive) return 'safe';
    if (group.orders > 0 && group.accountSignals === 0) return 'guest';
    var recent = Math.max(group.lastTransactional || 0, group.orders ? group.last : 0);
    return recent && now - recent < YEAR ? 'active' : 'old';
  }

  var DEFAULT_CHOICE = { active: 'strip', old: 'delete', guest: 'delete', org: 'strip', safe: 'skip', picked: 'strip' };

  /* ---------- Rules: set many businesses at once ---------- */

  /*
   * Each rule picks out some businesses and sets one choice for all of them.
   * Rules are checked from the top: the first one that fits a business decides.
   * Never changed by a rule: anything the person chose by hand, banks, insurers, health,
   * government and other sensitive businesses, and businesses we're not sure about.
   */
  var RULE_YEARS = [1, 2, 3, 5, 10];
  var RULES = [
    { id: 'unused', choice: 'delete', years: 5, label: 'Not used in', after: 'years or more',
      test: function (r, now, rule) { return !!r.last && now - r.last > rule.years * YEAR; } },
    { id: 'docs', choice: 'delete', label: 'Sent them ID, payslips or bank statements over a year ago',
      test: function (r, now) {
        return (r.docs || []).some(function (d) { return d.found && PROOF_DOCS.indexOf(d.label) !== -1; }) && !!r.last && now - r.last > YEAR;
      } },
    { id: 'jobs', choice: 'delete', label: 'Job applications and recruiters',
      test: function (r) { return (r.judged && r.judged.type && r.judged.type.id === 'job') || (r.company && r.company.type === 'Job site'); } },
    { id: 'guest', choice: 'delete', label: 'Checked out as a guest',
      test: function (r) { return r.group === 'guest'; } },
    { id: 'apps', choice: 'delete', label: 'Dating, social and marketplace apps not used in a year',
      test: function (r, now) {
        var t = r.company && r.company.type;
        return (/^(Dating app|Social media|Online marketplace)$/.test(t) || (r.judged && r.judged.type && r.judged.type.id === 'apps')) && !!r.last && now - r.last > YEAR;
      } },
    { id: 'recent', choice: 'strip', label: 'Still using (in touch in the last year)',
      test: function (r, now) { return !!r.last && now - r.last <= YEAR; } }
  ];
  function newRules() {
    return RULES.map(function (r) { return { id: r.id, on: false, choice: r.choice, years: r.years || 0 }; });
  }
  function ruleExempt(row) {
    // A rule never selects a business whose address we wouldn't select ourselves.
    var doubtful = row.contact && row.contact.status !== 'ready' && !row.addressEdited;
    return !!(row.manual || doubtful || (row.company && row.company.sensitive) || row.group === 'safe' || row.group === 'notsure');
  }
  // The rule that decides this row, or null.
  function ruleFor(row, rules, now) {
    if (ruleExempt(row)) return null;
    for (var i = 0; i < rules.length; i++) {
      var st = rules[i], def = RULES.filter(function (d) { return d.id === st.id; })[0];
      if (st.on && def && def.test(row, now, st)) return st;
    }
    return null;
  }
  // Sets each row's choice from the rules. Rows no rule fits go back to our suggestion.
  // Returns how many rows each rule decided.
  function applyRules(rows, rules, now) {
    var counts = {};
    rules.forEach(function (r) { counts[r.id] = 0; });
    rows.forEach(function (row) {
      if (ruleExempt(row)) return;
      var rule = ruleFor(row, rules, now);
      row.rule = rule ? rule.id : '';
      row.choice = rule ? rule.choice : row.pick;
      if (rule) counts[rule.id]++;
    });
    return counts;
  }

  /* ---------- Facts shown on a row ---------- */

  /*
   * A fact: { label, value, rule, found }
   *   rule: 'need' = needed to run the account, 'law' = may be kept by law, '' = not needed
   *   found: true = we saw it in the inbox; false = a company like this might hold it
   */
  var LAW_RECORD = {
    'Bank': 'Account records', 'Health insurer': 'Claims records', 'Health provider': 'Health records',
    'Phone and internet': 'Billing records', 'Casino and hotel': 'Gaming and transaction records',
    'Real estate': 'Tenancy and sale records', 'Rental applications': 'Application records',
    'Insurer': 'Policy and claims records', 'Buy now, pay later': 'Credit records', 'Energy': 'Billing records',
    'Betting': 'Betting and ID records', 'Payments': 'Transaction records'
  };

  function factsFor(company, info, user) {
    info = info || {};
    var f = [];
    var type = company ? company.type : '';
    f.push({ label: 'Name', value: info.name || user.name || 'Your name', rule: 'need', found: !!(info.name || (info.scanned && user.name)) });
    f.push({ label: 'Email', value: user.email || 'Your email', rule: 'need', found: !!(info.scanned && user.email) });
    if (info.member) f.push({ label: 'Member number', value: info.member, rule: 'need', found: true });
    if (info.marketing) f.push({ label: 'Marketing profile', value: 'You get their emails', rule: '', found: true });
    if (info.savedCard) f.push({ label: 'Saved card', value: 'Signs of one', rule: '', found: true });
    // What a company like this might hold. Never shown as found.
    f.push({ label: 'Phone', value: 'Probably', rule: type === 'Phone and internet' ? 'need' : '', found: false });
    f.push({ label: 'Address', value: 'Probably', rule: '', found: false });
    if (!info.marketing) f.push({ label: 'Marketing profile', value: 'Maybe', rule: '', found: false });
    if (!info.savedCard && !/Bank|Health|Post/.test(type)) f.push({ label: 'Saved card', value: 'Maybe', rule: '', found: false });
    if (LAW_RECORD[type]) f.push({ label: LAW_RECORD[type], value: 'Probably', rule: 'law', found: false });
    else if (info.orders) f.push({ label: 'Order records', value: plural(info.orders, 'order email', 'order emails'), rule: 'law', found: true });
    else f.push({ label: 'Order records', value: 'Maybe', rule: 'law', found: false });
    return f;
  }

  function factState(rule, choice) {
    if (!choice || choice === 'skip') return 'keep';
    if (rule === 'law') return 'maybe';
    if (choice === 'strip' && rule === 'need') return 'keep';
    return 'gone';
  }

  /* ---------- Email drafts ---------- */

  var ASK_TEXT = {
    'Name': 'name', 'Email': 'email address', 'Phone': 'phone number', 'Address': 'addresses (including old ones)',
    'Saved card': 'saved payment cards', 'Marketing profile': 'marketing profile',
    'Member number': 'membership record'
  };

  var TAG_LINE = 'Sent by me, from my own email, using Stickybeak.';

  function subjectFor(choice, guest, ref, noAccount) {
    var s = choice === 'strip' ? 'Privacy request: please delete personal information you no longer need' :
      noAccount ? 'Privacy request: please delete my personal information' :
      guest ? 'Privacy request: please delete my guest checkout details' :
        'Privacy request: please close my account and delete my personal information';
    return ref ? s + ' [' + ref + ']' : s;
  }

  // Which ask a sent subject line was, for when the summary email is missing.
  function choiceFromSubject(subject) {
    var s = String(subject || '');
    if (/no longer need/.test(s)) return { choice: 'strip', guest: false };
    if (/guest checkout/.test(s)) return { choice: 'delete', guest: true };
    if (/close my account|delete my personal information/.test(s)) return { choice: 'delete', guest: false };
    return null;
  }

  /*
   * Builds the email body. Never includes card numbers, passwords, ID numbers or a date of birth:
   * the only values used are the person's name, email and a membership number we found or they typed.
   */
  function draft(company, facts, choice, user, opts) {
    opts = opts || {};
    var name = cleanHeader(user.name) || '[Your name]';
    var email = cleanHeader(user.email) || '[your email address]';
    var memberFact = facts.filter(function (x) { return x.label === 'Member number' && x.value; })[0];
    var member = cleanHeader(opts.member || (memberFact && memberFact.value) || '');
    var pb = (company && company.playbook) || {};
    // The brand is named in the request because some companies share a privacy mailbox (BIG W and Woolworths).
    var acct = company ? 'my account with ' + company.name : 'my account';

    var items = [];
    facts.forEach(function (x) {
      if (factState(x.rule, choice) !== 'gone') return;
      var t = ASK_TEXT[x.label];
      if (t && items.indexOf(t) === -1) items.push(t);
    });
    var past = facts.some(function (x) { return x.rule === 'law'; });
    // Strip keeps the account, so past records are qualified. Delete and guest already say "aren't legally required to keep".
    var pastText = choice === 'strip' ? 'any past records you aren\'t legally required to keep' : 'past records';
    var all = past ? items.concat([pastText]) : items;
    var list = all.length ? (items.length ? 'my ' : '') + listJoin(all) : '';

    var open, scope;
    if (choice === 'strip') {
      open = 'I\'d like to keep ' + acct + ' open, but please delete any personal information you no longer need.';
      scope = list ? 'That includes ' + list + '.' : '';
    } else if (opts.guest) {
      open = 'I shopped with ' + (company ? company.name : 'you') + ' as a guest. Please tell me what personal information you hold about me, then delete everything you aren\'t legally required to keep.';
      scope = list ? 'That includes ' + list + '.' : '';
    } else {
      open = 'Please close ' + acct + ' and delete my personal information.';
      scope = 'Please delete everything you aren\'t legally required to keep' + (list ? ', including ' + list : '') + '.';
    }

    var details = 'My details:\nName: ' + name + '\n' + (opts.guest ? 'Email I used: ' : 'Email on the account: ') + email +
      (member && !opts.guest ? '\nMember number: ' + member : '');

    var extra = playbookLines(company, pb).concat(opts.extraLines || pb.extraLines || []).map(cleanLine).filter(Boolean);
    var greeting = 'Hi ' + (company ? company.name : 'there') + ' privacy team,';
    return greeting + '\n\n' + open + '\n\n' + details +
      (scope ? '\n\n' + scope : '') +
      (extra.length ? '\n\n' + extra.join('\n\n') : '') +
      '\n\nPlease also stop sending me marketing, and stop sharing my information with third parties for marketing.' +
      '\n\n' + VERIFY_TEXT[VERIFY_TEXT[pb.verify] ? pb.verify : 'email'] + ' If you need anything else from me, please ask for it all in one reply.' +
      (choice === 'strip' || opts.guest ? '' : '\n\nI confirm I want this done and I understand it\'s permanent, so there\'s no need to check with me first.') +
      '\n\nOnce it\'s done, could you let me know what you deleted, what you kept and why, and when the rest will be deleted?' +
      '\n\nThanks for your help,\n' + name;
  }

  /*
   * One go: lines built from the company's playbook in data/companies.json, taken from its own privacy policy.
   *   alsoCovers: loyalty programs and sub-brands that share the same customer record (never sister companies on our list)
   *   keepsByLaw: what the policy says it must keep by law, so they can keep only that
   *   a company with both an email and a form is asked to treat the email as the form request
   */
  var VERIFY_TEXT = {
    email: 'If you need to confirm it\'s me, please send a code or link to this email address rather than asking for ID documents.',
    'sign in': 'If you need to confirm it\'s me, I can sign in to my account, or you can send a code or link to this email address.',
    phone: 'If you need to call me to confirm it\'s me, please email first so I know the call is really from you.'
  };

  function listJoin(a) { return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; }

  function playbookLines(company, pb) {
    var out = [];
    var also = (pb.alsoCovers || []).map(cleanLine).filter(Boolean).slice(0, 5);
    if (also.length) out.push('Please include any details you hold for me through ' + listJoin(also) + '.');
    var law = cleanLine(pb.keepsByLaw);
    if (law) out.push('I understand you may need to keep some ' + law + '. Please keep only what the law requires.');
    if (company && company.privacyEmail && company.requestFormUrl) out.push('If you usually take these requests through your online form, please treat this email as that request.');
    return out;
  }

  function cleanLine(s) { return String(s == null ? '' : s).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim(); }

  function withTag(body, tagOn) { return tagOn ? body.replace(/\s+$/, '') + '\n\n' + TAG_LINE : body; }

  /* ---------- Sending ---------- */

  function utf8Bytes(s) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s);
    return Buffer.from(s, 'utf8');
  }

  function b64(bytes) {
    if (typeof Buffer !== 'undefined' && typeof window === 'undefined') return Buffer.from(bytes).toString('base64');
    var bin = '';
    for (var i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, Array.prototype.slice.call(bytes, i, i + 0x8000));
    return btoa(bin);
  }

  function b64url(s) { return b64(utf8Bytes(s)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }

  function encodeHeaderWord(s) {
    s = cleanHeader(s);
    return /^[\x20-\x7e]*$/.test(s) ? s : '=?UTF-8?B?' + b64(utf8Bytes(s)) + '?=';
  }

  /*
   * RFC 2822 message for Gmail's send endpoint. The To address must be a checked privacy email.
   * opts.replyTo: list of addresses; opts.inReplyTo / opts.references: Message-IDs, to stay in a thread.
   */
  var MSGID_RE = /^<[^<>\s@]+@[^<>\s@]+>$/;
  /*
   * Test setting: where every email goes instead of the company. null means the setting is off.
   * 'self' means the signed-in address, so a test never needs a personal address in config.js. It uses the
   * +stickybeak form, so test emails land in the Stickybeak folder the way real replies do.
   * If 'self' is set but the address isn't known yet, this returns '', which buildMime refuses: never the company.
   */
  function testRecipient(setting, userEmail) {
    var v = String(setting || '').trim();
    if (!v) return null;
    if (v.toLowerCase() === 'self') return isEmail(userEmail) ? plusAddress(userEmail) : '';
    return v;
  }

  /*
   * Gmail searches for a filter that files replies by their reference, for companies that answer the From
   * address and ignore Reply-To. Our subjects end in [DB-XXXXX] and most replies keep the subject.
   * Only well-formed references go in, at most 25 per filter so each search stays short.
   */
  var REFS_PER_FILTER = 25;
  function refFilterQueries(refs) {
    var seen = {}, list = [];
    (refs || []).forEach(function (r) {
      var m = String(r || '').match(REF_RE);
      if (m && m[1] === r && !seen[r]) { seen[r] = true; list.push('"' + r + '"'); }
    });
    var out = [];
    for (var i = 0; i < list.length; i += REFS_PER_FILTER) out.push('subject:(' + list.slice(i, i + REFS_PER_FILTER).join(' OR ') + ')');
    return out;
  }

  /*
   * Quoted-printable (RFC 2045): the body travels as readable text, not base64. Spam filters score a base64
   * plain-text body as "disguised" text, and these emails need to reach a real person's inbox.
   * Lines are at most 76 characters, with a soft break (=) that never splits an =XX escape.
   */
  function quotedPrintable(text) {
    var HEX = '0123456789ABCDEF';
    return String(text).replace(/\r\n?/g, '\n').split('\n').map(function (line) {
      var bytes = utf8Bytes(line), parts = [], i;
      for (i = 0; i < bytes.length; i++) {
        var c = bytes[i], last = i === bytes.length - 1;
        if ((c >= 33 && c <= 126 && c !== 61) || ((c === 32 || c === 9) && !last)) parts.push(String.fromCharCode(c));
        else parts.push('=' + HEX[c >> 4] + HEX[c & 15]);
      }
      var out = [], cur = '';
      parts.forEach(function (t) {
        if (cur.length + t.length > 75) { out.push(cur + '='); cur = ''; }
        cur += t;
      });
      out.push(cur);
      return out.join('\r\n');
    }).join('\r\n');
  }

  function buildMime(to, subject, body, opts) {
    opts = opts || {};
    to = cleanHeader(to);
    if (!isEmail(to)) throw new Error('Not a valid recipient');
    var replyTo = (opts.replyTo || []).map(cleanHeader).filter(Boolean);
    replyTo.forEach(function (r) { if (!isEmail(r)) throw new Error('Not a valid reply address'); });
    var refs = cleanHeader(opts.references || '').split(' ').filter(function (r) { return MSGID_RE.test(r); });
    var irt = cleanHeader(opts.inReplyTo || '');
    if (irt && !MSGID_RE.test(irt)) irt = '';
    var encodedBody = quotedPrintable(body);
    // Copies: other good addresses at the same business. Never the main address twice, at most 4.
    var seenCc = {}, cc = (opts.cc || []).map(function (c) { return cleanHeader(c).toLowerCase(); }).filter(function (c) {
      if (!c || c === to.toLowerCase() || seenCc[c]) return false;
      if (!isEmail(c)) throw new Error('Not a valid copy address');
      seenCc[c] = true; return true;
    }).slice(0, 4);
    var head = ['To: ' + toHeader(to, opts.toName)];
    if (cc.length) head.push('Cc: ' + cc.join(', '));
    if (replyTo.length) head.push('Reply-To: ' + replyTo.join(', '));
    if (irt) head.push('In-Reply-To: ' + irt);
    if (refs.length) head.push('References: ' + refs.join(' '));
    return head.concat([
      'Subject: ' + encodeHeaderWord(subject),
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: quoted-printable',
      '',
      encodedBody
    ]).join('\r\n');
  }

  /*
   * "Coles Careers" <x@jobsite.example>: the business a job-site address was for, so a later visit knows.
   * Plain names are quoted. Anything else is an RFC 2047 encoded word, which must not be quoted.
   */
  function toHeader(to, name) {
    name = cleanHeader(name || '').replace(/[<>@,;:]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 70);
    if (!name) return to;
    if (/^[\x20-\x7e]*$/.test(name)) return '"' + name.replace(/[\\"]/g, '') + '" <' + to + '>';
    return '=?UTF-8?B?' + b64(utf8Bytes(name)) + '?= <' + to + '>';
  }
  function rawForGmail(to, subject, body, opts) { return b64url(buildMime(to, subject, body, opts)); }

  /* ---------- References and reply addresses ---------- */

  // Short random reference for a request, e.g. DB-7K2Q9. No personal details. Letters that look alike are left out.
  var REF_CHARS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  var REF_RE = /\b(DB-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{5})\b/;
  function makeRef(randomBytes) {
    var b = randomBytes(5), out = 'DB-';
    for (var i = 0; i < 5; i++) out += REF_CHARS[b[i] % REF_CHARS.length];
    return out;
  }
  function refIn(subject) { var m = String(subject || '').match(REF_RE); return m ? m[1] : ''; }

  // alex@gmail.com -> alex+stickybeak@gmail.com ; alex+shop@gmail.com -> alex+stickybeak@gmail.com
  function plusAddress(email, tag) {
    email = cleanHeader(email).toLowerCase();
    var at = email.lastIndexOf('@');
    if (at < 1 || !isEmail(email)) return '';
    var local = email.slice(0, at).split('+')[0];
    if (!local) return '';
    return local + '+' + (tag || 'stickybeak') + '@' + email.slice(at + 1);
  }
  // The site was called DeleteBot until 21 Dec 2026. Requests sent before then have this tag in their Reply-To.
  var OLD_TAG = 'deletebot';

  function replyToList(userEmail, shareAddress) {
    var list = [plusAddress(userEmail)].filter(Boolean);
    if (shareAddress && isEmail(shareAddress)) list.push(cleanHeader(shareAddress).toLowerCase());
    return list;
  }

  /* ---------- Do these 5 first ---------- */

  // Our best guess at who holds the most. rows: [{ id, choice, group, company, info, count }]
  /*
   * Ranked by proof that ID or financial documents were sent, then by group (finished first),
   * then by age (oldest first), then by other signs. Our best guess, and labelled that way.
   */
  var PROOF_DOCS = ['ID copies', 'Payslips', 'Bank statements', 'Tax returns', 'Passport details', 'Visa details'];
  function topFive(rows) {
    return rows.filter(function (r) { return r.choice && r.choice !== 'skip' && !(r.company && r.company.sensitive); }).map(function (r) {
      var i = r.info || {}, score = 0, why = [];
      var proof = (r.docs || []).filter(function (d) { return d.found && PROOF_DOCS.indexOf(d.label) !== -1; });
      if (proof.length) why.push('you sent ' + proof.map(function (d) { return /^[A-Z]{2}/.test(d.label) ? d.label : d.label.charAt(0).toLowerCase() + d.label.slice(1); }).join(', '));
      if (i.idChecks) { score += 5; why.push('ID check'); }
      if (i.savedCard) { score += 3; why.push('saved card'); }
      if (i.orders) { score += 2 + Math.min(i.orders, 20) / 10; why.push(plural(i.orders, 'order', 'orders')); }
      if (i.member) { score += 2; why.push('member number'); }
      if (r.group === 'old') { score += 2; why.push('old account'); }
      if (r.group === 'guest') { score += 1; why.push('guest checkout'); }
      score += Math.min(r.count || 0, 300) / 300;
      var tier = proof.length || i.idChecks ? 0 : 1;
      var groupRank = r.choice === 'delete' ? 0 : 1;
      return { id: r.id, score: score, why: why, tier: tier, groupRank: groupRank, first: r.first || Infinity };
    }).sort(function (a, b) {
      return (a.tier - b.tier) || (a.groupRank - b.groupRank) || (a.first - b.first) || (b.score - a.score);
    }).slice(0, 5).map(function (x) { return { id: x.id, score: x.score, why: x.why }; });
  }

  /* ---------- Summary email (fixed layout, read again on the next visit) ---------- */

  var SUMMARY_SUBJECT = 'You asked these companies to delete your data';
  var ASK_LABEL = { strip: 'Strip it back', delete: 'Delete everything', guest: 'Delete everything (guest checkout)' };
  var LINE_RE = /^(DB-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{5}) ([a-z0-9-]{1,40}) (strip|delete|guest) (\d{4}-\d{2}-\d{2}) (sent|failed|unsure)$/;

  // items: [{ ref, companyId, ask, date, status }]. Company names come from our own list.
  function formatSummary(items, companies) {
    var byId = {};
    companies.forEach(function (c) { byId[c.id] = c; });
    var ok = items.filter(function (it) { return byId[it.companyId] && LINE_RE.test(summaryLine(it)); });
    var human = ok.map(function (it) {
      return byId[it.companyId].name + '\n  Asked: ' + ASK_LABEL[it.ask] + '\n  Date: ' + it.date +
        '\n  Reference: ' + it.ref + '\n  Status: ' + (it.status === 'sent' ? 'Sent' : it.status === 'failed' ? 'Not sent' : 'Not sure it went');
    }).join('\n\n');
    var block = '--- Stickybeak list v1 ---\n' + ok.map(summaryLine).join('\n') + '\n--- end ---';
    return {
      subject: SUMMARY_SUBJECT,
      text: SUMMARY_SUBJECT + '.\n\n' + human + '\n\nReplies go to your Stickybeak folder in Gmail. To check them, go to Stickybeak and press Check my replies.\n\n' + block + '\n',
      count: ok.length
    };
  }
  function summaryLine(it) { return [it.ref, it.companyId, it.ask, it.date, it.status].join(' '); }

  // Reads the list block back. Only company IDs on our own list are kept.
  function parseSummary(text, companies) {
    var ids = {};
    companies.forEach(function (c) { ids[c.id] = true; });
    var m = String(text || '').replace(/\r/g, '').match(/--- (?:Stickybeak|DeleteBot) list v1 ---\n([\s\S]*?)\n--- end ---/);
    if (!m) return null;
    var out = [], seen = {};
    m[1].split('\n').forEach(function (line) {
      var x = line.trim().match(LINE_RE);
      if (!x || !ids[x[2]] || seen[x[1]]) return;
      seen[x[1]] = true;
      out.push({ ref: x[1], companyId: x[2], ask: x[3], date: x[4], status: x[5] });
    });
    return out;
  }

  /*
   * True only if Gmail itself says DKIM passed for exactly our domain.
   * headers: [{ name, value }] in message order. Gmail adds its own Authentication-Results at the top;
   * anything below that could have been written by the sender, so only the first one is read.
   */
  function trustedSummary(headers, domain) {
    domain = String(domain || '').toLowerCase();
    if (!domain) return false;
    var auth = null, from = '';
    (headers || []).forEach(function (h) {
      var n = String(h.name).toLowerCase();
      if (n === 'authentication-results' && auth === null) auth = String(h.value || '');
      if (n === 'from' && !from) from = String(h.value || '');
    });
    if (!auth || !/^\s*mx\.google\.com\s*;/i.test(auth)) return false;
    var f = parseFrom(from);
    if (!f || f.domain !== domain) return false;
    var re = /\bdkim=pass\b([^;]*)/gi, m;
    while ((m = re.exec(auth))) {
      var d = m[1].match(/header\.(?:i=@|d=)([a-z0-9.-]+)/i);
      if (d && d[1].toLowerCase() === domain) return true;
    }
    return false;
  }

  /* ---------- Sorting replies (simple rules, never guess "deleted") ---------- */

  var AUTO_WORDS = ['automatic reply', 'auto-reply', 'autoreply', 'out of office', 'we have received your', "we've received your",
    'we received your', 'thank you for contacting', 'thanks for contacting', 'this is an automated', 'do not reply to this',
    'ticket number', 'case number', 'your request has been received', 'will respond within', 'will get back to you',
    'forwarded your request', 'passed your request', 'passed this on', 'has been logged', 'has been raised', 'has been created',
    'will be in touch', 'aim to respond', 'on leave', 'annual leave', 'out of the office'];
  var DELETED_WORDS = ['has been deleted', 'have been deleted', 'we have deleted', "we've deleted", 'have now deleted',
    'has been erased', 'have been erased', 'has been closed', 'account is now closed', 'has been permanently',
    'has been removed', 'have been removed', 'has been de-identified', 'has been anonymised', 'has been anonymized',
    'has now been deleted', 'have now been deleted', 'has now been closed', 'have now been removed', 'has now been removed',
    'we have removed', "we've removed", 'we have now removed', 'we have closed', "we've closed", 'we have erased',
    'has been completed', 'has been actioned', 'has now been actioned', 'has been processed', 'have actioned your request',
    'successfully deleted', 'successfully closed', 'successfully removed', 'deletion is complete', 'is now deleted',
    'been de-identified', 'been anonymised', 'been anonymized', 'has been destroyed', 'have been destroyed'];
  // They say they will, but haven't yet.
  var PROMISED_WORDS = ['will be deleted', 'will delete', 'will be erased', 'will be removed', 'will remove', 'will be closed',
    'will close your account', 'will be de-identified', 'will be anonymised', 'will be anonymized', 'will be actioned',
    'will action your request', 'will be processed within', 'scheduled for deletion', 'queued for deletion',
    'submitted for deletion', 'marked for deletion', 'deletion has been requested', 'in the process of deleting',
    'are deleting', 'are now deleting', 'proceed with the deletion', 'proceed with deleting', 'will be permanently'];
  // They looked and hold nothing.
  var NOTHING_WORDS = ['do not hold any', "don't hold any", 'not hold any', 'hold no personal', 'hold no information', 'hold no data',
    'do not have any personal information', "don't have any personal information", 'do not have any record', "don't have any record",
    'do not have any information', "don't have any information", 'do not have any data', "don't have any data",
    'no record of you', 'no records of you', 'no record of your', 'no records of your', 'no record of an account', 'no records matching',
    'no personal information about you', 'no account associated', 'no account linked', 'no account exists', 'no account registered',
    'no data associated', 'no information associated', 'nothing to delete', 'no information to delete', 'no data to delete',
    'do not have an account', "don't have an account", 'not have an account', 'no longer hold', 'already been deleted',
    'already been removed', 'already been closed', 'already deleted', 'no customer record', 'no matching account', 'no matching record',
    'do not retain any', "don't retain any", 'no longer retain', 'not retain any'];
  // Refusals that only say what the law makes them keep.
  var RETAIN_WORDS = ['required to retain', 'obliged to retain', 'obligated to retain', 'must retain', 'legal obligation to keep',
    'legally required to keep', 'required to keep', 'required by law to', 'obliged to keep', 'must keep', 'need to retain',
    'legal obligation to retain', 'legally required to retain', 'legally obliged', 'regulatory obligation', 'retention period',
    'retain your', 'retain certain', 'retain some', 'retained for', 'record keeping obligations', 'record-keeping obligations',
    'anti-money laundering', 'aml/ctf', 'aml ctf', 'for 7 years', 'for seven years', 'for a period of'];
  var CANT_WORDS = ['unable to delete', 'cannot delete', "can't delete", 'not able to delete', 'unable to action',
    'unable to process your request', 'decline your request', 'not in a position to', 'unable to fulfil', 'unable to fulfill',
    'cannot fulfil', 'cannot fulfill', 'unable to comply', 'cannot comply', 'unable to erase', 'cannot erase', 'unable to remove',
    'cannot remove', 'cannot be deleted', "can't be deleted", 'unable to close', 'cannot close', 'not able to close',
    'unable to complete your request', 'cannot action', 'will not be deleted', 'will not be able to delete', 'request has been declined',
    'request has been rejected', 'no right to erasure', 'does not provide a right', 'not required to delete', 'not obliged to delete'];
  var REFUSED_WORDS = RETAIN_WORDS.slice(0, 6).concat(CANT_WORDS);
  var NEEDS_ID_WORDS = ['verify your identity', 'confirm your identity', 'proof of identity', 'photo id', 'photo identification',
    "driver's licence", 'drivers licence', 'driver licence', 'passport', 'copy of your id', 'identification document', '100 point',
    'verify who you are', 'identity verification', 'validate your identity', 'verify you are the account holder',
    'verify that you are the account holder', 'security questions', 'verification purposes'];
  var NEEDS_FORM_WORDS = ['web form', 'online form', 'complete the form', 'fill in the form', 'fill out the form',
    'submit your request through', 'submit your request via', 'privacy portal', 'request portal', 'complete this form',
    'complete the attached form', 'submit a request via', 'submit a request through', 'lodge your request', 'using the form',
    'via the form', 'via our form', 'through our form', 'using our form', 'the following form', 'request form'];
  // Do it yourself in the account or app.
  var NEEDS_SELF_WORDS = ['log in to your account', 'log into your account', 'login to your account', 'sign in to your account',
    'sign into your account', 'logging in to your account', 'logging into your account', 'in the app', 'within the app',
    'account settings', 'profile settings', 'you can delete your account', 'you can close your account', 'you are able to delete your account',
    'delete your account yourself', 'close your account yourself', 'delete your own account', 'self-service', 'self service'];
  // Just say yes.
  var NEEDS_CONFIRM_WORDS = ['confirm that you would like', 'confirm you would like', "confirm that you'd like", "confirm you'd like",
    'confirm that you wish', 'confirm you wish', 'confirm that you want', 'confirm you want', 'confirm if you would like',
    'confirm if you wish', 'confirm whether you', 'are you sure you', 'would you like us to proceed', 'like us to proceed',
    'like to proceed', 'wish to proceed', 'want to proceed', 'happy for us to proceed', 'reply to confirm', 'respond to confirm',
    'confirm your request', 'confirm this request', 'confirm the request', 'confirm by replying', 'confirm by return',
    'before we proceed', 'before we go ahead', 'this cannot be undone', 'this action is permanent', 'this is irreversible',
    'please be aware that once', 'please note that once'];
  var NEEDS_ASK_WORDS = ['please provide', 'please confirm', 'please send us', 'we need', 'we require', 'could you please',
    'can you please', 'please reply with', 'please supply', 'can you confirm',
    'could you confirm', 'can you provide', 'could you provide', 'we will need', "we'll need", 'in order to locate',
    'to help us locate', 'to locate your'];
  var NOTFOUND_WORDS = ['unable to locate', 'unable to find', "couldn't find", 'could not find', 'cannot find', "can't find",
    'cannot locate', "can't locate", 'could not locate', "couldn't locate", 'not able to locate', 'not able to find'];
  var NEEDS_INFO_WORDS = NEEDS_ASK_WORDS.concat(NOTFOUND_WORDS);
  // Automatic replies that mean nobody will act on the request at this address.
  var LEFT_WORDS = ['no longer with', 'no longer works', 'no longer working', 'no longer work at', 'no longer work for', 'no longer work here',
    'i am no longer', "i'm no longer", 'is no longer at', 'i have moved on', "i've moved on", 'no longer employed', 'no longer an employee',
    'has left the', 'have left the', 'i have left', "i've left", 'has moved on', 'have moved on', 'has retired', 'i have retired',
    'no longer part of', 'has resigned', 'has finished up', 'have finished up', 'has now left', 'have now left', 'ceased employment',
    'no longer at ', 'last day with', 'last day at'];
  var UNMONITORED_WORDS = ['not monitored', 'unmonitored', 'no longer monitored', "isn't monitored", 'not being monitored',
    'not actively monitored', 'not regularly monitored', 'no longer in use', 'no longer active', 'no longer used', 'has been decommissioned',
    'been deactivated', 'been discontinued', 'does not accept incoming', "doesn't accept incoming", 'cannot accept incoming',
    'not accept replies', 'cannot receive replies', 'unable to receive replies', 'does not receive replies', 'not able to respond to emails sent',
    'unattended mailbox', 'unattended email', 'will not be read', 'will not receive a response', 'will not be responded', 'not be answered',
    'mailbox is closed', 'inbox is closed', 'email address is closed', 'this email address is no longer', 'this mailbox is no longer',
    'this inbox is no longer', 'this address is no longer', 'we no longer respond', 'no longer respond to', 'no longer accept',
    'no longer offer email support', 'send-only', 'send only', 'outgoing only', 'notification-only', 'notification only'];
  var WRONG_WORDS = ['not the right team', 'not the correct team', 'wrong team', 'wrong department', 'incorrect department',
    'not the right place', 'not the correct address', 'not the right address', 'wrong email address', 'wrong address', 'wrong inbox',
    'not handled by this', 'does not handle privacy', "doesn't handle privacy", 'do not handle privacy', "don't handle privacy",
    'unable to assist with privacy', 'cannot assist with privacy', 'please redirect', 'please direct your',
    'please send your request to', 'please email your request to', 'please forward your request to', 'please resend',
    'please re-send', 'you will need to contact', "you'll need to contact", 'you will need to email', "you'll need to email",
    'please contact our privacy', 'please email our privacy', 'contact our privacy officer', 'contact the privacy officer',
    'should be sent to', 'should be directed to', 'need to be sent to', 'needs to be sent to', 'must be sent to'];

  // What they asked the person for, in their words. Shown to the person and listed in the follow-up to fill in.
  var ASKED_FIELDS = [
    ['Date of birth', /date of birth|\bd\.?o\.?b\b|birth ?date/],
    ['Phone number', /(phone|mobile|contact|telephone) (number|no\b)|\bmobile\b/],
    ['Address', /(postal|residential|home|billing|street|mailing|delivery|current) address|\bpostcode\b/],
    ['Account or member number', /(member(ship)?|account|customer|client|policy|loyalty|card|loan|booking|order) (number|no\b|id\b)/],
    ['Username', /\buser ?name\b/],
    ['Other email addresses I may have used', /(other|another|alternat\w+|different|correct|registered) email/]
  ];

  var ADDRESS_RE = /[a-z0-9][a-z0-9._%+-]{0,63}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+/g;
  var LINK_RE = /https:\/\/[a-z0-9.-]+\.[a-z]{2,}(?:\/[^\s<>"')\]]*)?/gi;
  var TICKET_RE = /(?:ticket|case|incident|enquiry|inquiry|reference|request)\s*(?:number|no\.?|id|ref(?:erence)?)?\s*(?:is|:|#)?\s*[:#]?\s*\(?([a-z]{0,6}[-_]?\d[a-z0-9-]{3,19})\b/i;

  // The new part of a reply: not our own quoted request, lower case, straight apostrophes.
  function replyText(reply) {
    var text = (String(reply.subject || '') + '\n' + String(reply.text || '')).toLowerCase().replace(/\u2019/g, "'");
    text = text.split(/\n\s*(?:on .{0,120}wrote:|-{2,}\s*original message|from:\s.*\n\s*sent:)/)[0];
    return text.split('\n').filter(function (l) { return !/^\s*>/.test(l); }).join('\n');
  }

  /*
   * reply: { subject, text, headers }. Returns { status, need, why } plus what was found in the reply.
   * status:
   *   received  automatic "we got it" or a ticket number: still waiting
   *   moved     nobody will act on it at this address (person left, mailbox not read, wrong team): send it somewhere else
   *   deleted   they say it's done (kept: true when they also say what the law makes them keep)
   *   promised  they say they will
   *   nothing   they say they hold nothing
   *   needs     they want something first. need: id | form | self | confirm | info
   *   refused   they say no. law: true when the reason given is a legal duty to keep records
   *   unsure    anything mixed or unclear: the person decides
   * Also: ticket (their own reference), asked (details they asked for), addresses and links seen in the new text.
   */
  function classifyReply(reply) {
    var hdr = {};
    (reply.headers || []).forEach(function (h) { hdr[String(h.name).toLowerCase()] = String(h.value || '').toLowerCase(); });
    var text = replyText(reply);
    var tk = text.match(TICKET_RE);
    var ticket = tk && !REF_RE.test(tk[1].toUpperCase()) && !/^db-/i.test(tk[1]) ? tk[1].toUpperCase() : '';
    var seen = {}, addresses = (text.match(ADDRESS_RE) || []).filter(function (a) { if (seen[a] || !isEmail(a)) return false; seen[a] = true; return true; }).slice(0, 8);
    var seenL = {}, links = (String(reply.text || '').split(/\n\s*(?:On .{0,120}wrote:|-{2,}\s*Original Message)/i)[0].match(LINK_RE) || [])
      .map(function (u) { return u.replace(/[.,;:!?]+$/, ''); })
      .filter(function (u) { if (seenL[u] || u.length > 300) return false; seenL[u] = true; return true; }).slice(0, 5);
    function out(status, need, why, more) {
      var o = { status: status, need: need, why: why };
      if (ticket) o.ticket = ticket;
      if (addresses.length) o.addresses = addresses;
      if (links.length) o.links = links;
      Object.keys(more || {}).forEach(function (k) { o[k] = more[k]; });
      return o;
    }
    var auto = /auto-(replied|generated)/.test(hdr['auto-submitted'] || '') || !!hdr['x-autoreply'] || !!hdr['x-autorespond'] || has(text, AUTO_WORDS);
    var del = has(text, DELETED_WORDS), cant = has(text, CANT_WORDS), retain = has(text, RETAIN_WORDS);
    var promised = has(text, PROMISED_WORDS), nothing = has(text, NOTHING_WORDS);
    var needId = has(text, NEEDS_ID_WORDS), needForm = has(text, NEEDS_FORM_WORDS), needSelf = has(text, NEEDS_SELF_WORDS);
    var needConfirm = has(text, NEEDS_CONFIRM_WORDS), ask = has(text, NEEDS_ASK_WORDS), notFound = has(text, NOTFOUND_WORDS);
    var left = has(text, LEFT_WORDS), unmon = has(text, UNMONITORED_WORDS), wrong = has(text, WRONG_WORDS);

    // Nobody will act on it here. Said outright, or a redirect to another address with nothing else decided.
    var acted = del || promised || nothing || cant;
    if (!acted && (left || unmon)) return out('moved', '', left ? 'the person has left' : 'nobody reads this mailbox', { kind: left ? 'left' : 'unmonitored' });
    if (!acted && wrong && !needId && !needConfirm && (addresses.length || links.length)) return out('moved', '', 'sent to the wrong place', { kind: 'wrong' });

    var needInfo = ask || (notFound && !nothing);
    var needs = needId || needForm || needSelf || needConfirm || needInfo;
    var need = needId ? 'id' : needForm ? 'form' : needSelf ? 'self' : needConfirm ? 'confirm' : needInfo ? 'info' : '';
    var asked = need === 'info' || need === 'id' ? ASKED_FIELDS.filter(function (f) { return f[1].test(text); }).map(function (f) { return f[0]; }) : [];
    var extra = asked.length ? { asked: asked } : null;
    // A plain "please confirm what you deleted" style word next to a clear answer isn't a request for anything.
    var soft = needs && !needId && !needForm && !needSelf && !needConfirm && !notFound;
    // A machine's "we got it" often says "please provide as much detail as you can". That isn't a question for the person.
    var hardAuto = /auto-(replied|generated)/.test(hdr['auto-submitted'] || '') || has(text, ['automatic reply', 'auto-reply', 'autoreply', 'this is an automated']);

    if (del && (cant || (needs && !soft))) return out('unsure', need, 'mixed', extra);
    if (del) return out('deleted', '', retain ? 'says deleted, kept what the law requires' : 'says deleted', retain ? { kept: true } : null);
    if (needs && !(soft && (promised || nothing || cant || retain || (hardAuto && !asked.length)))) return out('needs', need, 'asks for something', extra);
    if (nothing && cant) return out('unsure', '', 'mixed');
    if (nothing) return out('nothing', '', 'says they hold nothing');
    if (cant || (retain && !promised)) return out('refused', '', 'says they keep it', { law: retain });
    if (promised) return out('promised', '', 'says they will', retain ? { kept: true } : null);
    if (auto || ticket) return out('received', '', auto ? 'automatic reply' : 'gave a reference');
    return out('unsure', '', 'no clear signal');
  }

  /* ---------- Follow-up emails ---------- */

  var DAY_MS = 864e5;
  function daysSince(isoDate, now) { return Math.floor(((now || Date.now()) - Date.parse(isoDate + 'T00:00:00Z')) / DAY_MS); }

  // kind: id | info | form | refused | chase
  var MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  // 2026-11-25 -> 25 November 2026. Anything else is left as it is.
  function longDate(iso) {
    var m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? +m[3] + ' ' + MONTH_NAMES[+m[2] - 1] + ' ' + m[1] : String(iso || '');
  }
  /*
   * kind: id | info | form | self | confirm | refused | promised | resend | chase
   * opts: member, noAccount, asked (details they asked for), law (they said the law makes them keep records),
   *       ticket (their own reference number), ask ('strip' keeps the account open),
   *       resend only: original (the request as sent), was (where it first went), why (marketing | machine | platform | left | unread | bounce)
   */
  function followUp(kind, company, user, req, opts) {
    opts = opts || {};
    var name = cleanHeader(user.name) || '[Your name]';
    var email = cleanHeader(user.email) || '[your email address]';
    var member = cleanHeader(opts.member || '');
    var ticket = cleanHeader(opts.ticket || '').replace(/[^A-Za-z0-9-]/g, '').slice(0, 24);
    var yours = ticket ? ', your reference ' + ticket : '';
    var strip = opts.ask === 'strip';
    var details = opts.noAccount ? 'I\u2019m writing from the same email address we used before, ' + email + '.' :
      'I\u2019m writing from the email address on the account, ' + email + '.' + (member ? ' My member number is ' + member + '.' : '');
    var thanks = 'Thanks for getting back to me about my privacy request (' + req.ref + yours + ').';
    var body;
    if (kind === 'id') {
      body = thanks + '\n\n' + details +
        ' I\u2019d rather not send copies of ID documents, as that would mean you hold more of my personal information, not less.\n\n' +
        'Is there another way to confirm it\u2019s me? For example, you could send a code to this email address, or ask me about my account. If you do need something more, please tell me the least you need, and how you\u2019ll delete it once you\u2019ve checked.';
    } else if (kind === 'info') {
      var asked = (opts.asked || []).map(cleanHeader).filter(Boolean).slice(0, 6);
      var lines = ['Name: ' + name, (opts.noAccount ? 'Email I used: ' : 'Email on the account: ') + email];
      if (member) lines.push('Member number: ' + member);
      asked.forEach(function (f) { if (!(member && /member number/i.test(f))) lines.push(f + ': ' + FILL); });
      body = thanks + '\n\nHere are my details:\n' + lines.join('\n') +
        '\n\nThat should be enough to find me. Please go ahead with my request once you have. If you still can\u2019t find my details, please tell me exactly what else you need, all in one reply.';
    } else if (kind === 'form') {
      body = thanks + '\n\nI\u2019ve made my request by email from the address on my account, ' + email +
        '. Could you please handle it from this email? If you can\u2019t, please tell me why.';
    } else if (kind === 'self') {
      body = thanks + '\n\nI\u2019d like you to do this from your side, please. ' + details +
        ' I\u2019m asking in writing, and removing it myself in the account wouldn\u2019t tell me what you still keep behind the scenes.\n\n' +
        'Please ' + (strip ? 'delete the personal information you no longer need' : 'close the account and delete my personal information') +
        ', then let me know what you deleted and what you kept. If you can\u2019t do it from your side, please tell me why.';
    } else if (kind === 'confirm') {
      body = thanks + '\n\nYes, I confirm. ' + details + '\n\nPlease go ahead and ' +
        (strip ? 'delete the personal information you no longer need. I\u2019d like to keep the account open.' :
          opts.noAccount ? 'delete my personal information.' : 'close my account and delete my personal information. I understand this is permanent and I will lose access to the account and anything in it.') +
        ' You don\u2019t need to check with me again.\n\nOnce it\u2019s done, please let me know what you deleted, and what you kept and why.';
    } else if (kind === 'refused') {
      body = 'Thanks for your reply to my privacy request (' + req.ref + yours + ').\n\n' +
        (opts.law ? 'I understand the law requires you to keep some records for a set time, and I\u2019m not asking you to delete those early.' :
          'If a law requires you to keep some of it, I\u2019m not asking you to delete that part early. Please tell me which law it is and what it covers.') +
        ' For everything else, could you please:\n' +
        (strip ? '' : '- close my account, if it\u2019s still open\n') +
        '- delete the personal information the law doesn\u2019t require you to keep, such as marketing and contact preferences, app and website activity, saved payment details and copies of documents\n' +
        '- stop using what you keep for marketing or anything else, and stop sharing it\n' +
        '- delete or de-identify what\u2019s left as soon as the time you must keep it ends, and tell me roughly when that will be\n\n' +
        'A short reply confirming these is all I need.';
    } else if (kind === 'resend') {
      // The same request, sent again to a better address. One opening line says where it first went and why.
      var why = { marketing: 'a marketing address', machine: 'an automatic address', platform: 'a job or booking site address', personal: 'the wrong address',
        left: 'someone who has since left', unread: 'a mailbox that isn\u2019t monitored', bounce: 'an address that no longer works' }[opts.why] || 'a different address';
      var was = isEmail(cleanHeader(opts.was || '')) ? cleanHeader(opts.was) : '';
      var line = 'I first sent this request on ' + longDate(req.date) + (was ? ' to ' + was : '') + ', which turned out to be ' + why +
        ', so I\u2019m sending it to you to make sure it reaches the right team.';
      var orig = String(opts.original || '').replace(/\r/g, '');
      var cut = orig.indexOf('\n\n');
      // Keeps the original greeting, then the new line, then the request exactly as it was.
      if (/^(hi|hello|dear)\b/i.test(orig) && cut !== -1 && cut < 120) return orig.slice(0, cut) + '\n\n' + line + orig.slice(cut);
      if (orig) return 'Hi ' + company.name + (opts.noAccount ? '' : ' privacy team') + ',\n\n' + line + '\n\n' + orig;
      body = line + '\n\nPlease ' + (strip ? 'delete the personal information you no longer need' : opts.noAccount ? 'delete my personal information' : 'close my account and delete my personal information') +
        '. ' + details + '\n\nOnce it\u2019s done, please let me know what you deleted, and what you kept and why.';
    } else if (kind === 'promised') {
      body = 'Thanks for your help with my privacy request (' + req.ref + yours + ').\n\nYou let me know it would be actioned. Could you please confirm it\u2019s now done, and tell me what you deleted, and what you kept and why?';
    } else {
      body = 'I emailed you on ' + longDate(req.date) + ' with a privacy request (' + req.ref + yours + ') and haven\u2019t had ' + (ticket ? 'an answer' : 'a reply') + ' yet.\n\n' +
        'Could you please let me know where it\u2019s up to? ' + details + ' If you have any questions, please ask them all in one reply.';
    }
    return 'Hi ' + company.name + (opts.noAccount ? '' : ' privacy team') + ',\n\n' + body + '\n\nThanks,\n' + name;
  }
  // Blanks the person fills in before a follow-up can be sent.
  var FILL = '[add this, or delete this line]';
  function hasBlanks(text) { return String(text || '').indexOf('[add this') !== -1; }

  function reSubject(subject) {
    var s = cleanHeader(subject);
    return /^re:/i.test(s) ? s : 'Re: ' + s;
  }

  function mailtoHref(to, subject, body) {
    if (!isEmail(to) || /[?&=#%\s]/.test(to)) return '';
    return 'mailto:' + to + '?subject=' + encodeURIComponent(cleanHeader(subject)) + '&body=' + encodeURIComponent(body);
  }

  /* ---------- Email providers (for people who pick companies themselves) ---------- */

  // A guess from the address. People can change it. Work addresses on Microsoft 365 or Google
  // Workspace can't be told apart from the domain, so those are 'app' (their own email app).
  var PROVIDERS = {
    gmail: { name: 'Gmail', open: 'Open in Gmail' },
    outlook: { name: 'Outlook.com or Hotmail', open: 'Open in Outlook' },
    yahoo: { name: 'Yahoo Mail', open: 'Open in Yahoo Mail' },
    app: { name: 'My email app (iCloud, Apple Mail, Outlook app, others)', open: 'Open in email app' }
  };
  function providerFor(email) {
    var d = String(email || '').toLowerCase().split('@')[1] || '';
    if (/^(gmail|googlemail)\.com$/.test(d)) return 'gmail';
    if (/^(outlook|hotmail|live|msn|passport)\.(com|com\.au|co\.uk|net|[a-z]{2})$/.test(d)) return 'outlook';
    if (/^(yahoo\.(com|com\.au|co\.uk|[a-z]{2})|ymail\.com|rocketmail\.com|aol\.com)$/.test(d)) return d === 'aol.com' ? 'app' : 'yahoo';
    return 'app';
  }
  // Link that opens a new email, filled in, in the person's webmail. Only ever a link they press.
  function composeHref(provider, to, subject, body) {
    if (!isEmail(to)) return '';
    var su = encodeURIComponent(cleanHeader(subject)), b = encodeURIComponent(body), t = encodeURIComponent(to);
    if (provider === 'gmail') return 'https://mail.google.com/mail/?view=cm&fs=1&to=' + t + '&su=' + su + '&body=' + b;
    if (provider === 'outlook') return 'https://outlook.live.com/mail/0/deeplink/compose?to=' + t + '&subject=' + su + '&body=' + b;
    if (provider === 'yahoo') return 'https://compose.mail.yahoo.com/?to=' + t + '&subject=' + su + '&body=' + b;
    return mailtoHref(to, subject, body);
  }

  /*
   * Sends a list of emails one at a time and never sends the same one twice.
   *  - 'sent' and 'unknown' (sent but no answer) are never sent again.
   *  - Only 'failed' (Google said no) can be retried.
   * sendFn(item) returns a Promise; reject with { definite: true } when Google refused it.
   */
  function SendQueue(items, sendFn) {
    this.items = items.map(function (it) { return { item: it, key: it.key, status: 'pending', error: '' }; });
    this.sendFn = sendFn;
    this.running = false;
  }

  SendQueue.prototype.run = function (onUpdate) {
    var self = this;
    if (self.running) return Promise.resolve(self.items);
    self.running = true;
    var todo = self.items.filter(function (e) { return e.status === 'pending' || e.status === 'failed'; });
    var i = 0;
    function next() {
      if (i >= todo.length) { self.running = false; return Promise.resolve(self.items); }
      var e = todo[i++];
      e.status = 'sending'; e.error = '';
      if (onUpdate) onUpdate(e);
      return Promise.resolve().then(function () { return self.sendFn(e.item); }).then(function () {
        e.status = 'sent';
      }, function (err) {
        e.status = err && err.definite ? 'failed' : 'unknown';
        e.error = (err && err.message) || 'Something went wrong';
      }).then(function () { if (onUpdate) onUpdate(e); return next(); });
    }
    return next();
  };

  SendQueue.prototype.counts = function () {
    var c = { pending: 0, sending: 0, sent: 0, failed: 0, unknown: 0 };
    this.items.forEach(function (e) { c[e.status]++; });
    return c;
  };

  return {
    esc: esc, cleanHeader: cleanHeader, plural: plural, isEmail: isEmail,
    parseFrom: parseFrom, baseDomain: baseDomain, isPersonal: isPersonal, isSystemSender: isSystemSender,
    domainIndex: domainIndex, matchCompany: matchCompany, subjectSignals: subjectSignals,
    groupInbox: groupInbox, recipientName: recipientName, bodiesToFetch: bodiesToFetch,
    findMemberNumber: findMemberNumber, hasSavedCardHint: hasSavedCardHint, htmlToText: htmlToText, luhn: luhn,
    classify: classify, RULES: RULES, RULE_YEARS: RULE_YEARS, newRules: newRules, ruleFor: ruleFor, applyRules: applyRules, ruleExempt: ruleExempt, DEFAULT_CHOICE: DEFAULT_CHOICE,
    factsFor: factsFor, factState: factState,
    draft: draft, withTag: withTag, subjectFor: subjectFor, TAG_LINE: TAG_LINE, playbookLines: playbookLines, VERIFY_TEXT: VERIFY_TEXT, testRecipient: testRecipient, quotedPrintable: quotedPrintable, refFilterQueries: refFilterQueries,
    buildMime: buildMime, rawForGmail: rawForGmail, b64url: b64url, mailtoHref: mailtoHref,
    PROVIDERS: PROVIDERS, providerFor: providerFor, composeHref: composeHref,
    SendQueue: SendQueue, choiceFromSubject: choiceFromSubject,
    makeRef: makeRef, refIn: refIn, plusAddress: plusAddress, OLD_TAG: OLD_TAG, replyToList: replyToList, topFive: topFive,
    formatSummary: formatSummary, parseSummary: parseSummary, trustedSummary: trustedSummary, SUMMARY_SUBJECT: SUMMARY_SUBJECT,
    classifyReply: classifyReply, followUp: followUp, hasBlanks: hasBlanks, FILL: FILL, reSubject: reSubject, daysSince: daysSince
  };
});
