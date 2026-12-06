
        /**
         * 重み付き最短経路問題 インタラクティブ・シミュレーター
         * グラフデータ管理、アルゴリズムのステップ生成、Canvas描画、UI制御を一括管理
         */

        // --- 状態管理 ---
        const state = {
            nodes: [],          // { id: 'A', x: 100, y: 100 }
            edges: [],          // { id: 'e1', source: 'A', target: 'B', weight: 4 }
            startNode: 'A',
            goalNode: 'F',
            algorithm: 'dijkstra', // 'dijkstra' | 'astar' | 'bellman'
            mode: 'move',       // 'move' | 'addNode' | 'addEdge' | 'delete'

            // インタラクション用
            draggingNode: null,
            hoveredNode: null,
            hoveredEdge: null,
            edgeSourceNode: null,
            mousePos: { x: 0, y: 0 },
            editingEdge: null,

            // シミュレーションステップ履歴
            steps: [],
            currentStepIndex: 0,
            isPlaying: false,
            playTimer: null,
            speed: 3,           // 1 (遅い) ~ 5 (速い)
            zoom: 1              // グラフ表示倍率
        };

        // 画面に変化があったときだけCanvasを再描画する。
        let graphRenderPending = false;
        function requestGraphRender() {
            if (graphRenderPending) return;
            graphRenderPending = true;
            requestAnimationFrame(() => {
                graphRenderPending = false;
                drawGraph();
            });
        }

        // --- DOM要素の取得 ---
        const canvas = document.getElementById('graphCanvas');
        const ctx = canvas.getContext('2d');
        const canvasWrapper = document.getElementById('canvasWrapper');

        const algoSelect = document.getElementById('algoSelect');
        const presetSelect = document.getElementById('presetSelect');
        const startNodeSelect = document.getElementById('startNodeSelect');
        const goalNodeSelect = document.getElementById('goalNodeSelect');

        const btnReset = document.getElementById('btnReset');
        const btnPrev = document.getElementById('btnPrev');
        const btnPlayPause = document.getElementById('btnPlayPause');
        const btnNext = document.getElementById('btnNext');
        const speedSlider = document.getElementById('speedSlider');
        const stepCounter = document.getElementById('stepCounter');

        const stepTitle = document.getElementById('stepTitle');
        const stepDescription = document.getElementById('stepDescription');
        const algoBadge = document.getElementById('algoBadge');
        const distanceTableBody = document.getElementById('distanceTableBody');
        const thHeuristic = document.getElementById('thHeuristic');
        const resultSummary = document.getElementById('resultSummary');
        const finalCost = document.getElementById('finalCost');
        const finalPathText = document.getElementById('finalPathText');

        const weightModal = document.getElementById('weightModal');
        const weightInput = document.getElementById('weightInput');
        const weightModalSubtitle = document.getElementById('weightModalSubtitle');

        // --- プリセットグラフ定義 (正規化座標 0.0 ~ 1.0 で定義しキャンバスサイズに合わせる) ---
        const PRESETS = {
            cities: {
                start: 'A',
                goal: 'F',
                nodes: [
                    { id: 'A', rx: 0.14, ry: 0.50 },
                    { id: 'B', rx: 0.36, ry: 0.22 },
                    { id: 'C', rx: 0.36, ry: 0.78 },
                    { id: 'D', rx: 0.64, ry: 0.22 },
                    { id: 'E', rx: 0.64, ry: 0.78 },
                    { id: 'F', rx: 0.86, ry: 0.50 }
                ],
                edges: [
                    { source: 'A', target: 'B', weight: 4 },
                    { source: 'A', target: 'C', weight: 2 },
                    { source: 'B', target: 'C', weight: 1 },
                    { source: 'B', target: 'D', weight: 5 },
                    { source: 'C', target: 'D', weight: 8 },
                    { source: 'C', target: 'E', weight: 10 },
                    { source: 'D', target: 'E', weight: 2 },
                    { source: 'D', target: 'F', weight: 6 },
                    { source: 'E', target: 'F', weight: 3 }
                ]
            },
            trap: {
                start: 'A', goal: 'E',
                nodes: [
                    { id: 'A', rx: 0.15, ry: 0.35 },
                    { id: 'B', rx: 0.50, ry: 0.20 },
                    { id: 'C', rx: 0.32, ry: 0.72 },
                    { id: 'D', rx: 0.68, ry: 0.72 },
                    { id: 'E', rx: 0.85, ry: 0.35 }
                ],
                edges: [
                    { source: 'A', target: 'B', weight: 10 },
                    { source: 'B', target: 'E', weight: 10 },
                    { source: 'A', target: 'C', weight: 2 },
                    { source: 'C', target: 'D', weight: 3 },
                    { source: 'D', target: 'E', weight: 2 },
                    { source: 'C', target: 'B', weight: 6 }
                ]
            },
            maze: {
                start: 'A', goal: 'I',
                nodes: [
                    { id: 'A', rx: 0.20, ry: 0.20 },
                    { id: 'B', rx: 0.50, ry: 0.20 },
                    { id: 'C', rx: 0.80, ry: 0.20 },
                    { id: 'D', rx: 0.20, ry: 0.50 },
                    { id: 'E', rx: 0.50, ry: 0.50 },
                    { id: 'F', rx: 0.80, ry: 0.50 },
                    { id: 'G', rx: 0.20, ry: 0.80 },
                    { id: 'H', rx: 0.50, ry: 0.80 },
                    { id: 'I', rx: 0.80, ry: 0.80 }
                ],
                edges: [
                    { source: 'A', target: 'B', weight: 3 },
                    { source: 'B', target: 'C', weight: 7 },
                    { source: 'A', target: 'D', weight: 2 },
                    { source: 'B', target: 'E', weight: 4 },
                    { source: 'C', target: 'F', weight: 2 },
                    { source: 'D', target: 'E', weight: 1 },
                    { source: 'E', target: 'F', weight: 6 },
                    { source: 'D', target: 'G', weight: 8 },
                    { source: 'E', target: 'H', weight: 2 },
                    { source: 'F', target: 'I', weight: 3 },
                    { source: 'G', target: 'H', weight: 2 },
                    { source: 'H', target: 'I', weight: 4 }
                ]
            },
            branching: {
                start: 'S', goal: 'G',
                nodes: [
                    { id: 'S', rx: 0.12, ry: 0.50 },
                    { id: 'A', rx: 0.32, ry: 0.18 },
                    { id: 'B', rx: 0.35, ry: 0.50 },
                    { id: 'C', rx: 0.32, ry: 0.82 },
                    { id: 'D', rx: 0.62, ry: 0.25 },
                    { id: 'E', rx: 0.62, ry: 0.75 },
                    { id: 'G', rx: 0.88, ry: 0.50 }
                ],
                edges: [
                    { source: 'S', target: 'A', weight: 3 },
                    { source: 'S', target: 'B', weight: 5 },
                    { source: 'S', target: 'C', weight: 2 },
                    { source: 'A', target: 'D', weight: 4 },
                    { source: 'B', target: 'A', weight: 1 },
                    { source: 'B', target: 'D', weight: 3 },
                    { source: 'B', target: 'E', weight: 4 },
                    { source: 'C', target: 'B', weight: 2 },
                    { source: 'C', target: 'E', weight: 6 },
                    { source: 'D', target: 'G', weight: 3 },
                    { source: 'E', target: 'D', weight: 1 },
                    { source: 'E', target: 'G', weight: 4 }
                ]
            }
        };
        // --- 初期化 ---
        function init() {
            resizeCanvas();
            loadPreset('cities');
            setupEventListeners();
            requestGraphRender();
        }

        // キャンバスのリサイズ処理（高DPIディスプレイ対応）
        function resizeCanvas() {
            const rect = canvasWrapper.getBoundingClientRect();
            const dpr = window.devicePixelRatio || 1;
            const prevW = canvas.width / dpr || rect.width;
            const prevH = canvas.height / dpr || rect.height;

            canvas.width = rect.width * dpr;
            canvas.height = rect.height * dpr;
            ctx.scale(dpr, dpr);

            // 既存ノードの座標を比率で調整
            if (state.nodes.length > 0 && prevW > 0 && prevH > 0) {
                state.nodes.forEach(n => {
                    n.x = Math.max(30, Math.min(rect.width - 30, (n.x / prevW) * rect.width));
                    n.y = Math.max(30, Math.min(rect.height - 30, (n.y / prevH) * rect.height));
                });
                // A*などの座標依存計算を再生成
                if (state.algorithm === 'astar') {
                    generateSteps();
                }
            }
            requestGraphRender();
        }

        // プリセットの読み込み
        function loadPreset(presetKey) {
            stopPlayback();
            const preset = PRESETS[presetKey];
            const rect = canvasWrapper.getBoundingClientRect();
            const w = rect.width || 600;
            const h = rect.height || 420;

            state.nodes = preset.nodes.map(n => ({
                id: n.id,
                x: n.rx * w,
                y: n.ry * h
            }));

            // 上下対称の位置にある辺を特定し、対応する2辺には異なる重みを割り当てる
            const mirrorNode = {};
            preset.nodes.forEach(node => {
                const mirrored = preset.nodes.find(other =>
                    Math.abs(other.rx - node.rx) < 0.001 &&
                    Math.abs(other.ry - (1 - node.ry)) < 0.001
                );
                if (mirrored) mirrorNode[node.id] = mirrored.id;
            });

            const edgeKey = (a, b) => [a, b].sort().join('|');
            const edgeIndexByKey = new Map();
            preset.edges.forEach((edge, idx) => {
                edgeIndexByKey.set(edgeKey(edge.source, edge.target), idx);
            });

            const randomWeights = new Array(preset.edges.length);
            preset.edges.forEach((edge, idx) => {
                if (randomWeights[idx] !== undefined) return;

                const mirroredSource = mirrorNode[edge.source];
                const mirroredTarget = mirrorNode[edge.target];
                const mirrorIdx = mirroredSource && mirroredTarget
                    ? edgeIndexByKey.get(edgeKey(mirroredSource, mirroredTarget))
                    : undefined;

                const weight = Math.floor(Math.random() * 3) + 1;
                randomWeights[idx] = weight;

                // 自分自身が対称軸上にある辺は除き、対になる辺は必ず別の数値にする
                if (mirrorIdx !== undefined && mirrorIdx !== idx &&
                    randomWeights[mirrorIdx] === undefined) {
                    const alternatives = [1, 2, 3].filter(value => value !== weight);
                    randomWeights[mirrorIdx] = alternatives[Math.floor(Math.random() * alternatives.length)];
                }
            });

            state.edges = preset.edges.map((e, idx) => ({
                id: 'e_' + idx + '_' + Date.now(),
                source: e.source,
                target: e.target,
                weight: randomWeights[idx] ?? (Math.floor(Math.random() * 3) + 1)
            }));

            state.startNode = preset.start;
            state.goalNode = preset.goal;

            updateNodeSelectors();
            generateSteps();
        }

        // 始点・終点セレクトボックスの更新
        function updateNodeSelectors() {
            const ids = state.nodes.map(n => n.id);

            if (!ids.includes(state.startNode) && ids.length > 0) state.startNode = ids[0];
            if (!ids.includes(state.goalNode) && ids.length > 0) state.goalNode = ids[ids.length - 1];

            startNodeSelect.innerHTML = ids.map(id => 
                `<option value="${id}" ${id === state.startNode ? 'selected' : ''}>${id}</option>`
            ).join('');

            goalNodeSelect.innerHTML = ids.map(id => 
                `<option value="${id}" ${id === state.goalNode ? 'selected' : ''}>${id}</option>`
            ).join('');
        }

        // 次の新しい頂点名（A, B, C... Z, A1...）を生成
        function getNextNodeId() {
            const existing = new Set(state.nodes.map(n => n.id));
            const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
            for (let i = 0; i < chars.length; i++) {
                if (!existing.has(chars[i])) return chars[i];
            }
            let num = 1;
            while (existing.has('N' + num)) num++;
            return 'N' + num;
        }

        // ==========================================
        // 最短経路アルゴリズムとステップ履歴の生成
        // ==========================================
        
        
