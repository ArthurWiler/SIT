// renderer.js
let data = { headers: [], rows: [] };
let statuses = {};
let selected = null;
let currentSituacaoFilter = '';
let currentStatusFilter = '';
let currentAcaoFilter = '';
let filterDropdowns = { situacao: null, status: null, acao: null };
let currentOrg = null;
let summaryChart = null;
let orgs = [];
let orgMap = {};

function log(...args) { console.log('[renderer]', ...args); }

function getRowsForCurrentOrg() {
  if (!currentOrg) return data.rows || [];
  return orgMap[currentOrg] || [];
}

function detectActiveTab() {
  const t = document.querySelector('.tab.active');
  return t ? t.getAttribute('data-tab') : null;
}

// Verificar sessão do usuário
function checkUserSession() {
  const sessionData = localStorage.getItem('userSession');
  
  if (!sessionData) {
    redirectToLogin();
    return null;
  }

  try {
    const session = JSON.parse(sessionData);
    
    // Validar estrutura da sessão
    if (!session.matricula || session.primeiroAcesso === true) {
      redirectToLogin();
      return null;
    }

    return session;
  } catch (e) {
    console.error('Erro ao ler sessão:', e);
    redirectToLogin();
    return null;
  }
}

function redirectToLogin() {
  localStorage.removeItem('userSession');
  window.location.href = 'login.html';
}

// Obter dados do usuário atual
function getCurrentUser() {
  return checkUserSession();
}

// Obter username para compatibilidade
function getCurrentUsername() {
  const user = getCurrentUser();
  return user ? (user.nome || user.matricula) : 'unknown';
}

// Obter matrícula do usuário
function getUserMatricula() {
  const user = getCurrentUser();
  return user ? user.matricula : null;
}

// Obter perfil do usuário
function getUserPerfil() {
  const user = getCurrentUser();
  return user ? user.perfil : null;
}

// Verificar se usuário tem permissão
function userHasPermission(requiredPerfil) {
  const perfil = getUserPerfil();
  
  const hierarquia = {
    'admin': 4,
    'coordenador': 3,
    'tecnico': 2,
    'visualizacao': 1
  };
  
  return hierarquia[perfil] >= hierarquia[requiredPerfil];
}

// Verificar sessão ao carregar
const CURRENT_USER = checkUserSession();
if (!CURRENT_USER) {
  throw new Error('Usuário não autenticado');
}

console.log('[AUTH] Usuário autenticado:', CURRENT_USER.nome || CURRENT_USER.matricula, `(${CURRENT_USER.perfil})`);

// ==========================================
// INTERFACE DE USUÁRIO
// ==========================================

// Adicionar informações do usuário e menu hambúrguer
function addUserInterface() {
  const topBar = document.querySelector('.top-bar');
  if (!topBar || document.getElementById('userInterface')) return;

  const userInterface = document.createElement('div');
  userInterface.id = 'userInterface';
  userInterface.style.marginLeft = 'auto';
  userInterface.style.display = 'flex';
  userInterface.style.alignItems = 'center';
  userInterface.style.gap = '15px';
  userInterface.style.paddingRight = '10px';

  // Informações do usuário
  const userInfo = document.createElement('div');
  userInfo.style.display = 'flex';
  userInfo.style.flexDirection = 'column';
  userInfo.style.alignItems = 'flex-end';
  userInfo.style.fontSize = '13px';
  userInfo.style.color = 'white';

  const userName = document.createElement('div');
  userName.textContent = CURRENT_USER.nome || CURRENT_USER.matricula;
  userName.style.fontWeight = '600';

  const userPerfil = document.createElement('div');
  userPerfil.textContent = formatPerfil(CURRENT_USER.perfil);
  userPerfil.style.fontSize = '11px';
  userPerfil.style.opacity = '0.85';

  userInfo.appendChild(userName);
  userInfo.appendChild(userPerfil);

  userInterface.appendChild(userInfo);
  topBar.appendChild(userInterface);
}

function formatPerfil(perfil) {
  const perfis = {
    'admin': 'Administrador',
    'coordenador': 'Coordenador',
    'tecnico': 'Técnico',
    'visualizacao': 'Visualização'
  };
  return perfis[perfil] || perfil;
}

// Adicionar interface quando DOM estiver pronto
document.addEventListener('DOMContentLoaded', function() {
  addUserInterface();
  initScrapperTab();   // expõe aba Scrapper se usuário for admin
  setupTabs();

  // Resumo tab: somente admin e coordenador
  const resumoTab = document.querySelector('[data-tab="resumo"]');
  if (resumoTab) {
    if (!userHasPermission('coordenador')) {
      resumoTab.style.display = 'none';
    } else {
      resumoTab.addEventListener('click', function() {
        setTimeout(renderChart, 300);
      });
    }
  }

  // Resumo sub-tabs
  document.querySelectorAll('.resumo-subtab').forEach(st => {
    st.addEventListener('click', function() {
      document.querySelectorAll('.resumo-subtab').forEach(s => s.classList.remove('active'));
      document.querySelectorAll('.resumo-subcontent').forEach(c => { c.classList.remove('active'); c.style.display = 'none'; });
      this.classList.add('active');
      const target = document.getElementById(this.dataset.subtab);
      if (target) { target.classList.add('active'); target.style.display = 'block'; }
      if (this.dataset.subtab === 'resumo-geral') setTimeout(renderChart, 100);
      if (this.dataset.subtab === 'resumo-tecnico') loadResumoTecnico();
    });
  });

  // Resumo por Técnico filter button
  const techFilter = document.getElementById('resumoTechFilter');
  if (techFilter) techFilter.addEventListener('click', filterByTechnician);
  const techClear = document.getElementById('resumoTechClear');
  if (techClear) techClear.addEventListener('click', clearTechnicianFilter);
});

async function load() {
  try {
    const r = await fetch('/api/rows');
    const responseData = await r.json();

    // Extrair dados da resposta
    data = {
      headers: responseData.headers || [],
      rows: responseData.rows || []
    };

    const dv = responseData.dv || "DER";

    // Normalização das linhas - PRESERVANDO campos importantes
    data.headers = (data.headers || []).map(h => (h || '').replace(/^\uFEFF/, '').trim());
    data.rows = (data.rows || []).map(row => {
      const normalized = {};
      
      // Copiar headers normalizados
      (data.headers || []).forEach((h, idx) => {
        const rawKey = h;
        const bomKey = '\uFEFF' + h;
        normalized[rawKey] = row[rawKey] ?? row[bomKey] ?? row[`col_${idx+1}`] ?? '';
      });
      
      // Adicionar colunas numeradas
      for (let i = 1; i <= 7; i++) {
        normalized[`col_${i}`] = normalized[`col_${i}`] ?? '';
      }
      
      // CRÍTICO: Preservar campos importantes do server
      normalized.__process = row.__process || normalized[data.headers[0]] || normalized.col_1 || Object.values(normalized)[0] || '';
      normalized.__status = row.__status || '';
      normalized.__dv = row.__dv || dv;
      
      // NOVO: Preservar campos específicos do Outlook
      if (row.ExtractedProcesso) normalized.ExtractedProcesso = row.ExtractedProcesso;
      if (row.ExtractedNS) normalized.ExtractedNS = row.ExtractedNS;
      if (row.ActionAnalysis) normalized.ActionAnalysis = row.ActionAnalysis;
      if (row.FolderPath) normalized.FolderPath = row.FolderPath;
      if (row.Origem) normalized.Origem = row.Origem;
      if (row.__outlook) normalized.__outlook = row.__outlook;
      
      // Preservar emails e documentos
      if (row.__emails) normalized.__emails = row.__emails;
      if (row.__documents) normalized.__documents = row.__documents;
      if (row.__responsavel) normalized.__responsavel = row.__responsavel;
      
      return normalized;
    });

    // Agrupa por órgão
    orgMap = {};
    orgs = [];

    (data.rows || []).forEach(row => {
      const org = (
          row.__dv ||
          row.dv ||
          row.org ||
          (row.EntryID ? 'OUTLOOK' : null) ||
          'DER'
      );
      if (!orgMap[org]) orgMap[org] = [];
      orgMap[org].push(row);
    });

    // Lista ordenada de órgãos
    orgs = Object.keys(orgMap).sort();

    // Definir org atual
    const stored = localStorage.getItem('selectedOrg');
    currentOrg = stored && orgs.includes(stored) ? stored : (orgs[0] || null);

    renderOrgTabs();

    const s = await fetch('/api/statuses');
    statuses = await s.json();

    // Renderizar tabela e resumo
    renderTable();
    renderSummary();
    startAutoRefresh();
  } catch(e) {
    console.error('[renderer] load error', e);
    alert('Erro ao carregar dados (veja console).');
  }
}

function startAutoRefresh(intervalMs = 3000) {
  if (autoRefreshTimer) clearInterval(autoRefreshTimer);

  autoRefreshTimer = setInterval(refreshFromServer, intervalMs);
  console.log('[auto-refresh] iniciado');
}


function renderOrgTabs() {
  // Preferência: container no topo (top-bar). Se não existir, cai para left.
  let container = document.getElementById('orgTabsContainer');
  if (!container) return;

  container.innerHTML = '';

  // Botões para cada órgão
  orgs.forEach(org => {
    const btn = document.createElement('button');
    btn.className = 'org-tab';
    btn.textContent = org;
    btn.dataset.org = org;
    // Visual
    btn.style.padding = '6px 10px';
    btn.style.borderRadius = '8px';
    btn.style.border = '1px solid var(--border)';
    btn.style.background = org === currentOrg ? 'var(--primary)' : 'transparent';
    btn.style.color = org === currentOrg ? '#fff' : 'var(--primary)';
    btn.style.cursor = 'pointer';

    btn.addEventListener('click', () => {
      const activeTab = detectActiveTab();
      // Somente permitir troca quando estamos nas abas processos ou resumo
      if (activeTab === 'detalhes') {
        // desabilitado — não faz nada
        return;
      }

      if (currentOrg === org) return;
      currentOrg = org;
      localStorage.setItem('selectedOrg', org);

      // Limpar todos os filtros ao trocar de órgão
      currentSituacaoFilter = '';
      currentStatusFilter = '';
      currentAcaoFilter = '';
      
      // Remover seleções visuais dos filtros
      document.querySelectorAll('.filter-option').forEach(option => {
        option.classList.remove('selected');
      });

      // Configurar filtros apropriados para o novo órgão
      if (currentOrg === 'OUTLOOK') {
          if (document.getElementById('acaoOptions')) {
              populateAcaoFilterOptions();
          }
      } else {
          if (document.getElementById('situacaoOptions')) {
              populateSituacaoFilterOptions();
          }
      }
      populateStatusFilterOptions();
      
      // Renderizar com os novos filtros
      renderTable();
      renderSummary();
      renderOrgTabs();
    });

    container.appendChild(btn);
  });
  updateOrgTabsState();
}

function updateOrgTabsState() {
  const activeTab = detectActiveTab();
  const buttons = document.querySelectorAll('#orgTabsContainer .org-tab');
  buttons.forEach(b => {
    if (activeTab === 'detalhes') {
      b.disabled = true;
      b.style.opacity = '0.5';
      b.style.cursor = 'not-allowed';
    } else {
      b.disabled = false;
      b.style.opacity = '';
      b.style.cursor = 'pointer';
    }
  });
}

