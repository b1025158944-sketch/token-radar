// Token Radar's dashboard: renders window.RADAR (written by main.ts into ../data.js) into #board.
// No framework and no network: every element is built here from the data the page already holds,
// and only with the classes dashboard/app.css styles.

(function () {
  'use strict';

  const R = window.RADAR;
  const root = document.getElementById('board');

  // ---- Formatting -------------------------------------------------------------------------------

  function usd(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    const a = Math.abs(n);
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
    return '$' + Math.round(n);
  }

  function pct(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    const s = n > 0 ? '+' : '';
    return s + n.toFixed(1) + '%';
  }

  function times(n) {
    return '×' + Number(n).toFixed(3);
  }

  function days(n) {
    if (n === null || n === undefined) return 'unknown';
    if (n >= 365) return (n / 365).toFixed(1) + ' y';
    return n + ' d';
  }

  // A tiny element builder: el('td', {class: 'num'}, 'text', childNode, ...).
  function el(tag, attrs) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const key of Object.keys(attrs)) {
        const v = attrs[key];
        if (v === null || v === undefined || v === false) continue;
        if (key === 'class') node.className = v;
        else if (key.startsWith('on')) node.addEventListener(key.slice(2), v);
        else node.setAttribute(key, v === true ? '' : String(v));
      }
    }
    for (let i = 2; i < arguments.length; i++) {
      const child = arguments[i];
      if (child === null || child === undefined || child === false) continue;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
  }

  if (!R || !Array.isArray(R.rows)) {
    root.removeAttribute('aria-busy');
    root.append(el('div', { class: 'shell' },
      el('div', { class: 'panel empty' },
        el('h2', null, 'No board data'),
        el('p', null, 'data.js did not load. Run node main.ts first, then open out/dashboard/index.html.'))));
    return;
  }

  const watch = new Set(R.watchlist || []);
  const isWatch = (row) => watch.has(row.slug);

  // ---- The farm plan, computed in the page from the row's own record --------------------------------

  // Category rules: the first rule whose keys match the lower-cased category gives the action;
  // the third entry, when present, is that category's weekly qualifying action.
  const ACTIONS = [
    [['lend', 'cdp', 'collateral'], (n, c, ch) => `Supply $${c} of USDC to ${n} on ${ch} and keep the position open.`, 'a supply, a borrow or a repayment'],
    [['dex', 'yield', 'leveraged farm'], (n, c, ch) => `Provide $${c} of liquidity to ${n}'s main pool on ${ch} and keep the position open.`, 'a swap, a deposit or a claim'],
    [['basis'], (n, c, ch) => `Deposit $${c} of USDC as collateral on ${n} and open a delta-neutral basis position on ${ch}.`, null],
    [['bridge'], (n, c, ch) => `Bridge $${c} of USDC to ${ch} through ${n} and use the bridged funds in its app.`, 'a bridge or a swap on the destination chain'],
    [['staking', 'restak'], (n, c) => `Stake $${c} of the chain's staking asset through ${n} and keep the receipt.`, 'a stake, a restake or a claim'],
    [['perpetual', 'derivative', 'option'], (n, c) => `Deposit $${c} of USDC as margin on ${n} and open one small hedge.`, 'a trade or a funding payment'],
    [['prediction'], (n, c) => `Fund $${c} and place one market position on ${n}.`, 'a market position or a settlement'],
    [['curator', 'allocator'], (n, c, ch) => `Deposit $${c} into a ${n} vault on ${ch} and keep the shares.`, null],
    [['stable'], (n, c, ch) => `Mint or deposit $${c} of the stable asset through ${n} on ${ch}.`, null],
    [['rwa'], (n, c, ch) => `Mint $${c} of the protocol's yield asset on ${ch} and hold it.`, null],
    [['insurance'], (n, c, ch) => `Buy $${c} of cover from ${n} on ${ch} and keep the policy.`, null],
    [['payment'], (n, c, ch) => `Route $${c} of payments through ${n} on ${ch} and keep the volume recurring.`, null],
    [['governance'], (n, c, ch) => `Lock $${c} of assets in ${n}'s governance vault on ${ch} and vote on one proposal.`, 'a vote or a delegation'],
    [['launchpad'], (n, c, ch) => `Commit $${c} of USDC to ${n}'s next sale on ${ch} and complete its tasks.`, null],
    [['chain'], (n, c) => `Bridge $${c} of USDC to ${n} and use one of its native apps.`, null],
  ];
  const DEFAULT_WEEKLY = 'a deposit, a borrow, a swap or a vote';

  function matches(rule, category) {
    const c = (category || '').toLowerCase();
    return rule[0].some((k) => c.includes(k));
  }

  function capitalOf(tvl) {
    if (tvl >= 5e9) return 250;
    if (tvl >= 1e9) return 150;
    if (tvl >= 1e8) return 100;
    return 50;
  }

  function holdOf(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }

  function planFor(row) {
    const chain = row.chains && row.chains.length ? row.chains[0] : 'its main chain';
    const capital = capitalOf(row.tvl_usd);
    const hold = holdOf(row.age_days);
    const rule = ACTIONS.find((r) => matches(r, row.category));
    const action = rule
      ? rule[1](row.name, capital, chain)
      : `Deposit $${capital} of USDC into ${row.name} on ${chain} and keep the position open.`;
    // The weekly action follows the first rule that names one; categories without one fall through.
    const weeklyRule = ACTIONS.find((r) => r[2] && matches(r, row.category));
    const weekly = weeklyRule ? weeklyRule[2] : DEFAULT_WEEKLY;
    const gas = capital >= 150 ? 8 : 4;
    return [
      ['Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', 'under $3 of gas for the first transaction', '5 minutes'],
      [action, `$${capital} of capital and about $${gas} of gas`, '15 minutes to set up'],
      [`Make one qualifying action each week, such as ${weekly}.`, 'about $2 of gas a week', '10 minutes a week'],
      [`Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`, `the $${capital} stays in the position`, `${hold} days`],
      ["Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.", 'no fee to check, and never pay to claim', '10 minutes'],
      ['Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.', 'nothing but the log', '5 minutes'],
    ];
  }

  // ---- State ----------------------------------------------------------------------------------------

  const state = {
    view: 'board',       // 'board' | 'live'
    scope: 'all',        // 'all' | 'watch' | 'early'
    query: '',
    category: '',
    chain: '',
    sortKey: 'implied_value_usd',
    sortDir: -1,
    selected: null,
  };

  const categories = Array.from(new Set(R.rows.map((r) => r.category || 'Other'))).sort();
  const chains = Array.from(new Set(R.rows.flatMap((r) => r.chains || []))).sort();
  const maxImplied = R.rows.reduce((m, r) => Math.max(m, r.implied_value_usd), 1);

  function visibleRows() {
    const q = state.query.trim().toLowerCase();
    const rows = R.rows.filter((r) => {
      if (state.scope === 'watch' && !isWatch(r)) return false;
      if (state.scope === 'early' && isWatch(r)) return false;
      if (state.category && (r.category || 'Other') !== state.category) return false;
      if (state.chain && !(r.chains || []).includes(state.chain)) return false;
      if (q && !(r.name.toLowerCase().includes(q) || r.slug.toLowerCase().includes(q))) return false;
      return true;
    });
    const k = state.sortKey;
    rows.sort((a, b) => {
      const av = a[k], bv = b[k];
      if (typeof av === 'string' || typeof bv === 'string') {
        return state.sortDir * String(av || '').localeCompare(String(bv || ''));
      }
      const x = av === null || av === undefined ? -Infinity : av;
      const y = bv === null || bv === undefined ? -Infinity : bv;
      return state.sortDir * (x - y);
    });
    return rows;
  }

  // ---- Static parts: header, lede, chart, model -----------------------------------------------------

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark', 'aria-hidden': 'true' }), el('span', { class: 'brand-name' }, 'Token Radar')),
      el('div', { class: 'top-meta' },
        el('span', null, 'Snapshot ' + R.as_of),
        el('span', null, 'Source ' + R.source),
        el('span', null, 'Model ' + R.model_version)));
  }

  function lede() {
    const top = R.rows[0];
    const facts = [
      ['Ranked protocols', String(R.board_size)],
      ['Watchlist', String(R.watchlist_size)],
      ['Early radar', String(R.early_size)],
      ['Live tokens shown', String(R.live_size)],
      ['Top implied value', top ? usd(top.implied_value_usd) : '—'],
    ];
    return el('section', { class: 'lede' },
      el('h1', null, 'Pre-token protocols, ranked by what their launch could be worth'),
      el('p', null, 'Each protocol with no token yet gets an implied launch value: its TVL times the market-cap/TVL multiple that live tokens in the same category trade at, adjusted for 7-day growth, maturity and chain breadth. Click a row for the derivation and a six-step farm plan.'),
      el('div', { class: 'facts' }, ...facts.map((f) => el('div', { class: 'fact' }, el('span', null, f[0]), el('b', null, f[1])))));
  }

  function chart() {
    const top = R.rows.slice(0, 10);
    const W = 960, rowH = 26, labelW = 220, valueW = 90;
    const H = top.length * rowH + 8;
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('width', '100%');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Top 10 protocols by implied value');
    const barMax = W - labelW - valueW;
    top.forEach((r, i) => {
      const y = i * rowH + 4;
      const w = Math.max(2, (r.implied_value_usd / maxImplied) * barMax);
      const label = document.createElementNS(NS, 'text');
      label.setAttribute('x', '0');
      label.setAttribute('y', String(y + 16));
      label.setAttribute('class', 'chart-label');
      label.textContent = `${r.rank}. ${r.name}`;
      const bar = document.createElementNS(NS, 'rect');
      bar.setAttribute('x', String(labelW));
      bar.setAttribute('y', String(y + 4));
      bar.setAttribute('height', '14');
      bar.setAttribute('rx', '3');
      bar.setAttribute('width', String(w));
      bar.setAttribute('class', 'chart-bar');
      const value = document.createElementNS(NS, 'text');
      value.setAttribute('x', String(labelW + w + 8));
      value.setAttribute('y', String(y + 16));
      value.setAttribute('class', 'chart-value');
      value.textContent = usd(r.implied_value_usd);
      svg.append(label, bar, value);
    });
    return el('section', { class: 'panel' },
      el('h2', null, 'Top 10 by implied value'),
      el('p', { class: 'sub' }, 'Bars scale to the strongest row on the board.'),
      el('div', { class: 'chart-wrap' }, svg));
  }

  function modelPanel() {
    const m = R.model;
    const formula = [
      'implied = TVL × category multiple × growth × maturity × breadth',
      `category multiple = median(mcap / TVL) of live tokens in the category, n ≥ ${m.multiple_min_n}, else the snapshot-wide ${times(R.global_multiple)}; clamped ${m.multiple_floor}–${m.multiple_cap}`,
      `growth   = 1 + clamp(change_7d, ${m.growth_floor}%, ${m.growth_cap}%) × ${m.growth_weight}`,
      `maturity = ${m.maturity_floor} + min(age, ${m.maturity_days} d) / ${m.maturity_days} × ${m.maturity_range}   (unknown age counts as ${m.unknown_age_days} d)`,
      `breadth  = 1 + min(chains − 1, ${m.breadth_max_extra}) × ${m.breadth_step}`,
    ].join('\n');
    const mults = (R.multiples || []).slice().sort((a, b) => b.n - a.n);
    return el('section', { class: 'panel', id: 'model' },
      el('h2', null, 'The model'),
      el('p', { class: 'sub' }, `Version ${R.model_version}. No protocol is special-cased by name; every factor comes from the snapshot.`),
      el('div', { class: 'formula' }, formula),
      el('h3', null, 'Category multiples from live tokens'),
      el('div', { class: 'table-wrap' },
        el('table', { class: 'mults' },
          el('thead', null, el('tr', null, el('th', null, 'Category'), el('th', { class: 'num' }, 'Multiple'), el('th', { class: 'num' }, 'Live peers'))),
          el('tbody', null, ...mults.map((x) => el('tr', null,
            el('td', null, x.category), el('td', { class: 'num' }, times(x.multiple)), el('td', { class: 'num' }, String(x.n))))))));
  }

  // ---- Controls -------------------------------------------------------------------------------------

  const countNode = el('span', { class: 'count', 'aria-live': 'polite' });
  const tableHost = el('section', { class: 'panel' });

  function select(id, label, values, key) {
    const s = el('select', { id: id, onchange: (e) => { state[key] = e.target.value; renderTable(); } },
      el('option', { value: '' }, 'All'), ...values.map((v) => el('option', { value: v }, v)));
    return el('div', { class: 'field' }, el('label', { for: id }, label), s);
  }

  function toggleGroup(label, key, options) {
    const buttons = options.map(([value, text]) => el('button', {
      type: 'button',
      'aria-pressed': state[key] === value ? 'true' : 'false',
      onclick: () => {
        state[key] = value;
        buttons.forEach((b, i) => b.setAttribute('aria-pressed', options[i][0] === value ? 'true' : 'false'));
        renderTable();
      },
    }, text));
    return el('div', { class: 'field' }, el('span', { class: 'sub' }, label), el('div', { class: 'tabs' }, ...buttons));
  }

  function controls() {
    const search = el('input', {
      type: 'search', id: 'q', placeholder: 'Name or slug',
      oninput: (e) => { state.query = e.target.value; renderTable(); },
    });
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q' }, 'Search'), search),
      select('cat', 'Category', categories, 'category'),
      select('chain', 'Chain', chains, 'chain'),
      toggleGroup('Scope', 'scope', [['all', 'All'], ['watch', 'Watchlist'], ['early', 'Early']]),
      toggleGroup('View', 'view', [['board', 'Pre-token board'], ['live', 'Live tokens']]),
      countNode);
  }

  // ---- The board and the live table -----------------------------------------------------------------

  const COLUMNS = [
    ['rank', 'Rank', true],
    ['name', 'Protocol', false],
    ['category', 'Category', false],
    ['tvl_usd', 'TVL', true],
    ['change_7d', '7d', true],
    ['age_days', 'Age', true],
    ['implied_value_usd', 'Implied value', true],
  ];

  function sortButton(key, text) {
    const arrow = state.sortKey === key ? (state.sortDir < 0 ? ' ↓' : ' ↑') : '';
    return el('button', {
      type: 'button',
      onclick: () => {
        if (state.sortKey === key) state.sortDir = -state.sortDir;
        else { state.sortKey = key; state.sortDir = key === 'name' || key === 'category' || key === 'rank' ? 1 : -1; }
        renderTable();
      },
    }, text + arrow);
  }

  function signClass(n) {
    return n > 0 ? 'pos' : n < 0 ? 'neg' : '';
  }

  function boardRow(r) {
    return el('tr', {
      tabindex: '0',
      'data-slug': r.slug,
      'data-selected': state.selected === r.slug ? 'true' : null,
      onclick: () => openDetail(r),
      onkeydown: (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r); return; }
        moveFocus(e);
      },
    },
      el('td', { class: 'num' }, String(r.rank)),
      el('td', { class: 'name' }, el('b', null, r.name), el('span', { class: 'sub' }, (r.chains || []).slice(0, 3).join(', ') || '—')),
      el('td', null, r.category || 'Other', ' ', el('span', { class: 'badge ' + (isWatch(r) ? 'watch' : 'early') }, isWatch(r) ? 'watchlist' : 'early')),
      el('td', { class: 'num' }, usd(r.tvl_usd)),
      el('td', { class: 'num ' + signClass(r.change_7d) }, pct(r.change_7d)),
      el('td', { class: 'num' }, days(r.age_days)),
      el('td', { class: 'num' }, el('span', { class: 'implied' },
        usd(r.implied_value_usd),
        el('span', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: `width:${Math.max(2, (r.implied_value_usd / maxImplied) * 100).toFixed(1)}%` })))));
  }

  // Arrow keys walk the board's rows, Home and End jump to its ends.
  function moveFocus(e) {
    const rows = Array.from(tableHost.querySelectorAll('tbody tr[tabindex]'));
    const i = rows.indexOf(e.currentTarget);
    let next = -1;
    if (e.key === 'ArrowDown') next = Math.min(rows.length - 1, i + 1);
    else if (e.key === 'ArrowUp') next = Math.max(0, i - 1);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = rows.length - 1;
    if (next < 0 || !rows[next]) return;
    e.preventDefault();
    rows[next].focus();
  }

  // '/' focuses the search from anywhere on the page, as most dashboards do.
  document.addEventListener('keydown', (e) => {
    if (e.key !== '/' || dialog.open) return;
    const t = e.target;
    if (t instanceof HTMLInputElement || t instanceof HTMLSelectElement) return;
    const q = document.getElementById('q');
    if (q) { e.preventDefault(); q.focus(); }
  });

  // The empty state names what is filtering the rows and offers one button that clears it all.
  function emptyState() {
    const active = [];
    if (state.query.trim()) active.push(`search "${state.query.trim()}"`);
    if (state.category) active.push(`category ${state.category}`);
    if (state.chain) active.push(`chain ${state.chain}`);
    if (state.view === 'board' && state.scope !== 'all') active.push(`scope ${state.scope === 'watch' ? 'watchlist' : 'early'}`);
    const reset = el('button', {
      type: 'button', class: 'button primary',
      onclick: () => {
        state.query = ''; state.category = ''; state.chain = ''; state.scope = 'all';
        document.getElementById('q').value = '';
        document.getElementById('cat').value = '';
        document.getElementById('chain').value = '';
        document.querySelectorAll('.tabs button').forEach((b) => {
          if (b.textContent === 'All') b.setAttribute('aria-pressed', 'true');
          else if (b.textContent === 'Watchlist' || b.textContent === 'Early') b.setAttribute('aria-pressed', 'false');
        });
        renderTable();
      },
    }, 'Clear all filters');
    return el('div', { class: 'empty' },
      el('h2', null, 'No protocols match'),
      el('p', null, active.length ? 'Filtering by ' + active.join(', ') + '.' : 'Nothing to show.'),
      reset);
  }

  function renderBoard() {
    const rows = visibleRows();
    countNode.textContent = `${rows.length} of ${R.rows.length} protocols`;
    tableHost.replaceChildren();
    if (rows.length === 0) { tableHost.append(emptyState()); return; }
    const sortedBy = COLUMNS.find((c) => c[0] === state.sortKey)[1].toLowerCase();
    tableHost.append(el('div', { class: 'table-wrap' },
      el('table', null,
        el('caption', null, el('h2', null, 'Pre-token board'), el('span', { class: 'sub' }, 'Sorted by ' + sortedBy)),
        el('thead', null, el('tr', null, ...COLUMNS.map(([k, t, num]) => el('th', { class: num ? 'num' : null, scope: 'col' }, sortButton(k, t))))),
        el('tbody', null, ...rows.map(boardRow)))));
  }

  function renderLive() {
    const q = state.query.trim().toLowerCase();
    const all = R.live || [];
    const rows = all.filter((r) =>
      (!q || r.name.toLowerCase().includes(q) || r.slug.toLowerCase().includes(q)) &&
      (!state.category || (r.category || 'Other') === state.category) &&
      (!state.chain || (r.chains || []).includes(state.chain)));
    countNode.textContent = `${rows.length} of ${all.length} live tokens`;
    tableHost.replaceChildren();
    if (rows.length === 0) { tableHost.append(emptyState()); return; }
    tableHost.append(el('div', { class: 'table-wrap' },
      el('table', null,
        el('caption', null, el('h2', null, 'Live tokens'), el('span', { class: 'sub' }, 'These already trade: the market sets their value, so they are not ranked.')),
        el('thead', null, el('tr', null, el('th', null, 'Protocol'), el('th', null, 'Category'),
          el('th', { class: 'num' }, 'TVL'), el('th', { class: 'num' }, 'Market cap'), el('th', { class: 'num' }, 'Mcap/TVL'), el('th', { class: 'num' }, '7d'))),
        el('tbody', null, ...rows.map((r) => el('tr', null,
          el('td', { class: 'name' }, el('b', null, r.name), el('span', { class: 'sub' }, (r.chains || []).slice(0, 3).join(', '))),
          el('td', null, r.category || 'Other'),
          el('td', { class: 'num' }, usd(r.tvl_usd)),
          el('td', { class: 'num' }, usd(r.mcap_usd)),
          el('td', { class: 'num' }, r.multiple === null ? '—' : times(r.multiple)),
          el('td', { class: 'num ' + signClass(r.change_7d) }, pct(r.change_7d))))))));
  }

  function renderTable() {
    if (state.view === 'live') renderLive();
    else renderBoard();
  }

  // ---- The detail dialog ----------------------------------------------------------------------------

  const dialog = el('dialog', { class: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', () => {
    const slug = state.selected;
    state.selected = null;
    renderTable();
    const back = slug && tableHost.querySelector(`tr[data-slug="${CSS.escape(slug)}"]`);
    if (back) back.focus();
  });
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });

  function eqRow(label, value) {
    return el('div', null, el('span', null, label), el('b', null, value));
  }

  function openDetail(r) {
    state.selected = r.slug;
    const plan = planFor(r);
    const peers = r.comparables_n > 0
      ? `${r.comparables_n} live-token peers in ${r.category || 'Other'}`
      : 'too few live peers in the category: the snapshot-wide multiple applies';
    dialog.replaceChildren(
      el('div', { class: 'detail-head' },
        el('div', null,
          el('span', { class: 'brand-name' }, `#${r.rank} · ${isWatch(r) ? 'Watchlist' : 'Early radar'}`),
          el('h2', { id: 'detail-title' }, r.name),
          el('p', { class: 'sub' }, `${r.category || 'Other'} · ${(r.chains || []).join(', ') || 'no chain recorded'} · listed ${r.listed_at || 'unknown'}`)),
        el('button', { type: 'button', class: 'close', 'aria-label': 'Close', onclick: () => dialog.close() }, 'Close')),
      el('div', { class: 'detail-section' },
        el('h3', null, 'How the implied value is derived'),
        el('div', { class: 'equation' },
          eqRow('TVL', usd(r.tvl_usd)),
          eqRow('Category multiple (' + peers + ')', times(r.category_multiple)),
          eqRow(`Growth (7d ${pct(r.change_7d)})`, times(r.growth_multiplier)),
          eqRow(`Maturity (age ${days(r.age_days)})`, times(r.maturity_multiplier)),
          eqRow(`Breadth (${(r.chains || []).length} chains)`, times(r.breadth_multiplier)),
          eqRow('Implied launch value', usd(r.implied_value_usd)))),
      el('div', { class: 'detail-section' },
        el('h3', null, 'Farm plan'),
        el('p', { class: 'sub' }, 'Six steps from the protocol\'s own record. No airdrop is promised; this is how to qualify if one comes.'),
        el('ol', { class: 'steps' }, ...plan.map(([text, cost, time]) =>
          el('li', null, text, el('span', { class: 'cost' }, `Cost: ${cost}. Time: ${time}.`))))));
    renderTable();
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }

  // ---- Mount ----------------------------------------------------------------------------------------

  root.append(el('div', { class: 'shell' }, header(), lede(), chart(), controls(), tableHost, modelPanel()), dialog);
  renderTable();
  root.removeAttribute('aria-busy');
})();
