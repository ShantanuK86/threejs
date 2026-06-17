// ---------------------------------------------------------------------
// PIPELINE GRAPH CONFIG
//
// This is the ONLY place you need to touch to add, remove, or rewire
// nodes. Each node declares its own `parents` — the node(s) that must
// be DOWN before this node gets checked. The 3D layout, the wires
// between nodes, and the cascade logic all derive automatically from
// this array.
//
// To add a node:
//   GRAPH_NODES.push({
//     id: "s5",
//     title: "Service 5",
//     subtitle: "Message queue",
//     parents: ["s2"],          // checked only if Service 2 is down
//     detail: "Checks queue depth, consumer lag, and broker health.",
//     simulateDown: false       // for the built-in demo/sim mode
//   });
//
// To remove a node: delete its entry. Any nodes that listed it as a
// parent will simply stop cascading from it (no manual wire cleanup
// needed). Children of a removed node are NOT auto-deleted — rewire
// their `parents` if needed.
//
// Multiple parents = fan-in (node only checked once ALL parents are
// down). Multiple children of one parent = fan-out / parallel checks
// (already true for s3 + s4 below, both parented on "s2").
// ---------------------------------------------------------------------

const GRAPH_NODES = [
  {
    id: "akamai",
    title: "Akamai",
    subtitle: "Edge / CDN status",
    parents: [],
    detail: "Checks Akamai's published status page/API for active incidents affecting your CDN config or PoPs, and compares 5xx rates at the edge vs origin. Confirms whether the outage is actually on Akamai's side before cascading further.",
    simulateDown: true
  },
  {
    id: "s1",
    title: "Service 1",
    subtitle: "DNS resolver",
    parents: ["akamai"],
    detail: "Verifies DNS resolution for the domain (correct IPs/CNAMEs), origin reachability bypassing the CDN, TLS certificate validity at origin, and response latency from the monitoring region.",
    simulateDown: true
  },
  {
    id: "s2",
    title: "Service 2",
    subtitle: "Load balancer",
    parents: ["s1"],
    detail: "Checks load balancer health endpoints, backend pool status, active connection counts, and whether traffic is being routed to healthy targets only.",
    simulateDown: true
  },
  {
    id: "s3",
    title: "Service 3",
    subtitle: "App servers",
    parents: ["s2"],
    detail: "Pings application server health endpoints, checks process uptime, memory/CPU thresholds, and request error rates (4xx/5xx) at the app layer.",
    simulateDown: true
  },
  {
    id: "s4",
    title: "Service 4",
    subtitle: "Database / cache",
    parents: ["s2"],
    detail: "Verifies database connectivity and replication lag, cache hit rates, and connection pool saturation. A failure here often explains elevated app-layer errors.",
    simulateDown: false
  }
];

// ---------------------------------------------------------------------
// Real health check — replace this to wire up actual endpoints.
// Must resolve to { up: boolean }.
// ---------------------------------------------------------------------
async function checkServiceHealth(node) {
  await new Promise(r => setTimeout(r, 1000 + Math.random() * 400));

  // --- Demo/simulation mode (no backend) ---
  // Swap this block for a real fetch() against your health endpoint.
  return { up: !node.simulateDown };

  // --- Real example ---
  // try {
  //   const res = await fetch(node.endpoint);
  //   const data = await res.json();
  //   return { up: data.status === "ok" };
  // } catch (err) {
  //   return { up: false };
  // }
}