function setupTabs() {
  const tabs = document.querySelectorAll('.tab');
  tabs.forEach(tab => {
    tab.addEventListener('click', function() {
      // Remove active class de todas as tabs e conteúdos
      tabs.forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach(content => {
        content.classList.remove('active');
      });

      // Adiciona active class na tab clicada e seu conteúdo
      this.classList.add('active');
      const tabId = this.getAttribute('data-tab') + '-tab';
      document.getElementById(tabId).classList.add('active');

      // Atualiza estado dos org-tabs (somente processos/resumo permitem troca de órgão)
      updateOrgTabsState();

      // Controla painel de emails: somente exibe quando estamos na aba detalhes
      if (this.getAttribute('data-tab') === 'detalhes') {
        toggleEmailsPanel(true);
      } else {
        toggleEmailsPanel(false);
      }
    });
  });
}

function renderTable() {
  const thead = document.getElementById('theadRow');
  thead.innerHTML = '';

  // Cabeçalho Processo
  const thProcesso = document.createElement('th');
  thProcesso.textContent = data.headers[0] || 'Processo';
  thead.appendChild(thProcesso);

  // Cabeçalho NS
  const thNS = document.createElement('th');
  thNS.textContent = 'NS';
  thead.appendChild(thNS);

  // Cabeçalho condicional: OUTLOOK → Assunto + Origem + Ação
  if (currentOrg === 'OUTLOOK') {
      const thAssunto = document.createElement('th');
      thAssunto.textContent = 'Assunto';
      thAssunto.className = 'outlook-assunto';
      thead.appendChild(thAssunto);

      const thOrigem = document.createElement('th');
      thOrigem.textContent = 'Origem';
      thOrigem.className = 'outlook-origem';
      thead.appendChild(thOrigem);

      const thAcao = document.createElement('th');
      thAcao.textContent = 'Ação';
      thAcao.className = 'th-with-filter outlook-acao';
      thAcao.innerHTML = `
        <div>
          <span>Ação</span>
          <span class="filter-icon">▼</span>
        </div>
        <div class="th-filter-dropdown" id="acaoFilterDropdown">
          <div class="filter-options" id="acaoOptions"></div>
        </div>
      `;
      thead.appendChild(thAcao);
  } else {
      // Cabeçalho padrão Modalidade
      const thModalidade = document.createElement('th');
      thModalidade.textContent = 'Modalidade';
      thModalidade.className = 'der-modalidade';
      thead.appendChild(thModalidade);

      // Cabeçalho Situação com filtro dropdown
      const thSituacao = document.createElement('th');
      thSituacao.textContent = 'Situacao';
      thSituacao.className = 'th-with-filter situacao';
      thSituacao.innerHTML = `
        <div>
          <span>Situação</span>
          <span class="filter-icon">▼</span>
        </div>
        <div class="th-filter-dropdown" id="situacaoFilterDropdown">
          <div class="filter-options" id="situacaoOptions"></div>
        </div>
      `;
      thead.appendChild(thSituacao);
  }

  // Cabeçalho Status com filtro dropdown
  const thStatus = document.createElement('th');
  thStatus.className = 'th-with-filter status';
  thStatus.innerHTML = `
    <div>
      <span>Status</span>
      <span class="filter-icon">▼</span>
    </div>
    <div class="th-filter-dropdown" id="statusFilterDropdown">
      <div class="filter-options" id="statusOptions"></div>
    </div>
  `;
  thead.appendChild(thStatus);

  if (currentOrg === 'OUTLOOK') {
      if (document.getElementById('acaoOptions')) {
          populateAcaoFilterOptions();
      }
  } else {
      if (document.getElementById('situacaoOptions')) {
          populateSituacaoFilterOptions();
      }
  }
  populateStatusFilterOptions();
  setupFilterDropdowns();

  const tbody = document.getElementById('tbody');
  tbody.innerHTML = '';

  let rowsForOrg = getRowsForCurrentOrg();
  let filteredRows = applyFilters(rowsForOrg);

  // Renderizar linhas
  filteredRows.forEach((row, filteredIdx) => {
    const tr = document.createElement('tr');

    tr.addEventListener('click', () => {
      selectRow(row);
    });

    // Coluna Processo
    const tdProcesso = document.createElement('td');
    const processoValue = currentOrg === 'OUTLOOK' 
      ? (row.ExtractedProcesso || row.Processo || row[data.headers[0]] || row.col_1 || '')
      : (row[data.headers[0]] || row.col_1 || '');
    tdProcesso.textContent = processoValue;
    tr.appendChild(tdProcesso);

    // Coluna NS
    const tdNS = document.createElement('td');
    const nsValue = currentOrg === 'OUTLOOK'
      ? (row.ExtractedNS || row.NS || row.ns || '')
      : (row.NS || row.ns || '');
    tdNS.textContent = nsValue;
    tr.appendChild(tdNS);

    if (currentOrg === 'OUTLOOK') {
        const tdAssunto = document.createElement('td');
        tdAssunto.textContent = row.Assunto || row.assunto || row.__outlook?.Subject || '';
        tdAssunto.className = 'outlook-assunto';
        tr.appendChild(tdAssunto);

        const tdOrigem = document.createElement('td');
        tdOrigem.textContent = row.Origem || 
            (row.FolderPath ? (row.FolderPath.split(/\\|\/+/).filter(Boolean).pop() || row.FolderPath) : '') ||
            row.__outlook?.FolderPath || '';
        tdOrigem.className = 'outlook-origem';
        tr.appendChild(tdOrigem);

        const tdAcao = document.createElement('td');
        tdAcao.textContent = row.ActionAnalysis || row.Action || row.__outlook?.ActionAnalysis || '';
        tdAcao.className = 'acao outlook-acao';
        tr.appendChild(tdAcao);
    } else {
        const tdModalidade = document.createElement('td');
        tdModalidade.textContent = row.Modalidade || row.modalidade || '';
        tdModalidade.className = 'der-modalidade';
        tr.appendChild(tdModalidade);

        // Coluna Situação
        const tdSituacao = document.createElement('td');
        tdSituacao.textContent = row.Situação || row.col_4 || '';
        tdSituacao.className = 'situacao';
        tr.appendChild(tdSituacao);
    }

    // Coluna Status
    const tdStatus = document.createElement('td');
    const proc = row.__process || row.ExtractedProcesso || row[data.headers[0]] || row.col_1 || '';
    const st = (statuses && statuses[proc] && statuses[proc].status) || '';
    const note = statuses[proc]?.note || '';

    if (!st) {
      const iconsContainer = document.createElement('div');
      iconsContainer.className = 'status-container';

      const checkIcon = document.createElement('div');
      checkIcon.className = 'status-icon check';
      checkIcon.innerHTML = '✓';
      checkIcon.title = 'Marcar como tratado';
      checkIcon.addEventListener('click', async (e) => {
        e.stopPropagation();
        await setStatus(proc, 'treated');
      });

      const inProgressIcon = document.createElement('div');
      inProgressIcon.className = 'status-icon in-progress';
      inProgressIcon.innerHTML = '⟳';
      inProgressIcon.title = 'Marcar como em andamento';
      inProgressIcon.addEventListener('click', async (e) => {
        e.stopPropagation();
        await setStatus(proc, 'in-progress');
      });

      const cancelIcon = document.createElement('div');
      cancelIcon.className = 'status-icon cancel';
      cancelIcon.innerHTML = '✕';
      cancelIcon.title = 'Marcar como não tratado';
      cancelIcon.addEventListener('click', async (e) => {
        e.stopPropagation();
        await setStatus(proc, 'untreated');
      });

      iconsContainer.appendChild(checkIcon);
      iconsContainer.appendChild(inProgressIcon);
      iconsContainer.appendChild(cancelIcon);
      tdStatus.appendChild(iconsContainer);
    } else {
      const statusText = document.createElement('span');
      let displayText, statusClass;
      switch (st) {
        case 'treated':
          displayText = 'TRATADO';
          statusClass = 'treated';
          break;
        case 'in-progress':
          displayText = 'EM ANDAMENTO';
          statusClass = 'in-progress';
          break;
        case 'untreated':
          displayText = 'NÃO TRATADO';
          statusClass = 'untreated';
          break;
        default:
          displayText = '';
          statusClass = '';
      }

      if (note.trim()) displayText += ' 📝';
      statusText.textContent = displayText;
      statusText.className = 'status-text ' + statusClass;

      statusText.addEventListener('click', async (e) => {
        e.stopPropagation();
        await setStatus(proc, '');
      });

      tdStatus.appendChild(statusText);
    }

    tdStatus.className = 'status';
    tr.appendChild(tdStatus);
    tbody.appendChild(tr);
  });

  updateFilterIndicators();
}

// Adicione esta função em qualquer lugar apropriado (sugiro após renderSummary)
function renderChart() {
  const canvas = document.getElementById('summaryChart');
  if (!canvas) return;
  
  const ctx = canvas.getContext('2d');
  
  // Destruir gráfico anterior se existir
  if (summaryChart) {
    summaryChart.destroy();
  }
  
  // Obter dados para o gráfico
  const stats = {};
  let rowsForOrg = getRowsForCurrentOrg();
  rowsForOrg = applyFilters(rowsForOrg);
  
  rowsForOrg.forEach(row => {
    const key = (currentOrg === 'OUTLOOK')
      ? (row.ActionAnalysis || row.Action || row.__outlook?.ActionAnalysis || 'Sem ação')
      : (row.Situação || 'Sem situação');
    
    const proc = row.__process || row.ExtractedProcesso || row[data.headers[0]] || row.col_1 || '';
    const st = (statuses && statuses[proc] && statuses[proc].status) || 'blank';
    
    if (!stats[key]) {
      stats[key] = { treated: 0, 'in-progress': 0, untreated: 0, blank: 0, total: 0 };
    }
    
    stats[key][st]++;
    stats[key].total++;
  });
  
  // Ordenar por total (maior para menor) e limitar a 15 itens para legibilidade
  const sortedKeys = Object.keys(stats).sort((a, b) => stats[b].total - stats[a].total).slice(0, 15);
  
  const datasets = [
    {
      label: 'Tratado',
      data: sortedKeys.map(key => stats[key].treated),
      backgroundColor: '#0A4A18',
      borderColor: '#0A4A18',
      borderWidth: 1
    },
    {
      label: 'Em Andamento',
      data: sortedKeys.map(key => stats[key]['in-progress']),
      backgroundColor: '#AA6600',
      borderColor: '#AA6600',
      borderWidth: 1
    },
    {
      label: 'Não Tratado',
      data: sortedKeys.map(key => stats[key].untreated),
      backgroundColor: '#AA3300',
      borderColor: '#AA3300',
      borderWidth: 1
    },
    {
      label: 'Sem Status',
      data: sortedKeys.map(key => stats[key].blank),
      backgroundColor: '#666',
      borderColor: '#666',
      borderWidth: 1
    }
  ];
  
  summaryChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: sortedKeys.map(key => {
        // Truncar labels muito longas
        if (key.length > 25) return key.substring(0, 22) + '...';
        return key;
      }),
      datasets: datasets
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          position: 'top',
        },
        tooltip: {
          mode: 'index',
          intersect: false,
          callbacks: {
            label: function(context) {
              let label = context.dataset.label || '';
              if (label) {
                label += ': ';
              }
              label += context.parsed.y;
              return label;
            }
          }
        }
      },
      scales: {
        x: {
          stacked: true,
          ticks: {
            maxRotation: 45,
            minRotation: 45,
            font: {
              size: 10
            }
          }
        },
        y: {
          stacked: true,
          beginAtZero: true,
          ticks: {
            stepSize: 1,
            precision: 0
          }
        }
      }
    }
  });
}

