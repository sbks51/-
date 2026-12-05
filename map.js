
    (function() {
      var statusEl = document.getElementById('fetchStatus');

      function setStatus(msg, type) {
        statusEl.textContent = msg;
        statusEl.className = 'status-text' + (type ? ' ' + type : '');
      }

      try {
        var canvas = document.getElementById('mapCanvas');
        var wrapper = document.getElementById('mapWrapper');
        var ctx = canvas.getContext('2d');

        // 初期位置（浜松駅周辺）
        var centerLat = 34.7038;
        var centerLng = 137.7347;
        var zoom = 16;
        var tileType = 'osm';
        var TILE_SIZE = 256;
        var tileCache = {};

        var graphNodes = {};
        var graphEdges = [];
        var startNodeId = null;
        var goalNodeId = null;
        var clickMode = 'start';
        var optPathNodes = [];
        var shortPathNodes = [];

        function haversine(lat1, lng1, lat2, lng2) {
          var R = 6371000;
          var rad = Math.PI / 180;
          var dLat = (lat2 - lat1) * rad;
          var dLng = (lng2 - lng1) * rad;
          var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
                  Math.cos(lat1 * rad) * Math.cos(lat2 * rad) *
                  Math.sin(dLng / 2) * Math.sin(dLng / 2);
          return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        }

        function latLngToWorld(lat, lng, z) {
          var scale = TILE_SIZE * Math.pow(2, z);
          var x = (lng + 180) / 360 * scale;
          var sinLat = Math.sin(lat * Math.PI / 180);
          var y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale;
          return { x: x, y: y };
        }

        function worldToLatLng(x, y, z) {
          var scale = TILE_SIZE * Math.pow(2, z);
          var lng = x / scale * 360 - 180;
          var n = Math.PI - 2 * Math.PI * y / scale;
          var lat = 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
          return { lat: lat, lng: lng };
        }

        function latLngToScreen(lat, lng) {
          var cWorld = latLngToWorld(centerLat, centerLng, zoom);
          var pWorld = latLngToWorld(lat, lng, zoom);
          return {
            x: canvas.width / 2 + (pWorld.x - cWorld.x),
            y: canvas.height / 2 + (pWorld.y - cWorld.y)
          };
        }

        function screenToLatLng(sx, sy) {
          var cWorld = latLngToWorld(centerLat, centerLng, zoom);
          var wx = cWorld.x + (sx - canvas.width / 2);
          var wy = cWorld.y + (sy - canvas.height / 2);
          return worldToLatLng(wx, wy, zoom);
        }

        function getMapBounds() {
          var nw = screenToLatLng(0, 0);
          var se = screenToLatLng(canvas.width, canvas.height);
          return { south: se.lat, west: nw.lng, north: nw.lat, east: se.lng };
        }

        function getTileImage(type, z, tx, ty) {
          var key = type + '/' + z + '/' + tx + '/' + ty;
          if (tileCache[key]) return tileCache[key];
          var img = new Image();
          img.onload = function() { drawMap(); };
          img.onerror = function() { img.failed = true; drawMap(); };
          if (type === 'gsi') {
            img.src = 'https://cyberjapandata.gsi.go.jp/xyz/pale/' + z + '/' + tx + '/' + ty + '.png';
          } else {
            img.src = 'https://tile.openstreetmap.org/' + z + '/' + tx + '/' + ty + '.png';
          }
          tileCache[key] = img;
          return img;
        }

        function drawPin(x, y, color, label) {
          ctx.beginPath();
          ctx.arc(x, y, 12, 0, Math.PI * 2);
          ctx.fillStyle = color;
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2.5;
          ctx.stroke();
          ctx.fillStyle = '#ffffff';
          ctx.font = 'bold 12px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, x, y);
        }

        function drawMap() {
          var w = wrapper.clientWidth || (window.innerWidth - 390) || 800;
          var h = wrapper.clientHeight || window.innerHeight || 600;
          if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w;
            canvas.height = h;
          }

          ctx.fillStyle = '#e2e8f0';
          ctx.fillRect(0, 0, canvas.width, canvas.height);

          var cWorld = latLngToWorld(centerLat, centerLng, zoom);
          var topLeftX = cWorld.x - canvas.width / 2;
          var topLeftY = cWorld.y - canvas.height / 2;
          var minTx = Math.floor(topLeftX / TILE_SIZE);
          var maxTx = Math.floor((topLeftX + canvas.width) / TILE_SIZE);
          var minTy = Math.floor(topLeftY / TILE_SIZE);
          var maxTy = Math.floor((topLeftY + canvas.height) / TILE_SIZE);
          var maxTile = Math.pow(2, zoom);

          for (var tx = minTx; tx <= maxTx; tx++) {
            for (var ty = minTy; ty <= maxTy; ty++) {
              if (ty < 0 || ty >= maxTile) continue;
              var wrappedTx = ((tx % maxTile) + maxTile) % maxTile;
              var img = getTileImage(tileType, zoom, wrappedTx, ty);
              var dx = tx * TILE_SIZE - topLeftX;
              var dy = ty * TILE_SIZE - topLeftY;
              if (img.complete && !img.failed && img.naturalWidth > 0) {
                ctx.drawImage(img, dx, dy, TILE_SIZE, TILE_SIZE);
              } else {
                ctx.fillStyle = '#f1f5f9';
                ctx.fillRect(dx, dy, TILE_SIZE, TILE_SIZE);
                ctx.strokeStyle = '#cbd5e1';
                ctx.lineWidth = 1;
                ctx.strokeRect(dx, dy, TILE_SIZE, TILE_SIZE);
              }
            }
          }

          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';

          // 実道路網の描画
          for (var i = 0; i < graphEdges.length; i++) {
            var edge = graphEdges[i];
            var u = graphNodes[edge.from];
            var v = graphNodes[edge.to];
            if (!u || !v) continue;
            var p1 = latLngToScreen(u.lat, u.lng);
            var p2 = latLngToScreen(v.lat, v.lng);
            ctx.beginPath();
            ctx.moveTo(p1.x, p1.y);
            ctx.lineTo(p2.x, p2.y);
            ctx.strokeStyle = 'rgba(100, 116, 139, 0.65)';
            ctx.lineWidth = 5;
            ctx.stroke();
          }

          // 物理的最短経路（破線）
          if (shortPathNodes.length > 1) {
            ctx.save();
            ctx.beginPath();
            for (var s = 0; s < shortPathNodes.length; s++) {
              var sp = latLngToScreen(graphNodes[shortPathNodes[s]].lat, graphNodes[shortPathNodes[s]].lng);
              if (s === 0) ctx.moveTo(sp.x, sp.y);
              else ctx.lineTo(sp.x, sp.y);
            }
            ctx.strokeStyle = '#475569';
            ctx.lineWidth = 4;
            ctx.setLineDash([7, 7]);
            ctx.stroke();
            ctx.restore();
          }

          // 最適モチベーション経路（青線）
          if (optPathNodes.length > 1) {
            ctx.beginPath();
            for (var o = 0; o < optPathNodes.length; o++) {
              var op = latLngToScreen(graphNodes[optPathNodes[o]].lat, graphNodes[optPathNodes[o]].lng);
              if (o === 0) ctx.moveTo(op.x, op.y);
              else ctx.lineTo(op.x, op.y);
            }
            ctx.strokeStyle = '#2563eb';
            ctx.lineWidth = 7;
            ctx.stroke();
          }

          // 交差点の描画
          var nodeKeys = Object.keys(graphNodes);
          for (var k = 0; k < nodeKeys.length; k++) {
            var nd = graphNodes[nodeKeys[k]];
            if (nd.adj.length === 0) continue;
            var np = latLngToScreen(nd.lat, nd.lng);
            ctx.beginPath();
            ctx.arc(np.x, np.y, 4, 0, Math.PI * 2);
            ctx.fillStyle = '#334155';
            ctx.fill();
          }

          if (startNodeId && graphNodes[startNodeId]) {
            var spPin = latLngToScreen(graphNodes[startNodeId].lat, graphNodes[startNodeId].lng);
            drawPin(spPin.x, spPin.y, '#10b981', 'S');
          }
          if (goalNodeId && graphNodes[goalNodeId]) {
            var gpPin = latLngToScreen(graphNodes[goalNodeId].lat, graphNodes[goalNodeId].lng);
            drawPin(gpPin.x, gpPin.y, '#ef4444', 'G');
          }
        }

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
          if (directionFromId && edge.eleDiff !== undefined) {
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

          if (optRes.pathNodes.length > 1) {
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
            '① 傾斜: ' + edge.gradePct.toFixed(1) + '% (負荷 ' + Math.round(edge.slope * 100) + '%)',
            '② 交通量負荷: ' + Math.round(edge.traffic * 100) + '% ／ ③ 狭さ負荷: ' + Math.round(edge.width * 100) + '%',
            '④ 自転車レーン: ' + (edge.bikelane === 0 ? 'あり' : 'なし') + ' ／ ⑤ 路面負荷: ' + Math.round(edge.surface * 100) + '%',
            '⑥ 信号: ' + (edge.signal > 0 ? 'あり' : 'なし') + ' (highway=' + (edge.tags.highway || '-') + ')'
          ];
          document.getElementById('roadInfo').textContent = lines.join('\n');
        }

        function pointToSegmentDist(px, py, x1, y1, x2, y2) {
          var l2 = (x2 - x1) * (x2 - x1) + (y2 - y1) * (y2 - y1);
          if (l2 === 0) return Math.hypot(px - x1, py - y1);
          var t = ((px - x1) * (x2 - x1) + (py - y1) * (y2 - y1)) / l2;
          t = Math.max(0, Math.min(1, t));
          return Math.hypot(px - (x1 + t * (x2 - x1)), py - (y1 + t * (y2 - y1)));
        }

        function findNearestNode(lat, lng) {
          var bestId = null;
          var minD = Infinity;
          var ids = Object.keys(graphNodes);
          for (var i = 0; i < ids.length; i++) {
            var n = graphNodes[ids[i]];
            if (n.adj.length === 0) continue;
            var d = haversine(lat, lng, n.lat, n.lng);
            if (d < minD) {
              minD = d;
              bestId = n.id;
            }
          }
          return bestId;
        }

        function updateModeButtons() {
          document.getElementById('modeStart').classList.toggle('active', clickMode === 'start');
          document.getElementById('modeGoal').classList.toggle('active', clickMode === 'goal');
        }

        function searchPlace() {
          var q = document.getElementById('placeInput').value.trim();
          if (!q) return;
          if (typeof google === 'undefined' || !google.script || !google.script.run) {
            setStatus('GAS環境外のため地名検索を利用できません。地図をドラッグしてください。', 'error');
            return;
          }
          setStatus('「' + q + '」を検索中...', '');
          google.script.run
            .withSuccessHandler(function(res) {
              if (res && res.ok) {
                centerLat = res.lat;
                centerLng = res.lon;
                zoom = 16;
                drawMap();
                setStatus('「' + res.name + '」へ移動しました。上の青いボタンを押して道路網を読み込んでください。', 'success');
              } else {
                setStatus(res ? res.error : '検索に失敗しました。', 'error');
              }
            })
            .withFailureHandler(function(err) {
              setStatus('サーバー通信エラー: ' + err.message, 'error');
            })
            .serverSearchPlace(q);
        }

        function loadOsmNetwork() {
          var b = getMapBounds();
          var diag = haversine(b.south, b.west, b.north, b.east);
          if (diag > 3200) {
            setStatus('範囲が広すぎます（現在約' + Math.round(diag) + 'm）。左上の「＋」ボタンで拡大してから押してください。', 'error');
            return;
          }
          if (typeof google === 'undefined' || !google.script || !google.script.run) {
            setStatus('GASサーバー接続が見つかりません。デプロイURLから開いてください。', 'error');
            return;
          }

          var btn = document.getElementById('fetchOsmBtn');
          btn.disabled = true;
          btn.textContent = 'データ取得中（10〜20秒ほどかかります）...';
          setStatus('現在のエリアの実際の道路網と標高データをサーバーで取得中...', '');

          google.script.run
            .withSuccessHandler(function(res) {
              btn.disabled = false;
              btn.textContent = '現在の地図範囲のOSM道路を取得';

              if (!res || !res.ok) {
                setStatus(res ? res.error : 'データ取得に失敗しました。', 'error');
                return;
              }

              graphNodes = {};
              graphEdges = [];

              for (var i = 0; i < res.nodes.length; i++) {
                var nd = res.nodes[i];
                graphNodes[nd.id] = {
                  id: nd.id,
                  lat: nd.lat,
                  lng: nd.lng,
                  ele: nd.ele || 0,
                  hasSignal: !!nd.hasSignal,
                  adj: []
                };
              }

              for (var j = 0; j < res.ways.length; j++) {
                var w = res.ways[j];
                var tags = w.tags || {};
                var roadName = tags.name || ('道路 (' + (tags.highway || '一般道') + ')');

                for (var k = 0; k < w.nodes.length - 1; k++) {
                  var uId = w.nodes[k];
                  var vId = w.nodes[k + 1];
                  var u = graphNodes[uId];
                  var v = graphNodes[vId];
                  if (!u || !v) continue;

                  var dist = Math.max(1, haversine(u.lat, u.lng, v.lat, v.lng));
                  var hasSignalEnd = u.hasSignal || v.hasSignal;
                  var factors = evaluateOsmTags(tags, hasSignalEnd);
                  var eleDiff = (v.ele || 0) - (u.ele || 0);
                  var gradePct = Math.abs(eleDiff) / dist * 100;
                  var slopeStress = Math.min(1.0, gradePct / 8.0);

                  var edge = {
                    id: w.id + '_' + k,
                    from: uId,
                    to: vId,
                    dist: dist,
                    eleDiff: eleDiff,
                    gradePct: gradePct,
                    name: roadName,
                    tags: tags,
                    slope: slopeStress,
                    traffic: factors.traffic,
                    width: factors.width,
                    bikelane: factors.bikelane,
                    surface: factors.surface,
                    signal: factors.signal
                  };
                  graphEdges.push(edge);
                  u.adj.push({ to: vId, edge: edge });
                  v.adj.push({ to: uId, edge: edge });
                }
              }

              var activeNodes = res.nodes.filter(function(n) { return graphNodes[n.id].adj.length > 0; });
              if (activeNodes.length >= 2) {
                startNodeId = activeNodes[0].id;
                goalNodeId = activeNodes[Math.floor(activeNodes.length / 2)].id;
              } else {
                startNodeId = null;
                goalNodeId = null;
              }
              
              updateSimulation();
              setStatus('取得完了！交差点 ' + activeNodes.length + '点 / 道路区間 ' + graphEdges.length + '本を読み込みました。', 'success');
            })
            .withFailureHandler(function(err) {
              btn.disabled = false;
              btn.textContent = '現在の地図範囲のOSM道路を取得';
              setStatus('通信エラー: ' + err.message, 'error');
            })
            .serverFetchMapData(b);
        }

        // =====================================
        // マウス・タッチ操作・ズーム感度の制御
        // =====================================
        var isDragging = false;
        var dragMoved = false;
        var lastMouseX = 0;
        var lastMouseY = 0;
        var initialPinchDist = null;
        var zoomCooldown = false;

        canvas.addEventListener('mousedown', function(e) {
          isDragging = true;
          dragMoved = false;
          lastMouseX = e.clientX;
          lastMouseY = e.clientY;
        });

        window.addEventListener('mousemove', function(e) {
          if (!isDragging) return;
          var dx = e.clientX - lastMouseX;
          var dy = e.clientY - lastMouseY;
          if (Math.hypot(dx, dy) > 3) dragMoved = true;
          lastMouseX = e.clientX;
          lastMouseY = e.clientY;

          var cWorld = latLngToWorld(centerLat, centerLng, zoom);
          var nextCenter = worldToLatLng(cWorld.x - dx, cWorld.y - dy, zoom);
          centerLat = Math.max(-85, Math.min(85, nextCenter.lat));
          centerLng = nextCenter.lng;
          drawMap();
        });

        window.addEventListener('mouseup', function() { isDragging = false; });

        // タッチ操作（パン移動＆2本指ピンチズーム対応）
        canvas.addEventListener('touchstart', function(e) {
          if (e.touches.length === 1) {
            isDragging = true;
            dragMoved = false;
            lastMouseX = e.touches[0].clientX;
            lastMouseY = e.touches[0].clientY;
          } else if (e.touches.length === 2) {
            isDragging = false;
            initialPinchDist = Math.hypot(
              e.touches[0].clientX - e.touches[1].clientX,
              e.touches[0].clientY - e.touches[1].clientY
            );
          }
        }, { passive: false });

        canvas.addEventListener('touchmove', function(e) {
          e.preventDefault(); // 画面全体のスクロールを防止
          if (e.touches.length === 1 && isDragging) {
            var dx = e.touches[0].clientX - lastMouseX;
            var dy = e.touches[0].clientY - lastMouseY;
            if (Math.hypot(dx, dy) > 3) dragMoved = true;
            lastMouseX = e.touches[0].clientX;
            lastMouseY = e.touches[0].clientY;

            var cWorld = latLngToWorld(centerLat, centerLng, zoom);
            var nextCenter = worldToLatLng(cWorld.x - dx, cWorld.y - dy, zoom);
            centerLat = Math.max(-85, Math.min(85, nextCenter.lat));
            centerLng = nextCenter.lng;
            drawMap();
          } else if (e.touches.length === 2 && initialPinchDist) {
            var currentDist = Math.hypot(
              e.touches[0].clientX - e.touches[1].clientX,
              e.touches[0].clientY - e.touches[1].clientY
            );
            var scale = currentDist / initialPinchDist;
            
            if (zoomCooldown) return;
            
            // 指を広げた（ズームイン）/ 狭めた（ズームアウト）判定
            if (scale > 1.2 && zoom < 18) {
              zoom++;
              drawMap();
              initialPinchDist = currentDist;
              zoomCooldown = true;
              setTimeout(function(){ zoomCooldown = false; }, 250);
            } else if (scale < 0.8 && zoom > 11) {
              zoom--;
              drawMap();
              initialPinchDist = currentDist;
              zoomCooldown = true;
              setTimeout(function(){ zoomCooldown = false; }, 250);
            }
          }
        }, { passive: false });

        canvas.addEventListener('touchend', function(e) {
          if (e.touches.length < 2) initialPinchDist = null;
          if (e.touches.length === 0) isDragging = false;
        });

        // ホイール・トラックパッド操作の感度制限（暴走防止）
        canvas.addEventListener('wheel', function(e) {
          e.preventDefault();
          if (zoomCooldown) return;
          
          if (e.deltaY < -10 && zoom < 18) {
            zoom++;
            drawMap();
            zoomCooldown = true;
            setTimeout(function(){ zoomCooldown = false; }, 250); // 連続入力をブロック
          }
          else if (e.deltaY > 10 && zoom > 11) {
            zoom--;
            drawMap();
            zoomCooldown = true;
            setTimeout(function(){ zoomCooldown = false; }, 250);
          }
        }, { passive: false });

        canvas.addEventListener('click', function(e) {
          if (dragMoved || Object.keys(graphNodes).length === 0) return;
          var rect = canvas.getBoundingClientRect();
          var sx = e.clientX - rect.left;
          var sy = e.clientY - rect.top;

          var clickedEdge = null;
          var minEdgeDist = 12;
          for (var i = 0; i < graphEdges.length; i++) {
            var edge = graphEdges[i];
            var p1 = latLngToScreen(graphNodes[edge.from].lat, graphNodes[edge.from].lng);
            var p2 = latLngToScreen(graphNodes[edge.to].lat, graphNodes[edge.to].lng);
            var d = pointToSegmentDist(sx, sy, p1.x, p1.y, p2.x, p2.y);
            if (d < minEdgeDist) {
              minEdgeDist = d;
              clickedEdge = edge;
            }
          }

          var ll = screenToLatLng(sx, sy);
          var nearestId = findNearestNode(ll.lat, ll.lng);
          var nScreen = nearestId ? latLngToScreen(graphNodes[nearestId].lat, graphNodes[nearestId].lng) : null;
          var nodePixelDist = nScreen ? Math.hypot(sx - nScreen.x, sy - nScreen.y) : Infinity;

          if (nodePixelDist <= 18 && nearestId) {
            if (clickMode === 'start') {
              startNodeId = nearestId;
              clickMode = 'goal';
            } else {
              goalNodeId = nearestId;
              clickMode = 'start';
            }
            updateModeButtons();
            updateSimulation();
          } else if (clickedEdge) {
            showRoadDetail(clickedEdge);
          } else if (nearestId) {
            if (clickMode === 'start') {
              startNodeId = nearestId;
              clickMode = 'goal';
            } else {
              goalNodeId = nearestId;
              clickMode = 'start';
            }
            updateModeButtons();
            updateSimulation();
          }
        });

        // ボタン・スライダーイベント登録
        document.getElementById('fetchOsmBtn').addEventListener('click', loadOsmNetwork);
        document.getElementById('searchPlaceBtn').addEventListener('click', searchPlace);
        document.getElementById('placeInput').addEventListener('keydown', function(e) {
          if (e.key === 'Enter') searchPlace();
        });
        document.getElementById('zoomInBtn').addEventListener('click', function() {
          if (zoom < 18) { zoom++; drawMap(); }
        });
        document.getElementById('zoomOutBtn').addEventListener('click', function() {
          if (zoom > 11) { zoom--; drawMap(); }
        });
        document.getElementById('modeStart').addEventListener('click', function() {
          clickMode = 'start'; updateModeButtons();
        });
        document.getElementById('modeGoal').addEventListener('click', function() {
          clickMode = 'goal'; updateModeButtons();
        });

        document.getElementById('tileOsmBtn').addEventListener('click', function() {
          tileType = 'osm';
          document.getElementById('tileOsmBtn').classList.add('active');
          document.getElementById('tileGsiBtn').classList.remove('active');
          drawMap();
        });
        document.getElementById('tileGsiBtn').addEventListener('click', function() {
          tileType = 'gsi';
          document.getElementById('tileGsiBtn').classList.add('active');
          document.getElementById('tileOsmBtn').classList.remove('active');
          drawMap();
        });

        var sliderKeys = ['slope', 'traffic', 'width', 'bikelane', 'surface', 'signal'];
        for (var s = 0; s < sliderKeys.length; s++) {
          document.getElementById('w-' + sliderKeys[s]).addEventListener('input', updateSimulation);
        }

        document.getElementById('presetShortest').addEventListener('click', function() {
          for (var i = 0; i < sliderKeys.length; i++) {
            document.getElementById('w-' + sliderKeys[i]).value = 0;
          }
          updateSimulation();
        });
        document.getElementById('presetSafety').addEventListener('click', function() {
          document.getElementById('w-slope').value = 3.0;
          document.getElementById('w-traffic').value = 3.5;
          document.getElementById('w-width').value = 2.5;
          document.getElementById('w-bikelane').value = 4.0;
          document.getElementById('w-surface').value = 2.0;
          document.getElementById('w-signal').value = 0.5;
          updateSimulation();
        });
        document.getElementById('presetSpeed').addEventListener('click', function() {
          document.getElementById('w-slope').value = 1.5;
          document.getElementById('w-traffic').value = 1.0;
          document.getElementById('w-width').value = 0.5;
          document.getElementById('w-bikelane').value = 0.5;
          document.getElementById('w-surface').value = 1.0;
          document.getElementById('w-signal').value = 4.5;
          updateSimulation();
        });

        window.addEventListener('resize', drawMap);

        // 起動時にダミーデータを使わず、実際のOSMデータを自動取得して描画する
        setTimeout(function() {
          drawMap();
          loadOsmNetwork();
        }, 150);

      } catch (err) {
        setStatus('起動エラー: ' + err.message, 'error');
      }
    })();
  