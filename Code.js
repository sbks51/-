
/**
 * 自転車向けルートシミュレーター
 * Code.js 完全版
 *
 * 使用ファイル:
 *   index.html
 *   map.html（旧振り分け用・現在は未使用）
 *   map-PC.html
 *   map-mobile.html
 *   map-style.html
 */

/**
 * Webアプリの入口
 * ?page=map は共通のレスポンシブ画面 map-PC.html を表示する。
 * map-style.html のメディアクエリが画面幅に応じてPC・スマホ表示を自動調整する。
 * 個別URLでは ?page=map-PC または ?page=map-mobile も指定できる。
 */
function doGet(e) {
  var requestedPage = e && e.parameter ? e.parameter.page : '';
  // The root /exec URL opens the bicycle navigation app. The legacy simulator remains available at ?page=index.
  var page = 'map-mobile';

  if (requestedPage === 'index') {
    page = 'index';
  } else if (requestedPage === 'map-PC' || requestedPage === 'map-mobile') {
    page = requestedPage;
  } else if (requestedPage === 'map') {
    // PC版・スマホ版はHTML構造が同一で、CSSが画面幅に応じて自動調整する。
    // リダイレクトを挟まず直接表示して、GAS iframe内の遷移失敗を防ぐ。
    page = 'map-PC';
  }

  var title = page === 'map-PC' || page === 'map-mobile'
    ? '自転車ルートナビ'
    : '重み付き最短経路問題 シミュレーター';

  var template = HtmlService.createTemplateFromFile(page);

  return template
    .evaluate()
    .setTitle(title)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}
/**
 * HTMLファイルを読み込む
 *
 * 使用例:
 * <?!= include('style'); ?>
 */
function include(filename) {
  var allowedFiles = ['style', 'map-style', 'script_algorithm', 'index-script', 'map-geo-script', 'map-render-script', 'map-routing-script', 'map-ui-script', 'map-script', 'briefing3d-script'];
  filename = String(filename || '').trim();

  if (allowedFiles.indexOf(filename) === -1) {
    throw new Error('読み込みが許可されていないHTMLファイルです。');
  }

  return HtmlService
    .createHtmlOutputFromFile(filename)
    .getContent();
}


/**
 * 地名検索
 * OpenStreetMap Nominatimを使用
 *
 * 戻り値:
 *   {ok:true, lat:緯度, lon:経度, name:地名}
 */