function renderSummary() {
  const summaryContent = document.getElementById('summaryContent');
  const stats = {};

  let filteredRows = getRowsForCurrentOrg();

  // aplicar filtros já (situação/acao + status)
  filteredRows = applyFilters(filteredRows);

  filteredRows.forEach(row => {
    const key = (currentOrg === 'OUTLOOK')
      ? (row.ActionAnalysis || row.Action || row.__outlook?.ActionAnalysis || 'Sem ação')
      : (row.Situação || 'Sem situação');

    const proc = row.__process || row.ExtractedProcesso || row[data.headers[0]] || row.col_1 || '';
    const st = (statuses && statuses[proc] && statuses[proc].status) || 'blank';

    if (!stats[key]) {
      stats[key] = { treated: 0, 'in-progress': 0, untreated: 0, blank: 0, total: 0 };
    }

    stats[key][st]++;
    stats[key].total++;
  });

  let html = '';

  Object.keys(stats).sort().forEach(key => {
    const stat = stats[key];
    html += `
      <div class="summary-item" data-situacao="${escapeHtml(key)}">
        <div class="summary-situation">${escapeHtml(key)}</div>
        <div class="summary-stats">
          <span class="stat-badge stat-treated" data-situacao="${escapeHtml(key)}" data-status="treated">${stat.treated} Tratado</span>
          <span class="stat-badge stat-in-progress" data-situacao="${escapeHtml(key)}" data-status="in-progress">${stat['in-progress']} Em andamento</span>
          <span class="stat-badge stat-untreated" data-situacao="${escapeHtml(key)}" data-status="untreated">${stat.untreated} Não tratado</span>
          <span class="stat-badge stat-blank" data-situacao="${escapeHtml(key)}" data-status="blank">${stat.blank} Sem status</span>
        </div>
      </div>
    `;
  });

  summaryContent.innerHTML = html || '<div>Nenhum dado disponível</div>';

  document.querySelectorAll('.summary-item').forEach(item => {
    item.addEventListener('click', function(e) {
      if (!e.target.classList.contains('stat-badge')) {
        const situacao = this.getAttribute('data-situacao');
        applyFilter(situacao, '');
      }
    });
  });

  document.querySelectorAll('.stat-badge').forEach(badge => {
    badge.addEventListener('click', function(e) {
      e.stopPropagation();
      const situacao = this.getAttribute('data-situacao');
      const status = this.getAttribute('data-status');
      applyFilter(situacao, status);
    });
  });

  if (detectActiveTab() === 'resumo') {
      setTimeout(renderChart, 100);
  }

}


function applyFilter(situacao, status) {
  if (currentOrg === 'OUTLOOK') {
    currentAcaoFilter = situacao || '';
  } else {
    currentSituacaoFilter = situacao || '';
  }
  currentStatusFilter = status || '';

  renderTable();
  renderSummary();

  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.tab-content').forEach(content => content.classList.remove('active'));
  document.querySelector('[data-tab="processos"]').classList.add('active');
  document.getElementById('processos-tab').classList.add('active');

  updateOrgTabsState();
}


function selectRowByObject(row) {
  const idx = data.rows.findIndex(r => r === row);
  if (idx >= 0) selectRow(idx);
  else {
    selected = row;
    selectRow(row);
  }
}

function applyFilters(rows) {
  let filteredRows = rows;

  if (currentOrg === 'OUTLOOK') {
    if (currentAcaoFilter) {
      filteredRows = filteredRows.filter(row => {
        const action = (row.ActionAnalysis || row.Action || row.__outlook?.ActionAnalysis || '').toString();
        return action === currentAcaoFilter;
      });
    }
  } else {
    if (currentSituacaoFilter) {
      filteredRows = filteredRows.filter(row => row.Situação === currentSituacaoFilter);
    }
  }

  if (currentStatusFilter) {
    filteredRows = filteredRows.filter(row => {
      const proc = row.__process || row.ExtractedProcesso || row[data.headers[0]] || row.col_1 || '';
      const st = (statuses && statuses[proc] && statuses[proc].status) || '';
      return currentStatusFilter === 'blank' ? !st : st === currentStatusFilter;
    });
  }

  return filteredRows;
}

async function setStatus(proc, status) {
  if (!proc) {
    console.warn('[setStatus] Processo não definido');
    return;
  }
  
  console.log('[setStatus] Definindo status', status, 'para processo', proc);

  const currentStatus = statuses[proc] || {};
  const note = currentStatus.note || '';

  const payload = { process: proc, status: status, note };

  const result = await postToEndpoints(payload);
  if (!result.ok) {
    console.error('Erro ao salvar status:', result);
    return alert('Servidor não aceitou a requisição (veja console).');
  }

  statuses[proc] = statuses[proc] || {};
  statuses[proc].status = status;
  statuses[proc].note = note;
  statuses[proc].timestamp = new Date().toISOString();

  console.log('Status atualizado localmente:', statuses[proc]);

  renderTable();
  renderSummary();

  if (selected && (selected.__process === proc || selected.ExtractedProcesso === proc || selected.col_1 === proc || selected[data.headers[0]] === proc)) {
    const idx = data.rows.findIndex(r => (r.__process===proc) || (r.ExtractedProcesso===proc) || (r.col_1===proc) || (r[data.headers[0]]===proc));
    if (idx >= 0) selectRow(idx);
  }
}

// Debounced search by nota or processo
let _searchDebounce = null;
const procInput = document.getElementById('procInput');
if (procInput) {
  procInput.addEventListener('input', () => {
    clearTimeout(_searchDebounce);
    _searchDebounce = setTimeout(() => {
      const val = procInput.value.trim();
      if (!val || val.length < 2) return;
      _doSearch(val);
    }, 300);
  });
}

document.getElementById('findBtn').onclick = () => {
  const val = document.getElementById('procInput').value.trim();
  if (!val) {
    alert('Digite um número de processo ou nota para pesquisar.');
    return;
  }
  _doSearch(val);
};

async function _doSearch(val) {
  // 1) Primeiro tenta busca local (match exato)
  const idx = data.rows.findIndex(r => {
    const processId = r.__process || r.ExtractedProcesso || r.col_1 || r[data.headers[0]] || '';
    const ns = r.NS || r.ns || r.ExtractedNS || '';
    return processId.toString().trim() === val || ns.toString().trim() === val;
  });

  if (idx >= 0) {
    selectRow(idx);
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(content => content.classList.remove('active'));
    document.querySelector('[data-tab="detalhes"]').classList.add('active');
    document.getElementById('detalhes-tab').classList.add('active');
    updateOrgTabsState();
    return;
  }

  // 2) Busca parcial local
  const partialIdx = data.rows.findIndex(r => {
    const processId = (r.__process || r.ExtractedProcesso || r.col_1 || r[data.headers[0]] || '').toString();
    const ns = (r.NS || r.ns || r.ExtractedNS || '').toString();
    return processId.includes(val) || ns.includes(val);
  });

  if (partialIdx >= 0) {
    selectRow(partialIdx);
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(content => content.classList.remove('active'));
    document.querySelector('[data-tab="detalhes"]').classList.add('active');
    document.getElementById('detalhes-tab').classList.add('active');
    updateOrgTabsState();
    return;
  }

  // 3) Busca no servidor
  try {
    const resp = await fetch(`/api/search?q=${encodeURIComponent(val)}`);
    const result = await resp.json();
    if (result.ok && result.results && result.results.length > 0) {
      // Use the first result
      const found = result.results[0];
      const serverIdx = data.rows.findIndex(r =>
        (r.__process || '') === (found.__process || '') ||
        (r.__process || '').includes(found.__process || 'NOMATCH')
      );
      if (serverIdx >= 0) {
        selectRow(serverIdx);
        document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
        document.querySelectorAll('.tab-content').forEach(content => content.classList.remove('active'));
        document.querySelector('[data-tab="detalhes"]').classList.add('active');
        document.getElementById('detalhes-tab').classList.add('active');
        updateOrgTabsState();
        return;
      }
    }
  } catch (_) { /* servidor indisponível, ignorar */ }

  alert('Processo/nota não encontrado.');
  selected = null;
  document.getElementById('detailsContent').innerHTML = '';
  document.getElementById('emailsContainer').innerHTML = '';
  document.getElementById('noteInput').value = '';
  document.getElementById('detailsStatusContainer').innerHTML = '';
  document.getElementById('detailsTimestampContainer').innerHTML = '';
}

async function postToEndpoints(payload) {
  try {
    const res = await fetch('/api/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        payload,
        username: getCurrentUsername(),
        matricula: getUserMatricula()
      })
    });
    const body = await res.json().catch(() => ({}));
    log('post /api/status status', res.status, body);
    return res.ok ? { ok: true } : { ok: false };
  } catch (e) {
    log('post error', e);
    return { ok: false };
  }
}

function renderDetailsStatus(proc) {
  const container = document.getElementById('detailsStatusContainer');
  const timestampContainer = document.getElementById('detailsTimestampContainer');

  container.innerHTML = '';
  timestampContainer.innerHTML = '';

  if (!proc) {
    console.warn('[renderDetailsStatus] Processo não definido');
    return;
  }

  console.log('[renderDetailsStatus] Renderizando status para processo:', proc);

  const st = (statuses && statuses[proc] && statuses[proc].status) || '';
  const note = statuses[proc]?.note || '';
  const timestamp = statuses[proc]?.timestamp || '';

  if (!st) {
    const iconsContainer = document.createElement('div');
    iconsContainer.className = 'status-container';
    iconsContainer.style.justifyContent = 'flex-start';

    const checkIcon = document.createElement('div');
    checkIcon.className = 'status-icon check';
    checkIcon.innerHTML = '✓';
    checkIcon.title = 'Marcar como tratado';
    checkIcon.addEventListener('click', async (e) => {
      e.stopPropagation();
      await setStatus(proc, 'treated');
    });

    const inProgressIcon = document.createElement('div');
    inProgressIcon.className = 'status-icon in-progress';
    inProgressIcon.innerHTML = '⟳';
    inProgressIcon.title = 'Marcar como em andamento';
    inProgressIcon.addEventListener('click', async (e) => {
      e.stopPropagation();
      await setStatus(proc, 'in-progress');
    });

    const cancelIcon = document.createElement('div');
    cancelIcon.className = 'status-icon cancel';
    cancelIcon.innerHTML = '✕';
    cancelIcon.title = 'Marcar como não tratado';
    cancelIcon.addEventListener('click', async (e) => {
      e.stopPropagation();
      await setStatus(proc, 'untreated');
    });

    iconsContainer.appendChild(checkIcon);
    iconsContainer.appendChild(inProgressIcon);
    iconsContainer.appendChild(cancelIcon);
    container.appendChild(iconsContainer);
  } else {
    const statusText = document.createElement('span');
    let displayText, statusClass;
    switch (st) {
      case 'treated':
        displayText = 'TRATADO';
        statusClass = 'treated';
        break;
      case 'in-progress':
        displayText = 'EM ANDAMENTO';
        statusClass = 'in-progress';
        break;
      case 'untreated':
        displayText = 'NÃO TRATADO';
        statusClass = 'untreated';
        break;
      default:
        displayText = '';
        statusClass = '';
    }

    if (note.trim()) displayText += ' 📝';
    statusText.textContent = displayText;
    statusText.className = 'status-text ' + statusClass;

    statusText.addEventListener('click', async (e) => {
      e.stopPropagation();
      await setStatus(proc, '');
    });

    container.appendChild(statusText);

    if (timestamp) {
      const timestampElement = document.createElement('div');
      timestampElement.className = 'status-timestamp';
      timestampElement.textContent = `Status definido em: ${formatTimestamp(timestamp)}`;
      timestampContainer.appendChild(timestampElement);
    }
  }
}

