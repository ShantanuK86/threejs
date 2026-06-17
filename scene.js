// ---------------------------------------------------------------------
// 3D SCENE LAYER
//
// Renders each pipeline node as a glowing sphere/ring in 3D space,
// connects parent -> child nodes with curved tube "wires", and streams
// particles along those wires to show check propagation.
//
// Layout is computed automatically from GRAPH_NODES: depth (distance
// from root) determines X position, and siblings at the same depth
// are spread across Z so fan-outs (e.g. s3 + s4 from s2) visibly
// branch in 3D rather than overlapping.
// ---------------------------------------------------------------------

let scene, camera, renderer, raycaster;
let nodeMeshes = {};      // id -> { group, core, ring, glow }
let wireMeshes = {};      // "parentId->childId" -> { tube, particles[], curve }
let animClock = 0;
let controlsState = { dragging: false, lastX: 0, lastY: 0, rotY: 0.4, rotX: -0.18, dist: 26 };

const STATUS_COLOR = {
  idle: 0x6b7280,
  checking: 0x4fa3ff,
  down: 0xff5a5f,
  healthy: 0x2bd89b
};

function initScene() {
  const container = document.getElementById('scene-container');

  scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x070809, 0.022);

  camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 200);

  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  container.appendChild(renderer.domElement);

  // Lighting
  scene.add(new THREE.AmbientLight(0x4a5568, 0.6));
  const dirLight = new THREE.DirectionalLight(0xffffff, 0.5);
  dirLight.position.set(8, 12, 10);
  scene.add(dirLight);
  const rimLight = new THREE.PointLight(0x4fa3ff, 0.4, 60);
  rimLight.position.set(-10, 6, -10);
  scene.add(rimLight);

  // Grid floor
  const grid = new THREE.GridHelper(60, 40, 0x1a1d24, 0x14161c);
  grid.position.y = -5.5;
  scene.add(grid);

  // Starfield-ish ambient particles
  addAmbientParticles();

  raycaster = new THREE.Raycaster();

  setupOrbitControls();
  window.addEventListener('resize', onResize);

  rebuildSceneFromGraph();
  animate();
}

function addAmbientParticles() {
  const count = 220;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    positions[i * 3] = (Math.random() - 0.5) * 80;
    positions[i * 3 + 1] = (Math.random() - 0.5) * 40;
    positions[i * 3 + 2] = (Math.random() - 0.5) * 80;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.PointsMaterial({ color: 0x2a3140, size: 0.06, transparent: true, opacity: 0.5 });
  scene.add(new THREE.Points(geo, mat));
}

// --- Manual orbit controls (avoids relying on unavailable OrbitControls in r128 import map) ---
function setupOrbitControls() {
  const dom = renderer.domElement;
  dom.style.cursor = 'grab';

  dom.addEventListener('pointerdown', e => {
    controlsState.dragging = true;
    controlsState.lastX = e.clientX;
    controlsState.lastY = e.clientY;
    dom.style.cursor = 'grabbing';
  });
  window.addEventListener('pointerup', () => {
    controlsState.dragging = false;
    dom.style.cursor = 'grab';
  });
  window.addEventListener('pointermove', e => {
    if (!controlsState.dragging) return;
    const dx = e.clientX - controlsState.lastX;
    const dy = e.clientY - controlsState.lastY;
    controlsState.rotY += dx * 0.004;
    controlsState.rotX = Math.max(-0.6, Math.min(0.6, controlsState.rotX + dy * 0.003));
    controlsState.lastX = e.clientX;
    controlsState.lastY = e.clientY;
  });
  dom.addEventListener('wheel', e => {
    e.preventDefault();
    controlsState.dist = Math.max(10, Math.min(45, controlsState.dist + e.deltaY * 0.01));
  }, { passive: false });
}

function updateCamera() {
  const { rotY, rotX, dist } = controlsState;
  camera.position.x = Math.sin(rotY) * Math.cos(rotX) * dist;
  camera.position.z = Math.cos(rotY) * Math.cos(rotX) * dist;
  camera.position.y = Math.sin(rotX) * dist + 2;
  camera.lookAt(layoutCenter.x, 0, layoutCenter.z);
}

function onResize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}

// ---------------------------------------------------------------------
// LAYOUT: compute depth (X axis) and branch spread (Z axis) per node
// ---------------------------------------------------------------------
let layoutCenter = { x: 0, z: 0 };

