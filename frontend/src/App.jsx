import React, { useState, useMemo, useEffect, useCallback } from 'react';
import {
  TrendingUp,
  Layers,
  Users,
  DollarSign,
  Search,
  ArrowUpDown,
  Sparkles,
  Network,
  FileText,
  Package,
  X,
  Printer,
  Copy,
  Check,
  AlertTriangle,
  RefreshCw,
  Server,
  Database,
  ChevronRight,
  Mail,
  Sliders,
  CheckCircle2,
  Info,
} from 'lucide-react';

// ============================================================================
// DEMO DATA (Matches the 14-SKU Neo4j GDS Merchandising Audit Schema)
// ============================================================================

const DEMO_GATEWAY_SKUS = [
  { sku: 'CLN-01', name: 'Vitamin C Gel Cleanser', category: 'Skincare', price: 18.0, gateway_score: 0.842, persona_cluster: 0, repeat_transitions_triggered: 114 },
  { sku: 'SHP-01', name: 'Rosemary Scalp Shampoo', category: 'Haircare', price: 22.0, gateway_score: 0.795, persona_cluster: 1, repeat_transitions_triggered: 102 },
  { sku: 'LIP-01', name: 'SPF Lip Balm Duo', category: 'Essentials', price: 14.0, gateway_score: 0.684, persona_cluster: 2, repeat_transitions_triggered: 79 },
  { sku: 'SRM-02', name: 'Niacinamide 10% Serum', category: 'Skincare', price: 34.0, gateway_score: 0.412, persona_cluster: 0, repeat_transitions_triggered: 46 },
  { sku: 'CND-02', name: 'Argan Repair Conditioner', category: 'Haircare', price: 24.0, gateway_score: 0.391, persona_cluster: 1, repeat_transitions_triggered: 41 },
  { sku: 'MOI-03', name: 'Ceramide Barrier Cream', category: 'Skincare', price: 38.0, gateway_score: 0.365, persona_cluster: 0, repeat_transitions_triggered: 39 },
  { sku: 'OIL-03', name: 'Botanical Hair Growth Oil', category: 'Haircare', price: 36.0, gateway_score: 0.344, persona_cluster: 1, repeat_transitions_triggered: 34 },
  { sku: 'HND-02', name: 'Shea Hand Cream', category: 'Essentials', price: 16.0, gateway_score: 0.328, persona_cluster: 2, repeat_transitions_triggered: 31 },
  { sku: 'SPF-04', name: 'Matte Daily SPF 50', category: 'Skincare', price: 26.0, gateway_score: 0.298, persona_cluster: 0, repeat_transitions_triggered: 28 },
  { sku: 'BDY-03', name: 'Exfoliating Body Wash', category: 'Essentials', price: 24.0, gateway_score: 0.276, persona_cluster: 2, repeat_transitions_triggered: 24 },
  { sku: 'MSK-04', name: 'Keratin Weekly Mask', category: 'Haircare', price: 40.0, gateway_score: 0.252, persona_cluster: 1, repeat_transitions_triggered: 22 },
  { sku: 'EYE-05', name: 'Peptide Eye Gel', category: 'Skincare', price: 32.0, gateway_score: 0.214, persona_cluster: 0, repeat_transitions_triggered: 15 },
  { sku: 'SRM-05', name: 'Heat Protectant Mist', category: 'Haircare', price: 28.0, gateway_score: 0.198, persona_cluster: 1, repeat_transitions_triggered: 13 },
  { sku: 'KIT-04', name: 'Weekend Mini Travel Kit', category: 'Essentials', price: 45.0, gateway_score: 0.185, persona_cluster: 2, repeat_transitions_triggered: 11 },
];

const DEMO_BUNDLES = [
  { sku_a: 'CLN-01', product_a: 'Vitamin C Gel Cleanser', sku_b: 'MOI-03', product_b: 'Ceramide Barrier Cream', combined_price: 56.0, similarity_score: 0.782, same_cart_orders: 1, insight_type: 'hidden_cross_order_bundle' },
  { sku_a: 'SHP-01', product_a: 'Rosemary Scalp Shampoo', sku_b: 'OIL-03', product_b: 'Botanical Hair Growth Oil', combined_price: 58.0, similarity_score: 0.746, same_cart_orders: 2, insight_type: 'hidden_cross_order_bundle' },
  { sku_a: 'CLN-01', product_a: 'Vitamin C Gel Cleanser', sku_b: 'SRM-02', product_b: 'Niacinamide 10% Serum', combined_price: 52.0, similarity_score: 0.731, same_cart_orders: 14, insight_type: 'frequent_same_cart_bundle' },
  { sku_a: 'LIP-01', product_a: 'SPF Lip Balm Duo', sku_b: 'KIT-04', product_b: 'Weekend Mini Travel Kit', combined_price: 59.0, similarity_score: 0.714, same_cart_orders: 0, insight_type: 'hidden_cross_order_bundle' },
  { sku_a: 'SHP-01', product_a: 'Rosemary Scalp Shampoo', sku_b: 'CND-02', product_b: 'Argan Repair Conditioner', combined_price: 46.0, similarity_score: 0.695, same_cart_orders: 19, insight_type: 'frequent_same_cart_bundle' },
  { sku_a: 'SRM-02', product_a: 'Niacinamide 10% Serum', sku_b: 'SPF-04', product_b: 'Matte Daily SPF 50', combined_price: 60.0, similarity_score: 0.668, same_cart_orders: 1, insight_type: 'hidden_cross_order_bundle' },
  { sku_a: 'CND-02', product_a: 'Argan Repair Conditioner', sku_b: 'MSK-04', product_b: 'Keratin Weekly Mask', combined_price: 64.0, similarity_score: 0.642, same_cart_orders: 2, insight_type: 'hidden_cross_order_bundle' },
  { sku_a: 'LIP-01', product_a: 'SPF Lip Balm Duo', sku_b: 'HND-02', product_b: 'Shea Hand Cream', combined_price: 30.0, similarity_score: 0.625, same_cart_orders: 11, insight_type: 'frequent_same_cart_bundle' },
  { sku_a: 'MOI-03', product_a: 'Ceramide Barrier Cream', sku_b: 'EYE-05', product_b: 'Peptide Eye Gel', combined_price: 70.0, similarity_score: 0.584, same_cart_orders: 1, insight_type: 'hidden_cross_order_bundle' },
  { sku_a: 'HND-02', product_a: 'Shea Hand Cream', sku_b: 'BDY-03', product_b: 'Exfoliating Body Wash', combined_price: 40.0, similarity_score: 0.551, same_cart_orders: 2, insight_type: 'hidden_cross_order_bundle' },
  { sku_a: 'OIL-03', product_a: 'Botanical Hair Growth Oil', sku_b: 'SRM-05', product_b: 'Heat Protectant Mist', combined_price: 64.0, similarity_score: 0.518, same_cart_orders: 0, insight_type: 'hidden_cross_order_bundle' },
  { sku_a: 'CLN-01', product_a: 'Vitamin C Gel Cleanser', sku_b: 'SPF-04', product_b: 'Matte Daily SPF 50', combined_price: 44.0, similarity_score: 0.489, same_cart_orders: 6, insight_type: 'frequent_same_cart_bundle' },
];