// ==========================================
// 最短経路アルゴリズムとステップ履歴の生成
// ==========================================

// ステップの共通データを作成
function createStep(data) {
    return {
        title: data.title || '',
        description: data.description || '',
        dist: { ...data.dist },
        prev: { ...data.prev },
        visited: new Set(data.visited || []),
        currentNode: data.currentNode ?? null,
        activeEdge: data.activeEdge ?? null,
        updatedNode: data.updatedNode ?? null,
        shortestPathEdges: [...(data.shortestPathEdges || [])],
        shortestPathNodes: [...(data.shortestPathNodes || [])],
        fScore: data.fScore ? { ...data.fScore } : null,
        isFinished: data.isFinished || false,
        unreachable: data.unreachable || false
    };
}

// 現在のグラフから隣接リストを作成
function getAdjacencyList() {
    const adj = {};

    state.nodes.forEach(node => {
        adj[node.id] = [];
    });

    state.edges.forEach(edge => {
        if (!adj[edge.source] || !adj[edge.target]) return;

        // このシミュレーターでは辺を双方向として扱う
        adj[edge.source].push({
            node: edge.target,
            edgeId: edge.id,
            weight: Number(edge.weight)
        });

        adj[edge.target].push({
            node: edge.source,
            edgeId: edge.id,
            weight: Number(edge.weight)
        });
    });

    return adj;
}

