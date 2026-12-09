(() => {
  'use strict';

  /* ------------------------------------------------------------------ */
  /* Utilities                                                           */
  /* ------------------------------------------------------------------ */

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));

  const money = value => {
    const number = Number(value);
    if (!Number.isFinite(number)) return '';
    return `$${number.toFixed(2)}`;
  };

  const cents = value => {
    const number = Number(value);
    return Number.isFinite(number) ? `$${(number / 100).toFixed(2)}` : '';
  };

  const dateText = value => {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  };

  const timeText = value => {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  };

  const dayText = value => {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
  };

  const relativeDay = value => {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const today = new Date();
    const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const target = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const days = Math.round((target - start) / 86400000);
    if (days === 0) return 'Today';
    if (days === 1) return 'Tomorrow';
    if (days === -1) return 'Yesterday';
    return date.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  };

  const initials = value => {
    const text = String(value || '').trim();
    if (!text) return '?';
    const parts = text.split(/\s+/).slice(0, 2);
    return parts.map(part => part[0]?.toUpperCase() || '').join('') || '?';
  };

  const toast = (message, kind = 'info') => {
    const host = $('#toasts');
    if (!host) return;
    const tone = kind === 'error'
      ? 'border-red-200 bg-red-50 text-red-700'
      : kind === 'success'
        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
        : 'border-slate-200 bg-white text-slate-700';
    const card = document.createElement('div');
    card.className = `rounded-xl border ${tone} px-4 py-3 text-sm font-semibold shadow-2xl`;
    card.textContent = message;
    host.append(card);
    setTimeout(() => card.remove(), kind === 'error' ? 7000 : 4000);
  };

  const errorText = error => String(error?.message || error || 'Something went wrong.');

  const api = async (path, options = {}) => {
    let response;
    try {
      response = await fetch(path, {
        credentials: 'same-origin',
        cache: 'no-store',
        signal: options.signal || AbortSignal.timeout(60000),
        ...options,
        headers: {
          accept: 'application/json',
          ...(options.body && !(options.body instanceof FormData) ? { 'content-type': 'application/json' } : {}),
          ...(options.method && options.method !== 'GET' ? { 'X-Credio-Request': '1' } : {}),
          ...(options.headers || {})
        }
      });
    } catch (error) {
      if (error.name === 'AbortError' || error.name === 'TimeoutError') {
        throw new Error('That took too long to save. Check your connection and try again.');
      }
      throw new Error('The workspace could not reach the server. Check your connection and try again.');
    }
    if (response.status === 401) {
      const error = new Error('Your session has expired. Sign in again.');
      error.session = true;
      throw error;
    }
    if (response.status === 423) {
      const error = new Error('Finish setting up your receptionist first.');
      error.setup = true;
      throw error;
    }
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error || payload.detail || payload.title || `The request could not be completed (${response.status}).`);
    }
    return response.status === 204 ? null : response.json().catch(() => null);
  };

  /** Read that tolerates a locked (setup-incomplete) workspace. */
  const safe = (path, fallback, options) => api(path, options).catch(error => {
    if (error.session || error.setup) return fallback;
    console.warn('Read failed', path, error.message);
    return fallback;
  });

  /**
   * Business saves replace the whole profile, so a workspace that failed to load
   * its profile must not save a payload with missing greeting/voice/style. Retry
   * the read once and let the caller stop with a clear message if it still fails.
   */
  const ensureAssistant = async () => {
    if (state.assistant) return state.assistant;
    try {
      state.assistant = await api('/api/assistant');
    } catch (error) {
      console.warn('Assistant reload failed', errorText(error));
      state.assistant = null;
    }
    return state.assistant;
  };

  /* ------------------------------------------------------------------ */
  /* State                                                               */
  /* ------------------------------------------------------------------ */

  const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
  const DAY_LABELS = { monday: 'Monday', tuesday: 'Tuesday', wednesday: 'Wednesday', thursday: 'Thursday', friday: 'Friday', saturday: 'Saturday', sunday: 'Sunday' };
  const CATEGORIES = ['Accounting', 'Auto Repair', 'Cleaning', 'Dentist', 'Electrician', 'Healthcare', 'Home Care',
    'Home services', 'Hospitality', 'HVAC', 'IT Support', 'Landscaping', 'Law Firm', 'Legal', 'Locksmith', 'Other',
    'Other / General receptionist', 'Pest Control', 'Plumbing', 'Property Management', 'Real Estate', 'Restaurant',
    'Retail / Local Shop', 'Roofing', 'Salon', 'Veterinary'];
  const TIME_ZONES = ['UTC', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles',
    'America/Phoenix', 'America/Toronto', 'America/Vancouver', 'Europe/London', 'Europe/Berlin', 'Europe/Paris',
    'Asia/Bangkok', 'Asia/Singapore', 'Australia/Sydney'];

  const state = {
    session: null,
    assistant: null,
    profiles: [],
    defaultProfileId: null,
    numbers: { numbers: [] },
    status: null,
    activation: null,
    callValue: null,
    calls: [],
    callbacks: [],
    contacts: [],
    calendar: [],
    calendarMeta: { timeZone: 'UTC', hasMore: false },
    billing: null,
    onboarding: null,
    catalog: [],
    knowledge: { documents: [], maxDocuments: 8, maxFileBytes: 5242880 },
    digest: null,
    integrations: null,
    phoneReadiness: null,
    forwarding: null,
    forwardingRules: null,
    preferences: null,
    phoneSetup: null,
    tickets: [],
    selected: { contact: null, call: null, followup: null, calendar: null, agent: null },
    panel: { closed: {}, auto: {}, drawer: null },
    editing: { contact: null, catalog: null },
    hoursDraft: null,
    ui: {
      callsSearch: '', callsFilter: 'all', followupsSearch: '', contactsSearch: '',
      calendarSearch: '', calendarScope: 'upcoming', businessTab: 'details',
      settingsTab: 'plan', phoneTab: 'recording', catalogKind: 'Service', catalogSearch: { Service: '', Product: '' }, supportDone: false,
      agentSearch: '', calendarMonth: null, calendarDay: null, planInterval: 'monthly', valueStatus: ''
    }
  };

  const profile = () => state.profiles.find(item => item.id === state.selected.agent) || null;

  /* ------------------------------------------------------------------ */
  /* Shell                                                               */
  /* ------------------------------------------------------------------ */

  const labels = {
    overview: 'Overview', calls: 'Conversations', followups: 'Follow-ups', contacts: 'Contacts',
    calendar: 'Calendar', business: 'Business', services: 'Services', products: 'Products',
    agents: 'Agents', knowledge: 'Knowledge', workflows: 'Workflows', phone: 'Phone',
    settings: 'Settings', support: 'Support'
  };

  const view = name => $(`[data-view="${name}"]`);
  // `#page/section` deep-links one in-page section; `#page` alone keeps the
  // group's remembered (or first) section open.
  const hashParts = () => (location.hash || '#overview').slice(1).split('?')[0].split('/');
  const currentPage = () => hashParts()[0] || 'overview';
  const hashSection = () => hashParts()[1] || null;
  const sectionHash = (page, section) => `#${page}${section ? `/${section}` : ''}`;

  /** Mirror the open-section state onto the rendered groups and the menu links. */
  const updateSectionLinks = page => {
    const open = sectionOpen(page);
    $$('[data-page][data-section]').forEach(link => {
      const active = link.dataset.page === page && link.dataset.section === open;
      link.setAttribute('aria-current', active ? 'location' : 'false');
      link.classList.toggle('bg-blue-50', active);
      link.classList.toggle('text-blue-700', active);
      link.classList.toggle('font-semibold', active);
      link.classList.toggle('text-slate-500', !active);
    });
  };

  const applySectionState = page => {
    const open = sectionOpen(page);
    $$(`[data-view="${page}"] [data-section-stack]`).forEach(stack => {
      $$('[data-section]', stack).forEach(section => {
        const expanded = section.dataset.section === open;
        $('[data-section-toggle]', section)?.setAttribute('aria-expanded', String(expanded));
        const body = $('.section-body', section);
        if (body) body.hidden = !expanded;
      });
    });
    updateSectionLinks(page);
  };

  const setPage = (page, { scroll = true, section = undefined } = {}) => {
    const name = labels[page] ? page : 'overview';
    const requested = section === undefined ? hashSection() : section;
    if (sectionKeys(name).length) {
      const valid = normaliseSection(name, requested);
      if (valid) setSectionOpen(name, valid);
      else if (!sectionOpen(name)) setSectionOpen(name, firstSection(name));
    }

    $$('[data-view]').forEach(section => { section.hidden = section.dataset.view !== name; });
    $$('.nav-item').forEach(item => {
      const active = item.dataset.page === name;
      item.setAttribute('aria-current', active ? 'page' : 'false');
      item.classList.toggle('bg-blue-50', active);
      item.classList.toggle('text-blue-700', active);
      item.classList.toggle('font-semibold', active);
      item.classList.toggle('text-slate-600', !active);
    });
    $('#crumb').textContent = labels[name];
    const hash = sectionHash(name, sectionOpen(name));
    if (location.hash !== hash) history.replaceState(null, '', hash);
    closeDrawer();
    document.body.classList.remove('panel-open');
    state.panel.drawer = null;
    // Below 1024px the panel is a drawer: a navigation always lands on the list.
    if (!desktopLayout() && $(`[data-view="${name}"] [data-record-panel].is-open:not([data-panel-held="true"])`)) closeRecordPanel(false, { restoreFocus: false });
    applySectionState(name);
    if (scroll) window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
    panelScrollLock();
    animatePanel();
    return name;
  };

  /* ------------------------------------------------------------------ */
  /* Overlay layers                                                      */
  /* Only one overlay is interactive at a time: the side menu and the    */
  /* selected-record drawer close each other, Escape closes the topmost  */
  /* one only, and each layer traps Tab and hands focus back on close.   */
  /* ------------------------------------------------------------------ */

  const focusableSelector = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

  const focusableIn = root => (root
    ? Array.from(root.querySelectorAll(focusableSelector)).filter(node => node.getClientRects().length > 0)
    : []);

  const moveFocus = node => {
    if (!node || typeof node.focus !== 'function') return false;
    node.focus({ preventScroll: true });
    return true;
  };

  const drawerPanel = () => (desktopLayout() ? null : $(openPanelSelector));

  const trapTab = (root, event) => {
    if (event.key !== 'Tab' || !root) return false;
    const items = focusableIn(root);
    if (!items.length) { event.preventDefault(); return true; }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (!root.contains(active)) { event.preventDefault(); moveFocus(first); return true; }
    if (event.shiftKey && active === first) { event.preventDefault(); moveFocus(last); return true; }
    if (!event.shiftKey && active === last) { event.preventDefault(); moveFocus(first); return true; }
    return false;
  };

  let navReturnFocus = null;

  const openDrawer = () => {
    const sidebar = $('#sidebar');
    if (!sidebar || !sidebar.classList.contains('hidden')) return;
    // One overlay at a time: the record drawer gives way to the side menu.
    if (drawerPanel()) closeRecordPanel(false, { restoreFocus: false });
    navReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : $('#menu');
    sidebar.classList.remove('hidden');
    sidebar.classList.add('flex', 'flex-col');
    $('#nav-backdrop').classList.remove('hidden');
    $('#menu').setAttribute('aria-expanded', 'true');
    document.body.classList.add('menu-open');
    moveFocus(sidebar);
  };

  const closeDrawer = ({ restoreFocus = true } = {}) => {
    if (window.matchMedia('(min-width: 1024px)').matches) return false;
    const sidebar = $('#sidebar');
    if (!sidebar || sidebar.classList.contains('hidden')) return false;
    const hadFocus = sidebar.contains(document.activeElement);
    sidebar.classList.add('hidden');
    sidebar.classList.remove('flex', 'flex-col');
    $('#nav-backdrop').classList.add('hidden');
    $('#menu').setAttribute('aria-expanded', 'false');
    document.body.classList.remove('menu-open');
    if (restoreFocus && hadFocus) moveFocus(navReturnFocus || $('#menu'));
    navReturnFocus = null;
    return true;
  };

  /* GH #12: one theme writer. `theme-init.js` sets the same class before first
     paint; this keeps the toggle, the toolbar and later reads consistent. */
  const applyTheme = (dark, { persist = true } = {}) => {
    const root = document.documentElement;
    root.classList.toggle('dark', dark);
    root.dataset.theme = dark ? 'dark' : 'light';
    const toggle = $('#theme-toggle');
    if (toggle) {
      const label = dark ? 'Switch to light theme' : 'Switch to dark theme';
      toggle.setAttribute('aria-pressed', String(dark));
      toggle.setAttribute('aria-label', label);
      toggle.setAttribute('title', label);
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#0d1219' : '#f7f5f0');
    if (!persist) return;
    try { localStorage.setItem('receptionist-theme', dark ? 'dark' : 'light'); } catch { /* ignore */ }
  };

  /* GH #12: the header pill is a real subscription read, not a liveness claim.
     A failed billing read says "Status unknown" instead of implying all is well. */
  const renderPlanStatus = () => {
    const pill = $('#plan-status');
    if (!pill) return;
    const base = 'plan-status hidden items-center whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold sm:inline-flex ';
    const paint = (label, tone, detail) => {
      pill.className = `${base}${tone}`;
      pill.textContent = label;
      pill.setAttribute('aria-label', `${label}. ${detail}`);
      pill.setAttribute('title', detail);
    };
    const subscription = state.billing?.subscription;
    if (!subscription?.status) {
      paint('Status unknown', 'bg-slate-100 text-slate-600',
        'Plan status could not be read. Open Subscription settings to check.');
      return;
    }
    const status = String(subscription.status).toLowerCase();
    if (status === 'active' || status === 'trialing') {
      const plan = subscription.planName || 'Plan';
      paint(`${plan} · ${status === 'trialing' ? 'Trialing' : 'Active'}`, 'bg-emerald-50 text-emerald-700',
        'Open Subscription settings.');
    } else if (status === 'none') {
      paint('Free plan', 'bg-slate-100 text-slate-600',
        'No paid plan is active. Open Subscription settings to compare plans.');
    } else if (status === 'past_due' || status === 'unpaid') {
      paint('Payment issue', 'bg-amber-50 text-amber-700',
        'Open Subscription settings to resolve billing.');
    } else if (status === 'canceled') {
      paint('Plan ended', 'bg-slate-100 text-slate-600',
        'Open Subscription settings to choose a plan.');
    } else {
      paint(`Plan ${status.replace(/_/g, ' ')}`, 'bg-amber-50 text-amber-700',
        'Open Subscription settings to check the plan state.');
    }
  };

  const renderShell = () => {
    // theme-init.js already applied the persisted/system choice before paint.
    applyTheme(document.documentElement.classList.contains('dark'), { persist: false });

    const businessName = state.assistant?.businessName?.trim();
    $('#sidebar-business').textContent = businessName || 'Your business';
    $('#sidebar-initial').textContent = initials(businessName || 'Workspace');
    $('#sidebar-email').textContent = state.session?.email || 'Workspace';
    $('#avatar').textContent = initials(state.session?.name || state.session?.email || 'US');

    const followups = state.callbacks.length;
    const badge = $('#nav-followups-count');
    badge.textContent = String(followups);
    badge.hidden = followups === 0;

    renderPlanStatus();

    const blocked = state.onboarding && !state.onboarding.setupCompleted;
    $('#sidebar-status').innerHTML = blocked
      ? `<p class="font-semibold text-slate-700">Setup incomplete</p><p class="mt-1">Finish the steps to take your first call.</p>`
      : `<p class="font-semibold text-slate-700">Workspace ready</p><p class="mt-1">${state.status?.telephonyPhoneNumber ? 'Your receptionist number is connected.' : 'Forward calls to your receptionist.'}</p>`;
  };

  /* ------------------------------------------------------------------ */
  /* Shared building blocks                                              */
  /* ------------------------------------------------------------------ */

  const pageHeader = (title, subtitle, action = '') =>
    `<div class="mb-6 flex flex-wrap items-end justify-between gap-4"><div><h1 class="text-3xl font-extrabold tracking-tight">${esc(title)}</h1><p class="mt-2 text-sm text-slate-500">${esc(subtitle)}</p></div>${action}</div>`;

  const primaryButton = (label, attrs = '') =>
    `<button class="rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800" ${attrs}>${label}</button>`;

  const secondaryButton = (label, attrs = '') =>
    `<button class="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50" ${attrs}>${label}</button>`;

  const badge = (text, tone = 'slate') =>
    `<span class="rounded-full bg-${tone}-50 px-3 py-1 text-xs font-semibold text-${tone}-700">${esc(text)}</span>`;

  const emptyState = (title, copy, action = '') =>
    `<div class="rounded-xl border border-slate-200 bg-white p-10 text-center"><p class="text-sm font-semibold">${esc(title)}</p><p class="mx-auto mt-1 max-w-md text-xs text-slate-500">${esc(copy)}</p>${action ? `<div class="mt-4 flex justify-center">${action}</div>` : ''}</div>`;

  const panel = (inner, extra = '') =>
    `<div class="rounded-xl border border-slate-200 bg-white p-5 ${extra}">${inner}</div>`;

  // In-page sections (GH #9). Real disclosure buttons, never removed content:
  // see wwwroot/v2/sections.js for the markup contract and the group order.
  const sectionKeys = group => window.ReceptionistSections.keys(group);
  const normaliseSection = (group, value) => window.ReceptionistSections.normalise(group, value);
  const firstSection = group => window.ReceptionistSections.first(group);
  const sections = (group, bodies) => window.ReceptionistSections.render(group, sectionOpen(group), bodies);

  /** The open section for a group, or null when every section is collapsed. */
  const sectionOpen = group => {
    if (group === 'business') return normaliseSection(group, state.ui.businessTab);
    if (group === 'settings') return normaliseSection(group, state.ui.settingsTab);
    if (group === 'phone') return normaliseSection(group, state.ui.phoneTab);
    return null;
  };

  const setSectionOpen = (group, key) => {
    const value = normaliseSection(group, key);
    if (group === 'business') state.ui.businessTab = value;
    if (group === 'settings') state.ui.settingsTab = value;
    if (group === 'phone') state.ui.phoneTab = value;
  };

  const fieldLabel = (label, control, hint = '') =>
    `<label class="grid gap-2 text-sm font-semibold">${esc(label)}${control}${hint ? `<span class="text-xs font-normal text-slate-500">${esc(hint)}</span>` : ''}</label>`;

  const input = (name, value = '', attrs = '') =>
    `<input name="${esc(name)}" value="${esc(value)}" class="h-11 rounded-lg border border-slate-300 px-3 font-normal" ${attrs}/>`;

  const textarea = (name, value = '', attrs = '') =>
    `<textarea name="${esc(name)}" class="min-h-24 rounded-lg border border-slate-300 p-3 font-normal" ${attrs}>${esc(value)}</textarea>`;

  const select = (name, options, value, attrs = '') =>
    `<select name="${esc(name)}" class="h-11 rounded-lg border border-slate-300 px-3 font-normal" ${attrs}>${options.map(option => {
      const optionValue = typeof option === 'string' ? option : option.value;
      const optionLabel = typeof option === 'string' ? option : option.label;
      return `<option value="${esc(optionValue)}" ${String(optionValue) === String(value ?? '') ? 'selected' : ''}>${esc(optionLabel)}</option>`;
    }).join('')}</select>`;

  const recordShell = ({ title, subtitle, action = '', above = '', searchId, searchPlaceholder, searchValue, list, listId, detail }) =>
    pageHeader(title, subtitle, action) + above +
    `<div class="record-layout">
       <div class="rounded-xl border border-slate-200 bg-white p-3">
         ${searchId ? `<input id="${esc(searchId)}" value="${esc(searchValue || '')}" class="mb-3 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm" placeholder="${esc(searchPlaceholder)}" aria-label="${esc(searchPlaceholder)}"/>` : ''}
         <div class="space-y-2" id="${esc(listId)}">${list}</div>
       </div>
       ${detail}
     </div>`;

  const desktopLayout = () => window.matchMedia('(min-width: 1024px)').matches;

  // The selected record opens the panel; closing it must stay closed until the
  // customer picks another record, so the closed flag is per record view.
  const chooseRecord = (record, items) => {
    const chosen = items.find(item => item.id === state.selected[record]) || null;
    if (chosen) {
      state.panel.auto[record] = false;
      // Below 1024px the panel is a drawer, so it only opens on an explicit pick.
      return desktopLayout() || state.panel.drawer === record ? chosen : null;
    }
    if (state.panel.closed[record]) return null;
    const fallback = desktopLayout() ? (items[0] || null) : null;
    state.panel.auto[record] = Boolean(fallback);
    return fallback;
  };

  const openPanelSelector = '[data-view]:not([hidden]) [data-record-panel].is-open:not([data-panel-held="true"])';

  const recordPanel = ({
    page, record, label, title = '', subtitle = '', meta = '', leading = '', body = '', actions = '',
    formOpen = '', formClose = '', closable = true, held = false,
    emptyTitle = 'Nothing selected', emptyCopy = 'Choose a record from the list to see its details.'
  }) => {
    const target = `data-panel-page="${esc(page)}" data-panel-record="${esc(record)}"`;
    // A held panel is page furniture, not a selected record, so it never dims the page.
    const backdrop = held
      ? '<div class="record-panel-backdrop" data-panel-backdrop hidden aria-hidden="true"></div>'
      : '<div class="record-panel-backdrop" data-panel-backdrop aria-hidden="true"></div>';
    if (!title) {
      return `<div class="record-panel-backdrop" data-panel-backdrop hidden aria-hidden="true"></div>
        <aside class="record-panel" data-record-panel ${target} data-empty="true">
          <div class="record-panel-empty">
            <p class="text-sm font-semibold text-slate-600">${esc(emptyTitle)}</p>
            <p class="mt-1 max-w-xs text-xs text-slate-500">${esc(emptyCopy)}</p>
          </div>
        </aside>`;
    }
    return `${backdrop}
      <aside class="record-panel is-open" data-record-panel ${target} data-empty="false"${held ? ' data-panel-held="true"' : ''} aria-label="${esc(label)}">
        <header class="record-panel-header">
          ${leading}
          <div class="min-w-0 flex-1">
            <p class="text-[11px] font-bold uppercase tracking-wider text-slate-400">${esc(label)}</p>
            <h2 class="mt-1 line-clamp-2 text-lg font-bold leading-6">${title}</h2>
            ${subtitle ? `<p class="mt-1 truncate text-sm text-slate-500">${subtitle}</p>` : ''}
          </div>
          <div class="flex shrink-0 items-center gap-2">
            ${meta}
            ${closable ? `<button class="record-panel-close" type="button" data-close-panel="${esc(record)}" aria-label="Close ${esc(label.toLowerCase())}">×</button>` : ''}
          </div>
        </header>
        ${formOpen}
        <div class="record-panel-body">${body}</div>
        ${actions ? `<footer class="record-panel-footer">${actions}</footer>` : ''}
        ${formClose}
      </aside>`;
  };

  const panelScrollLock = () => {
    document.body.classList.toggle('panel-open', Boolean($(openPanelSelector)));
  };

  const animatePanel = () => {
    const node = $(openPanelSelector);
    if (!node) return;
    node.classList.remove('is-entering');
    void node.offsetWidth;
    node.classList.add('is-entering');
    window.setTimeout(() => node.classList.remove('is-entering'), 420);
  };

  // The list button that opened a drawer is rebuilt by render(), so focus is
  // handed back to the fresh button for the same record, then to its page.
  const recordTriggerSelector = (record, id) => {
    if (!record || !id) return null;
    const attribute = {
      contact: 'data-select-contact', call: 'data-select-call', followup: 'data-select-followup',
      calendar: 'data-select-calendar', agent: 'data-select-agent'
    }[record] || (String(record).startsWith('catalog') ? 'data-select-catalog' : null);
    return attribute ? `[${attribute}="${String(id).replace(/["\\]/g, '\\$&')}"]` : null;
  };

  const openRecord = (record, id, render) => {
    // One overlay at a time: the side menu gives way to the record drawer.
    closeDrawer({ restoreFocus: false });
    state.panel.closed[record] = false;
    state.panel.drawer = record;
    state.selected[record] = id;
    render();
    panelScrollLock();
    animatePanel();
    const node = $(openPanelSelector);
    if (!node || desktopLayout()) return;
    node.setAttribute('role', 'dialog');
    node.setAttribute('aria-modal', 'true');
    moveFocus(node.querySelector('[data-close-panel]') || focusableIn(node)[0]);
  };

  const closeRecordPanel = (remember = true, { restoreFocus = true } = {}) => {
    const node = $(openPanelSelector);
    if (!node) return false;
    const { panelPage: page, panelRecord: record } = node.dataset;
    const returnSelector = recordTriggerSelector(record, record ? state.selected[record] : null);
    node.removeAttribute('role');
    node.removeAttribute('aria-modal');
    if (record) {
      if (remember) state.panel.closed[record] = true;
      state.selected[record] = null;
      state.panel.auto[record] = false;
    }
    state.panel.drawer = null;
    if (page) renderPage(page);
    panelScrollLock();
    if (restoreFocus && !desktopLayout()) {
      moveFocus($(returnSelector) || $(`[data-page="${page}"]`) || $('#menu'));
    }
    return true;
  };

  const listButton = (selected, attrs, title, line, meta = '') =>
    `<button class="w-full rounded-lg border p-3 text-left ${selected ? 'border-blue-300 bg-blue-50' : 'border-slate-200 hover:border-slate-300'}" ${attrs}>
       <p class="truncate text-sm font-semibold">${esc(title)}</p>
       <p class="mt-1 truncate text-xs text-slate-500">${esc(line)}</p>
       ${meta ? `<p class="mt-1 text-xs text-slate-400">${esc(meta)}</p>` : ''}
     </button>`;

  /* ------------------------------------------------------------------ */
  /* Overview                                                            */
  /* ------------------------------------------------------------------ */

  const setupCard = () => {
    const onboarding = state.onboarding;
    if (!onboarding || onboarding.setupCompleted) return '';
    const steps = [
      { key: 'business', label: 'Business details', note: 'Name, services and location', done: Boolean(onboarding.knowledgeReady), action: 'business' },
      { key: 'voice', label: 'Greeting and voice', note: 'What callers hear first', done: Boolean(onboarding.voiceSetupComplete), action: 'voice' },
      { key: 'phone', label: 'Business phone', note: 'Forward your line to the receptionist', done: Boolean(onboarding.phoneSetupReady), action: 'phone' },
      { key: 'review', label: 'Review and finish', note: 'Confirm setup and open the dashboard', done: Boolean(onboarding.setupCompleted), action: 'finish' }
    ];
    const completed = steps.filter(step => step.done).length;
    const ready = steps.slice(0, 3).every(step => step.done);
    return `<section class="mb-5 rounded-xl border border-slate-200 bg-white p-5">
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div><p class="text-xs font-bold uppercase tracking-[0.16em] text-blue-700">Finish your setup</p><h2 class="mt-1 text-lg font-bold">${completed} of ${steps.length} steps complete</h2></div>
        <div class="flex items-center gap-3"><p class="text-sm text-slate-500">A few details and your receptionist is live.</p><button class="text-xs font-semibold text-slate-500 underline underline-offset-4" data-defer-onboarding type="button">Finish later</button></div>
      </div>
      <div class="mt-4 h-2 overflow-hidden rounded-full bg-slate-100"><div class="h-full rounded-full bg-blue-700" style="width:${Math.round(completed / steps.length * 100)}%"></div></div>
      <div class="mt-4 space-y-2">${steps.map((step, index) => `
        <div class="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 p-3">
          <span class="grid h-8 w-8 shrink-0 place-items-center rounded-full ${step.done ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'} text-xs font-bold">${step.done ? '✓' : index + 1}</span>
          <div class="min-w-0 flex-1"><p class="text-sm font-semibold">${step.label}</p><p class="mt-0.5 text-xs text-slate-500">${step.note}</p></div>
          <button class="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold ${step.action === 'finish' && !ready ? 'opacity-50' : ''}" data-setup-action="${step.action}" ${step.action === 'finish' && !ready ? 'disabled' : ''}>${step.done ? 'Edit' : step.action === 'finish' ? 'Finish setup' : 'Set up'}</button>
        </div>`).join('')}
      </div>
    </section>`;
  };

  /* Setup activation checklist (GH #18). Every row is drawn from the server's
     /api/workspace/activation signal; there is no customer checkbox. The state is
     always written as text as well as colour, and a step Receptionist cannot read
     is shown as "Not measurable yet" instead of a green checkmark. */
  const ACTIVATION_STATES = {
    done: { text: 'Done', tone: 'bg-emerald-50 text-emerald-700' },
    pending: { text: 'Pending', tone: 'bg-amber-50 text-amber-700' },
    not_measurable: { text: 'Not measurable yet', tone: 'bg-slate-100 text-slate-600' }
  };

  const activationCard = () => {
    const steps = Array.isArray(state.activation?.steps) ? state.activation.steps : [];
    if (!steps.length) return '';
    // This is the activation checklist for a launched workspace, not onboarding.
    if (!state.onboarding?.setupCompleted) return '';
    if (steps.every(step => step.state === 'done')) return '';
    const done = steps.filter(step => step.state === 'done').length;
    return `<section class="mb-5 rounded-xl border border-slate-200 bg-white p-5" id="activation-checklist" aria-labelledby="activation-title">
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div class="min-w-0"><p class="text-xs font-bold uppercase tracking-[0.16em] text-blue-700">Activation</p><h2 class="mt-1 text-lg font-bold" id="activation-title">Get your first calls</h2></div>
        <p class="text-sm text-slate-500"><span data-activation-done>${done}</span> of ${steps.length} steps done</p>
      </div>
      <ul class="mt-4 space-y-2">${steps.map(step => {
        const tone = ACTIVATION_STATES[step.state] || ACTIVATION_STATES.not_measurable;
        return `<li class="rounded-lg border border-slate-200 p-3 sm:flex sm:items-start sm:gap-3" data-activation-step="${esc(step.key)}" data-activation-state="${esc(step.state)}">
          <div class="min-w-0 flex-1">
            <p class="flex flex-wrap items-center gap-2 text-sm font-semibold"><span>${esc(step.label)}</span><span class="whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-bold ${tone.tone}" data-activation-status>${tone.text}</span></p>
            <p class="mt-1 text-xs text-slate-500">${esc(step.detail)}</p>
          </div>
          <button class="mt-3 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 sm:mt-0 sm:w-auto sm:shrink-0" type="button" data-page-link="${esc(step.actionPage)}" data-activation-action="${esc(step.key)}">${esc(step.actionLabel)}</button>
        </li>`;
      }).join('')}</ul>
    </section>`;
  };

  /* Dashboard value card (GH #16). The call count and the won value are two separate,
     separately labelled measurements: the count is the receptionist's captured inbound
     calls for the period the server states, and the won figure is only the amount the
     owner typed for a call, or the exact empty-state sentence. There is no default,
     average or estimate in this markup, so an unmarked workspace can never show £0 or
     $0 as if it had measured something. */
  const usdText = value => `$${(Number(value || 0) / 100).toLocaleString('en-US',
    { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const callValueCard = () => {
    const value = state.callValue;
    if (!value) return '';
    const period = value.periodLabel || 'Last 30 days';
    const wonCount = Number(value.wonJobCount || 0);
    const total = value.wonValueCents;
    const hasValue = total !== null && total !== undefined && Number.isFinite(Number(total));
    const points = Number(value.capturedCalls || 0);

    const captured = value.callCountAvailable
      ? `<p class="mt-2 text-3xl font-extrabold" data-captured-calls>${points}</p>`
      : `<p class="mt-2 text-sm font-semibold text-slate-600" data-captured-unavailable>Unavailable</p>
         <p class="mt-1 text-xs text-slate-500">Call history could not be read just now.</p>`;

    const won = wonCount === 0
      ? `<p class="mt-2 text-sm font-semibold text-slate-600" data-won-empty>${esc(value.emptyState)}</p>`
      : hasValue
        ? `<p class="mt-2 text-3xl font-extrabold" data-won-value>${esc(usdText(total))} <span class="text-base font-semibold text-slate-400">${esc(value.currency)}</span></p>
           <p class="mt-1 text-xs text-slate-500" data-won-count>${wonCount} won ${wonCount === 1 ? 'job' : 'jobs'}</p>`
        : `<p class="mt-2 text-sm font-semibold text-slate-600" data-won-empty-value>${wonCount} won ${wonCount === 1 ? 'job' : 'jobs'} · ${esc(value.noValueLabel)}</p>`;

    const wonList = wonCount
      ? `<ul class="mt-4 divide-y divide-slate-100" data-won-list aria-label="Won jobs">${(value.wonJobs || []).map(job => `
          <li class="flex flex-wrap items-center justify-between gap-2 py-2" data-won-job="${esc(job.callId)}">
            <span class="min-w-0 text-sm text-slate-700">${esc(job.label)}</span>
            <span class="text-sm font-semibold text-slate-700">${job.valueCents === null || job.valueCents === undefined
              ? esc(value.noValueLabel) : `${esc(usdText(job.valueCents))} ${esc(value.currency)}`}</span>
          </li>`).join('')}</ul>`
      : '';

    const markable = Array.isArray(value.markableCalls) ? value.markableCalls : [];
    const form = markable.length
      ? `<form id="value-card-form" class="mt-4 grid gap-3 sm:flex sm:flex-wrap sm:items-start" novalidate>
          <div class="min-w-0 sm:flex-1">
            <label class="block text-xs font-semibold text-slate-600" for="value-call">Call to mark as won</label>
            <select id="value-call" name="callId" class="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" aria-describedby="value-call-hint">
              <option value="">Choose a captured call</option>
              ${markable.map(call => `<option value="${esc(call.id)}">${esc(call.label)}</option>`).join('')}
            </select>
            <p class="mt-1 text-xs text-slate-500" id="value-call-hint">Only captured calls without a won mark are listed.</p>
          </div>
          <div class="sm:w-48">
            <label class="block text-xs font-semibold text-slate-600" for="value-amount">Won job value (${esc(value.currency)})</label>
            <input id="value-amount" name="value" type="text" inputmode="decimal" autocomplete="off" placeholder="Optional" class="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" aria-describedby="value-amount-hint">
            <p class="mt-1 text-xs text-slate-500" id="value-amount-hint">Your own figure. Leave it blank to record the win without an amount.</p>
          </div>
          <button type="submit" class="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700">Mark as won</button>
        </form>`
      : `<p class="mt-4 text-sm text-slate-500" data-value-no-calls>${!value.callCountAvailable
          ? 'Call history could not be read just now, so no call can be marked as won.'
          : points === 0
            ? 'Calls your receptionist captures will appear here.'
            : 'Every captured call in this period is already marked as won.'}</p>`;

    return `<section class="mb-5 rounded-xl border border-slate-200 bg-white p-5" id="call-value-card" aria-labelledby="call-value-title" data-call-value>
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div class="min-w-0"><p class="text-xs font-bold uppercase tracking-[0.16em] text-blue-700">Value</p><h2 class="mt-1 text-lg font-bold" id="call-value-title">What your captured calls are worth</h2></div>
        <p class="text-sm text-slate-500" data-value-period>Captured calls · ${esc(period)}</p>
      </div>
      <div class="mt-4 grid gap-4 sm:grid-cols-2">
        <div class="rounded-lg border border-slate-200 p-3">
          <p class="text-sm text-slate-500">Captured calls</p>
          ${captured}
          <p class="mt-1 text-xs text-slate-500" data-captured-period>${esc(period)}</p>
        </div>
        <div class="rounded-lg border border-slate-200 p-3">
          <p class="text-sm text-slate-500">Won jobs, all time</p>
          ${won}
        </div>
      </div>
      ${wonList}
      ${form}
      <p class="mt-3 text-sm font-semibold text-slate-700 focus:outline-none" role="status" data-value-status tabindex="-1">${esc(state.ui.valueStatus || '')}</p>
      <p class="mt-3 text-xs text-slate-500" data-value-note>${esc(value.valueNote)}</p>
    </section>`;
  };

  const renderOverview = () => {
    const upcoming = state.calendar
      .filter(item => item.status !== 'cancelled' && new Date(item.start) >= new Date(Date.now() - 3600000))
      .sort((a, b) => new Date(a.start) - new Date(b.start))
      .slice(0, 3);
    const recent = state.calls.slice(0, 4);
    const usage = state.billing?.usage;
    const usedMinutes = usage ? Math.round((usage.secondsUsed || 0) / 60) : 0;
    const includedMinutes = usage?.planIncludedMinutes || 0;
    const needsNumber = !(state.onboarding?.businessPhoneNumber) && (state.numbers?.numbers || []).length === 0;
    // Derived from the server catalog so the offer copy can never drift from the plan cards.
    const fromMonthly = cheapestMonthlyCents();
    const numberOfferCopy = Number.isFinite(fromMonthly)
      ? `Plans from ${moneyFromCents(fromMonthly)}/month. Pick a number and forward your calls in minutes.`
      : 'Pick a number and forward your calls in minutes.';

    view('overview').innerHTML = setupCard() +
      pageHeader('Welcome to your workspace', 'Calls, follow-ups and bookings in one place.',
        primaryButton('Configure agent', 'data-open="agent" type="button"')) +
      activationCard() +
      callValueCard() +
      `<div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        ${statCard('Calls answered', state.calls.length, 'All time', 'calls')}
        ${statCard('Open follow-ups', state.callbacks.length, 'Awaiting action', 'followups')}
        ${statCard('Contacts', state.contacts.length, 'Shared records', 'contacts')}
        ${statCard('Calendar items', state.calendar.filter(item => item.status !== 'cancelled').length, 'Scheduled', 'calendar')}
      </div>
      <div class="mt-5 grid gap-5 lg:grid-cols-2">
        ${panel(`<div class="flex items-center justify-between"><h2 class="text-lg font-bold">Recent calls</h2><button class="text-sm font-semibold text-blue-700" data-page-link="calls">View all</button></div>
          <ul class="mt-4 divide-y divide-slate-100">${recent.length ? recent.map(call => `<li class="flex items-center justify-between gap-3 py-3"><div class="min-w-0"><p class="truncate text-sm font-semibold">${esc(call.callerName || 'Caller')}</p><p class="truncate text-xs text-slate-500">${esc(call.request || call.summary || 'Conversation')}</p></div><span class="shrink-0 text-xs text-slate-400">${esc(relativeDay(call.startedAt))} · ${esc(timeText(call.startedAt))}</span></li>`).join('') : '<li class="py-6 text-sm text-slate-500">No calls yet. Share your number to get the first one.</li>'}</ul>`)}
        ${panel(`<div class="flex items-center justify-between"><h2 class="text-lg font-bold">Open follow-ups</h2><button class="text-sm font-semibold text-blue-700" data-page-link="followups">View all</button></div>
          <div class="mt-4 space-y-3">${state.callbacks.length ? state.callbacks.slice(0, 3).map(call => `<div class="rounded-lg border border-slate-200 p-3"><p class="text-sm font-semibold">${esc(call.callerName || 'Caller')}</p><p class="mt-1 text-xs text-slate-500">${esc(call.request || 'Follow-up request')}</p><p class="mt-1 text-xs text-slate-400">${esc(dateText(call.startedAt))}</p></div>`).join('') : '<p class="py-4 text-sm text-slate-500">Nothing waiting on you.</p>'}</div>`)}
      </div>
      <div class="mt-5 grid gap-5 lg:grid-cols-2">
        ${panel(`<div class="flex items-center justify-between"><h2 class="text-lg font-bold">Upcoming</h2><button class="text-sm font-semibold text-blue-700" data-page-link="calendar">Calendar</button></div>
          <div class="mt-4 space-y-3">${upcoming.length ? upcoming.map(item => `<div class="rounded-lg border border-slate-200 p-3"><p class="text-sm font-semibold">${esc(item.title)}</p><p class="text-xs text-slate-500">${esc(relativeDay(item.start))} · ${esc(timeText(item.start))}${item.location ? ` · ${esc(item.location)}` : ''}</p></div>`).join('') : '<p class="py-4 text-sm text-slate-500">Nothing scheduled.</p>'}</div>`)}
        ${panel(`<div class="flex items-center justify-between"><h2 class="text-lg font-bold">Usage this period</h2><button class="text-sm font-semibold text-blue-700" data-page-link="settings">Plan</button></div>
          <p class="mt-4 text-3xl font-extrabold">${usedMinutes}<span class="text-base font-semibold text-slate-400"> min used</span></p>
          <p class="mt-1 text-xs text-slate-500">${includedMinutes ? `${includedMinutes} minutes included · ${Math.max(0, includedMinutes - usedMinutes)} left` : 'No paid plan yet. Calls are metered per minute.'}</p>
          <div class="mt-3 h-2 overflow-hidden rounded-full bg-slate-100"><div class="h-full rounded-full bg-blue-700" style="width:${includedMinutes ? Math.min(100, Math.round(usedMinutes / includedMinutes * 100)) : 0}%"></div></div>
          <p class="mt-3 text-xs text-slate-500">${esc(usage?.paidPlanActive ? `Plan: ${usage.planDisplayName || 'active'}` : 'No paid plan yet')}</p>`)}
      </div>
      ${needsNumber ? `<div class="mt-5 rounded-xl border border-blue-200 bg-blue-50 p-5"><div class="flex flex-wrap items-center justify-between gap-4"><div><p class="text-xs font-bold uppercase tracking-[0.16em] text-blue-700">Your own number</p><h2 class="mt-1 text-lg font-bold text-slate-900">Get a local number your receptionist answers</h2><p class="mt-1 text-sm text-slate-600">${esc(numberOfferCopy)}</p></div>${primaryButton('Choose a number', 'data-open="number" type="button"')}</div></div>` : ''}`;
  };

  /* Each stat card is one link to the page it summarises (GH #34). The card keeps
     its exact markup and grid placement: the anchor is the grid item, and the
     destination is spelled out in visually hidden text so the accessible name
     says where the card goes. The chevron and states live in ui/v2.input.css. */
  const statDestination = {
    calls: 'Conversations', followups: 'Follow-ups', contacts: 'Contacts', calendar: 'Calendar'
  };
  const statCard = (label, value, note, page) =>
    `<a class="stat-link rounded-xl border border-slate-200 bg-white p-5" href="#${esc(page)}" data-page-link="${esc(page)}" data-stat-card="${esc(page)}"><p class="text-sm text-slate-500">${esc(label)}</p><p class="mt-2 text-3xl font-extrabold">${esc(value)}</p><p class="mt-1 text-xs text-slate-400">${esc(note)}</p><span class="sr-only"> — open ${esc(statDestination[page] || page)}</span></a>`;

  /* ------------------------------------------------------------------ */
  /* Conversations                                                       */
  /* ------------------------------------------------------------------ */

  const callMatches = call => {
    const term = state.ui.callsSearch.trim().toLowerCase();
    const filter = state.ui.callsFilter;
    if (filter === 'business' && call.mode !== 'signalwire-inbound') return false;
    if (filter === 'demo' && call.mode === 'signalwire-inbound') return false;
    if (filter === 'followup' && !call.callbackConfirmed) return false;
    if (!term) return true;
    return [call.callerName, call.callbackNumber, call.request, call.summary, call.callerEmail]
      .some(value => String(value || '').toLowerCase().includes(term));
  };

  const renderCalls = () => {
    const calls = state.calls.filter(callMatches);
    const selected = chooseRecord('call', calls);
    state.selected.call = selected?.id || null;

    const list = calls.length
      ? calls.map(call => listButton(selected?.id === call.id, `data-select-call="${esc(call.id)}"`,
          call.callerName || 'Caller',
          call.request || call.summary || 'Conversation',
          `${relativeDay(call.startedAt)} · ${timeText(call.startedAt)}${call.callbackConfirmed ? ' · Follow-up' : ''}`)).join('')
      : `<p class="p-3 text-sm text-slate-500">${state.calls.length ? 'No calls match this search.' : 'No calls yet.'}</p>`;

    const messages = selected?.messages || [];
    const detail = recordPanel({
      page: 'calls', record: 'call', label: 'Conversation',
      title: selected ? esc(selected.callerName || 'Caller') : '',
      subtitle: selected
        ? `${esc(dateText(selected.startedAt))}${selected.completedAt ? ` · ${esc(formatDuration(selected.startedAt, selected.completedAt))}` : ''}`
        : '',
      meta: selected ? badge(selected.status === 'ended' ? 'Completed' : (selected.status || 'Completed'), 'slate') : '',
      body: selected ? `
        <dl class="grid grid-cols-2 gap-4">
          <div><dt class="text-xs font-medium text-slate-500">Phone</dt><dd class="mt-1 text-sm">${esc(selected.callbackNumber || '—')}</dd></div>
          <div><dt class="text-xs font-medium text-slate-500">Type</dt><dd class="mt-1 text-sm">${esc(selected.mode === 'signalwire-inbound' ? 'Business call' : (selected.mode === 'gemini-live' ? 'Test call' : (selected.mode || 'Call')))}</dd></div>
          <div><dt class="text-xs font-medium text-slate-500">Follow-up</dt><dd class="mt-1 text-sm">${esc(selected.callbackConfirmed ? (selected.callbackStatus || 'Open') : '—')}</dd></div>
        </dl>
        <h3 class="mt-5 text-sm font-bold">Request</h3>
        <p class="mt-2 text-sm text-slate-600">${esc(selected.request || selected.summary || 'No request captured.')}</p>
        ${selected.summary && selected.summary !== selected.request ? `<h3 class="mt-5 text-sm font-bold">Summary</h3><p class="mt-2 text-sm text-slate-600">${esc(selected.summary)}</p>` : ''}
        ${messages.length ? `<h3 class="mt-5 text-sm font-bold">Transcript</h3><div class="mt-3 space-y-2">${messages.map(message => `<div class="rounded-lg border ${message.role === 'caller' ? 'border-slate-200 bg-slate-50' : 'border-blue-100 bg-blue-50'} p-3"><p class="text-[11px] font-bold uppercase tracking-wider ${message.role === 'caller' ? 'text-slate-500' : 'text-blue-700'}">${esc(message.role === 'caller' ? 'Caller' : 'Receptionist')}</p><p class="mt-1 text-sm text-slate-700">${esc(message.text)}</p></div>`).join('')}</div>` : ''}
        ${selected.endReason ? `<p class="mt-4 text-xs text-slate-400">Ended: ${esc(selected.endReason)}</p>` : ''}` : '',
      actions: selected ? secondaryButton('Mark reviewed', `data-review-call="${esc(selected.id)}" type="button"`) : '',
      emptyTitle: 'No conversation selected',
      emptyCopy: 'Choose a call to read its request, summary and transcript.'
    });

    view('calls').innerHTML = recordShell({
      title: 'Conversations', subtitle: 'Every call your receptionist handled.',
      action: `<div class="flex gap-2">${['all', 'business', 'demo', 'followup'].map(value => `<button class="rounded-lg border px-3 py-2 text-xs font-semibold ${state.ui.callsFilter === value ? 'border-blue-300 bg-blue-50 text-blue-700' : 'border-slate-300 bg-white text-slate-600'}" data-call-filter="${value}">${value === 'all' ? 'All' : value === 'business' ? 'Business' : value === 'demo' ? 'Test calls' : 'Follow-ups'}</button>`).join('')}</div>`,
      searchId: 'call-search', searchPlaceholder: 'Search conversations…', searchValue: state.ui.callsSearch,
      list, listId: 'calls-list', detail
    });
    panelScrollLock();
  };

  const formatDuration = (start, end) => {
    const seconds = Math.max(0, Math.round((new Date(end) - new Date(start)) / 1000));
    const minutes = Math.floor(seconds / 60);
    const rest = seconds % 60;
    return minutes ? `${minutes}m ${rest}s` : `${rest}s`;
  };

  /* ------------------------------------------------------------------ */
  /* Follow-ups                                                          */
  /* ------------------------------------------------------------------ */

  const renderFollowups = () => {
    const term = state.ui.followupsSearch.trim().toLowerCase();
    const items = state.callbacks.filter(call => !term ||
      [call.callerName, call.callbackNumber, call.request, call.summary].some(value => String(value || '').toLowerCase().includes(term)));
    const selected = chooseRecord('followup', items);
    state.selected.followup = selected?.id || null;

    const list = items.length
      ? items.map(call => listButton(selected?.id === call.id, `data-select-followup="${esc(call.id)}"`,
          call.callerName || 'Caller', call.request || 'Follow-up request',
          `${relativeDay(call.startedAt)} · ${timeText(call.startedAt)}`)).join('')
      : `<p class="p-3 text-sm text-slate-500">${state.callbacks.length ? 'Nothing matches this search.' : 'No open follow-ups.'}</p>`;

    const detail = recordPanel({
      page: 'followups', record: 'followup', label: 'Follow-up',
      title: selected ? esc(selected.callerName || 'Caller') : '',
      subtitle: selected ? esc(dateText(selected.startedAt)) : '',
      meta: selected ? badge(selected.callbackStatus === 'handled' ? 'Handled' : 'Open', selected.callbackStatus === 'handled' ? 'emerald' : 'amber') : '',
      formOpen: selected ? `<form class="record-panel-form" id="followup-form" data-followup-id="${esc(selected.id)}">` : '',
      formClose: selected ? '</form>' : '',
      body: selected ? `
        <dl class="grid grid-cols-2 gap-4">
          <div><dt class="text-xs font-medium text-slate-500">Phone</dt><dd class="mt-1 text-sm">${esc(selected.callbackNumber || '—')}</dd></div>
          <div><dt class="text-xs font-medium text-slate-500">Requested</dt><dd class="mt-1 text-sm">${esc(dateText(selected.startedAt))}</dd></div>
        </dl>
        <h3 class="mt-5 text-sm font-bold">Request</h3>
        <p class="mt-2 text-sm text-slate-600">${esc(selected.request || selected.summary || 'No request captured.')}</p>
        <label class="mt-5 grid gap-2 text-sm font-semibold">Internal notes<textarea name="notes" class="min-h-20 rounded-lg border border-slate-300 p-3 font-normal" placeholder="What did your team do?">${esc(selected.followUpNotes || '')}</textarea></label>
        <label class="mt-3 grid gap-2 text-sm font-semibold">Due back to the caller<input name="dueAt" type="datetime-local" class="h-11 rounded-lg border border-slate-300 px-3 font-normal" value="${esc(toLocalInput(selected.followUpDueAt))}"/></label>` : '',
      actions: selected ? `${primaryButton('Save notes', 'type="submit"')}${secondaryButton('Mark handled', `type="button" data-handle-followup="${esc(selected.id)}"`)}` : '',
      emptyTitle: 'No follow-up selected',
      emptyCopy: 'Choose a confirmed request to add notes and close it out.'
    });

    view('followups').innerHTML =
      recordShell({
        title: 'Follow-ups', subtitle: 'Requests your receptionist confirmed for your team.',
        searchId: 'followup-search', searchPlaceholder: 'Search follow-ups…', searchValue: state.ui.followupsSearch,
        list, listId: 'followups-list', detail
      });
    panelScrollLock();
  };

  const toLocalInput = value => {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const pad = number => String(number).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  };

  /* ------------------------------------------------------------------ */
  /* Contacts                                                            */
  /* ------------------------------------------------------------------ */

  const renderContacts = () => {
    const term = state.ui.contactsSearch.trim().toLowerCase();
    const contacts = state.contacts.filter(contact => !term ||
      [contact.name, contact.phone, contact.email, contact.company].some(value => String(value || '').toLowerCase().includes(term)));
    const selected = chooseRecord('contact', contacts);
    state.selected.contact = selected?.id || null;

    const list = contacts.length
      ? contacts.map(contact => listButton(selected?.id === contact.id, `data-select-contact="${esc(contact.id)}"`,
          contact.name || 'Contact', contact.phone || contact.email || 'Customer', contact.company || '')).join('')
      : `<p class="p-3 text-sm text-slate-500">${state.contacts.length ? 'No contacts match this search.' : 'No contacts yet.'}</p>`;

    const relatedCalls = selected
      ? state.calls.filter(call => normalisePhone(call.callbackNumber) && normalisePhone(call.callbackNumber) === normalisePhone(selected.phone)).slice(0, 5)
      : [];

    const detail = recordPanel({
      page: 'contacts', record: 'contact', label: 'Contact',
      title: selected ? esc(selected.name || 'Contact') : '',
      subtitle: selected ? esc(selected.company || selected.email || 'Customer') : '',
      leading: selected ? `<span class="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-slate-100 text-sm font-bold text-slate-600">${esc(initials(selected.name))}</span>` : '',
      body: selected ? `
        <dl class="grid gap-4">
          <div><dt class="text-xs font-medium text-slate-500">Phone</dt><dd class="mt-1 text-sm">${esc(selected.phone || '—')}</dd></div>
          <div><dt class="text-xs font-medium text-slate-500">Email</dt><dd class="mt-1 truncate text-sm">${esc(selected.email || '—')}</dd></div>
        </dl>
        ${selected.notes ? `<h3 class="mt-5 text-sm font-bold">Notes</h3><p class="mt-2 whitespace-pre-line text-sm text-slate-600">${esc(selected.notes)}</p>` : ''}
        <h3 class="mt-5 text-sm font-bold">Call history</h3>
        ${relatedCalls.length ? `<div class="mt-3 space-y-2">${relatedCalls.map(call => `<div class="rounded-lg border border-slate-200 p-3"><p class="text-sm font-semibold">${esc(call.request || call.summary || 'Conversation')}</p><p class="mt-1 text-xs text-slate-500">${esc(dateText(call.startedAt))}</p></div>`).join('')}</div>` : '<p class="mt-2 text-sm text-slate-500">No calls from this number yet.</p>'}` : '',
      actions: selected ? `${secondaryButton('Edit', `data-edit-contact="${esc(selected.id)}" type="button"`)}<button class="rounded-lg border border-red-200 px-3 py-2 text-sm font-semibold text-red-700" data-delete-contact="${esc(selected.id)}" type="button">Delete</button>` : '',
      emptyTitle: 'No contact selected',
      emptyCopy: 'Choose a contact to view their details and call history.'
    });

    view('contacts').innerHTML = recordShell({
      title: 'Contacts', subtitle: 'One shared record for each person or business.',
      action: primaryButton('Add contact', 'data-new-contact type="button"'),
      searchId: 'contact-search', searchPlaceholder: 'Search records…', searchValue: state.ui.contactsSearch,
      list, listId: 'contacts-list', detail
    });
    panelScrollLock();
  };

  const normalisePhone = value => String(value || '').replace(/[^0-9+]/g, '');

  /* ------------------------------------------------------------------ */
  /* Calendar                                                            */
  /* ------------------------------------------------------------------ */

  const dayKeyOf = value => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  };

  const renderMonthGrid = () => {
    if (!state.ui.calendarMonth) state.ui.calendarMonth = monthKeyOf(new Date());
    const [year, month] = state.ui.calendarMonth.split('-').map(Number);
    const monthIndex = month - 1;
    const startOffset = (new Date(year, monthIndex, 1).getDay() + 6) % 7;
    const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
    const todayKey = dayKeyOf(new Date());
    const byDay = {};
    state.calendar.forEach(item => {
      const date = new Date(item.start);
      if (Number.isNaN(date.getTime()) || date.getFullYear() !== year || date.getMonth() !== monthIndex) return;
      (byDay[date.getDate()] = byDay[date.getDate()] || []).push(item);
    });

    const cells = [];
    for (let blank = 0; blank < startOffset; blank += 1) cells.push('<div class="min-h-24 rounded-lg bg-slate-50"></div>');
    for (let day = 1; day <= daysInMonth; day += 1) {
      const entries = (byDay[day] || []).sort((a, b) => new Date(a.start) - new Date(b.start));
      const key = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const active = state.ui.calendarDay === key;
      cells.push(`<button type="button" data-calendar-day="${key}" class="min-h-24 rounded-lg border p-2 text-left align-top ${active ? 'border-blue-400 bg-blue-50' : 'border-slate-200 bg-white hover:border-slate-300'}">
        <span class="flex items-center justify-between">
          <span class="text-xs font-bold ${key === todayKey ? 'grid h-6 w-6 place-items-center rounded-full bg-blue-700 text-white' : 'text-slate-600'}">${day}</span>
          ${entries.length ? `<span class="text-[10px] font-semibold text-slate-400">${entries.length}</span>` : ''}
        </span>
        <span class="mt-1 block space-y-1">${entries.slice(0, 2).map(item => `<span class="block truncate rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700">${esc(timeText(item.start))} ${esc(item.title)}</span>`).join('')}${entries.length > 2 ? `<span class="block text-[10px] text-slate-500">+${entries.length - 2} more</span>` : ''}</span>
      </button>`);
    }

    const label = new Date(year, monthIndex, 1).toLocaleDateString([], { month: 'long', year: 'numeric' });
    return panel(`<div class="flex flex-wrap items-center justify-between gap-3">
        <h2 class="text-lg font-bold">${esc(label)}</h2>
        <div class="flex gap-2">
          <button class="grid h-9 w-9 place-items-center rounded-lg border border-slate-300 text-slate-600" data-calendar-month="-1" type="button" aria-label="Previous month">‹</button>
          <button class="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold" data-calendar-month="0" type="button">Today</button>
          <button class="grid h-9 w-9 place-items-center rounded-lg border border-slate-300 text-slate-600" data-calendar-month="1" type="button" aria-label="Next month">›</button>
        </div>
      </div>
      <div class="mt-4 grid grid-cols-7 gap-1 text-center">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(day => `<div class="pb-1 text-[11px] font-bold uppercase tracking-wider text-slate-400">${day}</div>`).join('')}</div>
      <div class="grid grid-cols-7 gap-1">${cells.join('')}</div>`);
  };

  const monthKeyOf = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;

  const renderCalendar = () => {
    const term = state.ui.calendarSearch.trim().toLowerCase();
    const now = Date.now();
    let items = state.calendar
      .filter(item => !term || [item.title, item.location, item.description].some(value => String(value || '').toLowerCase().includes(term)))
      .sort((a, b) => new Date(a.start) - new Date(b.start));
    if (state.ui.calendarScope === 'upcoming' && !state.ui.calendarDay) items = items.filter(item => new Date(item.start).getTime() >= now - 86400000);
    if (state.ui.calendarScope === 'past' && !state.ui.calendarDay) items = items.reverse().filter(item => new Date(item.start).getTime() < now);
    if (state.ui.calendarDay) items = items.filter(item => dayKeyOf(item.start) === state.ui.calendarDay);

    const selected = chooseRecord('calendar', items);
    state.selected.calendar = selected?.id || null;

    const grouped = items.reduce((groups, item) => {
      const key = relativeDay(item.start);
      (groups[key] = groups[key] || []).push(item);
      return groups;
    }, {});

    const list = items.length
      ? Object.entries(grouped).map(([label, entries]) => `<div class="mb-3"><p class="mb-2 px-1 text-[11px] font-bold uppercase tracking-wider text-slate-400">${esc(label)}</p><div class="space-y-2">${entries.map(item => listButton(selected?.id === item.id, `data-select-calendar="${esc(item.id)}"`, item.title, `${timeText(item.start)} · ${item.itemType || 'Appointment'}`, item.status === 'cancelled' ? 'Cancelled' : '')).join('')}</div></div>`).join('')
      : `<p class="p-3 text-sm text-slate-500">${state.calendar.length ? 'Nothing scheduled in this view.' : 'No calendar items yet.'}</p>`;

    const google = state.integrations || {};
    const googleCard = panel(`<div class="flex flex-wrap items-center justify-between gap-3">
        <div><h2 class="text-sm font-bold">Google Calendar · optional</h2><p class="mt-1 text-xs text-slate-500">Connect to show external calendar events alongside your schedule.</p></div>
        ${google.calendarConnected
          ? `<span class="rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">Connected</span>`
          : `<a class="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold" href="/api/google-workspace/connect?returnTo=calendar&feature=calendar">Connect Google Calendar</a>`}
      </div>`);

    const detail = recordPanel({
      page: 'calendar', record: 'calendar', label: 'Calendar item',
      title: selected ? esc(selected.title) : '',
      subtitle: selected
        ? `${esc(dayText(selected.start))} · ${esc(timeText(selected.start))}${selected.end ? ` – ${esc(timeText(selected.end))}` : ''}`
        : '',
      meta: selected ? badge(selected.status === 'cancelled' ? 'Cancelled' : 'Scheduled', selected.status === 'cancelled' ? 'slate' : 'emerald') : '',
      body: selected ? `
        <dl class="grid gap-4">
          <div><dt class="text-xs font-medium text-slate-500">Type</dt><dd class="mt-1 text-sm">${esc(selected.itemType || 'Appointment')}</dd></div>
          <div><dt class="text-xs font-medium text-slate-500">Location</dt><dd class="mt-1 text-sm">${esc(selected.location || '—')}</dd></div>
        </dl>
        ${selected.description ? `<h3 class="mt-5 text-sm font-bold">Details</h3><p class="mt-2 whitespace-pre-line text-sm text-slate-600">${esc(selected.description)}</p>` : ''}` : '',
      actions: selected && selected.status !== 'cancelled' ? secondaryButton('Cancel item', `data-cancel-calendar="${esc(selected.id)}" type="button"`) : '',
      emptyTitle: 'No calendar item selected',
      emptyCopy: 'Choose an appointment to see its time, location and details.'
    });

    view('calendar').innerHTML = recordShell({
      title: 'Calendar', subtitle: 'Your appointments live in receptionist.today. Google Calendar is optional.',
      action: primaryButton('Add', 'data-open="calendar" type="button"'),
      above: `<div class="mb-5 grid gap-3 lg:grid-cols-[1fr_auto] lg:items-start">
        <div class="flex flex-wrap items-center gap-2">
          ${['upcoming', 'all', 'past'].map(scope => `<button class="rounded-lg border px-3 py-2 text-xs font-semibold ${state.ui.calendarScope === scope ? 'border-blue-300 bg-blue-50 text-blue-700' : 'border-slate-300 bg-white text-slate-600'}" data-calendar-scope="${scope}">${scope[0].toUpperCase() + scope.slice(1)}</button>`).join('')}
          ${state.ui.calendarDay ? `<button class="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-600" data-calendar-day="" type="button">Clear day · ${esc(state.ui.calendarDay)}</button>` : ''}
        </div>
        <div class="min-w-64">${googleCard}</div>
      </div>
      <div class="mb-5">${renderMonthGrid()}</div>`,
      searchId: 'calendar-search', searchPlaceholder: 'Search calendar…', searchValue: state.ui.calendarSearch,
      list, listId: 'calendar-list', detail
    });
    panelScrollLock();
  };

  /* ------------------------------------------------------------------ */
  /* Business (details, hours, knowledge)                                */
  /* ------------------------------------------------------------------ */

  const defaultHours = () => ({
    days: WEEKDAYS.map(day => ({ day, status: 'closed', periods: [] })),
    notes: ''
  });

  const normaliseHours = value => {
    const source = value && Array.isArray(value.days) && value.days.length ? value.days : null;
    const days = WEEKDAYS.map(day => {
      const found = (source || []).find(entry => String(entry?.day || '').toLowerCase() === day);
      const periods = (found?.periods || [])
        .filter(period => /^\d{2}:\d{2}$/.test(period?.open || '') && /^\d{2}:\d{2}$/.test(period?.close || ''))
        .map(period => ({ open: period.open, close: period.close, status: period.status || 'open' }));
      const open = String(found?.status || '').toLowerCase() === 'open' && periods.length > 0;
      return { day, status: open ? 'open' : 'closed', periods: open ? periods : [] };
    });
    return { days, notes: value?.notes || '' };
  };

  const hoursDraft = () => {
    if (!state.hoursDraft) state.hoursDraft = normaliseHours(state.assistant?.weeklyHours);
    return state.hoursDraft;
  };

  const renderBusiness = () => {
    const assistant = state.assistant || {};

    const details = `<form class="grid gap-5" id="business-form">
      <p class="text-sm text-slate-500">Keep details current so callers get consistent answers.</p>
      <div class="grid gap-4 sm:grid-cols-2">
          ${fieldLabel('Business name', input('businessName', assistant.businessName || '', 'required maxlength="200"'))}
          ${fieldLabel('Business category', select('businessCategory', [{ value: '', label: 'Choose a category' }, ...CATEGORIES], assistant.businessCategory || ''))}
          ${fieldLabel('Location', input('location', assistant.location || '', 'placeholder="City or neighbourhood"'))}
          ${fieldLabel('Service area', input('serviceArea', assistant.serviceArea || '', 'placeholder="Areas you cover"'))}
          ${fieldLabel('Time zone', select('businessTimeZone', [...new Set([...TIME_ZONES, assistant.businessTimeZone].filter(Boolean))], assistant.businessTimeZone || 'UTC'), 'Used for opening hours and bookings.')}
          ${fieldLabel('Language', select('language', [{ value: 'en', label: 'English' }], assistant.language || 'en'))}
          <div class="sm:col-span-2">${fieldLabel('Opening greeting', textarea('greeting', assistant.greeting || '', 'maxlength="2000"'), 'The first thing every caller hears.')}</div>
          <div class="sm:col-span-2">${fieldLabel('Services you offer', textarea('services', assistant.services || '', 'placeholder="e.g. Emergency plumbing, bathroom remodels"'), 'Give callers a clear answer about what you do.')}</div>
          <div class="sm:col-span-2">${fieldLabel('FAQs', textarea('faqs', assistant.faqs || '', 'placeholder="Question — answer, one per line"'))}</div>
          <div class="sm:col-span-2">${fieldLabel('Policies', textarea('policies', assistant.policies || '', 'placeholder="Cancellation, deposits, parking…"'))}</div>
          ${fieldLabel('Conversation style', select('communicationStyle', [
            { value: 'professional', label: 'Professional' },
            { value: 'friendly', label: 'Friendly' },
            { value: 'creative', label: 'Creative' },
            { value: 'casual', label: 'Casual' }
          ], assistant.communicationStyle || 'professional'))}
      </div>
      <div class="flex items-center justify-end gap-3"><p class="text-xs text-slate-500" data-feedback></p>${primaryButton('Save business details', 'type="submit"')}</div>
    </form>`;

    const draft = hoursDraft();
    const hours = `<form class="grid gap-5" id="hours-form">
      <p class="text-sm text-slate-500">When your receptionist says you are open. Closed days are answered as closed.</p>
      <div class="space-y-2">
        ${draft.days.map((day, index) => `<div class="hours-day grid gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-[130px_110px_1fr] sm:items-center" data-day="${day.day}">
          <p class="text-sm font-semibold">${DAY_LABELS[day.day]}</p>
          <select name="status-${day.day}" class="h-10 rounded-lg border border-slate-300 px-3 text-sm"><option value="open" ${day.status === 'open' ? 'selected' : ''}>Open</option><option value="closed" ${day.status === 'closed' ? 'selected' : ''}>Closed</option></select>
          <div class="hours-ranges flex flex-wrap items-center gap-2">
            ${day.periods.length ? day.periods.map((period, periodIndex) => `<span class="hours-period"><input type="time" name="open-${day.day}-${periodIndex}" value="${esc(period.open)}" class="hours-time h-10 rounded-lg border border-slate-300 px-2 text-sm"/><span class="text-xs text-slate-400">to</span><input type="time" name="close-${day.day}-${periodIndex}" value="${esc(period.close)}" class="hours-time h-10 rounded-lg border border-slate-300 px-2 text-sm"/><button type="button" class="hours-remove grid place-items-center rounded-full border border-slate-200 text-slate-500" data-remove-period="${index}-${periodIndex}" aria-label="Remove ${DAY_LABELS[day.day]} period ${periodIndex + 1}">×</button></span>`).join('') : '<span class="text-xs text-slate-500">Closed all day</span>'}
            ${day.periods.length < 2 ? `<button type="button" class="rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-semibold" data-add-period="${index}">+ Add hours</button>` : ''}
          </div>
        </div>`).join('')}
      </div>
      <div>${fieldLabel('Hours notes', textarea('notes', draft.notes || '', 'placeholder="e.g. Closed for lunch 12–1"'))}</div>
      <div class="flex items-center justify-end gap-3"><p class="text-xs text-slate-500" data-feedback></p>${primaryButton('Save business hours', 'type="submit"')}</div>
    </form>`;

    const knowledge = `<form class="grid gap-5" id="business-knowledge-form">
      <p class="text-sm text-slate-500">Optional facts only — the details your receptionist can quote back to callers.</p>
      <div class="grid gap-4">
        ${fieldLabel('Business information', textarea('knowledge', assistant.knowledge || '', 'placeholder="Opening hours, services, pricing, parking, policies — whatever callers ask about"'))}
      </div>
      <div class="flex items-center justify-between gap-3">
        <button class="text-sm font-semibold text-blue-700" type="button" data-page-link="knowledge">Manage documents</button>
        <div class="flex items-center gap-3"><p class="text-xs text-slate-500" data-feedback></p>${primaryButton('Save knowledge', 'type="submit"')}</div>
      </div>
    </form>`;

    view('business').innerHTML =
      pageHeader('Business', 'Name, address and opening hours. Keep details current so callers get consistent answers.') +
      sections('business', { details, hours, knowledge });
  };

  /* ------------------------------------------------------------------ */
  /* Catalogue (services and products)                                   */
  /* ------------------------------------------------------------------ */

  const renderCatalog = kind => {
    const key = kind === 'Product' ? 'products' : 'services';
    const term = (state.ui.catalogSearch[kind] || '').trim().toLowerCase();
    const all = (state.catalog || []).filter(item => String(item.kind || '').toLowerCase() === kind.toLowerCase());
    const items = all.filter(item => item.isActive !== false)
      .filter(item => !term || [item.name, item.description].some(value => String(value || '').toLowerCase().includes(term)));
    const selectedKey = `catalog${kind}`;
    const selected = chooseRecord(selectedKey, items);
    state.selected[selectedKey] = selected?.id || null;

    const priceOf = item => item.product?.price ?? item.service?.price ?? null;

    const list = items.length
      ? items.map(item => listButton(selected?.id === item.id, `data-select-catalog="${esc(item.id)}" data-catalog-kind="${esc(kind)}"`,
          item.name, item.description || 'No description',
          priceOf(item) === null ? 'Price on request' : money(priceOf(item)))).join('')
      : `<p class="p-3 text-sm text-slate-500">${all.length ? 'No items match this search.' : `No ${kind.toLowerCase()}s yet.`}</p>`;

    const detail = recordPanel({
      page: key, record: selectedKey, label: kind,
      title: selected ? esc(selected.name) : '',
      subtitle: selected ? `${esc(selected.kind)}${selected.service?.durationMinutes ? ` · ${esc(selected.service.durationMinutes)} minutes` : ''}` : '',
      meta: selected ? badge(selected.isActive === false ? 'Inactive' : 'Active', selected.isActive === false ? 'slate' : 'emerald') : '',
      body: selected ? `
        <p class="whitespace-pre-line text-sm text-slate-600">${esc(selected.description || 'No description yet.')}</p>
        <dl class="mt-5 grid grid-cols-2 gap-4">
          <div><dt class="text-xs font-medium text-slate-500">Price</dt><dd class="mt-1 text-sm font-semibold">${priceOf(selected) === null ? 'Price on request' : esc(money(priceOf(selected)))}</dd></div>
          ${kind === 'Service' ? `<div><dt class="text-xs font-medium text-slate-500">Duration</dt><dd class="mt-1 text-sm">${esc(selected.service?.durationMinutes || 30)} minutes</dd></div>` : `<div><dt class="text-xs font-medium text-slate-500">SKU</dt><dd class="mt-1 text-sm">${esc(selected.product?.sku || '—')}</dd></div>`}
        </dl>` : '',
      actions: selected ? `${secondaryButton('Edit', `data-edit-catalog="${esc(selected.id)}" data-catalog-kind="${esc(kind)}" type="button"`)}<button class="rounded-lg border border-red-200 px-3 py-2 text-sm font-semibold text-red-700" data-delete-catalog="${esc(selected.id)}" data-catalog-kind="${esc(kind)}" type="button">Delete</button>` : '',
      emptyTitle: `No ${kind.toLowerCase()} selected`,
      emptyCopy: `Choose a ${kind.toLowerCase()} to see its price and details.`
    });

    view(key).innerHTML = recordShell({
      title: `${kind}s`,
      subtitle: kind === 'Service' ? 'What your business does. Give callers a clear answer about the services you offer.' : 'Products your team sells, with pricing and availability.',
      action: primaryButton(`Add ${kind.toLowerCase()}`, `data-new-catalog="${esc(kind)}" type="button"`),
      searchId: `catalog-${key}-search`, searchPlaceholder: `Search ${kind.toLowerCase()}s…`, searchValue: state.ui.catalogSearch[kind] || '',
      list, listId: `catalog-${key}-list`, detail
    });
    panelScrollLock();
  };

  /* ------------------------------------------------------------------ */
  /* Agents                                                              */
  /* ------------------------------------------------------------------ */

  const renderAgents = () => {
    const term = state.ui.agentSearch.trim().toLowerCase();
    const filtered = state.profiles.filter(item => !term ||
      [item.name, item.voice, item.communicationStyle].some(value => String(value || '').toLowerCase().includes(term)));
    const selected = chooseRecord('agent', filtered);
    state.selected.agent = selected?.id || null;

    const list = filtered.length
      ? filtered.map(item => listButton(selected?.id === item.id, `data-select-agent="${esc(item.id)}" data-agent-id="${esc(item.id)}"`,
          item.name, `${item.voice || 'Kore'} · ${item.communicationStyle || 'professional'}`,
          item.id === state.defaultProfileId ? 'Default agent' : '')).join('')
      : `<p class="p-3 text-sm text-slate-500">${state.profiles.length ? 'No agents match this search.' : 'No agents yet.'}</p>`;

    const numbers = state.numbers?.numbers || [];
    const assigned = numbers.filter(number => number.agentProfileId === selected?.id);

    const detail = recordPanel({
      page: 'agents', record: 'agent', label: 'Agent',
      title: selected ? esc(selected.name) : '',
      subtitle: selected ? `${esc(selected.voice || 'Kore')} · ${esc(selected.communicationStyle || 'professional')}` : '',
      meta: selected && selected.id === state.defaultProfileId ? badge('Default', 'blue') : '',
      body: selected ? `
        <h3 class="text-sm font-bold">Opening greeting</h3>
        <p class="mt-2 whitespace-pre-line text-sm text-slate-600">${esc(selected.greeting || '—')}</p>
        ${selected.instructions ? `<h3 class="mt-5 text-sm font-bold">Instructions</h3><p class="mt-2 whitespace-pre-line text-sm text-slate-600">${esc(selected.instructions)}</p>` : ''}
        <dl class="mt-5 grid grid-cols-2 gap-4">
          <div><dt class="text-xs font-medium text-slate-500">Language</dt><dd class="mt-1 text-sm">${esc(selected.language || 'en')}</dd></div>
          <div><dt class="text-xs font-medium text-slate-500">Revision</dt><dd class="mt-1 text-sm">${esc(selected.revision || 1)}</dd></div>
        </dl>
        <div class="mt-4"><dt class="text-xs font-medium text-slate-500">Numbers</dt><dd class="mt-1 text-sm">${assigned.length ? assigned.map(number => esc(number.number)).join(', ') : 'None assigned'}</dd></div>
        <h3 class="mt-5 text-sm font-bold">What it may do on a call</h3>
        <ul class="mt-2 space-y-1 text-sm text-slate-600">
          <li>${selected.permissions?.bookAppointments ? '✓' : '✗'} Book appointments</li>
          <li>${selected.permissions?.sendEmails ? '✓' : '✗'} Send confirmation emails</li>
          <li>${selected.permissions?.createMeetLinks ? '✓' : '✗'} Create Google Meet links</li>
        </ul>` : '',
      actions: selected ? secondaryButton('Edit agent', `data-edit-agent="${esc(selected.id)}" type="button"`) : '',
      emptyTitle: 'No agent selected',
      emptyCopy: 'Choose an agent to see its greeting, voice and call permissions.'
    });

    view('agents').innerHTML = recordShell({
      title: 'Agents', subtitle: 'Manage the receptionists assigned to your numbers.',
      action: primaryButton('Add agent', 'data-new-agent type="button"'),
      searchId: 'agent-search', searchPlaceholder: 'Search agents…', searchValue: state.ui.agentSearch,
      list, listId: 'agents-list', detail
    });
    panelScrollLock();
  };

  /* ------------------------------------------------------------------ */
  /* Knowledge                                                           */
  /* ------------------------------------------------------------------ */

  const renderKnowledge = () => {
    const documents = state.knowledge?.documents || [];
    const assistant = state.assistant || {};
    const term = '';
    const list = `<p class="mb-1 px-1 text-xs font-bold uppercase tracking-wider text-slate-400">Documents</p>` +
      (documents.length
        ? documents.map(doc => `<div class="rounded-lg border border-slate-200 p-3">
          <p class="truncate text-sm font-semibold">${esc(doc.fileName)}</p>
          <p class="mt-1 text-xs text-slate-500">${esc(doc.fileType || 'Document')} · ${esc(dateText(doc.addedAt))}</p>
          ${doc.summary ? `<p class="mt-2 line-clamp-3 text-xs text-slate-500">${esc(doc.summary.slice(0, 220))}</p>` : ''}
          <button class="mt-2 text-xs font-semibold text-red-700" data-delete-knowledge="${esc(doc.id)}" data-file-name="${esc(doc.fileName)}" type="button">Remove</button>
        </div>`).join('')
        : '<p class="p-3 text-sm text-slate-500">No documents yet.</p>');

    const detail = recordPanel({
      page: 'knowledge', record: 'knowledge', label: 'Knowledge', held: true, closable: false,
      title: 'Business knowledge',
      subtitle: 'What your receptionist uses to answer questions.',
      formOpen: '<form class="record-panel-form" id="knowledge-text-form">',
      formClose: '</form>',
      body: `${fieldLabel('Business information', textarea('knowledge', assistant.knowledge || '', 'placeholder="Opening hours, services, pricing, parking, policies…" maxlength="12000"'))}
        <p class="mt-4 text-xs text-slate-500">${documents.length} of ${state.knowledge?.maxDocuments || 8} documents stored. Each file is summarised into notes; the original file is not retained.</p>`,
      actions: `<div class="flex w-full items-center justify-between gap-3"><p class="text-xs text-slate-500" data-feedback></p>${primaryButton('Save knowledge', 'type="submit"')}</div>`
    });

    view('knowledge').innerHTML = recordShell({
      title: 'Knowledge', subtitle: 'Business knowledge. Optional facts only — documents and notes your receptionist can use.',
      above: `<form class="mb-4 rounded-xl border border-slate-200 bg-white p-4" id="knowledge-upload-form">
        <div class="flex flex-wrap items-center gap-3">
          <input type="file" name="file" accept=".pdf,.docx,.txt,.md" class="text-sm text-slate-600" required/>
          ${primaryButton('Upload document', 'type="submit"')}
          <span class="text-xs text-slate-500">PDF, Word (.docx) or UTF-8 text · up to 5 MB.</span>
        </div>
      </form>`,
      list, listId: 'knowledge-list', detail
    });
    panelScrollLock();
  };

  /* ------------------------------------------------------------------ */
  /* Workflows                                                           */
  /* ------------------------------------------------------------------ */

  const renderWorkflows = () => {
    const permissions = state.preferences || state.profiles[0]?.permissions || { bookAppointments: true, sendEmails: false, createMeetLinks: false };
    const card = (title, copy, name, checked, note = '', locked = false) => `<label class="flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-5">
        <input type="checkbox" class="mt-1 h-4 w-4" data-permission="${name}" ${checked ? 'checked' : ''} ${locked ? 'disabled' : ''}/>
        <span><span class="block text-sm font-bold">${esc(title)}</span><span class="mt-1 block text-xs text-slate-500">${esc(copy)}</span>${note ? `<span class="mt-2 block text-xs text-slate-400">${esc(note)}</span>` : ''}</span>
      </label>`;

    view('workflows').innerHTML =
      pageHeader('Workflows', 'Good conversations. Clear next steps. Control what your receptionist can do during a call.') +
      `<div class="grid gap-3 sm:grid-cols-2">
        ${card('Appointment booking', 'Check availability, confirm the caller and add the booking to Calendar.', 'bookAppointments', permissions.bookAppointments)}
        ${card('Follow-up capture', 'Capture a request, phone number and next step for your team.', 'followUps', true, 'Always on so no caller request is lost.', true)}
        ${card('Confirmation emails', 'Email the caller a confirmation after an appointment is booked.', 'sendEmails', permissions.sendEmails, 'Uses the app-managed email service.')}
        ${card('Google Meet links', 'Create a video link for remote appointments.', 'createMeetLinks', permissions.createMeetLinks, 'Requires Google Calendar in Settings.')}
      </div>
      <p class="mt-4 text-xs text-slate-500">Changes apply to your default agent. Per-agent permissions live on the Agents page.</p>`;
  };

  /* ------------------------------------------------------------------ */
  /* Phone                                                               */
  /* ------------------------------------------------------------------ */

  // itsmagic70/receptionist-user-issues#11: recording disclosure and consent.
  // Every sentence restates a verified code fact (see CallRecordingCapability.cs):
  // Voice's VoiceCallResult carries a transcript only, a Receptionist CallRecord has no
  // audio member, and no audio file store or recording endpoint exists. The capability
  // arrives on /api/status so this copy can never invent a recording that does not exist.
  const recordingDisclosure = () => {
    const capability = state.status?.callRecording || {};
    if (capability.audioStored === true) {
      // Defensive only: nothing stores call audio today and Receptionist has no in-call
      // notice to play. Never describe a notice this product cannot deliver.
      return `<p class="text-sm text-slate-600">Call audio is being stored. This workspace has no in-call recording notice, so do not route calls here until the voice service plays one.</p>`;
    }
    return `<p class="text-sm text-slate-600"><strong class="font-semibold text-slate-900">Call audio is not recorded or stored.</strong> Each call is kept as text: the transcript, the caller's name and number if they gave one, what they asked for, and any follow-up or booking they confirmed.</p>
      <dl class="mt-4 grid gap-4 text-sm sm:grid-cols-2">
        <div><dt class="font-semibold text-slate-900">What we keep</dt><dd class="mt-1 text-slate-600">The text transcript of the conversation and the details above. Live audio is only used to hear the caller and answer during the call.</dd></div>
        <div><dt class="font-semibold text-slate-900">What we never keep</dt><dd class="mt-1 text-slate-600">Call audio. There is no recording file to download or play, and no recording is attached to a call.</dd></div>
        <div><dt class="font-semibold text-slate-900">What callers are told</dt><dd class="mt-1 text-slate-600">Your receptionist is instructed to say it is an AI receptionist. No recording notice is played, because no audio is recorded.</dd></div>
        <div><dt class="font-semibold text-slate-900">What you agree to</dt><dd class="mt-1 text-slate-600">Forwarding a number or buying one means conversations are transcribed and saved in your workspace. You are responsible for any caller notice your business must give.</dd></div>
      </dl>`;
  };

  const renderPhone = () => {
    const onboarding = state.onboarding || {};
    const readiness = state.phoneReadiness || {};
    const numbers = state.numbers?.numbers || [];
    const forwarding = state.forwarding || onboarding.phoneForwardingPreferences || { lineType: 'mobile', provider: '', condition: 'missed' };
    const rules = state.forwardingRules || {};
    const providers = [
      { value: '', label: 'Choose your provider' },
      { value: 'att', label: 'AT&T (mobile)' }, { value: 'verizon', label: 'Verizon (mobile)' },
      { value: 'tmobile', label: 'T-Mobile (mobile)' }, { value: 'attLandline', label: 'AT&T landline' },
      { value: 'verizonLandline', label: 'Verizon landline' }, { value: 'landline', label: 'Other landline' },
      { value: 'sip', label: 'VoIP / SIP' }, { value: 'other', label: 'Something else' }
    ];

    const statusTone = readiness.status === 'connected' ? 'emerald' : 'amber';
    const statusLabel = readiness.status === 'connected' ? 'Connected' : readiness.status === 'number_missing' ? 'No receptionist line' : (readiness.status || 'Not provisioned');

    const status = `<div class="mb-4 grid gap-3 sm:grid-cols-3">
      ${panel(`<p class="text-xs font-semibold uppercase text-slate-500">Business number</p><p class="mt-1 text-sm font-semibold">${esc(onboarding.businessPhoneNumber || 'Not set')}</p><p class="mt-1 text-xs text-slate-500">Callers dial this number.</p>`)}
      ${panel(`<p class="text-xs font-semibold uppercase text-slate-500">Receptionist line</p><p class="mt-1 text-sm font-semibold">${esc(readiness.number || 'Not provisioned')}</p><p class="mt-1 text-xs text-slate-500">${esc(readiness.message || 'Forwarding sends calls here.')}</p>`)}
      ${panel(`<p class="text-xs font-semibold uppercase text-slate-500">Status</p><p class="mt-1">${badge(statusLabel, statusTone)}</p><p class="mt-1 text-xs text-slate-500">${readiness.receivingCalls ? 'Receiving calls.' : 'No calls received yet.'}</p>`)}
    </div>`;

    const numberForm = `<form class="rounded-xl border border-slate-200 bg-white p-6" id="phone-form">
      <h2 class="text-lg font-bold">Forward your business calls</h2>
      <p class="mt-1 text-sm text-slate-500">Enter the number customers already call. We use it as the caller ID and forwarding source.</p>
      <div class="mt-4 flex flex-wrap gap-3">
        <input name="phone" value="${esc(onboarding.businessPhoneNumber || '')}" class="h-11 min-w-0 flex-1 rounded-lg border border-slate-300 px-3 text-sm" placeholder="+1 555 010 0000" required/>
        ${primaryButton('Save number', 'type="submit"')}
      </div>
      <p class="mt-2 text-xs text-slate-500" data-feedback></p>
    </form>`;

    const guidance = `<form class="rounded-xl border border-slate-200 bg-white p-6" id="forwarding-form">
      <h2 class="text-lg font-bold">How calls reach your receptionist</h2>
      <p class="mt-1 text-sm text-slate-500">Choose your line type and when calls should forward. We show the exact dial code for your carrier.</p>
      <div class="mt-4 grid gap-4 sm:grid-cols-3">
        ${fieldLabel('Line type', select('lineType', [{ value: 'mobile', label: 'Mobile phone' }, { value: 'landline', label: 'Landline' }, { value: 'voip', label: 'VoIP / desk phone' }], forwarding.lineType || 'mobile'))}
        ${fieldLabel('Provider', select('provider', providers, forwarding.provider || ''))}
        ${fieldLabel('When to forward', select('condition', [{ value: 'missed', label: 'When I miss or decline' }, { value: 'all', label: 'Every call' }], forwarding.condition || 'missed'))}
      </div>
      <div class="mt-4 rounded-lg bg-slate-50 p-4 text-sm text-slate-600" id="forwarding-code">${forwardingCode(forwarding, rules)}</div>
      <div class="mt-4 flex items-center justify-end gap-3"><p class="text-xs text-slate-500" data-feedback></p>${primaryButton('Save forwarding preference', 'type="submit"')}</div>
    </form>`;

    const numbersCard = numbers.length
      ? `<div class="grid gap-3">${numbers.map(number => panel(`<div class="flex flex-wrap items-center justify-between gap-3"><div><p class="text-sm font-semibold">${esc(number.number)}</p><p class="mt-1 text-sm text-slate-500">${esc(number.status || 'Pending')}${number.agentName ? ` · ${esc(number.agentName)}` : ''}</p></div>${badge(number.status === 'active' ? 'Active' : (number.status || 'Pending'), number.status === 'active' ? 'emerald' : 'amber')}</div>`)).join('')}</div>`
      : emptyState('No receptionist number yet', 'Buy a number or forward your existing business line. Number purchase is not enabled for self-service yet.', primaryButton('Request a number', 'data-open="number" type="button"'));

    view('phone').innerHTML =
      pageHeader('Phone', 'Forward your business number and choose when calls reach your receptionist.') +
      sections('phone', { recording: recordingDisclosure() }) +
      status + `<div class="grid gap-4 lg:grid-cols-2">${numberForm}${guidance}</div>
      <div class="mt-4"><div class="mb-3 flex items-center justify-between"><h2 class="text-lg font-bold">Your receptionist numbers</h2>${numbers.length ? primaryButton('Request a number', 'data-open="number" type="button"') : ''}</div>${numbersCard}</div>`;
  };

  const forwardingCode = (preferences, rules) => {
    const destination = rules?.destinationNumber || '';
    if (!destination) return '<p>Save your business number first. The forwarding code appears once the receptionist line is assigned.</p>';
    return `<p><strong>Forwarding code:</strong> <code class="rounded bg-white px-2 py-1 text-xs">*71${esc(destination)}</code></p><p class="mt-2 text-xs">Dial this from your business phone, then press call. Dial <code class="rounded bg-white px-2 py-1 text-xs">*73</code> to stop forwarding.</p>`;
  };

  /* ------------------------------------------------------------------ */
  /* Settings                                                            */
  /* ------------------------------------------------------------------ */

  // Plan pricing is read from the server catalog (SubscriptionPlans.cs) so the
  // workspace always shows exactly the numbers published on the homepage.
  // /v2/catalog.js is generated from that same catalog at request time, so the
  // pre-load fallback below cannot drift from the server amounts or names.
  const PLAN_BOOTSTRAP = window.RECEPTIONIST_PLAN_CATALOG || { intervals: ['monthly', 'annual'], plans: [] };
  const PLAN_INTERVALS = Array.isArray(PLAN_BOOTSTRAP.intervals) && PLAN_BOOTSTRAP.intervals.length
    ? PLAN_BOOTSTRAP.intervals : ['monthly', 'annual'];
  const planCatalog = () => (Array.isArray(state.billing?.plans) && state.billing.plans.length
    ? state.billing.plans
    : (Array.isArray(PLAN_BOOTSTRAP.plans) ? PLAN_BOOTSTRAP.plans : []));
  const planName = key => planCatalog().find(plan => plan.key === key)?.name || '';
  const planAmount = (plan, interval) => (interval === 'annual' ? plan.annualCents : plan.monthlyCents);
  const planCadence = interval => (interval === 'annual' ? 'year' : 'month');
  const intervalLabel = interval => (interval === 'annual' ? 'Annual' : 'Monthly');
  const cheapestMonthlyCents = () => Math.min(...planCatalog()
    .filter(plan => plan.selfServe !== false)
    .map(plan => Number(plan.monthlyCents || 0)));
  const moneyFromCents = (cents) => `$${(Number(cents || 0) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
  const minuteRate = (cents) => `$${(Number(cents || 0) / 100).toFixed(2)}/min`;
  const PLAN_DESCRIPTIONS = {
    starter: 'A local number for a solo owner.',
    growth: 'More time as your calls grow.',
    plus: 'For a busy front desk.',
    highVolume: 'For the highest monthly call volume.'
  };
  const PLAN_BEST_FOR = {
    starter: 'Solo owners who miss calls on the job.',
    growth: 'Small teams with steady call volume.',
    plus: 'Busy businesses that book many appointments.',
    highVolume: 'High-volume teams that cannot miss a call.'
  };

  // The number-request dialog is also a plan-selection surface: its options and
  // amounts come from the same catalog and it carries the chosen interval to the
  // saved number-setup request. An unknown interval is never rendered or sent.
  let numberInterval = 'monthly';
  const renderNumberPlanOptions = () => {
    const form = $('[data-form="number"]');
    if (!form) return;
    const select = form.querySelector('[name="plan"]');
    const hidden = form.querySelector('[name="billingInterval"]');
    const previous = select.value;
    select.innerHTML = planCatalog().filter(plan => plan.selfServe !== false).map(plan =>
      `<option value="${esc(plan.key)}">${esc(plan.name)} · ${moneyFromCents(planAmount(plan, numberInterval))}/${planCadence(numberInterval)} · ${Number(plan.includedMinutes || 0).toLocaleString('en-US')} minutes</option>`).join('');
    if (previous && planCatalog().some(plan => plan.key === previous)) select.value = previous;
    if (hidden) hidden.value = numberInterval;
    $$('[data-number-interval]').forEach(button => {
      const active = button.dataset.numberInterval === numberInterval;
      button.classList.toggle('bg-blue-50', active);
      button.classList.toggle('text-blue-700', active);
      button.classList.toggle('text-slate-500', !active);
      button.setAttribute('aria-pressed', String(active));
    });
  };

  // Settings usage panel (GH #10). Every number is a value from
  // /api/billing/status: planSecondsUsed, planIncludedMinutes,
  // planSecondsRemaining, planUsagePeriodEnd and the catalogue-backed overage
  // policy. Nothing here is a hardcoded allowance or rate. The overage rate is
  // shown while the customer is still inside the allowance, and the note states
  // the behaviour the server reports: when overage.billed is false, calls
  // continue after the included minutes and no extra charge is applied.
  const planUsagePanel = () => {
    const usage = state.billing?.usage || {};
    const overage = state.billing?.overage || {};
    const includedMinutes = Number(usage.planIncludedMinutes || 0);
    if (!includedMinutes) {
      return `<div class="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4" id="usage-panel">
        <h3 class="text-sm font-bold" id="usage-title">Usage this billing period</h3>
        <p class="mt-1 text-sm text-slate-500" data-usage-empty>No paid plan yet. Each plan below shows the minutes it includes.</p>
      </div>`;
    }
    const usedSeconds = Number(usage.planSecondsUsed ?? usage.secondsUsed ?? 0);
    const remainingSeconds = Number(usage.planSecondsRemaining ?? Math.max(0, includedMinutes * 60 - usedSeconds));
    const usedMinutes = Math.max(0, Math.round(usedSeconds / 60));
    const remainingMinutes = Math.max(0, Math.round(remainingSeconds / 60));
    const includedLabel = includedMinutes.toLocaleString('en-US');
    const usedPercent = Math.min(100, Math.round(usedMinutes / includedMinutes * 100));
    const overageCents = Number(overage.centsPerMinute || 0);
    const overageRate = `$${(overageCents / 100).toFixed(2)}/min`;
    const resets = usage.planUsagePeriodEnd ? ` · resets ${dateText(usage.planUsagePeriodEnd)}` : '';
    const overageRow = overageCents > 0
      ? `<p class="shrink-0 text-sm text-slate-600" id="usage-overage">Overage rate <strong class="font-extrabold text-slate-900" data-overage-rate>${overageRate}</strong></p>`
      : '';
    const overageNote = overageCents === 0 ? ''
      : overage.billed === true
        ? `<p class="mt-3 text-xs text-slate-600" id="usage-overage-note">Calls beyond ${includedLabel} included minutes are billed at ${overageRate}.</p>`
        : `<p class="mt-3 text-xs text-slate-600" id="usage-overage-note">Not billed today: after ${includedLabel} included minutes, calls continue and no extra charge is added.</p>`;
    return `<div class="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4" id="usage-panel" role="group" aria-labelledby="usage-title">
      <div class="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div class="min-w-0">
          <h3 class="text-sm font-bold" id="usage-title">Usage this billing period</h3>
          <p class="mt-1 text-xl font-extrabold" id="usage-summary"><span data-usage-used>${usedMinutes}</span> of <span data-usage-included>${includedLabel}</span> minutes used</p>
          <p class="mt-1 text-xs text-slate-500"><span data-usage-remaining>${remainingMinutes}</span> minutes remaining${resets}</p>
        </div>
        ${overageRow}
      </div>
      <div class="mt-3 h-2 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-label="Minutes used" aria-valuemin="0" aria-valuemax="${includedMinutes}" aria-valuenow="${usedMinutes}"><div class="h-full rounded-full bg-blue-700" style="width:${usedPercent}%"></div></div>
      ${overageNote}
    </div>`;
  };

  // Monthly-to-annual prompt (GH #17). Every amount and the saving sentence come from
  // /api/billing/status, which computes them from the SubscriptionPlans catalog for this
  // customer's own plan; the browser never computes a percentage or a price. The CTA opens
  // Manage billing, because an existing live subscription is changed in Stripe's portal —
  // this workspace cannot silently switch a subscription that Stripe owns.
  const annualPromptCard = () => {
    const prompt = state.billing?.annualPrompt;
    if (!prompt || !prompt.detail) return '';
    const cta = prompt.ctaLabel
      ? `<button class="h-11 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white" id="annual-prompt-switch" data-annual-prompt-switch type="button">${esc(prompt.ctaLabel)}</button>`
      : '';
    return `<section class="rounded-xl border border-blue-200 bg-blue-50 p-5" id="annual-billing-prompt" data-annual-prompt role="group" aria-labelledby="annual-prompt-title">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="min-w-0">
          <p class="text-xs font-bold uppercase tracking-[0.16em] text-blue-700">Annual billing</p>
          <h3 class="mt-1 text-lg font-bold" id="annual-prompt-title">${esc(prompt.headline)}</h3>
          <p class="mt-1 text-sm text-slate-700" data-annual-prompt-detail>${esc(prompt.detail)}</p>
        </div>
        <button class="h-11 shrink-0 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700" type="button" aria-label="Dismiss annual billing suggestion" data-dismiss-annual-prompt>Dismiss</button>
      </div>
      <div class="mt-4 flex flex-wrap items-center gap-3">
        ${cta}
        <p class="text-xs text-slate-600" data-annual-prompt-note>${esc(prompt.ctaNote || '')}</p>
      </div>
    </section>`;
  };

  const renderSettings = () => {
    const subscription = state.billing?.subscription || {};
    const availability = state.billing?.availability || {};
    const digest = state.digest?.settings || { enabled: true, frequency: 'immediate', deliveryTime: '09:00', timeZone: 'UTC', weeklyDay: 'monday', sendWhenEmpty: false };
    const integrations = state.integrations || {};
    const interval = state.ui.planInterval;
    const active = subscription.status === 'active' || subscription.status === 'trialing';

    const planTab = `<div class="grid gap-4">
      ${panel(`<div class="flex flex-wrap items-center justify-between gap-3">
        <div><p class="text-sm text-slate-500" id="subscription-status-title">${esc(subscription.planName || planName(subscription.plan) || 'No active plan')} · ${esc(subscription.status === 'none' || !subscription.status ? 'Free trial' : subscription.status)}${subscription.currentPeriodEnd ? ` · renews ${esc(dateText(subscription.currentPeriodEnd))}` : ''}</p></div>
        <div class="flex gap-2">${subscription.canManage || state.billing?.canManageBilling ? secondaryButton('Manage billing', 'id="billing-portal" type="button"') : ''}</div>
      </div>
      ${planUsagePanel()}`)}
      ${annualPromptCard()}
      <div class="rounded-xl border border-slate-200 bg-white p-5" id="settings-panel-subscription">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div><h3 class="text-lg font-bold">Plans</h3><p class="mt-1 text-sm text-slate-500">Change plan at any time. Minutes reset each billing period.</p></div>
          <div class="flex gap-1 rounded-lg border border-slate-200 p-1">${PLAN_INTERVALS.map(period => `<button class="rounded-md px-3 py-1.5 text-xs font-semibold ${interval === period ? 'bg-blue-50 text-blue-700' : 'text-slate-500'}" data-plan-interval="${period}" aria-pressed="${interval === period}">${intervalLabel(period)}</button>`).join('')}</div>
        </div>
        <div class="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div class="flex flex-col rounded-xl border border-slate-200 p-4" data-pricing-plan="free">
            <p class="text-sm font-bold">Free</p>
            <p class="mt-1 text-2xl font-extrabold">$0</p>
            <p class="mt-1 text-xs text-slate-500">/ month</p>
            <p class="mt-3 text-xs text-slate-600">Forward your number to our shared line.</p>
            <ul class="mt-3 space-y-1 text-xs text-slate-600"><li>Free minutes to try</li><li>Native contacts, calendar and follow-ups</li></ul>
            <p class="mt-3 text-xs text-slate-500"><strong>Best for:</strong> Trying it on your own number.</p>
            <p class="mt-2 text-xs text-slate-400">Included</p>
          </div>
          ${planCatalog().map(plan => {
            const key = `${plan.key}${interval === 'annual' ? 'Annual' : 'Monthly'}`;
            const selfServe = plan.selfServe !== false;
            const available = selfServe && availability[key] === true;
            const price = planAmount(plan, interval);
            const period = planCadence(interval);
            const minutes = `${Number(plan.includedMinutes || 0).toLocaleString('en-US')} minutes included per month`;
            const yearlyNote = `<li>${moneyFromCents(plan.annualCents)} billed yearly · 2 months free</li>`;
            const action = selfServe
              ? `<button class="mt-auto pt-3 w-full rounded-lg bg-blue-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50" data-checkout-plan="${plan.key}" data-checkout-interval="${interval}" ${available ? '' : 'disabled'}>Choose ${plan.name}</button>`
              : `<a class="mt-auto pt-3 block w-full rounded-lg border border-slate-300 px-3 py-2 text-center text-xs font-semibold text-slate-700" href="mailto:support@receptionist.today?subject=High%20volume%20plan">Contact us</a>`;
            const stateText = selfServe
              ? `<p class="mt-2 text-xs ${available ? 'text-emerald-700' : 'text-slate-400'}">${available ? 'Available' : 'Unavailable'}</p>`
              : '<p class="mt-2 text-xs text-slate-400">Contact sales</p>';
            return `<div class="flex flex-col rounded-xl border border-slate-200 p-4" data-pricing-plan="${plan.key}">
              <p class="text-sm font-bold">${plan.name}</p>
              <p class="mt-1 text-2xl font-extrabold">${moneyFromCents(price)}</p>
              <p class="mt-1 text-xs text-slate-500">/ ${period}</p>
              <p class="mt-3 text-xs text-slate-600">${esc(PLAN_DESCRIPTIONS[plan.key] || '')}</p>
              <ul class="mt-3 space-y-1 text-xs text-slate-600"><li>${minutes}</li><li>${minuteRate(plan.perMinuteCents)} per call minute</li>${yearlyNote}<li>Native contacts, calendar and follow-ups</li></ul>
              <p class="mt-3 text-xs text-slate-500"><strong>Best for:</strong> ${esc(PLAN_BEST_FOR[plan.key] || '')}</p>
              ${stateText}
              ${active ? '' : action}
            </div>`;
          }).join('')}
        </div>
      </div>
    </div>`;

    const notificationsTab = `<form class="grid gap-5" id="digest-form">
      <p class="text-sm text-slate-500">Call summaries and follow-up alerts, sent to ${esc(state.digest?.signupEmail || state.session?.email || 'your email')}.</p>
      <div class="grid gap-4 sm:grid-cols-2">
        <label class="flex items-center gap-2 text-sm font-semibold"><input name="enabled" type="checkbox" class="h-4 w-4" ${digest.enabled ? 'checked' : ''}/> Send email summaries</label>
        ${fieldLabel('Frequency', select('frequency', ['immediate', 'hourly', 'daily', 'weekly', 'monthly'].map(value => ({ value, label: value[0].toUpperCase() + value.slice(1) })), digest.frequency))}
        ${fieldLabel('Delivery time', `<input name="deliveryTime" type="time" value="${esc(digest.deliveryTime || '09:00')}" class="h-11 rounded-lg border border-slate-300 px-3 font-normal"/>`)}
        ${fieldLabel('Weekly day', select('weeklyDay', WEEKDAYS.map(value => ({ value, label: DAY_LABELS[value] })), digest.weeklyDay))}
        <label class="flex items-center gap-2 text-sm font-semibold sm:col-span-2"><input name="sendWhenEmpty" type="checkbox" class="h-4 w-4" ${digest.sendWhenEmpty ? 'checked' : ''}/> Send even when there were no calls</label>
      </div>
      <div class="flex items-center justify-end gap-3"><p class="text-xs text-slate-500" data-feedback></p>${primaryButton('Save notifications', 'type="submit"')}</div>
    </form>`;

    const integrationsTab = `<div class="grid gap-4">
      <p class="text-sm text-slate-500">Connect Google Calendar or Gmail when you are ready.</p>
      <div class="grid gap-3 sm:grid-cols-3">
        ${integrationCard('workspace', 'receptionist.today workspace', true, 'Included with your workspace.', '')}
        ${integrationCard('calendar', 'Google Calendar', Boolean(integrations.calendarConnected), integrations.calendarConnected ? 'Events show alongside your schedule.' : 'Connect to read and write events.', integrations.calendarConnected ? '' : '/api/google-workspace/connect?returnTo=settings&feature=calendar')}
        ${integrationCard('gmail', 'Google inbox', Boolean(integrations.gmailConnected), integrations.gmailConnected ? 'Gmail is connected.' : 'Email is limited to app-managed messages.', integrations.gmailConnected ? '' : '/api/google-workspace/connect?returnTo=settings&feature=gmail')}
      </div>
    </div>`;

    const accountTab = `<div class="grid gap-4">
      ${panel(`<p class="text-sm text-slate-500">Signed in as ${esc(state.session?.email || '')}</p>
        <div class="mt-4 flex flex-wrap gap-2">${secondaryButton('Sign out', 'id="settings-signout" type="button"')}<button class="rounded-lg border border-red-200 px-3 py-2 text-sm font-semibold text-red-700" id="delete-account" type="button">Delete account</button></div>`)}
      ${panel(`<h3 class="text-lg font-bold">Workspace</h3><p class="mt-1 text-sm text-slate-500">Business name: ${esc(state.assistant?.businessName || 'Not set')}</p><p class="mt-1 text-sm text-slate-500">Business type: ${esc(state.session?.businessType || 'Not set')}</p><p class="mt-1 text-sm text-slate-500">Time zone: ${esc(state.assistant?.businessTimeZone || 'UTC')}</p><div class="mt-3 flex gap-2">${secondaryButton('Edit business', 'data-page-link="business" type="button"')}${secondaryButton('Agents', 'data-page-link="agents" type="button"')}</div>`)}
    </div>`;

    view('settings').innerHTML =
      pageHeader('Settings', 'Your plan, notifications and account.') +
      sections('settings', { plan: planTab, notifications: notificationsTab, integrations: integrationsTab, account: accountTab });
  };

  const integrationCard = (id, name, connected, copy, connectHref) =>
    `<div class="rounded-xl border border-slate-200 p-4">
      <div class="flex items-center justify-between gap-2"><p class="text-sm font-bold">${esc(name)}</p><span class="rounded-full ${connected ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'} px-3 py-1 text-xs font-semibold">${connected ? 'Connected' : 'Not connected'}</span></div>
      <p class="mt-2 text-xs text-slate-500">${esc(copy)}</p>
      ${connectHref ? `<a class="mt-3 inline-block rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold" href="${esc(connectHref)}">Connect Google</a>` : ''}
      ${connected && id !== 'workspace' ? `<button class="mt-3 text-xs font-semibold text-red-700" data-disconnect="${esc(id)}" type="button">Disconnect</button>` : ''}
    </div>`;

  /* ------------------------------------------------------------------ */
  /* Support                                                             */
  /* ------------------------------------------------------------------ */

  const renderSupport = () => {
    const tickets = state.tickets || [];
    const list = tickets.length
      ? tickets.map(ticket => panel(`<div class="flex flex-wrap items-start justify-between gap-3"><div class="min-w-0"><p class="text-sm font-semibold">${esc(ticket.subject || 'Support request')}</p><p class="mt-1 whitespace-pre-line text-xs text-slate-500">${esc(ticket.message || '')}</p></div><div class="text-right">${badge(ticket.status || 'Open', ticket.status === 'closed' ? 'slate' : 'amber')}<p class="mt-1 text-xs text-slate-400">${esc(dateText(ticket.createdAt))}</p></div></div>`)).join('')
      : emptyState('No support requests yet', 'Send a message and your ticket will appear here with updates.');

    view('support').innerHTML =
      pageHeader('Support', 'Send a message to the support team. Your message and updates to its ticket will appear here.') +
      `<div class="grid gap-4 lg:grid-cols-2">
        <form class="rounded-xl border border-slate-200 bg-white p-6" id="support-form">
          <h2 class="text-lg font-bold">Contact support</h2>
          <p class="mt-1 text-sm text-slate-500">Tell us what is happening. We reply to ${esc(state.session?.email || 'your account email')}.</p>
          <div class="mt-4 grid gap-4">
            ${fieldLabel('Subject (optional)', input('subject', '', 'placeholder="Brief summary" maxlength="160"'))}
            ${fieldLabel('Message', textarea('message', '', 'placeholder="Include what you expected and what happened." required maxlength="4000"'))}
          </div>
          <div class="mt-4 flex items-center justify-end gap-3"><p class="text-xs text-slate-500" data-feedback></p>${primaryButton('Send message', 'type="submit"')}</div>
        </form>
        <div class="grid gap-3" id="support-tickets">${list}</div>
      </div>`;
  };

  /* ------------------------------------------------------------------ */
  /* Render all                                                          */
  /* ------------------------------------------------------------------ */

  const renderPage = name => {
    if (name === 'overview') renderOverview();
    else if (name === 'calls') renderCalls();
    else if (name === 'followups') renderFollowups();
    else if (name === 'contacts') renderContacts();
    else if (name === 'calendar') renderCalendar();
    else if (name === 'business') renderBusiness();
    else if (name === 'services') renderCatalog('Service');
    else if (name === 'products') renderCatalog('Product');
    else if (name === 'agents') renderAgents();
    else if (name === 'knowledge') renderKnowledge();
    else if (name === 'workflows') renderWorkflows();
    else if (name === 'phone') renderPhone();
    else if (name === 'settings') renderSettings();
    else if (name === 'support') renderSupport();
  };

  const renderAll = () => {
    ['overview', 'calls', 'followups', 'contacts', 'calendar', 'business', 'services', 'products',
      'agents', 'knowledge', 'workflows', 'phone', 'settings', 'support'].forEach(renderPage);
    renderShell();
  };

  /* ------------------------------------------------------------------ */
  /* Data loading                                                        */
  /* ------------------------------------------------------------------ */

  const load = async () => {
    const session = await api('/api/auth/session');
    if (!session.signedIn) { location.href = '/signup'; return; }
    state.session = session;

    const [assistant, profiles, numbers, calls, callbacks, contacts, calendar, billing, onboarding, status, activation, callValue] = await Promise.all([
      safe('/api/assistant', null),
      safe('/api/agent-profiles', { profiles: [] }),
      safe('/api/billing/numbers', { numbers: [] }),
      safe('/api/calls', []),
      safe('/api/callbacks?status=open', []),
      safe('/api/workspace/contacts', []),
      safe('/api/workspace/native-calendar', { items: [], timeZone: 'UTC' }),
      safe('/api/billing/status', null),
      safe('/api/onboarding', null),
      safe('/api/status', null),
      safe('/api/workspace/activation', null),
      safe('/api/workspace/call-value', null)
    ]);

    state.assistant = assistant;
    if (!state.assistant) {
      // A transient read failure must not leave the Business page empty and
      // unsaveable for the rest of the visit; retry once before rendering.
      state.assistant = await ensureAssistant();
    }
    state.profiles = profiles?.profiles || [];
    state.defaultProfileId = profiles?.defaultProfileId || null;
    state.numbers = numbers || { numbers: [] };
    state.calls = Array.isArray(calls) ? calls : [];
    state.callbacks = Array.isArray(callbacks) ? callbacks : [];
    state.contacts = Array.isArray(contacts) ? contacts : [];
    state.calendar = calendar?.items || [];
    state.calendarMeta = { timeZone: calendar?.timeZone || 'UTC', hasMore: Boolean(calendar?.hasMore) };
    state.billing = billing;
    state.onboarding = onboarding;
    state.status = status;
    state.activation = activation;
    state.callValue = callValue;
    state.hoursDraft = null;
    state.preferences = state.profiles[0]?.permissions || null;

    renderAll();
    setPage(currentPage());

    const [catalog, knowledge, digest, integrations, readiness, forwarding, rules, prefs, phoneSetup, tickets] = await Promise.all([
      safe('/api/workspace/business-catalog', []),
      safe('/api/knowledge-base/documents', { documents: [] }),
      safe('/api/workspace/conversation-digests', null),
      safe('/api/google-workspace/status', null),
      safe('/api/onboarding/phone-readiness', null),
      safe('/api/onboarding', null),
      safe('/api/phone-forwarding/rules', null),
      safe('/api/workspace/preferences', null),
      safe('/api/workspace/phone-setup', null),
      safe('/api/support/tickets', { items: [] })
    ]);

    state.catalog = Array.isArray(catalog) ? catalog : [];
    state.knowledge = knowledge && Array.isArray(knowledge.documents) ? knowledge : { documents: [], maxDocuments: 8, maxFileBytes: 5242880 };
    state.digest = digest;
    state.integrations = integrations;
    state.phoneReadiness = readiness;
    state.onboarding = forwarding || state.onboarding;
    state.forwardingRules = rules;
    state.preferences = prefs || state.preferences;
    state.phoneSetup = phoneSetup;
    state.tickets = tickets?.items || [];

    renderAll();
    setPage(currentPage());
    $('#loading-banner')?.remove();
    document.body.dataset.workspaceReady = 'true';
  };

  /* ------------------------------------------------------------------ */
  /* Dialogs                                                             */
  /* ------------------------------------------------------------------ */

  const openContact = contact => {
    const form = $('[data-form="contact"]');
    form.reset();
    state.editing.contact = contact || null;
    $('#contact-dialog-title').textContent = contact ? 'Edit contact' : 'New contact';
    $('[data-error]', form).textContent = '';
    if (contact) {
      form.querySelector('[name="name"]').value = contact.name || '';
      form.querySelector('[name="company"]').value = contact.company || '';
      form.querySelector('[name="phone"]').value = contact.phone || '';
      form.querySelector('[name="email"]').value = contact.email || '';
      form.querySelector('[name="notes"]').value = contact.notes || '';
    }
    $('#dialog-contact').showModal();
  };

  const openCatalog = (kind, item = null) => {
    state.editing.catalog = item;
    const form = $('[data-form="catalog"]');
    form.reset();
    $('[data-error]', form).textContent = '';
    $('#catalog-dialog-title').textContent = item ? `Edit ${kind.toLowerCase()}` : `Add ${kind.toLowerCase()}`;
    form.querySelector('[name="kind"]').value = kind;
    form.querySelector('[name="kind"]').disabled = Boolean(item);
    form.querySelector('[name="name"]').value = item?.name || '';
    form.querySelector('[name="description"]').value = item?.description || '';
    form.querySelector('[name="price"]').value = item?.product?.price ?? item?.service?.price ?? '';
    form.querySelector('[name="duration"]').value = item?.service?.durationMinutes ?? 30;
    form.querySelector('[name="active"]').checked = item?.isActive !== false;
    $('#dialog-catalog').showModal();
  };

  const openAgent = async (item, { refresh = true } = {}) => {
    const wantedId = item?.id || state.selected.agent;
    if (refresh) {
      try {
        const latest = await api('/api/agent-profiles');
        if (Array.isArray(latest?.profiles) && latest.profiles.length) {
          state.profiles = latest.profiles;
          state.defaultProfileId = latest.defaultProfileId || state.defaultProfileId;
        }
      } catch { /* keep the cached list when the refresh fails */ }
    }
    const dialog = $('#dialog-agent');
    const selected = state.profiles.find(profileItem => profileItem.id === wantedId) || state.profiles[0] || null;
    state.selected.agent = selected?.id || null;
    const form = dialog;
    $('[data-error]', form).textContent = '';
    $('#agent-dialog-title').textContent = selected ? 'Configure receptionist' : 'New receptionist';
    $('#agent-delete').hidden = !selected;
    const set = (name, value) => { const field = form.querySelector(`[name="${name}"]`); if (field) field.value = value ?? ''; };
    const check = (name, value) => { const field = form.querySelector(`[name="${name}"]`); if (field) field.checked = Boolean(value); };
    if (selected) {
      set('agentName', selected.name);
      set('greeting', selected.greeting);
      set('style', selected.communicationStyle || 'professional');
      set('instructions', selected.instructions || '');
      set('voice', selected.voice || 'Kore');
      const tuning = selected.voiceTuning || {};
      set('speakingRate', tuning.speakingRate ?? '');
      set('temperature', tuning.temperature ?? '');
      set('replyLength', tuning.replyLength || 'default');
      set('interruptionMode', tuning.interruptionMode || 'default');
      check('bookAppointments', selected.permissions?.bookAppointments);
      check('sendEmails', selected.permissions?.sendEmails);
      check('createMeetLinks', selected.permissions?.createMeetLinks);
    }
    showAgentStep(0);
    dialog.showModal();
  };

  const showAgentStep = index => {
    const step = Math.max(0, Math.min(2, index));
    $$('#dialog-agent [data-panel]').forEach(panel => { panel.hidden = Number(panel.dataset.panel) !== step; });
    $$('#dialog-agent .step').forEach(button => {
      const active = Number(button.dataset.step) === step;
      button.setAttribute('aria-current', active ? 'step' : 'false');
      button.classList.toggle('bg-blue-50', active);
      button.classList.toggle('text-blue-700', active);
      button.classList.toggle('font-semibold', active);
    });
    $('#agent-back').hidden = step === 0;
    $('#agent-next').hidden = step === 2;
    $('#agent-save').hidden = step !== 2;
  };

  const closeDialog = name => $(`#dialog-${name}`)?.close();

  /* ------------------------------------------------------------------ */
  /* Actions                                                             */
  /* ------------------------------------------------------------------ */

  const saveContact = async form => {
    const data = new FormData(form);
    const id = state.editing.contact?.id || crypto.randomUUID();
    const payload = {
      id,
      name: String(data.get('name') || '').trim(),
      company: String(data.get('company') || '').trim(),
      phone: String(data.get('phone') || '').trim(),
      email: String(data.get('email') || '').trim(),
      notes: String(data.get('notes') || '').trim()
    };
    if (!payload.name) { $('[data-error]', form).textContent = 'Enter a name for this contact.'; return; }
    try {
      const saved = await api(`/api/workspace/contacts/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
      const record = saved || payload;
      state.contacts = [...state.contacts.filter(contact => contact.id !== id), record];
      state.selected.contact = id;
      state.editing.contact = null;
      closeDialog('contact');
      renderContacts(); renderOverview(); renderShell();
      toast('Contact saved.', 'success');
    } catch (error) {
      $('[data-error]', form).textContent = errorText(error);
      toast(errorText(error), 'error');
    }
  };

  const saveCatalog = async form => {
    const data = new FormData(form);
    const existing = state.editing.catalog;
    const kind = existing?.kind || data.get('kind');
    const priceValue = String(data.get('price') || '').trim();
    const price = priceValue === '' ? null : Number(priceValue);
    const body = {
      name: String(data.get('name') || '').trim(),
      description: String(data.get('description') || '').trim(),
      ...(existing ? { isActive: data.get('active') === 'on', expectedRevision: existing.revision } : { kind }),
      ...(kind === 'Service'
        ? { service: { durationMinutes: Number(data.get('duration') || 30), price, currency: price === null ? null : 'USD', locationIds: [], staffIds: [], requiredAssetIds: [] } }
        : { product: { sku: null, price, currency: price === null ? null : 'USD', trackInventory: false, quantityOnHand: null } })
    };
    if (!body.name) { $('[data-error]', form).textContent = 'Enter a name.'; return; }
    try {
      const saved = await api(existing ? `/api/workspace/business-catalog/${existing.id}` : '/api/workspace/business-catalog', {
        method: existing ? 'PUT' : 'POST', body: JSON.stringify(body)
      });
      const record = saved || body;
      state.catalog = existing
        ? state.catalog.map(item => item.id === existing.id ? { ...item, ...record } : item)
        : [...state.catalog, record];
      state.editing.catalog = null;
      closeDialog('catalog');
      renderCatalog(kind);
      toast(`${kind} saved.`, 'success');
    } catch (error) {
      $('[data-error]', form).textContent = errorText(error);
      toast(errorText(error), 'error');
    }
  };

  const saveAgent = async () => {
    const dialog = $('#dialog-agent');
    const selected = state.profiles.find(item => item.id === state.selected.agent);
    const errorBox = $('[data-error]', dialog);
    errorBox.textContent = '';
    const read = name => dialog.querySelector(`[name="${name}"]`);
    const payload = {
      expectedRevision: selected?.revision ?? 1,
      name: read('agentName').value.trim(),
      greeting: read('greeting').value.trim(),
      language: selected?.language || 'en',
      voice: read('voice').value,
      communicationStyle: read('style').value,
      instructions: read('instructions').value.trim(),
      permissions: {
        bookAppointments: read('bookAppointments').checked,
        sendEmails: read('sendEmails').checked,
        createMeetLinks: read('createMeetLinks').checked
      },
      voiceTuning: {
        ...(selected?.voiceTuning || {}),
        speakingRate: Number(read('speakingRate').value) > 0 ? Number(read('speakingRate').value) : null,
        temperature: Number(read('temperature').value) > 0 ? Number(read('temperature').value) : null,
        replyLength: read('replyLength').value,
        interruptionMode: read('interruptionMode').value
      },
      phoneAudioSettings: selected?.phoneAudioSettings || {}
    };
    if (!payload.name) { errorBox.textContent = 'Give this agent a name.'; return; }
    if (!payload.greeting) { errorBox.textContent = 'Add an opening greeting.'; return; }
    try {
      let updated;
      try {
        updated = await api(`/api/agent-profiles/${selected.id}`, { method: 'PUT', body: JSON.stringify(payload) });
      } catch (error) {
        if (!/changed elsewhere/i.test(errorText(error))) throw error;
        // The profile revision moved (for example after a Business save). Reload the
        // latest revision and retry once so the user's edit is not lost.
        const latest = await api('/api/agent-profiles');
        state.profiles = latest?.profiles || state.profiles;
        const fresh = state.profiles.find(item => item.id === selected.id);
        if (!fresh) throw error;
        updated = await api(`/api/agent-profiles/${selected.id}`, {
          method: 'PUT', body: JSON.stringify({ ...payload, expectedRevision: fresh.revision })
        });
      }
      state.profiles = state.profiles.map(item => item.id === updated.id ? updated : item);
      state.preferences = updated.permissions || state.preferences;
      if (state.onboarding && !state.onboarding.setupCompleted) {
        await api('/api/onboarding/voice-settings', {
          method: 'PUT',
          body: JSON.stringify({ greeting: payload.greeting, voice: payload.voice, communicationStyle: payload.communicationStyle, completeStep: true })
        }).catch(() => null);
        state.onboarding = await safe('/api/onboarding', state.onboarding);
      }
      closeDialog('agent');
      renderAgents(); renderOverview(); renderShell();
      toast('Agent saved.', 'success');
    } catch (error) {
      errorBox.textContent = errorText(error);
      toast(errorText(error), 'error');
    }
  };

  /* ------------------------------------------------------------------ */
  /* Event wiring                                                        */
  /* ------------------------------------------------------------------ */

  document.addEventListener('click', async event => {
    const target = event.target;

    const pageLink = target.closest('[data-page], [data-page-link]');
    if (pageLink) {
      event.preventDefault();
      setPage(pageLink.dataset.page || pageLink.dataset.pageLink, { section: pageLink.dataset.section || null });
      return;
    }

    const closeButton = target.closest('[data-close]');
    if (closeButton) { closeDialog(closeButton.dataset.close); return; }

    if (target.closest('[data-close-panel]') || target.closest('[data-panel-backdrop]')) { closeRecordPanel(); return; }

    const sectionToggle = target.closest('[data-section-toggle]');
    if (sectionToggle) {
      const group = sectionToggle.dataset.sectionToggle;
      const key = sectionToggle.dataset.sectionValue;
      // One section per group: opening another closes the previous one, and the
      // open section can be collapsed again without re-rendering (focus stays).
      setSectionOpen(group, sectionOpen(group) === key ? null : key);
      applySectionState(group);
      const hash = sectionHash(currentPage(), sectionOpen(group));
      if (location.hash !== hash) history.replaceState(null, '', hash);
      return;
    }

    const numberIntervalButton = target.closest('[data-number-interval]');
    if (numberIntervalButton) {
      numberInterval = numberIntervalButton.dataset.numberInterval === 'annual' ? 'annual' : 'monthly';
      renderNumberPlanOptions();
      return;
    }

    const open = target.closest('[data-open]');
    if (open) {
      const name = open.dataset.open;
      if (name === 'agent') { openAgent(); return; }
      if (name === 'number') {
        numberInterval = 'monthly';
        $('[data-form="number"]').reset();
        $('[data-error]', $('[data-form="number"]')).textContent = '';
        renderNumberPlanOptions();
        $('#dialog-number').showModal();
        return;
      }
      $(`#dialog-${name}`)?.showModal();
      return;
    }

    if (target.closest('[data-new-contact]')) { openContact(null); return; }
    if (target.closest('[data-new-agent]')) { await createAgent(); return; }

    const editContact = target.closest('[data-edit-contact]');
    if (editContact) { openContact(state.contacts.find(contact => contact.id === editContact.dataset.editContact)); return; }

    const deleteContact = target.closest('[data-delete-contact]');
    if (deleteContact) { await deleteContactById(deleteContact.dataset.deleteContact); return; }

    const selectContact = target.closest('[data-select-contact]');
    if (selectContact) { openRecord('contact', selectContact.dataset.selectContact, renderContacts); return; }

    const selectCall = target.closest('[data-select-call]');
    if (selectCall) { openRecord('call', selectCall.dataset.selectCall, renderCalls); return; }

    const callFilter = target.closest('[data-call-filter]');
    if (callFilter) { state.ui.callsFilter = callFilter.dataset.callFilter; renderCalls(); return; }

    const selectFollowup = target.closest('[data-select-followup]');
    if (selectFollowup) { openRecord('followup', selectFollowup.dataset.selectFollowup, renderFollowups); return; }

    const handleFollowup = target.closest('[data-handle-followup]');
    if (handleFollowup) { await handleFollowUp(handleFollowup.dataset.handleFollowup); return; }

    const reviewCall = target.closest('[data-review-call]');
    if (reviewCall) { await reviewCallById(reviewCall.dataset.reviewCall); return; }

    const selectCalendar = target.closest('[data-select-calendar]');
    if (selectCalendar) { openRecord('calendar', selectCalendar.dataset.selectCalendar, renderCalendar); return; }

    const calendarScope = target.closest('[data-calendar-scope]');
    if (calendarScope) { state.ui.calendarScope = calendarScope.dataset.calendarScope; renderCalendar(); return; }

    const calendarMonth = target.closest('[data-calendar-month]');
    if (calendarMonth) {
      const delta = Number(calendarMonth.dataset.calendarMonth);
      const base = state.ui.calendarMonth || monthKeyOf(new Date());
      if (delta === 0) {
        state.ui.calendarMonth = monthKeyOf(new Date());
      } else {
        const [year, month] = base.split('-').map(Number);
        state.ui.calendarMonth = monthKeyOf(new Date(year, month - 1 + delta, 1));
      }
      state.ui.calendarDay = null;
      renderCalendar();
      return;
    }

    const calendarDay = target.closest('[data-calendar-day]');
    if (calendarDay) {
      const value = calendarDay.dataset.calendarDay;
      state.ui.calendarDay = value && value !== state.ui.calendarDay ? value : null;
      renderCalendar();
      return;
    }

    const cancelCalendar = target.closest('[data-cancel-calendar]');
    if (cancelCalendar) { await cancelCalendarById(cancelCalendar.dataset.cancelCalendar); return; }

    const newCatalog = target.closest('[data-new-catalog]');
    if (newCatalog) { openCatalog(newCatalog.dataset.newCatalog); return; }

    const editCatalog = target.closest('[data-edit-catalog]');
    if (editCatalog) { openCatalog(editCatalog.dataset.catalogKind, state.catalog.find(item => item.id === editCatalog.dataset.editCatalog)); return; }

    const deleteCatalog = target.closest('[data-delete-catalog]');
    if (deleteCatalog) { await deleteCatalogItem(deleteCatalog.dataset.deleteCatalog, deleteCatalog.dataset.catalogKind); return; }

    const selectCatalog = target.closest('[data-select-catalog]');
    if (selectCatalog) {
      const kind = selectCatalog.dataset.catalogKind;
      openRecord(`catalog${kind}`, selectCatalog.dataset.selectCatalog, () => renderCatalog(kind));
      return;
    }

    const selectAgent = target.closest('[data-select-agent]');
    if (selectAgent) { openRecord('agent', selectAgent.dataset.selectAgent, renderAgents); return; }

    const editAgent = target.closest('[data-edit-agent]');
    if (editAgent) { openAgent(state.profiles.find(item => item.id === editAgent.dataset.editAgent)); return; }

    if (target.closest('#agent-next')) {
      const current = Number($('#dialog-agent .step[aria-current="step"]')?.dataset.step || 0);
      showAgentStep(current + 1); return;
    }
    if (target.closest('#agent-back')) {
      const current = Number($('#dialog-agent .step[aria-current="step"]')?.dataset.step || 0);
      showAgentStep(current - 1); return;
    }
    if (target.closest('#agent-save')) { await saveAgent(); return; }
    if (target.closest('#agent-delete')) { await deleteAgent(); return; }

    const stepButton = target.closest('#dialog-agent .step');
    if (stepButton) { showAgentStep(Number(stepButton.dataset.step)); return; }

    if (target.closest('#agent-audio-test')) { await testAudio(); return; }

    const setupAction = target.closest('[data-setup-action]');
    if (setupAction) {
      const action = setupAction.dataset.setupAction;
      if (action === 'business') setPage('business');
      else if (action === 'voice') { setPage('agents'); openAgent(); }
      else if (action === 'phone') setPage('phone');
      else if (action === 'finish') await finishOnboarding();
      return;
    }
    if (target.closest('[data-defer-onboarding]')) { await deferOnboarding(); return; }

    const deleteKnowledge = target.closest('[data-delete-knowledge]');
    if (deleteKnowledge) { await deleteKnowledgeDocument(deleteKnowledge.dataset.deleteKnowledge, deleteKnowledge.dataset.fileName); return; }

    const addPeriod = target.closest('[data-add-period]');
    if (addPeriod) { addHoursPeriod(Number(addPeriod.dataset.addPeriod)); return; }

    const removePeriod = target.closest('[data-remove-period]');
    if (removePeriod) { removeHoursPeriod(removePeriod.dataset.removePeriod); return; }

    const planInterval = target.closest('[data-plan-interval]');
    if (planInterval) { state.ui.planInterval = planInterval.dataset.planInterval; renderSettings(); return; }

    if (target.closest('#billing-portal')) { await openBillingPortal(); return; }

    // The monthly-to-annual suggestion (#17). Switching billing interval for a live
    // subscription happens in Stripe's portal, never by a local plan rewrite; dismissing
    // it records the workspace dismissal on the server before the card is removed.
    if (target.closest('[data-annual-prompt-switch]')) { await openBillingPortal(); return; }
    if (target.closest('[data-dismiss-annual-prompt]')) { await dismissAnnualPrompt(); return; }

    const checkout = target.closest('[data-checkout-plan]');
    if (checkout) { await checkoutPlan(checkout.dataset.checkoutPlan, checkout.dataset.checkoutInterval || 'monthly'); return; }

    const disconnect = target.closest('[data-disconnect]');
    if (disconnect) { await disconnectIntegration(disconnect.dataset.disconnect); return; }

    if (target.closest('#settings-signout')) { await signOut(); return; }
    if (target.closest('#delete-account')) { await deleteAccount(); return; }

    const permission = target.closest('[data-permission]');
    if (permission) { await savePermission(permission.dataset.permission, permission.checked); return; }

    const modal = target.closest('dialog');
    if (modal && target === modal) modal.close();
  });

  document.addEventListener('submit', async event => {
    const form = event.target;
    try {
      if (form.dataset.form === 'contact') { event.preventDefault(); await saveContact(form); return; }
      if (form.dataset.form === 'catalog') { event.preventDefault(); await saveCatalog(form); return; }
      if (form.dataset.form === 'number') {
        event.preventDefault();
        await requestNumber(form);
        return;
      }
      if (form.id === 'business-form') { event.preventDefault(); await saveBusiness(form); return; }
      if (form.id === 'business-knowledge-form') { event.preventDefault(); await saveBusinessKnowledge(form); return; }
      if (form.id === 'hours-form') { event.preventDefault(); await saveHours(form); return; }
      if (form.id === 'knowledge-text-form') { event.preventDefault(); await saveKnowledgeText(form); return; }
      if (form.id === 'knowledge-upload-form') { event.preventDefault(); await uploadKnowledge(form); return; }
      if (form.id === 'digest-form') { event.preventDefault(); await saveDigest(form); return; }
      if (form.id === 'phone-form') { event.preventDefault(); await savePhone(form); return; }
      if (form.id === 'forwarding-form') { event.preventDefault(); await saveForwarding(form); return; }
      if (form.id === 'support-form') { event.preventDefault(); await sendSupport(form); return; }
      if (form.id === 'value-card-form') { event.preventDefault(); await markCallWon(form); return; }
      if (form.id === 'followup-form') {
        event.preventDefault();
        await saveFollowUpNotes(form);
        return;
      }
      if (form.dataset.form === 'calendar') { event.preventDefault(); await saveCalendar(form); return; }
    } catch (error) {
      toast(errorText(error), 'error');
    }
  });

  document.addEventListener('input', event => {
    const target = event.target;
    if (target.id === 'call-search') { state.ui.callsSearch = target.value; renderCalls(); }
    else if (target.id === 'followup-search') { state.ui.followupsSearch = target.value; renderFollowups(); }
    else if (target.id === 'contact-search') { state.ui.contactsSearch = target.value; renderContacts(); }
    else if (target.id === 'calendar-search') { state.ui.calendarSearch = target.value; renderCalendar(); }
    else if (target.id === 'agent-search') { state.ui.agentSearch = target.value; renderAgents(); }
    else if (target.id?.startsWith('catalog-')) {
      const kind = currentPage() === 'products' ? 'Product' : 'Service';
      state.ui.catalogSearch[kind] = target.value;
      renderCatalog(kind);
    }
  });

  document.addEventListener('change', event => {
    const target = event.target;
    if (!target?.matches?.('#hours-form select[name^="status-"]')) return;
    const day = target.name.replace('status-', '');
    const draft = hoursDraft();
    const entry = draft.days.find(item => item.day === day);
    if (target.value === 'open' && entry && !entry.periods.length) {
      entry.periods.push({ open: '09:00', close: '17:00', status: 'open' });
      entry.status = 'open';
      renderBusiness();
    }
  });

  $('#menu')?.addEventListener('click', () => {
    const sidebar = $('#sidebar');
    if (sidebar.classList.contains('hidden')) openDrawer(); else closeDrawer();
  });
  $('#nav-backdrop')?.addEventListener('click', closeDrawer);
  $('#theme-toggle')?.addEventListener('click', () => applyTheme(!document.documentElement.classList.contains('dark')));
  // Follow the system only while the owner has never chosen a theme (GH #12).
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', event => {
    let saved = null;
    try { saved = localStorage.getItem('receptionist-theme'); } catch { /* ignore */ }
    if (saved !== 'dark' && saved !== 'light') applyTheme(event.matches, { persist: false });
  });
  $('#signout')?.addEventListener('click', () => { void signOut(); });

  window.addEventListener('keydown', event => {
    if (event.key === 'Tab') {
      if ($('dialog[open]')) return;
      const drawer = drawerPanel();
      if (drawer) { trapTab(drawer, event); return; }
      const sidebar = $('#sidebar');
      if (sidebar && !sidebar.classList.contains('hidden')) trapTab(sidebar, event);
      return;
    }
    if (event.key !== 'Escape') return;
    // Escape closes exactly one layer: the topmost dialog, then the record
    // drawer, then the side menu. Two focus traps are never active at once.
    const dialogs = $$('dialog[open]');
    if (dialogs.length) { dialogs[dialogs.length - 1].close(); return; }
    if (drawerPanel()) { closeRecordPanel(); return; }
    closeDrawer();
  });

  // A panel that only opened because the desktop column had room must not turn
  // into a blocking drawer when the window narrows.
  window.addEventListener('resize', () => {
    if (desktopLayout()) return;
    const node = $(openPanelSelector);
    if (!node) return;
    if (!state.panel.auto[node.dataset.panelRecord]) return;
    closeRecordPanel(false, { restoreFocus: false });
  });

  window.addEventListener('hashchange', () => {
    const page = setPage(currentPage());
    renderPage(page);
  });

  /* ------------------------------------------------------------------ */
  /* Page actions                                                        */
  /* ------------------------------------------------------------------ */

  const saveBusiness = async form => {
    const data = new FormData(form);
    const feedback = $('[data-feedback]', form);
    if (!state.assistant) { feedback.textContent = 'Your business details could not be loaded. Reload the page and try again.'; return; }
    const draft = hoursDraft();
    const updated = {
      ...state.assistant,
      businessName: String(data.get('businessName') || '').trim(),
      businessCategory: String(data.get('businessCategory') || ''),
      language: String(data.get('language') || 'en'),
      businessTimeZone: String(data.get('businessTimeZone') || 'UTC'),
      location: String(data.get('location') || '').trim(),
      serviceArea: String(data.get('serviceArea') || '').trim(),
      greeting: String(data.get('greeting') || '').trim(),
      services: String(data.get('services') || '').trim(),
      faqs: String(data.get('faqs') || '').trim(),
      policies: String(data.get('policies') || '').trim(),
      communicationStyle: String(data.get('communicationStyle') || 'professional'),
      weeklyHours: { days: draft.days, notes: draft.notes || '' }
    };
    if (!updated.businessName) { feedback.textContent = 'Enter your business name.'; return; }
    if (!updated.greeting) { feedback.textContent = 'Add an opening greeting.'; return; }
    feedback.textContent = 'Saving…';
    const saved = await api('/api/assistant', { method: 'PUT', body: JSON.stringify(updated) });
    state.assistant = saved || updated;
    state.hoursDraft = null;
    if (state.onboarding && !state.onboarding.setupCompleted) {
      await api('/api/onboarding/knowledge', {
        method: 'POST',
        body: JSON.stringify({
          businessName: updated.businessName,
          businessCategory: updated.businessCategory,
          services: updated.services,
          location: updated.location,
          serviceArea: updated.serviceArea,
          faqs: updated.faqs,
          policies: updated.policies,
          businessInformation: state.assistant.knowledge || '',
          businessTimeZone: updated.businessTimeZone,
          weeklyHours: updated.weeklyHours
        })
      }).catch(() => null);
      state.onboarding = await safe('/api/onboarding', state.onboarding);
    }
    renderBusiness(); renderOverview(); renderShell();
    toast('Business details saved.', 'success');
  };

  const saveBusinessKnowledge = async form => {
    const data = new FormData(form);
    const feedback = $('[data-feedback]', form);
    if (!state.assistant) { feedback.textContent = 'Your business details could not be loaded. Reload the page and try again.'; return; }
    feedback.textContent = 'Saving…';
    const saved = await api('/api/assistant', {
      method: 'PUT',
      body: JSON.stringify({ ...state.assistant, knowledge: String(data.get('knowledge') || '') })
    });
    state.assistant = saved || { ...state.assistant, knowledge: String(data.get('knowledge') || '') };
    renderBusiness(); renderKnowledge();
    toast('Knowledge saved.', 'success');
  };

  const saveKnowledgeText = async form => {
    const data = new FormData(form);
    const feedback = $('[data-feedback]', form);
    feedback.textContent = 'Saving…';
    const result = await api('/api/workspace/knowledge-text', { method: 'PUT', body: JSON.stringify({ text: String(data.get('knowledge') || '') }) });
    state.assistant = { ...state.assistant, knowledge: result?.knowledge ?? String(data.get('knowledge') || '') };
    renderKnowledge();
    toast('Knowledge saved.', 'success');
  };

  const saveHours = async form => {
    const data = new FormData(form);
    const feedback = $('[data-feedback]', form);
    const draft = hoursDraft();
    draft.days = draft.days.map(day => {
      const status = String(data.get(`status-${day.day}`) || 'closed');
      const periods = [];
      for (let index = 0; index < 3; index += 1) {
        const open = data.get(`open-${day.day}-${index}`);
        const close = data.get(`close-${day.day}-${index}`);
        if (open && close && /^\d{2}:\d{2}$/.test(open) && /^\d{2}:\d{2}$/.test(close) && open < close) {
          if (!periods.some(period => period.open === open && period.close === close)) periods.push({ open, close, status: 'open' });
        }
      }
      periods.sort((a, b) => a.open.localeCompare(b.open));
      return { day: day.day, status: status === 'open' && periods.length ? 'open' : 'closed', periods: status === 'open' ? periods : [] };
    });
    draft.notes = String(data.get('notes') || '');
    const overlapping = draft.days.find(day => day.periods.some((period, index) =>
      index > 0 && period.open < day.periods[index - 1].close));
    if (overlapping) {
      feedback.textContent = `${DAY_LABELS[overlapping.day]} has overlapping hours. Adjust the times and save again.`;
      return;
    }
    feedback.textContent = 'Saving…';
    if (!state.assistant) { feedback.textContent = 'Your business details could not be loaded. Reload the page and try again.'; return; }
    const saved = await api('/api/assistant', {
      method: 'PUT',
      body: JSON.stringify({ ...state.assistant, weeklyHours: { days: draft.days, notes: draft.notes } })
    });
    state.assistant = saved || { ...state.assistant, weeklyHours: { days: draft.days, notes: draft.notes } };
    state.hoursDraft = null;
    renderBusiness();
    toast('Business hours saved.', 'success');
  };

  const addHoursPeriod = index => {
    const draft = hoursDraft();
    const day = draft.days[index];
    if (!day || day.periods.length >= 2) return;
    day.status = 'open';
    const format = total => `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
    if (!day.periods.length) {
      day.periods.push({ open: '09:00', close: '12:00', status: 'open' });
    } else {
      // Start the second block where the previous one ends so the day stays valid.
      const last = day.periods[day.periods.length - 1];
      const [hours, minutes] = String(last.close || '17:00').split(':').map(Number);
      const start = Math.min(hours * 60 + (minutes || 0), 21 * 60);
      day.periods.push({ open: format(start), close: format(Math.min(start + 180, 23 * 60 + 59)), status: 'open' });
    }
    renderBusiness();
  };

  const removeHoursPeriod = value => {
    const [dayIndex, periodIndex] = String(value).split('-').map(Number);
    const draft = hoursDraft();
    const day = draft.days[dayIndex];
    if (!day) return;
    day.periods.splice(periodIndex, 1);
    if (!day.periods.length) day.status = 'closed';
    renderBusiness();
  };

  const uploadKnowledge = async form => {
    const file = form.querySelector('input[type=file]')?.files?.[0];
    if (!file) { toast('Choose a file to upload.', 'error'); return; }
    const body = new FormData();
    body.append('file', file);
    try {
      await api('/api/knowledge-base/documents', { method: 'POST', body });
      state.knowledge = await api('/api/knowledge-base/documents');
      form.reset();
      renderKnowledge();
      toast('Document added.', 'success');
    } catch (error) {
      toast(errorText(error), 'error');
    }
  };

  const deleteKnowledgeDocument = async (id, fileName) => {
    if (!confirm(`Remove “${fileName}” from business knowledge?`)) return;
    try {
      await api(`/api/knowledge-base/documents/${id}`, { method: 'DELETE' });
      state.knowledge = { ...state.knowledge, documents: state.knowledge.documents.filter(doc => doc.id !== id) };
      renderKnowledge();
      toast('Document removed.', 'success');
    } catch (error) {
      toast(errorText(error), 'error');
    }
  };

  const createAgent = async () => {
    try {
      const created = await api('/api/agent-profiles', {
        method: 'POST',
        body: JSON.stringify({ cloneFromProfileId: state.profiles[0]?.id || null, name: nextAgentName() })
      });
      if (!created?.id) throw new Error('The new agent could not be opened. Refresh and try again.');
      state.profiles = [...state.profiles, created];
      state.selected.agent = created.id;
      renderAgents();
      await openAgent(created, { refresh: false });
      toast('Agent created. Review and save.', 'success');
    } catch (error) {
      toast(errorText(error), 'error');
    }
  };

  const nextAgentName = () => {
    const used = new Set(state.profiles.map(profileItem => profileItem.name.toLowerCase()));
    let index = state.profiles.length + 1;
    while (used.has(`receptionist ${index}`.toLowerCase())) index += 1;
    return `Receptionist ${index}`;
  };

  const deleteAgent = async () => {
    const selected = state.profiles.find(item => item.id === state.selected.agent);
    if (!selected) return;
    if (!confirm(`Delete “${selected.name}”? Phone numbers assigned to it will need a new agent.`)) return;
    try {
      await api(`/api/agent-profiles/${selected.id}`, { method: 'DELETE' });
      state.profiles = state.profiles.filter(item => item.id !== selected.id);
      state.selected.agent = state.profiles[0]?.id || null;
      closeDialog('agent');
      renderAgents();
      toast('Agent deleted.', 'success');
    } catch (error) {
      toast(errorText(error), 'error');
    }
  };

  const testAudio = async () => {
    const status = $('#agent-audio-status');
    status.textContent = 'Preparing a short sample…';
    const dialog = $('#dialog-agent');
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 20000);
      const response = await fetch('/api/voice/greeting-preview', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-Credio-Request': '1' },
        body: JSON.stringify({
          greeting: dialog.querySelector('[name="greeting"]').value,
          voice: dialog.querySelector('[name="voice"]').value,
          communicationStyle: dialog.querySelector('[name="style"]').value
        }),
        signal: controller.signal
      });
      clearTimeout(timer);
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'Audio preview is unavailable.');
      const blob = await response.blob();
      await new Audio(URL.createObjectURL(blob)).play();
      status.textContent = 'Playing the voice sample.';
    } catch (error) {
      status.textContent = error.name === 'AbortError' ? 'Audio preview timed out.' : errorText(error);
    }
  };

  const saveCalendar = async form => {
    const data = new FormData(form);
    const errorBox = $('[data-error]', form);
    errorBox.textContent = '';
    const startLocal = String(data.get('start') || '');
    if (!startLocal) { errorBox.textContent = 'Choose a date and time.'; return; }
    try {
      const saved = await api('/api/workspace/native-calendar', {
        method: 'POST',
        body: JSON.stringify({
          requestId: crypto.randomUUID(),
          title: String(data.get('title') || 'Appointment'),
          startLocal,
          durationMinutes: Number(data.get('duration') || 30),
          timeZone: state.assistant?.businessTimeZone || Intl.DateTimeFormat().resolvedOptions().timeZone,
          attendeeEmail: null,
          details: String(data.get('notes') || ''),
          createMeetLink: false,
          confirmed: true
        })
      });
      const savedItem = saved?.item || saved;
      if (savedItem?.id) {
        state.calendar = [...state.calendar.filter(item => item.id !== savedItem.id), savedItem];
        state.selected.calendar = savedItem.id;
      }
      const when = new Date(savedItem?.start || startLocal);
      if (!Number.isNaN(when.getTime())) {
        state.ui.calendarMonth = monthKeyOf(when);
        state.ui.calendarDay = dayKeyOf(when);
        state.ui.calendarScope = 'all';
      }
      closeDialog('calendar');
      renderCalendar(); renderOverview();
      toast('Added to your calendar.', 'success');
    } catch (error) {
      errorBox.textContent = errorText(error);
      toast(errorText(error), 'error');
    }
  };

  const cancelCalendarById = async id => {
    const item = state.calendar.find(entry => entry.id === id);
    if (!item || !confirm('Cancel this calendar item?')) return;
    try {
      await api(`/api/workspace/native-calendar/${id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ expectedRevision: item.revision, confirmed: true })
      });
      state.calendar = state.calendar.map(entry => entry.id === id ? { ...entry, status: 'cancelled' } : entry);
      renderCalendar(); renderOverview();
      toast('Calendar item cancelled.', 'success');
    } catch (error) {
      toast(errorText(error), 'error');
    }
  };

  const deleteContactById = async id => {
    if (!confirm('Delete this contact? Calls and follow-ups remain.')) return;
    try {
      await api(`/api/workspace/contacts/${id}`, { method: 'DELETE' });
      state.contacts = state.contacts.filter(contact => contact.id !== id);
      state.selected.contact = state.contacts[0]?.id || null;
      renderContacts(); renderOverview();
      toast('Contact deleted.', 'success');
    } catch (error) {
      toast(errorText(error), 'error');
    }
  };

  const deleteCatalogItem = async (id, kind) => {
    const item = state.catalog.find(entry => entry.id === id);
    if (!item || !confirm(`Delete “${item.name}”?`)) return;
    try {
      await api(`/api/workspace/business-catalog/${id}?expectedRevision=${item.revision}`, { method: 'DELETE' });
      state.catalog = state.catalog.filter(entry => entry.id !== id);
      renderCatalog(kind);
      toast(`${kind} deleted.`, 'success');
    } catch (error) {
      toast(errorText(error), 'error');
    }
  };

  const handleFollowUp = async id => {
    try {
      await api(`/api/callbacks/${id}`, { method: 'PUT', body: JSON.stringify({ status: 'handled' }) });
      state.callbacks = state.callbacks.filter(call => call.id !== id);
      state.selected.followup = state.callbacks[0]?.id || null;
      renderFollowups(); renderOverview(); renderShell();
      toast('Follow-up marked handled.', 'success');
    } catch (error) {
      toast(errorText(error), 'error');
    }
  };

  const saveFollowUpNotes = async form => {
    const id = form.dataset.followupId;
    const data = new FormData(form);
    const dueAt = String(data.get('dueAt') || '');
    try {
      await api(`/api/callbacks/${id}/details`, {
        method: 'PUT',
        body: JSON.stringify({ notes: String(data.get('notes') || ''), dueAt: dueAt ? new Date(dueAt).toISOString() : null })
      });
      state.callbacks = state.callbacks.map(call => call.id === id
        ? { ...call, followUpNotes: String(data.get('notes') || ''), followUpDueAt: dueAt ? new Date(dueAt).toISOString() : null }
        : call);
      renderFollowups();
      toast('Follow-up notes saved.', 'success');
    } catch (error) {
      toast(errorText(error), 'error');
    }
  };

  const reviewCallById = async id => {
    try {
      await api(`/api/calls/${id}/review`, { method: 'PUT', body: JSON.stringify({}) });
      toast('Conversation marked reviewed.', 'success');
    } catch (error) {
      toast(errorText(error), 'error');
    }
  };

  const saveDigest = async form => {
    const data = new FormData(form);
    const feedback = $('[data-feedback]', form);
    feedback.textContent = 'Saving…';
    try {
      state.digest = await api('/api/workspace/conversation-digests', {
        method: 'PUT',
        body: JSON.stringify({
          enabled: data.get('enabled') === 'on',
          frequency: String(data.get('frequency') || 'immediate'),
          deliveryTime: String(data.get('deliveryTime') || '09:00'),
          timeZone: state.digest?.settings?.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
          weeklyDay: String(data.get('weeklyDay') || 'monday'),
          sendWhenEmpty: data.get('sendWhenEmpty') === 'on'
        })
      });
      renderSettings();
      toast('Notification settings saved.', 'success');
    } catch (error) {
      feedback.textContent = errorText(error);
      toast(errorText(error), 'error');
    }
  };

  const savePhone = async form => {
    const data = new FormData(form);
    const phone = String(data.get('phone') || '').trim();
    const feedback = $('[data-feedback]', form);
    if (!phone) { feedback.textContent = 'Enter your business number.'; return; }
    feedback.textContent = 'Saving…';
    try {
      await api('/api/onboarding/phone', {
        method: 'POST',
        body: JSON.stringify({ phoneNumber: phone, setupMode: 'forward', country: 'US', areaCode: null })
      });
      state.onboarding = await safe('/api/onboarding', state.onboarding);
      state.numbers = await safe('/api/billing/numbers', state.numbers);
      state.phoneReadiness = await safe('/api/onboarding/phone-readiness', state.phoneReadiness);
      state.forwardingRules = await safe('/api/phone-forwarding/rules', state.forwardingRules);
      renderPhone(); renderOverview(); renderShell();
      toast('Business number saved.', 'success');
    } catch (error) {
      feedback.textContent = errorText(error);
      toast(errorText(error), 'error');
    }
  };

  const saveForwarding = async form => {
    const data = new FormData(form);
    const feedback = $('[data-feedback]', form);
    feedback.textContent = 'Saving…';
    try {
      const saved = await api('/api/onboarding/phone-guidance', {
        method: 'PUT',
        body: JSON.stringify({
          lineType: String(data.get('lineType') || 'mobile'),
          provider: String(data.get('provider') || ''),
          condition: String(data.get('condition') || 'missed')
        })
      });
      state.onboarding = { ...(state.onboarding || {}), phoneForwardingPreferences: saved || {
        lineType: String(data.get('lineType') || 'mobile'),
        provider: String(data.get('provider') || ''),
        condition: String(data.get('condition') || 'missed')
      } };
      renderPhone();
      toast('Forwarding preference saved.', 'success');
    } catch (error) {
      feedback.textContent = errorText(error);
      toast(errorText(error), 'error');
    }
  };

  const requestNumber = async form => {
    const data = new FormData(form);
    const errorBox = $('[data-error]', form);
    errorBox.textContent = '';
    try {
      const result = await api('/api/workspace/phone-setup', {
        method: 'POST',
        body: JSON.stringify({
          plan: String(data.get('plan') || ''),
          areaCode: String(data.get('areaCode') || '').trim(),
          billingInterval: String(data.get('billingInterval') || 'monthly')
        })
      });
      state.phoneSetup = result;
      closeDialog('number');
      renderPhone();
      toast(result?.message || 'Number request saved.', 'success');
    } catch (error) {
      errorBox.textContent = errorText(error);
      toast(errorText(error), 'error');
    }
  };

  const savePermission = async (name, value) => {
    if (name === 'followUps') return;
    const current = state.preferences || {};
    const next = { ...current, [name]: Boolean(value) };
    try {
      const saved = await api('/api/workspace/preferences', { method: 'PUT', body: JSON.stringify(next) });
      state.preferences = saved || next;
      renderWorkflows();
      toast('Workflow updated.', 'success');
    } catch (error) {
      toast(errorText(error), 'error');
    }
  };

  const openBillingPortal = async () => {
    try {
      const result = await api('/api/billing/portal', { method: 'POST', body: JSON.stringify({}) });
      if (result?.url) location.href = result.url;
      else toast('Billing is not available for this workspace yet.', 'error');
    } catch (error) {
      toast(errorText(error), 'error');
    }
  };

  // Dismisses the monthly-to-annual suggestion for this plan and interval (#17). The
  // server persists the dismissal in the workspace state and decides when it may return;
  // the card is removed only after that write succeeds, so a failed request never hides
  // an offer as if the customer had declined it.
  const dismissAnnualPrompt = async () => {
    const button = document.querySelector('[data-dismiss-annual-prompt]');
    if (button) button.disabled = true;
    try {
      await api('/api/billing/annual-prompt/dismiss', { method: 'POST', body: JSON.stringify({}) });
      if (state.billing) state.billing.annualPrompt = null;
      renderSettings();
    } catch (error) {
      if (button) button.disabled = false;
      toast(errorText(error), 'error');
    }
  };

  // One id per checkout attempt. A double click reuses it, so Stripe still sees a
  // single request, while a later attempt gets a new id instead of replaying the
  // previous (completed) session for the next 24 hours.
  const checkoutStartingRetries = 2;
  const checkoutStartingRetryDelayMs = 1200;
  let checkoutRequestId = null;
  const checkoutPlan = async (plan, interval) => {
    checkoutRequestId = checkoutRequestId || crypto.randomUUID();
    const payload = JSON.stringify({ plan, billingInterval: interval === 'annual' ? 'annual' : 'monthly', requestId: checkoutRequestId });
    try {
      for (let follow = 0; ; follow += 1) {
        const result = await api('/api/billing/checkout', { method: 'POST', body: payload });
        if (result?.url) { location.href = result.url; return; }
        // The first click for this attempt is still creating its single Stripe session.
        // Follow it with the same attempt id so that request's session is replayed
        // instead of a second one being started or an error being shown.
        if (result?.starting && follow < checkoutStartingRetries) {
          await new Promise(resolve => setTimeout(resolve, checkoutStartingRetryDelayMs));
          continue;
        }
        if (result?.starting) {
          toast('Checkout is already starting. Give it a moment, then choose the plan again.');
          return;
        }
        toast('Checkout is not available for this workspace yet.', 'error');
        return;
      }
    } catch (error) {
      // A rejected or failed attempt may be retried as a new checkout attempt.
      checkoutRequestId = null;
      toast(errorText(error), 'error');
    }
  };

  const disconnectIntegration = async id => {
    if (!confirm('Disconnect this Google integration?')) return;
    try {
      await api(`/api/google-workspace/integrations/${id}`, { method: 'DELETE' });
      state.integrations = await safe('/api/google-workspace/status', state.integrations);
      renderSettings();
      toast('Integration disconnected.', 'success');
    } catch (error) {
      toast(errorText(error), 'error');
    }
  };

  // Records an owner-entered value against one captured call (GH #16). The amount is
  // optional and is sent exactly as typed; the server rejects an invalid number and never
  // substitutes one. The status line is text, not a colour, and is re-announced because
  // the card is re-rendered after the save.
  const markCallWon = async form => {
    const data = new FormData(form);
    const callId = String(data.get('callId') || '');
    const value = String(data.get('value') || '').trim();
    if (!callId) {
      state.ui.valueStatus = 'Choose a captured call to mark as won.';
      renderOverview();
      $('#value-call')?.focus();
      return;
    }
    try {
      state.callValue = await api('/api/workspace/call-value/won', {
        method: 'POST', body: JSON.stringify({ callId, value: value || null })
      });
      const saved = (state.callValue?.wonJobs || []).find(job => job.callId === callId);
      state.ui.valueStatus = saved && saved.valueCents !== null && saved.valueCents !== undefined
        ? `Marked as won with a value of ${usdText(saved.valueCents)} ${state.callValue.currency}.`
        : 'Marked as won. No value was entered for it.';
      renderOverview();
      ($('#value-call') || $('[data-value-status]'))?.focus();
    } catch (error) {
      state.ui.valueStatus = errorText(error);
      renderOverview();
      $('[data-value-status]')?.focus();
    }
  };

  const sendSupport = async form => {
    const data = new FormData(form);
    const feedback = $('[data-feedback]', form);
    const subject = String(data.get('subject') || '').trim();
    const message = String(data.get('message') || '').trim();
    // Subject is labelled optional and the server accepts it blank (it stores an
    // empty subject and the ticket list shows "Support request"). Only the
    // message is required, so the label and the validation agree.
    if (!message) { feedback.textContent = 'Add a message.'; return; }
    feedback.textContent = 'Sending…';
    try {
      await api('/api/support/tickets', { method: 'POST', body: JSON.stringify({ requestId: crypto.randomUUID(), subject, message }) });
      form.reset();
      state.tickets = (await safe('/api/support/tickets', { items: [] }))?.items || [];
      renderSupport();
      toast('Message sent. We will reply by email.', 'success');
    } catch (error) {
      feedback.textContent = errorText(error);
      toast(errorText(error), 'error');
    }
  };

  const finishOnboarding = async () => {
    try {
      await api('/api/onboarding/complete', { method: 'POST', body: JSON.stringify({ confirmed: true }) });
      state.onboarding = { ...(state.onboarding || {}), setupCompleted: true };
      await load();
      toast('Setup complete. Your receptionist is live.', 'success');
    } catch (error) {
      toast(errorText(error), 'error');
    }
  };

  const deferOnboarding = async () => {
    try {
      await api('/api/onboarding/defer', { method: 'POST', body: JSON.stringify({}) });
      state.onboarding = { ...(state.onboarding || {}), onboardingDeferred: true, setupCompleted: true };
      renderOverview(); renderShell();
      toast('Setup hidden. Return any time from Business.', 'success');
    } catch (error) {
      toast(errorText(error), 'error');
    }
  };

  const signOut = async () => {
    try { await fetch('/api/auth/logout', { method: 'POST', headers: { 'X-Credio-Request': '1' }, credentials: 'same-origin' }); } catch { /* ignore */ }
    location.replace('/signup');
  };

  const deleteAccount = async () => {
    const confirmation = prompt('Type DELETE to permanently delete this company workspace.');
    if (confirmation !== 'DELETE') return;
    try {
      await api('/api/account/delete', { method: 'POST', body: JSON.stringify({ confirmation }) });
      location.assign('/signup');
    } catch (error) {
      toast(errorText(error), 'error');
    }
  };

  /* ------------------------------------------------------------------ */
  /* Boot                                                                */
  /* ------------------------------------------------------------------ */

  renderShell();
  // Fill every view with its empty state before the first API round-trip so the
  // workspace is never a blank page while slow services answer.
  renderAll();
  setPage(currentPage(), { scroll: false });
  document.body.dataset.workspaceReady = 'false';
  load().catch(error => {
    document.body.dataset.workspaceReady = 'error';
    if (error.session) { location.href = '/signup'; return; }
    $('main').insertAdjacentHTML('afterbegin', `<div class="mb-4 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">${esc(errorText(error))}</div>`);
  });
})();