const DEMO_PERSONAS = [
  {
    persona_id: 0,
    sku_count: 5,
    avg_sku_price: 29.6,
    products: [
      { sku: 'CLN-01', name: 'Vitamin C Gel Cleanser', gateway_score: 0.842 },
      { sku: 'SRM-02', name: 'Niacinamide 10% Serum', gateway_score: 0.412 },
      { sku: 'MOI-03', name: 'Ceramide Barrier Cream', gateway_score: 0.365 },
      { sku: 'SPF-04', name: 'Matte Daily SPF 50', gateway_score: 0.298 },
      { sku: 'EYE-05', name: 'Peptide Eye Gel', gateway_score: 0.214 },
    ],
  },
  {
    persona_id: 1,
    sku_count: 5,
    avg_sku_price: 30.0,
    products: [
      { sku: 'SHP-01', name: 'Rosemary Scalp Shampoo', gateway_score: 0.795 },
      { sku: 'CND-02', name: 'Argan Repair Conditioner', gateway_score: 0.391 },
      { sku: 'OIL-03', name: 'Botanical Hair Growth Oil', gateway_score: 0.344 },
      { sku: 'MSK-04', name: 'Keratin Weekly Mask', gateway_score: 0.252 },
      { sku: 'SRM-05', name: 'Heat Protectant Mist', gateway_score: 0.198 },
    ],
  },
  {
    persona_id: 2,
    sku_count: 4,
    avg_sku_price: 24.75,
    products: [
      { sku: 'LIP-01', name: 'SPF Lip Balm Duo', gateway_score: 0.684 },
      { sku: 'HND-02', name: 'Shea Hand Cream', gateway_score: 0.328 },
      { sku: 'BDY-03', name: 'Exfoliating Body Wash', gateway_score: 0.276 },
      { sku: 'KIT-04', name: 'Weekend Mini Travel Kit', gateway_score: 0.185 },
    ],
  },
];

// Build per-SKU demo recommendations dynamically from the demo dataset
function buildDemoRecommendation(sku) {
  const product = DEMO_GATEWAY_SKUS.find((p) => p.sku === sku);
  if (!product) return null;

  const relatedBundles = DEMO_BUNDLES.filter((b) => b.sku_a === sku || b.sku_b === sku)
    .map((b) => ({
      sku: b.sku_a === sku ? b.sku_b : b.sku_a,
      name: b.sku_a === sku ? b.product_b : b.product_a,
      similarity: b.similarity_score,
    }))
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, 3);

  const sameCluster = DEMO_GATEWAY_SKUS.filter(
    (p) => p.persona_cluster === product.persona_cluster && p.sku !== sku
  );

  const topNextOrder = sameCluster.slice(0, 3).map((p, idx) => ({
    sku: p.sku,
    name: p.name,
    repeat_transitions: Math.max(6, Math.round((product.repeat_transitions_triggered * (0.42 - idx * 0.11)))),
  }));

  return {
    sku: product.sku,
    name: product.name,
    gateway_score: product.gateway_score,
    top_bundles: relatedBundles,
    top_next_order_skus: topNextOrder,
  };
}

// Color tokens for Persona Clusters
const PERSONA_THEMES = [
  { name: 'Skincare Routine', hex: '#4f46e5', bg: 'bg-indigo-50', text: 'text-indigo-700', border: 'border-indigo-200', dot: 'bg-indigo-600' },
  { name: 'Haircare Ritual', hex: '#0d9488', bg: 'bg-teal-50', text: 'text-teal-700', border: 'border-teal-200', dot: 'bg-teal-600' },
  { name: 'Daily Essentials', hex: '#d97706', bg: 'bg-amber-50', text: 'text-amber-700', border: 'border-amber-200', dot: 'bg-amber-500' },
  { name: 'Cluster D', hex: '#e11d48', bg: 'bg-rose-50', text: 'text-rose-700', border: 'border-rose-200', dot: 'bg-rose-600' },
];

const getPersonaTheme = (clusterId) => {
  const idx = Math.abs(Number(clusterId) || 0) % PERSONA_THEMES.length;
  return PERSONA_THEMES[idx];
};

// ============================================================================
// MAIN APPLICATION COMPONENT
// ============================================================================