function updateFilterIndicators() {
  const situacaoHeader = document.querySelector('.table-header .situacao .filter-icon');
  if (situacaoHeader) {
    if (currentSituacaoFilter) {
      situacaoHeader.style.color = '#0B5D1E';
      situacaoHeader.textContent = '✓';
    } else {
      situacaoHeader.style.color = '';
      situacaoHeader.textContent = '▼';
    }
  }

  const statusHeader = document.querySelector('.table-header .status .filter-icon');
  if (statusHeader) {
    if (currentStatusFilter) {
      statusHeader.style.color = '#0B5D1E';
      statusHeader.textContent = '✓';
    } else {
      statusHeader.style.color = '';
      statusHeader.textContent = '▼';
    }
  }

  // indicador para Ação (OUTLOOK)
  const acaoHeaderIcon = document.querySelector('.table-header .acao .filter-icon');
  if (acaoHeaderIcon) {
    if (currentAcaoFilter) {
      acaoHeaderIcon.style.color = '#0B5D1E';
      acaoHeaderIcon.textContent = '✓';
    } else {
      acaoHeaderIcon.style.color = '';
      acaoHeaderIcon.textContent = '▼';
    }
  }
}

function closeAllDropdowns() {
  document.querySelectorAll('.th-filter-dropdown').forEach(dropdown => {
    dropdown.classList.remove('active');
  });
}

function populateSituacaoFilterOptions() {
  const situacaoOptions = document.getElementById('situacaoOptions');
  if (!situacaoOptions) return;
  const rowsForOrg = getRowsForCurrentOrg();
  const situations = [...new Set((rowsForOrg || []).map(row => row.Situação || row.col_4 || '').filter(s => s))].sort();

  let html = `<div class="filter-option ${!currentSituacaoFilter ? 'selected' : ''}" data-value="">Todas as situações</div>`;
  situations.forEach(situacao => {
    const isSelected = currentSituacaoFilter === situacao;
    html += `<div class="filter-option ${isSelected ? 'selected' : ''}" data-value="${situacao}">${formatSituacao(situacao)}</div>`;
  });
  situacaoOptions.innerHTML = html;
}

function populateAcaoFilterOptions() {
  const acaoOptions = document.getElementById('acaoOptions');
  if (!acaoOptions) return;

  const rowsForOrg = getRowsForCurrentOrg();
  const actionsSet = new Set(
    (rowsForOrg || []).map(row =>
      (row.ActionAnalysis || row.Action || row.__outlook?.ActionAnalysis || '').toString().trim()
    ).filter(s => s)
  );
  const actions = Array.from(actionsSet).sort();

  let html = `<div class="filter-option ${!currentAcaoFilter ? 'selected' : ''}" data-value="">Todas as ações</div>`;
  actions.forEach(act => {
    const isSelected = currentAcaoFilter === act;
    html += `<div class="filter-option ${isSelected ? 'selected' : ''}" data-value="${escapeHtml(act)}">${escapeHtml(act)}</div>`;
  });
  acaoOptions.innerHTML = html;
}

function populateStatusFilterOptions() {
  const statusOptions = document.getElementById('statusOptions');
  if (!statusOptions) return;
  const options = [
    { value: '', text: 'Todos os status' },
    { value: 'treated', text: 'Tratado' },
    { value: 'in-progress', text: 'Em andamento' },
    { value: 'untreated', text: 'Não tratado' },
    { value: 'blank', text: 'Sem status' }
  ];

  let html = '';
  options.forEach(option => {
    const isSelected = currentStatusFilter === option.value;
    html += `<div class="filter-option ${isSelected ? 'selected' : ''}" data-value="${option.value}">${option.text}</div>`;
  });
  statusOptions.innerHTML = html;
}

function setupFilterDropdowns() {
  // Fechar dropdowns ao clicar fora — registrado uma única vez no documento
  // (usa flag para não duplicar em chamadas repetidas de renderTable)
  if (!setupFilterDropdowns._outsideListenerAdded) {
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.th-with-filter') && !e.target.closest('.th-filter-dropdown')) {
        closeAllDropdowns();
      }
    });
    setupFilterDropdowns._outsideListenerAdded = true;
  }

  // Situação — toggle dropdown ao clicar no cabeçalho
  const situacaoHeader = document.querySelector('.table-header .situacao');
  if (situacaoHeader) {
    situacaoHeader.onclick = (e) => {
      e.stopPropagation();
      closeAllDropdowns();
      document.getElementById('situacaoFilterDropdown')?.classList.toggle('active');
    };
  }

  const acaoHeader = document.querySelector('.table-header .outlook-acao');
  if (acaoHeader) {
    acaoHeader.onclick = (e) => {
      e.stopPropagation();
      closeAllDropdowns();
      document.getElementById('acaoFilterDropdown')?.classList.toggle('active');
    };
  }

  const statusHeader = document.querySelector('.table-header .status');
  if (statusHeader) {
    statusHeader.onclick = (e) => {
      e.stopPropagation();
      closeAllDropdowns();
      document.getElementById('statusFilterDropdown')?.classList.toggle('active');
    };
  }

  // Event delegation nos containers de opções
  // (os elementos são recriados em cada renderTable; usar onclick no container evita duplicatas)
  const situacaoOptions = document.getElementById('situacaoOptions');
  if (situacaoOptions) {
    situacaoOptions.onclick = (ev) => {
      const opt = ev.target.closest('.filter-option');
      if (!opt) return;
      ev.stopPropagation();
      currentSituacaoFilter = opt.getAttribute('data-value') || '';
      situacaoOptions.querySelectorAll('.filter-option').forEach(o => o.classList.remove('selected'));
      opt.classList.add('selected');
      closeAllDropdowns();
      renderTable();
      renderSummary();
    };
  }

  const acaoOptions = document.getElementById('acaoOptions');
  if (acaoOptions) {
    acaoOptions.onclick = (ev) => {
      const opt = ev.target.closest('.filter-option');
      if (!opt) return;
      ev.stopPropagation();
      currentAcaoFilter = opt.getAttribute('data-value') || '';
      acaoOptions.querySelectorAll('.filter-option').forEach(o => o.classList.remove('selected'));
      opt.classList.add('selected');
      closeAllDropdowns();
      renderTable();
      renderSummary();
    };
  }

  const statusOptions = document.getElementById('statusOptions');
  if (statusOptions) {
    statusOptions.onclick = (ev) => {
      const opt = ev.target.closest('.filter-option');
      if (!opt) return;
      ev.stopPropagation();
      currentStatusFilter = opt.getAttribute('data-value') || '';
      statusOptions.querySelectorAll('.filter-option').forEach(o => o.classList.remove('selected'));
      opt.classList.add('selected');
      closeAllDropdowns();
      renderTable();
      renderSummary();
    };
  }

  updateFilterIndicators();
}

function formatTimestamp(timestamp) {
  try {
    const date = new Date(timestamp);
    return date.toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  } catch (e) {
    return timestamp;
  }
}

function normalizeEmailBody(s) {
  if (!s) return "";

  // remove caracteres invisíveis/controle
  s = s.replace(/\u0000/g, "");

  // REMOVE quadrados “ ” (replacement character)
  s = s.replace(/\uFFFD/g, "");

  // normaliza quebra de linha
  s = s.replace(/\r\n/g, "\n").replace(/\r/g, "\n");

  // remove múltiplas quebras
  s = s.replace(/\n{3,}/g, "\n\n");
  s = s.replace(/\n{2,}/g, "\n\n");

  // limpa lixo comum de emails
  s = s.replace(/={3,}/g, "");  // remove ====
  s = s.replace(/={2,}/g, "");  // remove ====
  s = s.replace(/^\s+|\s+$/g, ""); // trim
  s = s.replace(/^\uFEFF/, '');
  s = s.replace(/<style[\s\S]*?>[\s\S]*?<\/style>/gi, '');
  s = s.replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '');
  s = s.replace(/<\/?(?:div|span|font|html|body|head|meta|link|img|a|p|br|strong|em|u|table|tr|td|th|tbody|thead)[^>]*>/gi, ' ');
  s = s.replace(/[ \t]+\n/g, '\n');
  s = s.replace(/\n{3,}/g, '\n\n');
  s = s.trim();

  return s;
}

