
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
 * 施設カテゴリ検索用のOSMタグ定義。
 * Nominatimは固有名詞検索が中心のため、カテゴリ語はOverpass APIでタグ検索する。
 */
function getPlaceCategorySearchConfig(query) {
  var normalized = String(query || '').toLowerCase().replace(/[\s　]+/g, '');
  var definitions = [
    { terms: ['駅', 'えき', 'station'], label: '駅', tags: [['railway', 'station'], ['public_transport', 'station']] },
    { terms: ['コンビニ', 'コンビニエンスストア', 'conveniencestore'], label: 'コンビニ', tags: [['shop', 'convenience']] },
    { terms: ['スーパー', 'スーパーマーケット', 'supermarket'], label: 'スーパー', tags: [['shop', 'supermarket']] },
    { terms: ['病院', 'hospital'], label: '病院', tags: [['amenity', 'hospital']] },
    { terms: ['学校', 'school'], label: '学校', tags: [['amenity', 'school'], ['amenity', 'university'], ['amenity', 'college']] },
    { terms: ['公園', 'park'], label: '公園', tags: [['leisure', 'park']] }
  ];
  for (var i = 0; i < definitions.length; i++) {
    if (definitions[i].terms.indexOf(normalized) !== -1) return definitions[i];
  }
  return null;
}

/**
 * 指定地点の周辺から、OSMタグに一致する施設を検索する。
 */
function searchPlaceCategory(config, focusLat, focusLon, maxDistanceMeters, focusSource) {
  try {
    var radius = Math.max(1000, Math.min(50000, Math.round(maxDistanceMeters)));
    var statements = [];
    config.tags.forEach(function(tag) {
      var key = tag[0].replace(/[^a-z_]/g, '');
      var value = tag[1].replace(/[^a-z_]/g, '');
      statements.push('nwr(around:' + radius + ',' + focusLat + ',' + focusLon + ')["' + key + '"="' + value + '"];');
    });
    var overpassQuery = '[out:json][timeout:20];(' + statements.join('') + ' );out center qt 300;';
    // 公開Overpassサーバーは一時的な停止・接続拒否があり得るため、代替先へ順に接続する。
    var overpassEndpoints = [
      'https://overpass.private.coffee/api/interpreter',
      'https://overpass-api.de/api/interpreter'
    ];
    var response = null;
    var connectionErrors = [];
    for (var endpointIndex = 0; endpointIndex < overpassEndpoints.length; endpointIndex++) {
      try {
        response = UrlFetchApp.fetch(overpassEndpoints[endpointIndex], {
          method: 'post',
          contentType: 'application/x-www-form-urlencoded; charset=UTF-8',
          payload: 'data=' + encodeURIComponent(overpassQuery),
          headers: { 'User-Agent': 'CyclingRouteSimulator/1.0' },
          muteHttpExceptions: true
        });
        // HTTP応答が返った場合は、そのサーバーの応答を解析する。
        break;
      } catch (endpointError) {
        connectionErrors.push(overpassEndpoints[endpointIndex] + ': ' + endpointError.message);
        console.warn('Overpass endpoint connection failed: ' + connectionErrors[connectionErrors.length - 1]);
      }
    }
    if (!response) {
      console.error('All Overpass endpoints failed: ' + connectionErrors.join(' | '));
      return {
        ok: false,
        error: '施設検索サーバーに接続できませんでした。時間をおいて再検索してください。'
      };
    }
    var status = response.getResponseCode();
    var responseText = response.getContentText();
    if (status !== 200) {
      console.error('Overpass category search failed: ' + JSON.stringify({
        status: status,
        category: config.label,
        responseBody: responseText.substring(0, 1000)
      }));
      return { ok: false, error: '施設カテゴリ検索サーバーとの通信に失敗しました。HTTP ' + status };
    }

    var data = JSON.parse(responseText);
    var elements = data && Array.isArray(data.elements) ? data.elements : [];
    var places = [];
    var seen = Object.create(null);
    elements.forEach(function(element) {
      var tags = element.tags || {};
      var lat = Number(element.lat != null ? element.lat : element.center && element.center.lat);
      var lon = Number(element.lon != null ? element.lon : element.center && element.center.lon);
      if (!isFinite(lat) || !isFinite(lon)) return;

      var dLat = (lat - focusLat) * 110540;
      var dLon = (lon - focusLon) * 111320 * Math.cos((lat + focusLat) * Math.PI / 360);
      var distanceMeters = Math.round(Math.sqrt(dLat * dLat + dLon * dLon));
      if (distanceMeters > maxDistanceMeters) return;

      var name = String(tags['name:ja'] || tags.name || tags.official_name || tags.short_name || (config.label + '（名称未登録）')).trim();
      var identity = String(element.type || '') + ':' + String(element.id || '');
      if (seen[identity]) return;
      seen[identity] = true;

      var areaParts = [];
      [tags['addr:suburb'], tags['addr:city'], tags['addr:town'], tags['addr:village'], tags['addr:state']].forEach(function(value) {
        value = String(value || '').trim();
        if (value && areaParts.indexOf(value) === -1) areaParts.push(value);
      });
      places.push({
        lat: lat,
        lon: lon,
        name: name,
        displayName: areaParts.length ? name + ', ' + areaParts.join('・') : name,
        area: areaParts.join('・') || '周辺施設',
        typeLabel: config.label,
        distanceMeters: distanceMeters,
        distanceFrom: focusSource,
        osmType: element.type,
        osmId: element.id
      });
    });

    places.sort(function(a, b) {
      return a.distanceMeters - b.distanceMeters || a.name.localeCompare(b.name, 'ja');
    });
    places = places.slice(0, 10);
    if (!places.length) {
      return { ok: false, error: '指定地点から' + Math.round(maxDistanceMeters / 1000) + 'km以内に' + config.label + 'が見つかりませんでした。地図を移動して再検索してください。' };
    }
    return { ok: true, places: places };
  } catch (error) {
    console.error('searchPlaceCategory error: ' + error);
    return { ok: false, error: '施設カテゴリ検索中にエラーが発生しました: ' + error.message };
  }
}

