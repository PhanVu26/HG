const KEY = 'familyFinanceBudget_v1';

const DEFAULT_CATEGORIES = [
  { id: 'living', name: 'Sinh hoạt', percent: 40, color: '#d58b72', group: 'expense' },
  { id: 'family', name: 'Hiếu hỉ', percent: 6, color: '#d3a24e', group: 'expense' },
  { id: 'emergency', name: 'Dự phòng', percent: 16, color: '#4b9a7a', group: 'saving' },
  { id: 'goal', name: 'Quỹ mục tiêu', percent: 14, color: '#668fc4', group: 'saving' },
  { id: 'investment', name: 'Đầu tư', percent: 24, color: '#9279bb', group: 'investment' }
];

const $ = id => document.getElementById(id);

const money = n =>
  new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 }).format(Math.round(Number(n) || 0)) + ' ₫';

const nowMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

const todayDate = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

let db = load();
let draftAmounts = [];
let toastTimer;

function normalizeDb(raw) {
  const categories = Array.isArray(raw?.categories) && raw.categories.length
    ? raw.categories.map(c => ({
        id: String(c.id || ('cat_' + Math.random().toString(36).slice(2, 8))),
        name: String(c.name || 'Danh mục').trim() || 'Danh mục',
        percent: Number(c.percent) || 0,
        color: c.color || '#496987',
        group: ['expense', 'saving', 'investment'].includes(c.group) ? c.group : 'expense'
      }))
    : DEFAULT_CATEGORIES.map(x => ({ ...x }));

  const months = raw?.months && typeof raw.months === 'object' ? raw.months : {};

  const transactions = Array.isArray(raw?.transactions)
    ? raw.transactions
        .filter(t => t && Number(t.amount) > 0)
        .map(t => ({
          id: String(t.id || ('tx_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6))),
          date: /^\d{4}-\d{2}-\d{2}$/.test(String(t.date || '')) ? t.date : todayDate(),
          categoryId: categories.some(c => c.id === t.categoryId) ? t.categoryId : categories[0].id,
          amount: Math.max(0, Math.round(Number(t.amount) || 0)),
          note: String(t.note || '').trim()
        }))
    : [];

  return { categories, months, transactions };
}

function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY));
    if (raw && (raw.months || raw.categories || raw.transactions)) {
      return normalizeDb(raw);
    }
  } catch (_) {}
  return normalizeDb({ categories: DEFAULT_CATEGORIES, months: {}, transactions: [] });
}

function save() {
  localStorage.setItem(KEY, JSON.stringify(db));
}

function escapeHtml(str) {
  return String(str || '')
    .replaceAll('&', '&')
    .replaceAll('<', '<')
    .replaceAll('>', '>')
    .replaceAll('"', '"');
}

function getCategoryById(id) {
  return db.categories.find(c => c.id === id) || db.categories[0] || {
    id: 'other',
    name: 'Khác',
    color: '#858d99',
    group: 'expense'
  };
}

// Bộ lọc đồng bộ: Tháng / Quý / Năm
function getFilterState() {
  const type = $('periodType').value;
  const monthVal = $('periodMonthInput').value || nowMonth();
  const [mYear, mMonth] = monthVal.split('-').map(Number);
  const quarter = Number($('periodQuarterSelect').value) || Math.floor((mMonth - 1) / 3) + 1;
  const yearVal = Number($('periodYearInput').value) || mYear || new Date().getFullYear();

  if (type === 'month') {
    const ym = `${mYear}-${String(mMonth).padStart(2, '0')}`;
    return {
      type: 'month',
      monthKey: ym,
      monthKeys: [ym],
      label: `Tháng ${mMonth}/${mYear}`
    };
  }

  if (type === 'quarter') {
    const startMonth = (quarter - 1) * 3 + 1;
    const monthKeys = [0, 1, 2].map(i => `${yearVal}-${String(startMonth + i).padStart(2, '0')}`);
    return {
      type: 'quarter',
      year: yearVal,
      quarter,
      monthKeys,
      label: `Quý ${quarter}/${yearVal}`
    };
  }

  const monthKeys = Array.from({ length: 12 }, (_, i) => `${yearVal}-${String(i + 1).padStart(2, '0')}`);
  return {
    type: 'year',
    year: yearVal,
    monthKeys,
    label: `Năm ${yearVal}`
  };
}

