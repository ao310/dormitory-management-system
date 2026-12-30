/* 宿舍人员登记与用电/维修管理系统 — 原生前端（零框架） */
const S = {
  token: localStorage.getItem('dorm_token') || '',
  user: null, dict: {}, config: {}, permissions: [], roles: {}, month: '', today: '',
  page: 'dashboard', cache: {}, sort: {}, selectedStayIds: [], selectedBeds: [],
};

const NAV = [
  { g: '总览' , items: [['dashboard','⌂','宿舍总览看板','all'],['stats','▤','统计报表','all']] },
  { g: '人员与房间', items: [
    ['stay_new','＋','入住登记','stay.write'],['checkout','－','退宿登记','stay.write'],
    ['transfer','⇄','调宿登记','stay.write'],['stays','☰','在住人员列表','all'],
    ['space','⌘','空间档案与房间台账','all'],['rooms','▦','房间与床位','all'],
    ['persons','♙','人员档案','all']] },
  { g: '用电与费用', items: [
    ['electric','⚡','水电填报与审核','all'],['bills','¥','水电费结算','all']] },
  { g: '维修管理', items: [['repairs','🔧','维修登记与时限','all']] },
  { g: '系统与权限', items: [
    ['users','👤','账号与权限','user.write'],['settings','⚙','系统参数设置','config.write'],
    ['dict','▸','数据字典','dict.write'],['import','⇪','历史数据导入','import.data'],
    ['audit','◷','操作审计日志','user.write']] },
];

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const can = p => S.permissions.includes(p);
const hasRole = r => S.user && S.user.role === r;
const fmtDate = s => s ? String(s).slice(0,10) : '';
const fmtNum = n => Number(n || 0).toFixed(2).replace(/\.00$/,'');

function toast(msg, type='') {
  const el = document.createElement('div');
  el.className = 'toast ' + type;
  el.textContent = msg;
  document.getElementById('toastBox').appendChild(el);
  setTimeout(() => el.remove(), 3600);
}

function withShare(path) {
  const sc = new URLSearchParams(location.search).get('sharecode');
  if (!sc) return path;
  return path + (path.includes('?') ? '&' : '?') + 'sharecode=' + encodeURIComponent(sc);
}

async function api(path, opts={}) {
  const headers = {'Content-Type':'application/json'};
  if (S.token) headers['X-Token'] = S.token;
  try {
    const res = await fetch(withShare(path), {
      method: opts.method || 'GET',
      headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const j = await res.json();
    if (!j.ok) {
      if (res.status === 401 || /登录已过期/.test(j.error || '')) { doLogout(); }
      throw new Error(j.error || '请求失败');
    }
    return j.data;
  } catch (e) {
    if (e instanceof TypeError) throw new Error('无法连接本地服务，请确认启动窗口仍在运行');
    throw e;
  }
}

function maskId(v) {
  if (!v) return '';
  return v.length >= 18 ? v.slice(0,6) + '********' + v.slice(-4) : v;
}

function tag(status) {
  const map = {
    '正常':'ok','在住':'ok','空闲':'ok','已通过':'ok','已完成':'ok','已确认':'ok','已归档':'ok','启用':'ok',
    '维修中':'danger','水电均不可用':'danger','超时':'danger','已驳回':'danger','待处理':'danger','特急':'danger',
    '锁房':'warn','停用':'warn','待审核':'warn','处理中':'warn','草稿':'warn','紧急':'warn','仅电不可用':'warn','仅水不可用':'warn',
    '已退宿':'gray','已关闭':'gray','锁定':'gray','未入住':'gray','一般':'info','调宿迁入':'info',
  };
  return `<span class="tag ${map[status] || 'info'}">${esc(status)}</span>`;
}

function modal(title, bodyHtml, footHtml='', onOpen=null) {
  ssCloseMenu();
  const root = document.getElementById('modalRoot');
  root.innerHTML = `<div class="modal-mask"><div class="modal" role="dialog" aria-modal="true">
    <div class="modal-head" id="mDragHandle">
      <span class="modal-title">${esc(title)}</span>
      <div class="modal-tools">
        <button type="button" class="icon-btn" id="mMin" title="最小化" aria-label="最小化">－</button>
        <button type="button" class="icon-btn" id="mMax" title="最大化 / 还原" aria-label="最大化或还原">□</button>
        <button type="button" class="icon-btn" id="mClose" title="关闭" aria-label="关闭">✕</button>
      </div>
    </div>
    <div class="modal-body">${bodyHtml}</div>
    <div class="modal-foot">${footHtml || '<button class="btn" id="mCancel">关闭</button>'}</div>
    <div class="modal-resize" id="mResize" title="拖动调整窗口大小"></div>
  </div></div>`;
  const box = root.querySelector('.modal');
  const body = root.querySelector('.modal-body');
  const foot = root.querySelector('.modal-foot');
  const handle = root.querySelector('#mResize');
  const head = root.querySelector('#mDragHandle');
  const mask = root.querySelector('.modal-mask');
  const close = () => { root.innerHTML = ''; document.removeEventListener('keydown', onKey); window.removeEventListener('resize', clampToViewport); };
  const rect = box.getBoundingClientRect();
  const normal = {left:rect.left, top:rect.top, width:rect.width, height:rect.height};
  let beforeMax = null, collapsed = false, maximized = false;
  const apply = (r) => {
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = document.documentElement.clientHeight || window.innerHeight;
    const maxWidth = Math.min(maximized || box.classList.contains('wide') ? vw - 16 : 1120, vw - 16);
    const width = Math.min(Math.max(r.width, 320), maxWidth);
    const height = Math.min(Math.max(r.height, 48), vh - 16, 1200);
    Object.assign(box.style, {left:Math.max(8, Math.min(r.left, vw-width-8))+'px', top:Math.max(8, Math.min(r.top, vh-height-8))+'px',
      width:width+'px', height:height+'px', maxWidth:'none', maxHeight:'none'});
  };
  apply(normal);
  box.classList.add('sized');
  const clampToViewport = () => {
    if (maximized) { apply({left:8,top:8,width:document.documentElement.clientWidth-16,height:document.documentElement.clientHeight-16}); return; }
    const r = box.getBoundingClientRect();
    apply({left:r.left, top:r.top, width:r.width, height:r.height});
  };
  const onKey = e => { if (e.key === 'Escape' && !e.target.closest('select,input,textarea')) close(); };
  window.addEventListener('resize', clampToViewport);
  document.addEventListener('keydown', onKey);
  mask.addEventListener('mousedown', e => { if (e.target === mask) close(); });
  root.querySelector('#mClose').onclick = close;
  const cancel = root.querySelector('#mCancel');
  if (cancel) cancel.onclick = close;
  root.querySelector('#mMin').onclick = () => {
    if (!collapsed) {
      beforeMax = {left:box.offsetLeft,top:box.offsetTop,width:box.offsetWidth,height:box.offsetHeight};
      box.classList.add('minimized'); collapsed = true;
      apply({left:box.offsetLeft,top:box.offsetTop,width:320,height:48});
    } else restore();
  };
  const restore = () => {
    const r = beforeMax || normal;
    box.classList.remove('minimized'); collapsed = false; maximized = false; apply(r);
  };
  root.querySelector('#mMax').onclick = () => {
    if (!maximized) {
      beforeMax = {left:box.offsetLeft,top:box.offsetTop,width:box.offsetWidth,height:box.offsetHeight};
      maximized = true; box.classList.remove('minimized'); collapsed = false;
      apply({left:8,top:8,width:document.documentElement.clientWidth-16,height:document.documentElement.clientHeight-16});
    } else restore();
  };
  let drag = null;
  head.addEventListener('pointerdown', e => {
    if (e.target.closest('button') || maximized) return;
    drag = {x:e.clientX,y:e.clientY,left:box.offsetLeft,top:box.offsetTop};
    head.setPointerCapture(e.pointerId); head.classList.add('dragging'); e.preventDefault();
  });
  head.addEventListener('pointermove', e => {
    if (!drag) return;
    apply({left:drag.left+e.clientX-drag.x,top:drag.top+e.clientY-drag.y,width:box.offsetWidth,height:box.offsetHeight});
  });
  const endDrag = () => { drag = null; head.classList.remove('dragging'); };
  head.addEventListener('pointerup', endDrag); head.addEventListener('pointercancel', endDrag);
  let sizing = null;
  handle.addEventListener('pointerdown', e => {
    if (maximized) return;
    sizing = {x:e.clientX,y:e.clientY,left:box.offsetLeft,top:box.offsetTop,width:box.offsetWidth,height:box.offsetHeight};
    handle.setPointerCapture(e.pointerId); e.preventDefault(); e.stopPropagation();
  });
  handle.addEventListener('pointermove', e => {
    if (!sizing) return;
    apply({left:sizing.left,top:sizing.top,width:Math.max(320,sizing.width+e.clientX-sizing.x),height:Math.max(160,sizing.height+e.clientY-sizing.y)});
  });
  const endSize = () => { sizing = null; };
  handle.addEventListener('pointerup', endSize); handle.addEventListener('pointercancel', endSize);
  if (onOpen) onOpen(root);
  enhanceSearchables(root);
}

function confirmBox(msg, onYes, title='请确认') {
  modal(title, `<div style="font-size:14px;line-height:1.8">${msg}</div>`,
    `<button class="btn" id="cNo">取消</button><button class="btn primary" id="cYes">确认</button>`, root => {
      root.querySelector('#cNo').onclick = () => root.innerHTML = '';
      root.querySelector('#cYes').onclick = async () => {
        try { await onYes(); root.innerHTML = ''; } catch (e) { toast(e.message, 'err'); }
      };
    });
}

function field(label, name, type='text', val='', required=false, extra='') {
  return `<div class="field"><label>${label}${required?' <span style="color:#b91c1c">*</span>':''}</label>
    ${type==='textarea' ? `<textarea name="${name}" ${extra}>${esc(val)}</textarea>`
      : `<input name="${name}" type="${type}" value="${esc(val)}" ${extra}>`}</div>`;
}
function selectField(label, name, options, val='', required=false, extra='') {
  return `<div class="field"><label>${label}${required?' <span style="color:#b91c1c">*</span>':''}</label>
    <select name="${name}" ${extra}>${options.map(o => {
      const v = typeof o === 'object' ? o.v : o, t = typeof o === 'object' ? o.t : o;
      return `<option value="${esc(v)}" ${String(v)===String(val)?'selected':''}>${esc(t)}</option>`;
    }).join('')}</select></div>`;
}
function radioField(label, name, options, val='') {
  return `<div class="field"><label>${label}</label><div class="radio-row">${options.map(o =>
    `<label><input type="radio" name="${name}" value="${esc(o)}" ${o===val?'checked':''}> ${esc(o)}</label>`).join('')}</div></div>`;
}
function formData(form) {
  const d = {};
  for (const el of form.querySelectorAll('input,select,textarea')) {
    if (el.type === 'radio') { if (el.checked) d[el.name] = el.value; }
    else if (el.type === 'checkbox') { (d[el.name] = d[el.name] || []).push(el.value); }
    else d[el.name] = el.value;
  }
  return d;
}

/* ---------- 全站可搜索下拉 / 人员检索 ---------- */
const SS = {current:null, menu:null, seq:0};
function ssNorm(v) {
  return String(v == null ? '' : v).normalize('NFKC').toLowerCase()
    .replace(/[\s\-_·•｜|（）()【】\[\]]/g, '');
}
function ssScore(text, query) {
  const t = ssNorm(text), q = ssNorm(query);
  if (!q) return 0;
  if (t === q) return 1000;
  if (t.startsWith(q)) return 800 - t.length;
  const at = t.indexOf(q);
  if (at >= 0) return 600 - at - t.length * 0.1;
  let pos = -1, first = -1;
  for (const ch of q) {
    const next = t.indexOf(ch, pos + 1);
    if (next < 0) return -1;
    if (first < 0) first = next;
    pos = next;
  }
  return 300 - first - (pos - first) * 0.2;
}
function ssMatches(text, query) { return ssScore(text, query) >= 0; }
function ssEnsureMenu() {
  if (SS.menu && document.body.contains(SS.menu)) return SS.menu;
  const menu = document.createElement('div');
  menu.className = 'ss-menu';
  menu.hidden = true;
  document.body.appendChild(menu);
  SS.menu = menu;
  return menu;
}
function ssCloseMenu() {
  if (SS.current) {
    SS.current.open = false;
    if (SS.current.input) SS.current.input.setAttribute('aria-expanded', 'false');
  }
  SS.current = null;
  if (SS.menu) SS.menu.hidden = true;
}
function ssPosition(box) {
  if (!box || !SS.menu || SS.menu.hidden) return;
  const rect = box.getBoundingClientRect();
  const vw = document.documentElement.clientWidth || window.innerWidth;
  const vh = document.documentElement.clientHeight || window.innerHeight;
  const width = Math.min(Math.max(rect.width, 180), Math.max(180, vw - 16));
  let left = Math.max(8, Math.min(rect.left, vw - width - 8));
  let top = rect.bottom + 4;
  const desired = Math.min(300, Math.max(120, vh * 0.38));
  SS.menu.style.width = width + 'px';
  SS.menu.style.maxHeight = desired + 'px';
  if (top + desired > vh - 8 && rect.top > desired + 12) {
    SS.menu.classList.add('above');
    top = rect.top - 4;
  } else SS.menu.classList.remove('above');
  SS.menu.style.left = left + 'px';
  SS.menu.style.top = top + 'px';
  if (SS.menu.classList.contains('above')) SS.menu.style.transform = 'translateY(-100%)';
  else SS.menu.style.transform = '';
}
function ssOpen(box) {
  const menu = ssEnsureMenu();
  if (SS.current && SS.current !== box) SS.current.open = false;
  SS.current = box;
  box.open = true;
  box.active = 0;
  if (box.input) box.input.setAttribute('aria-expanded', 'true');
  ssRender(box);
  menu.hidden = false;
  ssPosition(box.control);
}
function ssRender(box) {
  const menu = ssEnsureMenu();
  const q = box.filtering ? box.input.value.trim() : '';
  let list = box.options.map((o, i) => ({...o, i, score:ssScore(o.search, q)}))
    .filter(o => o.score >= 0).sort((a,b) => b.score - a.score || a.i - b.i);
  if (!q) list = box.options.map((o,i) => ({...o,i,score:0}));
  box.visible = list;
  box.active = Math.max(0, Math.min(box.active || 0, list.length - 1));
  if (!list.length) {
    menu.innerHTML = '<div class="ss-empty">没有匹配项，可继续输入关键字</div>';
    return;
  }
  menu.innerHTML = list.map((o, i) => `<button type="button" class="ss-option${i===box.active?' active':''}" data-i="${i}">
    <span class="ss-option-text">${esc(o.text)}</span>
  </button>`).join('');
  menu.querySelectorAll('.ss-option').forEach(btn => {
    btn.onpointerdown = e => e.preventDefault();
    btn.onclick = () => ssChoose(box, Number(btn.dataset.i));
  });
  const active = menu.querySelector('.ss-option.active');
  if (active) active.scrollIntoView({block:'nearest'});
}
function ssChoose(box, index) {
  const item = box.visible[index];
  if (!item) return;
  box.filtering = false;
  if (box.kind === 'select') {
    box.native.value = item.value;
    box.input.value = item.text;
    ssCloseMenu();
    box.native.dispatchEvent(new Event('input', {bubbles:true}));
    box.native.dispatchEvent(new Event('change', {bubbles:true}));
  } else {
    box.input.value = item.value;
    ssCloseMenu();
    box.input.dispatchEvent(new Event('input', {bubbles:true}));
    box.input.dispatchEvent(new Event('change', {bubbles:true}));
  }
}
function ssSelectedText(sel) {
  const opt = sel.options[sel.selectedIndex];
  return opt ? opt.textContent : '';
}
function ssSyncSelect(box) {
  const sig = [...box.native.options].map(o => [o.value,o.textContent,o.selected,o.disabled].join('\u0001')).join('\u0002');
  if (sig !== box.sig) {
    box.sig = sig;
    box.options = [...box.native.options].map(o => ({value:o.value, text:o.textContent, search:o.textContent+' '+o.value}));
    if (document.activeElement !== box.input) box.input.value = ssSelectedText(box.native);
    if (SS.current === box && box.open) ssRender(box);
  } else if (document.activeElement !== box.input) {
    box.input.value = ssSelectedText(box.native);
  }
}
function ssWrapNative(el, kind) {
  const wasFocused = document.activeElement === el;
  const rect = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  const parentWidth = el.parentElement ? el.parentElement.clientWidth : 0;
  const wrap = document.createElement('span');
  wrap.className = 'ss-wrap' + (kind === 'combo' ? ' ss-combo' : '');
  wrap.style.width = Math.abs(rect.width - parentWidth) < 3 ? '100%' : Math.max(90, rect.width) + 'px';
  wrap.style.setProperty('--ss-h', Math.max(32, rect.height || parseFloat(cs.height) || 32) + 'px');
  const control = document.createElement('span');
  control.className = 'ss-control';
  const arrow = document.createElement('button');
  arrow.type = 'button'; arrow.tabIndex = -1; arrow.className = 'ss-arrow'; arrow.textContent = '⌄'; arrow.setAttribute('aria-label','展开选项');
  el.parentNode.insertBefore(wrap, el);
  wrap.appendChild(control);
  control.appendChild(el);
  control.appendChild(arrow);
  const box = {kind, native:el, input:null, control, wrap, arrow, options:[], visible:[], open:false, filtering:false, active:0, sig:''};
  el.__ssBox = box;
  if (kind === 'select') {
    el.classList.add('ss-native');
    el.tabIndex = -1;
    el.setAttribute('aria-hidden', 'true');
    const input = document.createElement('input');
    input.type = 'text'; input.className = 'ss-input'; input.autocomplete = 'off'; input.spellcheck = false;
    input.setAttribute('role','combobox'); input.setAttribute('aria-autocomplete','list'); input.setAttribute('aria-expanded','false');
    input.placeholder = '输入关键字筛选…';
    control.insertBefore(input, el);
    box.input = input;
    ssSyncSelect(box);
    const valueDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
    Object.defineProperty(el, 'value', {configurable:true, get(){return valueDesc.get.call(this);}, set(v){valueDesc.set.call(this,v);ssSyncSelect(box);}});
    const indexDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'selectedIndex');
    Object.defineProperty(el, 'selectedIndex', {configurable:true, get(){return indexDesc.get.call(this);}, set(v){indexDesc.set.call(this,v);ssSyncSelect(box);}});
    el.addEventListener('change', () => ssSyncSelect(box));
    el.addEventListener('invalid', () => { input.focus(); ssOpen(box); }, true);
    input.onfocus = () => { box.filtering = false; input.select(); ssOpen(box); };
  } else {
    el.classList.add('ss-combo-native');
    el.removeAttribute('list');
    el.autocomplete = 'off'; el.spellcheck = false;
    el.setAttribute('role','combobox'); el.setAttribute('aria-autocomplete','list'); el.setAttribute('aria-expanded','false');
    box.input = el;
    const dl = document.getElementById(el.__ssListId);
    box.options = dl ? [...dl.options].map(o => ({value:o.value, text:o.label || o.textContent || o.value, search:(o.label || o.textContent || o.value)+' '+o.value})) : [];
    el.onfocus = () => { box.filtering = false; ssOpen(box); };
    el.oninput = () => { box.filtering = true; if (box.open) ssRender(box); else ssOpen(box); };
  }
  box.arrow.onpointerdown = e => e.preventDefault();
  box.arrow.onclick = () => {
    box.filtering = false;
    if (box.kind === 'select') box.input.value = ssSelectedText(box.native);
    box.input.focus(); if (box.open) ssCloseMenu(); else ssOpen(box);
  };
  box.input.onkeydown = e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!box.open) return ssOpen(box);
      const n = box.visible.length;
      if (!n) return;
      box.active = (box.active + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
      ssRender(box);
    } else if (e.key === 'Enter') {
      if (box.open) { e.preventDefault(); ssChoose(box, box.active); }
    } else if (e.key === 'Escape') {
      if (box.open) {
        e.preventDefault(); e.stopPropagation(); ssCloseMenu();
        if (box.kind === 'select' && box.native.closest('.inline-edit')) box.native.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true}));
      }
    } else if (e.key === 'Tab') ssCloseMenu();
  };
  if (kind === 'select') box.input.oninput = () => { box.filtering = true; box.active = 0; if (!box.open) ssOpen(box); else ssRender(box); };
  box.input.onblur = () => {
    setTimeout(() => {
      if (box.open) return;
      if (box.kind === 'select') box.native.dispatchEvent(new FocusEvent('blur'));
    }, 120);
  };
  if (wasFocused) requestAnimationFrame(() => { box.input.focus(); if (kind === 'select') ssOpen(box); });
  return box;
}
function enhanceSearchables(root=document) {
  if (!root) return;
  if (root.nodeType === 1 && root.matches('select')) {
    if (!root.__ssBox) ssWrapNative(root, 'select'); else ssSyncSelect(root.__ssBox);
  }
  root.querySelectorAll?.('select').forEach(sel => {
    if (!sel.__ssBox) ssWrapNative(sel, 'select'); else ssSyncSelect(sel.__ssBox);
  });
  root.querySelectorAll?.('input[list]').forEach(inp => {
    if (inp.__ssBox) return;
    const id = inp.getAttribute('list');
    if (!id || !document.getElementById(id)) return;
    inp.__ssListId = id;
    ssWrapNative(inp, 'combo');
  });
}
document.addEventListener('pointerdown', e => {
  if (!SS.current) return;
  const box = SS.current;
  if (box.wrap.contains(e.target) || (SS.menu && SS.menu.contains(e.target))) return;
  ssCloseMenu();
}, true);
window.addEventListener('resize', () => { if (SS.current) ssPosition(SS.current.control); });
window.addEventListener('scroll', () => { if (SS.current) ssPosition(SS.current.control); }, true);
const ssObserver = new MutationObserver(muts => {
  muts.forEach(m => {
    m.addedNodes.forEach(n => { if (n.nodeType === 1) enhanceSearchables(n); });
    if (m.target && m.target.tagName === 'SELECT' && m.target.__ssBox) ssSyncSelect(m.target.__ssBox);
  });
});
ssObserver.observe(document.body, {childList:true, subtree:true});