function serverSearchPlace(query) {
  try {
    query = String(query || '').trim();

    if (!query) {
      return {
        ok: false,
        error: '検索する地名を入力してください。'
      };
    }

    // Cache successful searches for six hours to speed up repeat destinations and
    // avoid unnecessary requests to the public Nominatim service.
    var normalizedQuery = query.replace(/\s+/g, ' ').toLowerCase();
    var placeCacheKey = 'place_search_v1_' + Utilities.base64EncodeWebSafe(
      Utilities.computeDigest(
        Utilities.DigestAlgorithm.SHA_256,
        normalizedQuery,
        Utilities.Charset.UTF_8
      )
    ).replace(/=+$/, '');

    try {
      var cachedPlaceJson = CacheService.getScriptCache().get(placeCacheKey);
      if (cachedPlaceJson) {
        var cachedPlaces = JSON.parse(cachedPlaceJson);
        if (Array.isArray(cachedPlaces) && cachedPlaces.length > 0) {
          return { ok: true, places: cachedPlaces };
        }
      }
    } catch (ignorePlaceCacheRead) {
      console.warn('地名検索キャッシュを読み込めません: ' + ignorePlaceCacheRead);
    }

    var url =
      'https://nominatim.openstreetmap.org/search' +
      '?format=jsonv2' +
      '&limit=5' +
      '&accept-language=ja' +
      '&q=' + encodeURIComponent(query);

    var response = UrlFetchApp.fetch(url, {
      method: 'get',
      headers: {
        'User-Agent': 'CyclingRouteSimulator/1.0'
      },
      muteHttpExceptions: true
    });

    var status = response.getResponseCode();
    var responseText = response.getContentText();

    if (status !== 200) {
      // HTTP 629など通常と異なる応答の発生元を切り分けるため、
      // 実行ログにURL・主要レスポンスヘッダー・本文の先頭を記録する。
      var allResponseHeaders = response.getAllHeaders() || {};
      var diagnosticHeaders = {};
      Object.keys(allResponseHeaders).forEach(function(headerName) {
        if (/^(server|date|content-type|retry-after|via|location|www-authenticate|x-request-id|x-cache|cf-ray)$/i.test(headerName)) {
          diagnosticHeaders[headerName] = allResponseHeaders[headerName];
        }
      });

      console.error('Nominatim HTTP error diagnostics: ' + JSON.stringify({
        status: status,
        url: url,
        headers: diagnosticHeaders,
        responseBody: responseText.substring(0, 2000)
      }));

      return {
        ok: false,
        error: '地名検索サーバーとの通信に失敗しました。HTTP ' + status
      };
    }

    var results = JSON.parse(responseText);

    if (!results || results.length === 0) {
      return {
        ok: false,
        error: '該当する場所が見つかりませんでした。'
      };
    }

    var places = results.map(function(place) {
      return {
        lat: Number(place.lat),
        lon: Number(place.lon),
        name: place.display_name || query,
        type: place.type || ''
      };
    }).filter(function(place) {
      return isFinite(place.lat) && isFinite(place.lon);
    });

    if (places.length > 0) {
      try {
        CacheService.getScriptCache().put(placeCacheKey, JSON.stringify(places), 21600);
      } catch (ignorePlaceCacheWrite) {
        console.warn('地名検索キャッシュを書き込めません: ' + ignorePlaceCacheWrite);
      }
    }

    return {
      ok: places.length > 0,
      places: places,
      error: places.length ? null : '該当する場所が見つかりませんでした。'
    };

  } catch (error) {
    console.error('serverSearchPlace error: ' + error);

    return {
      ok: false,
      error: '地名検索中にエラーが発生しました: ' + error.message
    };
  }
}



/**
 * 出発地・目的地を結ぶ帯状範囲からOSM道路データを取得する。
 * radiusMeters は経路候補帯の半幅。接続できない場合はクライアント側で拡張する。
 */