function escapeHtml(str) {
  return String(str === null || str === undefined ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function splitEmailIntoSegments(emailBody) {
  // Validação inicial
  if (!emailBody) return [{type: 'received', text: ''}];
  
  const body = emailBody.toString();
  
  // === PADRÕES DE SEPARAÇÃO DE EMAIL ===
  // Ordenados estrategicamente: padrões mais específicos primeiro
  const patterns = [
    // === MENSAGENS ORIGINAIS ===
    { name: 'original-message-underline', regex: /^[-_]{2,}\s*Original Message\s*[-_]{2,}/im },
    { name: 'original-message-dashes', regex: /^[-]{2,}\s*Original Message\s*[-]{2,}/im },
    { name: 'original-message-full', regex: /^[-_=]{5,}.*?Original.*?Message.*?[-_=]{5,}/im },
    
    // === MENSAGENS ENCAMINHADAS ===
    { name: 'forwarded-message-plain', regex: /^-+ Forwarded message -+/im },
    { name: 'begin-forwarded', regex: /^Begin forwarded message:/im },
    { name: 'forwarded-pt', regex: /^-{2,}\s*Mensagem encaminhada\s*-{2,}/im },
    
    // === SEPARADORES VISUAIS ===
    // NOVO: Linha longa de underscores (comum em emails corporativos do Outlook)
    { name: 'outlook-separator-line', regex: /^_{20,}\s*$/m },
    { name: 'line-of-underscores', regex: /^_{5,}\s*$/m },
    { name: 'line-of-dashes', regex: /^-{5,}\s*$/m },
    { name: 'line-of-equals', regex: /^={5,}\s*$/m },
    { name: 'long-underline-block', regex: /^_{2,}.*$/m },
    { name: 'dash-header', regex: /^\s*[-]{3,}\s*$/m },
    { name: 'underscore-header', regex: /^\s*_{3,}\s*$/m },
    
    // === HEADERS DE EMAIL COMPLETOS ===
    // NOVO: Inclui campo "Prioridade" que aparece em alguns emails
    { name: 'mailbox-full-with-priority-pt', regex: /^De:\s+.+\nEnviada? em:\s+.+\nPara:\s+.+\nCc:\s+.+\nAssunto:\s+.+\nPrioridade:\s+.+/im },
    { name: 'mailbox-with-priority-pt', regex: /^De:\s+.+\nEnviada? em:\s+.+\nPara:\s+.+\nAssunto:\s+.+\nPrioridade:\s+.+/im },
    { name: 'mailbox-separator-pt-de', regex: /^De:\s+.+\nEnviada? em:\s+.+\nPara:\s+.+/im },
    { name: 'mailbox-separator-en-from-sent', regex: /^From:\s+.+\nSent:\s+.+\nTo:\s+.+/im },
    
    // === HEADERS PARCIAIS ===
    // NOVO: Variações com "Enviado:" (sem "em") e "Enviada em:" (com "em")
    { name: 'de-enviado-short-pt', regex: /^De:\s*.+?<[^>]+>\s*\nEnviado:\s*[a-zç-]+,\s*\d{1,2}\s+de\s+[a-zç]+\s+de\s+\d{4}\s+\d{1,2}:\d{2}/im },
    { name: 'de-enviada-em-pt-extended', regex: /^De:\s*.+?<[^>]+>\s*\nEnviada em:\s*[a-zç-]+,\s*\d{1,2}\s+de\s+[a-zç]+\s+de\s+\d{4}\s+\d{1,2}:\d{2}/im },
    { name: 'de-enviada-em-pt', regex: /^De:\s*.+\nEnviada em:\s*.+\n/im },
    { name: 'de-enviado-pt', regex: /^De:\s*.+\nEnviado:\s*.+\n/im },
    { name: 'from-date-any', regex: /^From:\s*.+\n(?:Sent|Date|Enviado|Enviada):\s*.+\n/im },
    { name: 'from-sent-en', regex: /^From:\s*.+?\n(?:Sent|Date):\s*.+?\n/im },
    
    // === FORMATO "On/Em DATE wrote/escreveu" ===
    { name: 'on-date-wrote-en', regex: /^On\s+\d{1,2}[\/\-\.]\d{1,2}[\/\-\.]\d{2,4}.*?wrote:/im },
    { name: 'em-data-escreveu-pt', regex: /^Em\s+\d{1,2}[\/\-\.]\d{1,2}[\/\-\.]\d{2,4}.*?escreveu:/im },
    { name: 'el-fecha-escribio-es', regex: /^El\s+\d{1,2}[\/\-\.]\d{1,2}[\/\-\.]\d{2,4}.*?escribió:/im },
    
    // === FORMATO ISO COM EMAIL ===
    { name: 'iso-date-email', regex: /^\d{4}-\d{2}-\d{2}\s+\d{1,2}:\d{2}.*?<[^>]+>:/im },
    
    // === CAMPOS ESPECIAIS ===
    { name: 'classificacao-sep', regex: /^Classificação:\s*.+$/im },
    
    // === CITAÇÕES ===
    { name: 'quote-block', regex: /^(>\s*.+\n){3,}/m },
    
    // === FALLBACK HEADERS ===
    { name: 'from-header', regex: /^From:\s*.+$/im },
    { name: 'de-header', regex: /^De:\s*.+$/im },
  ];
  
  // === PADRÕES DE ASSINATURAS E DISCLAIMERS ===
  const signaturePatterns = [
    /\n--\s*\n/,
    /\n(Atenciosamente|Cordialmente|Regards|Best regards|Kind regards|Saludos|Atte\.|Att\.)[\s!]*\n/i,
    /\n(Sent from my iPhone|Enviado do meu iPhone|Enviado desde mi iPhone)\s*$/i,
    // Avisos legais
    /AVISO LEGAL\s*["""].*?DISCLAIMER\s*["""]/is,
    /^DISCLAIMER\s*["""]/im,
    /As informações existentes nesta mensagem.*?são para uso restrito/i,
  ];
  
  // === FUNÇÕES AUXILIARES ===
  
  // Limpa texto removendo espaços e quebras excessivas
  const cleanText = (text) => {
    return text
      .replace(/\n{3,}/g, '\n\n')
      .replace(/[ \t]+$/gm, '')
      .replace(/^\s+|\s+$/g, '');
  };
  
  // Remove disclaimers e classificações repetidas do final
  const removeDisclaimers = (text) => {
    let cleanedText = text;
    
    // Remove AVISO LEGAL + DISCLAIMER completo
    cleanedText = cleanedText.replace(/\n*AVISO LEGAL\s*["""][\s\S]*?DISCLAIMER[\s\S]*?$/i, '');
    
    // NOVO: Remove múltiplas ocorrências de "Classificação: Uso Restrito"
    // Primeiro remove todas as ocorrências após a primeira
    const classificationMatches = cleanedText.match(/Classificação:\s*Uso Restrito/gi);
    if (classificationMatches && classificationMatches.length > 1) {
      // Mantém apenas a primeira ocorrência
      let firstFound = false;
      cleanedText = cleanedText.replace(/Classificação:\s*Uso Restrito/gi, (match) => {
        if (!firstFound) {
          firstFound = true;
          return match;
        }
        return '';
      });
    }
    
    // Remove "Classificação: Uso Restrito" se estiver no final isolado
    cleanedText = cleanedText.replace(/\n+Classificação:\s*Uso Restrito\s*$/i, '');
    
    // Remove múltiplas linhas vazias que ficaram após remoções
    cleanedText = cleanedText.replace(/\n{3,}/g, '\n\n');
    
    return cleanedText.trim();
  };
  
  // Remove campos de metadata que não são conteúdo útil
  const removeMetadataFields = (text) => {
    // Remove "Prioridade: Alta/Baixa/Normal" quando aparece isolado
    return text.replace(/\nPrioridade:\s+(Alta|Baixa|Normal|High|Low)\s*\n/gi, '\n');
  };
  
  // === BUSCA DE PONTOS DE DIVISÃO ===
  
  const splitPoints = [];
  
  for (const pattern of patterns) {
    const globalRegex = new RegExp(
      pattern.regex.source, 
      pattern.regex.flags.replace('g', '') + 'g'
    );
    
    let match;
    while ((match = globalRegex.exec(body)) !== null) {
      splitPoints.push({
        index: match.index,
        length: match[0].length,
        patternName: pattern.name,
        matchedText: match[0].substring(0, 50).replace(/\n/g, '↵')
      });
      
      // Proteção contra loops infinitos
      if (match.index === globalRegex.lastIndex) {
        globalRegex.lastIndex++;
      }
    }
  }
  
  // === REMOÇÃO DE DUPLICATAS ===
  // Pontos a menos de 15 caracteres de distância são considerados duplicados
  
  const uniqueSplitPoints = [];
  const sortedPoints = splitPoints.sort((a, b) => a.index - b.index);
  
  for (let i = 0; i < sortedPoints.length; i++) {
    const currentPoint = sortedPoints[i];
    
    const isDuplicate = uniqueSplitPoints.some(existingPoint => {
      return Math.abs(existingPoint.index - currentPoint.index) < 15;
    });
    
    if (!isDuplicate) {
      uniqueSplitPoints.push(currentPoint);
    }
  }
  
  // === CONSTRUÇÃO DOS SEGMENTOS ===
  
  if (uniqueSplitPoints.length === 0) {
    // Sem separadores: retorna corpo completo limpo
    let cleanedBody = removeDisclaimers(body);
    cleanedBody = removeMetadataFields(cleanedBody);
    return [{type: 'received', text: cleanText(cleanedBody)}];
  }
  
  const segments = [];
  let lastIndex = 0;
  
  uniqueSplitPoints.forEach((point, idx) => {
    // Extrai conteúdo antes deste separador
    let contentBefore = body.substring(lastIndex, point.index).trim();
    
    if (contentBefore) {
      // Aplica todas as limpezas
      contentBefore = removeDisclaimers(contentBefore);
      contentBefore = removeMetadataFields(contentBefore);
      
      // Verifica assinatura
      let hasSignature = false;
      for (const sigPattern of signaturePatterns) {
        if (sigPattern.test(contentBefore)) {
          hasSignature = true;
          break;
        }
      }
      
      // Só adiciona se houver conteúdo significativo
      const finalContent = cleanText(contentBefore);
      if (finalContent.length > 10) { // Mínimo de 10 caracteres para ser válido
        segments.push({
          type: idx === 0 ? 'received' : 'reply', 
          text: finalContent,
          hasSignature: hasSignature,
          separator: point.patternName
        });
      }
    }
    
    lastIndex = point.index + point.length;
  });
  
  // Conteúdo após o último separador
  let remainingContent = body.substring(lastIndex).trim();
  
  if (remainingContent) {
    remainingContent = removeDisclaimers(remainingContent);
    remainingContent = removeMetadataFields(remainingContent);
    
    const finalContent = cleanText(remainingContent);
    if (finalContent.length > 10) {
      let hasSignature = false;
      for (const sigPattern of signaturePatterns) {
        if (sigPattern.test(remainingContent)) {
          hasSignature = true;
          break;
        }
      }
      
      segments.push({
        type: 'reply', 
        text: finalContent,
        hasSignature: hasSignature
      });
    }
  }
  
  // === FALLBACK FINAL ===
  
  if (segments.length === 0) {
    let cleanedBody = removeDisclaimers(body);
    cleanedBody = removeMetadataFields(cleanedBody);
    const finalContent = cleanText(cleanedBody);
    return [{type: 'received', text: finalContent}];
  }
  
  return segments;
}

function selectRow(rowOrIndex) {
  let row = null;
  let idx = null;

  if (typeof rowOrIndex === "number") {
    idx = rowOrIndex;
    row = data.rows[idx];
  } else if (typeof rowOrIndex === "object" && rowOrIndex !== null) {
    row = rowOrIndex;
    idx = data.rows.findIndex(r => r === row);
  }

  if (!row) return;
  selected = row;
  log("selected row:", selected);

  const proc = selected.__process || 
              selected.col_1 || 
              selected[data.headers?.[0]] ||
              selected.ExtractedProcesso ||
              selected.Processo ||
              "";

  console.log('[selectRow] Processo identificado:', proc);

  const note = statuses[proc]?.note || "";
  document.getElementById("noteInput").value = note;

  let html = '<table style="width:100%">';
  
  const processoValue = getFieldValueForHeader(selected, "Processo");
  if (selected.__dv === "OUTLOOK" && !processoValue) {
    html += `
        <tr>
            <td style="width:140px;font-weight:600;">Processo</td>
            <td>
                <input type="text" 
                    id="Processo" 
                    value=""
                    autocomplete="off"
                    style="width: 100%; padding: 4px; border: 1px solid #ccc; border-radius: 4px;"
                    placeholder="Digite o Processo / NS">
            </td>
        </tr>
    `;
  } else {
    html += `<tr><td style="width:140px;font-weight:600;">Processo</td><td>${processoValue}</td></tr>`;
  }
  // Verificar se é OUTLOOK
  const isOutlook = selected.__dv === 'OUTLOOK' || currentOrg === 'OUTLOOK' || (selected.Tipo && selected.Tipo.toUpperCase() === 'OUTLOOK');
  
  if (isOutlook) {
    const assunto = escapeHtml(selected.Assunto || selected.assunto || selected.__outlook?.Subject || '');
    const origem = escapeHtml(selected.Origem || (selected.FolderPath ? selected.FolderPath.split(/\\|\/+/).filter(Boolean).pop() : '') || '');
    const sender = escapeHtml(selected.De || selected['De'] || selected.__outlook?.SenderName || selected.__outlook?.SenderEmail || '');
    const action = escapeHtml(selected.ActionAnalysis || selected.Action || selected.__outlook?.ActionAnalysis || '');

    html += `<tr><td style="width:140px;font-weight:600;">Assunto</td><td>${assunto}</td></tr>`;
    html += `<tr><td style="width:140px;font-weight:600;">Origem</td><td>${origem}</td></tr>`;
    html += `<tr><td style="width:140px;font-weight:600;">Remetente</td><td>${sender}</td></tr>`;
    html += `<tr><td style="width:140px;font-weight:600;">Ação</td><td>${action}</td></tr>`;
  } else {
    const tipoValue = getFieldValueForHeader(selected, (currentOrg === 'FCA' ? 'Data' : 'Tipo'));
    html += `<tr><td style="width:140px;font-weight:600;">${currentOrg === 'FCA' ? 'Data' : 'Tipo'}</td><td>${tipoValue}</td></tr>`;
    const descricaoValue = getFieldValueForHeader(selected, "Descrição");
    html += `<tr><td style="width:140px;font-weight:600;">Descrição</td><td>${descricaoValue}</td></tr>`;
    const situacaoValue = getFieldValueForHeader(selected, "Situação");
    html += `<tr><td style="width:140px;font-weight:600;">Situação</td><td>${situacaoValue}</td></tr>`;
  }
  
  const nsValue = selected.NS || selected.ns || selected.ExtractedNS || '';
  html += `
    <tr>
      <td style="width:140px;font-weight:600;">NS</td>
      <td>
        <input type="text" 
               id="editNS" 
               value="${escapeHtml(nsValue)}" 
               autocomplete="off"
               style="width: 100%; padding: 4px; border: 1px solid #ccc; border-radius: 4px;"
               placeholder="Digite o NS">
      </td>
    </tr>
  `;
  
  const modalidadeValue = selected.Modalidade || selected.modalidade || '';
  html += `
    <tr>
      <td style="width:140px;font-weight:600;">Modalidade</td>
      <td>
        <select id="editModalidade" 
                style="width: 100%; padding: 4px; border: 1px solid #ccc; border-radius: 4px;">
          <option value="">Selecione...</option>
          <option value="PART" ${modalidadeValue === 'PART' ? 'selected' : ''}>PART</option>
          <option value="CEMIG" ${modalidadeValue === 'CEMIG' ? 'selected' : ''}>CEMIG</option>
        </select>
      </td>
    </tr>
  `;

  // Campo Responsável
  const responsavelValue = selected.__responsavel || statuses[proc]?.responsavel || '';
  const isCoordenador = userHasPermission('coordenador');
  if (isCoordenador) {
    html += `
    <tr>
      <td style="width:140px;font-weight:600;">Responsável</td>
      <td>
        <select id="editResponsavel" class="responsavel-select">
          <option value="">Não atribuído</option>
        </select>
      </td>
    </tr>
    `;
  } else {
    const respNome = responsavelValue || 'Não atribuído';
    html += `
    <tr>
      <td style="width:140px;font-weight:600;">Responsável</td>
      <td class="responsavel-readonly">${escapeHtml(respNome)}</td>
    </tr>
    `;
  }

  html += "</table>";
  document.getElementById("detailsContent").innerHTML = html;

  setupEditableFields(proc);
  renderScrapperDetailsButton(proc);   // mostra botão "Iniciar Scrapper" para admin
  renderDetailsStatus(proc);

  const emailsContainer = document.getElementById("emailsContainer");
  emailsContainer.innerHTML = "";
  
  if (selected.__dv === 'OUTLOOK' || currentOrg === 'OUTLOOK' || (selected.Tipo && selected.Tipo.toUpperCase()==='OUTLOOK')) {
    const body = (selected.Email || selected.BodyClean || selected.BodyClean || '').toString();
    
    if (body.trim()) {
      const segments = splitEmailIntoSegments(body);
      
      segments.forEach((segment, idx) => {
        const card = document.createElement('div');
        card.className = 'email-card';
        
        const segmentType = segment.type === 'reply' ? 'Resposta' : 'Email Recebido';
        const typeClass = segment.type === 'reply' ? 'email-reply' : 'email-received';
        
        const normalized = normalizeEmailBody(segment.text);
        const safe = escapeHtml(normalized).replace(/\n/g, '<br>');
        
        const assunto = escapeHtml(selected.Assunto || selected.assunto || selected.__outlook?.Subject || '—');
        const dataHora = escapeHtml(selected['Data/Hora'] || selected.ReceivedTime || '—');
        
        card.innerHTML = `
          <div class="email-header ${typeClass}">
            <div class="email-type-badge">${segmentType} ${segments.length > 1 ? `(${idx + 1}/${segments.length})` : ''}</div>
            <div class="email-date">${dataHora}</div>
            <div class="email-subject">${assunto}</div>
          </div>
          <div class="email-body">${safe}</div>
        `;
        
        emailsContainer.appendChild(card);
      });
    } else {
      const card = document.createElement('div');
      card.className = 'email-card';
      card.innerHTML = `
        <div class="email-header">
          <div class="email-date">—</div>
          <div class="email-subject">Sem conteúdo</div>
        </div>
        <div class="email-body">(nenhuma mensagem encontrada)</div>
      `;
      emailsContainer.appendChild(card);
    }
  }

  if (currentOrg === 'FCA') {
    // Ajusta título do painel
    const panelTitle = document.getElementById('emailsPanelTitle');
    if (panelTitle) panelTitle.textContent = 'Relatórios';

    const docs = selected.__documents || selected.__docs || selected.Documentos || selected.documentos || selected.docs || null;

    if (Array.isArray(docs) && docs.length) {
      docs.forEach(d => {
        const card = document.createElement('div');
        card.className = 'email-card';

        const relatorio = escapeHtml(d.relatorio || '—');
        const avaliacaoRaw = (d.avaliacao || '').trim();
        const avaliacao = escapeHtml(avaliacaoRaw || '—');

        const url = d.arquivo_url || d.documentlink || "";
        const nome = escapeHtml(d.arquivo_nome || d.relatorio || "Documento");

        const linkHtml = url
          ? `<a href="${escapeHtml(url)}" target="_blank" class="doc-link">${nome}</a>`
          : '—';

        const checked = /valid/i.test(avaliacaoRaw);
        const checkHtml = `<span class="doc-check ${checked ? 'checked' : 'rejected'}">${checked ? '✓' : '✕'}</span>`;

        card.innerHTML = `
          <div class="email-header">
            <div class="email-date">${relatorio}</div>
            <div class="email-subject"></div>
          </div>
          <div class="email-body">
            <div class="doc-eval">
              ${checkHtml}
              <span class="doc-status">${avaliacao}</span>
            </div>
          </div>
          <div class="email-header">
            <div class="email-date">${linkHtml}</div>
            <div class="email-subject"></div>
          </div>
        `;

        emailsContainer.appendChild(card);
      });
    }
 else {
      // sem documentos
      const card = document.createElement('div');
      card.className = 'email-card';
      card.innerHTML = `
        <div class="email-header">
          <div class="email-date">—</div>
          <div class="email-subject">Sem documentos</div>
        </div>
        <div class="email-body">(nenhum documento encontrado)</div>
      `;
      emailsContainer.appendChild(card);
    }
  }
  else {
    // Exibir emails (DER/outros)
    const temEmailsArray = selected.__emails && Array.isArray(selected.__emails) && selected.__emails.length > 0;
    const temEmailConcat = selected['Email'] && selected['Email'].includes('||||');
    const temEmailUnico  = selected['Email'] && selected['Email'].trim().length > 0;

    if (temEmailsArray) {
      selected.__emails.forEach(e => {
        const card = document.createElement("div");
        card.className = "email-card";
        const normalized = normalizeEmailBody(e.mensagem || e.body || e.text || '');
        const safe = escapeHtml(normalized).replace(/\n/g, '<br>');
        const subject = escapeHtml(e.assunto || e.subject || '—');
        const date = escapeHtml(e.data_hora || e.date || '—');
        card.innerHTML = `
          <div class="email-header">
            <div class="email-date">${date}</div>
            <div class="email-subject">${subject}</div>
          </div>
          <div class="email-body">${safe}</div>
        `;
        emailsContainer.appendChild(card);
      });
    } else if (temEmailConcat) {
      const emailParts    = selected['Email'].split('||||').map(p => p.trim());
      const dataHoraParts = (selected['Data/Hora'] || '').split('||||').map(p => p.trim());
      const assuntoParts  = (selected['Assunto']   || '').split('||||').map(p => p.trim());
      emailParts.forEach((txt, i) => {
        const card = document.createElement('div');
        card.className = 'email-card';
        const normalized = normalizeEmailBody(txt || '');
        const safe = escapeHtml(normalized).replace(/\n/g, '<br>');
        card.innerHTML = `
          <div class="email-header">
            <div class="email-date">${escapeHtml(dataHoraParts[i] || '—')}</div>
            <div class="email-subject">${escapeHtml(assuntoParts[i] || '—')}</div>
          </div>
          <div class="email-body">${safe}</div>
        `;
        emailsContainer.appendChild(card);
      });
    } else if (temEmailUnico) {
      const card = document.createElement('div');
      card.className = 'email-card';
      const normalized = normalizeEmailBody(selected['Email']);
      const safe = escapeHtml(normalized).replace(/\n/g, '<br>');
      card.innerHTML = `
        <div class="email-header">
          <div class="email-date">${escapeHtml(selected['Data/Hora'] || '—')}</div>
          <div class="email-subject">${escapeHtml(selected['Assunto'] || '—')}</div>
        </div>
        <div class="email-body">${safe}</div>
      `;
      emailsContainer.appendChild(card);
    } else {
      const card = document.createElement('div');
      card.className = 'email-card';
      card.innerHTML = `
        <div class="email-header">
          <div class="email-date">—</div>
          <div class="email-subject">Sem emails</div>
        </div>
        <div class="email-body">(nenhuma mensagem encontrada)</div>
      `;
      emailsContainer.appendChild(card);
    }
  }


  // Navegar para a aba detalhes
  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
  document.querySelector('[data-tab="detalhes"]').classList.add('active');
  document.getElementById('detalhes-tab').classList.add('active');
  updateOrgTabsState();
  toggleEmailsPanel(true);
}

function setupEditableFields(process) {
  if (!process) {
    console.error('Processo não definido para campos editáveis');
    return;
  }

  // Campo NS
  const editNS = document.getElementById('editNS');
  if (editNS) {
    // Atualiza estado do botão Scrapper em tempo real ao digitar
    editNS.addEventListener('input', function() {
      if (typeof renderScrapperDetailsButton === 'function') {
        renderScrapperDetailsButton(process);
      }
    });

    editNS.addEventListener('change', async function() {
      const newValue = this.value.trim();
      
      // Atualizar localmente
      selected.NS = newValue;
      selected.ns = newValue;
      selected.ExtractedNS = newValue;
      
      // Encontrar e atualizar no array principal
      const mainRow = data.rows.find(r => 
        r.__process === process || 
        r.ExtractedProcesso === process ||
        r.col_1 === process || 
        r[data.headers[0]] === process
      );
      
      if (mainRow) {
        mainRow.NS = newValue;
        mainRow.ns = newValue;
        mainRow.ExtractedNS = newValue;
      }
      
      // Atualizar no servidor
      const success = await updateField(process, 'NS', newValue);
      
      if (success) {
        // Atualizar a tabela
        renderTable();
        console.log('Campo NS atualizado com sucesso');
      }
    });
  }

  // Campo Modalidade
  const editModalidade = document.getElementById('editModalidade');
  if (editModalidade) {
    editModalidade.addEventListener('change', async function() {
      const newValue = this.value;
      
      // Atualizar localmente
      selected.Modalidade = newValue;
      selected.modalidade = newValue;
      
      // Encontrar e atualizar no array principal
      const mainRow = data.rows.find(r => 
        r.__process === process || 
        r.ExtractedProcesso === process ||
        r.col_1 === process || 
        r[data.headers[0]] === process
      );
      
      if (mainRow) {
        mainRow.Modalidade = newValue;
        mainRow.modalidade = newValue;
      }
      
      // Atualizar no servidor
      const success = await updateField(process, 'Modalidade', newValue);
      
      if (success) {
        // Atualizar a tabela
        renderTable();
        console.log('Campo Modalidade atualizado com sucesso');
      }
    });
  }

  // Campo Responsável (apenas coordenador/admin)
  const editResp = document.getElementById('editResponsavel');
  if (editResp) {
    const currentResp = selected.__responsavel || statuses[process]?.responsavel || '';
    // Carregar técnicos e popular dropdown
    fetch('/api/technicians')
      .then(r => r.json())
      .then(d => {
        if (!d.ok) return;
        editResp.innerHTML = '<option value="">Não atribuído</option>';
        (d.technicians || []).forEach(t => {
          const opt = document.createElement('option');
          opt.value = t.matricula;
          opt.textContent = `${t.matricula} | ${t.nome}`;
          if (t.matricula === currentResp) opt.selected = true;
          editResp.appendChild(opt);
        });
      })
      .catch(e => console.error('[responsavel] Erro ao carregar técnicos:', e));

    editResp.addEventListener('change', async function() {
      const newResp = this.value;
      try {
        const resp = await fetch(`/api/process/${encodeURIComponent(process)}/assign`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            responsavel: newResp || null,
            user_perfil: getUserPerfil(),
            user_id: getUserMatricula(),
          }),
        });
        const result = await resp.json();
        if (result.ok) {
          selected.__responsavel = newResp;
          if (statuses[process]) statuses[process].responsavel = newResp;
          else statuses[process] = { responsavel: newResp };
          console.log(`Responsável atualizado: ${result.nome}`);
          if (typeof window.feriasModule?.showToast === 'function') {
            window.feriasModule.showToast(`Responsável atribuído: ${result.nome}`, 'success');
          }
        } else {
          alert('Erro: ' + (result.error || 'Falha ao atribuir.'));
        }
      } catch (e) {
        alert('Erro de conexão ao atribuir responsável.');
      }
    });
  }
}

