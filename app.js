// ---------------------------------------------------------------------
// APP LAYER
//
// - Drives the cascade: each node only checks once ALL its parents
//   are confirmed down. Nodes with no parents (roots) check first.
// - Keeps HTML label chips glued to each node's projected 3D position.
// - Renders the node list panel and the add/remove node UI, both of
//   which operate directly on GRAPH_NODES (scene.js + this file pick
//   up changes via rebuildSceneFromGraph()).
// ---------------------------------------------------------------------

let nodeState = {}; // id -> 'idle' | 'checking' | 'down' | 'healthy'
let running = false;

function byId(id) {
  return GRAPH_NODES.find(n => n.id === id);
}

function childrenOf(id) {
  return GRAPH_NODES.filter(n => n.parents.includes(id));
}

function rootNodes() {
  return GRAPH_NODES.filter(n => n.parents.length === 0);
}

// ---------------------------------------------------------------------
// LABEL LAYER — one HTML chip per node, synced to 3D projection
// ---------------------------------------------------------------------
function rebuildLabels() {
  const layer = document.getElementById('label-layer');
  layer.innerHTML = '';
  GRAPH_NODES.forEach(node => {
    const el = document.createElement('div');
    el.className = 'node-label';
    el.id = 'label-' + node.id;
    el.innerHTML = `
      <div class="node-chip is-idle" id="chip-${node.id}">
        <p class="text-sm font-medium text-white">${node.title}</p>
        <p class="text-[11px] text-gray-400 mt-0.5">${node.subtitle}</p>
        <span class="mono text-[10px] text-gray-400 mt-1 inline-block" id="chip-status-${node.id}">idle</span>
      </div>
    `;
    el.addEventListener('click', () => showDetail(node.id));
    layer.appendChild(el);
  });
}

function syncLabelPositions() {
  GRAPH_NODES.forEach(node => {
    const el = document.getElementById('label-' + node.id);
    if (!el) return;
    const screen = getScreenPosition(node.id);
    if (!screen) return;
    el.style.left = screen.x + 'px';
    el.style.top = (screen.y - 55) + 'px';
    el.style.opacity = screen.visible ? '1' : '0';
  });
  requestAnimationFrame(syncLabelPositions);
}

// ---------------------------------------------------------------------
// VISUAL STATUS (chip + 3D mesh kept in sync)
// ---------------------------------------------------------------------
const STATUS_TEXT = {
  idle: 'idle',
  checking: '<span class="spinner"></span>checking',
  down: 'down',
  healthy: 'healthy'
};
const STATUS_DOT = { idle: 'bg-accent-gray', checking: 'bg-accent-blue', down: 'bg-accent-red', healthy: 'bg-accent-green' };

function setStatus(id, status) {
  nodeState[id] = status;
  setNodeVisualStatus(id, status);

  const chip = document.getElementById('chip-' + id);
  const label = document.getElementById('chip-status-' + id);
  if (chip) {
    chip.classList.remove('is-idle', 'is-checking', 'is-down', 'is-healthy');
    chip.classList.add('is-' + status);
  }
  if (label) label.innerHTML = STATUS_TEXT[status];

  renderNodeList();
}

function setOverallBadge(text, colorClass) {
  const el = document.getElementById('overall-badge');
  el.className = 'glass text-xs font-medium px-4 py-2.5 rounded-2xl ' + colorClass;
  el.textContent = text;
}

function showDetail(id) {
  const node = byId(id);
  if (!node) return;
  document.getElementById('detail').innerHTML =
    `<span class="font-medium text-white">${node.title}</span><br/><br/>${node.detail || 'No description set.'}`;
}

