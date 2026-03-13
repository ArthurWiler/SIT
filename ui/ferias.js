// =====================================================================
// ferias.js  —  Módulo: Marcação e Aprovação de Férias
// Carregado após renderer.js.
//
// Usa os globals do renderer.js:
//   getCurrentUser()  → { matricula, nome, perfil, ... }
//   getUserPerfil()   → 'admin' | 'coordenador' | 'tecnico' | 'visualizacao'
//   getUserMatricula()→ string
//   userHasPermission(requiredPerfil) → boolean
// =====================================================================

(function () {
  'use strict';

  // ── Constantes de status ───────────────────────────────────────────
  const STATUS_COLOR = {
    pending:     '#f39c12',
    approved:    '#27ae60',
    in_progress: '#2980b9',
    rejected:    '#c0392b',
    expired:     '#95a5a6',
  };
  const STATUS_LABEL = {
    pending:     'Aguardando aprovação',
    approved:    'Aprovado',
    in_progress: 'Em férias',
    rejected:    'Rejeitado',
    expired:     'Expirado',
  };

  // ── Estado ─────────────────────────────────────────────────────────
  let _month     = _todayYM();   // "YYYY-MM"
  let _calData   = {};           // { "YYYY-MM-DD": [ {id,name,matricula,status} ] }
  let _sideList  = [];           // cache da sidebar
  let _ws        = null;

  // ───────────────────────────────────────────────────────────────────
  // INIT — chamado no DOMContentLoaded
  // ───────────────────────────────────────────────────────────────────

  function init() {
    _injectStyles();
    _injectHTML();
    _buildMenuItems();
    _bindAll();
    _connectWS();
  }

  // ───────────────────────────────────────────────────────────────────
  // MENU DO USUÁRIO — dropdown ao lado do botão "Sair"
  // ───────────────────────────────────────────────────────────────────

  function _buildMenuItems() {
    const ui = document.getElementById('userInterface');
    if (!ui) return;

    // Wrapper com posição relativa para o dropdown
    const wrap = document.createElement('div');
    wrap.style.cssText = 'position:relative;';

    // Botão hambúrguer
    const btn = document.createElement('button');
    btn.id = 'feriasMenuBtn';
    btn.innerHTML = '&#9776;'; // ☰
    btn.title = 'Menu';
    _applyTopBarBtnStyle(btn);

    // Dropdown
    const drop = document.createElement('div');
    drop.id = 'feriasMenuDrop';
    drop.style.cssText = `
      display:none;position:absolute;top:calc(100% + 6px);right:0;min-width:210px;
      background:#fff;border:1px solid #dce3ec;border-radius:10px;
      box-shadow:0 6px 20px rgba(0,0,0,.18);z-index:9500;overflow:hidden;`;

    _addDropItem(drop, '🏖️', 'Marcar férias', _openCalendar);

    if (userHasPermission('coordenador')) {
      _addDropSep(drop);
      _addDropItem(drop, '✅', 'Aprovar férias', _openApprovals);
    }

    // SAP e DER acessos
    if (userHasPermission('admin')) {
      _addDropSep(drop);
      _addDropItem(drop, '⚙', 'Cadastrar ação SAP', function() {
        _activateTab('scrapper');
        drop.style.display = 'none';
      });
    }

    if (userHasPermission('tecnico')) {
      if (!userHasPermission('admin')) _addDropSep(drop);
      _addDropItem(drop, '📋', 'Protocolar pedido DER', function() {
        _activateTab('protocolar-der');
        drop.style.display = 'none';
      });
    }

    // Separador + Sair
    _addDropSep(drop);
    _addDropItem(drop, '🚪', 'Sair', function() {
      if (confirm('Deseja realmente sair do sistema?')) {
        localStorage.removeItem('userSession');
        window.location.href = 'login.html';
      }
    });

    btn.addEventListener('click', e => {
      e.stopPropagation();
      drop.style.display = drop.style.display === 'block' ? 'none' : 'block';
    });
    document.addEventListener('click', () => { drop.style.display = 'none'; });

    wrap.appendChild(btn);
    wrap.appendChild(drop);
    ui.appendChild(wrap);
  }

  /** Ativa uma aba pelo data-tab */
  function _activateTab(tabName) {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
    const tabBtn = document.querySelector(`[data-tab="${tabName}"]`);
    if (tabBtn) tabBtn.classList.add('active');
    const tabContent = document.getElementById(tabName + '-tab');
    if (tabContent) tabContent.classList.add('active');
    if (typeof toggleEmailsPanel === 'function') toggleEmailsPanel(false);
    if (typeof updateOrgTabsState === 'function') updateOrgTabsState();
  }

  function _addDropSep(parent) {
    const sep = document.createElement('div');
    sep.style.cssText = 'height:1px;background:#eee;';
    parent.appendChild(sep);
  }

  function _applyTopBarBtnStyle(el) {
    el.style.cssText = `
      background:rgba(255,255,255,.2);border:1px solid rgba(255,255,255,.3);
      color:#fff;padding:6px 12px;border-radius:6px;cursor:pointer;
      font-size:15px;font-weight:700;transition:background .2s;`;
    el.addEventListener('mouseover', () => el.style.background = 'rgba(255,255,255,.3)');
    el.addEventListener('mouseout',  () => el.style.background = 'rgba(255,255,255,.2)');
  }

  function _addDropItem(parent, icon, label, onClick) {
    const item = document.createElement('div');
    item.style.cssText = `
      padding:11px 16px;cursor:pointer;font-size:13px;color:#333;
      display:flex;align-items:center;gap:10px;transition:background .15s;`;
    item.innerHTML = `<span style="font-size:16px">${icon}</span><span>${label}</span>`;
    item.addEventListener('mouseover', () => item.style.background = '#f0f8f4');
    item.addEventListener('mouseout',  () => item.style.background = '');
    item.addEventListener('click', onClick);
    parent.appendChild(item);
  }

  // ───────────────────────────────────────────────────────────────────
  // HTML INJETADO
  // ───────────────────────────────────────────────────────────────────

  function _injectHTML() {
    document.body.insertAdjacentHTML('beforeend', `

    <!-- ══ OVERLAY: CALENDÁRIO ══════════════════════════════════════ -->
    <div id="fCal" class="f-overlay" style="display:none">
      <div class="f-panel f-cal-panel">

        <div class="f-header">
          <h2> Calendário de Férias</h2>
          <span></span>
        </div>

        <div class="f-cal-body">
          <div class="f-month-nav">
            <button class="f-nav-btn" id="fPrev">‹</button>
            <span   class="f-month-lbl" id="fMonthLbl"></span>
            <button class="f-nav-btn" id="fNext">›</button>
          </div>

          <div class="f-grid" id="fGrid">
            <div class="f-wday">Dom</div><div class="f-wday">Seg</div>
            <div class="f-wday">Ter</div><div class="f-wday">Qua</div>
            <div class="f-wday">Qui</div><div class="f-wday">Sex</div>
            <div class="f-wday">Sáb</div>
            <!-- dias renderizados via JS em #fDays -->
          </div>
          <div id="fDays" class="f-days-container"></div>

          <div class="f-legend">
            <span class="f-ldot" style="background:${STATUS_COLOR.pending}"></span>Aguardando
            <span class="f-ldot" style="background:${STATUS_COLOR.approved}"></span>Aprovado
            <span class="f-ldot" style="background:${STATUS_COLOR.in_progress}"></span>Em férias
          </div>
        </div>

        <div class="f-sidebar">
          <h4>Solicitações ativas</h4>
          <div id="fSideList" class="f-side-list"></div>
        </div>

      </div>
    </div>

    <!-- ══ MODAL: NOVA SOLICITAÇÃO ══════════════════════════════════ -->
    <div id="fReqModal" class="f-modal-bg" style="display:none">
      <div class="f-modal">
        <div class="f-header">
          <h3> Marcar Férias </h3>
          <span></span>
        </div>
        <div class="f-modal-body">
          <div class="f-row"><label>Usuário</label><div id="fReqUser" class="f-val"></div></div>
          <div class="f-row"><label>Matrícula</label><div id="fReqMat" class="f-val"></div></div>
          <div class="f-row">
            <label>Início *</label>
            <input type="date" id="fReqStart" class="f-input">
          </div>
          <div class="f-row" id="fReqDaysRow">
            <label>Dias *</label>
            <div id="fReqDaysFixed" style="display:none">
              <strong>15 dias</strong>
              <small style="color:#888;margin-left:8px"></small>
            </div>
            <input type="number" id="fReqDays" class="f-input" min="1" max="30" placeholder="1 – 30">
          </div>
          <div class="f-row">
            <label>Término</label>
            <div id="fReqEnd" class="f-val f-end-val">—</div>
          </div>
          <div id="fReqErr" class="f-error" style="display:none"></div>
        </div>
        <div class="f-modal-foot">
          <button id="fReqCancel" class="f-btn f-btn-sec">Cancelar</button>
          <button id="fReqSubmit" class="f-btn f-btn-pri">🏖️ Solicitar</button>
        </div>
      </div>
    </div>

    <!-- ══ OVERLAY: APROVAÇÕES ══════════════════════════════════════ -->
    <div id="fApprOvl" class="f-overlay" style="display:none">
      <div class="f-panel f-appr-panel">

        <div class="f-header">
          <h2>✅ Aprovar Férias</h2>
          <span></span>
        </div>

        <div class="f-appr-filters">
          <select id="fApprStatus" class="f-input" style="width:170px">
            <option value="">Todos os status</option>
            <option value="pending" selected>Aguardando</option>
            <option value="approved">Aprovados</option>
            <option value="rejected">Rejeitados</option>
            <option value="in_progress">Em férias</option>
          </select>
          <input type="text" id="fApprName" class="f-input" placeholder="Filtrar por nome…" style="flex:1;min-width:140px">
          <button id="fApprFilter" class="f-btn f-btn-sec">Filtrar</button>
        </div>

        <div id="fApprList" class="f-appr-list"></div>

      </div>
    </div>

    <!-- ══ MODAL: EDITAR PERÍODO ════════════════════════════════════ -->
    <div id="fEditModal" class="f-modal-bg" style="display:none">
      <div class="f-modal">
        <div class="f-header">
          <h3>✏️ Editar Período</h3>
          <span></span>
        </div>
        <div class="f-modal-body">
          <input type="hidden" id="fEditId">
          <div class="f-row"><label>Funcionário</label><div id="fEditName" class="f-val"></div></div>
          <div class="f-row"><label>Novo início *</label><input type="date" id="fEditStart" class="f-input"></div>
          <div class="f-row"><label>Novo término *</label><input type="date" id="fEditEnd" class="f-input"></div>
          <div class="f-row"><label>Nota</label><input type="text" id="fEditNote" class="f-input" placeholder="Opcional"></div>
          <div id="fEditErr" class="f-error" style="display:none"></div>
        </div>
        <div class="f-modal-foot">
          <button id="fEditCancel" class="f-btn f-btn-sec">Cancelar</button>
          <button id="fEditSave"   class="f-btn f-btn-pri">Salvar</button>
        </div>
      </div>
    </div>

    <!-- ══ TOAST CONTAINER ══════════════════════════════════════════ -->
    <div id="fToasts" style="
      position:fixed;bottom:24px;right:24px;z-index:99999;
      display:flex;flex-direction:column;gap:8px;pointer-events:none;"></div>
    `);
  }

  // ───────────────────────────────────────────────────────────────────
  // BIND — tudo de uma vez
  // ───────────────────────────────────────────────────────────────────

  function _bindAll() {
    // Fechar ao clicar no backdrop do modal
    ['fReqModal', 'fEditModal'].forEach(id => {
      document.getElementById(id).addEventListener('click', e => {
        if (e.target.id === id) e.target.style.display = 'none';
      });
    });

    // Fechar overlays ao clicar fora do painel (no overlay de fundo)
    ['fCal', 'fApprOvl'].forEach(id => {
      const overlay = document.getElementById(id);
      if (overlay) {
        overlay.addEventListener('click', e => {
          // Só fecha se o clique foi diretamente no overlay (fundo), não nos elementos internos
          if (e.target === overlay) overlay.style.display = 'none';
        });
      }
    });

    // ESC fecha qualquer overlay/modal aberto
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        ['fEditModal', 'fReqModal', 'fApprOvl', 'fCal'].forEach(id => {
          const el = document.getElementById(id);
          if (el && el.style.display !== 'none') el.style.display = 'none';
        });
      }
    });

    // Calendário: navegação de meses
    document.getElementById('fPrev').addEventListener('click', async () => {
      _month = _addMonths(_month, -1);
      await _loadCalendar();
    });
    document.getElementById('fNext').addEventListener('click', async () => {
      _month = _addMonths(_month, 1);
      await _loadCalendar();
    });

    // Modal solicitação
    document.getElementById('fReqCancel').addEventListener('click', () => _hide('fReqModal'));
    document.getElementById('fReqSubmit').addEventListener('click', _submitRequest);
    document.getElementById('fReqStart').addEventListener('change', _updateEndPreview);
    document.getElementById('fReqDays').addEventListener('input',  _updateEndPreview);

    // Aprovações
    document.getElementById('fApprFilter').addEventListener('click', _loadApprovals);
    document.getElementById('fApprStatus').addEventListener('change', _loadApprovals);
    document.getElementById('fApprName').addEventListener('keydown', e => {
      if (e.key === 'Enter') _loadApprovals();
    });

    // Modal editar
    document.getElementById('fEditCancel').addEventListener('click', () => _hide('fEditModal'));
    document.getElementById('fEditSave').addEventListener('click', _saveEdit);
  }

  // ───────────────────────────────────────────────────────────────────
  // CALENDÁRIO
  // ───────────────────────────────────────────────────────────────────

  async function _openCalendar() {
    _show('fCal');
    await _loadCalendar();
    await _loadSidebar();
  }

  async function _loadCalendar() {
    document.getElementById('fMonthLbl').textContent = _fmtMonth(_month);
    try {
      const r = await fetch(`/api/ferias/calendar?month=${_month}`);
      const d = await r.json();
      _calData = {};
      (d.calendar || []).forEach(e => { _calData[e.date] = e.events; });
    } catch (e) { console.error('[ferias] calendar error', e); }
    _renderGrid();
  }

  function _renderGrid() {
    const container = document.getElementById('fDays');
    container.innerHTML = '';

    const [y, m]  = _month.split('-').map(Number);
    const firstDow = new Date(y, m - 1, 1).getDay();   // 0=Dom
    const total    = new Date(y, m, 0).getDate();
    const today    = _todayFull();
    const myMat    = (getUserMatricula() || '').toUpperCase();

    // Células vazias para alinhar o primeiro dia
    for (let i = 0; i < firstDow; i++) {
      const b = document.createElement('div');
      b.className = 'f-day f-day-empty';
      container.appendChild(b);
    }

    for (let d = 1; d <= total; d++) {
      const dt     = `${_month}-${String(d).padStart(2, '0')}`;
      const events = _calData[dt] || [];
      const isToday = dt === today;
      const myEv   = events.find(e => e.matricula?.toUpperCase() === myMat);

      const cell = document.createElement('div');
      cell.className = 'f-day' + (isToday ? ' f-day-today' : '');
      if (myEv?.status === 'in_progress') cell.classList.add('f-day-mine');

      const dots = events.slice(0, 5).map(e => {
        const c = STATUS_COLOR[e.status] || '#aaa';
        return `<span class="f-dot" style="background:${c}" title="${_esc(e.name)} — ${STATUS_LABEL[e.status] || e.status}"></span>`;
      }).join('');

      cell.innerHTML = `
        <div class="f-daynum">${d}</div>
        <div class="f-dots">${dots}</div>
        ${myEv?.status === 'in_progress' ? '<div class="f-on-vac">🏖️</div>' : ''}
      `;

      cell.addEventListener('click', () => _openRequestModal(dt));
      container.appendChild(cell);
    }
  }

  // ───────────────────────────────────────────────────────────────────
  // SIDEBAR
  // ───────────────────────────────────────────────────────────────────

  async function _loadSidebar() {
    try {
      const r = await fetch('/api/ferias');
      const d = await r.json();
      _sideList = (d.requests || []).filter(r => r.status !== 'expired');
    } catch (_) { _sideList = []; }
    _renderSidebar();
  }

  function _renderSidebar() {
    const el = document.getElementById('fSideList');
    if (!el) return;

    if (!_sideList.length) {
      el.innerHTML = '<div class="f-empty">Nenhuma solicitação ativa.</div>';
      return;
    }

    el.innerHTML = '';
    [..._sideList]
      .sort((a, b) => a.start_date.localeCompare(b.start_date))
      .forEach(r => {
        const c   = STATUS_COLOR[r.status] || '#ccc';
        const div = document.createElement('div');
        div.className = 'f-sb-item';
        div.style.borderLeft = `4px solid ${c}`;
        div.innerHTML = `
          <div class="f-sb-name">${_esc(r.name)}</div>
          <div class="f-sb-period">${_fmtDateBR(r.start_date)} → ${_fmtDateBR(r.end_date)} (${r.days}d)</div>
          <div class="f-sb-status" style="color:${c}">${STATUS_LABEL[r.status] || r.status}</div>
        `;
        el.appendChild(div);
      });
  }

  // ───────────────────────────────────────────────────────────────────
  // MODAL DE SOLICITAÇÃO
  // ───────────────────────────────────────────────────────────────────

  function _openRequestModal(dateStr) {
    const user = getCurrentUser() || {};
    const mat  = user.matricula || '';

    document.getElementById('fReqUser').textContent  = user.nome || mat || '—';
    document.getElementById('fReqMat').textContent   = mat;
    document.getElementById('fReqStart').value       = dateStr;
    document.getElementById('fReqErr').style.display = 'none';
    document.getElementById('fReqEnd').textContent   = '—';

    const isE = mat.toUpperCase().includes('E');
    document.getElementById('fReqDaysFixed').style.display = isE ? 'block' : 'none';
    document.getElementById('fReqDays').style.display      = isE ? 'none'  : 'block';
    document.getElementById('fReqDays').value = '';

    if (isE) _updateEndPreview();   // mostra 15 dias automaticamente

    _show('fReqModal');
  }

  function _updateEndPreview() {
    const start = document.getElementById('fReqStart').value;
    const mat   = (getUserMatricula() || '').toUpperCase();
    const days  = mat.includes('E') ? 15 : parseInt(document.getElementById('fReqDays').value, 10);
    const el    = document.getElementById('fReqEnd');

    if (start && days > 0) {
      const d = new Date(start + 'T12:00:00Z');
      d.setUTCDate(d.getUTCDate() + days - 1);
      const dd = String(d.getUTCDate()).padStart(2,'0');
      const mm = String(d.getUTCMonth()+1).padStart(2,'0');
      const yyyy = d.getUTCFullYear();
      el.textContent = `${dd}/${mm}/${yyyy}`;
      el.style.color = 'var(--primary, #1a5e38)';
    } else {
      el.textContent = '—';
      el.style.color = '';
    }
  }

  async function _submitRequest() {
    const user  = getCurrentUser() || {};
    const mat   = user.matricula || '';
    const mUp   = mat.toUpperCase();
    const start = document.getElementById('fReqStart').value;
    const days  = mUp.includes('E') ? 15 : parseInt(document.getElementById('fReqDays').value, 10);
    const errEl = document.getElementById('fReqErr');

    errEl.style.display = 'none';
    if (!start)         { _showErr(errEl, 'Selecione a data de início.');        return; }
    if (!days || days < 1) { _showErr(errEl, 'Informe um número de dias válido.'); return; }

    const btn = document.getElementById('fReqSubmit');
    btn.disabled = true; btn.textContent = 'Enviando…';

    try {
      const resp   = await fetch('/api/ferias/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id:    mat || 'unknown',
          name:       user.nome || mat || 'Desconhecido',
          matricula:  mat,
          start_date: start,
          days,
        }),
      });
      const result = await resp.json();

      if (result.ok) {
        _hide('fReqModal');
        _showToast('🏖️ Solicitação enviada! Aguardando aprovação.', 'success');
        await _loadCalendar();
        await _loadSidebar();
      } else {
        _showErr(errEl, result.error || 'Erro ao enviar.');
      }
    } catch (e) {
      _showErr(errEl, 'Erro de conexão: ' + e.message);
    } finally {
      btn.disabled = false; btn.textContent = '🏖️ Solicitar';
    }
  }

  // ───────────────────────────────────────────────────────────────────
  // APROVAÇÕES
  // ───────────────────────────────────────────────────────────────────

  async function _openApprovals() {
    _show('fApprOvl');
    await _loadApprovals();
  }

  async function _loadApprovals() {
    const status = document.getElementById('fApprStatus').value;
    const name   = document.getElementById('fApprName').value.toLowerCase().trim();
    const qs     = status ? `?status=${status}` : '';

    try {
      const r    = await fetch(`/api/ferias${qs}`);
      const data = await r.json();
      let list   = data.requests || [];
      if (name) list = list.filter(r => r.name.toLowerCase().includes(name));
      _renderApprovals(list);
    } catch (e) {
      document.getElementById('fApprList').innerHTML =
        `<div class="f-error">Erro: ${e.message}</div>`;
    }
  }

  function _renderApprovals(list) {
    const container = document.getElementById('fApprList');

    if (!list.length) {
      container.innerHTML = '<div class="f-empty">Nenhuma solicitação.</div>';
      return;
    }

    container.innerHTML = '';
    list.forEach(r => {
      const c    = STATUS_COLOR[r.status] || '#ccc';
      const card = document.createElement('div');
      card.className = 'f-appr-card';
      card.style.borderLeft = `4px solid ${c}`;

      const canAct   = r.status === 'pending';
      const canEdit  = ['pending', 'approved', 'in_progress'].includes(r.status);
      const actionsHTML = canAct ? `
        <div class="f-appr-actions">
          <input class="f-input f-comment" id="fcmt_${r.id}" placeholder="Comentário (opcional)">
          <button class="f-btn f-btn-ok"  data-id="${r.id}" data-act="approve">✔ Aprovar</button>
          <button class="f-btn f-btn-bad" data-id="${r.id}" data-act="reject" >✘ Rejeitar</button>
          <button class="f-btn f-btn-sec" data-id="${r.id}" data-act="edit"   >✏️ Editar</button>
        </div>` : (canEdit ? `
        <div class="f-appr-actions">
          <button class="f-btn f-btn-sec" data-id="${r.id}" data-act="edit">✏️ Editar período</button>
        </div>` : '');

      const hist = (r.history || []).slice(-3).map(h =>
        `<div class="f-hist">${h.action} por ${_esc(h.by)} em ${_fmtDateBR(h.at.slice(0,10))}${h.note ? ' — '+_esc(h.note):''}</div>`
      ).join('');

      card.innerHTML = `
        <div class="f-appr-top">
          <span class="f-appr-nm">${_esc(r.name)}</span>
          <span class="f-appr-mat">${_esc(r.matricula)}</span>
          <span class="f-appr-st" style="color:${c}">${STATUS_LABEL[r.status] || r.status}</span>
        </div>
        <div class="f-appr-period">📅 ${_fmtDateBR(r.start_date)} → ${_fmtDateBR(r.end_date)} (${r.days} dias)</div>
        ${r.approver_comment ? `<div class="f-appr-cmt">💬 ${_esc(r.approver_comment)}</div>` : ''}
        ${hist}
        ${actionsHTML}
      `;
      container.appendChild(card);
    });

    // Bind botões de ação
    container.querySelectorAll('[data-act]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id  = btn.dataset.id;
        const act = btn.dataset.act;
        if (act === 'edit') {
          const req = list.find(r => r.id === id);
          if (req) _openEditModal(req);
        } else {
          _doAction(id, act);
        }
      });
    });
  }

  async function _doAction(requestId, action) {
    const user    = getCurrentUser() || {};
    const comment = (document.getElementById(`fcmt_${requestId}`)?.value || '').trim();

    try {
      const resp   = await fetch('/api/ferias/approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          request_id:      requestId,
          approver_id:     user.matricula || 'unknown',
          approver_perfil: user.perfil    || '',
          action,
          comment: comment || undefined,
        }),
      });
      const result = await resp.json();
      if (result.ok) {
        _showToast(action === 'approve' ? '✔ Aprovado!' : '✘ Rejeitado.', action === 'approve' ? 'success' : 'error');
        await _loadApprovals();
      } else {
        _showToast('Erro: ' + (result.error || 'falha'), 'error');
      }
    } catch (e) {
      _showToast('Erro de conexão: ' + e.message, 'error');
    }
  }

  // ───────────────────────────────────────────────────────────────────
  // MODAL EDITAR PERÍODO
  // ───────────────────────────────────────────────────────────────────

  function _openEditModal(req) {
    document.getElementById('fEditId').value           = req.id;
    document.getElementById('fEditName').textContent   = req.name;
    document.getElementById('fEditStart').value        = req.start_date;
    document.getElementById('fEditEnd').value          = req.end_date;
    document.getElementById('fEditNote').value         = '';
    document.getElementById('fEditErr').style.display  = 'none';
    _show('fEditModal');
  }

  async function _saveEdit() {
    const user     = getCurrentUser() || {};
    const id       = document.getElementById('fEditId').value;
    const newStart = document.getElementById('fEditStart').value;
    const newEnd   = document.getElementById('fEditEnd').value;
    const note     = document.getElementById('fEditNote').value.trim();
    const errEl    = document.getElementById('fEditErr');

    errEl.style.display = 'none';
    if (!newStart || !newEnd) { _showErr(errEl, 'Preencha início e término.'); return; }
    if (newEnd < newStart)    { _showErr(errEl, 'Término deve ser após o início.'); return; }

    const btn = document.getElementById('fEditSave');
    btn.disabled = true;

    try {
      const resp   = await fetch('/api/ferias/edit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          request_id:      id,
          approver_id:     user.matricula || 'unknown',
          approver_perfil: user.perfil    || '',
          new_start: newStart, new_end: newEnd, note: note || undefined,
        }),
      });
      const result = await resp.json();
      if (result.ok) {
        _hide('fEditModal');
        _showToast('✔ Período atualizado.', 'success');
        await _loadApprovals();
      } else {
        _showErr(errEl, result.error || 'Erro ao salvar.');
      }
    } catch (e) {
      _showErr(errEl, 'Erro: ' + e.message);
    } finally {
      btn.disabled = false;
    }
  }

  // ───────────────────────────────────────────────────────────────────
  // WEBSOCKET
  // ───────────────────────────────────────────────────────────────────

  function _connectWS() {
    try {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      _ws = new WebSocket(`${proto}://${location.host}`);

      _ws.onmessage = async ev => {
        let msg;
        try { msg = JSON.parse(ev.data); } catch (_) { return; }

        const user   = getCurrentUser() || {};
        const perfil = user.perfil || '';
        const myMat  = (user.matricula || '').toUpperCase();

        if (msg.type === 'ferias-new-request') {
          if (['admin','coordenador'].includes(perfil))
            _showToast(`🔔 ${msg.payload.message}`, 'info');
          if (document.getElementById('fCal').style.display !== 'none') {
            await _loadCalendar(); await _loadSidebar();
          }
        }

        if (msg.type === 'ferias-status-update') {
          const req = msg.payload.request;
          const reqMat = (req.matricula || '').toUpperCase();
          if (reqMat === myMat)
            _showToast(`🏖️ ${msg.payload.message}`, req.status === 'approved' ? 'success' : 'info');
          if (document.getElementById('fCal').style.display !== 'none')
            { await _loadCalendar(); await _loadSidebar(); }
          if (document.getElementById('fApprOvl').style.display !== 'none')
            await _loadApprovals();
        }
      };

      _ws.onclose = () => setTimeout(_connectWS, 5000);
    } catch (e) {
      console.warn('[ferias] WS indisponível:', e.message);
    }
  }

  // ───────────────────────────────────────────────────────────────────
  // ESTILOS INJETADOS
  // ───────────────────────────────────────────────────────────────────

  function _injectStyles() {
    if (document.getElementById('feriasStyles')) return;
    const s = document.createElement('style');
    s.id = 'feriasStyles';
    s.textContent = `
    @keyframes fToastIn { from{opacity:0;transform:translateY(8px)} to{opacity:1;transform:none} }

    /* ── Overlay ───────────────────────────────────────────── */
    .f-overlay {
      position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:9000;
      display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box;
    }
    .f-panel {
      background:#fff;border-radius:14px;overflow:hidden;
      box-shadow:0 12px 40px rgba(0,0,0,.25);
      max-height:calc(100vh - 32px);display:flex;flex-direction:column;
    }
    .f-cal-panel  { width:100%;max-width:880px;flex-direction:row;align-items:stretch; }
    .f-appr-panel { width:100%;max-width:760px; }

    @media(max-width:640px){
      .f-cal-panel { flex-direction:column;max-width:100%; }
    }

    /* ── Header ────────────────────────────────────────────── */
    .f-header {
      display:flex;align-items:center;justify-content:space-between;
      padding:14px 18px;background:var(--primary,#1a5e38);color:#fff;flex-shrink:0;
    }
    .f-header h2,.f-header h3 { margin:0;font-size:15px;font-weight:700; }

    /* ── Corpo calendário ──────────────────────────────────── */
    .f-cal-body {
      flex:1;padding:16px;overflow-y:auto;min-width:0;box-sizing:border-box;
    }
    .f-month-nav {
      display:flex;align-items:center;justify-content:center;gap:14px;margin-bottom:12px;
    }
    .f-nav-btn {
      background:var(--primary,#1a5e38);color:#fff;border:none;
      width:30px;height:30px;border-radius:6px;font-size:18px;cursor:pointer;
      display:flex;align-items:center;justify-content:center;transition:background .15s;
    }
    .f-nav-btn:hover { background:#14482b; }
    .f-month-lbl { font-size:15px;font-weight:700;color:#222;min-width:175px;text-align:center; }

    /* ── Grid de dias (7 colunas fixas) ────────────────────── */
    .f-grid {
      display:grid;grid-template-columns:repeat(7,1fr);gap:3px;margin-bottom:3px;
    }
    .f-wday {
      text-align:center;font-size:10px;font-weight:700;color:#888;
      text-transform:uppercase;padding:3px 0;letter-spacing:.3px;
    }
    .f-days-container {
      display:grid;grid-template-columns:repeat(7,1fr);gap:3px;
    }
    .f-day {
      border:1px solid #edf0f5;border-radius:6px;padding:5px 4px 3px;
      min-height:52px;cursor:pointer;transition:background .15s,border-color .15s;
      box-sizing:border-box;overflow:hidden;
    }
    .f-day:hover { background:#f0f8f4;border-color:var(--primary,#1a5e38); }
    .f-day-empty { border:none;cursor:default;background:transparent !important; }
    .f-day-today { border-color:var(--primary,#1a5e38)!important;background:#eef6ee; }
    .f-day-mine  { background:#d4f5e2!important; }
    .f-daynum    { font-size:12px;font-weight:600;color:#333;margin-bottom:3px; }
    .f-dots      { display:flex;flex-wrap:wrap;gap:3px; }
    .f-dot       { width:7px;height:7px;border-radius:50%;display:inline-block;flex-shrink:0; }
    .f-on-vac    { font-size:10px;font-weight:700;color:var(--primary,#1a5e38);margin-top:1px; }
    .f-legend {
      display:flex;align-items:center;gap:8px;margin-top:10px;
      font-size:11px;color:#666;flex-wrap:wrap;
    }
    .f-ldot { width:9px;height:9px;border-radius:50%;display:inline-block;flex-shrink:0; }

    /* ── Sidebar ───────────────────────────────────────────── */
    .f-sidebar {
      width:230px;min-width:210px;border-left:1px solid #edf0f5;
      display:flex;flex-direction:column;flex-shrink:0;
    }
    .f-sidebar h4 {
      margin:0;padding:13px 14px 9px;font-size:11px;font-weight:700;
      text-transform:uppercase;letter-spacing:.5px;color:#555;
      border-bottom:1px solid #edf0f5;flex-shrink:0;
    }
    .f-side-list { flex:1;overflow-y:auto;padding:8px;display:flex;flex-direction:column;gap:5px; }
    .f-sb-item {
      padding:8px 10px;border-radius:7px;background:#f8fbff;
      border-left:4px solid #ccc;
    }
    .f-sb-name   { font-size:12px;font-weight:700;color:#333;word-break:break-word; }
    .f-sb-period { font-size:11px;color:#666;margin-top:2px; }
    .f-sb-status { font-size:11px;font-weight:600;margin-top:2px; }
    @media(max-width:640px){
      .f-sidebar { width:100%;border-left:none;border-top:1px solid #edf0f5; }
    }

    /* ── Modal backdrop ────────────────────────────────────── */
    .f-modal-bg {
      position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:10000;
      display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box;
    }
    .f-modal {
      background:#fff;border-radius:12px;
      box-shadow:0 12px 40px rgba(0,0,0,.3);width:100%;max-width:460px;overflow:hidden;
    }
    .f-modal-body {
      padding:18px;display:flex;flex-direction:column;gap:12px;
    }
    .f-row { display:flex;align-items:center;gap:12px; }
    .f-row label {
      font-size:11px;font-weight:700;color:#555;
      text-transform:uppercase;letter-spacing:.3px;min-width:100px;flex-shrink:0;
    }
    .f-val { font-size:13px;color:#222;font-weight:500; }
    .f-end-val { font-size:15px;font-weight:700;color:var(--primary,#1a5e38); }
    .f-modal-foot {
      padding:12px 18px;display:flex;justify-content:flex-end;gap:10px;
      border-top:1px solid #edf0f5;background:#f8fbff;
    }

    /* ── Input ─────────────────────────────────────────────── */
    .f-input {
      padding:7px 10px;border:1px solid #cdd6e2;border-radius:6px;
      font-size:13px;font-family:inherit;color:#222;background:#fff;
      transition:border-color .2s;box-sizing:border-box;
    }
    .f-input:focus {
      outline:none;border-color:var(--primary,#1a5e38);
      box-shadow:0 0 0 3px rgba(26,94,56,.1);
    }

    /* ── Botões ────────────────────────────────────────────── */
    .f-btn {
      padding:8px 16px;border:none;border-radius:7px;
      font-size:13px;font-weight:700;cursor:pointer;
      transition:filter .15s,transform .1s;white-space:nowrap;
    }
    .f-btn:hover:not(:disabled) { filter:brightness(.9);transform:translateY(-1px); }
    .f-btn:disabled { opacity:.55;cursor:not-allowed;transform:none!important; }
    .f-btn-pri { background:var(--primary,#1a5e38);color:#fff; }
    .f-btn-sec { background:#e8edf2;color:#444; }
    .f-btn-ok  { background:#27ae60;color:#fff; }
    .f-btn-bad { background:#e74c3c;color:#fff; }

    /* ── Erro ──────────────────────────────────────────────── */
    .f-error {
      background:#fdecea;border:1px solid #f5c6cb;border-radius:7px;
      padding:8px 12px;font-size:12px;color:#c0392b;font-weight:600;word-break:break-word;
    }
    .f-empty { color:#aaa;font-size:13px;text-align:center;padding:24px; }

    /* ── Aprovações ────────────────────────────────────────── */
    .f-appr-filters {
      display:flex;align-items:center;gap:10px;padding:12px 16px;
      border-bottom:1px solid #edf0f5;flex-wrap:wrap;flex-shrink:0;background:#f8fbff;
    }
    .f-appr-list {
      flex:1;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:10px;
    }
    .f-appr-card {
      border:1px solid #e8edf2;border-radius:10px;padding:14px 16px;
      background:#fff;border-left:4px solid #ccc;
    }
    .f-appr-top { display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px; }
    .f-appr-nm  { font-size:14px;font-weight:700;color:#222;flex:1;min-width:100px; }
    .f-appr-mat { font-size:11px;color:#888;background:#f0f4f8;padding:2px 7px;border-radius:4px; }
    .f-appr-st  { font-size:12px;font-weight:700; }
    .f-appr-period { font-size:13px;color:#555;margin-bottom:4px; }
    .f-appr-cmt    { font-size:12px;color:#777;font-style:italic;margin:3px 0; }
    .f-hist { font-size:11px;color:#aaa;margin:1px 0; }
    .f-appr-actions {
      display:flex;align-items:center;gap:8px;flex-wrap:wrap;
      margin-top:10px;padding-top:10px;border-top:1px solid #f0f4f8;
    }
    .f-comment { font-size:12px!important;padding:5px 8px!important;flex:1;min-width:100px; }
    `;
    document.head.appendChild(s);
  }

  // ───────────────────────────────────────────────────────────────────
  // TOAST
  // ───────────────────────────────────────────────────────────────────

  function _showToast(msg, type = 'info') {
    const c = document.getElementById('fToasts');
    if (!c) return;
    const colors = { success:'#27ae60', error:'#c0392b', info:'#2980b9', warning:'#f39c12' };
    const t = document.createElement('div');
    t.style.cssText = `
      background:${colors[type]||'#333'};color:#fff;padding:11px 16px;
      border-radius:8px;font-size:13px;font-weight:600;max-width:300px;
      box-shadow:0 4px 12px rgba(0,0,0,.25);pointer-events:all;
      animation:fToastIn .2s ease;word-break:break-word;`;
    t.textContent = msg;
    c.appendChild(t);
    setTimeout(() => { t.style.transition='opacity .3s'; t.style.opacity='0'; setTimeout(()=>t.remove(),300); }, 4500);
  }

  // ───────────────────────────────────────────────────────────────────
  // HELPERS
  // ───────────────────────────────────────────────────────────────────

  function _show(id) { document.getElementById(id).style.display = 'flex'; }
  function _hide(id) { document.getElementById(id).style.display = 'none'; }
  function _showErr(el, msg) { el.textContent = msg; el.style.display = 'block'; }
  function _esc(s) {
    return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  }
  function _todayFull() { return new Date().toISOString().slice(0,10); }
  function _todayYM()   { return new Date().toISOString().slice(0,7); }
  function _addMonths(ym, d) {
    const [y,m] = ym.split('-').map(Number);
    const nd = new Date(y, m-1+d, 1);
    return `${nd.getFullYear()}-${String(nd.getMonth()+1).padStart(2,'0')}`;
  }
  function _fmtMonth(ym) {
    const [y,m] = ym.split('-').map(Number);
    return ['Janeiro','Fevereiro','Março','Abril','Maio','Junho',
            'Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'][m-1] + ' ' + y;
  }

  /** Converte YYYY-MM-DD → dd/MM/yyyy */
  function _fmtDateBR(isoStr) {
    if (!isoStr) return '';
    // Se já veio como dd/MM/yyyy do servidor
    if (/^\d{2}\/\d{2}\/\d{4}$/.test(isoStr)) return isoStr;
    const m = isoStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return isoStr;
    return `${m[3]}/${m[2]}/${m[1]}`;
  }

  // ───────────────────────────────────────────────────────────────────
  document.addEventListener('DOMContentLoaded', init);
  window.feriasModule = { openCalendar: _openCalendar, showToast: _showToast };

})();