async function updateField(process, field, value) {
  if (!process) {
    console.error('Processo não definido para atualização');
    return false;
  }

  const payload = { 
    process: process, 
    field: field, 
    value: value 
  };

  try {
    const response = await fetch('/api/update-field', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    const result = await response.json();
    
    if (result.success) {
      console.log(`Campo ${field} atualizado para: ${value}`);
      return true;
    } else {
      console.error('Erro ao atualizar campo:', result.message);
      alert(`Erro ao salvar: ${result.message}`);
      return false;
    }
  } catch (error) {
    console.error('Erro na requisição de atualização:', error);
    alert('Erro de conexão ao salvar alteração.');
    return false;
  }
}

function toggleEmailsPanel(show) {
  const container = document.querySelector('.container');
  const emailsPanel = document.getElementById('emailsPanel');
  
  if (emailsPanel) {
    if (show) {
      container.classList.add('with-emails');
      emailsPanel.style.display = 'flex';
    } else {
      container.classList.remove('with-emails');
      emailsPanel.style.display = 'none';
    }
  }
}

let autoRefreshTimer = null;
let lastStatusesHash = '';

async function refreshFromServer() {
  try {
    const s = await fetch('/api/statuses');
    const newStatuses = await s.json();

    const newHash = JSON.stringify(newStatuses);
    if (newHash === lastStatusesHash) return; // nada mudou

    lastStatusesHash = newHash;
    statuses = newStatuses;

    renderTable();
    renderSummary();

    if (selected?.__process) {
      renderDetailsStatus(selected.__process);
    }
  } catch (err) {
    console.error('[auto-refresh] erro:', err);
  }
}


// --- formatação de Situação (preserva siglas específicas) ---
function formatSituacao(raw) {
  if (!raw) return '';
  const s = String(raw).trim();
  const low = s.toLowerCase();

  // siglas que devem ficar em UPPER (adicione outras se necessário)
  const ACRONIMOS = new Set(['antt','tap','tlu','tcr']);

  if (ACRONIMOS.has(low)) return low.toUpperCase();

  // Se for todas maiúsculas no original, manter (provável que já seja sigla)
  if (s === s.toUpperCase()) return s;

  // Caso normal: transformar a primeira letra em maiúscula e o resto minúsculo
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

function getFieldValueForHeader(row, headerLabel) {
  if (!row) return '';
  switch ((headerLabel || '').toLowerCase()) {
    case 'processo':
      return escapeHtml(row.ExtractedProcesso || row.col_1 || row[data.headers?.[0]] || '');
    case 'tipo':
      return escapeHtml(row['Tipo'] || row['tipo'] || row['Type'] || row['type'] || row.col_2 || '');
    case 'data':
      return escapeHtml(row['Data'] || row['Data/Hora'] || row['data_hora'] || row['data'] || row['date'] || row.col_2 || '');
    case 'descrição':
    case 'descricao':
      return escapeHtml(row['Descrição'] || row['Descricao'] || row['descricao'] || row.col_3 || '');
    case 'situação':
    case 'situacao':
      return escapeHtml(formatSituacao(row['Situação'] || row['Situacao'] || row['situacao'] || row.col_4 || ''));
    case 'modalidade':
      return escapeHtml(row['Modalidade'] || row['modalidade'] || '');
    case 'ns':
      return escapeHtml(row['NS'] || row['ns'] || '');
    default:
      return escapeHtml(row[headerLabel] || '');
  }
}

document.getElementById('saveNoteBtn').onclick = async () => {
  if (!selected) return alert('Selecione um processo.');
  const proc = selected.__process || 
             selected.ExtractedProcesso || 
             selected.col_1 || '';
  const note = document.getElementById('noteInput').value || '';
  const current = statuses[proc]?.status || '';

  const payload = { process: proc, status: current, note };
  const result = await postToEndpoints(payload);
  if (!result.ok) return alert('Erro ao salvar observação.');

  // atualizar local
  statuses[proc] = statuses[proc] || {};
  statuses[proc].note = note;
  statuses[proc].timestamp = new Date().toISOString();

  renderTable();
  renderSummary();
  selectRow(data.rows.findIndex(r => (r.__process===proc) || (r.col_1===proc) || (r[data.headers[0]]===proc)));
  alert("Observação salva!");
};

/*document.getElementById('uploadForm').onsubmit = async e => {
  e.preventDefault();
  const file = document.getElementById('csvFile').files[0];
  if (!file) { alert('Escolha um arquivo'); return; }
  const fd = new FormData(); fd.append('csv', file);
  const r = await fetch('http://localhost:3000/api/upload', { method:'POST', body: fd });
  const j = await r.json();
  if (j.ok) { await load(); alert('CSV carregado.'); } else alert('Upload falhou');
};*/

// Inicializar abas quando o DOM estiver carregado

const clearButton = document.getElementById('clearAllFilters');
clearButton.addEventListener('click', () => {
  currentSituacaoFilter = '';
  currentStatusFilter = '';
  currentAcaoFilter = '';

  // Remover seleções visuais
  document.querySelectorAll('.filter-option').forEach(option => {
    option.classList.remove('selected');
  });

  renderTable();
  renderSummary();
});

// ==========================================
// MÓDULO SCRAPPER – integração admin
// ==========================================

/**
 * Formata timestamp "agora" para log
 */
function scrapperTimestamp() {
  return new Date().toLocaleTimeString('pt-BR', { hour:'2-digit', minute:'2-digit', second:'2-digit' });
}

/**
 * Adiciona uma entrada ao painel de logs da aba Scrapper
 * @param {string} mensagem
 * @param {'info'|'success'|'error'|'progress'} tipo
 */
function scrapperLog(mensagem, tipo = 'info') {
  const container = document.getElementById('scrapper-logs');
  if (!container) return;

  const entry = document.createElement('div');
  entry.className = `scrapper-log-entry scrapper-log-${tipo}`;

  const ts = document.createElement('span');
  ts.className = 'scrapper-log-timestamp';
  ts.textContent = `[${scrapperTimestamp()}]`;

  entry.appendChild(ts);
  entry.appendChild(document.createTextNode(mensagem));
  container.appendChild(entry);

  // Auto-scroll até o fundo
  container.scrollTop = container.scrollHeight;
}

/**
 * Limpa todos os logs e escreve mensagem padrão
 */
function scrapperLimparLogs() {
  const container = document.getElementById('scrapper-logs');
  if (!container) return;
  container.innerHTML = '';
  scrapperLog('Logs limpos.', 'info');
}

/**
 * Atualiza a barra de progresso na aba Scrapper
 * @param {number} pct  0-100
 * @param {string} texto
 */
function scrapperSetProgress(pct, texto) {
  const section = document.getElementById('scrapper-progress-section');
  const fill    = document.getElementById('scrapper-progress-fill');
  const label   = document.getElementById('scrapper-progress-text');
  if (section) section.style.display = 'flex';
  if (fill)    fill.style.width = pct + '%';
  if (label)   label.textContent = texto;
}

/**
 * Esconde a barra de progresso
 */
function scrapperHideProgress() {
  const section = document.getElementById('scrapper-progress-section');
  if (section) section.style.display = 'none';
}

/**
 * Chamada uma vez no DOMContentLoaded.
 * – Expõe a aba "Scrapper" se o usuário for admin.
 * – Conecta os event-listeners da aba (executar, limpar logs).
 */
function initScrapperTab() {
  if (!userHasPermission('admin')) return;  // só admin vê a aba

  // 1) NÃO mostrar o botão da aba (acesso é via menu ☰)
  // const tabBtn = document.querySelector('.scrapper-tab-btn');
  // if (tabBtn) tabBtn.style.display = 'inline-block';

  // 2) Mostrar o bloco "Iniciar Scrapper" no detalhes (estrutura existe, visibilidade é por JS)
  const detailsBlock = document.getElementById('scrapper-details-block');
  if (detailsBlock) detailsBlock.style.display = 'block';

  // 3) Botão "Executar Scrapper" na aba Scrapper
  const btnExecutar = document.getElementById('btnExecutarScrapper');
  if (btnExecutar) {
    btnExecutar.addEventListener('click', scrapperExecutar);
  }

  // 4) Botão "Limpar" logs
  const btnLimpar = document.getElementById('btnLimparLogs');
  if (btnLimpar) {
    btnLimpar.addEventListener('click', scrapperLimparLogs);
  }
}

/**
 * Renderiza (ou atualiza) o botão "Iniciar Scrapper" na aba Detalhes.
 * Chamado toda vez que selectRow é executado.
 */
function renderScrapperDetailsButton(proc) {
  const block   = document.getElementById('scrapper-details-block');
  const btn     = document.getElementById('btnIniciarScrapper');
  const errSpan = document.getElementById('scrapper-details-error');

  // Se não-admin, garante que o bloco está oculto e retorna
  if (!userHasPermission('admin')) {
    if (block) block.style.display = 'none';
    return;
  }

  // Bloco visível para admin
  if (block) block.style.display = 'block';

  // Lê o valor atual do campo NS (pode ter sido editado pelo usuário)
  const editNS = document.getElementById('editNS');
  const nsValue = editNS ? editNS.value.trim() : (selected ? (selected.NS || selected.ns || selected.ExtractedNS || '') : '');

  if (!nsValue) {
    // NS vazio → botão desabilitado + mensagem
    if (btn) btn.disabled = true;
    if (errSpan) errSpan.textContent = 'Informe o número da nota para iniciar o scrapper.';

    // Também atualiza o painel da aba Scrapper
    const notaValor = document.getElementById('scrapper-nota-valor');
    const notaAviso = document.getElementById('scrapper-nota-aviso');
    if (notaValor) notaValor.textContent = '—';
    if (notaAviso) notaAviso.style.display = 'inline';

    const btnExec = document.getElementById('btnExecutarScrapper');
    if (btnExec) btnExec.disabled = true;
  } else {
    // NS preenchido → botão habilitado
    if (btn) btn.disabled = false;
    if (errSpan) errSpan.textContent = '';

    // Atualiza painel Scrapper
    const notaValor = document.getElementById('scrapper-nota-valor');
    const notaAviso = document.getElementById('scrapper-nota-aviso');
    if (notaValor) notaValor.textContent = nsValue;
    if (notaAviso) notaAviso.style.display = 'none';

    const btnExec = document.getElementById('btnExecutarScrapper');
    if (btnExec) btnExec.disabled = false;
  }

  // Atualizar listener no botão do Detalhes (remove anterior para evitar duplicatas)
  if (btn) {
    const clone = btn.cloneNode(true);
    btn.parentNode.replaceChild(clone, btn);
    clone.addEventListener('click', () => {
      // Navegar para a aba Scrapper e executar
      document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
      const scrapperTab = document.querySelector('[data-tab="scrapper"]');
      if (scrapperTab) scrapperTab.classList.add('active');
      document.getElementById('scrapper-tab').classList.add('active');
      toggleEmailsPanel(false);

      // Pequeno delay para garantir que a aba já está visível antes de executar
      setTimeout(scrapperExecutar, 150);
    });
  }
}

/**
 * Função principal de execução do scrapper.
 * Coleta credenciais + nota, faz POST para /api/scrapper, exibe logs.
 */
async function scrapperExecutar() {
  // --- Validação de credenciais ---
  const email = (document.getElementById('scrapper-email')?.value || '').trim();
  const senha = (document.getElementById('scrapper-senha')?.value || '').trim();

  if (!email) {
    scrapperLog('E-mail não preenchido. Informe suas credenciais SAP.', 'error');
    return;
  }
  if (!senha || senha.length < 6) {
    scrapperLog('Senha inválida. A senha deve ter pelo menos 6 caracteres.', 'error');
    return;
  }

  // --- Validação da nota ---
  const editNS   = document.getElementById('editNS');
  const nota     = editNS ? editNS.value.trim() : '';
  if (!nota) {
    scrapperLog('Informe o número da nota para iniciar o scrapper.', 'error');
    return;
  }

  // --- UI: desabilitar botões durante execução ---
  const btnExec   = document.getElementById('btnExecutarScrapper');
  const btnDet    = document.getElementById('btnIniciarScrapper');
  if (btnExec) btnExec.disabled = true;
  if (btnDet)  btnDet.disabled  = true;

  scrapperLog(`Iniciando scrapper para nota: ${nota}`, 'info');
  scrapperSetProgress(5, 'Enviando requisição…');

  try {
    // --- POST para o servidor ---
    const response = await fetch('/api/scrapper', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nota: nota,
        credentials: { email, password: senha },
        matricula: getUserMatricula()
      })
    });

    scrapperSetProgress(30, 'Aguardando resposta do servidor…');

    const result = await response.json();

    if (result.success) {
      scrapperSetProgress(100, 'Concluído com sucesso');
      scrapperLog(result.message || 'Scrapper executado com sucesso.', 'success');

      // Exibir logs do servidor se retornados
      if (Array.isArray(result.logs)) {
        result.logs.forEach(l => scrapperLog(l, 'info'));
      }
    } else {
      scrapperHideProgress();
      scrapperLog(`Erro: ${result.error || result.message || 'Resposta inesperada do servidor.'}`, 'error');

      if (Array.isArray(result.logs)) {
        result.logs.forEach(l => scrapperLog(l, 'error'));
      }
    }
  } catch (err) {
    scrapperHideProgress();
    scrapperLog(`Erro de conexão: ${err.message}`, 'error');
  } finally {
    // --- Reabilitar botões ---
    if (btnExec) btnExec.disabled = !nota;
    if (btnDet)  btnDet.disabled  = !nota;
  }
}