function table(headers, rows, sortKey='', emptyText='暂无数据') {
  if (!rows.length) return `<div class="empty">${emptyText}</div>`;
  const th = headers.map(h => `<th data-k="${esc(h.k||'')}">${esc(h.t)}</th>`).join('');
  const tb = rows.map((r,i) => `<tr data-i="${i}">${r.map(c => {
    if (c == null) return '<td></td>';
    let s = String(c), attr = '';
    const m = s.match(/^<td([^>]*)>([\s\S]*)<\/td>$/);
    if (m) { attr = m[1]; s = m[2]; }
    return `<td${attr}>${s}</td>`;
  }).join('')}</tr>`).join('');
  return `<div class="table-wrap"><table><thead><tr>${th}</tr></thead><tbody>${tb}</tbody></table></div>`;
}
function bindSort(container, rows, renderFn) {
  container.querySelectorAll('th[data-k]').forEach(th => {
    th.onclick = () => {
      const k = th.dataset.k; if (!k) return;
      S.sort[k] = S.sort[k] === 'asc' ? 'desc' : 'asc';
      const dir = S.sort[k] === 'asc' ? 1 : -1;
      rows.sort((a,b) => {
        const x = a[k], y = b[k];
        if (typeof x === 'number' && typeof y === 'number') return (x-y)*dir;
        return String(x==null?'':x).localeCompare(String(y==null?'':y),'zh-CN')*dir;
      });
      renderFn();
    };
  });
}
const EXPORT_NAMES = {
  rooms:'房间与床位', space:'空间档案', assets:'房间台账', stays:'入住记录',
  persons:'人员档案', electric:'月度用电填报', water:'月度用水填报',
  repairs:'维修记录', bills:'水电费明细',
};

async function downloadCsv(kind, filename) {
  try {
    const res = await fetch(withShare('/api/export/' + kind), {headers: {'X-Token': S.token}});
    if (!res.ok) throw new Error('导出失败，请重新登录');
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (filename || EXPORT_NAMES[kind] || kind) + '.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast('已导出 ' + a.download, 'ok');
  } catch (e) { toast(e.message, 'err'); }
}

/* 导出 / 导入 / 批量调整 统一入口：凡有导出的数据，均可反向导入与批量调整 */
function dataOpsBar(kind, extra='') {
  return `<div class="ops-bar">
    <button class="btn sm" data-export="${kind}">↓ 导出 CSV</button>
    <button class="btn sm" data-import="${kind}">↑ 导入 CSV</button>
    <button class="btn sm" data-batch="${kind}">⚙ 批量调整</button>
    ${extra}
  </div>`;
}

function bindDataOps(el, reload, defaultMonth='') {
  el.querySelectorAll('[data-export]').forEach(b => {
    if (b.dataset.bound) return; b.dataset.bound = '1';
    b.onclick = () => downloadCsv(b.dataset.export);
  });
  el.querySelectorAll('[data-import]').forEach(b => {
    if (b.dataset.bound) return; b.dataset.bound = '1';
    b.onclick = () => importDialog(b.dataset.import, reload);
  });
  el.querySelectorAll('[data-batch]').forEach(b => {
    if (b.dataset.bound) return; b.dataset.bound = '1';
    b.onclick = () => batchDialog(b.dataset.batch, reload, defaultMonth);
  });
}

async function downloadTemplate(kind) {
  try {
    const res = await fetch(withShare('/api/import/template?kind=' + encodeURIComponent(kind)), {headers:{'X-Token':S.token}});
    if (!res.ok) throw new Error('模板下载失败');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(await res.blob());
    a.download = '导入模板_' + (EXPORT_NAMES[kind] || kind) + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast('已下载导入模板', 'ok');
  } catch (e) { toast(e.message, 'err'); }
}

async function fetchTree() {
  if (!S.cache.tree) S.cache.tree = await api('/api/space/tree');
  return S.cache.tree;
}
function invalidateTree() { S.cache.tree = null; }

function importDialog(kind, reload) {
  const name = EXPORT_NAMES[kind] || kind;
  modal('导入 CSV · ' + name, `
    <div class="notice info">先导出当前数据核对格式，或下载标准模板；可直接选择本地 CSV 文件（支持 UTF-8 / GBK），也可粘贴内容。按唯一键自动新增或更新，错误行会逐行提示。</div>
    <div class="btn-row">
      <button class="btn sm" id="btnTpl">↓ 下载导入模板</button>
      <button class="btn sm" id="btnCur">↓ 导出当前 ${esc(name)} 作为模板</button>
      <label class="btn sm file-btn">选择本地 CSV 文件<input id="csvFile" type="file" accept=".csv,.txt" hidden></label>
    </div>
    <div class="field"><label>CSV 内容（第一行为表头）</label>
      <textarea id="impText" style="min-height:180px;font-family:monospace;font-size:12px" placeholder="请粘贴 CSV 或选择文件"></textarea></div>
    <div id="impResult"></div>`,
    `<button class="btn" id="mCancel">取消</button><button class="btn primary" id="btnDoImport">开始导入</button>`, root => {
      root.querySelector('#btnTpl').onclick = () => downloadTemplate(kind);
      root.querySelector('#btnCur').onclick = () => downloadCsv(kind, name + '_当前数据');
      root.querySelector('#csvFile').onchange = async e => {
        const f = e.target.files[0]; if (!f) return;
        const buf = await f.arrayBuffer();
        let text = new TextDecoder('utf-8').decode(buf);
        if (text.includes('\ufffd')) text = new TextDecoder('gbk').decode(buf);
        root.querySelector('#impText').value = text.replace(/^\ufeff/, '');
        toast('已读取文件 ' + f.name, 'ok');
      };
      root.querySelector('#btnDoImport').onclick = async () => {
        const text = root.querySelector('#impText').value.trim();
        if (!text) return toast('请先选择文件或粘贴 CSV 内容', 'err');
        try {
          const r = await api('/api/import/csv', {method:'POST', body:{kind, text}});
          root.querySelector('#impResult').innerHTML = `<div class="notice ok" style="background:var(--ok-bg);color:var(--ok)">
            成功导入 <b>${r.count}</b> 条${r.errors && r.errors.length ? '；以下行未导入：<br>' + r.errors.map(esc).join('<br>') : ''}</div>`;
          toast('成功导入 ' + r.count + ' 条', 'ok');
          invalidateTree();
          if (reload) reload();
        } catch (e) { toast(e.message, 'err'); }
      };
    });
}

const BATCH_FIELDS = {
  rooms: [
    {k:'room_type', t:'房间类型', kind:'dict:D3'}, {k:'gender_limit', t:'居住属性', kind:'dict:D11'},
    {k:'bed_total', t:'人数上限（床位）', kind:'num'}, {k:'room_status', t:'房间状态', kind:'dict:D4'},
    {k:'water_available', t:'水可用', kind:'bool'}, {k:'power_available', t:'电可用', kind:'bool'},
    {k:'area_id', t:'所属厂区/区域', kind:'area'}, {k:'floor_id', t:'所属楼层', kind:'floor'},
    {k:'wifi_ssid', t:'无线名称'}, {k:'wifi_pwd', t:'无线密码'}, {k:'remark', t:'房间说明'},
  ],
  space: null,
  assets: [
    {k:'is_used', t:'是否配置使用', kind:'bool'}, {k:'asset_status', t:'台账物品状态', kind:'dict:D13'},
    {k:'qty', t:'数量', kind:'num'}, {k:'asset_category', t:'物品分类', kind:'dict:D12'},
    {k:'spec', t:'规格'}, {k:'unit', t:'单位'}, {k:'remark', t:'备注'},
  ],
  electric: [{k:'kwh', t:'本月用电量（kWh）', kind:'num'}, {k:'remark', t:'备注'}],
  water: [{k:'m3', t:'本月用水量（m³）', kind:'num'}, {k:'remark', t:'备注'}],
  repairs: [
    {k:'status', t:'维修状态', kind:'list', opts:['待处理','处理中','已完成','已关闭']},
    {k:'handler', t:'处理人'}, {k:'urgency', t:'紧急程度', kind:'dict:D10'},
    {k:'limit_hours', t:'处理时限（小时）', kind:'num'},
  ],
  bills: [{k:'bill_days', t:'计费天数', kind:'num'}],
  stays: [{k:'company', t:'劳务公司', kind:'dict:D1'}, {k:'remark', t:'备注'}],
  persons: [{k:'company', t:'劳务公司', kind:'dict:D1'}, {k:'person_tag', t:'人员编号', kind:'dict:D2'}, {k:'remark', t:'备注'}],
};

async function batchDialog(kind, reload, defaultMonth='') {
  if (kind === 'space') kind = 'rooms';
  const T = await fetchTree();
  const fields = BATCH_FIELDS[kind] || [];
  const getOpts = spec => {
    if (!spec) return null;
    if (spec.kind === 'dict:D3') return (S.dict.D3 || []).map(x => x.dict_value != null ? x.dict_value : x);
    if (spec.kind && spec.kind.startsWith('dict:')) {
      const vals = S.dict[spec.kind.slice(5)] || [];
      return vals.map(x => x.dict_value != null ? x.dict_value : x);
    }
    if (spec.kind === 'bool') return ['1','0'];
    if (spec.kind === 'area') return T.areas.map(a => ({v:String(a.area_id), t:a.area_name}));
    if (spec.kind === 'floor') return T.floors.map(f => ({v:String(f.floor_id), t:(T.areas.find(a=>a.area_id===f.area_id)||{}).area_name+' '+f.floor_name}));
    if (spec.kind === 'list') return spec.opts;
    return null;
  };
  const months = [...new Set([S.month, defaultMonth].filter(Boolean))];
  const needMonth = ['electric','water','bills'].includes(kind);
  modal('批量调整 · ' + (EXPORT_NAMES[kind] || kind), `
    <div class="notice info">先选范围（厂区 / 楼层 / 指定房号），再选要调整的字段与新值；数值字段支持「覆盖 / 增减 / 按比例」，一次提交自动保存并写审计日志。</div>
    <div class="field-row">
      <div class="field"><label>厂区/区域</label><select id="bkArea"><option value="">全部厂区</option>
        ${T.areas.map(a=>`<option value="${a.area_id}">${esc(a.area_name)}</option>`).join('')}</select></div>
      <div class="field"><label>楼层</label><select id="bkFloor"><option value="">全部楼层</option></select></div>
      <div class="field"><label>房号范围（可留空，多个用逗号）</label><input id="bkRooms" placeholder="如 101,102 或留空按上一条件"></div>
      ${needMonth ? `<div class="field"><label>账期</label><select id="bkMonth">${months.map(m=>`<option>${m}</option>`).join('')}</select></div>` : ''}
    </div>
    ${kind === 'assets' ? `<div class="field-row">
      <div class="field"><label>限定台账项（可留空=全部）</label><input id="bkAssetName" placeholder="如 电视机"></div>
      <div class="field"><label>限定分类（可留空=全部）</label><select id="bkAssetCat"><option value="">全部分类</option>
        ${(S.dict.D12||[]).map(x=>`<option>${esc(x.dict_value||x)}</option>`).join('')}</select></div>
    </div>` : ''}
    <div class="field-row">
      <div class="field"><label>调整字段</label><select id="bkField">${fields.map(f=>`<option value="${f.k}">${esc(f.t)}</option>`).join('')}</select></div>
      <div class="field" id="bkModeWrap"><label>调整方式</label><select id="bkMode">
        <option value="set">覆盖为新值</option><option value="delta">在现有值上增减</option><option value="percent">按现有值比例(%)</option></select></div>
      <div class="field"><label>新值</label><span id="bkValBox"></span></div>
    </div>
    <div class="notice" id="bkPreview" style="background:#f4f8fd;color:#1e4b82"></div>`,
    `<button class="btn" id="mCancel">取消</button><button class="btn primary" id="btnDoBatch">执行批量调整</button>`, root => {
      const $ = s => root.querySelector(s);
      const floorsOf = aid => T.floors.filter(f => !aid || f.area_id === Number(aid));
      const refreshFloors = () => {
        $('#bkFloor').innerHTML = '<option value="">全部楼层</option>' + floorsOf($('#bkArea').value)
          .map(f => `<option value="${f.floor_id}">${esc(f.floor_name)}</option>`).join('');
      };
      const renderVal = () => {
        const f = fields.find(x => x.k === $('#bkField').value) || {};
        const opts = getOpts(f);
        $('#bkValBox').innerHTML = opts
          ? `<select id="bkVal">${opts.map(o=>{
              const v = typeof o==='object'?o.v:o, t=typeof o==='object'?o.t:o;
              return `<option value="${esc(v)}">${esc(t)}</option>`;}).join('')}</select>`
          : `<input id="bkVal" type="${f.kind==='num'?'number':'text'}" step="any" placeholder="输入新值">`;
        const numeric = !!['num','bool'].includes(f.kind);
        $('#bkModeWrap').style.display = numeric && ['kwh','m3','bed_total','qty','bill_days'].includes(f.k) ? '' : 'none';
        if ($('#bkModeWrap').style.display === 'none') $('#bkMode').value = 'set';
        preview();
      };
      const selectedRooms = () => {
        const aid = $('#bkArea').value, fid = $('#bkFloor').value;
        const nos = $('#bkRooms').value.replace(/，/g,',').split(',').map(x=>x.trim()).filter(Boolean);
        return T.rooms.filter(r => (!aid || String(r.area_id)===aid) && (!fid || String(r.floor_id)===fid)
          && (!nos.length || nos.includes(r.room_no))).map(r => r.room_no);
      };
      const preview = () => {
        const rs = selectedRooms();
        $('#bkPreview').innerHTML = `已匹配 <b>${rs.length}</b> 间房${rs.length && rs.length<=12 ? '：' + esc(rs.join('、')) : ''}`;
      };
      $('#bkArea').onchange = () => { refreshFloors(); preview(); };
      $('#bkFloor').onchange = $('#bkRooms').oninput = preview;
      $('#bkField').onchange = renderVal;
      refreshFloors(); renderVal();
      $('#btnDoBatch').onclick = async () => {
        const rs = selectedRooms();
        if (!rs.length) return toast('范围内没有匹配房间', 'err');
        const val = $('#bkVal') ? $('#bkVal').value : '';
        if (val === '') return toast('请输入新值', 'err');
        const body = {kind, field:$('#bkField').value, value:val, mode:$('#bkMode').value,
          area_id:$('#bkArea').value, floor_id:$('#bkFloor').value, room_nos:rs};
        if (needMonth) body.bill_month = $('#bkMonth').value;
        if (kind === 'assets') { body.asset_name = $('#bkAssetName').value; body.asset_category = $('#bkAssetCat').value; }
        try {
          const r = await api('/api/batch/update', {method:'POST', body});
          root.innerHTML=''; toast(`已调整 ${r.count} 条`, 'ok'); invalidateTree(); if (reload) reload();
        } catch(e) { toast(e.message, 'err'); }
      };
    });
}

/* ---------- 主框架 ---------- */
function doLogout() {
  api('/api/auth/logout',{method:'POST'}).catch(()=>{});
  S.token=''; S.user=null; localStorage.removeItem('dorm_token');
  document.getElementById('loginView').hidden = false;
  document.getElementById('mainView').hidden = true;
}

function renderNav() {
  const nav = document.getElementById('navList');
  nav.innerHTML = NAV.map(g => {
    const items = g.items.filter(it => it[3]==='all' || can(it[3]));
    if (!items.length) return '';
    return `<div class="nav-group">${g.g}</div>` + items.map(it =>
      `<button class="nav-item ${S.page===it[0]?'active':''}" data-page="${it[0]}"><span class="ico">${it[1]}</span>${it[2]}</button>`).join('');
  }).join('');
  nav.querySelectorAll('.nav-item').forEach(b => b.onclick = () => navigate(b.dataset.page));
}

async function navigate(page, params={}) {
  S.page = page; S.params = params; S.sort = {};
  document.getElementById('sidebar').classList.remove('open');
  renderNav();
  await renderPage();
}

async function renderPage() {
  const name = (NAV.flatMap(g=>g.items).find(i=>i[0]===S.page)||['','','总览'])[2];
  document.getElementById('pageTitle').textContent = name;
  document.getElementById('pageSub').textContent = '数据本地存储 · ' + S.today + ' · ' + (S.roles[S.user.role]||'');
  document.getElementById('roleBadge').textContent = S.roles[S.user.role] || S.user.role;
  document.getElementById('sideUser').textContent = S.user.display_name;
  const c = document.getElementById('content');
  c.innerHTML = '<div class="empty">正在加载…</div>';
  try {
    const fn = PAGES[S.page] || PAGES.dashboard;
    await fn(c);
    enhanceSearchables(c);
  } catch (e) {
    c.innerHTML = `<div class="notice danger">加载失败：${esc(e.message)}</div>`;
    console.error(e);
    toast(e.message,'err');
  }
}

async function initApp() {
  const d = await api('/api/bootstrap');
  S.user=d.user; S.dict=d.dict; S.config=d.config; S.permissions=d.permissions;
  S.roles=d.roles; S.month=d.month; S.today=d.today; S.cache.dashboard=d.dashboard;
  document.getElementById('loginView').hidden = true;
  document.getElementById('mainView').hidden = false;
  renderNav();
  await renderPage();
}

/* ---------- 页面 ---------- */
const PAGES = {};