// 最短経路を復元
function reconstructPath(goal, prev) {
    const nodes = [];
    const edges = [];

    let current = goal;
    const visited = new Set();

    while (current !== null && current !== undefined) {
        if (visited.has(current)) break;
        visited.add(current);

        nodes.unshift(current);

        const previous = prev[current];

        if (!previous) break;

        const edge = state.edges.find(e =>
            (e.source === previous && e.target === current) ||
            (e.source === current && e.target === previous)
        );

        if (edge) {
            edges.unshift(edge.id);
        }

        current = previous;
    }

    if (nodes.length === 0 || nodes[0] !== state.startNode) {
        return {
            nodes: [],
            edges: []
        };
    }

    return {
        nodes,
        edges
    };
}

// アルゴリズムに応じてステップを生成
function generateSteps() {
    stopPlayback();

    state.currentStepIndex = 0;
    state.steps = [];

    thHeuristic.classList.toggle(
        'hidden',
        state.algorithm !== 'astar'
    );

    const badges = {
        dijkstra: 'Dijkstra',
        astar: 'A*',
        bellman: 'Bellman-Ford'
    };

    algoBadge.textContent = badges[state.algorithm] || 'Algorithm';

    if (state.nodes.length === 0) {
        updateUIForStep();
        return;
    }

    if (
        !state.nodes.some(n => n.id === state.startNode) ||
        !state.nodes.some(n => n.id === state.goalNode)
    ) {
        updateUIForStep();
        return;
    }

    if (state.algorithm === 'dijkstra') {
        buildDijkstraSteps();
    } else if (state.algorithm === 'astar') {
        buildAStarSteps();
    } else if (state.algorithm === 'bellman') {
        buildBellmanFordSteps();
    }

    updateUIForStep();
}

// ==========================================
// ダイクストラ法
// ==========================================

function buildDijkstraSteps() {
    const adj = getAdjacencyList();

    const dist = {};
    const prev = {};
    const visited = new Set();

    state.nodes.forEach(node => {
        dist[node.id] = Infinity;
        prev[node.id] = null;
    });

    dist[state.startNode] = 0;

    const steps = [];

    steps.push(createStep({
        title: '探索開始',
        description: `始点 ${state.startNode} の距離を 0 に設定し、ほかの頂点の距離を無限大に初期化しました。`,
        dist,
        prev,
        visited
    }));

    while (visited.size < state.nodes.length) {
        let current = null;
        let minDist = Infinity;

        // 未訪問の頂点から距離が最小のものを選ぶ
        state.nodes.forEach(node => {
            if (!visited.has(node.id) && dist[node.id] < minDist) {
                minDist = dist[node.id];
                current = node.id;
            }
        });

        // 到達可能な未訪問頂点がない場合
        if (current === null) break;

        visited.add(current);

        steps.push(createStep({
            title: `頂点 ${current} を確定`,
            description: `未訪問の頂点のうち、始点からの距離が最小の ${current}（距離 ${dist[current]}）を確定しました。`,
            dist,
            prev,
            visited,
            currentNode: current
        }));

        // ゴールに到達した場合
        if (current === state.goalNode) break;

        // 隣接する頂点の距離を更新
        for (const neighbor of adj[current]) {
            const next = neighbor.node;
            const edgeId = neighbor.edgeId;
            const newDist = dist[current] + neighbor.weight;

            if (visited.has(next)) continue;

            const isUpdated = newDist < dist[next];

            if (isUpdated) {
                dist[next] = newDist;
                prev[next] = current;
            }

            steps.push(createStep({
                title: isUpdated ? `頂点 ${next} の距離を更新` : `頂点 ${next} を確認`,
                description: isUpdated
                    ? `${current} から ${next} へ進むと距離は ${newDist} になります。これまでの距離より短いため、距離と直前の頂点を更新しました。`
                    : `${current} から ${next} への距離は ${newDist} です。現在の距離 ${dist[next]} より短くないため、更新しません。`,
                dist,
                prev,
                visited,
                currentNode: current,
                activeEdge: edgeId,
                updatedNode: isUpdated ? next : null
            }));
        }
    }

    const path = reconstructPath(state.goalNode, prev);
    const unreachable = dist[state.goalNode] === Infinity;

    steps.push(createStep({
        title: unreachable ? '経路が見つかりませんでした' : '探索完了',
        description: unreachable
            ? `始点 ${state.startNode} から終点 ${state.goalNode} まで到達できる経路はありませんでした。`
            : `最短経路が確定しました。経路は ${path.nodes.join(' → ')}、最短コストは ${dist[state.goalNode]} です。`,
        dist,
        prev,
        visited,
        currentNode: state.goalNode,
        shortestPathEdges: path.edges,
        shortestPathNodes: path.nodes,
        isFinished: true,
        unreachable
    }));

    state.steps = steps;
}

// ==========================================
// A* アルゴリズム
// ==========================================

