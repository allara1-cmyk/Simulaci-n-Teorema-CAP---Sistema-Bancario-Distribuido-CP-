const API_URL = '/api';

// DOM Elements
const nodeStatusEl = document.getElementById('current-node');
const accountsContainer = document.getElementById('accounts-container');
const historyContainer = document.getElementById('history-container');
const transferForm = document.getElementById('transfer-form');
const transferMessage = document.getElementById('transfer-message');
const transferBtn = document.getElementById('transfer-btn');
const partitionToggle = document.getElementById('partition-toggle');
const partitionStatusText = document.getElementById('partition-status-text');

// Fetch Node Info (to see which LB node we hit)
async function fetchNodeInfo() {
  try {
    const res = await fetch(`${API_URL}/node-info`);
    const data = await res.json();
    nodeStatusEl.textContent = `${data.node} (Replicando a: ${new URL(data.peer).hostname})`;
  } catch (err) {
    nodeStatusEl.textContent = 'Error de conexión';
  }
}

// Fetch Accounts
async function fetchAccounts() {
  try {
    const res = await fetch(`${API_URL}/accounts`);
    const data = await res.json();
    
    if (data.length === 0) {
      accountsContainer.innerHTML = '<p>Inicializando base de datos...</p>';
      setTimeout(fetchAccounts, 2000);
      return;
    }

    accountsContainer.innerHTML = data.map(acc => `
      <div class="account-card">
        <span class="account-name">${acc.id}</span>
        <span class="account-balance">$${acc.balance}</span>
      </div>
    `).join('');
  } catch (err) {
    accountsContainer.innerHTML = '<p class="message error">No se pudo cargar cuentas</p>';
  }
}

// Fetch History
async function fetchHistory() {
  try {
    const res = await fetch(`${API_URL}/transfers`);
    const data = await res.json();
    
    if (data.length === 0) {
      historyContainer.innerHTML = '<p style="color: #94a3b8; text-align:center;">No hay transferencias recientes</p>';
      return;
    }

    historyContainer.innerHTML = data.map(tx => {
      const date = new Date(tx.timestamp).toLocaleTimeString();
      return `
        <div class="history-item">
          <div>
            <strong>${tx.from_account}</strong> ➔ <strong>${tx.to_account}</strong>
            <div class="history-time">${date}</div>
          </div>
          <div class="history-amount">$${tx.amount}</div>
        </div>
      `;
    }).join('');
  } catch (err) {
    historyContainer.innerHTML = '<p class="message error">Error al cargar historial</p>';
  }
}

// Handle Transfer
transferForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  
  const from = document.getElementById('from-account').value;
  const to = document.getElementById('to-account').value;
  const amount = parseInt(document.getElementById('amount').value);

  if (from === to) {
    showMessage('No puedes transferir a la misma cuenta', 'error');
    return;
  }

  transferBtn.disabled = true;
  transferBtn.textContent = 'Procesando... (2PC)';
  hideMessage();

  try {
    const res = await fetch(`${API_URL}/transfer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to, amount })
    });
    
    const data = await res.json();

    if (!res.ok) {
      throw new Error(data.error || 'Error desconocido');
    }

    showMessage(data.message + ` (Atendido por ${data.node})`, 'success');
    
    // Refresh UI
    fetchAccounts();
    fetchHistory();
    fetchNodeInfo(); // Re-check node in case LB routed us elsewhere

  } catch (err) {
    showMessage(err.message, 'error');
    // Si hay error CP, igual refrescar para ver que no se descontó (Consistencia)
    fetchAccounts();
    fetchHistory();
  } finally {
    transferBtn.disabled = false;
    transferBtn.textContent = 'Transferir';
  }
});

// Handle Partition Simulation
partitionToggle.addEventListener('change', async (e) => {
  const isEnabled = e.target.checked;
  
  if (isEnabled) {
    partitionStatusText.textContent = "Partición Activa (Comunicación Rota)";
    partitionStatusText.className = "status-text error";
  } else {
    partitionStatusText.textContent = "Red Estable (Conectados)";
    partitionStatusText.className = "status-text success";
  }

  try {
    await fetch(`${API_URL}/simulate-partition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enable: isEnabled })
    });
    fetchNodeInfo();
  } catch (err) {
    console.error('No se pudo simular partición', err);
  }
});

// Utils
function showMessage(msg, type) {
  transferMessage.textContent = msg;
  transferMessage.className = `message ${type}`;
}

function hideMessage() {
  transferMessage.className = 'message hidden';
}

// Initial Load
function init() {
  fetchNodeInfo();
  fetchAccounts();
  fetchHistory();
  
  // Auto-refresh LB node to see it changing
  setInterval(fetchNodeInfo, 5000);
}

init();