function computeLayout(nodes) {
  const byId = {};
  nodes.forEach(n => byId[n.id] = n);

  const depthOf = {};
  function getDepth(id, seen = new Set()) {
    if (depthOf[id] !== undefined) return depthOf[id];
    const node = byId[id];
    if (!node || node.parents.length === 0) return depthOf[id] = 0;
    if (seen.has(id)) return 0; // cycle guard
    seen.add(id);
    const maxParentDepth = Math.max(...node.parents.map(p => getDepth(p, seen)));
    return depthOf[id] = maxParentDepth + 1;
  }
  nodes.forEach(n => getDepth(n.id));

  // group nodes by depth to spread them on Z
  const byDepth = {};
  nodes.forEach(n => {
    const d = depthOf[n.id];
    (byDepth[d] = byDepth[d] || []).push(n.id);
  });

  const positions = {};
  const SPACING_X = 7.5;
  const SPACING_Z = 5;

  Object.keys(byDepth).forEach(depthStr => {
    const ids = byDepth[depthStr];
    const depth = parseInt(depthStr, 10);
    const total = ids.length;
    ids.forEach((id, i) => {
      const z = (i - (total - 1) / 2) * SPACING_Z;
      positions[id] = { x: depth * SPACING_X, y: 0, z };
    });
  });

  const maxDepth = Math.max(...Object.values(depthOf));
  layoutCenter = { x: (maxDepth * SPACING_X) / 2, z: 0 };

  return { positions, depthOf };
}

// ---------------------------------------------------------------------
// BUILD / REBUILD scene objects from GRAPH_NODES
// ---------------------------------------------------------------------
function rebuildSceneFromGraph() {
  // Clear existing
  Object.values(nodeMeshes).forEach(m => scene.remove(m.group));
  Object.values(wireMeshes).forEach(w => scene.remove(w.tube));
  nodeMeshes = {};
  wireMeshes = {};

  document.body.classList.toggle('no-nodes', GRAPH_NODES.length === 0);
  if (GRAPH_NODES.length === 0) return;

  const { positions } = computeLayout(GRAPH_NODES);

  GRAPH_NODES.forEach(node => {
    const pos = positions[node.id];
    nodeMeshes[node.id] = buildNodeMesh(node, pos);
    scene.add(nodeMeshes[node.id].group);
  });

  GRAPH_NODES.forEach(node => {
    node.parents.forEach(parentId => {
      if (!positions[parentId]) return;
      const key = parentId + '->' + node.id;
      wireMeshes[key] = buildWire(positions[parentId], positions[node.id]);
      scene.add(wireMeshes[key].tube);
    });
  });

  updateCamera();
}

function buildNodeMesh(node, pos) {
  const group = new THREE.Group();
  group.position.set(pos.x, pos.y, pos.z);

  const coreGeo = new THREE.IcosahedronGeometry(0.85, 1);
  const coreMat = new THREE.MeshStandardMaterial({
    color: STATUS_COLOR.idle,
    emissive: STATUS_COLOR.idle,
    emissiveIntensity: 0.35,
    roughness: 0.35,
    metalness: 0.4
  });
  const core = new THREE.Mesh(coreGeo, coreMat);
  group.add(core);

  const ringGeo = new THREE.TorusGeometry(1.35, 0.035, 16, 64);
  const ringMat = new THREE.MeshBasicMaterial({ color: STATUS_COLOR.idle, transparent: true, opacity: 0.5 });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.rotation.x = Math.PI / 2.3;
  group.add(ring);

  const glowGeo = new THREE.SphereGeometry(1.7, 24, 24);
  const glowMat = new THREE.MeshBasicMaterial({ color: STATUS_COLOR.idle, transparent: true, opacity: 0.06 });
  const glow = new THREE.Mesh(glowGeo, glowMat);
  group.add(glow);

  group.userData.nodeId = node.id;
  return { group, core, ring, glow, status: 'idle' };
}

function buildWire(fromPos, toPos) {
  const start = new THREE.Vector3(fromPos.x, fromPos.y, fromPos.z);
  const end = new THREE.Vector3(toPos.x, toPos.y, toPos.z);
  const mid = start.clone().lerp(end, 0.5);
  mid.y += 1.4 + Math.abs(fromPos.z - toPos.z) * 0.15;

  const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
  const tubeGeo = new THREE.TubeGeometry(curve, 40, 0.045, 8, false);
  const tubeMat = new THREE.MeshBasicMaterial({ color: 0x2a2d36, transparent: true, opacity: 0.55 });
  const tube = new THREE.Mesh(tubeGeo, tubeMat);

  return { tube, curve, particles: [], active: false, color: STATUS_COLOR.down };
}