function buildAStarSteps() {
    const adj = getAdjacencyList();

    const gScore = {};
    const fScore = {};
    const prev = {};
    const openSet = new Set();
    const closedSet = new Set();

    const goal = state.nodes.find(n => n.id === state.goalNode);
    const nodeById = new Map(state.nodes.map(node => [node.id, node]));

    // 辺の重みと画面上の距離の単位をそろえ、過大評価しない係数を求める。
    // すべての辺で weight >= coefficient * geometricDistance となる最小係数を使えば、
    // 三角不等式により、直線距離を使ったヒューリスティックは許容的かつ一貫的になる。
    let minCostPerPixel = Infinity;

    for (const edge of state.edges) {
        const from = nodeById.get(edge.source);
        const to = nodeById.get(edge.target);
        const weight = Number(edge.weight);

        if (!from || !to || !Number.isFinite(weight) || weight < 0) {
            minCostPerPixel = 0;
            break;
        }

        const geometricDistance = Math.hypot(to.x - from.x, to.y - from.y);
        if (geometricDistance > 0) {
            minCostPerPixel = Math.min(minCostPerPixel, weight / geometricDistance);
        }
    }

    if (!Number.isFinite(minCostPerPixel) || minCostPerPixel < 0) {
        minCostPerPixel = 0;
    }

    function heuristic(nodeId) {
        const node = nodeById.get(nodeId);

        if (!node || !goal) return 0;

        return Math.hypot(
            node.x - goal.x,
            node.y - goal.y
        ) * minCostPerPixel;
    }

    state.nodes.forEach(node => {
        gScore[node.id] = Infinity;
        fScore[node.id] = Infinity;
        prev[node.id] = null;
    });

    gScore[state.startNode] = 0;
    fScore[state.startNode] = heuristic(state.startNode);

    openSet.add(state.startNode);

    const steps = [];

    steps.push(createStep({
        title: 'A* 探索開始',
        description: `始点 ${state.startNode} の g 値を 0 に設定しました。ゴールまでの推定距離 h を加えた f 値を使って探索します。`,
        dist: gScore,
        prev,
        visited: closedSet,
        fScore
    }));

    while (openSet.size > 0) {
        let current = null;
        let minF = Infinity;

        // f 値が最小の頂点を選択
        for (const nodeId of openSet) {
            if (fScore[nodeId] < minF) {
                minF = fScore[nodeId];
                current = nodeId;
            }
        }

        if (current === null) break;

        openSet.delete(current);
        closedSet.add(current);

        steps.push(createStep({
            title: `頂点 ${current} を探索`,
            description: `f = g + h が最小の頂点 ${current} を選びました。g は ${gScore[current]}、f は ${fScore[current]} です。`,
            dist: gScore,
            prev,
            visited: closedSet,
            currentNode: current,
            fScore
        }));

        // ゴールに到達した場合
        if (current === state.goalNode) break;

        for (const neighbor of adj[current]) {
            const next = neighbor.node;
            const edgeId = neighbor.edgeId;

            if (closedSet.has(next)) continue;

            const tentativeG =
                gScore[current] + neighbor.weight;

            const isUpdated = tentativeG < gScore[next];

            if (isUpdated) {
                prev[next] = current;
                gScore[next] = tentativeG;
                fScore[next] = tentativeG + heuristic(next);
                openSet.add(next);
            }

            steps.push(createStep({
                title: isUpdated
                    ? `頂点 ${next} の評価値を更新`
                    : `頂点 ${next} を確認`,
                description: isUpdated
                    ? `${current} 経由で ${next} に進むと g = ${tentativeG} になります。推定距離 h を加えて f = ${fScore[next]} に更新しました。`
                    : `${current} 経由の g 値は ${tentativeG} です。現在の g 値 ${gScore[next]} より小さくないため、更新しません。`,
                dist: gScore,
                prev,
                visited: closedSet,
                currentNode: current,
                activeEdge: edgeId,
                updatedNode: isUpdated ? next : null,
                fScore
            }));
        }
    }

    const path = reconstructPath(state.goalNode, prev);
    const unreachable = gScore[state.goalNode] === Infinity;

    steps.push(createStep({
        title: unreachable ? '経路が見つかりませんでした' : 'A* 探索完了',
        description: unreachable
            ? `始点 ${state.startNode} から終点 ${state.goalNode} まで到達できる経路はありませんでした。`
            : `A* による探索が完了しました。経路は ${path.nodes.join(' → ')}、最短コストは ${gScore[state.goalNode]} です。`,
        dist: gScore,
        prev,
        visited: closedSet,
        currentNode: state.goalNode,
        shortestPathEdges: path.edges,
        shortestPathNodes: path.nodes,
        fScore,
        isFinished: true,
        unreachable
    }));

    state.steps = steps;
}

// ==========================================
// ベルマン・フォード法
// ==========================================

