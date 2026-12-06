// 地図タイル・道路・経路の描画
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
          var bearing = getMapBearingRadians();
          var absCos = Math.abs(Math.cos(bearing));
          var absSin = Math.abs(Math.sin(bearing));
          var coverageW = canvas.width * absCos + canvas.height * absSin;
          var coverageH = canvas.height * absCos + canvas.width * absSin;
          var topLeftX = cWorld.x - coverageW / 2;
          var topLeftY = cWorld.y - coverageH / 2;
          var minTx = Math.floor(topLeftX / TILE_SIZE);
          var maxTx = Math.floor((topLeftX + coverageW) / TILE_SIZE);
          var minTy = Math.floor(topLeftY / TILE_SIZE);
          var maxTy = Math.floor((topLeftY + coverageH) / TILE_SIZE);
          var maxTile = Math.pow(2, zoom);

          // 地図タイルのみ回転。操作UIや文字・マーカーは画面に対して水平に保つ。
          ctx.save();
          ctx.translate(canvas.width / 2, canvas.height / 2);
          ctx.rotate(-bearing);
          ctx.translate(-canvas.width / 2, -canvas.height / 2);
          for (var tx = minTx; tx <= maxTx; tx++) {
            for (var ty = minTy; ty <= maxTy; ty++) {
              if (ty < 0 || ty >= maxTile) continue;
              var wrappedTx = ((tx % maxTile) + maxTile) % maxTile;
              var img = getTileImage(tileType, zoom, wrappedTx, ty);
              var dx = tx * TILE_SIZE - topLeftX + (canvas.width - coverageW) / 2;
              var dy = ty * TILE_SIZE - topLeftY + (canvas.height - coverageH) / 2;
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
          ctx.restore();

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

          if (startPoint) {
            var spPin = latLngToScreen(startPoint.lat, startPoint.lng);
            drawPin(spPin.x, spPin.y, '#10b981', 'S');
          }
          if (goalPoint) {
            var gpPin = latLngToScreen(goalPoint.lat, goalPoint.lng);
            drawPin(gpPin.x, gpPin.y, '#ef4444', 'G');
          }

          // GPSで取得した現在地と位置精度を表示
          if (currentLocation) {
            var cp = latLngToScreen(currentLocation.lat, currentLocation.lng);
            var metersPerPixel = 156543.03392 * Math.cos(currentLocation.lat * Math.PI / 180) / Math.pow(2, zoom);
            // 位置情報の測定精度とは無関係に、現在地から半径100mの範囲を表示する
            var currentAreaRadius = 100 / Math.max(metersPerPixel, 0.01);
            ctx.beginPath();
            ctx.arc(cp.x, cp.y, currentAreaRadius, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(37, 99, 235, 0.16)';
            ctx.fill();
            ctx.strokeStyle = 'rgba(37, 99, 235, 0.55)';
            ctx.lineWidth = 2;
            ctx.stroke();
            // 方位矢印（北を0度として時計回り）
            if (typeof currentHeading === 'number' && isFinite(currentHeading)) {
              ctx.save();
              ctx.translate(cp.x, cp.y);
              // 矢印は地図の向きに対する端末の相対方位を示す。
              // ±15度以内では矢印だけが動き、範囲を超えると地図が追従して矢印が上に戻る。
              var appliedBearing = (typeof mapBearingHeading === 'number' && isFinite(mapBearingHeading))
                ? mapBearingHeading : 0;
              var arrowDelta = ((currentHeading - appliedBearing + 540) % 360) - 180;
              ctx.rotate(arrowDelta * Math.PI / 180);
              ctx.beginPath();
              ctx.moveTo(0, -34);
              ctx.lineTo(-9, -10);
              ctx.lineTo(0, -15);
              ctx.lineTo(9, -10);
              ctx.closePath();
              ctx.fillStyle = 'rgba(37, 99, 235, 0.92)';
              ctx.fill();
              ctx.strokeStyle = '#ffffff';
              ctx.lineWidth = 2;
              ctx.stroke();
              ctx.restore();
            }

            ctx.beginPath();
            ctx.arc(cp.x, cp.y, 9, 0, Math.PI * 2);
            ctx.fillStyle = '#2563eb';
            ctx.fill();
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 3;
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(cp.x, cp.y, 3, 0, Math.PI * 2);
            ctx.fillStyle = '#ffffff';
            ctx.fill();
          }
        }

