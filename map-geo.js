// 地理計算・座標変換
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

        // MapLibreの投影を使い、ベース地図と経路オーバーレイの座標を一致させる。
        function getMapBearingRadians() {
          return (typeof mapBearingHeading === 'number' && isFinite(mapBearingHeading))
            ? mapBearingHeading * Math.PI / 180
            : 0;
        }

        function latLngToScreen(lat, lng) {
          if (mapLibreMap && mapLibreReady) {
            var p = mapLibreMap.project([lng, lat]);
            return { x: p.x, y: p.y };
          }
          var cWorld = latLngToWorld(centerLat, centerLng, zoom);
          var pWorld = latLngToWorld(lat, lng, zoom);
          var dx = pWorld.x - cWorld.x;
          var dy = pWorld.y - cWorld.y;
          var angle = getMapBearingRadians();
          var cos = Math.cos(angle), sin = Math.sin(angle);
          return {
            x: canvas.width / 2 + dx * cos + dy * sin,
            y: canvas.height / 2 - dx * sin + dy * cos
          };
        }

        function screenToLatLng(sx, sy) {
          if (mapLibreMap && mapLibreReady) {
            var ll = mapLibreMap.unproject([sx, sy]);
            return { lat: ll.lat, lng: ll.lng };
          }
          var cWorld = latLngToWorld(centerLat, centerLng, zoom);
          var dx = sx - canvas.width / 2, dy = sy - canvas.height / 2;
          var angle = getMapBearingRadians();
          var cos = Math.cos(angle), sin = Math.sin(angle);
          var worldDx = dx * cos - dy * sin;
          var worldDy = dx * sin + dy * cos;
          return worldToLatLng(cWorld.x + worldDx, cWorld.y + worldDy, zoom);
        }

        function panMapByScreenDelta(dx, dy) {
          if (mapLibreMap && mapLibreReady) {
            var next = mapLibreMap.unproject([
              canvas.width / 2 - dx,
              canvas.height / 2 - dy
            ]);
            centerLat = Math.max(-85, Math.min(85, next.lat));
            centerLng = next.lng;
            return;
          }
          var cWorld = latLngToWorld(centerLat, centerLng, zoom);
          var angle = getMapBearingRadians();
          var cos = Math.cos(angle), sin = Math.sin(angle);
          var worldDx = dx * cos - dy * sin;
          var worldDy = dx * sin + dy * cos;
          var nextCenter = worldToLatLng(cWorld.x - worldDx, cWorld.y - worldDy, zoom);
          centerLat = Math.max(-85, Math.min(85, nextCenter.lat));
          centerLng = nextCenter.lng;
        }

        function getMapBounds() {
          var corners = [
            screenToLatLng(0, 0),
            screenToLatLng(canvas.width, 0),
            screenToLatLng(0, canvas.height),
            screenToLatLng(canvas.width, canvas.height)
          ];
          var south = 90, north = -90, west = 180, east = -180;
          for (var i = 0; i < corners.length; i++) {
            south = Math.min(south, corners[i].lat);
            north = Math.max(north, corners[i].lat);
            west = Math.min(west, corners[i].lng);
            east = Math.max(east, corners[i].lng);
          }
          return { south: south, west: west, north: north, east: east };
        }