// 1. 总览看板
PAGES.dashboard = async (el) => {
  const d = await api('/api/dashboard'); S.cache.dashboard = d;
  const s = d.summary;
  const rate = s.occupancy_rate, target = s.target_rate;
  const gapHtml = s.target_gap > 0 ? `距 ${target}% 目标还差 <b>${s.target_gap}</b> 床位`
    : (s.target_gap < 0 ? `超出 ${target}% 目标 <b>${-s.target_gap}</b> 床位` : `已恰好达到 ${target}% 目标`);

  const sizeOf = (r) => {
    const t = r.room_type || '', b = r.bed_total;
    if (/\+/.test(t) || /大间.*小间/.test(t)) return 'sz-xl composite';
    if (b >= 14) return 'sz-xl';
    if (b >= 12) return 'sz-l';
    if (b >= 10) return 'sz-m';
    return 'sz-s';
  };
  const stateOf = (r) => {
    if (r.room_status === '维修中') return 'repair';
    if (r.room_status !== '正常' || !r.bed_total) return 'off';
    if (r.occupied === 0) return 'empty';
    if (r.available === 0) return 'full';
    return 'part';
  };
  const stateText = {empty:'空房', part:'部分空置', full:'满住', repair:'维修中', off:'停用/未配置'};

  const houseHtml = (r) => {
    const st = stateOf(r), size = sizeOf(r);
    const beds = Array.from({length: Math.min(r.bed_total, 20)}, (_, i) =>
      `<i class="bed-dot ${i < r.occupied ? 'taken' : ''}"></i>`).join('');
    const flags = [];
    if (r.room_status === '维修中') flags.push('维修');
    if (!r.water_available) flags.push('停水');
    if (!r.power_available) flags.push('停电');
    return `<div class="house ${size} st-${st}" data-room="${esc(r.room_no)}" data-st="${st}" title="${esc(r.room_no)} ${esc(r.room_type || '')}｜已住 ${r.occupied}/${r.bed_total}">
      ${flags.length ? `<div class="h-flags">${flags.map(f => `<span>${f}</span>`).join('')}</div>` : ''}
      <div class="roof"></div>
      <div class="house-body">
        <div class="h-head"><span class="h-no">${esc(r.room_no)}</span><span class="h-type">${esc(r.room_type || '未配置')}</span></div>
        <div class="beds-mini">${beds || '<span class="small muted" style="font-size:10px">未配置床位</span>'}</div>
        <div class="h-meta"><span>已住 <b>${r.occupied}/${r.bed_total}</b></span><span>空 <b>${r.available}</b></span></div>
        <div class="h-status">${stateText[st]}</div>
      </div></div>`;
  };
  const areaHtml = (d.by_area || []).map(a => {
    const rs = d.rooms.filter(r => (r.area_id || 0) === a.area_id);
    const floors = [...new Set(rs.map(r => r.floor_no || r.floor))].sort();
    const blocks = floors.map(f => {
      const frs = rs.filter(r => (r.floor_no || r.floor) === f);
      const beds = frs.reduce((n, r) => n + r.bed_total, 0), occ = frs.reduce((n, r) => n + r.occupied, 0);
      return `<div class="floor-block"><div class="floor-label"><b>${f} 楼</b>
        <span>${frs.length} 间 · ${beds} 床 · 已住 ${occ} · 可住 ${beds - occ}</span><i class="fl-line"></i></div>
        <div class="house-grid">${frs.map(houseHtml).join('')}</div></div>`;
    }).join('');
    return `<div class="area-block" data-area="${a.area_id || 0}"><div class="area-label">
      <span class="al-dot"></span><b>${esc(a.area_name || '未归档')}</b>
      <span>${a.rooms} 间 · ${a.beds} 床 · 已住 ${a.occupied} · 入住率 ${a.beds ? (a.occupied * 100 / a.beds).toFixed(1) : '0.0'}%</span><i class="fl-line"></i></div>
      ${blocks}</div>`;
  }).join('');

  const repairs = d.active_repairs.map(r => `<div class="stat-line">
      <div>${tag(r.overdue ? '超时' : '处理中')} <b>${esc(r.room_no)}</b> ${esc(r.category)} · ${esc(r.problem)}
      <div class="small muted">截止 ${esc(fmtDate(r.deadline))} · 状态 ${esc(r.status)} · ${esc(r.utility_status)}</div></div>
      <button class="btn sm" data-gorepair="${r.repair_id}">处理</button></div>`).join('') || '<div class="empty">当前无未结维修单</div>';

  el.innerHTML = `
    <div class="grid kpis" style="margin-bottom:16px">
      <div class="kpi blue"><div class="k-label">房间总数 / 在用房间</div><div class="k-val">${s.room_total} <span style="font-size:16px">/ ${s.room_in_use}</span></div><div class="k-sub">在用房间指已住人数 &gt; 0</div></div>
      <div class="kpi ok"><div class="k-label">入住率（目标 ${target}%）</div><div class="k-val">${rate}%</div><div class="k-sub">${gapHtml}</div></div>
      <div class="kpi"><div class="k-label">床位：已住 / 总床位</div><div class="k-val">${s.occupied} <span style="font-size:16px">/ ${s.bed_total}</span></div><div class="k-sub">可住床位 ${s.available} 张 · 目标占用 ${s.target_beds} 张</div></div>
      <div class="kpi ${s.repair_overdue?'danger':(s.repair_open?'warn':'ok')}"><div class="k-label">未结维修 / 超时</div><div class="k-val">${s.repair_open} <span style="font-size:16px">/ ${s.repair_overdue}</span></div><div class="k-sub">超时单已自动标红预警</div></div>
      <div class="kpi ${s.pending_reports?'warn':'ok'}"><div class="k-label">待审核月度用电</div><div class="k-val">${s.pending_reports}</div><div class="k-sub">宿舍人工填报 · 审核后入账</div></div>
    </div>

    <div class="board">
      <div class="board-head">
        <div class="bh-txt"><h3>房间状态总览</h3><div class="bh-sub">按楼层排列 · 屋型大小对应房间类型 · 床位格显示已住与空位 · 点击房间查看明细</div></div>
        <div class="board-tools">
          <select id="areaSel" class="board-search" style="width:auto"><option value="all">全部区域</option>
            ${(d.by_area||[]).map(a=>`<option value="${a.area_id||0}">${esc(a.area_name||'未归档')}</option>`).join('')}</select>
          <div class="seg" id="roomSeg">
            <button data-st="all" class="on">全部</button><button data-st="empty">空房</button>
            <button data-st="part">部分空置</button><button data-st="full">满住</button>
            <button data-st="repair">维修</button><button data-st="off">停用</button>
          </div>
          <input class="board-search" id="roomQ" placeholder="搜索房号">
        </div>
      </div>
      <div class="board-legend">
        <span><i class="lg-empty"></i>空房</span><span><i class="lg-part"></i>部分空置</span>
        <span><i class="lg-full"></i>满住</span><span><i class="lg-repair"></i>维修中</span>
        <span><i class="lg-off"></i>停用 / 未配置</span>
        <span style="margin-left:auto;color:#7b8da1">按区域 → 楼层分组 · 小屋宽度区分房间类型</span>
      </div>
      ${areaHtml}
      <div id="boardEmpty" class="board-empty" hidden>没有符合当前筛选条件的房间</div>
    </div>

    <div class="grid two-col">
      <div class="card"><h3>按楼层统计</h3>
        ${table([{t:'楼层',k:'floor'},{t:'房间数',k:'rooms'},{t:'床位数',k:'beds'},{t:'已住',k:'occupied'},{t:'可住',k:'available'},{t:'维修中房间',k:'repair_rooms'}],
          d.by_floor.map(f => [f.floor,f.rooms,f.beds,f.occupied,f.available,f.repair_rooms]))}
        <div class="btn-row" style="margin-top:12px">
          <button class="btn sm" data-go="stay_new">＋ 入住登记</button>
          <button class="btn sm" data-go="checkout">－ 退宿登记</button>
          <button class="btn sm" data-go="repairs">维修登记</button>
          <div class="spacer"></div>
          <button class="btn sm" data-export="rooms">↓ 导出房间台账</button>
          <button class="btn sm" data-import="rooms">↑ 导入房间</button>
          <button class="btn sm" data-batch="rooms">⚙ 批量调整</button>
        </div>
      </div>
      <div>
        <div class="card"><h3>未结维修与时限预警 <small>时限可在系统参数设置</small></h3>${repairs}</div>
        <div class="card"><h3>手机端使用方式</h3>
          <div class="notice info">手机与电脑连接同一公司内网/Wi-Fi，在手机浏览器打开本机显示的 <b>http://局域网IP:端口</b>；点击浏览器菜单选择「添加到主屏幕 / 安装应用」，即可全屏填报与查询。外网访问需另行配置内网穿透。</div>
          <div class="small muted">当前访问地址：<span class="mono">${esc(location.origin)}</span></div>
        </div>
      </div>
    </div>`;

  el.querySelectorAll('[data-go]').forEach(b => b.onclick = () => navigate(b.dataset.go));
  bindDataOps(el, () => renderPage());
  el.querySelectorAll('.house').forEach(c => c.onclick = () => showRoomDetail(c.dataset.room));
  el.querySelectorAll('[data-gorepair]').forEach(b => b.onclick = () => navigate('repairs'));
  let curSt = 'all';
  const apply = () => {
    const q = (el.querySelector('#roomQ').value || '').trim();
    const area = el.querySelector('#areaSel').value;
    let n = 0;
    el.querySelectorAll('.area-block').forEach(b => {
      const aOk = area === 'all' || b.dataset.area === area;
      let bn = 0;
      b.querySelectorAll('.house').forEach(c => {
        const show = aOk && (curSt === 'all' || c.dataset.st === curSt) && (!q || c.dataset.room.includes(q));
        c.classList.toggle('dim', !show);
        if (show) { n++; bn++; }
      });
      b.classList.toggle('area-hide', !bn);
    });
    el.querySelector('#boardEmpty').hidden = n > 0;
  };
  el.querySelector('#areaSel').onchange = apply;
  el.querySelectorAll('#roomSeg button').forEach(b => b.onclick = () => {
    el.querySelectorAll('#roomSeg button').forEach(x => x.classList.remove('on'));
    b.classList.add('on'); curSt = b.dataset.st; apply();
  });
  el.querySelector('#roomQ').oninput = apply;
};

async function showRoomDetail(roomNo) {
  const [rooms, beds] = await Promise.all([api('/api/rooms'), api('/api/beds?room_no='+encodeURIComponent(roomNo))]);
  const r = rooms.items.find(x => x.room_no===roomNo);
  const bedHtml = beds.items.map(b => `<span class="bed-chip ${b.bed_status==='空闲'?'':'busy'}">
      ${esc(b.bed_code)} · ${esc(b.bed_status)}${b.person_name?' / '+esc(b.person_name):''}</span>`).join('');
  modal('房间 ' + roomNo + ' 详情', `
    <div class="grid" style="grid-template-columns:1fr 1fr;gap:8px">
      <div class="stat-line"><span>房间类型</span><b>${esc(r.room_type)}</b></div>
      <div class="stat-line"><span>楼层</span><b>${r.floor} 楼</b></div>
      <div class="stat-line"><span>性别限制</span><b>${esc(r.gender_limit)}</b></div>
      <div class="stat-line"><span>房间状态</span>${tag(r.room_status)}</div>
      <div class="stat-line"><span>已住 / 床位</span><b>${r.occupied} / ${r.bed_total}</b></div>
      <div class="stat-line"><span>可住床位</span><b>${r.available}</b></div>
      <div class="stat-line"><span>水可用</span>${tag(r.water_available?'正常':'仅水不可用')}</div>
      <div class="stat-line"><span>电可用</span>${tag(r.power_available?'正常':'仅电不可用')}</div>
    </div>
    <div class="section-title">床位分布</div><div class="bed-picker">${bedHtml}</div>
    <div class="section-title">网络与备注</div>
    <div class="small muted">WiFi：${esc(r.wifi_ssid||'未填写')} ${r.wifi_pwd?' / 密码：'+esc(r.wifi_pwd):''}</div>
    <div class="small muted" style="margin-top:5px">${esc(r.remark||'')}</div>`,
    `<button class="btn" id="mCancel">关闭</button>${can('stay.write')?`<button class="btn primary" id="goStay">登记入住此房</button>`:''}`, root => {
      const b = root.querySelector('#goStay');
      if (b) b.onclick = () => { root.innerHTML=''; navigate('stay_new',{room_no:roomNo}); };
    });
}

// 2. 入住登记（表单 2）
PAGES.stay_new = async (el) => {
  const [rooms, beds, persons] = await Promise.all([api('/api/rooms'), api('/api/beds'), api('/api/persons')]);
  const availRooms = rooms.items.filter(r => r.room_status==='正常' && r.available>0 && r.water_available && r.power_available);
  const companyOpts = ['', ...(S.dict.D1||[])];
  el.innerHTML = `<div class="card">
    <div class="notice info">仅列出状态「正常」、水电可用且可住床位 &gt; 0 的房间；房间性别限制与床位占用由系统强校验。一人一条记录，不横向扩张。</div>
    <form id="stayForm">
      <div class="section-title">区块 A｜人员信息</div>
      <div class="field-row">
        <div class="field"><label>姓名（支持检索已有人员）<span style="color:#b91c1c">*</span></label>
          <input name="person_name" list="personList" placeholder="输入姓名检索或新建" required>
          <datalist id="personList">${persons.items.map(p=>`<option value="${esc(p.person_name)}" data-id="${p.person_id}">${esc(p.company)} ${esc(p.gender)}</option>`).join('')}</datalist>
          <div class="hint">选择已有人员后自动带出性别、劳务公司、编号</div></div>
        ${radioField('性别','gender',['男','女'],'男')}
        ${selectField('劳务公司','company',companyOpts,'','true')}
        ${radioField('人员编号','person_tag',['','回','汉亚'],'')}
        ${field('手机号','mobile','tel','','', 'placeholder="11位，选填"')}
        ${field('身份证号','id_card','text','','', 'placeholder="18位，选填，用于查重"')}
      </div>
      <div class="section-title">区块 B｜床位选择</div>
      <div class="field-row">
        ${selectField('房间号','room_no',[{v:'',t:'请选择房间'}].concat(availRooms.map(r=>({v:r.room_no,t:`${r.room_no}（${r.gender_limit}，可住 ${r.available}）`}))), S.params&&S.params.room_no||'', true)}
        <div class="field"><label>床位序号（仅显示空闲床位）<span style="color:#b91c1c">*</span></label>
          <div class="bed-picker" id="bedPicker"><span class="muted small">请先选择房间</span></div>
          <input type="hidden" name="bed_no" id="bedNoInput"></div>
        ${field('入住日期','check_in_date','date',S.today,true,'max="'+S.today+'"')}
      </div>
      <div class="field-row">${field('人员备注 / 请假说明','remark','text','','', 'placeholder="选填，最多200字"')}</div>
      <div class="form-actions"><button type="submit" class="btn primary">提交入住登记</button>
        <button type="button" class="btn" id="btnReset">重置</button></div>
    </form>
  </div>`;
  const form = el.querySelector('#stayForm');
  const bedPicker = el.querySelector('#bedPicker');
  function renderBeds(rn) {
    const list = beds.items.filter(b => b.room_no===rn && b.bed_status==='空闲');
    bedPicker.innerHTML = list.length ? list.map(b=>`<span class="bed-chip" data-bed="${b.bed_no}">${esc(b.bed_code)}</span>`).join('') : '<span class="muted small">该房暂无空闲床位</span>';
    el.querySelector('#bedNoInput').value = '';
    bedPicker.querySelectorAll('.bed-chip').forEach(ch => ch.onclick = () => {
      bedPicker.querySelectorAll('.bed-chip').forEach(x=>x.classList.remove('selected'));
      ch.classList.add('selected'); el.querySelector('#bedNoInput').value = ch.dataset.bed;
    });
  }
  form.room_no.onchange = () => renderBeds(form.room_no.value);
  if (form.room_no.value) renderBeds(form.room_no.value);
  form.person_name.onchange = () => {
    const p = persons.items.find(x => x.person_name === form.person_name.value.trim());
    if (p) {
      form.gender.value = p.gender;
      if (p.company) form.company.value = p.company;
      form.person_tag.value = p.person_tag || '';
      form.mobile.value = p.mobile || '';
      form.id_card.value = p.id_card || '';
      form.dataset.pid = p.person_id;
    }
  };
  el.querySelector('#btnReset').onclick = () => renderPage();
  form.onsubmit = e => {
    e.preventDefault();
    const d = formData(form);
    if (!d.bed_no) return toast('请选择空闲床位', 'err');
    if (d.person_name.length<2) return toast('姓名至少 2 个字', 'err');
    const pid = form.dataset.pid;
    confirmBox(`<b>入住登记二次确认</b><br><br>人员：${esc(d.person_name)}（${esc(d.gender)} / ${esc(d.company||'未填公司')}）<br>
      房间床位：${esc(d.room_no)} - ${esc(d.bed_no)}<br>入住日期：${esc(d.check_in_date)}<br><br>确认保存后将自动占用床位并刷新已住/可住统计。`,
      async () => {
        await api('/api/stay/save', {method:'POST', body:{...d, person_id: pid || null}});
        toast('入住登记成功', 'ok'); renderPage();
      }, '入住确认');
  };
};

// 3. 退宿登记（表单 3）
PAGES.checkout = async (el) => {
  const d = await api('/api/stays?status=在住');
  const opts = [{v:'',t:'请选择在住人员'}].concat(d.items.map(s=>({v:s.stay_id,t:`${s.person_name} · ${s.room_no}-${s.bed_no} · ${s.company||''}`})));
  el.innerHTML = `<div class="card"><form id="coForm">
    <div class="section-title">退宿登记</div>
    <div class="field-row">
      ${selectField('在住人员','stay_id',opts,'',true)}
      ${field('入住日期','check_in','text','','', 'readonly')}
      <div class="field"><label>房间 / 床位</label><input id="coRoom" readonly></div>
      ${field('退宿日期','check_out_date','date',S.today,true,'max="'+S.today+'"')}
      ${selectField('退宿原因','leave_reason',[{v:'',t:'请选择'}].concat(S.dict.D5||[]),'',true)}
      <div class="field"><label>已住天数</label><input id="coDays" readonly></div>
    </div>
    ${field('退宿备注','remark','textarea','','', 'placeholder="最多200字"')}
    <div class="form-actions"><button class="btn primary" type="submit">确认退宿</button></div>
  </form></div>`;
  const f = el.querySelector('#coForm');
  const calc = () => {
    const s = d.items.find(x=>String(x.stay_id)===String(f.stay_id.value));
    if (s) {
      f.check_in.value = s.check_in_date;
      f.coRoom.value = s.room_no + ' - ' + s.bed_no;
      const a = new Date(s.check_in_date), b = new Date(f.check_out_date.value);
      f.coDays.value = (b>=a ? Math.round((b-a)/86400000) : 0) + ' 天';
    }
  };
  f.stay_id.onchange = calc; f.check_out_date.onchange = calc;
  f.onsubmit = e => {
    e.preventDefault();
    const d2 = formData(f);
    if (!d2.stay_id) return toast('请选择在住人员','err');
    if (!d2.leave_reason) return toast('请选择退宿原因','err');
    confirmBox(`确认办理退宿？<br>人员：<b>${esc(f.stay_id.selectedOptions[0].text)}</b><br>退宿日期：${esc(d2.check_out_date)} · ${esc(d2.leave_reason)}<br>保存后自动释放床位。`,
      async () => {
        await api('/api/stay/checkout',{method:'POST', body:d2});
        toast('退宿登记成功，床位已释放','ok'); renderPage();
      });
  };
};

// 4. 调宿登记（表单 4）
PAGES.transfer = async (el) => {
  const [stays, rooms, beds] = await Promise.all([api('/api/stays?status=在住'), api('/api/rooms'), api('/api/beds')]);
  const availRooms = rooms.items.filter(r=>r.room_status==='正常' && r.available>0 && r.water_available && r.power_available);
  el.innerHTML = `<div class="card"><form id="trForm">
    <div class="section-title">调宿登记（保存时自动退旧宿＋迁入新宿，并留痕）</div>
    <div class="field-row">
      ${radioField('调宿类型','transfer_type',['个人','整间'],'个人')}
      ${field('调宿日期','transfer_date','date',S.today,true,'max="'+S.today+'"')}
      ${selectField('新房间号','to_room_no',[{v:'',t:'请选择房间'}].concat(availRooms.map(r=>({v:r.room_no,t:`${r.room_no}（${r.gender_limit}，可住 ${r.available}）`}))),'',true)}
      ${field('调宿原因','transfer_reason','text','','', 'placeholder="如：整改并房"')}
    </div>
    <div class="field"><label>选择原在住人员（可多选）<span style="color:#b91c1c">*</span></label>
      <input id="stayQ" class="stay-search" placeholder="输入姓名 / 房号 / 床位 / 公司模糊查找在住人员">
      <div id="stayPicker" style="max-height:190px;overflow:auto;border:1px solid var(--line);border-radius:8px;padding:8px">
        ${stays.items.map(s=>`<label class="stay-pick-item" data-search="${esc(s.person_name+' '+s.room_no+' '+s.bed_no+' '+(s.company||''))}" style="display:inline-block;margin:4px 10px 4px 0;font-size:12px">
          <input type="checkbox" class="stayChk" value="${s.stay_id}" data-room="${esc(s.room_no)}" data-bed="${esc(s.bed_no)}" data-name="${esc(s.person_name)}">
          ${esc(s.person_name)} · ${esc(s.room_no)}-${esc(s.bed_no)}${s.company?' · '+esc(s.company):''}</label>`).join('') || '<span class="muted">暂无在住人员</span>'}
      </div></div>
    <div class="field"><label>选择新床位（数量须与所选人数一致）<span style="color:#b91c1c">*</span></label>
      <div class="bed-picker" id="trBedPicker"><span class="muted small">请先选择新房间</span></div></div>
    ${field('备注','remark','textarea','','', 'placeholder="支持转外住等特殊情形"')}
    <div class="form-actions"><button class="btn primary" type="submit">保存调宿</button></div>
  </form></div>`;
  const f = el.querySelector('#trForm');
  const bedBox = el.querySelector('#trBedPicker');
  const stayQ = el.querySelector('#stayQ');
  const filterStays = () => {
    const q = ssNorm(stayQ.value);
    let shown = 0;
    el.querySelectorAll('.stay-pick-item').forEach(item => {
      const ok = !q || ssMatches(item.dataset.search || item.textContent, stayQ.value);
      item.hidden = !ok;
      if (ok) shown++;
    });
    let empty = el.querySelector('#stayPickEmpty');
    if (!shown && !empty) {
      empty = document.createElement('span'); empty.id = 'stayPickEmpty'; empty.className = 'muted';
      empty.textContent = '没有匹配的在住人员'; el.querySelector('#stayPicker').appendChild(empty);
    }
    if (empty) empty.hidden = shown > 0;
  };
  stayQ.oninput = filterStays;
  const selectedBeds = new Set();
  function renderBeds() {
    const free = beds.items.filter(b=>b.room_no===f.to_room_no.value && b.bed_status==='空闲');
    bedBox.innerHTML = free.length ? free.map(b=>`<span class="bed-chip ${selectedBeds.has(String(b.bed_no))?'selected':''}" data-bed="${b.bed_no}">${esc(b.bed_code)}</span>`).join('') : '<span class="muted small">该房暂无空闲床位</span>';
    bedBox.querySelectorAll('.bed-chip').forEach(ch=>ch.onclick=()=>{
      const v=ch.dataset.bed;
      if (selectedBeds.has(v)) selectedBeds.delete(v); else selectedBeds.add(v);
      ch.classList.toggle('selected');
    });
  }
  f.to_room_no.onchange = () => { selectedBeds.clear(); renderBeds(); };
  f.transfer_type.onchange = () => {
    const checks = [...el.querySelectorAll('.stayChk')];
    const first = checks.find(c=>c.checked);
    if (f.transfer_type.value==='整间' && first) {
      const rn = first.dataset.room;
      checks.forEach(c=>c.checked = c.dataset.room===rn);
    }
  };
  if (f.to_room_no.value) renderBeds();
  f.onsubmit = e => {
    e.preventDefault();
    const chosen = [...el.querySelectorAll('.stayChk:checked')];
    if (!chosen.length) return toast('请选择在住人员','err');
    if (chosen.length !== selectedBeds.size) return toast('新床位数量必须与所选人数一致','err');
    const body = formData(f);
    body.stay_ids = chosen.map(c=>Number(c.value));
    body.to_bed_nos = [...selectedBeds].map(Number);
    confirmBox(`确认调宿 ${chosen.length} 人至 ${esc(body.to_room_no)}（床位 ${body.to_bed_nos.join('、')}）？原入住记录自动结清并生成迁入记录。`,
      async () => { await api('/api/transfer',{method:'POST',body}); toast('调宿登记成功','ok'); renderPage(); });
  };
};