// Expor no window para uso em index.html se necessário
window.initScrapperTab            = initScrapperTab;
window.renderScrapperDetailsButton = renderScrapperDetailsButton;
window.scrapperLog                = scrapperLog;

// ==========================================

window.renderChart = renderChart;

// ==========================================
// RESUMO POR TÉCNICO
// ==========================================

let _currentTechFilter = ''; // matricula do técnico filtrado (persiste entre abas)

async function loadResumoTecnico() {
  const select = document.getElementById('resumoTechSelect');
  if (!select) return;

  // Carregar lista de técnicos se ainda não foi feito
  if (select.options.length <= 1) {
    try {
      const r = await fetch('/api/technicians');
      const d = await r.json();
      if (d.ok) {
        (d.technicians || []).forEach(t => {
          const opt = document.createElement('option');
          opt.value = t.matricula;
          opt.textContent = `${t.matricula} | ${t.nome}`;
          select.appendChild(opt);
        });
      }
    } catch (_) {}
  }

  // Se já há filtro ativo, pré-selecionar
  if (_currentTechFilter) {
    select.value = _currentTechFilter;
    renderResumoTecnico(_currentTechFilter);
  }
}

function renderResumoTecnico(matricula) {
  const container = document.getElementById('resumoTechContent');
  if (!container) return;

  if (!matricula) {
    container.innerHTML = '<div style="color:#999;padding:20px;text-align:center;">Selecione um técnico para ver o resumo.</div>';
    return;
  }

  // Filtrar processos atribuídos a este técnico
  const allRows = data.rows || [];
  const techRows = allRows.filter(r => {
    const proc = r.__process || '';
    const resp = r.__responsavel || statuses[proc]?.responsavel || '';
    return resp === matricula;
  });

  // Contadores por status
  let treated = 0, inProgress = 0, untreated = 0, blank = 0;
  techRows.forEach(r => {
    const proc = r.__process || '';
    const st = statuses[proc]?.status || '';
    if (st === 'treated') treated++;
    else if (st === 'in-progress') inProgress++;
    else if (st === 'untreated') untreated++;
    else blank++;
  });

  const total = techRows.length;

  // Buscar nome do técnico
  const sel = document.getElementById('resumoTechSelect');
  const selOpt = sel ? Array.from(sel.options).find(o => o.value === matricula) : null;
  const techLabel = selOpt ? selOpt.textContent : matricula;

  let html = `<p style="font-size:13px;color:#555;margin-bottom:12px;">Técnico: <strong>${escapeHtml(techLabel)}</strong> — ${total} processo(s) atribuído(s)</p>`;

  html += `<div class="resumo-tech-cards">
    <div class="resumo-tech-card" style="background:#e8f5e9;color:#0A4A18;">
      <span class="rtc-num">${treated}</span>Tratados
    </div>
    <div class="resumo-tech-card" style="background:#fff3e0;color:#AA6600;">
      <span class="rtc-num">${inProgress}</span>Em andamento
    </div>
    <div class="resumo-tech-card" style="background:#fce4ec;color:#AA3300;">
      <span class="rtc-num">${untreated}</span>Não tratados
    </div>
    <div class="resumo-tech-card" style="background:#f5f5f5;color:#666;">
      <span class="rtc-num">${blank}</span>Sem status
    </div>
  </div>`;

  if (techRows.length > 0) {
    html += '<table class="resumo-tech-table"><thead><tr><th>Processo</th><th>NS</th><th>Situação</th><th>Status</th></tr></thead><tbody>';
    techRows.forEach(r => {
      const proc = r.__process || '';
      const ns = r.NS || r.ns || '';
      const situacao = r['Situação'] || '';
      const st = statuses[proc]?.status || '';
      const stLabel = { treated:'Tratado', 'in-progress':'Em andamento', untreated:'Não tratado' }[st] || 'Sem status';
      html += `<tr><td>${escapeHtml(proc)}</td><td>${escapeHtml(ns)}</td><td>${escapeHtml(situacao)}</td><td>${escapeHtml(stLabel)}</td></tr>`;
    });
    html += '</tbody></table>';
  }

  container.innerHTML = html;
}

function filterByTechnician() {
  const select = document.getElementById('resumoTechSelect');
  if (!select) return;
  _currentTechFilter = select.value;
  renderResumoTecnico(_currentTechFilter);

  // Filtrar a aba Processos pelo técnico selecionado
  renderTable();
  renderSummary();
}

function clearTechnicianFilter() {
  _currentTechFilter = '';
  const select = document.getElementById('resumoTechSelect');
  if (select) select.value = '';
  renderResumoTecnico('');
  renderTable();
  renderSummary();
}

// Patch applyFilters to include technician filter
const _originalApplyFilters = applyFilters;
applyFilters = function(rows) {
  let filtered = _originalApplyFilters(rows);
  if (_currentTechFilter) {
    filtered = filtered.filter(r => {
      const proc = r.__process || '';
      const resp = r.__responsavel || (statuses[proc] && statuses[proc].responsavel) || '';
      return resp === _currentTechFilter;
    });
  }
  return filtered;
};

load();