function syncPeriodInputsVisibility() {
  const type = $('periodType').value;
  $('periodMonthWrap').hidden = type !== 'month';
  $('periodQuarterWrap').hidden = type !== 'quarter';
  $('periodYearWrap').hidden = type === 'month';

  if (type === 'quarter' && !$('periodYearInput').value) {
    $('periodYearInput').value = ($('periodMonthInput').value || nowMonth()).slice(0, 4);
  }
}

function aggregatePeriod(filter) {
  const savedMonths = filter.monthKeys
    .filter(k => db.months[k])
    .map(k => ({ key: k, ...db.months[k] }));

  const income = savedMonths.reduce((sum, m) => sum + (Number(m.income) || 0), 0);
  const planByCat = {};
  const actualByCat = {};

  db.categories.forEach(c => {
    planByCat[c.id] = 0;
    actualByCat[c.id] = 0;
  });

  savedMonths.forEach(m => {
    (m.allocations || []).forEach(a => {
      if (planByCat[a.id] !== undefined) {
        planByCat[a.id] += Number(a.amount) || 0;
      } else {
        planByCat[a.id] = (planByCat[a.id] || 0) + (Number(a.amount) || 0);
      }
    });
  });

  const filteredTransactions = db.transactions
    .filter(tx => {
      const txYm = (tx.date || '').slice(0, 7);
      return filter.monthKeys.includes(txYm);
    })
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));

  filteredTransactions.forEach(tx => {
    const cid = db.categories.some(c => c.id === tx.categoryId) ? tx.categoryId : db.categories[0]?.id;
    if (cid) {
      actualByCat[cid] = (actualByCat[cid] || 0) + (Number(tx.amount) || 0);
    }
  });

  const allocated = Object.values(planByCat).reduce((a, b) => a + b, 0);
  const actualTotal = filteredTransactions.reduce((sum, tx) => sum + (Number(tx.amount) || 0), 0);

  return {
    savedMonths,
    income,
    planByCat,
    actualByCat,
    allocated,
    actualTotal,
    remainingVsPlan: allocated - actualTotal,
    transactions: filteredTransactions
  };
}

function render() {
  const filter = getFilterState();
  const data = aggregatePeriod(filter);
  const isMonth = filter.type === 'month';

  // Hero card
  $('totalIncome').textContent = money(data.income);
  $('allocatedAmount').textContent = money(data.allocated);
  $('actualTotalAmount').textContent = money(data.actualTotal);
  $('remainingPlanAmount').textContent = money(data.remainingVsPlan);

  const usedRatio = data.allocated > 0
    ? Math.max(0, Math.min(100, (data.actualTotal / data.allocated) * 100))
    : 0;
  $('allocationProgress').style.width = usedRatio + '%';
  $('allocationProgress').style.background = data.actualTotal > data.allocated && data.allocated > 0
    ? '#f0958d'
    : '#b9ddca';

  $('periodStatus').textContent = `${data.savedMonths.length}/${filter.monthKeys.length} tháng có Plan`;
  $('heroNote').textContent = `${filter.label} · Plan đã phân bổ ${money(data.allocated)} · Thực chi ${money(data.actualTotal)} (${usedRatio.toFixed(1)}% Plan).`;

  // Summary cards (Plan vs Actual)
  const savingPlan = db.categories.filter(c => c.group === 'saving').reduce((s, c) => s + (data.planByCat[c.id] || 0), 0);
  const savingActual = db.categories.filter(c => c.group === 'saving').reduce((s, c) => s + (data.actualByCat[c.id] || 0), 0);
  const invPlan = db.categories.filter(c => c.group === 'investment').reduce((s, c) => s + (data.planByCat[c.id] || 0), 0);
  const invActual = db.categories.filter(c => c.group === 'investment').reduce((s, c) => s + (data.actualByCat[c.id] || 0), 0);

  $('savingTotal').textContent = money(savingPlan);
  $('savingActualNote').textContent = `Actual: ${money(savingActual)}`;
  $('investmentTotal').textContent = money(invPlan);
  $('investmentActualNote').textContent = `Actual: ${money(invActual)}`;

  $('chartSubtitle').textContent = `Kỳ ${filter.label} · ${db.categories.length} danh mục`;
  $('categorySubtitle').textContent = isMonth
    ? `Kế hoạch & thực tế ${filter.label}`
    : `Cộng dồn ${filter.label} (${data.savedMonths.length} tháng có Plan)`;
  $('txSubtitle').textContent = `${data.transactions.length} giao dịch trong ${filter.label}`;

  renderPlanVsActualChart(data);
  renderCategoryList(data, isMonth);
  renderTransactions(data.transactions);
  renderHistory();
}