export default function App() {
  // Mode & API Connection State
  const [mode, setMode] = useState('demo'); // 'demo' | 'live'
  const [apiUrl, setApiUrl] = useState('http://127.0.0.1:8000');
  const [connectionStatus, setConnectionStatus] = useState('idle'); // 'idle' | 'waking' | 'connected' | 'error'
  const [apiError, setApiError] = useState(null);

  // Active Dataset State
  const [gatewaySkus, setGatewaySkus] = useState(DEMO_GATEWAY_SKUS);
  const [bundles, setBundles] = useState(DEMO_BUNDLES);
  const [personas, setPersonas] = useState(DEMO_PERSONAS);

  // Navigation Tab State
  const [activeTab, setActiveTab] = useState('gateway'); // 'gateway' | 'bundles' | 'graph' | 'brief'

  // Tab 1: Gateway SKUs Filters & Sort
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortConfig, setSortConfig] = useState({ key: 'gateway_score', direction: 'desc' });

  // Tab 2: Bundle Opportunities Controls
  const [bundleFilter, setBundleFilter] = useState('hidden'); // 'all' | 'hidden' | 'same_cart'
  const [minSimilarity, setMinSimilarity] = useState(0.15);
  const [bundleDiscount, setBundleDiscount] = useState(10);

  // Tab 3: Graph View Controls
  const [showHiddenEdges, setShowHiddenEdges] = useState(true);
  const [showSameCartEdges, setShowSameCartEdges] = useState(true);
  const [showNodeLabels, setShowNodeLabels] = useState(true);
  const [hoveredNode, setHoveredNode] = useState(null);

  // Tab 4: Markdown Copy State
  const [copiedMarkdown, setCopiedMarkdown] = useState(false);

  // Slide-over Drawer State
  const [selectedSku, setSelectedSku] = useState(null);
  const [skuRecommendation, setSkuRecommendation] = useState(null);
  const [loadingRecommendation, setLoadingRecommendation] = useState(false);
  const [recommendationError, setRecommendationError] = useState(null);

  // Switch back to Demo Data cleanly
  const switchToDemo = useCallback(() => {
    setMode('demo');
    setConnectionStatus('idle');
    setApiError(null);
    setGatewaySkus(DEMO_GATEWAY_SKUS);
    setBundles(DEMO_BUNDLES);
    setPersonas(DEMO_PERSONAS);
    setSelectedSku(null);
  }, []);

  // Connect to Live FastAPI Backend
  const connectToLiveApi = async (e) => {
    if (e) e.preventDefault();
    const cleanUrl = apiUrl.trim().replace(/\/+$/, '');
    if (!cleanUrl) return;

    setConnectionStatus('waking');
    setApiError(null);

    try {
      // 1. Ping /health first (handles Render Free cold starts)
      const healthRes = await fetch(`${cleanUrl}/health`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
      if (!healthRes.ok) {
        throw new Error(`Health check failed with status ${healthRes.status}`);
      }

      // 2. Fetch all 3 primary endpoints in parallel
      const [skusRes, bundlesRes, personasRes] = await Promise.all([
        fetch(`${cleanUrl}/gateway-skus?limit=20`),
        fetch(`${cleanUrl}/bundles?min_score=0.15&limit=30`),
        fetch(`${cleanUrl}/personas`),
      ]);

      if (!skusRes.ok || !bundlesRes.ok || !personasRes.ok) {
        throw new Error('One or more data endpoints returned an error.');
      }

      const [skusData, bundlesData, personasData] = await Promise.all([
        skusRes.json(),
        bundlesRes.json(),
        personasRes.json(),
      ]);

      setGatewaySkus(Array.isArray(skusData) ? skusData : []);
      setBundles(Array.isArray(bundlesData) ? bundlesData : []);
      setPersonas(Array.isArray(personasData) ? personasData : []);
      setConnectionStatus('connected');
    } catch (err) {
      setConnectionStatus('error');
      setApiError(
        err.message ||
          'Network or CORS error. Ensure FastAPI is running and CORSMiddleware allows this origin.'
      );
    }
  };

  // Open SKU Recommendation Drawer
  const inspectSku = useCallback(
    async (skuCode) => {
      setSelectedSku(skuCode);
      setRecommendationError(null);

      if (mode === 'demo' || connectionStatus !== 'connected') {
        setSkuRecommendation(buildDemoRecommendation(skuCode));
        setLoadingRecommendation(false);
        return;
      }

      setLoadingRecommendation(true);
      setSkuRecommendation(null);
      try {
        const cleanUrl = apiUrl.trim().replace(/\/+$/, '');
        const res = await fetch(`${cleanUrl}/recommend/${encodeURIComponent(skuCode)}`);
        if (!res.ok) throw new Error(`Failed to load recommendations (${res.status})`);
        const data = await res.json();
        setSkuRecommendation(data);
      } catch (err) {
        setRecommendationError(err.message || 'Could not fetch SKU recommendations.');
      } finally {
        setLoadingRecommendation(false);
      }
    },
    [mode, connectionStatus, apiUrl]
  );

  // Close drawer on Escape key
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') setSelectedSku(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // ============================================================================
  // DERIVED METRICS & FILTERED VIEWS
  // ============================================================================

  const kpis = useMemo(() => {
    const sortedSkus = [...gatewaySkus].sort((a, b) => b.gateway_score - a.gateway_score);
    const topSku = sortedSkus[0] || null;
    const hiddenBundles = bundles.filter((b) => b.insight_type === 'hidden_cross_order_bundle');
    const avgHiddenCombined =
      hiddenBundles.length > 0
        ? hiddenBundles.reduce((acc, b) => acc + (b.combined_price || 0), 0) / hiddenBundles.length
        : 0;
    const topHidden = [...hiddenBundles]
      .sort((a, b) => b.similarity_score - a.similarity_score)
      .slice(0, 5);
    const avgBundleAov =
      topHidden.length > 0
        ? (topHidden.reduce((acc, b) => acc + (b.combined_price || 0), 0) / topHidden.length) * 0.9
        : 0;

    return {
      topSku,
      hiddenCount: hiddenBundles.length,
      avgHiddenCombined,
      personaCount: personas.length,
      totalSkus: gatewaySkus.length,
      avgBundleAov,
    };
  }, [gatewaySkus, bundles, personas]);

  const categories = useMemo(() => {
    const set = new Set(gatewaySkus.map((s) => s.category).filter(Boolean));
    return ['All', ...Array.from(set)];
  }, [gatewaySkus]);

  const filteredSkus = useMemo(() => {
    return gatewaySkus
      .filter((item) => {
        if (categoryFilter !== 'All' && item.category !== categoryFilter) return false;
        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase();
          return (
            item.name.toLowerCase().includes(q) ||
            item.sku.toLowerCase().includes(q) ||
            (item.category && item.category.toLowerCase().includes(q))
          );
        }
        return true;
      })
      .sort((a, b) => {
        const valA = a[sortConfig.key];
        const valB = b[sortConfig.key];
        if (typeof valA === 'string') {
          return sortConfig.direction === 'asc'
            ? valA.localeCompare(valB)
            : valB.localeCompare(valA);
        }
        return sortConfig.direction === 'asc' ? valA - valB : valB - valA;
      });
  }, [gatewaySkus, categoryFilter, searchQuery, sortConfig]);

  const handleSort = (key) => {
    setSortConfig((prev) => ({
      key,
      direction: prev.key === key && prev.direction === 'desc' ? 'asc' : 'desc',
    }));
  };

  const filteredBundles = useMemo(() => {
    return bundles
      .filter((b) => {
        if (b.similarity_score < minSimilarity) return false;
        if (bundleFilter === 'hidden' && b.insight_type !== 'hidden_cross_order_bundle') return false;
        if (bundleFilter === 'same_cart' && b.insight_type !== 'frequent_same_cart_bundle') return false;
        return true;
      })
      .sort((a, b) => b.similarity_score - a.similarity_score);
  }, [bundles, bundleFilter, minSimilarity]);

  // Compute clean clustered node positions for the SVG Product Affinity Network
  const graphLayout = useMemo(() => {
    const width = 820;
    const height = 430;
    const clusterCenters = [
      { x: 185, y: 215 },
      { x: 430, y: 195 },
      { x: 665, y: 225 },
      { x: 410, y: 340 },
    ];

    const grouped = {};
    gatewaySkus.forEach((sku) => {
      const cid = sku.persona_cluster ?? 0;
      if (!grouped[cid]) grouped[cid] = [];
      grouped[cid].push(sku);
    });

    const nodePositions = {};
    Object.entries(grouped).forEach(([cidStr, items], cIdx) => {
      const center = clusterCenters[cIdx % clusterCenters.length];
      const sorted = [...items].sort((a, b) => b.gateway_score - a.gateway_score);

      sorted.forEach((item, idx) => {
        if (idx === 0) {
          // Place the Anchor Gateway SKU near the center of its cluster
          nodePositions[item.sku] = {
            ...item,
            x: center.x,
            y: center.y,
            r: Math.max(15, Math.min(28, 12 + item.gateway_score * 20)),
          };
        } else {
          const angle = ((idx - 1) / Math.max(1, sorted.length - 1)) * Math.PI * 2 - Math.PI / 3;
          const radiusX = 88;
          const radiusY = 108;
          nodePositions[item.sku] = {
            ...item,
            x: center.x + Math.cos(angle) * radiusX,
            y: center.y + Math.sin(angle) * radiusY,
            r: Math.max(11, Math.min(24, 10 + item.gateway_score * 18)),
          };
        }
      });
    });

    const visibleEdges = bundles.filter((b) => {
      if (!nodePositions[b.sku_a] || !nodePositions[b.sku_b]) return false;
      if (b.insight_type === 'hidden_cross_order_bundle' && !showHiddenEdges) return false;
      if (b.insight_type !== 'hidden_cross_order_bundle' && !showSameCartEdges) return false;
      return true;
    });

    return { width, height, nodePositions, visibleEdges };
  }, [gatewaySkus, bundles, showHiddenEdges, showSameCartEdges]);

  // Executive Brief Markdown Generator
  const generateMarkdownReport = () => {
    const top3Gateways = [...gatewaySkus]
      .sort((a, b) => b.gateway_score - a.gateway_score)
      .slice(0, 3);
    const top3HiddenBundles = bundles
      .filter((b) => b.insight_type === 'hidden_cross_order_bundle')
      .sort((a, b) => b.similarity_score - a.similarity_score)
      .slice(0, 3);

    const lines = [
      '# D2C Merchandising & Retention Audit Brief',
      '',
      '## 1. Where to Shift Paid Acquisition Spend (Top 3 Gateway SKUs)',
      'These entry products generate the highest downstream repeat-order volume. Prioritize them in Meta/Google prospecting campaigns:',
      ...top3Gateways.map(
        (s, i) =>
          `${i + 1}. **${s.name} (${s.sku})** — $${s.price.toFixed(2)} | Gateway Score: ${s.gateway_score.toFixed(3)} | ${s.repeat_transitions_triggered} repeat-order transitions`
      ),
      '',
      '## 2. Top 3 Untapped Product Bundles to Launch This Week',
      'Customers repeatedly buy these pairs across separate orders, yet almost never add them to the same cart. Launch these as 10%-off PDP bundles:',
      ...top3HiddenBundles.map(
        (b, i) =>
          `${i + 1}. **${b.product_a} + ${b.product_b}** — Affinity: ${Math.round(b.similarity_score * 100)}% | Same-Cart Orders: ${b.same_cart_orders} | Combined: $${b.combined_price.toFixed(2)} → Suggested Bundle: **$${(b.combined_price * 0.9).toFixed(2)}**`
      ),
      '',
      '## 3. Post-Purchase Retention Flows (Klaviyo / Email)',
      ...top3Gateways.map((s) => {
        const rec = buildDemoRecommendation(s.sku);
        const nextItem = rec?.top_next_order_skus?.[0];
        return `- **Bought ${s.name} (${s.sku}):** Trigger a Day 21 cross-sell email featuring **${nextItem ? `${nextItem.name} (${nextItem.sku})` : 'top persona follow-up SKU'}**.`;
      }),
    ];
    return lines.join('\n');
  };

  const handleCopyMarkdown = async () => {
    try {
      await navigator.clipboard.writeText(generateMarkdownReport());
      setCopiedMarkdown(true);
      setTimeout(() => setCopiedMarkdown(false), 2500);
    } catch {
      setCopiedMarkdown(false);
    }
  };

  // ============================================================================
  // RENDER
  // ============================================================================

  const maxGatewayScore = useMemo(
    () => Math.max(...gatewaySkus.map((s) => s.gateway_score || 0), 0.01),
    [gatewaySkus]
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 font-sans antialiased selection:bg-indigo-100 selection:text-indigo-900">
      {/* TOP HEADER BAR */}
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200 print:hidden">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between py-3.5 gap-3">
            {/* Brand */}
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-indigo-600 text-white flex items-center justify-center shadow-sm shrink-0">
                <Network className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900 leading-tight">
                  Gateway SKU &amp; Bundle Intelligence
                </h1>
                <p className="text-xs text-slate-500">
                  D2C Merchandising &amp; Repeat-Order Audit
                </p>
              </div>
            </div>

            {/* Mode Toggle */}
            <div className="flex items-center gap-2 self-start sm:self-auto">
              <div className="inline-flex rounded-lg bg-slate-100 p-1 border border-slate-200">
                <button
                  type="button"
                  onClick={switchToDemo}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${
                    mode === 'demo'
                      ? 'bg-white text-indigo-700 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Database className="w-3.5 h-3.5" />
                  Demo Data
                </button>
                <button
                  type="button"
                  onClick={() => setMode('live')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${
                    mode === 'live'
                      ? 'bg-white text-indigo-700 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Server className="w-3.5 h-3.5" />
                  Live FastAPI
                  {mode === 'live' && connectionStatus === 'connected' && (
                    <span className="w-2 h-2 rounded-full bg-emerald-500 ml-0.5" />
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* Live FastAPI Connection Bar */}
          {mode === 'live' && (
            <div className="pb-3.5 pt-1 border-t border-slate-100">
              <form
                onSubmit={connectToLiveApi}
                className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5"
              >
                <div className="relative flex-1">
                  <input
                    type="url"
                    value={apiUrl}
                    onChange={(e) => setApiUrl(e.target.value)}
                    placeholder="https://your-app.onrender.com or http://127.0.0.1:8000"
                    className="w-full px-3.5 py-2 text-sm bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white transition-colors"
                    required
                  />
                </div>
                <button
                  type="submit"
                  disabled={connectionStatus === 'waking'}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-sm font-semibold shadow-sm transition-colors shrink-0"
                >
                  <RefreshCw
                    className={`w-4 h-4 ${connectionStatus === 'waking' ? 'animate-spin' : ''}`}
                  />
                  {connectionStatus === 'waking' ? 'Connecting...' : 'Connect'}
                </button>
              </form>

              {/* Waking-up Status Banner */}
              {connectionStatus === 'waking' && (
                <div className="mt-2.5 flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs">
                  <RefreshCw className="w-4 h-4 animate-spin text-amber-600 shrink-0" />
                  <span>
                    <strong>Pinging API...</strong> If hosted on Render Free, cold start takes
                    ~45–60s. Please wait while the container wakes up.
                  </span>
                </div>
              )}

              {/* Connected Banner */}
              {connectionStatus === 'connected' && (
                <div className="mt-2.5 flex items-center gap-2 px-3.5 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>
                    Connected to <strong>{apiUrl}</strong>. Showing live Neo4j GDS precomputed
                    results.
                  </span>
                </div>
              )}

              {/* Error / CORS Troubleshooting Banner */}
              {connectionStatus === 'error' && (
                <div className="mt-2.5 p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-900 text-xs">
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <p className="font-semibold">Could not connect to FastAPI ({apiError})</p>
                        <p className="text-rose-800">
                          Verify your server is running and that{' '}
                          <code className="px-1 py-0.5 bg-rose-100 rounded font-mono">
                            CORSMiddleware
                          </code>{' '}
                          is enabled in <code className="font-mono">main.py</code> with{' '}
                          <code className="font-mono">allow_origins=[&quot;*&quot;]</code>.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={switchToDemo}
                      className="px-3 py-1.5 rounded-md bg-white border border-rose-300 text-rose-800 font-semibold hover:bg-rose-100 transition-colors shrink-0 self-start"
                    >
                      Fall back to Demo Data
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </header>

      {/* MAIN CONTENT CONTAINER */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        {/* EXECUTIVE KPI SUMMARY ROW */}
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 print:hidden">
          {/* KPI 1 */}
          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Top Acquisition Gateway
              </span>
              <div className="p-2 rounded-lg bg-indigo-50 text-indigo-600">
                <TrendingUp className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-3">
              <p className="text-lg font-bold text-slate-900 truncate" title={kpis.topSku?.name}>
                {kpis.topSku ? kpis.topSku.name : '—'}
              </p>
              <div className="mt-1 flex items-center gap-2 text-xs text-slate-600">
                <span className="font-mono font-semibold text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded">
                  {kpis.topSku?.sku || 'N/A'}
                </span>
                <span>Score: {kpis.topSku?.gateway_score?.toFixed(3) ?? '0'}</span>
                <span>•</span>
                <span>{kpis.topSku?.repeat_transitions_triggered ?? 0} repeats</span>
              </div>
            </div>
          </div>

          {/* KPI 2 */}
          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Hidden Cross-Order Bundles
              </span>
              <div className="p-2 rounded-lg bg-emerald-50 text-emerald-600">
                <Sparkles className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-3">
              <p className="text-2xl font-bold text-slate-900">{kpis.hiddenCount} Pairs</p>
              <p className="mt-1 text-xs text-slate-600">
                Avg combined value:{' '}
                <span className="font-semibold text-emerald-700">
                  ${kpis.avgHiddenCombined.toFixed(2)}
                </span>
              </p>
            </div>
          </div>

          {/* KPI 3 */}
          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Distinct Buyer Personas
              </span>
              <div className="p-2 rounded-lg bg-teal-50 text-teal-600">
                <Users className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-3">
              <p className="text-2xl font-bold text-slate-900">{kpis.personaCount} Clusters</p>
              <p className="mt-1 text-xs text-slate-600">
                {kpis.totalSkus} catalog SKUs mapped via Louvain
              </p>
            </div>
          </div>

          {/* KPI 4 */}
          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Suggested Bundle AOV
              </span>
              <div className="p-2 rounded-lg bg-amber-50 text-amber-600">
                <DollarSign className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-3">
              <p className="text-2xl font-bold text-slate-900">${kpis.avgBundleAov.toFixed(2)}</p>
              <p className="mt-1 text-xs text-slate-600">
                Avg 10%-off price across top hidden bundles
              </p>
            </div>
          </div>
        </section>

        {/* NAVIGATION TABS */}
        <nav className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-slate-200 print:hidden">
          {[
            { id: 'gateway', label: 'Gateway SKUs', icon: TrendingUp },
            { id: 'bundles', label: 'Bundle Opportunities', icon: Layers },
            { id: 'graph', label: 'Personas & Graph View', icon: Network },
            { id: 'brief', label: 'Client Audit Brief', icon: FileText },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-t-lg border-b-2 transition-colors whitespace-nowrap ${
                  isActive
                    ? 'border-indigo-600 text-indigo-700 bg-white'
                    : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-100/70'
                }`}
              >
                <Icon className="w-4 h-4" />
                {tab.label}
              </button>
            );
          })}
        </nav>

        {/* ====================================================================
            TAB 1: GATEWAY SKUS
           ==================================================================== */}
        {activeTab === 'gateway' && (
          <div className="space-y-6">
            {/* Horizontal Bar Chart Comparison */}
            <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-4">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Top Acquisition Gateway SKUs (Article Rank)
                  </h2>
                  <p className="text-xs text-slate-500">
                    Products ranked by their structural power to turn first-time buyers into
                    multi-order repeat customers.
                  </p>
                </div>
                <span className="text-xs font-medium text-indigo-700 bg-indigo-50 px-2.5 py-1 rounded-full self-start sm:self-auto">
                  Click any bar or row to inspect post-purchase flows
                </span>
              </div>

              <div className="space-y-2.5">
                {[...gatewaySkus]
                  .sort((a, b) => b.gateway_score - a.gateway_score)
                  .slice(0, 7)
                  .map((item) => {
                    const pct = Math.max(4, (item.gateway_score / maxGatewayScore) * 100);
                    const theme = getPersonaTheme(item.persona_cluster);
                    return (
                      <button
                        key={item.sku}
                        type="button"
                        onClick={() => inspectSku(item.sku)}
                        className="w-full group text-left grid grid-cols-12 items-center gap-3 py-1 px-2 -mx-2 rounded-lg hover:bg-slate-50 transition-colors"
                      >
                        <div className="col-span-5 sm:col-span-4 truncate">
                          <span className="text-xs font-semibold text-slate-800 group-hover:text-indigo-700">
                            {item.name}
                          </span>
                          <span className="ml-1.5 text-[11px] font-mono text-slate-400">
                            {item.sku}
                          </span>
                        </div>
                        <div className="col-span-5 sm:col-span-6">
                          <div className="w-full bg-slate-100 rounded-full h-3 overflow-hidden">
                            <div
                              className="h-full rounded-full transition-all duration-500"
                              style={{ width: `${pct}%`, backgroundColor: theme.hex }}
                            />
                          </div>
                        </div>
                        <div className="col-span-2 text-right">
                          <span className="text-xs font-bold text-slate-800">
                            {item.gateway_score.toFixed(3)}
                          </span>
                          <span className="hidden md:inline text-[11px] text-slate-500 ml-1.5">
                            ({item.repeat_transitions_triggered} rep)
                          </span>
                        </div>
                      </button>
                    );
                  })}
              </div>
            </div>

            {/* Filter & Search Bar + Sortable Table */}
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {categories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCategoryFilter(cat)}
                      className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                        categoryFilter === cat
                          ? 'bg-indigo-600 text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>

                <div className="relative w-full sm:w-64">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search SKU or product..."
                    className="w-full pl-9 pr-3 py-1.5 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white"
                  />
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      <th className="py-3 px-4 w-12">Rank</th>
                      <th className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => handleSort('name')}
                          className="inline-flex items-center gap-1 hover:text-slate-800"
                        >
                          Product &amp; SKU <ArrowUpDown className="w-3 h-3" />
                        </button>
                      </th>
                      <th className="py-3 px-4">Category</th>
                      <th className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => handleSort('price')}
                          className="inline-flex items-center gap-1 hover:text-slate-800"
                        >
                          Price <ArrowUpDown className="w-3 h-3" />
                        </button>
                      </th>
                      <th className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => handleSort('gateway_score')}
                          className="inline-flex items-center gap-1 hover:text-slate-800"
                        >
                          Gateway Score <ArrowUpDown className="w-3 h-3" />
                        </button>
                      </th>
                      <th className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => handleSort('repeat_transitions_triggered')}
                          className="inline-flex items-center gap-1 hover:text-slate-800"
                        >
                          Repeat Transitions <ArrowUpDown className="w-3 h-3" />
                        </button>
                      </th>
                      <th className="py-3 px-4">Persona</th>
                      <th className="py-3 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {filteredSkus.map((item, idx) => {
                      const theme = getPersonaTheme(item.persona_cluster);
                      const scorePct = Math.min(100, (item.gateway_score / maxGatewayScore) * 100);
                      return (
                        <tr
                          key={item.sku}
                          onClick={() => inspectSku(item.sku)}
                          className="hover:bg-indigo-50/40 cursor-pointer transition-colors"
                        >
                          <td className="py-3 px-4 text-xs font-bold text-slate-400">#{idx + 1}</td>
                          <td className="py-3 px-4">
                            <div className="font-semibold text-slate-900">{item.name}</div>
                            <div className="text-xs font-mono text-slate-500">{item.sku}</div>
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-600">{item.category}</td>
                          <td className="py-3 px-4 font-medium text-slate-800">
                            ${Number(item.price).toFixed(2)}
                          </td>
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-2.5">
                              <span className="font-mono text-xs font-bold text-slate-800 w-11">
                                {Number(item.gateway_score).toFixed(3)}
                              </span>
                              <div className="w-20 bg-slate-100 rounded-full h-2 overflow-hidden hidden sm:block">
                                <div
                                  className="bg-indigo-600 h-full rounded-full"
                                  style={{ width: `${scorePct}%` }}
                                />
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-4 font-semibold text-slate-700">
                            {item.repeat_transitions_triggered}
                          </td>
                          <td className="py-3 px-4">
                            <span
                              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold border ${theme.bg} ${theme.text} ${theme.border}`}
                            >
                              <span className={`w-1.5 h-1.5 rounded-full ${theme.dot}`} />
                              Cluster {item.persona_cluster}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                inspectSku(item.sku);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 transition-colors"
                            >
                              Inspect Flows
                              <ChevronRight className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                    {filteredSkus.length === 0 && (
                      <tr>
                        <td colSpan={8} className="py-10 text-center text-sm text-slate-500">
                          No products match your current filter.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ====================================================================
            TAB 2: BUNDLE OPPORTUNITIES
           ==================================================================== */}
        {activeTab === 'bundles' && (
          <div className="space-y-5">
            {/* Controls Card */}
            <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                {/* Filter Toggle */}
                <div className="inline-flex rounded-lg bg-slate-100 p-1 border border-slate-200 self-start">
                  {[
                    { id: 'hidden', label: 'Hidden Cross-Order Only' },
                    { id: 'all', label: 'All Pairs' },
                    { id: 'same_cart', label: 'Frequent Same-Cart' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setBundleFilter(opt.id)}
                      className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${
                        bundleFilter === opt.id
                          ? 'bg-white text-indigo-700 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {/* Sliders */}
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-5">
                  <div className="flex items-center gap-3">
                    <Sliders className="w-4 h-4 text-slate-400 shrink-0" />
                    <div>
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span className="font-semibold text-slate-700">Min Similarity</span>
                        <span className="font-mono font-bold text-indigo-700">
                          {Math.round(minSimilarity * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min="0.15"
                        max="0.80"
                        step="0.05"
                        value={minSimilarity}
                        onChange={(e) => setMinSimilarity(parseFloat(e.target.value))}
                        className="w-36 accent-indigo-600 cursor-pointer"
                      />
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <DollarSign className="w-4 h-4 text-slate-400 shrink-0" />
                    <div>
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span className="font-semibold text-slate-700">Bundle Discount</span>
                        <span className="font-mono font-bold text-emerald-700">
                          {bundleDiscount}% OFF
                        </span>
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="25"
                        step="1"
                        value={bundleDiscount}
                        onChange={(e) => setBundleDiscount(parseInt(e.target.value, 10))}
                        className="w-36 accent-emerald-600 cursor-pointer"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Bundle Cards Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredBundles.map((b) => {
                const isHidden = b.insight_type === 'hidden_cross_order_bundle';
                const suggestedPrice = b.combined_price * (1 - bundleDiscount / 100);
                return (
                  <div
                    key={`${b.sku_a}-${b.sku_b}`}
                    className={`bg-white rounded-xl border p-5 shadow-sm transition-all hover:shadow-md ${
                      isHidden ? 'border-emerald-200' : 'border-slate-200'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2 mb-3">
                      {isHidden ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
                          <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
                          Hidden Cross-Order Opportunity
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                          <Package className="w-3.5 h-3.5 text-slate-500" />
                          Already Bought Together
                        </span>
                      )}
                      <span className="text-xs font-mono font-bold text-indigo-700 bg-indigo-50 px-2 py-1 rounded">
                        {Math.round(b.similarity_score * 100)}% Affinity
                      </span>
                    </div>

                    {/* Paired Products */}
                    <div className="flex items-center gap-2.5 my-3">
                      <button
                        type="button"
                        onClick={() => inspectSku(b.sku_a)}
                        className="flex-1 text-left p-2.5 rounded-lg bg-slate-50 hover:bg-indigo-50/70 border border-slate-200 transition-colors"
                      >
                        <div className="text-xs font-mono text-slate-500">{b.sku_a}</div>
                        <div className="text-sm font-bold text-slate-900 leading-snug">
                          {b.product_a}
                        </div>
                      </button>
                      <span className="text-slate-400 font-bold text-lg">+</span>
                      <button
                        type="button"
                        onClick={() => inspectSku(b.sku_b)}
                        className="flex-1 text-left p-2.5 rounded-lg bg-slate-50 hover:bg-indigo-50/70 border border-slate-200 transition-colors"
                      >
                        <div className="text-xs font-mono text-slate-500">{b.sku_b}</div>
                        <div className="text-sm font-bold text-slate-900 leading-snug">
                          {b.product_b}
                        </div>
                      </button>
                    </div>

                    {/* Footer Metrics */}
                    <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
                      <div className="text-slate-600">
                        Same-cart orders:{' '}
                        <span className="font-bold text-slate-900">{b.same_cart_orders}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-slate-400 line-through">
                          ${Number(b.combined_price).toFixed(2)}
                        </span>
                        <span className="text-sm font-bold text-emerald-700">
                          ${suggestedPrice.toFixed(2)}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {filteredBundles.length === 0 && (
              <div className="bg-white rounded-xl border border-slate-200 p-10 text-center text-sm text-slate-500">
                No bundle pairs match your current similarity threshold. Try lowering the Minimum
                Similarity slider.
              </div>
            )}
          </div>
        )}

        {/* ====================================================================
            TAB 3: PERSONAS & GRAPH VIEW
           ==================================================================== */}
        {activeTab === 'graph' && (
          <div className="space-y-6">
            {/* Interactive SVG Network Card */}
            <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-4">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Product Affinity Network (Louvain Clusters &amp; Bundle Edges)
                  </h2>
                  <p className="text-xs text-slate-500">
                    Node size reflects Gateway Score. Click any node to inspect post-purchase
                    flows.
                  </p>
                </div>

                {/* Graph Layer Toggles */}
                <div className="flex flex-wrap items-center gap-4 text-xs font-medium text-slate-700">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showHiddenEdges}
                      onChange={(e) => setShowHiddenEdges(e.target.checked)}
                      className="rounded accent-emerald-600"
                    />
                    <span className="w-4 border-t-2 border-dashed border-emerald-500 inline-block" />
                    Hidden Cross-Order
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showSameCartEdges}
                      onChange={(e) => setShowSameCartEdges(e.target.checked)}
                      className="rounded accent-slate-500"
                    />
                    <span className="w-4 border-t border-slate-400 inline-block" />
                    Same-Cart
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showNodeLabels}
                      onChange={(e) => setShowNodeLabels(e.target.checked)}
                      className="rounded accent-indigo-600"
                    />
                    Labels
                  </label>
                </div>
              </div>

              {/* SVG Canvas */}
              <div className="relative bg-slate-50 rounded-xl border border-slate-200 overflow-hidden">
                <svg
                  viewBox={`0 0 ${graphLayout.width} ${graphLayout.height}`}
                  className="w-full h-auto max-h-[460px] select-none"
                >
                  {/* Edges */}
                  {graphLayout.visibleEdges.map((edge) => {
                    const a = graphLayout.nodePositions[edge.sku_a];
                    const b = graphLayout.nodePositions[edge.sku_b];
                    if (!a || !b) return null;
                    const isHidden = edge.insight_type === 'hidden_cross_order_bundle';
                    const isHighlighted =
                      hoveredNode && (hoveredNode.sku === edge.sku_a || hoveredNode.sku === edge.sku_b);

                    return (
                      <line
                        key={`${edge.sku_a}-${edge.sku_b}`}
                        x1={a.x}
                        y1={a.y}
                        x2={b.x}
                        y2={b.y}
                        stroke={isHidden ? '#10b981' : '#94a3b8'}
                        strokeWidth={isHidden ? (isHighlighted ? 3.5 : 2.2) : isHighlighted ? 2.5 : 1.2}
                        strokeDasharray={isHidden ? '6 4' : 'none'}
                        strokeOpacity={hoveredNode ? (isHighlighted ? 0.95 : 0.2) : 0.75}
                      />
                    );
                  })}

                  {/* Nodes */}
                  {Object.values(graphLayout.nodePositions).map((node) => {
                    const theme = getPersonaTheme(node.persona_cluster);
                    const isHovered = hoveredNode?.sku === node.sku;
                    return (
                      <g
                        key={node.sku}
                        transform={`translate(${node.x}, ${node.y})`}
                        onMouseEnter={() => setHoveredNode(node)}
                        onMouseLeave={() => setHoveredNode(null)}
                        onClick={() => inspectSku(node.sku)}
                        className="cursor-pointer"
                      >
                        <circle
                          r={node.r + (isHovered ? 4 : 0)}
                          fill={theme.hex}
                          fillOpacity={isHovered ? 1 : 0.9}
                          stroke="#ffffff"
                          strokeWidth={isHovered ? 3 : 2}
                        />
                        {showNodeLabels && (
                          <text
                            y={node.r + 14}
                            textAnchor="middle"
                            className="text-[11px] font-bold fill-slate-700 pointer-events-none"
                          >
                            {node.sku}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </svg>

                {/* Hover Tooltip Overlay */}
                {hoveredNode && (
                  <div className="absolute bottom-3 left-3 bg-white/95 backdrop-blur border border-slate-200 rounded-lg shadow-md px-3.5 py-2.5 text-xs pointer-events-none max-w-xs">
                    <div className="font-bold text-slate-900">
                      {hoveredNode.name}{' '}
                      <span className="font-mono text-indigo-600">({hoveredNode.sku})</span>
                    </div>
                    <div className="text-slate-600 mt-1 flex items-center gap-3">
                      <span>Price: ${Number(hoveredNode.price).toFixed(2)}</span>
                      <span>Gateway: {Number(hoveredNode.gateway_score).toFixed(3)}</span>
                    </div>
                    <div className="text-[11px] text-indigo-600 font-medium mt-1">
                      Click node to inspect bundle &amp; retention flows →
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Louvain Persona Cards */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {personas.map((p) => {
                const theme = getPersonaTheme(p.persona_id);
                const anchor = p.products?.[0];
                return (
                  <div
                    key={p.persona_id}
                    className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm flex flex-col justify-between"
                  >
                    <div>
                      <div className="flex items-center justify-between mb-3">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold border ${theme.bg} ${theme.text} ${theme.border}`}
                        >
                          <span className={`w-2 h-2 rounded-full ${theme.dot}`} />
                          Persona Cluster {p.persona_id}
                        </span>
                        <span className="text-xs font-semibold text-slate-500">
                          {p.sku_count} SKUs
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2 py-2.5 border-y border-slate-100 text-xs mb-3">
                        <div>
                          <span className="text-slate-500 block">Avg SKU Price</span>
                          <span className="font-bold text-slate-900 text-sm">
                            ${Number(p.avg_sku_price).toFixed(2)}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Anchor Gateway</span>
                          <span className="font-mono font-bold text-indigo-700 text-sm">
                            {anchor?.sku || '—'}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {(p.products || []).map((prod) => (
                          <button
                            key={prod.sku}
                            type="button"
                            onClick={() => inspectSku(prod.sku)}
                            className="px-2.5 py-1 rounded-md bg-slate-50 hover:bg-indigo-50 border border-slate-200 hover:border-indigo-200 text-xs font-medium text-slate-700 hover:text-indigo-700 transition-colors"
                          >
                            {prod.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ====================================================================
            TAB 4: CLIENT AUDIT BRIEF (EXECUTIVE ACTION PLAN)
           ==================================================================== */}
        {activeTab === 'brief' && (
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-6 sm:p-8 max-w-4xl mx-auto">
            {/* Brief Header & Actions */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-slate-200">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-indigo-600">
                  Executive Merchandising Brief
                </span>
                <h2 className="text-2xl font-bold text-slate-900 mt-1">
                  90-Day Revenue &amp; Retention Action Plan
                </h2>
                <p className="text-sm text-slate-500 mt-1">
                  Plain-English recommendations derived from multi-order customer purchase journeys.
                </p>
              </div>
              <div className="flex items-center gap-2 print:hidden shrink-0">
                <button
                  type="button"
                  onClick={handleCopyMarkdown}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition-colors"
                >
                  {copiedMarkdown ? (
                    <>
                      <Check className="w-4 h-4 text-emerald-600" />
                      Copied Markdown
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" />
                      Copy Markdown
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-xs font-semibold text-white shadow-sm transition-colors"
                >
                  <Printer className="w-4 h-4" />
                  Print / Save PDF
                </button>
              </div>
            </div>

            <div className="space-y-8 mt-6">
              {/* Section 1 */}
              <section>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2 mb-3">
                  <span className="w-6 h-6 rounded-full bg-indigo-100 text-indigo-700 text-xs font-bold flex items-center justify-center">
                    1
                  </span>
                  Where to Shift Paid Acquisition Spend (Top 3 Gateway SKUs)
                </h3>
                <p className="text-sm text-slate-600 mb-3">
                  Rather than optimizing Meta and Google ads for single-order ROAS, shift cold
                  prospecting budget toward these three entry products—they consistently produce the
                  highest downstream repeat-order volume.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {[...gatewaySkus]
                    .sort((a, b) => b.gateway_score - a.gateway_score)
                    .slice(0, 3)
                    .map((s) => (
                      <div
                        key={s.sku}
                        className="p-4 rounded-lg bg-slate-50 border border-slate-200"
                      >
                        <div className="text-xs font-mono font-bold text-indigo-700">{s.sku}</div>
                        <div className="font-bold text-slate-900 text-sm mt-0.5">{s.name}</div>
                        <div className="mt-2 text-xs text-slate-600">
                          Retail: <strong>${Number(s.price).toFixed(2)}</strong> •{' '}
                          <strong>{s.repeat_transitions_triggered}</strong> repeat orders triggered
                        </div>
                      </div>
                    ))}
                </div>
              </section>

              {/* Section 2 */}
              <section>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2 mb-3">
                  <span className="w-6 h-6 rounded-full bg-emerald-100 text-emerald-700 text-xs font-bold flex items-center justify-center">
                    2
                  </span>
                  Top 3 Untapped Product Bundles to Launch This Week
                </h3>
                <p className="text-sm text-slate-600 mb-3">
                  Customers frequently buy these pairs across separate orders, yet almost never add
                  them to the same cart. Launching these as 10%-off PDP bundles captures immediate AOV
                  lift without cannibalizing existing cart behavior.
                </p>
                <div className="space-y-2.5">
                  {bundles
                    .filter((b) => b.insight_type === 'hidden_cross_order_bundle')
                    .sort((a, b) => b.similarity_score - a.similarity_score)
                    .slice(0, 3)
                    .map((b) => (
                      <div
                        key={`${b.sku_a}-${b.sku_b}`}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-4 rounded-lg bg-emerald-50/60 border border-emerald-200"
                      >
                        <div>
                          <div className="font-bold text-slate-900 text-sm">
                            {b.product_a} + {b.product_b}
                          </div>
                          <div className="text-xs text-slate-600 mt-0.5">
                            {Math.round(b.similarity_score * 100)}% customer overlap • Only{' '}
                            {b.same_cart_orders} same-cart orders historically
                          </div>
                        </div>
                        <div className="text-left sm:text-right shrink-0">
                          <span className="text-xs text-slate-400 line-through mr-2">
                            ${Number(b.combined_price).toFixed(2)}
                          </span>
                          <span className="text-sm font-bold text-emerald-800">
                            Launch at ${(b.combined_price * 0.9).toFixed(2)}
                          </span>
                        </div>
                      </div>
                    ))}
                </div>
              </section>

              {/* Section 3 */}
              <section>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2 mb-3">
                  <span className="w-6 h-6 rounded-full bg-amber-100 text-amber-700 text-xs font-bold flex items-center justify-center">
                    3
                  </span>
                  Post-Purchase Retention Flows (Klaviyo / Email)
                </h3>
                <p className="text-sm text-slate-600 mb-3">
                  Replace generic post-purchase newsletters with SKU-specific replenishment and
                  cross-sell triggers timed to your natural 21-to-30 day reorder window:
                </p>
                <ul className="space-y-2 text-sm text-slate-700">
                  {[...gatewaySkus]
                    .sort((a, b) => b.gateway_score - a.gateway_score)
                    .slice(0, 3)
                    .map((s) => {
                      const rec = buildDemoRecommendation(s.sku);
                      const nextSku = rec?.top_next_order_skus?.[0];
                      return (
                        <li
                          key={s.sku}
                          className="flex items-start gap-2.5 p-3 rounded-lg bg-slate-50 border border-slate-200"
                        >
                          <Mail className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                          <span>
                            When a customer buys <strong>{s.name}</strong> ({s.sku}), trigger a{' '}
                            <strong>Day 21</strong> cross-sell email featuring{' '}
                            <strong>
                              {nextSku ? `${nextSku.name} (${nextSku.sku})` : 'their top follow-up SKU'}
                            </strong>
                            .
                          </span>
                        </li>
                      );
                    })}
                </ul>
              </section>
            </div>
          </div>
        )}
      </main>

      {/* ====================================================================
          SLIDE-OVER SKU RECOMMENDATION DRAWER
         ==================================================================== */}
      {selectedSku && (
        <div className="fixed inset-0 z-50 flex justify-end print:hidden">
          <div
            className="fixed inset-0 bg-slate-900/30 backdrop-blur-[1px]"
            onClick={() => setSelectedSku(null)}
          />
          <aside className="relative w-full max-w-md bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col overflow-hidden">
            {/* Drawer Header */}
            <div className="p-5 border-b border-slate-200 flex items-start justify-between gap-3">
              <div>
                <span className="text-xs font-mono font-bold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded">
                  {selectedSku}
                </span>
                <h3 className="text-lg font-bold text-slate-900 mt-1">
                  {skuRecommendation?.name ||
                    gatewaySkus.find((s) => s.sku === selectedSku)?.name ||
                    'SKU Flow Inspector'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSku(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Drawer Body */}
            <div className="p-5 overflow-y-auto flex-1 space-y-6">
              {loadingRecommendation && (
                <div className="flex items-center justify-center py-12 text-sm text-slate-500 gap-2">
                  <RefreshCw className="w-4 h-4 animate-spin text-indigo-600" />
                  Loading live SKU flows...
                </div>
              )}

              {recommendationError && (
                <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
                  {recommendationError}
                </div>
              )}

              {!loadingRecommendation && skuRecommendation && (
                <>
                  {/* Gateway Metric Pill */}
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
                    <div>
                      <span className="text-xs font-semibold text-slate-500 uppercase">
                        Gateway Score
                      </span>
                      <div className="text-2xl font-bold text-indigo-700">
                        {Number(skuRecommendation.gateway_score || 0).toFixed(3)}
                      </div>
                    </div>
                    <Info className="w-5 h-5 text-slate-400" />
                  </div>

                  {/* Top Bundle Pairings */}
                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3">
                      Top Bundle Pairings (Node Similarity)
                    </h4>
                    <div className="space-y-2.5">
                      {(skuRecommendation.top_bundles || []).length > 0 ? (
                        skuRecommendation.top_bundles.map((b) => (
                          <div
                            key={b.sku}
                            className="p-3 rounded-lg border border-slate-200 bg-white"
                          >
                            <div className="flex items-center justify-between text-sm font-semibold text-slate-900">
                              <span>{b.name}</span>
                              <span className="font-mono text-xs text-emerald-700">
                                {Math.round((b.similarity || 0) * 100)}%
                              </span>
                            </div>
                            <div className="text-xs font-mono text-slate-400 mb-2">{b.sku}</div>
                            <div className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden">
                              <div
                                className="bg-emerald-500 h-full rounded-full"
                                style={{ width: `${Math.min(100, (b.similarity || 0) * 100)}%` }}
                              />
                            </div>
                          </div>
                        ))
                      ) : (
                        <p className="text-xs text-slate-500">No bundle pairings found.</p>
                      )}
                    </div>
                  </div>

                  {/* Top Next-Order Follow-Up SKUs */}
                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3">
                      Top Next-Order Follow-Up SKUs
                    </h4>
                    <div className="space-y-2">
                      {(skuRecommendation.top_next_order_skus || []).length > 0 ? (
                        skuRecommendation.top_next_order_skus.map((nxt) => (
                          <div
                            key={nxt.sku}
                            className="flex items-center justify-between p-3 rounded-lg bg-slate-50 border border-slate-200 text-sm"
                          >
                            <div>
                              <div className="font-semibold text-slate-900">{nxt.name}</div>
                              <div className="text-xs font-mono text-slate-500">{nxt.sku}</div>
                            </div>
                            <span className="text-xs font-bold text-indigo-700 bg-indigo-50 px-2.5 py-1 rounded-full">
                              {nxt.repeat_transitions} transitions
                            </span>
                          </div>
                        ))
                      ) : (
                        <p className="text-xs text-slate-500">No sequential follow-ups recorded.</p>
                      )}
                    </div>
                  </div>

                  {/* Klaviyo Email Suggestion */}
                  <div className="p-4 rounded-xl bg-indigo-50 border border-indigo-200">
                    <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-indigo-800 mb-1.5">
                      <Mail className="w-4 h-4" />
                      Post-Purchase Klaviyo Email Timing
                    </div>
                    <p className="text-xs text-indigo-950 leading-relaxed">
                      Send an automated replenishment &amp; cross-sell flow{' '}
                      <strong>21 days after fulfillment</strong> of{' '}
                      <strong>{skuRecommendation.name}</strong>, featuring{' '}
                      <strong>
                        {skuRecommendation.top_next_order_skus?.[0]?.name ||
                          skuRecommendation.top_bundles?.[0]?.name ||
                          'a complementary routine SKU'}
                      </strong>{' '}
                      with a 10% loyalty incentive.
                    </p>
                  </div>
                </>
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}