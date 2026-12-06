// 地図アプリの共通状態と起動処理
var statusEl = document.getElementById('fetchStatus');
var canvas = null;
var wrapper = null;
var ctx = null;
var mapLibreMap = null;
var mapLibreReady = false;
var mapLibreStyleType = null;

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

function syncVectorMapView() {
  if (!mapLibreMap || !mapLibreReady) return;
  var bearing = (typeof mapBearingHeading === 'number' && isFinite(mapBearingHeading))
    ? mapBearingHeading : 0;
  mapLibreMap.jumpTo({
    center: [centerLng, centerLat],
    zoom: Math.max(0, zoom - 1),
    bearing: bearing,
    pitch: 0
  });
}

function setBaseMapStyle(type) {
  tileType = type;
  if (!mapLibreMap) return;
  var style = type === 'gsi' ? getGsiRasterStyle() : OPENFREEMAP_STYLE;
  mapLibreStyleType = type;
  mapLibreReady = false;
  mapLibreMap.setStyle(style);
}

function initializeVectorMap() {
  if (typeof maplibregl === 'undefined') {
    setStatus('地図ライブラリを読み込めませんでした。通信環境を確認してください。', 'error');
    return;
  }
  mapLibreMap = new maplibregl.Map({
    container: 'mapLibreBase',
    style: OPENFREEMAP_STYLE,
    center: [centerLng, centerLat],
    zoom: Math.max(0, zoom - 1),
    bearing: 0,
    pitch: 0,
    interactive: false,
    attributionControl: true,
    renderWorldCopies: true
  });
  mapLibreMap.on('load', function() {
    mapLibreReady = true;
    mapLibreStyleType = tileType;
    applyViewportLabelAlignment();
    syncVectorMapView();
    drawMap();
  });
  mapLibreMap.on('style.load', function() {
    applyViewportLabelAlignment();
    mapLibreReady = true;
    syncVectorMapView();
    drawMap();
  });
  mapLibreMap.on('error', function(event) {
    var message = event && event.error ? event.error.message : '';
    if (message) setStatus('ベクター地図の読み込みエラー: ' + message, 'error');
  });
  window.addEventListener('resize', function() {
    if (mapLibreMap) mapLibreMap.resize();
  });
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
      setStatus('出発地を選んでください。地図をクリックすると指定できます。', '');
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