function renderPlanVsActualChart(data) {
  const wrap = $('planVsActualChart');
  if (!db.categories.length) {
    wrap.innerHTML = '<div class="empty-state">Chưa có danh mục nào.</div>';
    return;
  }

  const maxVal = Math.max(
    1,
    ...db.categories.map(c => Math.max(data.planByCat[c.id] || 0, data.actualByCat[c.id] || 0))
  );

  wrap.innerHTML = db.categories.map(cat => {
    const planAmt = data.planByCat[cat.id] || 0;
    const actualAmt = data.actualByCat[cat.id] || 0;
    const planPct = Math.min(100, (planAmt / maxVal) * 100);
    const actualPct = Math.min(100, (actualAmt / maxVal) * 100);
    const diff = planAmt - actualAmt;
    const isOver = planAmt > 0 && actualAmt > planAmt;

    return `
      <div class="chart-bar-group">
        <div class="chart-row-head">
          <span class="chart-cat-title">
            <span class="cat-dot" style="background:${escapeHtml(cat.color)}"></span>
            ${escapeHtml(cat.name)}
          </span>
          <span class="chart-values">
            Chênh lệch: <strong class="${isOver ? 'over' : ''}">${diff >= 0 ? 'Còn ' : 'Vượt '}${money(Math.abs(diff))}</strong>
          </span>
        </div>
        <div class="chart-bars">
          <div class="bar-line">
            <span class="bar-label">Plan</span>
            <div class="bar-track"><div class="bar-fill-plan" style="width:${planPct}%"></div></div>
            <span class="bar-num">${money(planAmt)}</span>
          </div>
          <div class="bar-line">
            <span class="bar-label">Actual</span>
            <div class="bar-track"><div class="bar-fill-actual ${isOver ? 'exceed' : ''}" style="width:${actualPct}%"></div></div>
            <span class="bar-num">${money(actualAmt)}</span>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

function renderCategoryList(data, isMonth) {
  const list = $('categoryList');
  if (!db.categories.length) {
    list.innerHTML = '<div class="empty-state">Chưa có danh mục. Nhấn “Danh mục” để thêm mới.</div>';
    return;
  }

  list.innerHTML = db.categories.map(cat => {
    const planAmt = data.planByCat[cat.id] || 0;
    const actualAmt = data.actualByCat[cat.id] || 0;
    const pctOfIncome = data.income > 0 ? (planAmt / data.income) * 100 : 0;
    const actualRatio = planAmt > 0 ? (actualAmt / planAmt) * 100 : (actualAmt > 0 ? 100 : 0);
    const isOver = planAmt > 0 && actualAmt > planAmt;

    return `
      <div class="category-row">
        <div class="cat-top">
          <div class="cat-name-wrap">
            <span class="cat-dot" style="background:${escapeHtml(cat.color)}"></span>
            <div>
              <span class="cat-name">${escapeHtml(cat.name)}</span>
              <span class="cat-percent">${pctOfIncome.toFixed(1)}% thu</span>
            </div>
          </div>
          <div class="cat-amount">
            Plan: ${money(planAmt)}
          </div>
        </div>
        <div class="cat-track">
          <div class="cat-fill" style="width:${Math.min(100, actualRatio)}%;background:${isOver ? '#c85a53' : escapeHtml(cat.color)}"></div>
        </div>
        <div class="cat-meta">
          <span class="${isOver ? 'over-text' : ''}">Actual: ${money(actualAmt)} (${actualRatio.toFixed(0)}% Plan)</span>
          <span>${isMonth ? 'Theo tháng' : 'Cộng dồn kỳ'}</span>
        </div>
      </div>
    `;
  }).join('');
}

function renderTransactions(txList) {
  const box = $('transactionList');
  if (!txList.length) {
    box.innerHTML = '<div class="empty-state">Chưa có giao dịch thực tế nào trong kỳ này.<br>Nhấn “+ Thêm giao dịch” để ghi nhận.</div>';
    return;
  }

  box.innerHTML = txList.map(tx => {
    const cat = getCategoryById(tx.categoryId);
    return `
      <div class="history-item" data-tx-id="${escapeHtml(tx.id)}">
        <div class="tx-left" onclick="openTxModal('${escapeHtml(tx.id)}')">
          <span class="cat-dot" style="background:${escapeHtml(cat.color)}"></span>
          <div style="min-width:0">
            <strong>${escapeHtml(cat.name)}</strong>
            <small class="tx-note">${escapeHtml(tx.date)}${tx.note ? ' · ' + escapeHtml(tx.note) : ''}</small>
          </div>
        </div>
        <div class="history-amount">${money(tx.amount)}</div>
        <div class="tx-actions">
          <button type="button" class="mini-btn" onclick="openTxModal('${escapeHtml(tx.id)}')">Sửa</button>
          <button type="button" class="mini-btn danger" onclick="deleteTransaction('${escapeHtml(tx.id)}')">Xóa</button>
        </div>
      </div>
    `;
  }).join('');
}

function renderHistory() {
  const box = $('historyList');
  const entries = Object.entries(db.months).sort((a, b) => b[0].localeCompare(a[0])).slice(0, 8);
  if (!entries.length) {
    box.innerHTML = '<div class="empty-state">Lịch sử sẽ xuất hiện sau khi bạn lưu Plan tháng.</div>';
    return;
  }

  box.innerHTML = '';
  entries.forEach(([key, m]) => {
    const sum = (m.allocations || []).reduce((s, x) => s + (Number(x.amount) || 0), 0);
    const [y, mo] = key.split('-');
    const el = document.createElement('button');
    el.className = 'history-item';
    el.style.width = '100%';
    el.style.textAlign = 'left';
    el.innerHTML = `
      <span><strong>Tháng ${Number(mo)}/${y}</strong><small>Plan phân bổ ${money(sum)}</small></span>
      <span class="history-amount">${money(m.income)}<small>Thu nhập</small></span>
    `;
    el.onclick = () => {
      $('periodType').value = 'month';
      $('periodMonthInput').value = key;
      syncPeriodInputsVisibility();
      render();
      scrollTo({ top: 0, behavior: 'smooth' });
    };
    box.appendChild(el);
  });
}

// --- PHÂN BỔ PLAN: Nhập thu nhập & số tiền từng danh mục -> tự động tính % ---
function openBudget() {
  const key = $('periodMonthInput').value || nowMonth();
  const [y, mStr] = key.split('-');
  const existing = db.months[key];
  const incomeVal = existing ? Number(existing.income) || 0 : 0;

  $('budgetTitle').textContent = `Plan tháng ${Number(mStr)}/${y}`;
  $('incomeInput').value = incomeVal || '';

  draftAmounts = db.categories.map(c => {
    const found = existing?.allocations?.find(a => a.id === c.id);
    if (found !== undefined) return Math.round(Number(found.amount) || 0);
    return incomeVal > 0 ? Math.round((incomeVal * (Number(c.percent) || 0)) / 100) : 0;
  });

  renderBudgetEditor();
  $('budgetModal').hidden = false;
}

function renderBudgetEditor() {
  const box = $('allocationEditor');
  box.innerHTML = '';

  db.categories.forEach((cat, idx) => {
    const row = document.createElement('div');
    row.className = 'alloc-edit-row';
    row.innerHTML = `
      <div class="alloc-edit-top">
        <label><span class="cat-dot" style="background:${escapeHtml(cat.color)}"></span>${escapeHtml(cat.name)}</label>
        <span class="alloc-pct-badge" id="allocPctBadge_${idx}">0.0%</span>
      </div>
      <div class="alloc-edit-controls">
        <input class="amount-input" id="allocAmtInput_${idx}" type="number" min="0" step="10000" inputmode="numeric" placeholder="Số tiền (VNĐ)">
        <input class="percent-input" id="allocPctInput_${idx}" type="number" min="0" max="100" step="0.1" inputmode="decimal" title="Tỷ lệ %">
        <span>%</span>
      </div>
    `;

    const amtInput = row.querySelector(`#allocAmtInput_${idx}`);
    const pctInput = row.querySelector(`#allocPctInput_${idx}`);
    amtInput.value = draftAmounts[idx];

    // Khi nhập số tiền -> tự động cập nhật %
    amtInput.oninput = () => {
      draftAmounts[idx] = Math.max(0, Math.round(Number(amtInput.value) || 0));
      updateBudgetCalculations();
    };

    // Cho phép chỉnh nhanh theo % nếu muốn (tự tính ngược lại số tiền)
    pctInput.oninput = () => {
      const income = Math.max(0, Number($('incomeInput').value) || 0);
      const pct = Math.max(0, Math.min(100, Number(pctInput.value) || 0));
      draftAmounts[idx] = Math.round((income * pct) / 100);
      amtInput.value = draftAmounts[idx];
      updateBudgetCalculations();
    };

    box.appendChild(row);
  });

  updateBudgetCalculations();
}