// 5. 在住人员列表
PAGES.stays = async (el) => {
  const [d, rooms] = await Promise.all([api('/api/stays?status=全部'), api('/api/rooms')]);
  let rows = d.items, status = '在住';
  function draw() {
    const data = rows.map(s => [
      esc(s.person_name), esc(s.gender||''), esc(s.company||''), esc(s.room_no),
      s.bed_no?esc(s.bed_no):'', esc(fmtDate(s.check_in_date)), esc(fmtDate(s.check_out_date)),
      tag(s.stay_status), esc(s.stay_type||''), esc(s.leave_reason||''),
      `<td class="ellipsis" title="${esc(s.remark||'')}">${esc(s.remark||'')}</td>`,
      `${can('stay.write')?`<button class="btn sm" data-se="${s.stay_id}">编辑</button> <button class="btn sm" data-sd="${s.stay_id}">删除</button>`:''}
       ${(!s.check_out_date && can('stay.write')) ? `<button class="btn sm" data-co="${s.stay_id}">退宿</button>` : ''}`,
    ]);
    el.innerHTML = `<div class="card"><h3>入住记录 <small>共 ${rows.length} 条</small></h3>
      <div class="btn-row">
        <select id="fStatus"><option value="在住" ${'在住'===status?'selected':''}>在住</option><option value="已退宿">已退宿</option><option value="全部">全部</option></select>
        <select id="fRoom"><option value="">全部房间</option>${rooms.items.map(r=>`<option value="${esc(r.room_no)}">${esc(r.room_no)}</option>`).join('')}</select>
        <input id="fQ" placeholder="姓名 / 公司检索" style="border:1px solid var(--line);border-radius:8px;padding:7px 10px">
        <button class="btn sm" id="btnSearch">查询</button>
        ${dataOpsBar('stays')}
      </div>
      ${table([{t:'姓名',k:'person_name'},{t:'性别',k:'gender'},{t:'劳务公司',k:'company'},{t:'房间',k:'room_no'},
               {t:'床位',k:'bed_no'},{t:'入住日期',k:'check_in_date'},{t:'退宿日期',k:'check_out_date'},
               {t:'状态',k:'stay_status'},{t:'入住类型',k:'stay_type'},{t:'退宿原因',k:'leave_reason'},
               {t:'备注',k:''},{t:'操作',k:''}], data, '', '没有符合条件的入住记录')}
    </div>`;
    bindSort(el, rows, draw);
    bindDataOps(el, () => renderPage());
    el.querySelectorAll('[data-co]').forEach(b=>b.onclick=()=>quickCheckout(Number(b.dataset.co)));
    el.querySelectorAll('[data-se]').forEach(b=>b.onclick=()=>stayEditForm(rows.find(x=>x.stay_id===Number(b.dataset.se)), rooms.items));
    el.querySelectorAll('[data-sd]').forEach(b=>b.onclick=()=>confirmBox('确认删除该入住记录？删除后床位与入住率将自动重算。', async ()=>{
      try { await api('/api/record/delete',{method:'POST',body:{kind:'stay',id:Number(b.dataset.sd)}}); toast('入住记录已删除','ok'); renderPage(); }
      catch(e){ toast(e.message,'err'); }
    }));
    el.querySelector('#btnSearch').onclick = async () => {
      const qs = new URLSearchParams({status: el.querySelector('#fStatus').value, room_no: el.querySelector('#fRoom').value, q: el.querySelector('#fQ').value});
      rows = (await api('/api/stays?'+qs)).items; draw();
    };
  }
  draw();
}
async function stayEditForm(s, rooms) {
  if (!s) return;
  const person = (await api('/api/persons?q='+encodeURIComponent(s.person_name))).items
    .find(x => x.person_id === s.person_id) || {};
  const room = rooms.find(r => r.room_no === s.room_no) || {};
  const bedOpts = Array.from({length: room.bed_total || 0}, (_, i) => i + 1);
  modal('编辑入住记录 #' + s.stay_id, `<form id="seF">
    <div class="section-title">人员信息（身份证可改查）</div>
    <div class="field-row">
      ${field('姓名','person_name','text',s.person_name,true)}
      ${radioField('性别','gender',['男','女'],s.gender||'男')}
      ${field('身份证号','id_card','text',person.id_card||'')}
      ${field('手机号','mobile','tel',person.mobile||'')}
      ${selectField('劳务公司','company',['',...(S.dict.D1||[])],s.company||'',false)}
    </div>
    <div class="section-title">入住信息</div>
    <div class="field-row">
      ${selectField('房间号','room_no',rooms.map(r=>({v:r.room_no,t:`${r.room_no}（${r.room_type}，可住 ${r.available}）`})),s.room_no,true)}
      ${selectField('床位序号','bed_no',bedOpts,s.bed_no,true)}
      ${field('入住日期','check_in_date','date',fmtDate(s.check_in_date),true)}
      ${field('退宿日期','check_out_date','date',fmtDate(s.check_out_date))}
    </div>${field('备注','remark','textarea',s.remark||'')}
  </form>`, `<button class="btn" id="mCancel">取消</button><button class="btn primary" id="okSe">保存</button>`, root=>{
    const f = root.querySelector('#seF');
    f.room_no.onchange = () => {
      const r = rooms.find(x=>x.room_no===f.room_no.value) || {};
      f.bed_no.innerHTML = Array.from({length:r.bed_total||0},(_,i)=>`<option value="${i+1}">${i+1}</option>`).join('');
    };
    root.querySelector('#okSe').onclick = async () => {
      try {
        await api('/api/stay/update',{method:'POST',body:{stay_id:s.stay_id, ...formData(f)}});
        root.innerHTML=''; toast('入住记录与身份证信息已保存','ok'); renderPage();
      } catch(e){ toast(e.message,'err'); }
    };
  });
}
async function quickCheckout(stayId) {
  modal('办理退宿', `<div class="field-row">
    ${field('退宿日期','check_out_date','date',S.today,true,'max="'+S.today+'"')}
    ${selectField('退宿原因','leave_reason',[{v:'',t:'请选择'}].concat(S.dict.D5||[]),'',true)}
    </div>${field('备注','remark','textarea')}`,
    `<button class="btn" id="mCancel">取消</button><button class="btn primary" id="okCo">确认退宿</button>`, root => {
      root.querySelector('#okCo').onclick = async () => {
        try {
          await api('/api/stay/checkout',{method:'POST', body:{stay_id:stayId, ...formData(root.querySelector('.modal-body'))}});
          root.innerHTML=''; toast('退宿成功','ok'); renderPage();
        } catch(e) { toast(e.message,'err'); }
      };
    });
}

/* ---------- 行内快速改参数（列表与台账通用） ---------- */
function startInlineEdit(span, T, reload) {
  if (span.querySelector('input,select')) return;
  const field = span.dataset.ie, kind = span.dataset.kind;
  const val = span.dataset.val != null ? span.dataset.val : span.textContent.trim();
  let opts = [];
  if (kind === 'select') {
    if (field === 'room_type') opts = T.room_types.filter(x => x.is_enable).map(x => x.dict_value);
    else if (field === 'gender_limit') opts = T.room_usages || [];
    else if (field === 'room_status') opts = S.dict.D4 || [];
    else if (field === 'area_id') opts = T.areas.map(a => ({v:a.area_id,t:a.area_name}));
    else if (field === 'floor_id') opts = T.floors.map(f => ({v:f.floor_id,t:(f.area_name||'未归档')+' '+(f.floor_name||'')}));
    else if (field === 'asset_status') opts = T.asset_statuses || [];
    else if (field === 'asset_category') opts = T.asset_categories || [];
    else if (field === 'is_used') opts = [{v:1,t:'使用'},{v:0,t:'不用'}];
    else if (span.dataset.opts) { try { opts = JSON.parse(span.dataset.opts); } catch(e) {} }
  }
  const inp = document.createElement(kind === 'select' ? 'select' : 'input');
  if (kind === 'select') inp.innerHTML = opts.map(o => {
    const v = typeof o === 'object' ? o.v : o, t = typeof o === 'object' ? o.t : o;
    return `<option value="${esc(v)}" ${String(v)===String(val)?'selected':''}>${esc(t)}</option>`;
  }).join('');
  else { inp.value = val; if (kind === 'number') { inp.type='number'; inp.min='0'; inp.max='999'; } inp.style.width='86px'; }
  span.innerHTML = ''; span.appendChild(inp);
  enhanceSearchables(span);
  const focusEl = inp.__ssBox ? inp.__ssBox.input : inp;
  focusEl.focus();
  if (inp.__ssBox) ssOpen(inp.__ssBox);
  let done = false;
  const save = async () => {
    if (done) return; done = true;
    const v = inp.value;
    if (String(v) === String(val)) { reload(); return; }
    try {
      if (span.dataset.api === 'asset') {
        const obj = JSON.parse(span.dataset.obj || '{}');
        obj[field] = v;
        await api('/api/asset/save', {method:'POST', body:obj});
      } else {
        await api('/api/room/field', {method:'POST', body:{room_no:span.dataset.room, field, value:v}});
      }
      toast('参数已保存', 'ok'); reload();
    } catch (e) { toast(e.message, 'err'); reload(); }
  };
  inp.onchange = save;
  inp.onblur = save;
  inp.onkeydown = e => { if (e.key === 'Enter') inp.blur(); if (e.key === 'Escape') { done = true; reload(); } };
}
function ieCell(room, field, text, kind='text', val) {
  return `<span class="inline-edit" data-ie="${esc(field)}" data-kind="${esc(kind)}" data-room="${esc(room.room_no)}"
    data-val="${esc(val != null ? val : room[field])}" title="点击直接修改">${esc(text)}</span>`;
}
function aieCell(a, field, text, kind='text', val) {
  return `<span class="inline-edit" data-ie="${esc(field)}" data-kind="${esc(kind)}" data-api="asset"
    data-obj="${esc(JSON.stringify(a))}" data-val="${esc(val != null ? val : a[field])}" title="点击直接修改">${esc(text)}</span>`;
}

/* ---------- 房间类型维护（标准间 / VIP 间等） ---------- */
function roomTypeMaintain(T, reload) {
  const used = {};
  T.rooms.forEach(r => used[r.room_type] = (used[r.room_type] || 0) + 1);
  const rows = T.room_types.map(x => [
    `<b>${esc(x.dict_value)}</b>`, x.sort_no,
    x.is_enable ? tag('启用') : tag('停用'),
    used[x.dict_value] || 0,
    `<button class="btn sm" data-rt="rename" data-v="${esc(x.dict_value)}">改名</button>
     <button class="btn sm" data-rt="toggle" data-v="${esc(x.dict_value)}" data-e="${x.is_enable}">${x.is_enable?'停用':'启用'}</button>
     <button class="btn sm" data-rt="sort" data-v="${esc(x.dict_value)}" data-s="${x.sort_no}">排序</button>
     ${x.dict_value!=='未配置' && can('space.write') ? `<button class="btn sm" data-rt="delete" data-v="${esc(x.dict_value)}">删除</button>` : ''}`,
  ]);
  modal('房间类型维护', `
    <div class="notice info">定义「标准间 / VIP 间 / N 人间」等房间类型。新增或改名后，房间档案与新增房间表单的下拉即时生效；已有房间使用的类型不允许删除。</div>
    <div class="btn-row"><input id="rtNew" placeholder="新类型名称，如 VIP 间" style="border:1px solid var(--line);border-radius:8px;padding:7px 10px">
      <button class="btn primary sm" id="rtAdd">＋ 新增类型</button></div>
    ${table([{t:'类型名称'},{t:'排序'},{t:'状态'},{t:'使用房间数'},{t:'操作'}], rows)}`,
    '<button class="btn" id="mCancel">关闭</button>', root => {
      const call = async (body) => {
        try { await api('/api/room_type/save',{method:'POST',body}); root.innerHTML=''; toast('已保存','ok'); reload(); }
        catch(e) { toast(e.message,'err'); }
      };
      root.querySelector('#rtAdd').onclick = () => {
        const v = root.querySelector('#rtNew').value.trim();
        if (!v) return toast('请输入类型名称','err');
        call({action:'add', value:v});
      };
      root.querySelectorAll('[data-rt]').forEach(b => b.onclick = () => {
        const act = b.dataset.rt, v = b.dataset.v;
        if (act === 'rename') {
          const nv = prompt('将「'+v+'」改名为：', v);
          if (nv && nv.trim() && nv.trim() !== v) call({action:'rename', old_value:v, value:nv.trim()});
        } else if (act === 'toggle') call({action:'toggle', value:v, is_enable:Number(!Number(b.dataset.e))});
        else if (act === 'sort') {
          const s = prompt('「'+v+'」的排序号（数字越小越靠前）：', b.dataset.s);
          if (s !== null && /^\d+$/.test(s.trim())) call({action:'sort', value:v, sort_no:Number(s.trim())});
        } else if (act === 'delete') confirmBox('确定删除房间类型「'+esc(v)+'」？', () => call({action:'delete', value:v}));
      });
    });
}

/* ---------- 房间台账（设施 / 物品 / 水电气） ---------- */
async function roomLedger(roomNo, T, backReload) {
  const d = await api('/api/room/assets?room_no=' + encodeURIComponent(roomNo));
  const r = T.rooms.find(x => x.room_no === roomNo) || {};
  const rows = d.items.map(a => [
    `<b>${esc(a.asset_name)}</b>`,
    aieCell(a, 'asset_category', a.asset_category || '其他', 'select'),
    aieCell(a, 'spec', a.spec || '—'),
    aieCell(a, 'qty', a.qty, 'number'),
    esc(a.unit || ''),
    aieCell(a, 'is_used', a.is_used ? '✔ 使用' : '○ 不用', 'select', a.is_used),
    aieCell(a, 'asset_status', a.asset_status, 'select'),
    esc(fmtDate(a.buy_date) || '—'),
    `<td class="ellipsis">${esc(a.remark || '')}</td>`,
    `${can('asset.write') ? `<button class="btn sm" data-ae="${a.asset_id}">编辑</button> <button class="btn sm" data-ad="${a.asset_id}">删除</button>` : ''}`,
  ]);
  const body = `
    <div class="ledger-top">
      <span><b>${esc(roomNo)}</b>　${esc(r.area_name||'未归档')} · ${esc(r.floor_name||'')} · ${esc(r.room_type||'')} · ${esc(r.gender_limit||'')}</span>
      <span class="muted small">已住 ${r.occupied||0}/${r.bed_total||0} · 台账 ${d.items.length} 项（启用 ${d.items.filter(x=>x.is_used).length} 项）</span>
    </div>
    <div class="notice info">水、电、燃气、网络等可作为台账项维护；「使用 / 不用」表示是否配置启用，「状态」可设为可用、停用、待维修、缺失。修改「水 / 电」状态会同步房间的水电可用标记。灰色虚线单元格可直接点击改参数。</div>
    ${table([{t:'台账项'},{t:'分类'},{t:'规格'},{t:'数量'},{t:'单位'},{t:'是否配置使用'},{t:'状态'},{t:'配置日期'},{t:'备注'},{t:'操作'}], rows, '', '该房间暂无台账项，可点击「按模板补齐」快速建立')}`;
  modal('房间台账 · ' + roomNo, body,
    `<button class="btn" id="mCancel">关闭</button>
     <button class="btn sm" id="lgTpl">按模板补齐</button>
     ${dataOpsBar('assets')}
     ${can('asset.write')?'<button class="btn primary sm" id="lgAdd">＋ 新增台账项</button>':''}`,
    root => {
      document.querySelector('#modalRoot .modal')?.classList.add('wide');
      const reload = () => roomLedger(roomNo, T, backReload);
      const call = async (fn) => { try { await fn(); reload(); } catch(e) { toast(e.message,'err'); } };
      root.querySelectorAll('[data-ie]').forEach(sp => sp.onclick = () => startInlineEdit(sp, {...T, ...d}, reload));
      root.querySelectorAll('[data-ae]').forEach(b => b.onclick = () => assetForm(roomNo, d.items.find(x=>x.asset_id===Number(b.dataset.ae)), d, T, reload));
      root.querySelectorAll('[data-ad]').forEach(b => b.onclick = () => confirmBox('确定删除该台账项？', () => call(() =>
        api('/api/asset/delete',{method:'POST',body:{asset_id:Number(b.dataset.ad)}})), '删除台账项'));
      bindDataOps(root, reload);
      const add = root.querySelector('#lgAdd');
      if (add) add.onclick = () => assetForm(roomNo, null, d, T, reload);
      root.querySelector('#lgTpl').onclick = () => call(async () => {
        const x = await api('/api/asset/template',{method:'POST',body:{room_no:roomNo}});
        toast('已补齐 '+x.count+' 项','ok');
      });
    });
}
function assetForm(roomNo, a, d, T, reload) {
  const o = a || {room_no:roomNo, asset_category:'家电', qty:1, unit:'台', is_used:1, asset_status:'可用'};
  modal(a?'编辑台账项':'新增台账项', `<form id="assetF"><div class="field-row">
    ${field('台账项名称','asset_name','text',o.asset_name||'',true,'maxlength="30"')}
    ${selectField('分类','asset_category',d.categories||T.asset_categories,o.asset_category,true)}
    ${field('规格 / 型号','spec','text',o.spec||'')}
    ${field('数量','qty','number',o.qty||1,true,'min="0" max="999"')}
    ${field('单位','unit','text',o.unit||'项')}
    ${selectField('配置使用','is_used',[{v:1,t:'使用'},{v:0,t:'不用'}],o.is_used?1:0,true)}
    ${selectField('状态','asset_status',d.statuses||T.asset_statuses,o.asset_status,true)}
    ${field('配置日期','buy_date','date',fmtDate(o.buy_date)||'')}
    </div>${field('备注','remark','textarea',o.remark||'')}</form>`,
    `<button class="btn" id="mCancel">取消</button><button class="btn primary" id="saveA">保存</button>`, root => {
      root.querySelector('#saveA').onclick = async () => {
        try {
          await api('/api/asset/save',{method:'POST',body:{...formData(root.querySelector('#assetF')), room_no:roomNo, asset_id:o.asset_id||null}});
          toast('台账已保存','ok'); reload();
        } catch(e) { toast(e.message,'err'); }
      };
    });
}

/* ---------- 区域 / 楼层档案表单 ---------- */
function areaForm(T, a, reload) {
  const o = a || {area_type:'工厂', sort_no:T.areas.length+1, is_enable:1};
  modal(a?'编辑区域档案':'新增区域', `<form id="areaF"><div class="field-row">
    ${field('区域名称（工厂/车间）','area_name','text',o.area_name||'',true,'maxlength="30"')}
    ${field('区域编码','area_code','text',o.area_code||'')}
    ${selectField('区域类型','area_type',['工厂','车间','园区','宿舍楼','其他'],o.area_type||'工厂',true)}
    ${field('负责人','manager','text',o.manager||'')}
    ${field('联系电话','phone','text',o.phone||'')}
    ${field('地址 / 位置','address','text',o.address||'')}
    ${field('排序号','sort_no','number',o.sort_no||1)}
    ${selectField('状态','is_enable',[{v:1,t:'启用'},{v:0,t:'停用'}],o.is_enable?1:0,true)}
    ${a?'':field('初始楼层（逗号分隔，自动建好）','floor_list','text','1,2,3')}
    </div>${field('备注','remark','textarea',o.remark||'')}</form>`,
    `<button class="btn" id="mCancel">取消</button><button class="btn primary" id="saveAr">保存</button>`, root => {
      root.querySelector('#saveAr').onclick = async () => {
        try { await api('/api/area/save',{method:'POST',body:{...formData(root.querySelector('#areaF')), area_id:o.area_id||null}});
          root.innerHTML=''; invalidateTree(); toast('区域已保存，可继续添加楼层与房间','ok'); reload(); } catch(e) { toast(e.message,'err'); }
      };
    });
}
function floorForm(T, areaId, f, reload) {
  const o = f || {area_id:areaId, floor_no:1, sort_no:1, is_enable:1};
  modal(f?'编辑楼层档案':'新增楼层', `<form id="floorF"><div class="field-row">
    ${selectField('所属区域','area_id',T.areas.map(a=>({v:a.area_id,t:a.area_name})),o.area_id,true)}
    ${field('楼层号（数字）','floor_no','number',o.floor_no||1,true,'min="1" max="99"')}
    ${field('楼层名称','floor_name','text',o.floor_name||'')}
    ${field('楼层负责人','manager','text',o.manager||'')}
    ${field('排序号','sort_no','number',o.sort_no||1)}
    ${selectField('状态','is_enable',[{v:1,t:'启用'},{v:0,t:'停用'}],o.is_enable?1:0,true)}
    </div>${field('备注','remark','textarea',o.remark||'')}</form>`,
    `<button class="btn" id="mCancel">取消</button><button class="btn primary" id="saveFl">保存</button>`, root => {
      root.querySelector('#saveFl').onclick = async () => {
        try { await api('/api/floor/save',{method:'POST',body:{...formData(root.querySelector('#floorF')), floor_id:o.floor_id||null}});
          root.innerHTML=''; toast('楼层已保存','ok'); reload(); } catch(e) { toast(e.message,'err'); }
      };
    });
}

