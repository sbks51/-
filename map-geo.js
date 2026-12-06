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

