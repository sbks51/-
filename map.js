// 地図アプリの共通状態と起動処理
var statusEl = document.getElementById('fetchStatus');
var canvas = null;
var wrapper = null;
var ctx = null;

// 初期位置（浜松駅周辺）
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
var clickMode = 'start';
var optPathNodes = [];
var shortPathNodes = [];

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
      loadOsmNetwork();
    }, 150);
  } catch (err) {
    setStatus('起動エラー: ' + err.message, 'error');
  }
}

initializeMapApp();