// 6. 空间档案：区域 → 楼层 → 房间 → 房间台账（三级钻取）
PAGES.space = async (el) => {
  let T = await api('/api/space/tree');
  const nav = S.spaceNav || (S.spaceNav = {level:1, area_id:null, floor_id:null});
  const cw = can('space.write'), ca = can('asset.write'), cr = can('room.write');
  const area = () => T.areas.find(a => a.area_id === nav.area_id);
  const floor = () => T.floors.find(f => f.floor_id === nav.floor_id);
  const areaName = id => (T.areas.find(a => a.area_id === id) || {}).area_name || '未归档';
  const floorName = id => (T.floors.find(f => f.floor_id === id) || {}).floor_name || '未归档';
  const reload = async () => { T = await api('/api/space/tree'); draw(); };
  const rate = (o, d) => o ? (o * 100 / d).toFixed(1) + '%' : '0.0%';
  const sorted = list => {
    const k = Object.keys(S.sort)[0];
    if (!k) return list;
    const dir = S.sort[k] === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      const x = a[k], y = b[k];
      if (typeof x === 'number' && typeof y === 'number') return (x - y) * dir;
      return String(x == null ? '' : x).localeCompare(String(y == null ? '' : y), 'zh-CN') * dir;
    });
  };

  function areaTable() {
    const rows = sorted(T.areas).map(a => [
      `<button class="link-btn lv-link" data-act="enter-area" data-id="${a.area_id}"><b>${esc(a.area_name)}</b> ›</button>`,
      esc(a.area_code||'—'), esc(a.area_type||'—'), esc(a.manager||'—'), esc(a.phone||'—'),
      `<td class="ellipsis">${esc(a.address||'')}</td>`, a.floors, a.rooms,
      `${a.occupied}/${a.beds}`, rate(a.occupied, a.beds), a.asset_count,
      a.sort_no, a.is_enable ? tag('启用') : tag('停用'),
      `<td class="ellipsis">${esc(a.remark||'')}</td>`,
      `<button class="btn sm" data-act="enter-area" data-id="${a.area_id}">进入楼层</button>
       ${cw?`<button class="btn sm" data-act="edit-area" data-id="${a.area_id}">编辑</button>
            <button class="btn sm" data-act="del-area" data-id="${a.area_id}">删除</button>`:''}`,
    ]);
    return `<div class="lv-title">一级档案 · 区域（工厂 / 车间）<small>${T.areas.length} 个区域</small></div>` +
      table([{t:'区域名称',k:'area_name'},{t:'编码'},{t:'类型'},{t:'负责人'},{t:'电话'},{t:'地址'},
             {t:'楼层数'},{t:'房间数'},{t:'已住/床位'},{t:'入住率'},{t:'台账项'},{t:'排序'},{t:'状态'},{t:'备注'},{t:'操作',k:''}], rows, '', '暂无区域，请点击「＋ 新增区域」');
  }
  function floorTable() {
    const a = area() || {};
    const rows = sorted(T.floors.filter(f => f.area_id === nav.area_id)).map(f => [
      `<button class="link-btn lv-link" data-act="enter-floor" data-id="${f.floor_id}"><b>${esc(f.floor_name||f.floor_no+' 楼')}</b> ›</button>`,
      f.floor_no, esc(a.area_name||'—'), esc(f.manager||'—'), f.rooms,
      `${f.occupied}/${f.beds}`, rate(f.occupied, f.beds), f.asset_count, f.sort_no,
      f.is_enable ? tag('启用') : tag('停用'), `<td class="ellipsis">${esc(f.remark||'')}</td>`,
      `<button class="btn sm" data-act="enter-floor" data-id="${f.floor_id}">进入房间</button>
       ${cw?`<button class="btn sm" data-act="edit-floor" data-id="${f.floor_id}">编辑</button>
            <button class="btn sm" data-act="del-floor" data-id="${f.floor_id}">删除</button>`:''}`,
    ]);
    return `<div class="lv-title">二级档案 · ${esc(a.area_name||'')}的楼层<small>${rows.length} 个楼层</small></div>` +
      table([{t:'楼层',k:'floor_no'},{t:'楼层号'},{t:'所属区域'},{t:'负责人'},{t:'房间数'},{t:'已住/床位'},
             {t:'入住率'},{t:'台账项'},{t:'排序'},{t:'状态'},{t:'备注'},{t:'操作',k:''}], rows, '', '该区域暂无楼层');
  }
  function roomTable() {
    const a = area() || {}, f = floor() || {};
    const rs = sorted(T.rooms.filter(r => r.floor_id === nav.floor_id));
    const rows = rs.map(r => [
      `<button class="link-btn lv-link" data-act="ledger" data-id="${esc(r.room_no)}"><b>${esc(r.room_no)}</b></button>`,
      ieCell(r, 'room_type', r.room_type || '未配置', 'select'),
      ieCell(r, 'gender_limit', r.gender_limit || '不限', 'select'),
      ieCell(r, 'bed_total', r.bed_total, 'number'),
      r.occupied, r.available, rate(r.occupied, r.bed_total),
      ieCell(r, 'room_status', r.room_status, 'select'),
      `${r.water_available?'水✓':'水✗'} ${r.power_available?'电✓':'电✗'}`,
      `<span class="chip">${r.asset_used}/${r.asset_count} 项</span>`,
      ieCell(r, 'area_id', areaName(r.area_id), 'select', r.area_id),
      ieCell(r, 'floor_id', floorName(r.floor_id), 'select', r.floor_id),
      ieCell(r, 'wifi_ssid', r.wifi_ssid || '—'),
      `${cr?`<button class="btn sm" data-act="edit-room" data-id="${esc(r.room_no)}">编辑</button>
             <button class="btn sm" data-act="del-room" data-id="${esc(r.room_no)}">删除</button>`:''}`,
    ]);
    return `<div class="lv-title">三级档案 · ${esc(a.area_name||'')} / ${esc(f.floor_name||'')} 的房间<small>${rs.length} 间 · 点击虚线单元格可直接改参数</small></div>` +
      table([{t:'房间号',k:'room_no'},{t:'房间类型'},{t:'居住属性'},{t:'人数上限'},{t:'已住'},{t:'可住'},
             {t:'入住率'},{t:'房间状态'},{t:'水电'},{t:'台账项'},{t:'所属区域'},{t:'所属楼层'},
             {t:'无线名称'},{t:'操作',k:''}], rows, '', '该楼层暂无房间');
  }
  function toolHtml() {
    if (nav.level === 1) return `${cw?'<button class="btn primary sm" data-act="add-area">＋ 新增厂区/区域</button>':''}
      ${can('space.write')?'<button class="btn sm" data-act="types">房间类型维护</button>':''}
      ${dataOpsBar('space')}
      <button class="btn sm" data-import="assets">↑ 导入房间台账</button>`;
    if (nav.level === 2) return `${cw?'<button class="btn primary sm" data-act="add-floor">＋ 新增楼层</button>':''}
      <button class="btn sm" data-act="types">房间类型维护</button>
      ${dataOpsBar('space')}
      <button class="btn sm" data-import="assets">↑ 导入房间台账</button>`;
    return `${cr?'<button class="btn primary sm" data-act="add-room">＋ 新增房间</button>':''}
      ${ca?'<button class="btn sm" data-act="ledger-first">房间台账速查</button>':''}
      <button class="btn sm" data-act="types">房间类型维护</button>
      ${dataOpsBar('rooms')}
      <button class="btn sm" data-import="assets">↑ 导入房间台账</button>
      <button class="btn sm" data-batch="assets">⚙ 批量调整台账</button>`;
  }
  function draw() {
    if (nav.level >= 2 && !area()) nav.level = 1;
    if (nav.level >= 3 && !floor()) nav.level = 2;
    const a = area(), f = floor();
    el.innerHTML = `<div class="card space-card">
      <h3>空间档案 <small>区域 → 楼层 → 房间 → 房间台账；逐级点进去做完整修改，也可直接点虚线单元格改单个参数</small></h3>
      <div class="lv-bar">
        <div class="lv-crumb">
          <button class="link-btn" data-act="crumb" data-lv="1">全部区域</button>
          ${a?`<span class="lv-sep">›</span><button class="link-btn" data-act="crumb" data-lv="2">${esc(a.area_name)}</button>`:''}
          ${f?`<span class="lv-sep">›</span><button class="link-btn" data-act="crumb" data-lv="3">${esc(f.floor_name||f.floor_no+' 楼')}</button>`:''}
        </div>
        <div class="lv-steps"><span class="${nav.level===1?'on':''}">① 区域</span><span class="${nav.level===2?'on':''}">② 楼层</span><span class="${nav.level===3?'on':''}">③ 房间</span></div>
      </div>
      <div class="btn-row">${toolHtml()}<span class="spacer"></span><span class="small muted">共 ${T.areas.length} 区域 / ${T.floors.length} 楼层 / ${T.rooms.length} 房间</span></div>
      <div id="spaceBody">${nav.level===1?areaTable():nav.level===2?floorTable():roomTable()}</div>
    </div>`;
    const body = el.querySelector('#spaceBody');
    const tb = body.querySelector('table');
    if (tb) {
      const objs = nav.level===1 ? T.areas : nav.level===2 ? T.floors.filter(x=>x.area_id===nav.area_id) : T.rooms.filter(x=>x.floor_id===nav.floor_id);
      bindSort(body, objs, draw);
    }
    el.querySelectorAll('[data-ie]').forEach(sp => sp.onclick = () => startInlineEdit(sp, T, reload));
  }

  bindDataOps(el, reload);
  el.onclick = async (ev) => {
    const ie = ev.target.closest('[data-ie]');
    if (ie) return; // 由各自 onclik 处理
    const b = ev.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act, id = b.dataset.id;
    const call = async (fn, msg) => { try { await fn(); if (msg) toast(msg,'ok'); await reload(); } catch(e) { toast(e.message,'err'); } };
    if (act === 'crumb') { nav.level = Number(b.dataset.lv); draw(); }
    else if (act === 'enter-area') { nav.area_id = Number(id); nav.floor_id = null; nav.level = 2; draw(); }
    else if (act === 'enter-floor') { nav.floor_id = Number(id); nav.level = 3; draw(); }
    else if (act === 'add-area') areaForm(T, null, reload);
    else if (act === 'edit-area') areaForm(T, T.areas.find(x=>x.area_id===Number(id)), reload);
    else if (act === 'del-area') confirmBox('确定删除该区域？区域下存在房间时不可删除。', () => call(() =>
      api('/api/area/delete',{method:'POST',body:{area_id:Number(id)}}), '区域已删除'), '删除区域');
    else if (act === 'add-floor') floorForm(T, nav.area_id, null, reload);
    else if (act === 'edit-floor') floorForm(T, nav.area_id, T.floors.find(x=>x.floor_id===Number(id)), reload);
    else if (act === 'del-floor') confirmBox('确定删除该楼层？楼层下存在房间时不可删除。', () => call(() =>
      api('/api/floor/delete',{method:'POST',body:{floor_id:Number(id)}}), '楼层已删除'), '删除楼层');
    else if (act === 'add-room') roomForm(null, T, {area_id:nav.area_id, floor_id:nav.floor_id}, reload);
    else if (act === 'edit-room') roomForm(T.rooms.find(x=>x.room_no===id), T, null, reload);
    else if (act === 'del-room') confirmBox('确定删除房间 <b>'+esc(id)+'</b>？存在入住历史记录的房间不可删除，请改用「停用」。', () => call(() =>
      api('/api/room/delete',{method:'POST',body:{room_no:id}}), '房间已删除'), '删除房间');
    else if (act === 'ledger') roomLedger(id, T, reload);
    else if (act === 'ledger-first') {
      const rs = T.rooms.filter(r=>r.floor_id===nav.floor_id);
      if (rs.length) roomLedger(rs[0].room_no, T, reload);
    }
    else if (act === 'types') roomTypeMaintain(T, reload);
    else if (act === 'export-space' || act === 'export-assets') downloadCsv(act==='export-space'?'space':'assets');
  };
  draw();
};

// 7. 房间与床位（表单 1）
PAGES.rooms = async (el) => {
  const [rd, bd, T] = await Promise.all([api('/api/rooms'), api('/api/beds'), api('/api/space/tree')]);
  let rows = rd.items;
  const areaName = id => (T.areas.find(a=>a.area_id===id)||{}).area_name || '未归档';
  const floorName = id => (T.floors.find(f=>f.floor_id===id)||{}).floor_name || '—';
  const reload = () => renderPage();
  function draw() {
    const data = rows.map(r => [
      `<b>${esc(r.room_no)}</b>`,
      ieCell(r,'area_id',areaName(r.area_id),'select',r.area_id),
      ieCell(r,'floor_id',floorName(r.floor_id),'select',r.floor_id),
      ieCell(r,'room_type',r.room_type||'未配置','select'),
      ieCell(r,'bed_total',r.bed_total,'number'),
      ieCell(r,'gender_limit',r.gender_limit||'不限','select'),
      r.occupied, r.available,
      r.water_available && r.power_available ? tag(r.room_status) : '<span class="tag danger">水/电不可用</span>',
      `${r.water_available?'水✓':'水✗'} ${r.power_available?'电✓':'电✗'}`,
      ieCell(r,'wifi_ssid',r.wifi_ssid||'—'), `<td class="ellipsis">${esc(r.remark||'')}</td>`,
      `<button class="btn sm" data-beds="${esc(r.room_no)}">床位</button>
       ${can('room.write')?`<button class="btn sm" data-edit="${esc(r.room_no)}">编辑</button>
         <button class="btn sm" data-delroom="${esc(r.room_no)}">删除</button>`:''}
       <button class="btn sm" data-ledger="${esc(r.room_no)}">台账</button>`,
    ]);
    el.innerHTML = `<div class="card"><h3>房间台账 <small>${rows.length} 间 · 已住/可住由系统自动统计 · 虚线单元格可点击直接改参数</small></h3>
      <div class="btn-row"><input id="rQ" placeholder="房号检索" style="border:1px solid var(--line);border-radius:8px;padding:7px 10px">
        <select id="rArea" style="border:1px solid var(--line);border-radius:8px;padding:7px 10px"><option value="">全部区域</option>
          ${T.areas.map(a=>`<option value="${a.area_id}">${esc(a.area_name)}</option>`).join('')}</select>
        <button class="btn sm" id="btnRF">查询</button>
        ${can('room.write')?'<button class="btn primary sm" id="btnNewRoom">＋ 新增房间</button>':''}
        <button class="btn sm" id="btnTypes">房间类型维护</button>
        ${dataOpsBar('rooms')}
        <button class="btn sm" data-import="space">↑ 导入空间档案</button>
        <button class="btn sm" data-import="assets">↑ 导入房间台账</button>
        <button class="btn sm" data-batch="assets">⚙ 批量调整台账</button></div>
      ${table([{t:'房间号',k:'room_no'},{t:'所属区域'},{t:'所属楼层'},{t:'房间类型',k:'room_type'},
               {t:'人数上限',k:'bed_total'},{t:'居住属性',k:'gender_limit'},{t:'已住',k:'occupied'},{t:'可住',k:'available'},
               {t:'房间状态',k:'room_status'},{t:'水电'},{t:'无线名称',k:'wifi_ssid'},{t:'说明',k:''},{t:'操作',k:''}], data)}
    </div>`;
    bindSort(el, rows, draw);
    bindDataOps(el, reload);
    el.querySelectorAll('[data-ie]').forEach(sp=>sp.onclick=()=>startInlineEdit(sp,T,reload));
    el.querySelector('#btnRF').onclick = () => {
      const q=el.querySelector('#rQ').value.trim(), a=el.querySelector('#rArea').value;
      rows=rd.items.filter(r=>(!q||r.room_no.includes(q)) && (!a||String(r.area_id)===a)); draw();
    };
    el.querySelector('#rArea').onchange = () => el.querySelector('#btnRF').click();
    el.querySelectorAll('[data-beds]').forEach(b=>b.onclick=()=>showRoomDetail(b.dataset.beds));
    el.querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>roomForm(rd.items.find(r=>r.room_no===b.dataset.edit),T));
    el.querySelectorAll('[data-ledger]').forEach(b=>b.onclick=()=>roomLedger(b.dataset.ledger,T,reload));
    el.querySelectorAll('[data-delroom]').forEach(b=>b.onclick=()=>confirmBox(
      '确定删除房间 <b>'+esc(b.dataset.delroom)+'</b>？存在入住历史记录的房间不可删除，请改用「停用」。',
      async()=>{ try{ await api('/api/room/delete',{method:'POST',body:{room_no:b.dataset.delroom}}); toast('房间已删除','ok'); renderPage(); }
        catch(e){ toast(e.message,'err'); } }, '删除房间'));
    const nr = el.querySelector('#btnNewRoom');
    if (nr) nr.onclick = () => roomForm(null, T);
    el.querySelector('#btnTypes').onclick = () => roomTypeMaintain(T, reload);
  }
  draw();
}
async function roomForm(r, tree, preset, onSaved) {
  const T = tree || await api('/api/space/tree');
  const def = r || Object.assign({room_no:'', bed_total:4, room_type:'标准间', gender_limit:'不限', room_status:'正常'}, preset||{});
  const done = () => { if (onSaved) onSaved(); else renderPage(); };
  const areaOpts = [{v:'',t:'请选择区域'}].concat(T.areas.map(a=>({v:a.area_id,t:a.area_name})));
  const floorOpts = [{v:'',t:'请选择楼层'}].concat(T.floors.map(f=>({v:f.floor_id,t:(T.areas.find(a=>a.area_id===f.area_id)||{}).area_name+' · '+f.floor_name})));
  modal(r?'编辑房间 '+r.room_no:'新增房间', `<form id="roomF">
    <div class="section-title">区块 A｜空间归属与房间基本信息</div>
    <div class="field-row">
      ${field('房间号（3位数字）','room_no','text',def.room_no,true, r?'readonly':'maxlength="4"')}
      ${selectField('所属区域','area_id',areaOpts,def.area_id||'')}
      ${selectField('所属楼层','floor_id',floorOpts,def.floor_id||'')}
      ${selectField('房间类型','room_type',T.room_types.filter(x=>x.is_enable).map(x=>x.dict_value),def.room_type,true)}
      ${field('床位数（人数上限 1–20）','bed_total','number',def.bed_total,true,'min="1" max="20"')}
      ${radioField('居住属性','gender_limit',T.room_usages.length?T.room_usages:['男','女','夫妻房','不限'],def.gender_limit)}
      ${radioField('房间状态','room_status',['正常','锁房','停用'],def.room_status==='维修中'?'正常':def.room_status)}
    </div>
    <div class="section-title">区块 B｜网络与备注</div>
    <div class="field-row">${field('无线名称','wifi_ssid','text',def.wifi_ssid||'')}
      ${field('无线密码','wifi_pwd','text',def.wifi_pwd||'')}</div>
    ${field('房间说明','remark','textarea',def.remark||'')}
  </form>`,
  `<button class="btn" id="mCancel">取消</button><button class="btn primary" id="saveRoom">保存</button>`, root => {
    const f = root.querySelector('#roomF');
    f.area_id.onchange = () => {
      const aid = Number(f.area_id.value);
      f.floor_id.innerHTML = floorOpts.filter(o=>o.v===''||T.floors.find(x=>x.floor_id===o.v && x.area_id===aid))
        .map(o=>`<option value="${esc(o.v)}">${esc(o.t)}</option>`).join('');
    };
    root.querySelector('#saveRoom').onclick = async () => {
      try {
        await api('/api/room/save',{method:'POST', body:formData(f)});
        root.innerHTML=''; toast('房间已保存并同步床位与台账','ok'); done();
      } catch(e) { toast(e.message,'err'); }
    };
  });
}

