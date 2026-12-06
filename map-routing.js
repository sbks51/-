// 道路評価・重み計算・最短経路探索
        function evaluateOsmTags(tags, hasSignalEnd) {
          var hw = tags.highway || 'unclassified';
          var traffic = 0.4;
          if (hw === 'trunk' || hw === 'primary') traffic = 0.95;
          else if (hw === 'secondary') traffic = 0.75;
          else if (hw === 'tertiary') traffic = 0.55;
          else if (hw === 'residential' || hw === 'living_street') traffic = 0.2;
          else if (hw === 'cycleway' || hw === 'footway' || hw === 'path') traffic = 0.05;

          var widthStress = 0.5;
          if (tags.width) {
            var w = parseFloat(tags.width);
            if (!isNaN(w)) widthStress = Math.max(0, Math.min(1, 1 - (w - 2) / 10));
          } else if (tags.lanes) {
            var lanes = parseInt(tags.lanes, 10);
            widthStress = lanes >= 4 ? 0.1 : (lanes >= 2 ? 0.3 : 0.7);
          } else {
            if (hw === 'trunk' || hw === 'primary' || hw === 'secondary') widthStress = 0.15;
            else if (hw === 'tertiary') widthStress = 0.35;
            else if (hw === 'residential') widthStress = 0.65;
            else widthStress = 0.85;
          }

          var hasCycleway = tags.cycleway || tags['cycleway:left'] || tags['cycleway:right'] || hw === 'cycleway';
          var bikelaneStress = (hasCycleway && hasCycleway !== 'no') ? 0.0 : 1.0;

          var surf = tags.surface || 'asphalt';
          var surfaceStress = 0.1;
          if (surf === 'paved' || surf === 'asphalt' || surf === 'concrete') surfaceStress = 0.1;
          else if (surf === 'paving_stones' || surf === 'sett') surfaceStress = 0.5;
          else if (surf === 'cobblestone' || surf === 'gravel' || surf === 'unpaved' || surf === 'dirt' || surf === 'sand') surfaceStress = 0.9;

          var signalStress = hasSignalEnd ? 1.0 : 0.0;
          return {
            traffic: traffic,
            width: widthStress,
            bikelane: bikelaneStress,
            surface: surfaceStress,
            signal: signalStress
          };
        }

        function getWeights() {
          return {
            slope: parseFloat(document.getElementById('w-slope').value),
            traffic: parseFloat(document.getElementById('w-traffic').value),
            width: parseFloat(document.getElementById('w-width').value),
            bikelane: parseFloat(document.getElementById('w-bikelane').value),
            surface: parseFloat(document.getElementById('w-surface').value),
            signal: parseFloat(document.getElementById('w-signal').value)
          };
        }

        function calcEdgeWeight(edge, w, directionFromId) {
          var slopeFactor = edge.slope;
          if (directionFromId && edge.elevationAvailable && edge.eleDiff !== null) {
            var isUphill = (directionFromId === edge.from && edge.eleDiff > 0) ||
                           (directionFromId === edge.to && edge.eleDiff < 0);
            if (!isUphill) slopeFactor = slopeFactor * 0.4;
          }
          var stressSum =
            w.slope * slopeFactor +
            w.traffic * edge.traffic +
            w.width * edge.width +
            w.bikelane * edge.bikelane +
            w.surface * edge.surface +
            w.signal * edge.signal;
          return edge.dist * (1 + stressSum);
        }

        function runDijkstra(startId, goalId, weightFn) {
          var dist = {};
          var prev = {};
          var visited = {};
          var active = {};
          var allIds = Object.keys(graphNodes);

          for (var i = 0; i < allIds.length; i++) {
            dist[allIds[i]] = Infinity;
            prev[allIds[i]] = null;
          }
          dist[startId] = 0;
          active[startId] = true;

          while (true) {
            var u = null;
            var best = Infinity;
            var activeKeys = Object.keys(active);
            if (activeKeys.length === 0) break;

            for (var j = 0; j < activeKeys.length; j++) {
              var id = activeKeys[j];
              if (dist[id] < best) {
                best = dist[id];
                u = id;
              }
            }
            if (!u || u === goalId) break;
            delete active[u];
            visited[u] = true;

            var neighbors = graphNodes[u].adj;
            for (var k = 0; k < neighbors.length; k++) {
              var to = neighbors[k].to;
              var edge = neighbors[k].edge;
              if (visited[to]) continue;
              var alt = dist[u] + weightFn(edge, u);
              if (alt < dist[to]) {
                dist[to] = alt;
                prev[to] = { node: u, edge: edge };
                active[to] = true;
              }
            }
          }

          var pathNodes = [];
          var pathEdges = [];
          var curr = goalId;
          while (curr) {
            pathNodes.unshift(curr);
            if (prev[curr]) {
              pathEdges.unshift(prev[curr].edge);
              curr = prev[curr].node;
            } else {
              curr = null;
            }
          }
          return { pathNodes: pathNodes, pathEdges: pathEdges, totalCost: dist[goalId] };
        }

        function updateSimulation() {
          var w = getWeights();
          var keys = ['slope', 'traffic', 'width', 'bikelane', 'surface', 'signal'];
          for (var i = 0; i < keys.length; i++) {
            document.getElementById('val-' + keys[i]).textContent = w[keys[i]].toFixed(1);
          }

          if (!startNodeId || !goalNodeId || !graphNodes[startNodeId] || !graphNodes[goalNodeId]) {
            drawMap();
            return;
          }

          var optRes = runDijkstra(startNodeId, goalNodeId, function(e, u) { return calcEdgeWeight(e, w, u); });
          var shortRes = runDijkstra(startNodeId, goalNodeId, function(e) { return e.dist; });

          optPathNodes = optRes.pathNodes;
          shortPathNodes = shortRes.pathNodes;

          if (optRes.pathNodes.length > 1 && isFinite(optRes.totalCost) &&
              shortRes.pathNodes.length > 1 && isFinite(shortRes.totalCost)) {
            var optDist = 0;
            for (var a = 0; a < optRes.pathEdges.length; a++) optDist += optRes.pathEdges[a].dist;
            var shortDist = 0;
            for (var b = 0; b < shortRes.pathEdges.length; b++) shortDist += shortRes.pathEdges[b].dist;

            document.getElementById('resDist').textContent = Math.round(optDist) + ' m';
            document.getElementById('resCost').textContent = String(Math.round(optRes.totalCost));
            document.getElementById('routeCompareText').textContent =
              '物理的最短ルート (' + Math.round(shortDist) + ' m) と比較して +' + Math.round(optDist - shortDist) + ' m の迂回';
          } else {
            document.getElementById('resDist').textContent = '経路なし';
            document.getElementById('resCost').textContent = '-';
            document.getElementById('routeCompareText').textContent = '別の地点を選択するか、範囲を広げて再取得してください。';
          }
          drawMap();
        }

        function showRoadDetail(edge) {
          var w = getWeights();
          var cost = calcEdgeWeight(edge, w);
          var ratio = (cost / edge.dist).toFixed(2);
          var lines = [
            '【道路名】 ' + edge.name,
            '実距離: ' + Math.round(edge.dist) + ' m ／ 心理コスト: ' + Math.round(cost) + ' (' + ratio + '倍)',
            '① 傾斜: ' + (edge.elevationAvailable
              ? edge.gradePct.toFixed(1) + '% (負荷 ' + Math.round(edge.slope * 100) + '%)'
              : '標高データ不足（傾斜は未評価）'),
            '標高値: ' + (edge.elevationSource === 'sample' ? '取得地点の値' :
              (edge.elevationAvailable ? '周辺地点からの補間値' : '未取得')),
            '② 交通量負荷: ' + Math.round(edge.traffic * 100) + '% ／ ③ 狭さ負荷: ' + Math.round(edge.width * 100) + '%',
            '④ 自転車レーン: ' + (edge.bikelane === 0 ? 'あり' : 'なし') + ' ／ ⑤ 路面負荷: ' + Math.round(edge.surface * 100) + '%',
            '⑥ 信号: ' + (edge.signal > 0 ? 'あり' : 'なし') + ' (highway=' + (edge.tags.highway || '-') + ')'
          ];
          document.getElementById('roadInfo').textContent = lines.join('\n');
        }