// ---------------------------------------------------------------------
// CASCADE EXECUTION
//
// Algorithm:
//  1. Start with root nodes (no parents) — check them immediately.
//  2. After a node resolves:
//     - if healthy -> stop propagation from this node (do not check
//       its children on this branch)
//     - if down -> for each child, check whether ALL of that child's
//       parents are now down. If yes, trigger the child (children
//       with multiple parents wait for every parent — fan-in).
//  3. Children that share a parent run in parallel automatically
//     because they're triggered in the same step via Promise.all.
// ---------------------------------------------------------------------
async function runCascade() {
  if (running) return;
  running = true;
  document.getElementById('run-btn').classList.add('opacity-50', 'pointer-events-none');

  GRAPH_NODES.forEach(n => setStatus(n.id, 'idle'));
  deactivateAllWires();
  document.getElementById('summary').textContent = 'Running automated cascade...';
  setOverallBadge('running', 'text-accent-blue');

  const downIds = new Set();
  const resolved = new Set();
  const downTitles = [];

  async function processNode(node) {
    setStatus(node.id, 'checking');
    node.parents.forEach(pid => activateWire(pid, node.id, 0x4fa3ff));

    const result = await checkServiceHealth(node);
    resolved.add(node.id);

    if (result.up) {
      setStatus(node.id, 'healthy');
      node.parents.forEach(pid => activateWire(pid, node.id, 0x2bd89b));
      return; // chain stops on this branch
    }

    setStatus(node.id, 'down');
    downIds.add(node.id);
    downTitles.push(node.title);
    node.parents.forEach(pid => activateWire(pid, node.id, 0xff5a5f));

    // find children whose parents are now ALL down -> trigger them in parallel
    const readyChildren = childrenOf(node.id).filter(child =>
      !resolved.has(child.id) && child.parents.every(p => downIds.has(p))
    );

    if (readyChildren.length) {
      await Promise.all(readyChildren.map(processNode));
    }
  }

  await Promise.all(rootNodes().map(processNode));

  if (downIds.size === 0) {
    document.getElementById('summary').textContent = 'All root services healthy. No cascade triggered.';
    setOverallBadge('healthy', 'text-accent-green');
  } else {
    document.getElementById('summary').textContent =
      `Cascade complete. Down: ${downTitles.join(', ')}. On-call team alerted.`;
    setOverallBadge('incident', 'text-accent-red');
  }

  running = false;
  document.getElementById('run-btn').classList.remove('opacity-50', 'pointer-events-none');
}

// ---------------------------------------------------------------------
// NODE LIST PANEL (view + remove)
// ---------------------------------------------------------------------
function renderNodeList() {
  const list = document.getElementById('node-list');
  list.innerHTML = '';
  GRAPH_NODES.forEach(node => {
    const status = nodeState[node.id] || 'idle';
    const row = document.createElement('div');
    row.className = 'flex items-center justify-between bg-black/20 rounded-lg px-3 py-2';
    row.innerHTML = `
      <div class="flex items-center gap-2 min-w-0">
        <span class="status-dot ${STATUS_DOT[status]}"></span>
        <div class="min-w-0">
          <p class="text-xs font-medium text-gray-200 truncate">${node.title}</p>
          <p class="text-[10px] text-gray-500 truncate">${node.parents.length ? 'after ' + node.parents.join(', ') : 'root'}</p>
        </div>
      </div>
      <button data-remove="${node.id}" class="text-gray-500 hover:text-accent-red text-xs px-2 py-1 rounded transition">✕</button>
    `;
    list.appendChild(row);
  });

  list.querySelectorAll('[data-remove]').forEach(btn => {
    btn.addEventListener('click', () => removeNode(btn.dataset.remove));
  });
}

function removeNode(id) {
  const idx = GRAPH_NODES.findIndex(n => n.id === id);
  if (idx === -1) return;
  GRAPH_NODES.splice(idx, 1);
  delete nodeState[id];
  rebuildEverything();
}

// ---------------------------------------------------------------------
// ADD NODE MODAL
// ---------------------------------------------------------------------
function openAddModal() {
  const parentSelect = document.getElementById('modal-parent');
  parentSelect.innerHTML = '<option value="">— none (root node) —</option>' +
    GRAPH_NODES.map(n => `<option value="${n.id}">${n.title}</option>`).join('');
  document.getElementById('modal-name').value = '';
  document.getElementById('modal-sub').value = '';
  document.getElementById('modal-detail').value = '';
  document.getElementById('node-modal').classList.remove('hidden');
}

function closeAddModal() {
  document.getElementById('node-modal').classList.add('hidden');
}

function saveNewNode() {
  const title = document.getElementById('modal-name').value.trim();
  const subtitle = document.getElementById('modal-sub').value.trim() || '—';
  const parent = document.getElementById('modal-parent').value;
  const detail = document.getElementById('modal-detail').value.trim() || 'No description set.';

  if (!title) return;

  const id = title.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + Math.floor(Math.random() * 1000);

  GRAPH_NODES.push({
    id,
    title,
    subtitle,
    parents: parent ? [parent] : [],
    detail,
    simulateDown: false
  });

  closeAddModal();
  rebuildEverything();
}

// ---------------------------------------------------------------------
// REBUILD EVERYTHING (after add/remove)
// ---------------------------------------------------------------------
function rebuildEverything() {
  rebuildSceneFromGraph();
  rebuildLabels();
  renderNodeList();
  GRAPH_NODES.forEach(n => setStatus(n.id, 'idle'));
}

// ---------------------------------------------------------------------
// WIRE UP UI EVENTS
// ---------------------------------------------------------------------
document.getElementById('run-btn').addEventListener('click', runCascade);
document.getElementById('add-node-btn').addEventListener('click', openAddModal);
document.getElementById('modal-cancel').addEventListener('click', closeAddModal);
document.getElementById('modal-save').addEventListener('click', saveNewNode);

window.addEventListener('DOMContentLoaded', () => {
  initScene();
  rebuildLabels();
  renderNodeList();
  syncLabelPositions();
  setTimeout(runCascade, 600);
});
