// 地図アプリの共通状態と起動処理
var statusEl = document.getElementById('fetchStatus');
var canvas = null;
var wrapper = null;
var ctx = null;
var mapLibreMap = null;
var mapLibreReady = false;

var centerLat = 34.7038;
var centerLng = 137.7347;
var zoom = 16;
var tileType = 'osm';
var TILE_SIZE = 256;

var graphNodes = {};
var graphEdges = [];
var startNodeId = null;
var goalNodeId = null;
var startPoint = null;
var goalPoint = null;
var startSnapDistance = 0;
var goalSnapDistance = 0;
var currentLocation = null;
var currentHeading = null;
var mapBearingHeading = null;
var manualMapRotation = false; // 2本指操作による手動回転中は方位追従を停止
var headingTracking = false;
var clickMode = 'start';
var optPathNodes = [];
var shortPathNodes = [];
var routeLoading = false;
var routeDataCache = new Map();
var routeGeneration = 0;

var OPENFREEMAP_STYLE = 'https://tiles.openfreemap.org/styles/liberty';

function getGsiRasterStyle() {
  return {
    version: 8,
    sources: {
      gsi: {
        type: 'raster',
        tiles: ['https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png'],
        tileSize: 256,
        attribution: '地理院タイル © 国土地理院'
      }
    },
    layers: [{ id: 'gsi-pale', type: 'raster', source: 'gsi' }]
  };
}

function applyViewportLabelAlignment() {
  if (!mapLibreMap || !mapLibreMap.isStyleLoaded()) return;
  var style = mapLibreMap.getStyle();
  (style.layers || []).forEach(function(layer) {
    if (layer.type === 'symbol' && layer.layout && layer.layout['text-field'] !== undefined) {
      try {
        mapLibreMap.setLayoutProperty(layer.id, 'text-rotation-alignment', 'viewport');
      } catch (e) {
        // スタイル側で変更できないラベルレイヤーは既定設定を維持する。
      }
    }
  });
}

var lastSyncedMapView = null;

function syncVectorMapView() {
  if (!mapLibreMap || !mapLibreReady) return;

  var nextView = {
    lat: centerLat,
    lng: centerLng,
    zoom: Math.max(0, zoom - 1),
    bearing: (typeof mapBearingHeading === 'number' && isFinite(mapBearingHeading))
      ? mapBearingHeading : 0
  };

  if (lastSyncedMapView) {
    var bearingDelta = Math.abs(
      ((nextView.bearing - lastSyncedMapView.bearing + 540) % 360) - 180
    );
    var unchanged =
      Math.abs(nextView.lat - lastSyncedMapView.lat) < 0.0000001 &&
      Math.abs(nextView.lng - lastSyncedMapView.lng) < 0.0000001 &&
      Math.abs(nextView.zoom - lastSyncedMapView.zoom) < 0.001 &&
      bearingDelta < 0.1;
    if (unchanged) return;
  }

  mapLibreMap.jumpTo({
    center: [nextView.lng, nextView.lat],
    zoom: nextView.zoom,
    bearing: nextView.bearing,
    pitch: 0
  });
  lastSyncedMapView = nextView;
}

function setBaseMapStyle(type) {
  tileType = type;
  if (!mapLibreMap) return;
  var style = type === 'gsi' ? getGsiRasterStyle() : OPENFREEMAP_STYLE;
  mapLibreReady = false;
  lastSyncedMapView = null;
  mapLibreMap.setStyle(style);
}

