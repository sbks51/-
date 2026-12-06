// 地図アプリの共通状態と起動処理
var statusEl = document.getElementById('fetchStatus');
var canvas = null;
var wrapper = null;
var ctx = null;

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
var currentLocation = null;
var currentHeading = null;
var mapBearingHeading = null;
var headingTracking = false;
var clickMode = 'start';
var optPathNodes = [];
var shortPathNodes = [];
var routeLoading = false;
var routeDataCache = {};
var routeGeneration = 0;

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