function updateBudgetCalculations() {
  const income = Math.max(0, Number($('incomeInput').value) || 0);
  const totalAllocated = draftAmounts.reduce((s, n) => s + (Number(n) || 0), 0);
  const totalPct = income > 0 ? (totalAllocated / income) * 100 : 0;
  const diff = income - totalAllocated;

  db.categories.forEach((_, idx) => {
    const amt = Number(draftAmounts[idx]) || 0;
    const pct = income > 0 ? (amt / income) * 100 : 0;
    const badge = $(`allocPctBadge_${idx}`);
    const pctInput = $(`allocPctInput_${idx}`);
    if (badge) badge.textContent = `${pct.toFixed(1)}%`;
    if (pctInput && document.activeElement !== pctInput) {
      pctInput.value = Number(pct.toFixed(1));
    }
  });

  $('percentTotal').textContent = `${totalPct.toFixed(1)}%`;
  $('percentTotal').style.color = totalAllocated <= income ? 'var(--green)' : '#bd6b50';
  $('allocationMoney').textContent = money(totalAllocated);
  $('unallocatedEditorMoney').textContent = diff >= 0
    ? `Còn ${money(diff)}`
    : `Vượt ${money(Math.abs(diff))}`;
  $('unallocatedEditorMoney').style.color = diff >= 0 ? 'var(--text)' : '#b35d56';

  const msg = $('validationMessage');
  if (income <= 0) {
    msg.textContent = 'Nhập tổng thu nhập để tính tỷ lệ % chính xác.';
    msg.className = 'validation-message';
  } else if (diff < 0) {
    msg.textContent = `Tổng phân bổ đang vượt thu nhập ${money(Math.abs(diff))}. Bạn vẫn có thể lưu nếu cần.`;
    msg.className = 'validation-message';
  } else {
    msg.textContent = `Tỷ lệ phân bổ tự động: ${totalPct.toFixed(1)}% thu nhập (còn dư ${money(diff)}).`;
    msg.className = 'validation-message valid';
  }
}

