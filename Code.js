
/**
 * 自転車向けルートシミュレーター
 * Code.js 完全版
 *
 * 使用ファイル:
 *   index.html
 *   map.html
 *   style.html
 */

/**
 * Webアプリの入口
 * ?page=map なら map.html、それ以外は index.html を表示
 */
function doGet(e) {
  var page = (e && e.parameter && e.parameter.page === 'map')
    ? 'map'
    : 'index';

  var title = page === 'map'
    ? 'OSM道路網・地形連携ルートシミュレーター'
    : '重み付き最短経路問題 シミュレーター';

  return HtmlService
    .createTemplateFromFile(page)
    .evaluate()
    .setTitle(title)
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/**
 * HTMLファイルを読み込む
 *
 * 使用例:
 * <?!= include('style'); ?>
 */
function include(filename) {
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

    var url =
      'https://nominatim.openstreetmap.org/search' +
      '?format=jsonv2' +
      '&limit=1' +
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

    if (status !== 200) {
      return {
        ok: false,
        error: '地名検索サーバーとの通信に失敗しました。HTTP ' + status
      };
    }

    var results = JSON.parse(response.getContentText());

    if (!results || results.length === 0) {
      return {
        ok: false,
        error: '該当する場所が見つかりませんでした。'
      };
    }

    var place = results[0];

    return {
      ok: true,
      lat: Number(place.lat),
      lon: Number(place.lon),
      name: place.display_name || query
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

    var highwayFilter = '^(primary|secondary|tertiary|unclassified|residential|living_street|service|cycleway|path)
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
          ele: 0,
          hasSignal: !!signalMap[node.id]
        });
      }
    }

    if (!nodes.length || !ways.length) {
      return { ok: false, error: 'この範囲に道路データがありません。' };
    }

    var maxSamples = 35;
    var samples = [];
    if (nodes.length <= maxSamples) {
      samples = nodes.slice();
    } else {
      for (var si = 0; si < maxSamples; si++) {
        samples.push(nodes[Math.floor(si * (nodes.length - 1) / (maxSamples - 1))]);
      }
    }

    var requests = samples.map(function(sample) {
      return {
        url: 'https://cyberjapandata2.gsi.go.jp/general/dem/scripts/getelevation.php' +
          '?lon=' + encodeURIComponent(sample.lng) +
          '&lat=' + encodeURIComponent(sample.lat) +
          '&outtype=JSON',
        method: 'get',
        muteHttpExceptions: true
      };
    });

    var validSamples = [];
    if (requests.length) {
      try {
        var responses = UrlFetchApp.fetchAll(requests);
        for (var ri = 0; ri < responses.length; ri++) {
          try {
            if (responses[ri].getResponseCode() !== 200) continue;
            var elevationData = JSON.parse(responses[ri].getContentText());
            var elevation = Number(elevationData.elevation);
            if (isFinite(elevation) && elevation > -1000 && elevation < 10000) {
              validSamples.push({
                lat: samples[ri].lat,
                lng: samples[ri].lng,
                ele: elevation
              });
            }
          } catch (ignoreIndividualElevation) {}
        }
      } catch (ignoreElevationBatch) {
        console.warn('標高データの一括取得に失敗: ' + ignoreElevationBatch);
      }
    }

    if (validSamples.length) {
      for (var ni = 0; ni < nodes.length; ni++) {
        var target = nodes[ni];
        var nearest = validSamples[0];
        var minDistance = Infinity;
        for (var vi = 0; vi < validSamples.length; vi++) {
          var candidate = validSamples[vi];
          var latDiff = target.lat - candidate.lat;
          var lngDiff = (target.lng - candidate.lng) * Math.cos(target.lat * Math.PI / 180);
          var d2 = latDiff * latDiff + lngDiff * lngDiff;
          if (d2 < minDistance) {
            minDistance = d2;
            nearest = candidate;
          }
        }
        target.ele = nearest.ele;
      }
    }

    console.log('serverFetchMapData完了 nodes=' + nodes.length +
      ' ways=' + ways.length + ' radius=' + radius +
      ' elapsed=' + (Date.now() - startedAt) + 'ms');
    return { ok: true, nodes: nodes, ways: ways, radiusMeters: radius };
  } catch (error) {
    console.error('serverFetchMapData error: ' + error +
      '\n経過時間: ' + (Date.now() - startedAt) + ' ms');
    return { ok: false, error: error.message || String(error) };
  }
}
;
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
          ele: 0,
          hasSignal: !!signalMap[node.id]
        });
      }
    }

    if (!nodes.length || !ways.length) {
      return { ok: false, error: 'この範囲に道路データがありません。' };
    }

    var maxSamples = 35;
    var samples = [];
    if (nodes.length <= maxSamples) {
      samples = nodes.slice();
    } else {
      for (var si = 0; si < maxSamples; si++) {
        samples.push(nodes[Math.floor(si * (nodes.length - 1) / (maxSamples - 1))]);
      }
    }

    var requests = samples.map(function(sample) {
      return {
        url: 'https://cyberjapandata2.gsi.go.jp/general/dem/scripts/getelevation.php' +
          '?lon=' + encodeURIComponent(sample.lng) +
          '&lat=' + encodeURIComponent(sample.lat) +
          '&outtype=JSON',
        method: 'get',
        muteHttpExceptions: true
      };
    });

    var validSamples = [];
    if (requests.length) {
      try {
        var responses = UrlFetchApp.fetchAll(requests);
        for (var ri = 0; ri < responses.length; ri++) {
          try {
            if (responses[ri].getResponseCode() !== 200) continue;
            var elevationData = JSON.parse(responses[ri].getContentText());
            var elevation = Number(elevationData.elevation);
            if (isFinite(elevation) && elevation > -1000 && elevation < 10000) {
              validSamples.push({
                lat: samples[ri].lat,
                lng: samples[ri].lng,
                ele: elevation
              });
            }
          } catch (ignoreIndividualElevation) {}
        }
      } catch (ignoreElevationBatch) {
        console.warn('標高データの一括取得に失敗: ' + ignoreElevationBatch);
      }
    }

    if (validSamples.length) {
      for (var ni = 0; ni < nodes.length; ni++) {
        var target = nodes[ni];
        var nearest = validSamples[0];
        var minDistance = Infinity;
        for (var vi = 0; vi < validSamples.length; vi++) {
          var candidate = validSamples[vi];
          var latDiff = target.lat - candidate.lat;
          var lngDiff = (target.lng - candidate.lng) * Math.cos(target.lat * Math.PI / 180);
          var d2 = latDiff * latDiff + lngDiff * lngDiff;
          if (d2 < minDistance) {
            minDistance = d2;
            nearest = candidate;
          }
        }
        target.ele = nearest.ele;
      }
    }

    console.log('serverFetchMapData完了 nodes=' + nodes.length +
      ' ways=' + ways.length + ' radius=' + radius +
      ' elapsed=' + (Date.now() - startedAt) + 'ms');
    return { ok: true, nodes: nodes, ways: ways, radiusMeters: radius };
  } catch (error) {
    console.error('serverFetchMapData error: ' + error +
      '\n経過時間: ' + (Date.now() - startedAt) + ' ms');
    return { ok: false, error: error.message || String(error) };
  }
}