/**
 * 地名検索
 * OpenStreetMap Nominatimを使用
 *
 * 戻り値:
 *   {ok:true, lat:緯度, lon:経度, name:地名}
 */
function serverSearchPlace(query, focus, maxDistanceMeters) {
  try {
    query = String(query || '').trim();
    if (!query) return { ok: false, error: '検索する地名・施設名を入力してください。' };

    // 現在地または地図中心を検索の優先地域として使う（範囲外の候補も検索対象）。
    var focusLat = focus ? Number(focus.lat) : NaN;
    var focusLon = focus ? Number(focus.lon) : NaN;
    var hasFocus = isFinite(focusLat) && isFinite(focusLon) &&
      Math.abs(focusLat) <= 85 && Math.abs(focusLon) <= 180;
    var focusSource = focus && focus.source === 'current' ? '現在地' : '地図中心';
    maxDistanceMeters = Number(maxDistanceMeters);
    if (!isFinite(maxDistanceMeters) || maxDistanceMeters <= 0) maxDistanceMeters = 30000;

    // 地域ごとにキャッシュを分け、別の地域で同じ語を検索した際に候補が混ざらないようにする。
    var normalizedQuery = query.replace(/\s+/g, ' ').trim().toLowerCase();
    var focusKey = hasFocus
      ? focusLat.toFixed(3) + '_' + focusLon.toFixed(3)
      : 'global';
    var placeCacheKey = 'place_search_v3_' + Utilities.base64EncodeWebSafe(
      Utilities.computeDigest(
        Utilities.DigestAlgorithm.SHA_256,
        normalizedQuery + '|' + focusKey,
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
        if (cachedPlaces && cachedPlaces.ok === false && cachedPlaces.error) {
          return cachedPlaces;
        }
      }
    } catch (ignorePlaceCacheRead) {
      console.warn('地名検索キャッシュを読み込めません: ' + ignorePlaceCacheRead);
    }

    // 「駅」「コンビニ」などのカテゴリ語は、施設名ではなくOSMタグから周辺検索する。
    var categoryConfig = getPlaceCategorySearchConfig(query);
    if (categoryConfig) {
      if (!hasFocus) {
        return { ok: false, error: '周辺施設を検索するには、現在地を取得するか地図を移動してください。' };
      }
      var categoryResult = searchPlaceCategory(categoryConfig, focusLat, focusLon, maxDistanceMeters, focusSource);
      try {
        if (categoryResult.ok) {
          CacheService.getScriptCache().put(placeCacheKey, JSON.stringify(categoryResult.places), 21600);
        } else if (categoryResult.error && categoryResult.error.indexOf('見つかりませんでした') !== -1) {
          CacheService.getScriptCache().put(placeCacheKey, JSON.stringify(categoryResult), 60);
        }
      } catch (ignoreCategoryCacheWrite) {
        console.warn('施設カテゴリ検索キャッシュを書き込めません: ' + ignoreCategoryCacheWrite);
      }
      return categoryResult;
    }

    var params = [
      'format=jsonv2',
      'limit=5',
      'addressdetails=1',
      'dedupe=1',
      'accept-language=ja',
      'q=' + encodeURIComponent(query)
    ];
    if (hasFocus) {
      // 約30km四方を優先表示。boundedは指定せず、遠方の同名候補も残す。
      var latSpan = 0.14;
      var lonSpan = 0.14 / Math.max(0.2, Math.cos(focusLat * Math.PI / 180));
      params.push('viewbox=' + [
        focusLon - lonSpan,
        focusLat + latSpan,
        focusLon + lonSpan,
        focusLat - latSpan
      ].join(','));
    }

    var url = 'https://nominatim.openstreetmap.org/search?' + params.join('&');
    var response = UrlFetchApp.fetch(url, {
      method: 'get',
      headers: { 'User-Agent': 'CyclingRouteSimulator/1.0' },
      muteHttpExceptions: true
    });

    var status = response.getResponseCode();
    var responseText = response.getContentText();
    if (status !== 200) {
      // HTTP 629など通常と異なる応答の発生元を切り分ける診断ログ。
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
    if (!Array.isArray(results) || results.length === 0) {
      var noResults = { ok: false, error: '候補が見つかりませんでした。地名を少し具体的にするか、別の表記で検索してください。' };
      try { CacheService.getScriptCache().put(placeCacheKey, JSON.stringify(noResults), 60); } catch (ignoreEmptyCache) {}
      return noResults;
    }

    var typeLabels = {
      city: '市', town: '町', village: '村', suburb: '地区', neighbourhood: '近隣地区',
      school: '学校', university: '大学', college: '学校', hospital: '病院',
      restaurant: '飲食店', cafe: 'カフェ', fast_food: '飲食店',
      convenience: 'コンビニ', supermarket: 'スーパー', station: '駅',
      railway: '鉄道施設', bus_stop: 'バス停', park: '公園',
      library: '図書館', pharmacy: '薬局', post_office: '郵便局',
      house: '建物', residential: '住宅地', road: '道路',
      administrative: '行政区域', attraction: '観光スポット'
    };

    function appendUnique(parts, value) {
      value = String(value || '').trim();
      if (value && parts.indexOf(value) === -1) parts.push(value);
    }

    var places = [];
    var seen = Object.create(null);
    results.forEach(function(place) {
      var lat = Number(place.lat);
      var lon = Number(place.lon);
      if (!isFinite(lat) || !isFinite(lon)) return;

      var displayName = String(place.display_name || '').trim();
      var address = place.address || {};
      var name = String(place.name || displayName.split(',')[0] || '名称不明').trim();
      var identity = place.osm_type && place.osm_id
        ? String(place.osm_type) + ':' + String(place.osm_id)
        : name.toLowerCase() + ':' + lat.toFixed(5) + ':' + lon.toFixed(5);
      if (seen[identity]) return;
      seen[identity] = true;

      var areaParts = [];
      appendUnique(areaParts, address.neighbourhood || address.quarter || address.suburb || address.city_district);
      appendUnique(areaParts, address.city || address.town || address.village || address.municipality || address.county);
      appendUnique(areaParts, address.state);
      if (!areaParts.length) {
        appendUnique(areaParts, displayName.split(',').slice(1, 4).join('・'));
      }

      var typeKey = String(place.type || place.addresstype || place.category || '').toLowerCase();
      var categoryKey = String(place.category || '').toLowerCase();
      var typeLabel = typeLabels[typeKey] || typeLabels[categoryKey] || place.type || place.category || '場所';
      var distanceMeters = null;
      if (hasFocus) {
        var dLat = (lat - focusLat) * 110540;
        var dLon = (lon - focusLon) * 111320 * Math.cos((lat + focusLat) * Math.PI / 360);
        distanceMeters = Math.round(Math.sqrt(dLat * dLat + dLon * dLon));
      }

      places.push({
        lat: lat,
        lon: lon,
        name: name,
        displayName: displayName || name,
        area: areaParts.join('・') || '所在地情報なし',
        typeLabel: String(typeLabel),
        distanceMeters: distanceMeters,
        distanceFrom: hasFocus ? focusSource : ''
      });
    });

    if (hasFocus) places = places.filter(function(place) { return place.distanceMeters !== null && place.distanceMeters <= maxDistanceMeters; });
    if (!places.length) {
      var noNearbyResults = { ok: false, error: '指定地点から30km以内に候補が見つかりませんでした。地名を具体的にするか、地図を移動して再検索してください。' };
      try { CacheService.getScriptCache().put(placeCacheKey, JSON.stringify(noNearbyResults), 60); } catch (ignoreNearbyCache) {}
      return noNearbyResults;
    }

    try {
      CacheService.getScriptCache().put(placeCacheKey, JSON.stringify(places), 21600);
    } catch (ignorePlaceCacheWrite) {
      console.warn('地名検索キャッシュを書き込めません: ' + ignorePlaceCacheWrite);
    }

    return { ok: true, places: places };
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