// 7. 人员档案
PAGES.persons = async (el) => {
  const d = await api('/api/persons');
  let rows = d.items;
  function draw() {
    const data = rows.map(p => [
      esc(p.person_name), esc(p.gender), esc(p.company||''), esc(p.person_tag||''),
      esc(p.mobile||''), hasRole('admin')?esc(maskId(p.id_card)):esc(maskId(p.id_card)),
      tag(p.person_status), `<td class="ellipsis">${esc(p.remark||'')}</td>`,
      `<button class="btn sm" data-trace="${p.person_id}">轨迹</button>
       ${can('person.write')?`<button class="btn sm" data-pe="${p.person_id}">编辑</button> <button class="btn sm" data-pd="${p.person_id}">删除</button>`:''}`,
    ]);
    el.innerHTML = `<div class="card"><h3>人员档案 <small>身份证号列表默认脱敏</small></h3>
      <div class="btn-row"><input id="pQ" placeholder="姓名/公司/手机号" style="border:1px solid var(--line);border-radius:8px;padding:7px 10px">
        <button class="btn sm" id="btnPF">查询</button>
        ${can('person.write')?'<button class="btn primary sm" id="btnNewPerson">＋ 新建档案</button>':''}
        ${dataOpsBar('persons')}</div>
      ${table([{t:'姓名',k:'person_name'},{t:'性别',k:'gender'},{t:'劳务公司',k:'company'},{t:'编号',k:'person_tag'},
               {t:'手机号',k:'mobile'},{t:'身份证号'},{t:'人员状态',k:'person_status'},{t:'备注',k:''},{t:'操作',k:''}], data)}
    </div>`;
    bindSort(el, rows, draw);
    bindDataOps(el, () => renderPage());
    el.querySelector('#btnPF').onclick = async () => {
      rows = (await api('/api/persons?q=' + encodeURIComponent(el.querySelector('#pQ').value))).items;
      draw();
    };
    el.querySelectorAll('[data-trace]').forEach(b=>b.onclick=()=>showTrace(b.dataset.trace));
    el.querySelectorAll('[data-pe]').forEach(b=>b.onclick=()=>personForm(rows.find(x=>x.person_id===Number(b.dataset.pe))));
    el.querySelectorAll('[data-pd]').forEach(b=>b.onclick=()=>confirmBox('确认删除该人员档案？存在入住记录的人员不可删除。', async ()=>{
      try { await api('/api/record/delete',{method:'POST',body:{kind:'person',id:Number(b.dataset.pd)}}); toast('档案已删除','ok'); renderPage(); }
      catch(e){ toast(e.message,'err'); }
    }));
    const np = el.querySelector('#btnNewPerson'); if (np) np.onclick = () => personForm(null);
  }
  draw();
}
function personForm(p) {
  const d = p || {};
  modal(p?'编辑人员档案':'新建人员档案', `<form id="personF">
    <div class="field-row">
      ${field('姓名','person_name','text',d.person_name||'',true)}
      ${radioField('性别','gender',['男','女'],d.gender||'男')}
      ${selectField('劳务公司','company',['',...S.dict.D1],d.company||'',true)}
      ${radioField('人员编号','person_tag',['','回','汉亚'],d.person_tag||'')}
      ${field('手机号','mobile','tel',d.mobile||'')}
      ${field('身份证号','id_card','text',d.id_card||'')}
    </div>${field('备注','remark','textarea',d.remark||'')}
  </form>`, `<button class="btn" id="mCancel">取消</button><button class="btn primary" id="saveP">保存</button>`, root => {
    root.querySelector('#saveP').onclick = async () => {
      try {
        await api('/api/person/save',{method:'POST', body:{...formData(root.querySelector('#personF')), person_id: p?p.person_id:null}});
        root.innerHTML=''; toast('人员档案已保存','ok'); renderPage();
      } catch(e) { toast(e.message,'err'); }
    };
  });
}
async function showTrace(pid) {
  const d = await api('/api/person/trace?person_id='+pid);
  modal('人员入住轨迹', `<div class="stat-line"><b>时间轴</b><span class="muted small">${d.items.length} 条记录</span></div>` +
    (d.items.map(s=>`<div class="stat-line"><span>${esc(fmtDate(s.check_in_date))} → ${esc(fmtDate(s.check_out_date)||'在住')}　<b>${esc(s.room_no)}-${esc(s.bed_no||'')}</b>　${esc(s.stay_type)}</span>${tag(s.stay_status)}</div>`).join('') || '<div class="empty">暂无记录</div>'));
}

// 8. 水电填报与审核中心（下发账期 → 用电/用水填报 → 审核 → 导入结算 → 确认账单）
PAGES.electric = async (el) => {
  const [er, wr, bills, tree] = await Promise.all([
    api('/api/electric_reports'), api('/api/water_reports'), api('/api/bills'), fetchTree()]);
  const months = [...new Set([S.month, ...bills.items.map(b=>b.bill_month),
    ...er.items.map(r=>r.bill_month), ...wr.items.map(r=>r.bill_month)])].sort().reverse();
  let curMonth = months[0], tab = 'electric', areaId = '', floorId = '', revStatus = '待审核', revKind = 'all';
  const roomsOf = () => tree.rooms.filter(r => (!areaId || String(r.area_id) === areaId)
    && (!floorId || String(r.floor_id) === floorId));
  const statOf = (kind) => {
    const items = (kind === 'water' ? wr.items : er.items).filter(r => r.bill_month === curMonth);
    const rn = new Set(items.map(r => r.room_no));
    return {total: roomsOf().length, filled: roomsOf().filter(r => rn.has(r.room_no)).length,
      pending: items.filter(r => r.status === '待审核').length,
      passed: items.filter(r => r.status === '已通过').length,
      rejected: items.filter(r => r.status === '已驳回').length};
  };
  function flowHtml(bill) {
    const e = statOf('electric'), w = statOf('water');
    return `<div class="flow-steps">
      <div class="flow-step"><b>① 下发账期</b><span>${bill ? '单价 ¥'+bill.unit_price+' / 公摊 ¥'+bill.share_rate+(bill.water_price?' / 水 ¥'+bill.water_price:'') : '尚未下发'}</span></div>
      <div class="flow-step"><b>② 人工填报</b><span>用电 ${e.filled}/${e.total} · 用水 ${w.filled}/${w.total}</span></div>
      <div class="flow-step"><b>③ 审核</b><span>待审 ${e.pending+w.pending} · 通过 ${e.passed+w.passed} · 驳回 ${e.rejected+w.rejected}</span></div>
      <div class="flow-step"><b>④ 生成明细</b><span>已通过用量自动带入结算</span></div>
      <div class="flow-step"><b>⑤ 确认账单</b><span>在【水电费结算】确认锁定</span></div>
    </div>`;
  }
  function fillTab(kind) {
    const isW = kind === 'water', items = (isW ? wr.items : er.items).filter(r => r.bill_month === curMonth);
    const filled = new Map(items.map(r => [r.room_no, r]));
    const col = isW ? 'm3' : 'kwh', label = isW ? '用水量(m³)' : '用电量(kWh)';
    const st = statOf(kind);
    const editable = can('utility.fill');
    const rows = roomsOf().map(r => {
      const rec = filled.get(r.room_no);
      const locked = rec && rec.status === '已通过';
      return [esc(r.area_name||'未归档'), `<b>${esc(r.room_no)}</b>`,
        esc(r.gender_limit||''), r.bed_total,
        `<input type="number" min="0" step="0.01" class="fillVal" data-kind="${kind}" data-room="${esc(r.room_no)}"
          value="${rec?rec[col]:''}" placeholder="人工填报" ${(!editable||locked)?'readonly':''}
          style="width:100px;border:1px solid var(--line);border-radius:6px;padding:5px 7px">`,
        `<input type="text" class="fillNote" data-room="${esc(r.room_no)}" data-kind="${kind}" value="${esc(rec?rec.remark:'')}"
          placeholder="备注" ${(!editable||locked)?'readonly':''} style="width:160px;border:1px solid var(--line);border-radius:6px;padding:5px 7px">`,
        `${rec?tag(rec.status):'<span class="muted small">未填报</span>'}
          ${rec&&rec.status==='已驳回'&&rec.review_note?`<div class="small" style="color:var(--danger)">${esc(rec.review_note)}</div>`:''}`,
        rec?esc(rec.reporter)+' '+esc(fmtDate(rec.report_time)):'',
        `${can('utility.audit') && rec && rec.status==='待审核'
          ? `<button class="btn sm primary" data-pass="${rec.report_id}" data-kind="${kind}">通过</button>
             <button class="btn sm" data-rej="${rec.report_id}" data-kind="${kind}">驳回</button>` : ''}
          ${can('utility.fill') && rec ? `<button class="btn sm" data-ed="${rec.report_id}" data-kind="${kind}">删</button>` : ''}`];
    });
    return `<div class="btn-row">
        <span class="stat-pill">已填 <b>${st.filled}</b> / ${st.total} 间</span>
        <span class="stat-pill warn">待审核 <b>${st.pending}</b></span>
        <span class="stat-pill ok">已通过 <b>${st.passed}</b></span>
        ${editable ? '<button class="btn sm primary" id="btnSaveFill">保存全部填报</button>' : ''}
        ${dataOpsBar(kind)}
      </div>
      <div class="notice info">直接输入数字后<b>离开输入框即自动保存</b>（状态变为「待审核」），也可批量导入 CSV 或用「批量调整」按厂区/楼层统一填报；审核通过后才会在【水电费结算】中带入台账。</div>
      ${table([{t:'厂区/区域'},{t:'房间',k:'room_no'},{t:'居住属性'},{t:'床位'},{t:label},{t:'备注'},
               {t:'审核状态',k:'status'},{t:'填报人/时间'},{t:'审核操作'}], rows, '', '当前筛选范围内没有房间')}`;
  }
  function reviewTab() {
    const rows = [];
    (['electric','water']).forEach(kind => {
      const items = (kind==='water'?wr.items:er.items).filter(r => r.bill_month===curMonth);
      items.filter(r => revStatus==='全部' || r.status===revStatus)
        .filter(r => revKind==='all' || revKind===kind)
        .forEach(r => rows.push({...r, kind, kindName: kind==='water'?'用水':'用电',
          val: kind==='water'?r.m3:r.kwh, unit: kind==='water'?'m³':'kWh'}));
    });
    const pending = rows.filter(r=>r.status==='待审核');
    const body = rows.map(r => [
      `<span class="tag ${r.kind==='water'?'info':''}">${r.kindName}</span>`,
      `<b>${esc(r.room_no)}</b>`, esc((tree.rooms.find(x=>x.room_no===r.room_no)||{}).area_name||''),
      `<b>${r.val} ${r.unit}</b>`, esc(r.remark||''), esc(r.reporter||''), fmtDate(r.report_time),
      tag(r.status), `${esc(r.reviewer||'')}${r.review_note?'<div class="small muted">'+esc(r.review_note)+'</div>':''}`,
      `${can('utility.audit') && r.status==='待审核'
        ? `<button class="btn sm primary" data-pass="${r.report_id}" data-kind="${r.kind}">通过</button>
           <button class="btn sm" data-rej="${r.report_id}" data-kind="${r.kind}">驳回</button>` : ''}
       ${can('utility.fill')?`<button class="btn sm" data-ed="${r.report_id}" data-kind="${r.kind}">删除</button>`:''}`,
    ]);
    return `<div class="btn-row">
        <label>状态</label><select id="revStatus">${['待审核','已通过','已驳回','全部'].map(x=>`<option ${x===revStatus?'selected':''}>${x}</option>`).join('')}</select>
        <label>类型</label><select id="revKind"><option value="all" ${revKind==='all'?'selected':''}>用电 + 用水</option>
          <option value="electric" ${revKind==='electric'?'selected':''}>仅用电</option>
          <option value="water" ${revKind==='water'?'selected':''}>仅用水</option></select>
        <div class="spacer"></div>
        ${can('utility.audit') && pending.length ? `<button class="btn sm primary" id="btnPassAll">一键通过当前 ${pending.length} 条待审</button>` : ''}
        ${dataOpsBar('electric')}
      </div>
      <div class="notice info">状态流转：<b>填报/修改 → 待审核</b>　<b>审核通过 → 已通过（锁定，进入结算）</b>　<b>驳回 → 已驳回（填报人修改后重新变为待审核）</b>。审核操作均记录操作日志。</div>
      ${table([{t:'类型'},{t:'房间',k:'room_no'},{t:'厂区'},{t:'填报数值'},{t:'备注'},{t:'填报人'},{t:'填报时间'},
               {t:'审核状态',k:'status'},{t:'审核人/说明'},{t:'操作'}], body, '', '当前账期暂无符合条件的填报记录')}`;
  }
  function ioTab() {
    return `<div class="io-grid">
      <div class="io-box"><h4>① CSV 导入（与导出成对）</h4>
        <p>导出当前数据核对后修改再导入，或下载标准模板批量生成；按「账期+房间号」自动新增或更新为待审核。</p>
        <div class="btn-row"><button class="btn sm primary" data-import="electric">↑ 导入用电填报</button>
          <button class="btn sm primary" data-import="water">↑ 导入用水填报</button></div>
        <div class="btn-row"><button class="btn sm" data-export="electric">↓ 导出用电填报</button>
          <button class="btn sm" data-export="water">↓ 导出用水填报</button></div>
      </div>
      <div class="io-box"><h4>② 批量调整（按厂区/楼层/房号）</h4>
        <p>整栋楼或某个厂区统一填报/修正数值，支持覆盖、增减、按比例；房间参数与设施台账也可批量调整。</p>
        <div class="btn-row"><button class="btn sm primary" data-batch="electric">⚙ 批量调整用电</button>
          <button class="btn sm primary" data-batch="water">⚙ 批量调整用水</button></div>
        <div class="btn-row"><button class="btn sm" data-batch="rooms">⚙ 批量调整房间参数</button>
          <button class="btn sm" data-batch="assets">⚙ 批量调整房间台账</button></div>
      </div>
    </div>`;
  }
  function draw() {
    const bill = bills.items.find(b=>b.bill_month===curMonth);
    const e = statOf('electric'), w = statOf('water');
    el.innerHTML = `
      <div class="card"><h3>水电填报与审核中心 <small>用电(kWh) 与用水(m³) 分开登记、统一审核、一起入账</small></h3>
        <div class="btn-row">
          <label>账期</label><select id="eMonth">${months.map(m=>`<option ${m===curMonth?'selected':''}>${m}</option>`).join('')}</select>
          <label>厂区</label><select id="eArea"><option value="">全部厂区</option>
            ${tree.areas.map(a=>`<option value="${a.area_id}" ${String(a.area_id)===areaId?'selected':''}>${esc(a.area_name)}</option>`).join('')}</select>
          <label>楼层</label><select id="eFloor"><option value="">全部楼层</option></select>
          <div class="spacer"></div>
          ${can('utility.audit')?'<button class="btn sm primary" id="btnOpenPeriod">下发/设置账期</button>':''}
        </div>
        ${flowHtml(bill)}
      </div>
      <div class="card">
        <div class="tabs">
          <button class="tab ${tab==='electric'?'on':''}" data-tab="electric">⚡ 用电填报 <small>${e.filled}/${e.total} · 待审 ${e.pending}</small></button>
          <button class="tab ${tab==='water'?'on':''}" data-tab="water">💧 用水填报 <small>${w.filled}/${w.total} · 待审 ${w.pending}</small></button>
          <button class="tab ${tab==='review'?'on':''}" data-tab="review">✓ 审核中心 <small>待审 ${e.pending+w.pending}</small></button>
          <button class="tab ${tab==='io'?'on':''}" data-tab="io">⇅ 导入与批量调整</button>
        </div>
        ${tab==='electric'?fillTab('electric'):tab==='water'?fillTab('water'):tab==='review'?reviewTab():ioTab()}
      </div>`;
    const floors = tree.floors.filter(f => !areaId || String(f.area_id)===areaId);
    el.querySelector('#eFloor').innerHTML = '<option value="">全部楼层</option>' + floors
      .map(f=>`<option value="${f.floor_id}" ${String(f.floor_id)===floorId?'selected':''}>${esc(f.floor_name)}</option>`).join('');
    el.querySelector('#eMonth').onchange = () => { curMonth = el.querySelector('#eMonth').value; draw(); };
    el.querySelector('#eArea').onchange = () => { areaId = el.querySelector('#eArea').value; floorId=''; draw(); };
    el.querySelector('#eFloor').onchange = () => { floorId = el.querySelector('#eFloor').value; draw(); };
    el.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{tab=b.dataset.tab;draw();});
    const rs = el.querySelector('#revStatus'); if (rs) rs.onchange=()=>{revStatus=rs.value;draw();};
    const rk = el.querySelector('#revKind'); if (rk) rk.onchange=()=>{revKind=rk.value;draw();};
    bindDataOps(el, () => renderPage(), curMonth);
    const op = el.querySelector('#btnOpenPeriod');
    if (op) op.onclick = () => openPeriodForm(curMonth, bill);
    // 单间失焦自动保存
    el.querySelectorAll('.fillVal,.fillNote').forEach(inp => {
      inp.onchange = async () => {
        if (inp.classList.contains('fillNote') && inp.value === '') return;
        if (inp.classList.contains('fillVal') && inp.value === '') return;
        const kind = inp.dataset.kind, rn = inp.dataset.room;
        const note = el.querySelector(`.fillNote[data-kind="${kind}"][data-room="${rn}"]`);
        const valEl = el.querySelector(`.fillVal[data-kind="${kind}"][data-room="${rn}"]`);
        if (!valEl || valEl.value === '') return;
        try {
          await api(kind==='water'?'/api/water_report/save':'/api/electric_report/save',
            {method:'POST', body:{bill_month:curMonth, items:[{room_no:rn,
              [kind==='water'?'m3':'kwh']:valEl.value, remark:note?note.value:''}]}});
          toast(rn+' 已保存，状态：待审核','ok'); renderPage();
        } catch(e) { toast(e.message,'err'); }
      };
    });
    const sv = el.querySelector('#btnSaveFill');
    if (sv) sv.onclick = async () => {
      const kind = tab === 'water' ? 'water' : 'electric', col = kind==='water'?'m3':'kwh';
      const items = [...el.querySelectorAll(`.fillVal[data-kind="${kind}"]`)].filter(i=>i.value!=='').map(i=>({
        room_no:i.dataset.room, [col]:i.value,
        remark:(el.querySelector(`.fillNote[data-kind="${kind}"][data-room="${i.dataset.room}"]`)||{}).value||''
      }));
      if (!items.length) return toast('请先填写至少一个房间的'+(kind==='water'?'用水量':'用电量'),'err');
      try {
        const r = await api(kind==='water'?'/api/water_report/save':'/api/electric_report/save',
          {method:'POST', body:{bill_month:curMonth, items}});
        toast('已保存 '+r.count+' 间宿舍的'+(kind==='water'?'用水':'用电')+'填报','ok'); renderPage();
      } catch(e) { toast(e.message,'err'); }
    };
    el.querySelectorAll('[data-pass]').forEach(b=>b.onclick=()=>reviewReport(b.dataset.kind,b.dataset.pass,true));
    el.querySelectorAll('[data-rej]').forEach(b=>b.onclick=()=>reviewReport(b.dataset.kind,b.dataset.rej,false));
    el.querySelectorAll('[data-ed]').forEach(b=>b.onclick=()=>confirmBox('确认删除该条填报记录？', async ()=>{
      try { await api('/api/record/delete',{method:'POST',body:{kind:(b.dataset.kind==='water'?'water_report':'electric_report'),id:Number(b.dataset.ed)}}); toast('填报记录已删除','ok'); renderPage(); }
      catch(e){ toast(e.message,'err'); }
    }));
    const pa = el.querySelector('#btnPassAll');
    if (pa) pa.onclick = () => confirmBox('将当前筛选出的 '+pendingIds(el).length+' 条待审核记录全部置为「已通过」，确定继续？', async () => {
      const ids = pendingIds(el);
      for (const k of ['electric','water']) {
        const sub = ids.filter(x=>x.kind===k).map(x=>x.id);
        if (sub.length) await api('/api/utility_report/review',{method:'POST',body:{kind:k,report_ids:sub,approve:true}});
      }
      toast('已批量审核通过 '+ids.length+' 条','ok'); renderPage();
    });
  }
  function pendingIds(root) {
    return [...root.querySelectorAll('[data-pass]')].map(b=>({id:Number(b.dataset.pass),kind:b.dataset.kind}));
  }
  draw();
}
function openPeriodForm(month, bill) {
  modal('下发月度账期 ' + month, `<form id="opF"><div class="notice info">统一设置本账期单价、公摊费率与可选用水单价；下发后填报人即可按月回填用电与用水量。</div>
    <div class="field-row">
      ${field('账期','bill_month','month',month,true)}
      ${field('住宿水电单价（元/天）','unit_price','number',bill?bill.unit_price:1.10,true,'step="0.01" min="0.01"')}
      ${field('公摊费率（元/天）','share_rate','number',bill?bill.share_rate:0.19,true,'step="0.01" min="0"')}
      ${field('用水单价（元/m³，0=只统计不计费）','water_price','number',bill&&bill.water_price!=null?bill.water_price:0,false,'step="0.01" min="0"')}
      ${field('填报截止日期','due_date','date',bill?bill.due_date:'')}
    </div></form>`,
    `<button class="btn" id="mCancel">取消</button><button class="btn primary" id="okOp">下发账期</button>`, root=>{
      root.querySelector('#okOp').onclick = async () => {
        try { await api('/api/bill/open',{method:'POST',body:formData(root.querySelector('#opF'))});
          root.innerHTML=''; toast('账期已下发','ok'); renderPage(); } catch(e){toast(e.message,'err');}
      };
    });
}
function reviewReport(kind, id, approve) {
  const label = kind==='water'?'用水':'用电';
  const doIt = async (note) => {
    await api('/api/utility_report/review',{method:'POST',body:{kind,report_ids:[Number(id)],approve,review_note:note}});
    toast(label+'填报'+(approve?'已审核通过':'已驳回'),'ok'); renderPage();
  };
  if (approve) doIt(''); else modal('驳回'+label+'填报', field('驳回原因','note','textarea'),
    `<button class="btn" id="mCancel">取消</button><button class="btn danger" id="okRej">确认驳回</button>`, root=>{
      root.querySelector('#okRej').onclick = async () => { try{ await doIt(root.querySelector('[name=note]').value); root.innerHTML=''; }catch(e){toast(e.message,'err');} };
    });
}