function serverFetchMapData(route) {
  var startedAt = Date.now();
  try {
    if (!route || !route.start || !route.goal) {
      throw new Error('出発地と目的地を指定してください。');
    }

    var sLat = Number(route.start.lat);
    var sLng = Number(route.start.lng);
    var gLat = Number(route.goal.lat);
    var gLng = Number(route.goal.lng);
    var radius = Number(route.radiusMeters || 500);

    if (![sLat, sLng, gLat, gLng, radius].every(isFinite) ||
        Math.abs(sLat) > 85 || Math.abs(gLat) > 85 ||
        Math.abs(sLng) > 180 || Math.abs(gLng) > 180 ||
        radius < 100 || radius > 3000) {
      throw new Error('地点または取得範囲の指定が不正です。');
    }

    // Cache compact successful road graphs across app sessions to avoid repeating
    // Overpass and elevation requests for the same endpoints and search radius.
    var routeCacheKey = 'route_graph_v1_' + [
      sLat.toFixed(5), sLng.toFixed(5),
      gLat.toFixed(5), gLng.toFixed(5),
      radius.toFixed(2)
    ].join('_');
    try {
      var cachedRouteJson = CacheService.getScriptCache().get(routeCacheKey);
      if (cachedRouteJson) {
        var cachedRoute = JSON.parse(cachedRouteJson);
        if (cachedRoute && cachedRoute.ok === true &&
            Array.isArray(cachedRoute.nodes) && Array.isArray(cachedRoute.ways)) {
          console.log('serverFetchMapData cache hit elapsed=' + (Date.now() - startedAt) + 'ms');
          return cachedRoute;
        }
      }
    } catch (ignoreRouteCacheRead) {
      console.warn('経路データキャッシュを読み込めません: ' + ignoreRouteCacheRead);
    }

    var meanLat = (sLat + gLat) / 2;
    var meterPerLng = 111320 * Math.cos(meanLat * Math.PI / 180);
    var meterPerLat = 110540;
    var sx = sLng * meterPerLng;
    var sy = sLat * meterPerLat;
    var gx = gLng * meterPerLng;
    var gy = gLat * meterPerLat;
    var dx = gx - sx;
    var dy = gy - sy;
    var length = Math.sqrt(dx * dx + dy * dy);
    var px, py;

    if (length < 1) {
      px = radius;
      py = 0;
    } else {
      px = -dy / length * radius;
      py = dx / length * radius;
    }

    function toLatLng(x, y) {
      return { lat: y / meterPerLat, lng: x / meterPerLng };
    }

    var corners = [
      toLatLng(sx + px, sy + py),
      toLatLng(gx + px, gy + py),
      toLatLng(gx - px, gy - py),
      toLatLng(sx - px, sy - py)
    ];
    var poly = corners.map(function(p) {
      return p.lat.toFixed(6) + ' ' + p.lng.toFixed(6);
    }).join(' ');

    var highwayFilter = '^(primary|secondary|tertiary|unclassified|residential|living_street|service|cycleway|path)';
    var overpassQuery =
      '[out:json][timeout:20];' +
      '(' +
        'way["highway"~"' + highwayFilter + '"](poly:"' + poly + '");' +
        'node["highway"="traffic_signals"](poly:"' + poly + '");' +
      ');' +
      '(._;>;);' +
      'out body;';

    var overpassUrl = 'https://ovp.dresel.systems/api-as/interpreter';
    console.log('Overpass帯状取得開始 radius=' + radius + 'm');

    var overpassResponse = UrlFetchApp.fetch(overpassUrl, {
      method: 'post',
      payload: { data: overpassQuery },
      headers: { 'User-Agent': 'CyclingRouteSimulator/1.0' },
      muteHttpExceptions: true
    });

    var status = overpassResponse.getResponseCode();
    if (status !== 200) {
      throw new Error('Overpass APIの応答エラー: HTTP ' + status);
    }

    var osmData = JSON.parse(overpassResponse.getContentText());
    if (!osmData || !osmData.elements) {
      throw new Error('OSMデータの形式が正しくありません。');
    }

    var nodeMap = {};
    var signalMap = {};
    var ways = [];
    var usedNodeIds = {};

    for (var i = 0; i < osmData.elements.length; i++) {
      var element = osmData.elements[i];
      if (element.type === 'node') {
        nodeMap[element.id] = {
          id: element.id,
          lat: element.lat,
          lng: element.lon
        };
        if (element.tags && element.tags.highway === 'traffic_signals') {
          signalMap[element.id] = true;
        }
      } else if (element.type === 'way' && element.nodes && element.nodes.length >= 2) {
        ways.push({ id: element.id, nodes: element.nodes, tags: element.tags || {} });
        for (var j = 0; j < element.nodes.length; j++) {
          usedNodeIds[element.nodes[j]] = true;
        }
      }
    }

    var nodes = [];
    for (var nodeId in usedNodeIds) {
      if (Object.prototype.hasOwnProperty.call(usedNodeIds, nodeId) && nodeMap[nodeId]) {
        var node = nodeMap[nodeId];
        nodes.push({
          id: node.id,
          lat: node.lat,
          lng: node.lng,
          ele: null,
          eleSource: 'unavailable',
          hasSignal: !!signalMap[node.id]
        });
      }
    }

    if (!nodes.length || !ways.length) {
      return { ok: false, error: 'この範囲に道路データがありません。' };
    }

    // OSM ID順ではなく、道路網全体に空間的に分散するよう標高取得地点を選ぶ。
    // 35地点に制限し、GSI標高APIへの同時リクエスト数を抑える。
    var maxSamples = 35;
    var samples = [];

    if (nodes.length <= maxSamples) {
      samples = nodes.slice();
    } else {
      var meanLat = nodes.reduce(function(sum, node) { return sum + node.lat; }, 0) / nodes.length;
      var lngScale = Math.cos(meanLat * Math.PI / 180);
      var centroidX = 0;
      var centroidY = 0;

      nodes.forEach(function(node) {
        centroidX += node.lng * lngScale;
        centroidY += node.lat;
      });
      centroidX /= nodes.length;
      centroidY /= nodes.length;

      var selected = new Array(nodes.length).fill(false);
      var minDistanceSquared = new Array(nodes.length).fill(Infinity);

      for (var si = 0; si < maxSamples; si++) {
        var nextIndex = -1;
        var farthestDistanceSquared = -1;

        if (si === 0) {
          for (var ni = 0; ni < nodes.length; ni++) {
            var firstX = nodes[ni].lng * lngScale;
            var firstY = nodes[ni].lat;
            var firstDistanceSquared =
              Math.pow(firstX - centroidX, 2) + Math.pow(firstY - centroidY, 2);
            if (firstDistanceSquared > farthestDistanceSquared) {
              farthestDistanceSquared = firstDistanceSquared;
              nextIndex = ni;
            }
          }
        } else {
          var lastSample = nodes[samples[samples.length - 1]._sampleIndex];
          var lastX = lastSample.lng * lngScale;
          var lastY = lastSample.lat;

          for (var ni2 = 0; ni2 < nodes.length; ni2++) {
            if (selected[ni2]) continue;
            var x = nodes[ni2].lng * lngScale;
            var y = nodes[ni2].lat;
            var distanceSquared =
              Math.pow(x - lastX, 2) + Math.pow(y - lastY, 2);
            minDistanceSquared[ni2] = Math.min(minDistanceSquared[ni2], distanceSquared);
            if (minDistanceSquared[ni2] > farthestDistanceSquared) {
              farthestDistanceSquared = minDistanceSquared[ni2];
              nextIndex = ni2;
            }
          }
        }

        if (nextIndex < 0 || (si > 0 && farthestDistanceSquared <= 0)) break;
        selected[nextIndex] = true;
        var selectedNode = nodes[nextIndex];
        // 配列インデックスは選択処理用に一時保存し、API送信時には通常の座標だけを使う。
        samples.push({
          id: selectedNode.id,
          lat: selectedNode.lat,
          lng: selectedNode.lng,
          _sampleIndex: nextIndex
        });
      }
      samples = samples.map(function(sample) {
        return { id: sample.id, lat: sample.lat, lng: sample.lng };
      });
    }

    var validSamples = [];
    var cacheKeys = samples.map(function(sample) {
      return 'elevation_v1_' + sample.lat.toFixed(6) + '_' + sample.lng.toFixed(6);
    });
    var cachedElevations = {};
    try {
      cachedElevations = CacheService.getScriptCache().getAll(cacheKeys) || {};
    } catch (ignoreElevationCacheRead) {
      console.warn('標高キャッシュを読み込めません: ' + ignoreElevationCacheRead);
    }

    var requests = [];
    var requestSampleIndexes = [];
    for (var si2 = 0; si2 < samples.length; si2++) {
      var cachedElevation = cachedElevations[cacheKeys[si2]];
      if (cachedElevation !== null && cachedElevation !== undefined && cachedElevation !== '') {
        var parsedCachedElevation = Number(cachedElevation);
        if (isFinite(parsedCachedElevation) &&
            parsedCachedElevation > -1000 && parsedCachedElevation < 10000) {
          validSamples.push({
            lat: samples[si2].lat,
            lng: samples[si2].lng,
            ele: parsedCachedElevation
          });
          continue;
        }
      }

      requests.push({
        url: 'https://cyberjapandata2.gsi.go.jp/general/dem/scripts/getelevation.php' +
          '?lon=' + encodeURIComponent(samples[si2].lng) +
          '&lat=' + encodeURIComponent(samples[si2].lat) +
          '&outtype=JSON',
        method: 'get',
        muteHttpExceptions: true
      });
      requestSampleIndexes.push(si2);
    }

    if (requests.length) {
      try {
        var responses = UrlFetchApp.fetchAll(requests);
        for (var ri = 0; ri < responses.length; ri++) {
          try {
            if (responses[ri].getResponseCode() !== 200) continue;
            var elevationData = JSON.parse(responses[ri].getContentText());
            var rawElevation = elevationData && elevationData.elevation;
            if (rawElevation === null || rawElevation === undefined || rawElevation === '') continue;
            var elevation = Number(rawElevation);
            if (isFinite(elevation) && elevation > -1000 && elevation < 10000) {
              var sampleIndex = requestSampleIndexes[ri];
              validSamples.push({
                lat: samples[sampleIndex].lat,
                lng: samples[sampleIndex].lng,
                ele: elevation
              });
              try {
                CacheService.getScriptCache().put(cacheKeys[sampleIndex], String(elevation), 21600);
              } catch (ignoreElevationCacheWrite) {}
            }
          } catch (ignoreIndividualElevation) {}
        }
      } catch (ignoreElevationBatch) {
        console.warn('標高データの一括取得に失敗: ' + ignoreElevationBatch);
      }
    }
    console.log('標高サンプル cacheHits=' + (samples.length - requests.length) +
      ' fetched=' + requests.length);

    // 3地点以上の標高が得られた場合、近傍4地点の逆距離加重法で補間する。
    // 標高が1～2地点しか得られない場合は、未取得地点を平坦と誤認させないため補間しない。
    var minimumElevationSamples = 3;
    var maxInterpolationDistance = 1500;
    var interpolatedNodeCount = 0;
    var unavailableNodeCount = 0;

    for (var ni3 = 0; ni3 < nodes.length; ni3++) {
      var target = nodes[ni3];
      var nearestSamples = [];
      var exactSample = null;

      for (var vi = 0; vi < validSamples.length; vi++) {
        var candidate = validSamples[vi];
        var meanTargetLat = (target.lat + candidate.lat) / 2;
        var latMeters = (target.lat - candidate.lat) * 110540;
        var lngMeters = (target.lng - candidate.lng) *
          111320 * Math.cos(meanTargetLat * Math.PI / 180);
        var distanceSquaredMeters = latMeters * latMeters + lngMeters * lngMeters;

        if (distanceSquaredMeters <= 0.25) {
          exactSample = candidate;
          break;
        }

        var insertionIndex = nearestSamples.length;
        while (insertionIndex > 0 &&
               nearestSamples[insertionIndex - 1].distanceSquared > distanceSquaredMeters) {
          insertionIndex--;
        }
        nearestSamples.splice(insertionIndex, 0, {
          sample: candidate,
          distanceSquared: distanceSquaredMeters
        });
        if (nearestSamples.length > 4) nearestSamples.pop();
      }

      if (exactSample) {
        target.ele = exactSample.ele;
        target.eleSource = 'sample';
        continue;
      }

      if (validSamples.length < minimumElevationSamples || !nearestSamples.length ||
          Math.sqrt(nearestSamples[0].distanceSquared) > maxInterpolationDistance) {
        unavailableNodeCount++;
        continue;
      }

      var weightedElevation = 0;
      var totalWeight = 0;
      for (var wi = 0; wi < nearestSamples.length; wi++) {
        var inverseDistanceWeight = 1 / nearestSamples[wi].distanceSquared;
        weightedElevation += nearestSamples[wi].sample.ele * inverseDistanceWeight;
        totalWeight += inverseDistanceWeight;
      }

      if (totalWeight > 0) {
        target.ele = weightedElevation / totalWeight;
        target.eleSource = 'interpolated';
        interpolatedNodeCount++;
      } else {
        unavailableNodeCount++;
      }
    }

    var elevationSampleCount = validSamples.length;

    console.log('serverFetchMapData完了 nodes=' + nodes.length +
      ' ways=' + ways.length + ' radius=' + radius +
      ' elapsed=' + (Date.now() - startedAt) + 'ms');
    var successfulResult = {
      ok: true,
      nodes: nodes,
      ways: ways,
      radiusMeters: radius,
      elevationSampleCount: elevationSampleCount,
      elevationInterpolatedNodeCount: interpolatedNodeCount,
      elevationUnavailableNodeCount: unavailableNodeCount
    };

    // CacheService has a per-item size limit; skip larger road networks safely.
    try {
      var resultJson = JSON.stringify(successfulResult);
      if (Utilities.newBlob(resultJson, 'application/json').getBytes().length < 80000) {
        CacheService.getScriptCache().put(routeCacheKey, resultJson, 1800);
      }
    } catch (ignoreRouteCacheWrite) {
      console.warn('経路データキャッシュを書き込めません: ' + ignoreRouteCacheWrite);
    }

    return successfulResult;
  } catch (error) {
    console.error('serverFetchMapData error: ' + error +
      '\n経過時間: ' + (Date.now() - startedAt) + ' ms');
    return { ok: false, error: error.message || String(error) };
  }
}