// ---------------------------------------------------------------------
// STATUS UPDATES (called from app.js cascade logic)
// ---------------------------------------------------------------------
function setNodeVisualStatus(id, status) {
  const mesh = nodeMeshes[id];
  if (!mesh) return;
  mesh.status = status;
  const color = STATUS_COLOR[status] ?? STATUS_COLOR.idle;
  mesh.core.material.color.setHex(color);
  mesh.core.material.emissive.setHex(color);
  mesh.core.material.emissiveIntensity = status === 'idle' ? 0.35 : 0.85;
  mesh.ring.material.color.setHex(color);
  mesh.glow.material.color.setHex(color);
  mesh.glow.material.opacity = status === 'idle' ? 0.06 : 0.16;
}

function activateWire(parentId, childId, color) {
  const key = parentId + '->' + childId;
  const wire = wireMeshes[key];
  if (!wire) return;
  wire.active = true;
  wire.color = color ?? STATUS_COLOR.down;
  wire.tube.material.color.setHex(wire.color);
  wire.tube.material.opacity = 0.9;

  // spawn a few particles with staggered phase
  wire.particles = [0, 0.33, 0.66].map(phase => ({ t: phase }));
}

function deactivateAllWires() {
  Object.values(wireMeshes).forEach(w => {
    w.active = false;
    w.particles = [];
    w.tube.material.color.setHex(0x2a2d36);
    w.tube.material.opacity = 0.55;
  });
}

function resetAllNodeVisuals() {
  Object.keys(nodeMeshes).forEach(id => setNodeVisualStatus(id, 'idle'));
  deactivateAllWires();
}

// ---------------------------------------------------------------------
// PROJECTION: keep HTML labels glued to 3D node positions
// ---------------------------------------------------------------------
function getScreenPosition(id) {
  const mesh = nodeMeshes[id];
  if (!mesh) return null;
  const vector = new THREE.Vector3();
  mesh.group.getWorldPosition(vector);
  vector.project(camera);
  const x = (vector.x * 0.5 + 0.5) * window.innerWidth;
  const y = (-vector.y * 0.5 + 0.5) * window.innerHeight;
  return { x, y, visible: vector.z < 1 };
}

// ---------------------------------------------------------------------
// ANIMATION LOOP
// ---------------------------------------------------------------------
let particleGeo = new Map(); // wireKey -> [mesh,...] reused particle spheres

function animate() {
  requestAnimationFrame(animate);
  animClock += 0.016;

  updateCamera();

  // idle bobbing + ring rotation
  Object.values(nodeMeshes).forEach(m => {
    m.group.position.y = m.group.position.y; // base stays fixed; bob via offset below
    m.ring.rotation.z += 0.004;
    const bob = Math.sin(animClock * 1.4 + m.group.position.x) * 0.08;
    m.core.position.y = bob;
    m.ring.position.y = bob;
    m.glow.position.y = bob;
    if (m.status === 'checking' || m.status === 'down') {
      const pulse = 1 + Math.sin(animClock * 5) * 0.06;
      m.core.scale.setScalar(pulse);
    } else {
      m.core.scale.setScalar(1);
    }
  });

  // wire particles
  Object.entries(wireMeshes).forEach(([key, wire]) => {
    if (!particleGeo.has(key)) {
      const meshes = [0, 1, 2].map(() => {
        const g = new THREE.SphereGeometry(0.11, 10, 10);
        const m = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0 });
        const mesh = new THREE.Mesh(g, m);
        scene.add(mesh);
        return mesh;
      });
      particleGeo.set(key, meshes);
    }
    const meshes = particleGeo.get(key);

    if (wire.active && wire.particles.length) {
      wire.particles.forEach((p, i) => {
        p.t += 0.006;
        if (p.t > 1) p.t = 0;
        const pos = wire.curve.getPoint(p.t);
        const mesh = meshes[i];
        mesh.position.copy(pos);
        mesh.material.color.setHex(wire.color);
        mesh.material.opacity = Math.sin(p.t * Math.PI) * 0.95 + 0.05;
        mesh.visible = true;
      });
    } else {
      meshes.forEach(m => { m.visible = false; });
    }
  });

  renderer.render(scene, camera);
}
