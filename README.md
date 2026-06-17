# Cascade Monitor 3D

A Three.js + Tailwind dependency-aware health check visualizer. Nodes
float in 3D space as glowing icosahedrons, connected by curved tube
"wires" that light up and stream particles when a check propagates
from one service to the next. Camera is freely orbit/zoom-able
(drag to rotate, scroll to zoom).

## Files

| File              | Purpose                                                         |
|-------------------|------------------------------------------------------------------|
| `index.html`       | Page shell, Tailwind config, glass-morphism UI panels, modal    |
| `graph-config.js`  | **The only file you need to edit to change the pipeline**       |
| `scene.js`         | Three.js scene: node meshes, wire tubes, particle flow, layout  |
| `app.js`           | Cascade algorithm, label sync, node list panel, add/remove UI   |

## Adding or removing nodes

### At runtime (no code)
Click **"+ Add node"** in the top bar. Give it a title, subtitle, pick
which existing node must be down before it's checked (its "parent"),
and a detail description. It's added to the live 3D scene immediately
with a wire automatically drawn from its parent.

To remove a node, find it in the **"Pipeline nodes"** list (bottom
right panel) and click the ✕. Its wires are cleaned up automatically.

### In code
Edit the `GRAPH_NODES` array at the top of `graph-config.js`:

```js
GRAPH_NODES.push({
  id: "s5",
  title: "Service 5",
  subtitle: "Message queue",
  parents: ["s2"],          // checked only once Service 2 is confirmed down
  detail: "Checks queue depth, consumer lag, and broker health.",
  simulateDown: false       // demo-mode result
});
```

That's it — `scene.js` auto-computes 3D layout (X = depth in the
chain, Z = spread among siblings) and draws the wire. `app.js`
auto-includes it in the cascade.

- **Multiple children of one parent** (e.g. `s3` and `s4` both list
  `parents: ["s2"]`) → they run **in parallel** automatically, exactly
  like the current Service 3 / Service 4 fan-out.
- **Multiple parents on one node** (e.g. `parents: ["s1", "s2"]`) →
  fan-in. That node only triggers once *all* listed parents are
  confirmed down.
- **No parents** (`parents: []`) → root node, checked immediately when
  the cascade starts.
- Removing a node does not require touching any other node — children
  simply stop hearing from it. If you want a removed node's children
  to re-attach elsewhere, edit their `parents` array.

## Wiring real health checks

Replace `checkServiceHealth()` in `graph-config.js`:

```js
async function checkServiceHealth(node) {
  try {
    const res = await fetch(node.endpoint); // add `endpoint` to your node objects
    const data = await res.json();
    return { up: data.status === "ok" };
  } catch (err) {
    return { up: false };
  }
}
```

The rest of the app (3D status colors, wire particle animation,
parallel/fan-in cascade logic, summary panel) works unchanged as long
as this resolves to `{ up: boolean }`.

## Controls

- **Drag** — orbit the camera around the pipeline
- **Scroll** — zoom in/out
- **Click a node** — view its check description in the right panel
- **Run check** — manually re-trigger the full cascade
- **+ Add node** — open the add-node modal

## Running locally

No build step. Open `index.html` directly in a browser, or serve the
folder:

```bash
npx serve .
```

Uses Three.js r128 and Tailwind via CDN — both loaded directly in
`index.html`, no npm install required.