function initializeVectorMap() {
  if (typeof maplibregl === 'undefined') {
    setStatus('地図ライブラリを読み込めませんでした。通信環境を確認してください。', 'error');
    return;
  }

  var fallbackAttempted = false;
  var fallbackTimer = null;

  function resizeMap() {
    if (!mapLibreMap) return;
    mapLibreMap.resize();
    if (mapLibreReady) drawMap();
  }

  function switchToRasterFallback(reason) {
    if (fallbackAttempted || !mapLibreMap) return;
    fallbackAttempted = true;
    if (fallbackTimer) clearTimeout(fallbackTimer);
    setStatus(
      '標準地図を読み込めないため、国土地理院の地図に切り替えています。' +
      (reason ? ' (' + reason + ')' : ''),
      ''
    );
    tileType = 'gsi';
    var osmButton = document.getElementById('tileOsmBtn');
    var gsiButton = document.getElementById('tileGsiBtn');
    if (osmButton) osmButton.classList.remove('active');
    if (gsiButton) gsiButton.classList.add('active');
    mapLibreReady = false;
    lastSyncedMapView = null;
    try {
      mapLibreMap.setStyle(getGsiRasterStyle());
    } catch (error) {
      setStatus('地図を初期化できませんでした: ' + error.message, 'error');
    }
    setTimeout(resizeMap, 100);
  }

  try {
    mapLibreMap = new maplibregl.Map({
      container: 'mapLibreBase',
      style: OPENFREEMAP_STYLE,
      center: [centerLng, centerLat],
      zoom: Math.max(0, zoom - 1),
      bearing: 0,
      pitch: 0,
      interactive: false,
      attributionControl: true,
      renderWorldCopies: true,
      trackResize: true
    });
  } catch (error) {
    setStatus('地図を初期化できませんでした: ' + error.message, 'error');
    return;
  }

  mapLibreMap.on('load', function() {
    mapLibreReady = true;
    if (fallbackTimer) clearTimeout(fallbackTimer);
    applyViewportLabelAlignment();
    lastSyncedMapView = null;
    resizeMap();
    syncVectorMapView();
    drawMap();
  });

  mapLibreMap.on('style.load', function() {
    mapLibreReady = true;
    applyViewportLabelAlignment();
    lastSyncedMapView = null;
    resizeMap();
    syncVectorMapView();
    drawMap();
    if (tileType === 'gsi') {
      setStatus('国土地理院地図を表示しています。', 'success');
    }
  });

  mapLibreMap.on('error', function(event) {
    var message = event && event.error ? event.error.message : '';
    if (message) {
      // 個々のタイルの一時的な失敗では即座に切り替えず、
      // 初期スタイルが読み込めない場合は下のタイムアウトで代替地図へ移行する。
      console.warn('MapLibre error:', message);
    }
  });

  // iOS Safariではアドレスバーの表示状態で表示領域が変わるため、
  // visualViewportの変化後にもMapLibreの描画サイズを同期する。
  window.addEventListener('resize', resizeMap);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', resizeMap);
  }

  requestAnimationFrame(function() {
    resizeMap();
    requestAnimationFrame(resizeMap);
  });

  // ベクター地図のスタイル取得に失敗した場合の自動フォールバック。
  fallbackTimer = setTimeout(function() {
    if (!mapLibreReady) {
      switchToRasterFallback('標準地図の読み込みがタイムアウトしました');
      fallbackTimer = setTimeout(function() {
        if (!mapLibreReady) {
          setStatus('地図を読み込めません。通信状態を確認するか、ページを再読み込みしてください。', 'error');
        }
      }, 12000);
    }
  }, 12000);
}

function setStatus(msg, type) {
  statusEl.textContent = msg;
  statusEl.className = 'status-text' + (type ? ' ' + type : '');
}

function removeLegacyHeadingControls() {
  // 旧版HTMLに残った独立方位ボタンを、初期化前にDOMから除去する。
  var legacyButton = document.getElementById('startHeadingBtn');
  if (legacyButton) legacyButton.remove();

  // IDが異なる旧版ボタンも、表示文言で特定して除去する。
  var buttons = document.querySelectorAll('button');
  for (var i = buttons.length - 1; i >= 0; i--) {
    var label = (buttons[i].textContent || '').replace(/\\s+/g, '').trim();
    if (label === '向きを表示' || label === '方位を表示') {
      buttons[i].remove();
    }
  }

  var legacyInfo = document.getElementById('currentHeadingInfo');
  if (legacyInfo) legacyInfo.remove();
}

function initializeMapApp() {
  try {
    canvas = document.getElementById('mapCanvas');
    wrapper = document.getElementById('mapWrapper');
    ctx = canvas.getContext('2d');
    initializeVectorMap();
    removeLegacyHeadingControls();
    initMapUI();
    setTimeout(function() {
      drawMap();
      updateEndpointUI();
      setStatus('目的地を検索してください。出発地は現在地を使うか、地図をタップして設定できます。', '');
      // スマートフォンでは起動時に現在地と、許可不要な方位情報を自動取得する。
      if (window.matchMedia && window.matchMedia('(max-width: 760px)').matches) {
        locateCurrentPosition();
        initializeHeadingTracking();
      }
    }, 150);
  } catch (err) {
    setStatus('起動エラー: ' + err.message, 'error');
  }
}

initializeMapApp();