function buildBellmanFordSteps() {
    const dist = {};
    const prev = {};
    const visited = new Set();

    state.nodes.forEach(node => {
        dist[node.id] = Infinity;
        prev[node.id] = null;
    });

    dist[state.startNode] = 0;

    const steps = [];

    steps.push(createStep({
        title: '探索開始',
        description: `始点 ${state.startNode} の距離を 0 に設定し、ほかの頂点の距離を無限大に初期化しました。`,
        dist,
        prev,
        visited
    }));

    // 無向辺を両方向の有向辺として扱う
    const directedEdges = [];

    state.edges.forEach(edge => {
        directedEdges.push({
            from: edge.source,
            to: edge.target,
            weight: Number(edge.weight),
            edgeId: edge.id
        });

        directedEdges.push({
            from: edge.target,
            to: edge.source,
            weight: Number(edge.weight),
            edgeId: edge.id
        });
    });

    // 頂点数 - 1 回の緩和処理
    for (let i = 0; i < state.nodes.length - 1; i++) {
        let changed = false;

        steps.push(createStep({
            title: `${i + 1} 回目の緩和`,
            description: `すべての辺を確認し、より短い経路が見つかれば距離を更新します。`,
            dist,
            prev,
            visited
        }));

        for (const edge of directedEdges) {
            const from = edge.from;
            const to = edge.to;

            if (dist[from] === Infinity) continue;

            const newDist = dist[from] + edge.weight;
            const isUpdated = newDist < dist[to];

            if (isUpdated) {
                dist[to] = newDist;
                prev[to] = from;
                changed = true;
            }

            steps.push(createStep({
                title: isUpdated
                    ? `頂点 ${to} の距離を更新`
                    : `辺 ${from} → ${to} を確認`,
                description: isUpdated
                    ? `${from} から ${to} への経路の距離は ${newDist} です。現在の距離より短いため更新しました。`
                    : `${from} から ${to} への経路の距離は ${newDist} です。現在の距離 ${dist[to]} より短くないため更新しません。`,
                dist,
                prev,
                visited,
                currentNode: from,
                activeEdge: edge.edgeId,
                updatedNode: isUpdated ? to : null
            }));
        }

        // すべての距離が更新されなかった場合は終了
        if (!changed) {
            steps.push(createStep({
                title: '更新終了',
                description: `この回では距離が更新されませんでした。これ以上短い経路は見つからないため、探索を終了します。`,
                dist,
                prev,
                visited
            }));

            break;
        }
    }

    // 負閉路の検出
    let hasNegativeCycle = false;

    for (const edge of directedEdges) {
        if (
            dist[edge.from] !== Infinity &&
            dist[edge.from] + edge.weight < dist[edge.to]
        ) {
            hasNegativeCycle = true;
            break;
        }
    }

    if (hasNegativeCycle) {
        steps.push(createStep({
            title: '負閉路を検出',
            description: 'さらに距離を短縮できる辺が存在します。始点から到達可能な負閉路があるため、最短距離を確定できません。',
            dist,
            prev,
            visited,
            isFinished: true,
            unreachable: true
        }));

        state.steps = steps;
        return;
    }

    const path = reconstructPath(state.goalNode, prev);
    const unreachable = dist[state.goalNode] === Infinity;

    steps.push(createStep({
        title: unreachable ? '経路が見つかりませんでした' : '探索完了',
        description: unreachable
            ? `始点 ${state.startNode} から終点 ${state.goalNode} まで到達できる経路はありませんでした。`
            : `ベルマン・フォード法による探索が完了しました。経路は ${path.nodes.join(' → ')}、最短コストは ${dist[state.goalNode]} です。`,
        dist,
        prev,
        visited,
        currentNode: state.goalNode,
        shortestPathEdges: path.edges,
        shortestPathNodes: path.nodes,
        isFinished: true,
        unreachable
    }));

    state.steps = steps;
}

        
        function updateUIForStep() {
            requestGraphRender();
            const total = state.steps.length;
            const idx = state.currentStepIndex;
            stepCounter.textContent = `${total > 0 ? idx + 1 : 0} / ${total}`;

            btnPrev.disabled = idx <= 0;
            btnNext.disabled = total === 0 || idx >= total - 1;

            if (total === 0) {
                distanceTableBody.innerHTML = '';
                resultSummary.classList.add('hidden');
                finalCost.textContent = '-';
                finalPathText.textContent = '経路: -';
                stepTitle.textContent = '準備完了';
                stepDescription.textContent = 'グラフが空です。頂点を追加するか、プリセットを読み込んでください。';
                return;
            }

            const step = state.steps[idx];
            stepTitle.textContent = step.title;
            stepDescription.textContent = step.description;

            // 結果サマリーバナー
            if (step.isFinished && !step.unreachable) {
                resultSummary.classList.remove('hidden');
                finalCost.textContent = step.dist[state.goalNode];
                finalPathText.textContent = `最短経路: ${step.shortestPathNodes.join(' → ')}`;
            } else {
                resultSummary.classList.add('hidden');
            }

            // テーブル描画
            distanceTableBody.innerHTML = state.nodes.map(node => {
                const id = node.id;
                const d = step.dist[id];
                const distText = d === Infinity ? '∞' : d;
                const prevText = step.prev[id] ? step.prev[id] : '-';
                const isUpdated = step.updatedNode === id;
                const isVisited = step.visited.has(id);
                const isCurrent = step.currentNode === id;
                const isPathNode = step.shortestPathNodes.includes(id);

                let statusBadge = `<span class="px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-600">未訪問</span>`;
                if (isPathNode && step.isFinished) {
                    statusBadge = `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-indigo-100 text-indigo-700">最短経路</span>`;
                } else if (isCurrent) {
                    statusBadge = `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800">注目中</span>`;
                } else if (isVisited) {
                    statusBadge = `<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-sky-100 text-sky-700">確定済</span>`;
                }

                let nodeIcon = `<span class="inline-flex items-center justify-center w-6 h-6 rounded-full text-xs font-bold bg-slate-200 text-slate-700">${id}</span>`;
                if (id === state.startNode) {
                    nodeIcon = `<span class="inline-flex items-center justify-center w-6 h-6 rounded-full text-xs font-bold bg-emerald-500 text-white">${id}</span>`;
                } else if (id === state.goalNode) {
                    nodeIcon = `<span class="inline-flex items-center justify-center w-6 h-6 rounded-full text-xs font-bold bg-rose-500 text-white">${id}</span>`;
                }

                let fCol = '';
                if (state.algorithm === 'astar') {
                    const f = step.fScore ? step.fScore[id] : Infinity;
                    fCol = `<td class="py-2 px-3 text-right font-mono text-xs text-slate-600">${f === Infinity ? '∞' : f}</td>`;
                }

                return `
                    <tr class="${isUpdated ? 'row-updated bg-amber-50/70' : 'hover:bg-slate-50'} transition-colors">
                        <td class="py-2 px-3 font-bold flex items-center gap-2">${nodeIcon}</td>
                        <td class="py-2 px-3">${statusBadge}</td>
                        <td class="py-2 px-3 text-right font-mono font-bold ${d === Infinity ? 'text-slate-400' : 'text-slate-800'}">${distText}</td>
                        ${fCol}
                        <td class="py-2 px-3 text-center font-semibold text-slate-600">${prevText}</td>
                    </tr>
                `;
            }).join('');
        }

        // 再生制御
        function togglePlayback() {
            if (state.isPlaying) {
                stopPlayback();
            } else {
                if (state.steps.length === 0) return;
                if (state.currentStepIndex >= state.steps.length - 1) {
                    state.currentStepIndex = 0;
                    updateUIForStep();
                }
                startPlayback();
            }
        }

        function startPlayback() {
            if (state.steps.length === 0 || state.isPlaying) return;

            state.isPlaying = true;
            document.getElementById('playIcon').setAttribute('data-lucide', 'pause');
            lucide.createIcons();
            document.getElementById('playText').textContent = '一時停止';
            btnPlayPause.classList.replace('bg-indigo-600', 'bg-amber-600');
            btnPlayPause.classList.replace('hover:bg-indigo-700', 'hover:bg-amber-700');

            const intervals = [1800, 1300, 900, 550, 280];
            const delay = intervals[state.speed - 1] || 900;

            state.playTimer = setInterval(() => {
                if (state.currentStepIndex < state.steps.length - 1) {
                    state.currentStepIndex++;
                    updateUIForStep();
                } else {
                    stopPlayback();
                }
            }, delay);
        }

        function stopPlayback() {
            state.isPlaying = false;
            clearInterval(state.playTimer);
            state.playTimer = null;
            document.getElementById('playIcon').setAttribute('data-lucide', 'play');
            lucide.createIcons();
            document.getElementById('playText').textContent = '再生';
            btnPlayPause.classList.replace('bg-amber-600', 'bg-indigo-600');
            btnPlayPause.classList.replace('hover:bg-amber-700', 'hover:bg-indigo-700');
        }

        // ==========================================
        // Canvas 描画
        // ==========================================
        function drawGraph() {
            const rect = canvasWrapper.getBoundingClientRect();
            const w = rect.width;
            const h = rect.height;
            const theme = getComputedStyle(document.body);
            const isLight = document.body.classList.contains('light-mode');
            const themeColor = (name, fallback) => theme.getPropertyValue(name).trim() || fallback;
            const isTouchLayout = window.matchMedia('(pointer: coarse)').matches || window.innerWidth <= 1100;
            const canvasScale = isTouchLayout ? 1.5 : 1;

            ctx.clearRect(0, 0, w, h);
            ctx.save();
            ctx.translate(w / 2, h / 2);
            ctx.scale(state.zoom, state.zoom);
            ctx.translate(-w / 2, -h / 2);

            // 背景の薄いグリッド描画
            ctx.strokeStyle = isLight ? 'rgba(123, 126, 135, 0.16)' : 'rgba(205, 209, 196, 0.16)';
            ctx.lineWidth = 1;
            const gridSize = 30;
            for (let x = 0; x < w; x += gridSize) {
                ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
            }
            for (let y = 0; y < h; y += gridSize) {
                ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
            }

            const currentStep = state.steps[state.currentStepIndex] || {
                dist: {}, prev: {}, visited: new Set(), currentNode: null, activeEdge: null, shortestPathEdges: [], shortestPathNodes: []
            };

            // 辺追加モード中の仮ライン描画
            if (state.mode === 'addEdge' && state.edgeSourceNode) {
                ctx.save();
                ctx.beginPath();
                ctx.moveTo(state.edgeSourceNode.x, state.edgeSourceNode.y);
                ctx.lineTo(state.mousePos.x, state.mousePos.y);
                ctx.strokeStyle = '#5C80BC';
                ctx.lineWidth = 3;
                ctx.setLineDash([6, 6]);
                ctx.stroke();
                ctx.restore();
            }

            // 1. 辺（エッジ）の描画
            state.edges.forEach(edge => {
                const n1 = state.nodes.find(n => n.id === edge.source);
                const n2 = state.nodes.find(n => n.id === edge.target);
                if (!n1 || !n2) return;

                const isShortest = currentStep.shortestPathEdges.includes(edge.id);
                const isActive = currentStep.activeEdge === edge.id;
                const isHovered = state.hoveredEdge && state.hoveredEdge.id === edge.id;
                ctx.save();
                ctx.beginPath();
                ctx.moveTo(n1.x, n1.y);
                ctx.lineTo(n2.x, n2.y);

                if (isShortest) {
                    ctx.strokeStyle = '#E8C547'; // shortest path
                    ctx.lineWidth = 6;
                } else if (isActive) {
                    ctx.strokeStyle = '#5C80BC'; // active edge
                    ctx.lineWidth = 5;
                } else if (isHovered) {
                    ctx.strokeStyle = state.mode === 'delete' ? '#C87979' : '#E8C547';
                    ctx.lineWidth = 4;
                } else {
                    ctx.strokeStyle = isLight ? themeColor('--c-muted', '#7B7E87') : 'rgba(205, 209, 196, 0.72)'; // neutral edge
                    ctx.lineWidth = 2.5;
                }
                ctx.stroke();
                ctx.restore();

                // 重みラベル（バッジ）の描画
                const midX = (n1.x + n2.x) / 2;
                const midY = (n1.y + n2.y) / 2;

                ctx.save();
                ctx.beginPath();
                ctx.arc(midX, midY, 14 * canvasScale, 0, Math.PI * 2);
                ctx.fillStyle = isShortest ? '#E8C547' : (isActive ? '#5C80BC' : (isLight ? '#FFFFFF' : '#CDD1C4'));
                ctx.fill();
                ctx.lineWidth = isShortest || isActive ? 2 : 1.5;
                ctx.strokeStyle = isShortest ? '#C5A52F' : (isActive ? '#7898C8' : (isHovered ? '#E8C547' : '#30323D'));
                ctx.stroke();

                ctx.fillStyle = isShortest ? '#30323D' : '#30323D';
                ctx.font = `bold ${12 * canvasScale}px Inter, sans-serif`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(edge.weight, midX, midY);
                ctx.restore();
            });

            // 2. 頂点（ノード）の描画
            const NODE_RADIUS = 22 * canvasScale;
            state.nodes.forEach(node => {
                const isStart = node.id === state.startNode;
                const isGoal = node.id === state.goalNode;
                const isCurrent = currentStep.currentNode === node.id;
                const isVisited = currentStep.visited.has(node.id);
                const isShortestNode = currentStep.shortestPathNodes.includes(node.id);
                const isHovered = state.hoveredNode && state.hoveredNode.id === node.id;
                const isEdgeSource = state.edgeSourceNode && state.edgeSourceNode.id === node.id;

                ctx.save();

                // 外側の光彩・リング（注目中やホバー時）
                if (isCurrent || isEdgeSource || (isShortestNode && currentStep.isFinished)) {
                    ctx.beginPath();
                    ctx.arc(node.x, node.y, NODE_RADIUS + 6, 0, Math.PI * 2);
                    ctx.fillStyle = isCurrent ? 'rgba(232, 197, 71, 0.22)' : (isLight ? 'rgba(92, 128, 188, 0.16)' : 'rgba(92, 128, 188, 0.22)');
                    ctx.fill();
                }

                // ノード本体
                ctx.beginPath();
                ctx.arc(node.x, node.y, NODE_RADIUS, 0, Math.PI * 2);

                let fill = isLight ? '#FFFFFF' : '#CDD1C4';
                let stroke = '#30323D';
                let textColor = '#30323D';

                if (isStart) {
                    fill = '#579B7C'; // start
                    stroke = '#386D56';
                    textColor = '#ffffff';
                } else if (isGoal) {
                    fill = isLight ? '#D96C5F' : '#C87979'; // goal
                    stroke = isLight ? '#A94F43' : '#914E4E';
                    textColor = '#ffffff';
                } else if (isCurrent) {
                    fill = '#E8C547'; // current
                    stroke = '#B18F24';
                    textColor = '#1e293b';
                } else if (isVisited) {
                    fill = '#5C80BC'; // visited
                    stroke = '#3E5F91';
                    textColor = '#ffffff';
                }

                if (isHovered && state.mode === 'delete') {
                    stroke = isLight ? '#D96C5F' : '#C87979';
                }

                ctx.fillStyle = fill;
                ctx.fill();
                ctx.lineWidth = (isShortestNode && currentStep.isFinished) ? 4 : 2.5;
                ctx.strokeStyle = (isShortestNode && currentStep.isFinished && !isStart && !isGoal) ? '#E8C547' : stroke;
                ctx.stroke();

                // 頂点名（ID）
                ctx.fillStyle = textColor;
                ctx.font = `bold ${15 * canvasScale}px Inter, sans-serif`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(node.id, node.x, node.y);

                // 頂点の上部に現在の暫定最短距離バッジを表示
                const distVal = currentStep.dist[node.id];
                if (distVal !== undefined) {
                    const label = distVal === Infinity ? '∞' : distVal;
                    const badgeY = node.y - NODE_RADIUS - 11 * canvasScale;

                    ctx.font = `bold ${11 * canvasScale}px Inter, sans-serif`;
                    const textW = ctx.measureText(label).width;
                    const boxW = Math.max(22 * canvasScale, textW + 10 * canvasScale);

                    ctx.fillStyle = isLight
                        ? (distVal === Infinity ? '#E8E9E3' : '#FFFFFF')
                        : (distVal === Infinity ? 'rgba(205, 209, 196, 0.88)' : '#30323D');
                    ctx.beginPath();
                    ctx.roundRect(node.x - boxW / 2, badgeY - 9 * canvasScale, boxW, 18 * canvasScale, 6 * canvasScale);
                    ctx.fill();

                    ctx.fillStyle = isLight || distVal === Infinity ? '#30323D' : '#CDD1C4';
                    ctx.fillText(label, node.x, badgeY);
                }

                ctx.restore();
            });
            ctx.restore();
        }

        // ==========================================
        // マウス・タッチ インタラクション処理
        // ==========================================
        function getPointerPos(e) {
            const rect = canvas.getBoundingClientRect();
            const clientX = e.touches ? e.touches[0].clientX : e.clientX;
            const clientY = e.touches ? e.touches[0].clientY : e.clientY;
            const screenX = clientX - rect.left;
            const screenY = clientY - rect.top;
            const zoom = state.zoom || 1;
            return {
                x: (screenX - rect.width / 2) / zoom + rect.width / 2,
                y: (screenY - rect.height / 2) / zoom + rect.height / 2
            };
        }

        function findNodeAt(pos) {
            const HIT_RADIUS = 25;
            for (let i = state.nodes.length - 1; i >= 0; i--) {
                const n = state.nodes[i];
                if (Math.hypot(n.x - pos.x, n.y - pos.y) <= HIT_RADIUS) {
                    return n;
                }
            }
            return null;
        }

        function findEdgeAt(pos) {
            for (const edge of state.edges) {
                const n1 = state.nodes.find(n => n.id === edge.source);
                const n2 = state.nodes.find(n => n.id === edge.target);
                if (!n1 || !n2) continue;

                // 中央の重みバッジ付近の判定
                const midX = (n1.x + n2.x) / 2;
                const midY = (n1.y + n2.y) / 2;
                if (Math.hypot(midX - pos.x, midY - pos.y) <= 18) {
                    return edge;
                }

                // 線分との距離判定
                const l2 = Math.pow(n1.x - n2.x, 2) + Math.pow(n1.y - n2.y, 2);
                if (l2 === 0) continue;
                let t = ((pos.x - n1.x) * (n2.x - n1.x) + (pos.y - n1.y) * (n2.y - n1.y)) / l2;
                t = Math.max(0, Math.min(1, t));
                const projX = n1.x + t * (n2.x - n1.x);
                const projY = n1.y + t * (n2.y - n1.y);
                if (Math.hypot(pos.x - projX, pos.y - projY) <= 8) {
                    return edge;
                }
            }
            return null;
        }

        function handlePointerDown(e) {
            const pos = getPointerPos(e);
            state.mousePos = pos;
            const hitNode = findNodeAt(pos);
            const hitEdge = !hitNode ? findEdgeAt(pos) : null;

            if (state.mode === 'move') {
                if (hitNode) {
                    state.draggingNode = hitNode;
                    canvas.style.cursor = 'grabbing';
                } else if (hitEdge) {
                    openWeightModal(hitEdge);
                }
            } else if (state.mode === 'addNode') {
                if (!hitNode) {
                    const newId = getNextNodeId();
                    state.nodes.push({ id: newId, x: pos.x, y: pos.y });
                    updateNodeSelectors();
                    generateSteps();
                }
            } else if (state.mode === 'addEdge') {
                if (hitNode) {
                    if (!state.edgeSourceNode) {
                        state.edgeSourceNode = hitNode;
                    } else if (state.edgeSourceNode.id !== hitNode.id) {
                        // 重複辺チェック
                        const exists = state.edges.some(ed =>
                            (ed.source === state.edgeSourceNode.id && ed.target === hitNode.id) ||
                            (ed.source === hitNode.id && ed.target === state.edgeSourceNode.id)
                        );
                        if (!exists) {
                            const newEdge = {
                                id: 'e_' + Date.now(),
                                source: state.edgeSourceNode.id,
                                target: hitNode.id,
                                weight: Math.floor(Math.random() * 8) + 2
                            };
                            state.edges.push(newEdge);
                            generateSteps();
                            openWeightModal(newEdge);
                        }
                        state.edgeSourceNode = null;
                    } else {
                        state.edgeSourceNode = null;
                    }
                } else {
                    state.edgeSourceNode = null;
                }
            } else if (state.mode === 'delete') {
                if (hitNode) {
                    state.nodes = state.nodes.filter(n => n.id !== hitNode.id);
                    state.edges = state.edges.filter(ed => ed.source !== hitNode.id && ed.target !== hitNode.id);
                    updateNodeSelectors();
                    generateSteps();
                } else if (hitEdge) {
                    state.edges = state.edges.filter(ed => ed.id !== hitEdge.id);
                    generateSteps();
                }
            }
            requestGraphRender();
        }

        function handlePointerMove(e) {
            const pos = getPointerPos(e);
            state.mousePos = pos;

            if (state.draggingNode) {
                const rect = canvasWrapper.getBoundingClientRect();
                state.draggingNode.x = Math.max(25, Math.min(rect.width - 25, pos.x));
                state.draggingNode.y = Math.max(25, Math.min(rect.height - 25, pos.y));
                if (state.algorithm === 'astar') {
                    generateSteps();
                }
                requestGraphRender();
                return;
            }

            state.hoveredNode = findNodeAt(pos);
            state.hoveredEdge = !state.hoveredNode ? findEdgeAt(pos) : null;

            if (state.mode === 'move') {
                canvas.style.cursor = state.hoveredNode ? 'grab' : (state.hoveredEdge ? 'pointer' : 'default');
            } else if (state.mode === 'addNode') {
                canvas.style.cursor = 'crosshair';
            } else if (state.mode === 'addEdge' || state.mode === 'delete') {
                canvas.style.cursor = (state.hoveredNode || state.hoveredEdge) ? 'pointer' : 'default';
            }
            requestGraphRender();
        }

        function handlePointerUp() {
            if (state.draggingNode) {
                state.draggingNode = null;
                canvas.style.cursor = 'grab';
            }
            requestGraphRender();
        }

        // 重み編集モーダル
        function openWeightModal(edge) {
            state.editingEdge = edge;
            weightModalSubtitle.textContent = `頂点「${edge.source}」と「${edge.target}」の間のコストを入力してください。`;
            weightInput.value = edge.weight;
            weightModal.classList.remove('hidden');
            weightModal.classList.add('flex');
            weightInput.focus();
            weightInput.select();
        }

        function closeWeightModal() {
            state.editingEdge = null;
            weightModal.classList.add('hidden');
            weightModal.classList.remove('flex');
        }

        // ==========================================
        // イベントリスナー登録
        // ==========================================
        function setupEventListeners() {
            window.addEventListener('resize', resizeCanvas);

            // ライト／ダークモード切り替え（選択をブラウザに保存）
            const themeToggle = document.getElementById('btnThemeToggle');
            const applyTheme = (mode) => {
                const light = mode === 'light';
                document.body.classList.toggle('light-mode', light);
                themeToggle.innerHTML = light
                    ? '<i data-lucide="moon"></i><span>ダーク</span>'
                    : '<i data-lucide="sun"></i><span>ライト</span>';
                themeToggle.title = light ? 'ダークモードに切り替え' : 'ライトモードに切り替え';
                themeToggle.setAttribute('aria-label', themeToggle.title);
                themeToggle.setAttribute('aria-pressed', String(light));
                if (window.lucide) lucide.createIcons();
                requestGraphRender();
            };
            applyTheme(localStorage.getItem('simulator-theme') || 'dark');
            themeToggle.addEventListener('click', () => {
                const next = document.body.classList.contains('light-mode') ? 'dark' : 'light';
                localStorage.setItem('simulator-theme', next);
                applyTheme(next);
            });

            // グラフ拡大・縮小（中心を基準に表示倍率のみ変更）
            const zoomLevel = document.getElementById('zoomLevel');
            const updateZoom = (nextZoom) => {
                state.zoom = Math.max(0.5, Math.min(2.5, Math.round(nextZoom * 10) / 10));
                zoomLevel.textContent = Math.round(state.zoom * 100) + '%';
                requestGraphRender();
            };
            document.getElementById('btnZoomIn').addEventListener('click', () => updateZoom(state.zoom + 0.1));
            document.getElementById('btnZoomOut').addEventListener('click', () => updateZoom(state.zoom - 0.1));
            document.getElementById('btnZoomReset').addEventListener('click', () => updateZoom(1));

            // グラフのみを画面いっぱいに表示するフォーカスモード
            const graphPanel = document.getElementById('graphPanel');
            const btnGraphFocus = document.getElementById('btnGraphFocus');
            let graphFocusMode = false;

            const setGraphFocusMode = (enabled) => {
                graphFocusMode = enabled;
                graphPanel.classList.toggle('graph-focus-mode', enabled);
                btnGraphFocus.title = enabled ? '通常表示に戻る' : 'グラフを拡大表示';
                btnGraphFocus.setAttribute('aria-label', btnGraphFocus.title);
                btnGraphFocus.innerHTML = enabled
                    ? '<i data-lucide="minimize-2"></i>'
                    : '<i data-lucide="maximize-2"></i>';
                if (window.lucide) lucide.createIcons();
                // レイアウト確定後にキャンバス寸法を更新
                requestAnimationFrame(() => {
                    resizeCanvas();
                });
            };

            btnGraphFocus.addEventListener('click', () => setGraphFocusMode(!graphFocusMode));

            // 拡大表示中のキーボード操作
            document.addEventListener('keydown', (e) => {
                if (!graphFocusMode) return;
                const target = e.target;
                if (target && (target.isContentEditable ||
                    ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return;

                if (e.key === 'Escape') {
                    e.preventDefault();
                    setGraphFocusMode(false);
                } else if (e.key === 'ArrowRight') {
                    e.preventDefault();
                    btnNext.click();
                } else if (e.code === 'Space') {
                    e.preventDefault();
                    if (!e.repeat) btnPlayPause.click();
                }
            });

            // Canvas マウス・タッチイベント
            canvas.addEventListener('mousedown', handlePointerDown);
            canvas.addEventListener('mousemove', handlePointerMove);
            window.addEventListener('mouseup', handlePointerUp);

            canvas.addEventListener('touchstart', (e) => { e.preventDefault(); handlePointerDown(e); }, { passive: false });
            canvas.addEventListener('touchmove', (e) => { e.preventDefault(); handlePointerMove(e); }, { passive: false });
            window.addEventListener('touchend', handlePointerUp);

            // モード切替ボタン
            const hints = {
                move: '頂点をドラッグして移動できます。辺の数字をクリックすると重み（コスト）を変更できます。',
                addNode: 'キャンバスの空いている場所をクリックすると新しい頂点を追加します。',
                addEdge: 'つなぎたい1つ目の頂点をクリックし、続けて2つ目の頂点をクリックして辺を作成します。',
                delete: '削除したい頂点または辺をクリックしてください。'
            };

            document.querySelectorAll('.mode-btn').forEach(btn => {
                btn.addEventListener('click', () => {
                    document.querySelectorAll('.mode-btn').forEach(b => {
                        b.classList.remove('active', 'bg-white', 'text-indigo-600', 'shadow-sm', 'font-semibold');
                        b.classList.add('text-slate-600', 'font-medium');
                    });
                    btn.classList.add('active');
                    btn.classList.add('bg-white', 'text-indigo-600', 'shadow-sm', 'font-semibold');
                    btn.classList.remove('text-slate-600', 'font-medium');

                    state.mode = btn.dataset.mode;
                    state.edgeSourceNode = null;
                    document.getElementById('modeHintText').textContent = hints[state.mode];
                    requestGraphRender();
                });
            });

            // 全消去ボタン
            document.getElementById('btnClearGraph').addEventListener('click', () => {
                stopPlayback();
                state.nodes = [];
                state.edges = [];
                state.steps = [];
                updateNodeSelectors();
                distanceTableBody.innerHTML = '';
                resultSummary.classList.add('hidden');
                stepTitle.textContent = 'グラフが空です';
                stepDescription.textContent = '「頂点追加」モードで頂点を作成するか、右上のプリセットを選択してください。';
                stepCounter.textContent = '0 / 0';
                requestGraphRender();
            });

            // アルゴリズム・プリセット・始点・終点変更
            algoSelect.addEventListener('change', (e) => {
                state.algorithm = e.target.value;
                generateSteps();
            });

            presetSelect.addEventListener('change', (e) => {
                loadPreset(e.target.value);
            });

            startNodeSelect.addEventListener('change', (e) => {
                state.startNode = e.target.value;
                generateSteps();
            });

            goalNodeSelect.addEventListener('change', (e) => {
                state.goalNode = e.target.value;
                generateSteps();
            });

            // 再生コントロール
            btnPlayPause.addEventListener('click', togglePlayback);

            btnReset.addEventListener('click', () => {
                stopPlayback();
                state.currentStepIndex = 0;
                updateUIForStep();
            });

            btnPrev.addEventListener('click', () => {
                stopPlayback();
                if (state.currentStepIndex > 0) {
                    state.currentStepIndex--;
                    updateUIForStep();
                }
            });

            btnNext.addEventListener('click', () => {
                stopPlayback();
                if (state.currentStepIndex < state.steps.length - 1) {
                    state.currentStepIndex++;
                    updateUIForStep();
                }
            });

            speedSlider.addEventListener('input', (e) => {
                state.speed = parseInt(e.target.value, 10);
                if (state.isPlaying) {
                    stopPlayback();
                    startPlayback();
                }
            });

            // 重みモーダル
            document.getElementById('btnCancelWeight').addEventListener('click', closeWeightModal);
            document.getElementById('btnSaveWeight').addEventListener('click', () => {
                if (state.editingEdge) {
                    const val = parseInt(weightInput.value, 10);
                    if (!isNaN(val) && val >= 1) {
                        state.editingEdge.weight = val;
                        generateSteps();
                    }
                }
                closeWeightModal();
            });
            weightInput.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') document.getElementById('btnSaveWeight').click();
                if (e.key === 'Escape') closeWeightModal();
            });

            // 解説モーダル
            const infoModal = document.getElementById('infoModal');
            document.getElementById('btnShowInfo').addEventListener('click', () => {
                infoModal.classList.remove('hidden');
                infoModal.classList.add('flex');
            });
            const hideInfo = () => {
                infoModal.classList.add('hidden');
                infoModal.classList.remove('flex');
            };
            document.getElementById('btnCloseInfo').addEventListener('click', hideInfo);
            document.getElementById('btnCloseInfoFooter').addEventListener('click', hideInfo);
        }

        // アプリ起動
        window.addEventListener('DOMContentLoaded', init);
    