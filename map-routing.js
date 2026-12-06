// 道路評価・重み計算・最短経路探索
        function evaluateOsmTags(tags) {
          tags = tags || {};
          var hw = tags.highway || 'unclassified';

          // 交通量は実測値ではなく、OSMの道路種別からの推定値。
          var traffic = 0.4;
          if (hw === 'trunk' || hw === 'primary') traffic = 0.95;
          else if (hw === 'secondary') traffic = 0.75;
          else if (hw === 'tertiary') traffic = 0.55;
          else if (hw === 'residential' || hw === 'living_street') traffic = 0.2;
          else if (hw === 'cycleway' || hw === 'footway' || hw === 'path') traffic = 0.05;

          // 幅は実幅、車線数、道路種別の順で推定根拠を選ぶ。
          var widthStress = null;
          var widthSource = 'unknown';
          if (tags.width !== undefined && tags.width !== null && tags.width !== '') {
            var measuredWidth = parseFloat(String(tags.width).replace(/m$/i, '').trim());
            if (isFinite(measuredWidth) && measuredWidth > 0) {
              widthStress = Math.max(0, Math.min(1, 1 - (measuredWidth - 2) / 10));
              widthSource = 'width';
            }
          }
          if (widthStress === null && tags.lanes !== undefined && tags.lanes !== null) {
            var lanes = parseInt(tags.lanes, 10);
            if (isFinite(lanes) && lanes > 0) {
              widthStress = lanes >= 4 ? 0.1 : (lanes >= 2 ? 0.3 : 0.7);
              widthSource = 'lanes';
            }
          }
          if (widthStress === null) {
            if (hw === 'trunk' || hw === 'primary' || hw === 'secondary') widthStress = 0.15;
            else if (hw === 'tertiary') widthStress = 0.35;
            else if (hw === 'residential') widthStress = 0.65;
            else widthStress = 0.85;
            widthSource = 'highway';
          }

          // 自転車レーン情報がない場合は「なし」と断定せず、不明として扱う。
          var cyclewayValues = [
            tags.cycleway,
            tags['cycleway:left'],
            tags['cycleway:right'],
            tags['cycleway:both']
          ].map(function(value) { return String(value || '').toLowerCase(); })
            .filter(function(value) { return value !== ''; });
          var hasMappedCycleway = cyclewayValues.some(function(value) {
            return value !== 'no' && value !== 'none';
          });
          var allCyclewaysExplicitlyAbsent = cyclewayValues.length > 0 &&
            cyclewayValues.every(function(value) { return value === 'no' || value === 'none'; });
          var bikelane = hw === 'cycleway' || hasMappedCycleway
            ? 0.0
            : (allCyclewaysExplicitlyAbsent ? 1.0 : null);

          // 路面情報が未登録、または評価対象外の値なら不明とする。
          var surfaceStress = null;
          var surf = String(tags.surface || '').toLowerCase();
          if (['paved', 'asphalt', 'concrete', 'concrete:lanes'].indexOf(surf) !== -1) {
            surfaceStress = 0.1;
          } else if (['paving_stones', 'sett'].indexOf(surf) !== -1) {
            surfaceStress = 0.5;
          } else if (['cobblestone', 'gravel', 'unpaved', 'dirt', 'sand',
                      'ground', 'compacted', 'fine_gravel', 'wood'].indexOf(surf) !== -1) {
            surfaceStress = 0.9;
          }

          // 信号負荷は道路区間ではなく、経路が到着する交差点ノード側で評価する。
          return {
            traffic: traffic,
            trafficSource: 'highway',
            width: widthStress,
            widthSource: widthSource,
            bikelane: bikelane,
            bikelaneSource: bikelane === null ? 'unknown' : 'osm',
            surface: surfaceStress,
            surfaceSource: surfaceStress === null ? 'unknown' : 'osm',
            signal: null,
            signalSource: 'destination_node'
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
          // 未登録・未取得の要素は中立値0.5として計算し、特定の方向へ有利に偏らせない。
          var unknownStress = 0.5;
          var slopeFactor = edge.slope === null ? unknownStress : edge.slope;
          if (directionFromId && edge.elevationAvailable && edge.eleDiff !== null) {
            var isUphill = (directionFromId === edge.from && edge.eleDiff > 0) ||
                           (directionFromId === edge.to && edge.eleDiff < 0);
            if (!isUphill) slopeFactor = slopeFactor * 0.4;
          }
          var destinationId = directionFromId
            ? (directionFromId === edge.from ? edge.to : edge.from)
            : null;
          var destinationNode = destinationId !== null ? graphNodes[destinationId] : null;
          // OSMで確認できた信号だけを加算する。未登録は「信号なし」と断定せず、加算対象外にする。
          var signalStress = destinationNode && destinationNode.hasSignal ? 1.0 : 0.0;

          var stressSum =
            w.slope * slopeFactor +
            w.traffic * (edge.traffic === null ? unknownStress : edge.traffic) +
            w.width * (edge.width === null ? unknownStress : edge.width) +
            w.bikelane * (edge.bikelane === null ? unknownStress : edge.bikelane) +
            w.surface * (edge.surface === null ? unknownStress : edge.surface) +
            w.signal * signalStress;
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

            var connectorDistance = startSnapDistance + goalSnapDistance;
            var totalOptDist = optDist + connectorDistance;
            var totalShortDist = shortDist + connectorDistance;

            document.getElementById('resDist').textContent = Math.round(totalOptDist) + ' m';
            document.getElementById('resCost').textContent = String(Math.round(optRes.totalCost));
            document.getElementById('routeCompareText').textContent =
              '物理的最短ルート (' + Math.round(totalShortDist) + ' m) と比較して +' +
              Math.round(totalOptDist - totalShortDist) + ' m の迂回。' +
              '直線接続距離 ' + Math.round(connectorDistance) + ' m' +
              '（出発地 ' + Math.round(startSnapDistance) + ' m・目的地 ' +
              Math.round(goalSnapDistance) + ' m）。心理コストは道路区間のみ。';
          } else {
            document.getElementById('resDist').textContent = '経路なし';
            document.getElementById('resCost').textContent = '-';
            document.getElementById('routeCompareText').textContent = '別の地点を選択するか、範囲を広げて再取得してください。';
          }
          drawMap();
        }

        function showRoadDetail(edge) {
          var w = getWeights();
          var forwardCost = edge.forwardAllowed
            ? calcEdgeWeight(edge, w, edge.from) : null;
          var backwardCost = edge.backwardAllowed
            ? calcEdgeWeight(edge, w, edge.to) : null;
          var directionalCosts = [];
          if (forwardCost !== null) {
            directionalCosts.push('記録順方向 ' + Math.round(forwardCost) +
              ' (' + (forwardCost / edge.dist).toFixed(2) + '倍)');
          }
          if (backwardCost !== null) {
            directionalCosts.push('逆方向 ' + Math.round(backwardCost) +
              ' (' + (backwardCost / edge.dist).toFixed(2) + '倍)');
          }
          function formatStress(value) {
            return value === null || value === undefined
              ? '不明（中立値50%で計算）'
              : Math.round(value * 100) + '%';
          }
          var source = edge.factorSources || {};
          var bikeLaneText = edge.bikelane === null ? '不明' :
            (edge.bikelane === 0 ? 'あり' : 'なし');
          var surfaceText = edge.surface === null ? '不明' :
            '負荷 ' + Math.round(edge.surface * 100) + '%';
          var lines = [
            '【道路名】 ' + edge.name,
            '実距離: ' + Math.round(edge.dist) + ' m',
            '方向別心理コスト: ' + (directionalCosts.length ? directionalCosts.join(' ／ ') : '通行不可'),
            '① 傾斜: ' + (edge.elevationAvailable
              ? edge.gradePct.toFixed(1) + '% (負荷 ' + Math.round(edge.slope * 100) + '%)'
              : '標高データ不足（中立値50%で計算）'),
            '標高値: ' + (edge.elevationSource === 'sample' ? '取得地点の値' :
              (edge.elevationAvailable ? '周辺地点からの補間値' : '未取得')),
            '② 交通量負荷: ' + formatStress(edge.traffic) + '（道路種別から推定）',
            '③ 狭さ負荷: ' + formatStress(edge.width) + '（' +
              (source.width === 'width' ? '道路幅' :
               source.width === 'lanes' ? '車線数' : '道路種別から推定') + '）',
            '④ 自転車レーン: ' + bikeLaneText + ' ／ ⑤ 路面: ' + surfaceText,
            '⑥ 信号: 順方向到着先 ' +
              (graphNodes[edge.to] && graphNodes[edge.to].hasSignal ? 'あり（OSM登録）' : '不明（OSM未登録）') +
              ' ／ 逆方向到着先 ' +
              (graphNodes[edge.from] && graphNodes[edge.from].hasSignal ? 'あり（OSM登録）' : '不明（OSM未登録）'),
            '不明な連続要素は中立値50%、信号はOSM登録分のみ加算しています。'
          ];
          document.getElementById('roadInfo').textContent = lines.join('\n');
        }

