// 地図操作・画面UI
var isDragging = false;
var dragMoved = false;
var lastMouseX = 0;
var lastMouseY = 0;
var initialPinchDist = null;
var zoomCooldown = false;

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

function initMapUI() {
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
}