function saveBudget() {
  const income = Number($('incomeInput').value);
  if (!Number.isFinite(income) || income <= 0) {
    return toast('Vui lòng nhập tổng thu nhập hợp lệ.');
  }

  const key = $('periodMonthInput').value || nowMonth();
  const allocations = db.categories.map((cat, idx) => {
    const amount = Math.max(0, Math.round(Number(draftAmounts[idx]) || 0));
    const percent = Number(((amount / income) * 100).toFixed(2));
    return { id: cat.id, percent, amount };
  });

  db.months[key] = {
    income: Math.round(income),
    allocations,
    updatedAt: new Date().toISOString()
  };

  save();
  $('budgetModal').hidden = true;
  render();
  toast('Đã lưu ngân sách Plan và tự động tính %.');
}

// --- GIAO DỊCH ACTUAL: Thêm / Sửa / Xóa ---
function populateTxCategorySelect(selectedId) {
  const sel = $('txCategory');
  sel.innerHTML = db.categories
    .map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`)
    .join('');
  if (selectedId && db.categories.some(c => c.id === selectedId)) {
    sel.value = selectedId;
  }
}

function openTxModal(txId = null) {
  if (!db.categories.length) {
    return toast('Vui lòng tạo ít nhất 1 danh mục trước.');
  }

  const tx = txId ? db.transactions.find(t => t.id === txId) : null;
  $('txModalTitle').textContent = tx ? 'Sửa giao dịch Actual' : 'Thêm giao dịch Actual';
  $('txId').value = tx ? tx.id : '';

  const filter = getFilterState();
  const defaultDate = filter.type === 'month' && nowMonth() !== filter.monthKey
    ? `${filter.monthKey}-01`
    : todayDate();

  $('txDate').value = tx ? tx.date : defaultDate;
  populateTxCategorySelect(tx ? tx.categoryId : db.categories[0].id);
  $('txAmount').value = tx ? tx.amount : '';
  $('txNote').value = tx ? tx.note : '';
  $('deleteTxBtn').hidden = !tx;
  $('txModal').hidden = false;
}

function saveTransaction(e) {
  e.preventDefault();
  const id = $('txId').value.trim();
  const date = $('txDate').value;
  const categoryId = $('txCategory').value;
  const amount = Math.round(Number($('txAmount').value) || 0);
  const note = $('txNote').value.trim();

  if (!date) return toast('Vui lòng chọn ngày giao dịch.');
  if (!categoryId) return toast('Vui lòng chọn danh mục.');
  if (!Number.isFinite(amount) || amount <= 0) return toast('Số tiền phải lớn hơn 0.');

  if (id) {
    const idx = db.transactions.findIndex(t => t.id === id);
    if (idx !== -1) {
      db.transactions[idx] = { id, date, categoryId, amount, note };
    }
    toast('Đã cập nhật giao dịch.');
  } else {
    db.transactions.push({
      id: 'tx_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      date,
      categoryId,
      amount,
      note
    });
    toast('Đã thêm giao dịch thực tế.');
  }

  save();
  $('txModal').hidden = true;
  render();
}

function deleteTransaction(id) {
  if (!confirm('Xóa giao dịch thực tế này?')) return;
  db.transactions = db.transactions.filter(t => t.id !== id);
  save();
  if (!$('txModal').hidden) $('txModal').hidden = true;
  render();
  toast('Đã xóa giao dịch.');
}

// --- CRUD DANH MỤC ---
function openCategoryModal() {
  resetCategoryForm();
  renderCategoryCrudList();
  $('categoryModal').hidden = false;
}

function resetCategoryForm() {
  $('catEditId').value = '';
  $('catNameInput').value = '';
  $('catColorInput').value = '#4b9a7a';
  $('catGroupInput').value = 'expense';
  $('saveCatBtn').textContent = '+ Thêm danh mục';
  $('cancelCatEditBtn').hidden = true;
}

function startEditCategory(catId) {
  const cat = db.categories.find(c => c.id === catId);
  if (!cat) return;
  $('catEditId').value = cat.id;
  $('catNameInput').value = cat.name;
  $('catColorInput').value = cat.color || '#496987';
  $('catGroupInput').value = cat.group || 'expense';
  $('saveCatBtn').textContent = 'Lưu thay đổi';
  $('cancelCatEditBtn').hidden = false;
}

function saveCategory(e) {
  e.preventDefault();
  const editId = $('catEditId').value.trim();
  const name = $('catNameInput').value.trim();
  const color = $('catColorInput').value || '#496987';
  const group = $('catGroupInput').value;

  if (!name) return toast('Vui lòng nhập tên danh mục.');

  if (editId) {
    const cat = db.categories.find(c => c.id === editId);
    if (cat) {
      cat.name = name;
      cat.color = color;
      cat.group = group;
    }
    toast('Đã cập nhật danh mục.');
  } else {
    const slug = name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    let id = slug || 'cat';
    if (db.categories.some(c => c.id === id)) {
      id = `${id}_${Date.now().toString(36).slice(-4)}`;
    }
    db.categories.push({ id, name, percent: 0, color, group });
    toast('Đã thêm danh mục mới.');
  }

  save();
  resetCategoryForm();
  renderCategoryCrudList();
  render();
}

function deleteCategory(catId) {
  if (db.categories.length <= 1) {
    return toast('Cần giữ lại ít nhất 1 danh mục.');
  }
  const target = db.categories.find(c => c.id === catId);
  if (!target) return;

  const txCount = db.transactions.filter(t => t.categoryId === catId).length;
  const planCount = Object.values(db.months).filter(m =>
    (m.allocations || []).some(a => a.id === catId && (Number(a.amount) || 0) > 0)
  ).length;

  const fallback = db.categories.find(c => c.id !== catId);
  const warning = (txCount || planCount)
    ? `Danh mục "${target.name}" đang có ${txCount} giao dịch và ${planCount} kỳ Plan. Dữ liệu sẽ chuyển sang "${fallback.name}". Tiếp tục xóa?`
    : `Xóa danh mục "${target.name}"?`;

  if (!confirm(warning)) return;

  // Chuyển giao dịch sang danh mục thay thế
  db.transactions.forEach(t => {
    if (t.categoryId === catId) t.categoryId = fallback.id;
  });

  // Gộp số tiền Plan sang danh mục thay thế
  Object.values(db.months).forEach(m => {
    if (!Array.isArray(m.allocations)) return;
    const removedAlloc = m.allocations.find(a => a.id === catId);
    m.allocations = m.allocations.filter(a => a.id !== catId);
    if (removedAlloc && (Number(removedAlloc.amount) || 0) > 0) {
      let targetAlloc = m.allocations.find(a => a.id === fallback.id);
      if (!targetAlloc) {
        targetAlloc = { id: fallback.id, percent: 0, amount: 0 };
        m.allocations.push(targetAlloc);
      }
      targetAlloc.amount = (Number(targetAlloc.amount) || 0) + (Number(removedAlloc.amount) || 0);
      if (m.income > 0) {
        targetAlloc.percent = Number(((targetAlloc.amount / m.income) * 100).toFixed(2));
      }
    }
  });

  db.categories = db.categories.filter(c => c.id !== catId);
  save();
  renderCategoryCrudList();
  render();
  toast('Đã xóa danh mục.');
}

function renderCategoryCrudList() {
  const box = $('categoryCrudList');
  const groupLabel = {
    expense: 'Chi tiêu',
    saving: 'Tích lũy',
    investment: 'Đầu tư'
  };

  box.innerHTML = db.categories.map(cat => `
    <div class="crud-item">
      <div class="cat-name-wrap">
        <span class="cat-dot" style="background:${escapeHtml(cat.color)}"></span>
        <div>
          <strong style="font-size:12.5px">${escapeHtml(cat.name)}</strong>
          <small style="display:block;color:var(--muted);font-size:10.5px">${groupLabel[cat.group] || 'Chi tiêu'}</small>
        </div>
      </div>
      <div class="tx-actions">
        <button type="button" class="mini-btn" onclick="startEditCategory('${escapeHtml(cat.id)}')">Sửa</button>
        <button type="button" class="mini-btn danger" onclick="deleteCategory('${escapeHtml(cat.id)}')">Xóa</button>
      </div>
    </div>
  `).join('');
}

// --- XUẤT / NHẬP JSON & LOCALSTORAGE ---
function mergeData(current, incoming) {
  const merged = normalizeDb(current);
  const parsed = normalizeDb(incoming);

  // Gộp danh mục theo id
  parsed.categories.forEach(incCat => {
    const idx = merged.categories.findIndex(c => c.id === incCat.id);
    if (idx === -1) merged.categories.push(incCat);
    else merged.categories[idx] = { ...merged.categories[idx], ...incCat };
  });

  // Gộp months theo key tháng
  Object.entries(parsed.months).forEach(([k, val]) => {
    merged.months[k] = val;
  });

  // Gộp transactions theo id
  const txMap = new Map(merged.transactions.map(t => [t.id, t]));
  parsed.transactions.forEach(t => txMap.set(t.id, t));
  merged.transactions = Array.from(txMap.values());

  return merged;
}

function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2300);
}

function setActiveNav(id) {
  document.querySelectorAll('.bottom-nav .nav-item').forEach(btn => {
    btn.classList.toggle('active', btn.id === id);
  });
}

function init() {
  const currentYm = nowMonth();
  $('periodMonthInput').value = currentYm;
  $('periodYearInput').value = currentYm.slice(0, 4);
  $('periodQuarterSelect').value = String(Math.floor((Number(currentYm.slice(5, 7)) - 1) / 3) + 1);

  $('periodType').onchange = () => {
    syncPeriodInputsVisibility();
    render();
  };
  $('periodMonthInput').onchange = () => {
    const [y, m] = ($('periodMonthInput').value || currentYm).split('-').map(Number);
    $('periodYearInput').value = y;
    $('periodQuarterSelect').value = String(Math.floor((m - 1) / 3) + 1);
    render();
  };
  $('periodQuarterSelect').onchange = render;
  $('periodYearInput').onchange = render;

  $('editBudgetBtn').onclick = $('navBudget').onclick = () => {
    setActiveNav('navBudget');
    openBudget();
  };

  $('addTxBtn').onclick = $('navTx').onclick = () => {
    setActiveNav('navTx');
    openTxModal(null);
  };

  $('openCategoryBtn').onclick = $('manageCategoriesBtn').onclick = $('navCategories').onclick = () => {
    setActiveNav('navCategories');
    openCategoryModal();
  };

  $('settingsBtn').onclick = $('navSettings').onclick = () => {
    setActiveNav('navSettings');
    $('settingsModal').hidden = false;
  };

  $('navOverview').onclick = () => {
    setActiveNav('navOverview');
    scrollTo({ top: 0, behavior: 'smooth' });
  };

  $('incomeInput').oninput = updateBudgetCalculations;
  $('saveBudgetBtn').onclick = saveBudget;

  $('txForm').onsubmit = saveTransaction;
  $('deleteTxBtn').onclick = () => {
    const id = $('txId').value;
    if (id) deleteTransaction(id);
  };

  $('categoryForm').onsubmit = saveCategory;
  $('cancelCatEditBtn').onclick = resetCategoryForm;

  document.querySelectorAll('[data-close]').forEach(btn => {
    btn.onclick = () => {
      $(btn.dataset.close).hidden = true;
      setActiveNav('navOverview');
    };
  });

  document.querySelectorAll('.modal-backdrop').forEach(backdrop => {
    backdrop.onclick = e => {
      if (e.target === backdrop) {
        backdrop.hidden = true;
        setActiveNav('navOverview');
      }
    };
  });

  // Xuất JSON
  $('exportBtn').onclick = () => {
    const payload = {
      app: 'Family Finance',
      exportedAt: new Date().toISOString(),
      ...db
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `family-finance-${todayDate()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast('Đã xuất file sao lưu JSON.');
  };

  // Nhập JSON
  $('importFile').onchange = async e => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (!parsed || (!Array.isArray(parsed.categories) && !parsed.months && !Array.isArray(parsed.transactions))) {
        throw new Error('Invalid structure');
      }
      const mode = $('importModeSelect').value;
      db = mode === 'replace' ? normalizeDb(parsed) : mergeData(db, parsed);
      save();
      render();
      $('settingsModal').hidden = true;
      toast(mode === 'replace' ? 'Đã ghi đè dữ liệu từ JSON.' : 'Đã gộp dữ liệu từ JSON.');
    } catch (_) {
      toast('File JSON không hợp lệ.');
    }
    e.target.value = '';
  };

  // Xóa toàn bộ dữ liệu
  $('resetBtn').onclick = () => {
    if (confirm('Xóa toàn bộ Plan, giao dịch Actual và dữ liệu trên thiết bị này?')) {
      db = normalizeDb({ categories: DEFAULT_CATEGORIES, months: {}, transactions: [] });
      save();
      render();
      $('settingsModal').hidden = true;
      toast('Đã xóa toàn bộ dữ liệu.');
    }
  };

  save();
  render();
}

document.addEventListener('DOMContentLoaded', init);