// 9. 水电费结算（表单 5）
PAGES.bills = async (el) => {
  const d = await api('/api/bills');
  let cur = d.items[0] || null;
  let details = [];
  async function loadDetails() {
    details = cur ? (await api('/api/bill/details?bill_id='+cur.bill_id)).items : [];
    draw();
  }
  function draw() {
    const locked = cur && cur.bill_status!=='草稿';
    const rows = details.map(x => [
      esc(x.room_no), esc(x.company||''), esc(x.person_name||''),
      locked ? x.bill_days : `<span class="inline-edit" data-days="${x.detail_id}" title="点击修改计费天数，自动保存">${x.bill_days}</span>`,
      esc(fmtNum(x.kwh)), esc(fmtNum(x.m3)), '¥'+fmtNum(x.utility_fee), '¥'+fmtNum(x.share_fee),
      '¥'+fmtNum(x.water_fee), '<b>¥'+fmtNum(x.total_fee)+'</b>',
      '¥'+fmtNum(x.room_subtotal), x.adjust_flag?tag('手工调整'):'', `<td class="ellipsis">${esc(x.remark||'')}</td>`,
    ]);
    el.innerHTML = `<div class="card"><h3>水电费结算 <small>按入住/退宿与账期交集自动算天数；已审核用电量与用水量自动带入台账</small></h3>
      <div class="btn-row">
        <label>账期</label><select id="bSel">${d.items.length?d.items.map(b=>`<option value="${b.bill_id}" ${cur&&cur.bill_id===b.bill_id?'selected':''}>${b.bill_month}（${b.bill_status}）</option>`).join(''):'<option>暂无账期</option>'}</select>
        ${cur?`<span>单价 ¥${cur.unit_price} · 公摊 ¥${cur.share_rate}${cur.water_price?' · 水 ¥'+cur.water_price+'/m³':''}</span>${tag(cur.bill_status)}`:''}
        <div class="spacer"></div>
        ${can('utility.audit')?'<button class="btn sm" id="btnOpenB">下发账期</button>':''}
        ${dataOpsBar('bills')}
      </div>
      ${cur ? `<div class="notice info">账期 ${esc(cur.bill_month)}：计费总天数 <b>${cur.total_days}</b> · 审核用电量 <b>${fmtNum(cur.total_kwh)} kWh</b> · 审核用水量 <b>${fmtNum(cur.total_m3)} m³</b> · 合计 <b>¥${fmtNum(cur.total_amount)}</b>${locked?'　🔒 账单已确认，明细锁定，需撤销确认后才能修改':''}</div>
        ${can('utility.audit') ? `<div class="btn-row">
          <button class="btn sm primary" id="btnBuild" ${locked?'disabled':''}>重新生成明细（导入审核通过的用电/用水量）</button>
          ${locked?`<button class="btn sm" id="btnUnlock">撤销确认</button>`:`<button class="btn sm primary" id="btnConfirm">确认账单</button>`}
          <button class="btn sm" id="btnArchive">归档</button>
        </div>` : ''}
        ${table([{t:'房间',k:'room_no'},{t:'劳务公司',k:'company'},{t:'姓名',k:'person_name'},{t:'计费天数',k:'bill_days'},
                 {t:'用电量(kWh)',k:'kwh'},{t:'用水量(m³)',k:'m3'},{t:'水电费',k:'utility_fee'},{t:'公摊费',k:'share_fee'},
                 {t:'水费',k:'water_fee'},{t:'合计',k:'total_fee'},
                 {t:'房间小计',k:'room_subtotal'},{t:'调整',k:'adjust_flag'},{t:'备注',k:''}], rows, '', '尚未生成明细，请点击「重新生成明细」')}`
        : '<div class="empty">暂无账期，请由管理员在【水电填报与审核】或此处下发账期</div>'}
    </div>`;
    el.querySelector('#bSel').onchange = () => { cur = d.items.find(b=>String(b.bill_id)===el.querySelector('#bSel').value); loadDetails(); };
    bindDataOps(el, () => refreshBills(), cur?cur.bill_month:'');
    const ob = el.querySelector('#btnOpenB'); if (ob) ob.onclick = () => openPeriodForm(S.month, cur);
    const bb = el.querySelector('#btnBuild');
    if (bb) bb.onclick = () => confirmBox('将按在住记录与账期交集重新生成全部明细，并导入已审核的宿舍用电量与用水量。确定继续？', async () => {
      await api('/api/bill/build',{method:'POST',body:{bill_month:cur.bill_month,import_approved_kwh:true}});
      toast('明细已生成','ok'); await refreshBills();
    });
    const cf = el.querySelector('#btnConfirm');
    if (cf) cf.onclick = () => confirmBox('确认后明细锁定，需撤销确认才能修改。确认账单？', async () => {
      await api('/api/bill/status',{method:'POST',body:{bill_id:cur.bill_id,status:'已确认'}});
      toast('账单已确认','ok'); await refreshBills();
    });
    const ul = el.querySelector('#btnUnlock');
    if (ul) ul.onclick = () => api('/api/bill/status',{method:'POST',body:{bill_id:cur.bill_id,status:'草稿'}}).then(()=>{toast('已撤销确认','ok');refreshBills();}).catch(e=>toast(e.message,'err'));
    const ar = el.querySelector('#btnArchive');
    if (ar) ar.onclick = () => api('/api/bill/status',{method:'POST',body:{bill_id:cur.bill_id,status:'已归档'}}).then(()=>{toast('已归档','ok');refreshBills();}).catch(e=>toast(e.message,'err'));
    el.querySelectorAll('[data-days]').forEach(sp => sp.onclick = () => inlineDays(sp, Number(sp.dataset.days)));
  }
  async function refreshBills() {
    const nd = await api('/api/bills');
    d.items = nd.items; cur = d.items.find(b=>b.bill_id===cur.bill_id) || d.items[0] || null;
    loadDetails();
  }
  loadDetails();
}
function inlineDays(el, detailId) {
  const old = el.textContent.trim();
  el.innerHTML = `<input type="number" min="0" value="${esc(old)}" style="width:70px">`;
  const inp = el.querySelector('input'); inp.focus(); inp.select();
  const save = async () => {
    try {
      await api('/api/bill/detail_days',{method:'POST',body:{detail_id:detailId,days:Number(inp.value)}});
      toast('计费天数已自动保存','ok'); renderPage();
    } catch(e) { toast(e.message,'err'); el.textContent=old; }
  };
  inp.onblur = save;
  inp.onkeydown = e => { if(e.key==='Enter') inp.blur(); if(e.key==='Escape'){inp.onblur=null;el.textContent=old;} };
}

// 10. 维修登记与时限管理
PAGES.repairs = async (el) => {
  const d = await api('/api/repairs');
  const rooms = await api('/api/rooms');
  let rows = d.items;
  function draw() {
    const open = rows.filter(r=>['待处理','处理中'].includes(r.status)).length;
    const overdue = rows.filter(r=>r.overdue).length;
    const data = rows.map(r => [
      `<b>${esc(r.room_no)}</b>`, esc(r.category), esc(r.urgency), tag(r.utility_status),
      `<td class="ellipsis" title="${esc(r.problem)}">${esc(r.problem)}</td>`,
      can('repair.close') && ['待处理','处理中'].includes(r.status)
        ? `<span class="inline-edit" title="点击切换状态" data-st="${r.repair_id}">${tag(r.status)}</span>` : tag(r.status),
      r.limit_hours+'h', esc(r.deadline), r.overdue?tag('超时'):(r.status==='已完成'||r.status==='已关闭'?tag('正常'):'<span class="muted small">时限内</span>'),
      esc(r.handler||''), `<td class="ellipsis">${esc(r.result||'')}</td>`, esc(r.reporter||''), esc(fmtDate(r.create_time)),
      `<button class="btn sm" data-rv="${r.repair_id}">详情</button>
       ${can('repair.write')?`<button class="btn sm" data-re="${r.repair_id}">编辑</button> <button class="btn sm" data-rd="${r.repair_id}">删除</button>`:''}
       ${['待处理','处理中'].includes(r.status)&&can('repair.close')?`<button class="btn sm primary" data-close="${r.repair_id}">结单</button>`:''}`,
    ]);
    el.innerHTML = `<div class="card">
      <h3>维修登记 <small>房间维修中 / 水电不可用时自动阻止入住与调宿安排</small></h3>
      <div class="notice ${overdue?'danger':'info'}">未结维修 <b>${open}</b> 单 · 超时 <b>${overdue}</b> 单。处理时限按维修大类从系统参数读取，管理员可在【系统参数设置】随时调整。</div>
      <div class="btn-row">
        <select id="rpCat"><option value="">全部大类</option>${(S.dict.D8||[]).map(c=>`<option>${esc(c)}</option>`).join('')}</select>
        <select id="rpStatus"><option value="">全部状态</option><option>待处理</option><option>处理中</option><option>已完成</option><option>已关闭</option></select>
        <button class="btn sm" id="rpFilter">查询</button>
        ${can('repair.write')?'<button class="btn primary sm" id="btnNewRepair">＋ 登记维修</button>':''}
        ${dataOpsBar('repairs')}
      </div>
      ${table([{t:'房间',k:'room_no'},{t:'大类',k:'category'},{t:'紧急程度',k:'urgency'},{t:'水电状态',k:'utility_status'},
               {t:'问题描述',k:''},{t:'状态',k:'status'},{t:'时限',k:'limit_hours'},{t:'截止时间',k:'deadline'},
               {t:'时效',k:'overdue'},{t:'处理人',k:'handler'},{t:'处理结果',k:''},{t:'登记人',k:'reporter'},{t:'登记时间',k:'create_time'},{t:'操作',k:''}], data)}
    </div>`;
    bindSort(el, rows, draw);
    bindDataOps(el, () => renderPage());
    el.querySelector('#rpFilter').onclick = async () => {
      const q = new URLSearchParams();
      if(el.querySelector('#rpCat').value) q.set('category',el.querySelector('#rpCat').value);
      if(el.querySelector('#rpStatus').value) q.set('status',el.querySelector('#rpStatus').value);
      rows=(await api('/api/repairs?'+q)).items; draw();
    };
    const nr = el.querySelector('#btnNewRepair'); if (nr) nr.onclick = () => repairForm(rooms.items);
    el.querySelectorAll('[data-re]').forEach(b=>b.onclick=()=>repairForm(rooms.items, rows.find(x=>x.repair_id===Number(b.dataset.re))));
    el.querySelectorAll('[data-rd]').forEach(b=>b.onclick=()=>confirmBox('确认删除该维修单？删除后房间状态与水电标识将自动重算。', async ()=>{
      try { await api('/api/record/delete',{method:'POST',body:{kind:'repair',id:Number(b.dataset.rd)}}); toast('维修单已删除','ok'); renderPage(); }
      catch(e){ toast(e.message,'err'); }
    }));
    el.querySelectorAll('[data-st]').forEach(sp=>sp.onclick=()=>{
      const r = rows.find(x=>x.repair_id===Number(sp.dataset.st));
      api('/api/repair/save',{method:'POST',body:{repair_id:r.repair_id,status:r.status==='待处理'?'处理中':'已完成'}})
        .then(()=>{toast('状态已自动保存','ok');renderPage();}).catch(e=>toast(e.message,'err'));
    });
    el.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>closeRepairForm(rows.find(x=>x.repair_id===Number(b.dataset.close))));
    el.querySelectorAll('[data-rv]').forEach(b=>b.onclick=()=>{
      const r = rows.find(x=>x.repair_id===Number(b.dataset.rv));
      const occ = rooms.items.find(x=>x.room_no===r.room_no);
      modal('维修单 #'+r.repair_id, `<div class="stat-line"><span>房间 / 大类</span><b>${esc(r.room_no)} · ${esc(r.category)}</b></div>
        <div class="stat-line"><span>紧急程度 / 水电状态</span><b>${esc(r.urgency)} / ${esc(r.utility_status)}</b></div>
        <div class="stat-line"><span>状态 / 时效</span>${tag(r.status)} ${r.overdue?tag('超时'):tag('时限内')}</div>
        <div class="stat-line"><span>时限 / 截止</span><b>${r.limit_hours} 小时 / ${esc(r.deadline)}</b></div>
        <div class="stat-line"><span>登记人 / 时间</span><span>${esc(r.reporter)} / ${esc(r.create_time)}</span></div>
        <div class="stat-line"><span>处理人 / 结果</span><span>${esc(r.handler||'未指派')} / ${esc(r.result||'无')}</span></div>
        <div class="section-title">问题描述</div><div>${esc(r.problem)}</div>
        ${occ&&occ.occupied>0?`<div class="notice warn" style="margin-top:12px">该房间当前有 ${occ.occupied} 名在住人员，请注意水电停用影响。</div>`:''}`);
    });
  }
  draw();
}
function repairForm(rooms, r) {
  const deadlines = (S.dict.D8||[]).map(c=> `${c}：${S.config['repair_hours_'+c]||S.config.repair_default_hours} 小时`).join('；');
  const d = r || {};
  modal(r?'编辑维修单 #'+r.repair_id:'登记维修', `<form id="repF">
    <div class="notice info">当前分类默认处理时限：${esc(deadlines)}。保存后房间自动置为「维修中」，并同步水电不可用状态。</div>
    <div class="field-row">
      ${selectField('房间号','room_no',[{v:'',t:'请选择房间'}].concat(rooms.map(x=>({v:x.room_no,t:`${x.room_no}（已住 ${x.occupied}/${x.bed_total}）`}))),d.room_no||'',true)}
      ${selectField('维修大类','category',S.dict.D8||[],d.category||'',true)}
      ${radioField('紧急程度','urgency',S.dict.D10||['一般','紧急','特急'],d.urgency||'一般')}
      ${selectField('水电不可用标识','utility_status',S.dict.D9||[],d.utility_status||'正常',true)}
      ${field('自定义时限（小时，留空按大类默认）','limit_hours','number',d.limit_hours||'','', 'min="1" step="1" placeholder="留空即按分类配置"')}
      ${field('指定处理人','handler','text',d.handler||'')}
    </div>
    ${field('问题描述','problem','textarea',d.problem||'',true)}
  </form>`, `<button class="btn" id="mCancel">取消</button><button class="btn primary" id="okRep">保存维修单</button>`, root=>{
    root.querySelector('#okRep').onclick = async () => {
      try {
        const b = formData(root.querySelector('#repF'));
        if(!b.limit_hours) delete b.limit_hours;
        if (r) { b.repair_id = r.repair_id; b.status = r.status; }
        await api('/api/repair/save',{method:'POST',body:b});
        root.innerHTML=''; toast('维修单已登记，房间状态已联动','ok'); renderPage();
      } catch(e){toast(e.message,'err');}
    };
  });
}
function closeRepairForm(r) {
  modal('维修结单 #'+r.repair_id, `<form id="clF">
    <div class="notice ${r.overdue?'danger':'info'}">时限 ${r.limit_hours} 小时 · 截止 ${esc(r.deadline)} ${r.overdue?'· <b>已超时</b>':''}</div>
    <div class="field-row">
      ${selectField('结单状态','status',['已完成','已关闭'],'已完成')}
      ${field('处理人','handler','text',r.handler||S.user.display_name)}
    </div>
    ${field('处理结果','result','textarea','',true)}
  </form>`, `<button class="btn" id="mCancel">取消</button><button class="btn primary" id="okCl">确认结单</button>`, root=>{
    root.querySelector('#okCl').onclick = async () => {
      try {
        await api('/api/repair/close',{method:'POST',body:{repair_id:r.repair_id,...formData(root.querySelector('#clF'))}});
        root.innerHTML=''; toast('结单成功，房间水电状态已恢复','ok'); renderPage();
      }catch(e){toast(e.message,'err');}
    };
  });
}

// 11. 统计报表
PAGES.stats = async (el) => {
  const d = await api('/api/statistics');
  const s = d.summary, rs = d.repair_stats;
  const onTimeRate = rs.finished ? Math.round(rs.on_time*100/rs.finished) : 100;
  el.innerHTML = `<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(300px,1fr))">
    <div class="card"><h3>入住率与目标占用</h3>
      <div class="stat-line"><span>总房间 / 在用房间</span><b>${s.room_total} / ${s.room_in_use}</b></div>
      <div class="stat-line"><span>总床位 / 已住 / 可住</span><b>${s.bed_total} / ${s.occupied} / ${s.available}</b></div>
      <div class="stat-line"><span>当前入住率</span><b>${s.occupancy_rate}%</b></div>
      <div class="stat-line"><span>目标入住率 / 目标占用床位</span><b>${s.target_rate}% / ${s.target_beds} 张</b></div>
      <div class="stat-line"><span>与目标差额</span><b>${s.target_gap>0?'缺 '+s.target_gap+' 张':(s.target_gap<0?'超 '+(-s.target_gap)+' 张':'持平')}</b></div>
      <div class="notice info" style="margin-top:10px">目标入住率可在【系统参数设置】调整；房间已住/可住由在住记录实时汇总。</div>
    </div>
    <div class="card"><h3>维修处理时效</h3>
      <div class="stat-line"><span>维修单总数</span><b>${rs.total||0}</b></div>
      <div class="stat-line"><span>已完成 / 已关闭</span><b>${rs.finished||0}</b></div>
      <div class="stat-line"><span>超时单数</span><b style="color:var(--danger)">${rs.overdue||0}</b></div>
      <div class="stat-line"><span>按期完成率</span><b>${onTimeRate}%</b></div>
      <div class="notice warn" style="margin-top:10px">处理时限由管理员按维修大类配置，超时单在看板与维修列表自动预警。</div>
    </div>
  </div>
  <div class="grid two-col" style="margin-top:16px">
    <div class="card"><h3>按劳务公司人数分布（在住）</h3>
      ${table([{t:'劳务公司',k:'company'},{t:'在住人数',k:'persons'},{t:'入住记录数',k:'records'}], d.companies.map(c=>[esc(c.company||'未分类'),c.persons,c.records]))}
    </div>
    <div class="card"><h3>月度人员流动</h3>
      ${table([{t:'账期',k:'ym'},{t:'新入住',k:'check_ins'},{t:'退宿',k:'check_outs'}], d.months.map(m=>[esc(m.ym),m.check_ins,m.check_outs]))}
    </div>
  </div>
  <div class="card" style="margin-top:16px"><h3>月度水电账单汇总</h3>
    ${table([{t:'账期',k:'bill_month'},{t:'单价',k:'unit_price'},{t:'公摊费率',k:'share_rate'},{t:'总天数',k:'total_days'},
             {t:'用电量(kWh)',k:'total_kwh'},{t:'总金额',k:'total_amount'},{t:'状态',k:'bill_status'}],
             d.bills.map(b=>[esc(b.bill_month),b.unit_price,b.share_rate,b.total_days,fmtNum(b.total_kwh),'¥'+fmtNum(b.total_amount),tag(b.bill_status)]))}
  </div>`;
};

// 12. 账号与权限
PAGES.users = async (el) => {
  const d = await api('/api/users');
  const matrix = [
    ['房间/床位维护','✓','','',''],['人员档案与入住/退宿/调宿','✓','✓','',''],
    ['月度用电填报','✓','✓','',''],['用电填报审核 / 水电结算','✓','','✓',''],
    ['维修登记 / 状态推进','✓','✓','✓',''],['维修结单','✓','','✓',''],
    ['账号授权 / 字典 / 时限参数 / 数据导入','✓','','',''],
    ['总览、台账与统计查看','✓','✓','✓','✓'],
  ];
  const data = d.items.map(u => [
    esc(u.username), esc(u.display_name||''), tag(S.roles[u.role]||u.role),
    u.enabled?tag('启用'):tag('停用'), esc(fmtDate(u.last_login)),
    `<button class="btn sm" data-reset="${u.user_id}">重置密码</button>
     ${u.user_id!==S.user.user_id?`<button class="btn sm" data-toggle="${u.user_id}" data-en="${u.enabled?0:1}">${u.enabled?'停用':'启用'}</button>`:''}`,
  ]);
  el.innerHTML = `<div class="card"><h3>账号与授权 <small>管理员统一创建并授权，供使用人员共同填报</small></h3>
    <div class="btn-row"><button class="btn primary sm" id="btnNewUser">＋ 新增账号</button>
      <button class="btn sm" id="btnPwd">修改我的密码</button></div>
    ${table([{t:'登录账号',k:'username'},{t:'姓名',k:'display_name'},{t:'角色',k:'role'},{t:'状态',k:'enabled'},
             {t:'最近登录',k:'last_login'},{t:'操作',k:''}], data)}
    <div class="section-title">权限矩阵</div>
    ${table([{t:'功能'},{t:'管理员'},{t:'填报人'},{t:'审核人'},{t:'查看人'}], matrix)}
  </div>`;
  el.querySelector('#btnNewUser').onclick = () => userForm();
  el.querySelector('#btnPwd').onclick = () => changePwdForm();
  el.querySelectorAll('[data-reset]').forEach(b=>b.onclick=()=>{
    modal('重置密码',field('新密码（至少6位）','pwd','text','123456'),
      `<button class="btn" id="mCancel">取消</button><button class="btn primary" id="okRp">确认重置</button>`,root=>{
        root.querySelector('#okRp').onclick=async()=>{
          try{await api('/api/user/reset_pwd',{method:'POST',body:{user_id:Number(b.dataset.reset),password:root.querySelector('[name=pwd]').value}});
            root.innerHTML='';toast('密码已重置','ok');}catch(e){toast(e.message,'err');}
        };
      });
  });
  el.querySelectorAll('[data-toggle]').forEach(b=>b.onclick=()=>api('/api/user/toggle',{method:'POST',body:{user_id:Number(b.dataset.toggle),enabled:Number(b.dataset.en)===1}})
    .then(()=>{toast('账号状态已更新','ok');renderPage();}).catch(e=>toast(e.message,'err')));
}
function userForm() {
  modal('新增授权账号', `<form id="uF"><div class="field-row">
    ${field('登录账号','username','text','',true)}
    ${field('姓名/称谓','display_name','text','')}
    ${selectField('角色权限','role',Object.entries(S.roles).map(([k,v])=>({v:k,t:v})),'filler',true)}
    ${field('初始密码','password','text','123456',true)}
  </div></form>`, `<button class="btn" id="mCancel">取消</button><button class="btn primary" id="okU">创建账号</button>`, root=>{
    root.querySelector('#okU').onclick=async()=>{
      try{await api('/api/user/save',{method:'POST',body:formData(root.querySelector('#uF'))});root.innerHTML='';toast('账号已创建','ok');renderPage();}
      catch(e){toast(e.message,'err');}
    };
  });
}
function changePwdForm() {
  modal('修改我的密码', `<form id="pwF">${field('原密码','old_password','password','',true)}
    ${field('新密码（至少6位）','new_password','password','',true)}</form>`,
    `<button class="btn" id="mCancel">取消</button><button class="btn primary" id="okPw">保存</button>`, root=>{
      root.querySelector('#okPw').onclick=async()=>{
        try{await api('/api/auth/password',{method:'POST',body:formData(root.querySelector('#pwF'))});root.innerHTML='';toast('密码已修改','ok');}
        catch(e){toast(e.message,'err');}
      };
    });
}

