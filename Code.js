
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
 * OSM道路データと標高データを取得
 *
 * 引数:
 *   {
 *     south: 南端の緯度,
 *     west: 西端の経度,
 *     north: 北端の緯度,
 *     east: 東端の経度
 *   }
 *
 * 戻り値:
 *   {
 *     ok: true,
 *     nodes: [{id, lat, lng, ele, hasSignal}, ...],
 *     ways: [{id, nodes, tags}, ...]
 *   }
 */
function serverFetchMapData(bounds) {
  var startedAt = Date.now();

  try {
    // ----------------------------------------
    // 1. 範囲の検証
    // ----------------------------------------

    if (!bounds) {
      throw new Error('地図範囲が指定されていません。');
    }

    var south = Number(bounds.south);
    var west = Number(bounds.west);
    var north = Number(bounds.north);
    var east = Number(bounds.east);

    if (
      !isFinite(south) ||
      !isFinite(west) ||
      !isFinite(north) ||
      !isFinite(east)
    ) {
      throw new Error('地図範囲の座標が不正です。');
    }

    if (
      south < -90 || north > 90 ||
      west < -180 || east > 180 ||
      south >= north || west >= east
    ) {
      throw new Error('地図範囲の指定が正しくありません。');
    }

    var bbox = [
      south,
      west,
      north,
      east
    ].join(',');

    // ----------------------------------------
    // 2. Overpass APIで道路データを取得
    // ----------------------------------------

    var overpassQuery =
      '[out:json][timeout:15];' +
      '(' +
        'way["highway"~"^(primary|secondary|tertiary|unclassified|residential|living_street|cycleway|service)$"](' + bbox + ');' +
        'node["highway"="traffic_signals"](' + bbox + ');' +
      ');' +
      '(._;>;);' +
      'out body;';

    // タイムアウトの原因調査のため、今回は接続先を1つに限定
    var overpassUrl =
      'https://ovp.dresel.systems/api-as/interpreter';

    console.log('Overpass取得開始');

    var overpassResponse = UrlFetchApp.fetch(overpassUrl, {
      method: 'post',
      payload: {
        data: overpassQuery
      },
      headers: {
        'User-Agent': 'CyclingRouteSimulator/1.0'
      },
      muteHttpExceptions: true
    });

    var overpassStatus = overpassResponse.getResponseCode();

    if (overpassStatus !== 200) {
      throw new Error(
        'Overpass APIの応答エラー: HTTP ' + overpassStatus
      );
    }

    var osmData = JSON.parse(
      overpassResponse.getContentText()
    );

    if (!osmData || !osmData.elements) {
      throw new Error('OSMデータの形式が正しくありません。');
    }

    console.log(
      'Overpass取得完了: ' +
      osmData.elements.length +
      ' elements / ' +
      (Date.now() - startedAt) +
      ' ms'
    );

    // ----------------------------------------
    // 3. ノード・道路データを整理
    // ----------------------------------------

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

        if (
          element.tags &&
          element.tags.highway === 'traffic_signals'
        ) {
          signalMap[element.id] = true;
        }

      } else if (
        element.type === 'way' &&
        element.nodes &&
        element.nodes.length >= 2
      ) {
        var tags = element.tags || {};

        ways.push({
          id: element.id,
          nodes: element.nodes,
          tags: tags
        });

        for (var j = 0; j < element.nodes.length; j++) {
          usedNodeIds[element.nodes[j]] = true;
        }
      }
    }

    // 道路に使用されているノードだけを残す
    var nodes = [];

    for (var nodeId in usedNodeIds) {
      if (
        Object.prototype.hasOwnProperty.call(usedNodeIds, nodeId) &&
        nodeMap[nodeId]
      ) {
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

    if (nodes.length === 0 || ways.length === 0) {
      throw new Error(
        'この範囲では道路データが見つかりませんでした。地図を拡大して再取得してください。'
      );
    }

    console.log(
      '道路データ整理完了: nodes=' +
      nodes.length +
      ', ways=' +
      ways.length
    );

    // ----------------------------------------
    // 4. 標高取得用のサンプルを選択
    // ----------------------------------------

    var maxSamples = 35;
    var samples = [];

    if (nodes.length <= maxSamples) {
      samples = nodes.slice();

    } else {
      for (var s = 0; s < maxSamples; s++) {
        var index = Math.floor(
          s * (nodes.length - 1) / (maxSamples - 1)
        );

        samples.push(nodes[index]);
      }
    }

    // ----------------------------------------
    // 5. 国土地理院の標高APIを並列取得
    // ----------------------------------------

    var elevationRequests = [];

    for (var e = 0; e < samples.length; e++) {
      var sample = samples[e];

      var elevationUrl =
        'https://cyberjapandata2.gsi.go.jp/general/dem/scripts/getelevation.php' +
        '?lon=' + encodeURIComponent(sample.lng) +
        '&lat=' + encodeURIComponent(sample.lat) +
        '&outtype=JSON';

      elevationRequests.push({
        url: elevationUrl,
        method: 'get',
        muteHttpExceptions: true
      });
    }

    var validSamples = [];

    if (elevationRequests.length > 0) {
      try {
        var elevationResponses =
          UrlFetchApp.fetchAll(elevationRequests);

        for (
          var r = 0;
          r < elevationResponses.length;
          r++
        ) {
          try {
            var elevationResponse = elevationResponses[r];

            if (elevationResponse.getResponseCode() !== 200) {
              continue;
            }

            var elevationData = JSON.parse(
              elevationResponse.getContentText()
            );

            var elevation = Number(elevationData.elevation);

            if (
              isFinite(elevation) &&
              elevation > -1000 &&
              elevation < 10000
            ) {
              validSamples.push({
                lat: samples[r].lat,
                lng: samples[r].lng,
                ele: elevation
              });
            }

          } catch (individualError) {
            console.warn(
              '標高データ解析失敗: ' + individualError
            );
          }
        }

      } catch (fetchAllError) {
        console.warn(
          '標高データの一括取得に失敗: ' + fetchAllError
        );
      }
    }

    console.log(
      '標高取得完了: ' +
      validSamples.length +
      '/' +
      samples.length +
      ' samples / ' +
      (Date.now() - startedAt) +
      ' ms'
    );

    // ----------------------------------------
    // 6. 各ノードに標高を割り当てる
    //    未取得ノードは最も近いサンプルで補間
    // ----------------------------------------

    if (validSamples.length > 0) {
      for (var n = 0; n < nodes.length; n++) {
        var target = nodes[n];

        var nearestElevation = validSamples[0];
        var minDistance = Infinity;

        for (var v = 0; v < validSamples.length; v++) {
          var candidate = validSamples[v];

          var latDiff = target.lat - candidate.lat;
          var lngDiff =
            (target.lng - candidate.lng) *
            Math.cos(target.lat * Math.PI / 180);

          var distance =
            latDiff * latDiff +
            lngDiff * lngDiff;

          if (distance < minDistance) {
            minDistance = distance;
            nearestElevation = candidate;
          }
        }

        target.ele = nearestElevation.ele;
      }
    }

    // 標高が一件も取得できなかった場合は0mとして扱う
    // （道路データ自体は返す）
    // nodesの初期値が0なので追加処理は不要

    // ----------------------------------------
    // 7. 結果を返す
    // ----------------------------------------

    console.log(
      'serverFetchMapData完了: ' +
      (Date.now() - startedAt) +
      ' ms'
    );

    return {
      ok: true,
      nodes: nodes,
      ways: ways
    };

  } catch (error) {
    console.error(
      'serverFetchMapData error: ' +
      error +
      '\n経過時間: ' +
      (Date.now() - startedAt) +
      ' ms'
    );

    return {
      ok: false,
      error: error.message || String(error)
    };
  }
}
