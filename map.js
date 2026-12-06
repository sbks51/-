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

function initializeMapApp() {
  try {
    canvas = document.getElementById('mapCanvas');
    wrapper = document.getElementById('mapWrapper');
    ctx = canvas.getContext('2d');
    initMapUI();
    setTimeout(function() {
      drawMap();
      updateEndpointUI();
      setStatus('出発地を選んでください。地図をクリックすると指定できます。', '');
      // スマートフォンでは起動時に現在地を自動取得する。
      if (window.matchMedia && window.matchMedia('(max-width: 760px)').matches) {
        locateCurrentPosition();
      }
    }, 150);
  } catch (err) {
    setStatus('起動エラー: ' + err.message, 'error');
  }
}

initializeMapApp();