// 13. 系统参数设置
PAGES.settings = async (el) => {
  const d = await api('/api/config');
  const cfg = Object.fromEntries(d.items.map(x=>[x.cfg_key,x.cfg_value]));
  const rows = d.items.map(x => `<tr><td><b>${esc(x.cfg_name||x.cfg_key)}</b><div class="small muted">${esc(x.cfg_desc||'')}</div></td>
    <td><input type="text" class="cfgIn" data-key="${esc(x.cfg_key)}" value="${esc(x.cfg_value)}" style="border:1px solid var(--line);border-radius:6px;padding:6px 8px;width:120px"></td>
    <td class="mono muted">${esc(x.cfg_key)}</td></tr>`).join('');
  el.innerHTML = `<div class="card"><h3>系统参数设置 <small>维修处理时限与目标入住率均可由管理员随时调整</small></h3>
    <div class="notice info">修改「维修时限」后，新登记的维修单立即按新时限计算截止时间；已有单据保留原时限。目标入住率用于看板与统计的目标占用床位计算。</div>
    <div class="table-wrap"><table><thead><tr><th>参数</th><th>当前值</th><th>参数键</th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="form-actions"><button class="btn primary" id="btnSaveCfg">保存参数</button></div>
  </div>
  <div class="card"><h3>数据维护</h3>
    <div class="btn-row">
      <button class="btn sm" id="btnChPw">修改我的密码</button>
      <button class="btn sm danger" id="btnClear">清空全部业务数据</button>
    </div>
    <div class="small muted">数据库文件位于程序目录 <span class="mono">宿舍数据.db</span>。请定期复制该文件备份，数据不会上传任何外部服务器。</div>
  </div>`;
  el.querySelector('#btnSaveCfg').onclick = () => {
    const items = {};
    el.querySelectorAll('.cfgIn').forEach(i=>items[i.dataset.key]=i.value.trim());
    api('/api/config/save',{method:'POST',body:{items}}).then(()=>{toast('参数已保存并生效','ok');initApp();}).catch(e=>toast(e.message,'err'));
  };
  el.querySelector('#btnChPw').onclick = changePwdForm;
  el.querySelector('#btnClear').onclick = () => confirmBox('<b style="color:#b91c1c">⚠ 此操作将删除全部房间、床位、人员、入住、用电填报、维修与账单数据，且不可恢复！</b><br><br>建议先备份 宿舍数据.db。确定清空？',
    async () => { await api('/api/system/clear_demo',{method:'POST'}); toast('数据已清空','ok'); initApp(); }, '高危操作确认');
};

/* ---------- 数据字典中的「所属区域 / 所属楼层」档案维护 ---------- */
async function spaceDictMaintain(mode, reload) {
  const T = await api('/api/space/tree');
  const isArea = mode === 'area';
  const title = isArea ? '所属区域维护' : '所属楼层维护';
  const reopen = () => spaceDictMaintain(mode, reload);
  const areaName = aid => (T.areas.find(a => String(a.area_id) === String(aid)) || {}).area_name || '未归档';
  const areaRows = T.areas.map(a => [
    `<b>${esc(a.area_name)}</b>`, esc(a.area_code || '—'), esc(a.area_type || '工厂'),
    esc(a.manager || '—'), a.floors, a.rooms, a.beds,
    a.is_enable ? tag('启用') : tag('停用'), a.sort_no,
    `<button class="btn sm" data-ea="${a.area_id}">编辑</button>
     <button class="btn sm" data-da="${a.area_id}">删除</button>`,
  ]);
  const floorRows = T.floors.map(f => [
    `<b>${esc(areaName(f.area_id))}</b>`, `<b>${esc(f.floor_name)}</b>`, f.floor_no,
    esc(f.manager || '—'), f.rooms, f.beds, f.is_enable ? tag('启用') : tag('停用'), f.sort_no,
    `<button class="btn sm" data-ef="${f.floor_id}">编辑</button>
     <button class="btn sm" data-df="${f.floor_id}">删除</button>`,
  ]);
  modal(title, `<div class="notice info">${isArea
    ? '维护厂区/区域档案（如一工厂、二车间、三厂区、四厂区）。新增区域时可一次生成 1、2、3 楼；区域下的房间数和床位数自动汇总。'
    : '维护各区域下的楼层（如一工厂 1 楼、二车间 3 楼）。删除前须先调整或清空该楼层房间；房间表单中的「所属楼层」下拉即时生效。'}</div>
    <div class="btn-row">${isArea ? '<button class="btn primary sm" id="spAddArea">＋ 新增区域</button>' : '<button class="btn primary sm" id="spAddFloor">＋ 新增楼层</button>'}
      <button class="btn sm" id="spGoRooms">去房间档案设置归属</button></div>
    ${table(isArea ? [{t:'区域名称'},{t:'区域编码'},{t:'区域类型'},{t:'负责人'},{t:'楼层数'},{t:'房间数'},{t:'床位数'},{t:'状态'},{t:'排序'},{t:'操作'}]
      : [{t:'所属区域'},{t:'楼层名称'},{t:'楼层号'},{t:'负责人'},{t:'房间数'},{t:'床位数'},{t:'状态'},{t:'排序'},{t:'操作'}],
      isArea ? areaRows : floorRows)}`,
    '<button class="btn" id="mCancel">关闭</button>', root => {
      root.querySelector('#spGoRooms').onclick = () => { root.innerHTML = ''; navigate('rooms'); };
      if (isArea) root.querySelector('#spAddArea').onclick = () => spaceAreaForm(null, T, reopen);
      else root.querySelector('#spAddFloor').onclick = () => spaceFloorForm(null, T, reopen);
      root.querySelectorAll('[data-ea]').forEach(b => b.onclick = () => spaceAreaForm(T.areas.find(a => String(a.area_id) === b.dataset.ea), T, reopen));
      root.querySelectorAll('[data-ef]').forEach(b => b.onclick = () => spaceFloorForm(T.floors.find(f => String(f.floor_id) === b.dataset.ef), T, reopen));
      root.querySelectorAll('[data-da]').forEach(b => b.onclick = () => confirmBox('确定删除该区域？区域下存在房间或楼层时系统会拦截。', async () => {
        await api('/api/area/delete', {method:'POST', body:{area_id:Number(b.dataset.da)}});
        invalidateTree(); toast('区域已删除', 'ok'); reopen();
      }, '删除区域'));
      root.querySelectorAll('[data-df]').forEach(b => b.onclick = () => confirmBox('确定删除该楼层？楼层下存在房间时系统会拦截。', async () => {
        await api('/api/floor/delete', {method:'POST', body:{floor_id:Number(b.dataset.df)}});
        invalidateTree(); toast('楼层已删除', 'ok'); reopen();
      }, '删除楼层'));
    });
}

function spaceAreaForm(a, T, back) {
  const d = a || {area_name:'', area_code:'', area_type:'工厂', floor_list:'1,2,3', is_enable:1, sort_no:0};
  modal(a ? '编辑区域 · ' + a.area_name : '新增区域', `<form id="dictAreaF">
    <div class="field-row">
      ${field('区域名称','area_name','text',d.area_name,true,'maxlength="30" placeholder="如：三厂区"')}
      ${field('区域编码','area_code','text',d.area_code||'','', 'maxlength="20" placeholder="如：A3"')}
      ${selectField('区域类型','area_type',['工厂','车间','楼栋','其他'],d.area_type||'工厂')}
      ${field('负责人','manager','text',d.manager||'')}
      ${field('联系电话','phone','tel',d.phone||'')}
      ${field('排序号','sort_no','number',d.sort_no||0)}
      ${selectField('状态','is_enable',[{v:1,t:'启用'},{v:0,t:'停用'}],d.is_enable?1:0)}
    </div>
    ${a ? '' : field('一键生成楼层','floor_list','text',d.floor_list||'1,2,3',false,'placeholder="多个楼层用逗号分隔，如：1,2,3,4"')}
    ${field('地址','address','text',d.address||'')}
    ${field('备注','remark','textarea',d.remark||'')}
  </form>`, '<button class="btn" id="mCancel">取消</button><button class="btn primary" id="saveDictArea">保存</button>', root => {
    root.querySelector('#saveDictArea').onclick = async () => {
      try {
        await api('/api/area/save', {method:'POST', body:{...formData(root.querySelector('#dictAreaF')), area_id:a?a.area_id:null}});
        invalidateTree(); toast('区域已保存，房间表单下拉已同步', 'ok'); back();
      } catch (e) { toast(e.message, 'err'); }
    };
  });
}

function spaceFloorForm(f, T, back) {
  const d = f || {area_id:T.areas[0] ? T.areas[0].area_id : '', floor_no:1, floor_name:'1 楼', is_enable:1, sort_no:1};
  modal(f ? '编辑楼层' : '新增楼层', `<form id="dictFloorF">
    <div class="field-row">
      ${selectField('所属区域','area_id',T.areas.filter(a=>a.is_enable).map(a=>({v:a.area_id,t:a.area_name})),d.area_id,true)}
      ${field('楼层号','floor_no','number',d.floor_no,true,'min="1" max="99"')}
      ${field('楼层名称','floor_name','text',d.floor_name,true,'placeholder="如：1 楼"')}
      ${field('负责人','manager','text',d.manager||'')}
      ${field('排序号','sort_no','number',d.sort_no||0)}
      ${selectField('状态','is_enable',[{v:1,t:'启用'},{v:0,t:'停用'}],d.is_enable?1:0)}
    </div>
    ${field('备注','remark','textarea',d.remark||'')}
  </form>`, '<button class="btn" id="mCancel">取消</button><button class="btn primary" id="saveDictFloor">保存</button>', root => {
    root.querySelector('#saveDictFloor').onclick = async () => {
      try {
        await api('/api/floor/save', {method:'POST', body:{...formData(root.querySelector('#dictFloorF')), floor_id:f?f.floor_id:null}});
        invalidateTree(); toast('楼层已保存，房间表单下拉已同步', 'ok'); back();
      } catch (e) { toast(e.message, 'err'); }
    };
  });
}

// 14. 数据字典
PAGES.dict = async (el) => {
  const [d, T] = await Promise.all([api('/api/dict'), api('/api/space/tree')]);
  const groups = {};
  d.items.forEach(x => (groups[x.dict_code] = groups[x.dict_code] || []).push(x));
  const codeName = {'D1':'劳务公司','D2':'人员编号','D3':'房间类型','D4':'房间状态','D5':'退宿原因','D6':'入住类型','D7':'床位状态','D8':'维修大类','D9':'水电不可用状态','D10':'紧急程度','D11':'居住属性','D12':'台账物品分类','D13':'台账物品状态'};
  el.innerHTML = `<div class="card"><h3>数据字典维护 <small>管理员可增删改枚举项与空间归属字段，表单下拉即时生效</small></h3>
    <div class="section-title">空间归属字段</div>
    <div class="io-grid" style="margin-bottom:16px">
      <div class="io-box"><h4>所属区域</h4><p>维护厂区/区域档案，当前共 <b>${T.areas.length}</b> 个区域。支持新增、编辑、启停与删除；新增区域时可一次生成所需楼层。</p>
        <button class="btn primary sm" id="dictAreaBtn">维护所属区域</button></div>
      <div class="io-box"><h4>所属楼层</h4><p>维护各区域下的楼层，当前共 <b>${T.floors.length}</b> 个楼层。房间档案中的所属楼层下拉会随之更新。</p>
        <button class="btn primary sm" id="dictFloorBtn">维护所属楼层</button></div>
    </div>
    <div class="section-title">枚举字典</div>
    <div class="btn-row"><select id="dcSel">${Object.keys(groups).map(c=>`<option value="${c}">${c} ${esc(codeName[c]||'')}</option>`).join('')}</select>
      <input id="dvIn" placeholder="新增字典项值" style="border:1px solid var(--line);border-radius:8px;padding:7px 10px">
      <button class="btn primary sm" id="btnAddD">新增</button></div>
    <div id="dictList"></div></div>`;
  function draw() {
    const code = el.querySelector('#dcSel').value;
    const list = groups[code] || [];
    el.querySelector('#dictList').innerHTML = `<div class="flex" style="margin-bottom:10px">${list.map(x=>
      `<span class="chip" style="border-radius:6px;padding:6px 10px">${esc(x.dict_value)}
        <button class="link-btn" data-del="${esc(x.dict_value)}" style="color:#b91c1c;margin-left:6px">✕</button></span>`).join('')}</div>`;
    el.querySelectorAll('[data-del]').forEach(b=>b.onclick=()=>confirmBox('确定删除字典项「'+esc(b.dataset.del)+'」？',async()=>{
      await api('/api/dict/save',{method:'POST',body:{dict_code:code,dict_value:b.dataset.del,delete:true}});
      toast('已删除','ok'); renderPage();
    }));
  }
  el.querySelector('#dictAreaBtn').onclick = () => spaceDictMaintain('area', () => renderPage());
  el.querySelector('#dictFloorBtn').onclick = () => spaceDictMaintain('floor', () => renderPage());
  el.querySelector('#dcSel').onchange = draw;
  el.querySelector('#btnAddD').onclick = async () => {
    const v = el.querySelector('#dvIn').value.trim();
    if(!v) return toast('请输入字典项值','err');
    try { await api('/api/dict/save',{method:'POST',body:{dict_code:el.querySelector('#dcSel').value,dict_value:v}});
      toast('已新增','ok'); renderPage(); } catch(e){toast(e.message,'err');}
  };
  draw();
}

// 15. 数据导入与批量处理中心
PAGES.import = async (el) => {
  const kinds = Object.keys(EXPORT_NAMES);
  el.innerHTML = `<div class="card"><h3>数据导入与批量处理 <small>与每一处「导出 CSV」成对配置：可下载模板、导入修改、按范围批量调整</small></h3>
    <div class="notice info">所有业务数据均支持<b>导出 → 修改 → 导入</b>闭环；导入按唯一键自动新增或更新，逐行校验并返回错误明细。也可在任意业务页面点击「↑ 导入 CSV / ⚙ 批量调整」。</div>
    <div class="section-title">① 选择数据类型并下载对应模板</div>
    <div class="flex" style="flex-wrap:wrap;gap:7px;margin-bottom:12px">
      ${kinds.map(k=>`<button class="btn sm" data-tpl="${k}">↓ ${esc(EXPORT_NAMES[k])}模板</button>`).join('')}
    </div>
    <div class="field-row">
      <div class="field"><label>数据类型</label><select id="csvKind">${kinds.map(k=>`<option value="${k}">${esc(EXPORT_NAMES[k])}</option>`).join('')}</select></div>
      <div class="field"><label>当前数据参考</label><button class="btn sm" id="btnCurExport">↓ 导出当前 ${esc(EXPORT_NAMES[kinds[0]])} 作为模板</button>
        <label class="btn sm file-btn">选择本地 CSV<input id="impFile" type="file" accept=".csv,.txt" hidden></label></div>
    </div>
    <div class="field"><label>粘贴 CSV 内容（第一行为表头；支持 UTF-8 / GBK）</label>
      <textarea id="csvText" style="min-height:150px;font-family:monospace;font-size:12px" placeholder="请选择类型并点击上方模板按钮"></textarea></div>
    <div class="btn-row"><button class="btn primary" id="btnImpC">导入 CSV</button>
      <button class="btn" data-batch="rooms">⚙ 批量调整房间参数</button>
      <button class="btn" data-batch="electric">⚙ 批量调整用电</button>
      <button class="btn" data-batch="water">⚙ 批量调整用水</button>
      <button class="btn" data-batch="assets">⚙ 批量调整房间台账</button></div>
    <div id="impCRes"></div>
    <div class="section-title">② 原 Excel 主表导入</div>
    <div class="notice info">直接导入原《26年宿舍人员情况.xlsx》主表，自动解析房号/床位/WiFi/12 组人员区块并拆为独立入住记录，日期文本自动规范为 YYYY-MM-DD。</div>
    <div class="field"><label>Excel 文件完整路径（Windows 路径，例如 D:\\宿舍\\26年宿舍人员情况.xlsx）</label>
      <input id="xlsxPath" type="text" placeholder="粘贴文件完整路径"></div>
    <button class="btn primary" id="btnImpX">开始解析并导入</button>
    <div id="impXRes"></div>
  </div>`;
  const showTpl = k => {
    el.querySelector('#csvKind').value = k;
    el.querySelector('#btnCurExport').textContent = '↓ 导出当前 ' + EXPORT_NAMES[k] + ' 作为模板';
    toast('已选择 ' + EXPORT_NAMES[k] + '，可下载模板或粘贴内容', 'ok');
  };
  el.querySelectorAll('[data-tpl]').forEach(b=>b.onclick=()=>{
    showTpl(b.dataset.tpl);
    downloadTemplate(b.dataset.tpl);
  });
  el.querySelector('#csvKind').onchange = () => showTpl(el.querySelector('#csvKind').value);
  el.querySelector('#btnCurExport').onclick = () => downloadCsv(el.querySelector('#csvKind').value, EXPORT_NAMES[el.querySelector('#csvKind').value]+'_当前数据');
  el.querySelector('#impFile').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    const buf = await f.arrayBuffer();
    let text = new TextDecoder('utf-8').decode(buf);
    if (text.includes('\ufffd')) text = new TextDecoder('gbk').decode(buf);
    el.querySelector('#csvText').value = text.replace(/^\ufeff/, '');
    toast('已读取文件 ' + f.name, 'ok');
  };
  el.querySelector('#btnImpC').onclick=()=>{
    const text=el.querySelector('#csvText').value;
    if(!text.trim()) return toast('请先粘贴 CSV 内容或选择文件','err');
    api('/api/import/csv',{method:'POST',body:{kind:el.querySelector('#csvKind').value,text}})
      .then(r=>{
        el.querySelector('#impCRes').innerHTML = `<div class="notice ok" style="background:var(--ok-bg);color:var(--ok);margin-top:12px">
          成功导入 <b>${r.count}</b> 条${r.errors&&r.errors.length?'；未导入的行：<br>'+r.errors.map(esc).join('<br>'):''}</div>`;
        toast('成功导入 '+r.count+' 条','ok'); invalidateTree();
      }).catch(e=>toast(e.message,'err'));
  };
  bindDataOps(el, () => renderPage(), S.month);
  el.querySelector('#btnImpX').onclick=()=>{
    const p=el.querySelector('#xlsxPath').value.trim();
    if(!p) return toast('请填写 Excel 文件完整路径','err');
    api('/api/import/xlsx',{method:'POST',body:{path:p}}).then(r=>{
      el.querySelector('#impXRes').innerHTML = `<div class="notice ok" style="background:var(--ok-bg);color:var(--ok);margin-top:12px">
        导入完成：房间 ${r.rooms} 间、入住记录 ${r.stays} 条。${r.warnings.length?'<br>需人工确认的异常：'+r.warnings.map(esc).join('；'):''}</div>`;
      toast('原 Excel 导入完成','ok'); invalidateTree();
    }).catch(e=>toast(e.message,'err'));
  };
};

// 16. 审计日志
PAGES.audit = async (el) => {
  const d = await api('/api/audit');
  el.innerHTML = `<div class="card"><h3>操作审计日志 <small>最近 200 条 · 退宿/调宿只留痕不物理删除</small></h3>
    ${table([{t:'时间',k:'create_time'},{t:'操作人',k:'operator'},{t:'角色',k:'role'},{t:'动作',k:'action'},
             {t:'对象',k:'target'},{t:'详情',k:'detail'}],
             d.items.map(x=>[esc(x.create_time),esc(x.operator),esc(x.role),esc(x.action),esc(x.target),`<td class="ellipsis">${esc(x.detail)}</td>`]))}
  </div>`;
};

/* ---------- 启动 ---------- */
document.getElementById('btnLogin').onclick = async () => {
  try {
    const d = await api('/api/auth/login',{method:'POST',body:{username:document.getElementById('loginUser').value.trim(),password:document.getElementById('loginPwd').value}});
    S.token = d.token; localStorage.setItem('dorm_token', S.token);
    await initApp();
    toast('欢迎回来，' + d.user.display_name, 'ok');
  } catch(e) { toast(e.message,'err'); }
};
document.getElementById('loginPwd').onkeydown = e => { if(e.key==='Enter') document.getElementById('btnLogin').click(); };
document.querySelectorAll('.quick-accounts .chip').forEach(c => c.onclick = () => {
  document.getElementById('loginUser').value = c.dataset.u;
  document.getElementById('loginPwd').value = c.dataset.p;
});
document.getElementById('btnLogout').onclick = () => { doLogout(); toast('已退出登录'); };
document.getElementById('btnRefresh').onclick = () => { renderPage(); toast('已刷新','ok'); };
document.getElementById('btnMenu').onclick = () => document.getElementById('sidebar').classList.toggle('open');
document.getElementById('btnMobileHome').onclick = () => navigate('dashboard');
enhanceSearchables();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(()=>{});
}
if (S.token) {
  initApp().catch(() => { S.token=''; localStorage.removeItem('dorm_token'); });
}
