// 地図操作・画面UI
var isDragging = false;
var dragMoved = false;
var lastMouseX = 0;
var lastMouseY = 0;
var initialPinchDist = null;
var zoomCooldown = false;

// The 2D confirmation and 3D HUD share the same 15 km/h ride-time estimate.
function estimateRideTimeMinutes(distanceMeters) {
  var meters = Number(distanceMeters);
  if (!isFinite(meters) || meters < 0) return null;
  return Math.max(1, Math.round(meters / 250));
}
window.estimateRideTimeMinutes = estimateRideTimeMinutes;

function pointToSegmentDist(px, py, x1, y1, x2, y2) {
  var l2 = (x2 - x1) * (x2 - x1) + (y2 - y1) * (y2 - y1);
  if (l2 === 0) return Math.hypot(px - x1, py - y1);
  var t = ((px - x1) * (x2 - x1) + (py - y1) * (y2 - y1)) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * (x2 - x1)), py - (y1 + t * (y2 - y1)));
}

// 経路計算中はGPS現在地マーカーをドラッグ開始点として扱わない。
// マーカーをつかんだ操作で地図が移動し、現在地が動いたように見えるのを防ぐ。
function isCurrentLocationHit(clientX, clientY) {
  if (!routeLoading || !currentLocation) return false;
  var rect = canvas.getBoundingClientRect();
  var point = latLngToScreen(currentLocation.lat, currentLocation.lng);
  var x = clientX - rect.left;
  var y = clientY - rect.top;
  return Math.hypot(x - point.x, y - point.y) <= 18;
}

function findNearestNode(lat, lng) {
  var bestId = null;
  var minD = Infinity;
  var ids = Object.keys(graphNodes);
  for (var i = 0; i < ids.length; i++) {
    var n = graphNodes[ids[i]];
    if (!n.hasRoadConnection) continue;
    var d = haversine(lat, lng, n.lat, n.lng);
    if (d < minD) {
      minD = d;
      bestId = n.id;
    }
  }
  return bestId;
}

function hasDirectedRoute(startId, goalId) {
  if (!graphNodes[startId] || !graphNodes[goalId]) return false;
  var queue = [startId];
  var visited = Object.create(null);
  visited[startId] = true;

  for (var head = 0; head < queue.length; head++) {
    var currentId = queue[head];
    if (currentId === goalId) return true;
    var adjacent = graphNodes[currentId].adj;
    for (var i = 0; i < adjacent.length; i++) {
      var nextId = adjacent[i].to;
      if (visited[nextId]) continue;
      visited[nextId] = true;
      queue.push(nextId);
    }
  }
  return false;
}

var guidancePrompt = null;

function dismissGuidancePrompt() {
  if (guidancePrompt && guidancePrompt.parentNode) guidancePrompt.parentNode.removeChild(guidancePrompt);
  guidancePrompt = null;
}

function startRouteGuidance() {
  dismissGuidancePrompt();
  if (optPathNodes && optPathNodes.length > 1 && typeof window.start3DBriefing === 'function') {
    window.start3DBriefing();
  } else {
    setStatus('先に目的地を検索して、ルートを表示してください。', 'error');
  }
}

function showGuidancePrompt(generation) {
  dismissGuidancePrompt();
  var backdrop = document.createElement('div');
  backdrop.className = 'guidance-prompt-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-labelledby', 'guidancePromptTitle');

  var card = document.createElement('div');
  card.className = 'guidance-prompt-card';
  var title = document.createElement('h2');
  title.id = 'guidancePromptTitle';
  title.className = 'guidance-prompt-title';
  title.textContent = 'ルートができました';
  var description = document.createElement('p');
  description.className = 'guidance-prompt-description';
  var distanceElement = document.getElementById('resDist');
  var distanceText = distanceElement ? distanceElement.textContent : '';
  var normalizedDistance = String(distanceText).replace(/,/g, '').trim().toLowerCase();
  var unitMultiplier = normalizedDistance.slice(-2) === 'km'
    ? 1000
    : normalizedDistance.slice(-1) === 'm'
      ? 1
      : 0;
  var distanceValue = parseFloat(normalizedDistance);
  var distanceMeters = unitMultiplier && isFinite(distanceValue)
    ? distanceValue * unitMultiplier
    : NaN;
  if (isFinite(distanceMeters)) {
    var routeDistance = distanceMeters >= 1000
      ? (distanceMeters / 1000).toFixed(1) + ' km'
      : Math.round(distanceMeters) + ' m';
    var estimatedMinutes = estimateRideTimeMinutes(distanceMeters);
    description.textContent = '距離約 ' + routeDistance + '、所要時間は約' +
      estimatedMinutes + '分（平均15 km/hの目安）。3D案内を開始しますか？';
  } else {
    description.textContent = '地図にルートを表示しました。3D案内を開始しますか？';
  }
  var actions = document.createElement('div');
  actions.className = 'guidance-prompt-actions';
  var later = document.createElement('button');
  later.type = 'button';
  later.className = 'guidance-later-button';
  later.textContent = '地図で確認する';
  var begin = document.createElement('button');
  begin.type = 'button';
  begin.className = 'guidance-start-button';
  begin.textContent = '案内を開始';
  later.addEventListener('click', function() {
    dismissGuidancePrompt();
    setStatus('ルートを地図に表示中です。「3D案内を開始」から案内を始められます。', 'success');
  });
  begin.addEventListener('click', function() {
    dismissGuidancePrompt();
    if (generation === routeGeneration) startRouteGuidance();
  });
  actions.appendChild(later);
  actions.appendChild(begin);
  card.appendChild(title);
  card.appendChild(description);
  card.appendChild(actions);
  backdrop.appendChild(card);
  document.body.appendChild(backdrop);
  guidancePrompt = backdrop;
}

function updateEndpointUI() {
  document.getElementById('startPointText').textContent = startPoint
    ? startPoint.lat.toFixed(5) + ', ' + startPoint.lng.toFixed(5)
    : '未設定';
  document.getElementById('goalPointText').textContent = goalPoint
    ? goalPoint.lat.toFixed(5) + ', ' + goalPoint.lng.toFixed(5)
    : '未設定';
  document.getElementById('modeStart').classList.toggle('active', clickMode === 'start');
  document.getElementById('modeGoal').classList.toggle('active', clickMode === 'goal');
  document.getElementById('modeStart').textContent = startPoint ? '出発地を変更' : '出発地を選ぶ';
  document.getElementById('modeGoal').textContent = goalPoint ? '目的地を変更' : '目的地を選ぶ';
}

function clearRouteData() {
  dismissGuidancePrompt();
  var guidanceButton = document.getElementById('startGuidanceBtn');
  if (guidanceButton) guidanceButton.hidden = true;
  // Invalidate any visible 3D preview as soon as its source route is cleared.
  if (typeof window.stop3DBriefing === 'function') window.stop3DBriefing();
  graphNodes = {};
  graphEdges = [];
  startNodeId = null;
  goalNodeId = null;
  startSnapDistance = 0;
  goalSnapDistance = 0;
  optPathNodes = [];
  shortPathNodes = [];
  document.getElementById('resDist').textContent = '- m';
  document.getElementById('resCost').textContent = '-';
  document.getElementById('routeCompareText').textContent = '';
  document.getElementById('roadInfo').textContent =
    '道路データ取得後、道路線をクリックすると区間の詳細を表示します。';
}

function setEndpoint(mode, point) {
  routeGeneration++;
  routeLoading = false;
  if (mode === 'start') {
    startPoint = { lat: point.lat, lng: point.lng };
    clickMode = goalPoint ? null : 'goal';
  } else {
    goalPoint = { lat: point.lat, lng: point.lng };
    clickMode = null;
  }
  clearRouteData();
  updateEndpointUI();
  drawMap();

  if (startPoint && goalPoint) {
    loadRouteNetwork();
  } else {
    setStatus(mode === 'start'
      ? '出発地を設定しました。次に目的地を選んでください。'
      : '目的地を設定しました。出発地も選んでください。', 'success');
  }
}

function resetEndpoints() {
  routeGeneration++;
  routeLoading = false;
  startPoint = null;
  goalPoint = null;
  clickMode = 'start';
  clearRouteData();
  updateEndpointUI();
  drawMap();
  setStatus('地点をリセットしました。目的地を検索するか、地図をタップして出発地を指定してください。', '');
}

function locateCurrentPosition(done) {
  var button = document.getElementById('locateMeBtn');
  var info = document.getElementById('currentLocationInfo');
  if (!navigator.geolocation) {
    button.disabled = false;
    button.textContent = '再取得';
    info.textContent = '位置情報に非対応';
    setStatus('このブラウザでは位置情報を利用できません。', 'error');
    if (done) done(false);
    return;
  }
  button.disabled = true;
  button.textContent = '取得中...';
  info.textContent = 'GPSを確認中';
  navigator.geolocation.getCurrentPosition(function(position) {
    currentLocation = {
      lat: position.coords.latitude,
      lng: position.coords.longitude,
      accuracy: position.coords.accuracy
    };
    centerLat = currentLocation.lat;
    centerLng = currentLocation.lng;
    if (zoom < 16) zoom = 16;

    // 取得した現在地を出発地に設定する。目的地が設定済みなら経路も自動で再計算される。
    setEndpoint('start', currentLocation);

    button.disabled = false;
    button.textContent = '再取得';
    info.textContent = '取得済み・精度 約' + Math.round(currentLocation.accuracy) + 'm';
    if (done) done(true);
  }, function(error) {
    button.disabled = false;
    button.textContent = '再取得';
    var message = '現在地を取得できませんでした。';
    if (error.code === 1) message += '位置情報の利用が許可されていません。ブラウザのサイト設定を確認してください。';
    else if (error.code === 2) message += '位置情報を確認できませんでした。端末の位置情報設定を確認してください。';
    else if (error.code === 3) message += '取得がタイムアウトしました。通信環境のよい場所で再試行してください。';
    info.textContent = '取得失敗';
    setStatus(message, 'error');
    if (done) done(false);
  }, {
    enableHighAccuracy: true,
    timeout: 20000,
    maximumAge: 0
  });
}

function refreshAllData() {
  // 手動回転分を解除し、現在の端末方位（未取得なら北）へ戻してから再取得する。
  manualMapRotation = false;
  mapBearingHeading = (typeof currentHeading === 'number' && isFinite(currentHeading))
    ? currentHeading
    : 0;
  drawMap();

  // iOSではセンサー許可要求がユーザー操作中に必要なため、位置取得より先に呼ぶ。
  enableHeadingTracking();
  var button = document.getElementById('locateMeBtn');
  button.disabled = true;
  button.textContent = '再取得中...';
  locateCurrentPosition(function(success) {
    if (!success) return;
    // locateCurrentPosition内のsetEndpoint()が、必要なら経路の再取得まで行う。
    if (!goalPoint) {
      setStatus('現在地を出発地に設定しました。目的地を検索してください。', 'success');
    }
  });
}

function setHeadingStatus(message) {
  var display = document.getElementById('currentHeadingDisplay');
  if (display) display.textContent = '方位：' + message;
}

function initializeHeadingTracking() {
  if (!('DeviceOrientationEvent' in window)) {
    setHeadingStatus('この端末は方位センサーに対応していません。');
    return;
  }

  // iOSでは許可要求をユーザー操作中に行う必要があるため、起動時には要求しない。
  if (typeof DeviceOrientationEvent.requestPermission === 'function') {
    setHeadingStatus('「再取得」を押すと利用許可を求めます。');
    return;
  }

  // 許可ダイアログを必要としない端末では、ページ起動時に自動で開始する。
  enableHeadingTracking();
}

function enableHeadingTracking() {
  function report(message) {
    setHeadingStatus(message);
  }

  if (headingTracking) return;
  if (!('DeviceOrientationEvent' in window)) {
    report('この端末は方位センサーに対応していません。');
    return;
  }

  function beginTracking() {
    headingTracking = true;
    report('方位センサーを起動しました。向きを確認中...');

    function handleOrientation(event) {
      var heading = null;
      if (typeof event.webkitCompassHeading === 'number') {
        heading = event.webkitCompassHeading;
      } else if (event.absolute && typeof event.alpha === 'number') {
        var screenAngle = (screen.orientation && typeof screen.orientation.angle === 'number')
          ? screen.orientation.angle
          : (typeof window.orientation === 'number' ? window.orientation : 0);
        heading = (360 - event.alpha + screenAngle + 360) % 360;
      }
      if (heading === null || !isFinite(heading)) return;
      currentHeading = (heading + 360) % 360;

      // 方位表示は15度の地図追従判定とは独立して、センサー値ごとに更新する。
      var headingDisplay = document.getElementById('currentHeadingDisplay');
      if (headingDisplay) {
        var directions = ['北', '北東', '東', '南東', '南', '南西', '西', '北西'];
        var directionIndex = Math.round(currentHeading / 45) % 8;
        headingDisplay.textContent =
          '方位：' + directions[directionIndex] + ' ' +
          String(Math.round(currentHeading)).padStart(3, '0') + '°';
      }

      // 手動回転中は地図の向きを維持し、センサー値で上書きしない。
      // 手動回転していない場合は、従来どおり矢印と地図の相対角度を±15度に保つ。
      if (!manualMapRotation) {
        if (mapBearingHeading === null || typeof mapBearingHeading !== 'number') {
          mapBearingHeading = currentHeading;
        } else {
          var headingDelta = ((currentHeading - mapBearingHeading + 540) % 360) - 180;
          if (headingDelta > 15) {
            mapBearingHeading = currentHeading - 15;
          } else if (headingDelta < -15) {
            mapBearingHeading = currentHeading + 15;
          }
          mapBearingHeading = (mapBearingHeading + 360) % 360;
        }
      }

      drawMap();
    }

    window.addEventListener('deviceorientation', handleOrientation, true);
    window.addEventListener('deviceorientationabsolute', handleOrientation, true);
  }

  if (typeof DeviceOrientationEvent.requestPermission === 'function') {
    DeviceOrientationEvent.requestPermission().then(function(permission) {
      if (permission === 'granted') {
        beginTracking();
      } else {
        report('利用が許可されていません。「再取得」から再試行してください。');
      }
    }).catch(function() {
      report('開始できませんでした。「再取得」から再試行してください。');
    });
  } else {
    beginTracking();
  }
}
function chooseDestination(place) {
  hidePlaceResults();
  centerLat = Number(place.lat);
  centerLng = Number(place.lon);
  zoom = 16;
  document.getElementById('placeInput').value = place.name || place.displayName || '';
  drawMap();

  var destination = { lat: centerLat, lng: centerLng };
  if (startPoint) {
    setEndpoint('goal', destination);
    setStatus('目的地を設定しました。ルートを計算しています...', '');
  } else {
    goalPoint = destination;
    clickMode = 'start';
    routeGeneration++;
    routeLoading = false;
    clearRouteData();
    updateEndpointUI();
    drawMap();
    setStatus('目的地を設定しました。現在地を出発地として取得しています...', '');
    locateCurrentPosition(function(success) {
      if (!success && !startPoint) {
        clickMode = 'start';
        updateEndpointUI();
        setStatus('目的地を設定しました。地図で出発地を選ぶか、現在地を再取得してください。', 'error');
      }
    });
  }
}

var placeSearchSequence=0,placeSearchBusy=false,placeSearchDebounce=null,placeSearchActiveIndex=-1;
var placeSearchHistory=[],placeSearchNoHistory=false;
var placeSearchHistoryKey='cycling-route-place-history-v1',placeSearchNoHistoryKey='cycling-route-place-no-history-v1';
var placeSearchMaxDistanceMeters=30000,placeSearchPopularTerms=['駅','コンビニ','スーパー','病院','学校','公園'];
function loadPlaceSearchPreferences(){try{placeSearchHistory=JSON.parse(localStorage.getItem(placeSearchHistoryKey)||'[]');if(!Array.isArray(placeSearchHistory))placeSearchHistory=[];placeSearchHistory=placeSearchHistory.map(function(v){return String(v||'').trim();}).filter(Boolean).filter(function(v,i,ar){return ar.findIndex(function(x){return x.toLowerCase()===v.toLowerCase();})===i;}).slice(0,4);placeSearchNoHistory=localStorage.getItem(placeSearchNoHistoryKey)==='true';}catch(e){placeSearchHistory=[];placeSearchNoHistory=false;}}
function savePlaceSearchPreferences(){try{localStorage.setItem(placeSearchHistoryKey,JSON.stringify(placeSearchHistory.slice(0,4)));localStorage.setItem(placeSearchNoHistoryKey,placeSearchNoHistory?'true':'false');}catch(e){setStatus('この端末では検索履歴を保存できません。','error');}}
function rememberPlaceSearch(q){q=String(q||'').trim();if(!q||placeSearchNoHistory)return;placeSearchHistory=[q].concat(placeSearchHistory.filter(function(v){return v.toLowerCase()!==q.toLowerCase();})).slice(0,4);savePlaceSearchPreferences();}
function hidePlaceResults(){var p=document.getElementById('placeResults'),i=document.getElementById('placeInput');if(!p)return;p.hidden=true;p.replaceChildren();p.setAttribute('aria-busy','false');if(i){i.setAttribute('aria-expanded','false');i.removeAttribute('aria-activedescendant');}placeSearchActiveIndex=-1;}
function formatPlaceDistance(m){var n=Number(m);if(!isFinite(n)||n<0)return '';return n>=1000?(n/1000).toFixed(n>=10000?0:1)+' km':Math.round(n/10)*10+' m';}
function appendSearchHighlight(el,t,q){t=String(t||'');q=String(q||'').trim();var i=t.toLowerCase().indexOf(q.toLowerCase());if(!q||i<0){el.textContent=t;return;}el.appendChild(document.createTextNode(t.slice(0,i)));var strong=document.createElement('strong');strong.textContent=t.slice(i,i+q.length);el.appendChild(strong);el.appendChild(document.createTextNode(t.slice(i+q.length)));}
function setPlaceSearchActive(index){var p=document.getElementById('placeResults'),input=document.getElementById('placeInput'),opts=p?p.querySelectorAll('[role="option"]'):[];if(!opts.length)return;placeSearchActiveIndex=Math.max(0,Math.min(opts.length-1,index));opts.forEach(function(o,i){var active=i===placeSearchActiveIndex;o.classList.toggle('is-active',active);o.setAttribute('aria-selected',active?'true':'false');});var active=opts[placeSearchActiveIndex];if(active){input.setAttribute('aria-activedescendant',active.id);active.scrollIntoView({block:'nearest'});}}
function addSearchOption(p,label,kind,q,detail,choose){var row=document.createElement('div');row.className='place-search-row';row.setAttribute('role','group');var opt=document.createElement('button');opt.type='button';opt.className='place-search-option';opt.id='place-search-option-'+p.querySelectorAll('[role="option"]').length;opt.setAttribute('role','option');opt.setAttribute('aria-selected','false');var icon=document.createElement('span');icon.className='place-search-option-icon';icon.setAttribute('aria-hidden','true');icon.textContent=kind==='history'?'◷':'⌕';var copy=document.createElement('span');copy.className='place-search-option-copy';var title=document.createElement('span');title.className='place-search-option-title';appendSearchHighlight(title,label,q);copy.appendChild(title);if(detail){var sub=document.createElement('span');sub.className='place-search-option-detail';sub.textContent=detail;copy.appendChild(sub);}var tag=document.createElement('span');tag.className='place-search-option-type';tag.textContent=kind==='history'?'履歴':'候補';opt.appendChild(icon);opt.appendChild(copy);opt.appendChild(tag);opt.addEventListener('click',choose);row.appendChild(opt);p.appendChild(row);}
function renderPlaceSearchPanel(q,places,loading){var p=document.getElementById('placeResults'),input=document.getElementById('placeInput');if(!p||!input)return;q=String(q||'').trim();p.replaceChildren();placeSearchActiveIndex=-1;
 if(!q){var head=document.createElement('div');head.className='place-search-section-header';var h=document.createElement('div');h.className='place-search-section-heading';h.textContent='最近の検索';var clear=document.createElement('button');clear.type='button';clear.className='place-search-clear';clear.textContent='すべて消す';clear.addEventListener('click',function(e){e.stopPropagation();placeSearchHistory=[];savePlaceSearchPreferences();renderPlaceSearchPanel('');});head.appendChild(h);head.appendChild(clear);p.appendChild(head);
 if(!placeSearchNoHistory&&placeSearchHistory.length){placeSearchHistory.slice(0,4).forEach(function(term){addSearchOption(p,term,'history','', '',function(){input.value=term;searchPlace(term);});var row=p.lastElementChild,del=document.createElement('button');del.type='button';del.className='place-search-remove';del.textContent='×';del.setAttribute('aria-label','「'+term+'」を履歴から消す');del.addEventListener('click',function(e){e.stopPropagation();placeSearchHistory=placeSearchHistory.filter(function(v){return v.toLowerCase()!==term.toLowerCase();});savePlaceSearchPreferences();renderPlaceSearchPanel('');});row.appendChild(del);});}
 else{var empty=document.createElement('div');empty.className='place-search-empty';empty.textContent=placeSearchNoHistory?'検索履歴を残さない設定です':'検索履歴はありません';p.appendChild(empty);}
 var divider=document.createElement('div');divider.className='place-search-divider';p.appendChild(divider);var popular=document.createElement('div');popular.className='place-search-section-heading';popular.textContent='よく検索されている言葉';p.appendChild(popular);var chips=document.createElement('div');chips.className='place-search-chips';placeSearchPopularTerms.forEach(function(term){var chip=document.createElement('button');chip.type='button';chip.className='place-search-chip';chip.textContent=term;chip.addEventListener('click',function(){input.value=term;searchPlace(term);});chips.appendChild(chip);});p.appendChild(chips);
 var foot=document.createElement('div');foot.className='place-search-footer';var privacy=document.createElement('span');privacy.textContent='検索の履歴は、この端末にだけ残ります';var toggle=document.createElement('button');toggle.type='button';toggle.className='place-search-history-toggle';toggle.textContent=placeSearchNoHistory?'履歴を残す':'履歴を残さない';toggle.addEventListener('click',function(){placeSearchNoHistory=!placeSearchNoHistory;if(placeSearchNoHistory)placeSearchHistory=[];savePlaceSearchPreferences();renderPlaceSearchPanel('');});foot.appendChild(privacy);foot.appendChild(toggle);p.appendChild(foot);
 }else{var history=placeSearchNoHistory?[]:placeSearchHistory.filter(function(v){return v.toLowerCase().indexOf(q.toLowerCase())!==-1;});history.forEach(function(term){addSearchOption(p,term,'history',q,'',function(){input.value=term;searchPlace(term);});});(places||[]).slice(0,3).forEach(function(place){var name=String(place.name||place.displayName||'名称不明'),detail=[place.area||'',place.typeLabel||'',formatPlaceDistance(place.distanceMeters)].filter(Boolean).join(' · ');addSearchOption(p,name,'candidate',q,detail,function(){rememberPlaceSearch(q);chooseDestination(place);});});if(loading){var pending=document.createElement('div');pending.className='place-search-empty';pending.textContent='候補を検索中...';pending.setAttribute('role','status');p.appendChild(pending);}else if(!history.length&&!(places||[]).length){var none=document.createElement('div');none.className='place-search-empty';none.textContent='一致する履歴・候補はありません';p.appendChild(none);}}
 p.hidden=false;input.setAttribute('aria-expanded','true');p.setAttribute('aria-busy','false');}
function getPlaceSearchFocusPoint(){if(currentLocation&&isFinite(Number(currentLocation.lat))&&isFinite(Number(currentLocation.lng)))return{lat:Number(currentLocation.lat),lon:Number(currentLocation.lng),source:'current'};if(isFinite(Number(centerLat))&&isFinite(Number(centerLng)))return{lat:Number(centerLat),lon:Number(centerLng),source:'map'};return null;}
function ensurePlaceSearchLocation(done){if(currentLocation){done(true);return;}if(!navigator.geolocation){done(false);return;}navigator.geolocation.getCurrentPosition(function(pos){currentLocation={lat:pos.coords.latitude,lng:pos.coords.longitude,accuracy:pos.coords.accuracy};done(true);},function(){done(!!getPlaceSearchFocusPoint());},{enableHighAccuracy:false,timeout:8000,maximumAge:300000});}
var placeSearchLastRequestAt=0;
var placeSearchClientCache=new Map(),placeSearchPending=Object.create(null),placeSearchRequestQueue=[],placeSearchQueueTimer=null,placeSearchRequestInFlight=false;
function getPlaceSearchCacheKey(q,focus){return [String(q||'').trim().replace(/\\s+/g,' ').toLowerCase(),Number(focus.lat).toFixed(3),Number(focus.lon).toFixed(3),placeSearchMaxDistanceMeters].join('|');}
function cachePlaceSearchResult(key,result){var cacheable=result&&result.ok||result&&result.error&&result.error.indexOf('候補が見つかりませんでした')!==-1;if(!cacheable)return;placeSearchClientCache.delete(key);placeSearchClientCache.set(key,{result:result,expiresAt:Date.now()+300000});while(placeSearchClientCache.size>30)placeSearchClientCache.delete(placeSearchClientCache.keys().next().value);}
function finishPlaceSearchRequest(key,result,error){var pending=placeSearchPending[key];if(!pending)return;delete placeSearchPending[key];if(!error)cachePlaceSearchResult(key,result);pending.callbacks.forEach(function(callback){try{callback(result,error);}catch(callbackError){console.error(callbackError);}});}
function processPlaceSearchQueue(){if(placeSearchRequestInFlight||placeSearchQueueTimer||!placeSearchRequestQueue.length)return;var wait=Math.max(0,1100-(Date.now()-placeSearchLastRequestAt));placeSearchQueueTimer=window.setTimeout(function(){placeSearchQueueTimer=null;var item=placeSearchRequestQueue.shift();if(!item){processPlaceSearchQueue();return;}var pending=placeSearchPending[item.key];if(!pending){processPlaceSearchQueue();return;}if(item.isValid&&!item.isValid()){finishPlaceSearchRequest(item.key,{ok:false,error:'検索が更新されました。'},null);processPlaceSearchQueue();return;}if(typeof google==='undefined'||!google.script||!google.script.run){finishPlaceSearchRequest(item.key,{ok:false,error:'GASのデプロイURLから開いてください。'},null);processPlaceSearchQueue();return;}placeSearchRequestInFlight=true;placeSearchLastRequestAt=Date.now();google.script.run.withSuccessHandler(function(result){placeSearchRequestInFlight=false;finishPlaceSearchRequest(item.key,result,null);processPlaceSearchQueue();}).withFailureHandler(function(error){placeSearchRequestInFlight=false;finishPlaceSearchRequest(item.key,null,error||new Error('通信に失敗しました。'));processPlaceSearchQueue();}).serverSearchPlace(item.query,item.focus,placeSearchMaxDistanceMeters);},wait);}
function fetchPlaceSearch(q,focus,isValid,callback){var key=getPlaceSearchCacheKey(q,focus),cached=placeSearchClientCache.get(key);if(cached&&cached.expiresAt>Date.now()){placeSearchClientCache.delete(key);placeSearchClientCache.set(key,cached);callback(cached.result,null);return;}if(cached)placeSearchClientCache.delete(key);if(placeSearchPending[key]){placeSearchPending[key].callbacks.push(callback);placeSearchPending[key].item.isValid=isValid;return;}var item={key:key,query:q,focus:focus,isValid:isValid};placeSearchPending[key]={callbacks:[callback],item:item};placeSearchRequestQueue.push(item);processPlaceSearchQueue();}
function requestPlaceSearchSuggestions(q){q=String(q||'').trim();var id=++placeSearchSequence;if(placeSearchDebounce)window.clearTimeout(placeSearchDebounce);renderPlaceSearchPanel(q,[],q.length>0);if(!q)return;var p=document.getElementById('placeResults'),input=document.getElementById('placeInput');p.setAttribute('aria-busy','true');placeSearchDebounce=window.setTimeout(function(){if(id!==placeSearchSequence)return;var focus=getPlaceSearchFocusPoint();if(!focus){p.setAttribute('aria-busy','false');renderPlaceSearchPanel(q,[],false);return;}fetchPlaceSearch(q,focus,function(){return id===placeSearchSequence&&input.value.trim()===q;},function(result,error){if(id!==placeSearchSequence||input.value.trim()!==q)return;if(error){p.setAttribute('aria-busy','false');renderPlaceSearchPanel(q,[],false);return;}renderPlaceSearchPanel(q,result&&result.ok&&Array.isArray(result.places)?result.places.slice(0,3):[],false);});},250);}
function searchPlace(override){var input=document.getElementById('placeInput'),button=document.getElementById('searchPlaceBtn'),q=String(override||input.value||'').trim();if(!q){input.focus();return;}if(placeSearchBusy)return;placeSearchBusy=true;var id=++placeSearchSequence;rememberPlaceSearch(q);input.value=q;button.disabled=true;button.textContent='…';button.setAttribute('aria-busy','true');setStatus('「'+q+'」を検索しています…','');hidePlaceResults();ensurePlaceSearchLocation(function(){if(id!==placeSearchSequence)return;var focus=getPlaceSearchFocusPoint();if(!focus){placeSearchBusy=false;button.disabled=false;button.textContent='検索';button.setAttribute('aria-busy','false');setStatus('位置情報を取得できません。位置情報を許可するか、地図を移動してください。','error');return;}fetchPlaceSearch(q,focus,function(){return id===placeSearchSequence;},function(res,err){if(id!==placeSearchSequence)return;placeSearchBusy=false;button.disabled=false;button.textContent='検索';button.setAttribute('aria-busy','false');if(err){setStatus('地名検索エラー: '+(err&&err.message?err.message:'通信に失敗しました。'),'error');return;}var found=res&&res.ok&&Array.isArray(res.places)?res.places:[];renderPlaceSearchPanel(q,found.slice(0,3),false);setStatus(found.length?'候補を選択してください。':(res&&res.error?res.error:'候補が見つかりませんでした。'),'');});});}
function movePlaceResultFocus(direction){var p=document.getElementById('placeResults'),opts=p?p.querySelectorAll('[role="option"]'):[];if(!opts.length)return;var next=placeSearchActiveIndex+direction;if(next<0)next=opts.length-1;if(next>=opts.length)next=0;setPlaceSearchActive(next);}
// 自転車が通行できる方向をOSMタグから判定する。
// OSM wayのnodes配列の順方向をforward、逆方向をbackwardとする。
function getBicycleWayDirection(tags) {
  tags = tags || {};

  var bicycle = String(tags.bicycle || '').toLowerCase();
  var explicitBicyclePermission = [
    'yes', 'designated', 'permissive', 'destination'
  ].indexOf(bicycle) !== -1;

  // 自転車の明示的な通行禁止・押し歩き指定・側道利用指定は走行経路から除外する。
  if (['no', 'private', 'dismount', 'use_sidepath'].indexOf(bicycle) !== -1) {
    return { forward: false, backward: false };
  }

  var accessValues = [
    String(tags.access || '').toLowerCase(),
    String(tags.vehicle || '').toLowerCase()
  ];
  if (!explicitBicyclePermission &&
      accessValues.some(function(value) { return value === 'no' || value === 'private'; })) {
    return { forward: false, backward: false };
  }

  // 自転車専用の一方通行指定は一般車両のonewayより優先する。
  var bicycleOneway = String(tags['oneway:bicycle'] || '').toLowerCase();
  if (['no', '0', 'false'].indexOf(bicycleOneway) !== -1) {
    return { forward: true, backward: true };
  }
  if (['yes', '1', 'true'].indexOf(bicycleOneway) !== -1) {
    return { forward: true, backward: false };
  }
  if (bicycleOneway === '-1') {
    return { forward: false, backward: true };
  }

  // 対向自転車レーン・トラック等が明示されていれば逆方向も通行可能とする。
  var cyclewayValues = [
    tags.cycleway,
    tags['cycleway:left'],
    tags['cycleway:right'],
    tags['cycleway:both']
  ].map(function(value) { return String(value || '').toLowerCase(); });
  var hasOppositeCycleway = cyclewayValues.some(function(value) {
    return /^opposite(?:_|$)/.test(value);
  });

  var generalOneway = String(tags.oneway || '').toLowerCase();
  var isRoundabout = String(tags.junction || '').toLowerCase() === 'roundabout';

  if (generalOneway === '-1') {
    return hasOppositeCycleway
      ? { forward: true, backward: true }
      : { forward: false, backward: true };
  }

  var isOneWay = ['yes', '1', 'true'].indexOf(generalOneway) !== -1 ||
    (isRoundabout && ['no', '0', 'false'].indexOf(generalOneway) === -1);

  if (isOneWay && hasOppositeCycleway) {
    return { forward: true, backward: true };
  }
  if (isOneWay) {
    return { forward: true, backward: false };
  }

  return { forward: true, backward: true };
}

function buildGraph(res) {
  graphNodes = {};
  graphEdges = [];
  for (var i = 0; i < res.nodes.length; i++) {
    var nd = res.nodes[i];
    graphNodes[nd.id] = {
      id: nd.id,
      lat: nd.lat,
      lng: nd.lng,
      ele: nd.ele === null || nd.ele === undefined || !isFinite(Number(nd.ele))
        ? null : Number(nd.ele),
      eleSource: nd.eleSource || 'unavailable',
      hasSignal: !!nd.hasSignal,
      hasRoadConnection: false,
      adj: []
    };
  }

  for (var j = 0; j < res.ways.length; j++) {
    var way = res.ways[j];
    var tags = way.tags || {};
    var direction = getBicycleWayDirection(tags);
    if (!direction.forward && !direction.backward) continue;

    var roadName = tags.name || ('道路 (' + (tags.highway || '一般道') + ')');
    var factors = evaluateOsmTags(tags);
    for (var k = 0; k < way.nodes.length - 1; k++) {
      var uId = way.nodes[k];
      var vId = way.nodes[k + 1];
      var u = graphNodes[uId];
      var v = graphNodes[vId];
      if (!u || !v) continue;

      var dist = Math.max(1, haversine(u.lat, u.lng, v.lat, v.lng));
      var elevationAvailable = u.ele !== null && v.ele !== null &&
        isFinite(u.ele) && isFinite(v.ele);
      var eleDiff = elevationAvailable ? v.ele - u.ele : null;
      var gradePct = elevationAvailable ? Math.abs(eleDiff) / dist * 100 : null;
      var edge = {
        id: way.id + '_' + k,
        from: uId,
        to: vId,
        forwardAllowed: direction.forward,
        backwardAllowed: direction.backward,
        dist: dist,
        eleDiff: eleDiff,
        gradePct: gradePct,
        elevationAvailable: elevationAvailable,
        elevationSource: elevationAvailable &&
          u.eleSource === 'sample' && v.eleSource === 'sample'
            ? 'sample' : (elevationAvailable ? 'interpolated' : 'unavailable'),
        name: roadName,
        tags: tags,
        slope: elevationAvailable ? Math.min(1, gradePct / 8) : null,
        traffic: factors.traffic,
        width: factors.width,
        bikelane: factors.bikelane,
        surface: factors.surface,
        signal: factors.signal,
        factorSources: {
          traffic: factors.trafficSource,
          width: factors.widthSource,
          bikelane: factors.bikelaneSource,
          surface: factors.surfaceSource,
          signal: factors.signalSource
        }
      };
      graphEdges.push(edge);
      u.hasRoadConnection = true;
      v.hasRoadConnection = true;
      if (direction.forward) {
        u.adj.push({ to: vId, edge: edge });
      }
      if (direction.backward) {
        v.adj.push({ to: uId, edge: edge });
      }
    }
  }
}

function fitRouteToMap() {
  var wrapper = document.getElementById('mapWrapper');
  if (!wrapper || typeof latLngToWorld !== 'function' || typeof worldToLatLng !== 'function') return;

  var width = wrapper.clientWidth || window.innerWidth || 800;
  var height = wrapper.clientHeight || window.innerHeight || 600;
  var compact = window.matchMedia
    ? window.matchMedia('(max-width: 760px)').matches
    : width <= 760;
  var wrapperRect = wrapper.getBoundingClientRect();
  var topPadding = 16;
  var bottomPadding = 16;

  function includeOverlayPadding(element, edge) {
    if (!element || element.hidden) return;
    var style = window.getComputedStyle ? window.getComputedStyle(element) : null;
    if (style && (style.display === 'none' || style.visibility === 'hidden')) return;
    var rect = element.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    var padding = edge === 'bottom'
      ? wrapperRect.bottom - rect.top + 16
      : rect.bottom - wrapperRect.top + 16;
    if (!isFinite(padding) || padding <= 0) return;
    if (edge === 'bottom') bottomPadding = Math.max(bottomPadding, padding);
    else topPadding = Math.max(topPadding, padding);
  }

  includeOverlayPadding(
    document.querySelector('.destination-search-control'),
    'top'
  );
  includeOverlayPadding(
    document.querySelector('.map-top-controls'),
    compact ? 'bottom' : 'top'
  );
  includeOverlayPadding(
    document.querySelector('.map-overlay-legend'),
    'bottom'
  );

  var verticalBudget = Math.max(80, height - 96);
  if (topPadding + bottomPadding > verticalBudget) {
    var paddingScale = verticalBudget / (topPadding + bottomPadding);
    topPadding = Math.round(topPadding * paddingScale);
    bottomPadding = Math.round(bottomPadding * paddingScale);
  }

  var availableWidth = Math.max(80, width - (compact ? 52 : 48));
  var availableHeight = Math.max(80, height - topPadding - bottomPadding);
  var referenceLng = startPoint && isFinite(Number(startPoint.lng))
    ? Number(startPoint.lng)
    : Number(goalPoint && goalPoint.lng);
  if (!isFinite(referenceLng)) return;

  var angle = typeof getMapBearingRadians === 'function'
    ? getMapBearingRadians()
    : 0;
  var cos = Math.cos(angle);
  var sin = Math.sin(angle);
  var minX = Infinity, maxX = -Infinity;
  var minY = Infinity, maxY = -Infinity;
  var pointCount = 0;

  function addPoint(point) {
    if (!point) return;
    var lat = Number(point.lat);
    var lng = Number(point.lng);
    if (!isFinite(lat) || !isFinite(lng)) return;

    lat = Math.max(-85.05112878, Math.min(85.05112878, lat));
    while (lng - referenceLng > 180) lng -= 360;
    while (lng - referenceLng < -180) lng += 360;

    var world = latLngToWorld(lat, lng, 0);
    var rotatedX = world.x * cos + world.y * sin;
    var rotatedY = -world.x * sin + world.y * cos;
    minX = Math.min(minX, rotatedX);
    maxX = Math.max(maxX, rotatedX);
    minY = Math.min(minY, rotatedY);
    maxY = Math.max(maxY, rotatedY);
    pointCount++;
  }

  function addPath(path) {
    if (!Array.isArray(path)) return;
    for (var i = 0; i < path.length; i++) {
      var node = graphNodes[path[i]];
      if (!node && path[i] && typeof path[i] === 'object') node = path[i];
      if (node) addPoint(node);
    }
  }

  addPoint(startPoint);
  addPoint(goalPoint);
  addPath(optPathNodes);
  addPath(shortPathNodes);
  if (!pointCount) return;

  var spanX = Math.max(maxX - minX, 0.00001);
  var spanY = Math.max(maxY - minY, 0.00001);
  var scale = Math.min(availableWidth / spanX, availableHeight / spanY);
  if (!isFinite(scale) || scale <= 0) return;

  var centerRotatedX = (minX + maxX) / 2;
  var centerRotatedY = (minY + maxY) / 2;
  var centerWorldX = centerRotatedX * cos - centerRotatedY * sin;
  var centerWorldY = centerRotatedX * sin + centerRotatedY * cos;
  var center = worldToLatLng(centerWorldX, centerWorldY, 0);
  var fittedZoom = Math.log(scale) / Math.LN2;

  centerLat = center.lat;
  centerLng = center.lng;
  zoom = Math.max(11, Math.min(18, fittedZoom));
  drawMap();
}

function fetchRouteAttempt(radius, attemptIndex, generation) {
  if (generation !== routeGeneration) return;
  var cacheKey = [
    startPoint.lat.toFixed(5), startPoint.lng.toFixed(5),
    goalPoint.lat.toFixed(5), goalPoint.lng.toFixed(5), radius
  ].join(':');

  function tryNext(reason) {
    var radii = [350, 700, 1400, 2400];
    if (attemptIndex + 1 < radii.length) {
      setStatus(reason + ' 取得範囲を左右' + radii[attemptIndex + 1] + 'mに広げています...', '');
      fetchRouteAttempt(radii[attemptIndex + 1], attemptIndex + 1, generation);
    } else {
      clearRouteData();
      routeLoading = false;
      updateEndpointUI();
      setStatus(reason + ' 近い場所を選び直すか、地図を移動して再指定してください。', 'error');
    }
  }

  function handleResult(res) {
    if (generation !== routeGeneration) return;
    if (!res || !res.ok) {
      tryNext(res && res.error ? res.error : '道路データを取得できませんでした。');
      return;
    }

    buildGraph(res);
    startNodeId = findNearestNode(startPoint.lat, startPoint.lng);
    goalNodeId = findNearestNode(goalPoint.lat, goalPoint.lng);

    if (!startNodeId || !goalNodeId) {
      tryNext('出発地・目的地付近の道路が見つかりませんでした。');
      return;
    }

    var startNode = graphNodes[startNodeId];
    var goalNode = graphNodes[goalNodeId];
    startSnapDistance = haversine(startPoint.lat, startPoint.lng, startNode.lat, startNode.lng);
    goalSnapDistance = haversine(goalPoint.lat, goalPoint.lng, goalNode.lat, goalNode.lng);
    if (startSnapDistance > radius + 150 || goalSnapDistance > radius + 150) {
      tryNext('地点付近の道路までの距離が遠いため、取得範囲を広げます。');
      return;
    }

    if (!hasDirectedRoute(startNodeId, goalNodeId)) {
      tryNext('道路網がつながっていないため、取得範囲を広げます。');
      return;
    }

    routeLoading = false;
    updateSimulation();
    updateEndpointUI();
    setStatus('ルートを表示しました。内容を確認して案内を開始できます。', 'success');

    var guidanceButton = document.getElementById('startGuidanceBtn');
    if (guidanceButton) guidanceButton.hidden = false;
    setBottomSheetExpanded(false);
    fitRouteToMap();
    // Show the completed 2D route first, then ask whether to begin 3D guidance.
    window.setTimeout(function() {
      if (generation === routeGeneration && optPathNodes && optPathNodes.length > 1) {
        showGuidancePrompt(generation);
      }
    }, 700);
  }

  if (routeDataCache.has(cacheKey)) {
    var cachedResult = routeDataCache.get(cacheKey);
    // 最近使った項目を末尾へ移し、LRU方式で再利用する。
    routeDataCache.delete(cacheKey);
    routeDataCache.set(cacheKey, cachedResult);
    handleResult(cachedResult);
    return;
  }

  if (typeof google === 'undefined' || !google.script || !google.script.run) {
    routeLoading = false;
    setStatus('GASのデプロイURLから開いてください。', 'error');
    return;
  }

  google.script.run
    .withSuccessHandler(function(res) {
      if (generation !== routeGeneration) return;
      if (res && res.ok) {
        routeDataCache.set(cacheKey, res);
        if (routeDataCache.size > 8) {
          var oldestCacheKey = routeDataCache.keys().next().value;
          routeDataCache.delete(oldestCacheKey);
        }
      }
      handleResult(res);
    })
    .withFailureHandler(function(err) {
      if (generation !== routeGeneration) return;
      tryNext('サーバー通信エラー: ' + err.message);
    })
    .serverFetchMapData({ start: startPoint, goal: goalPoint, radiusMeters: radius });
}

function loadRouteNetwork() {
  if (routeLoading || !startPoint || !goalPoint) return;
  routeLoading = true;
  routeGeneration++;
  var generation = routeGeneration;
  clearRouteData();
  setStatus('2地点の間にある道路を取得しています...', '');
  fetchRouteAttempt(350, 0, generation);
}

function setBottomSheetExpanded(expanded) {
  var sheet = document.getElementById('controlSheet');
  var handle = document.getElementById('bottomSheetHandle');
  var label = handle ? handle.querySelector('.sheet-handle-label') : null;
  if (!sheet || !handle) return;

  sheet.classList.toggle('sheet-expanded', !!expanded);
  handle.setAttribute('aria-expanded', expanded ? 'true' : 'false');
  handle.setAttribute('aria-label', expanded ? '操作パネルを閉じる' : '操作パネルを展開');
  if (label) {
    label.textContent = expanded ? '下にスワイプして地図を広く表示' : '上にスワイプして操作項目を表示';
  }
}

function initBottomSheet() {
  var sheet = document.getElementById('controlSheet');
  var handle = document.getElementById('bottomSheetHandle');
  var label = handle ? handle.querySelector('.sheet-handle-label') : null;
  if (!sheet || !handle) return;

  function setExpanded(expanded) {
    setBottomSheetExpanded(expanded);
  }

  handle.addEventListener('click', function() {
    setExpanded(!sheet.classList.contains('sheet-expanded'));
  });

  var touchStartY = null;
  var touchStartX = null;
  var suppressClick = false;
  var swipeRecognized = false;
  // The grab area includes both the handle strip and the title header.
  var swipeTargets = [handle, sheet.querySelector('.sidebar-header')].filter(Boolean);

  swipeTargets.forEach(function(target) {
    target.addEventListener('touchstart', function(e) {
      if (e.touches.length !== 1) {
        touchStartY = null;
        touchStartX = null;
        return;
      }
      touchStartY = e.touches[0].clientY;
      touchStartX = e.touches[0].clientX;
      swipeRecognized = false;
    }, { passive: true });

    // Prevent vertical browser overscroll while the sheet is being dragged.
    target.addEventListener('touchmove', function(e) {
      if (touchStartY === null || e.touches.length !== 1) return;
      var dx = e.touches[0].clientX - touchStartX;
      var dy = e.touches[0].clientY - touchStartY;
      if (Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx)) {
        swipeRecognized = true;
        if (e.cancelable) e.preventDefault();
      }
    }, { passive: false });

    target.addEventListener('touchend', function(e) {
      if (touchStartY === null || !e.changedTouches.length) return;
      var deltaY = e.changedTouches[0].clientY - touchStartY;
      touchStartY = null;
      touchStartX = null;
      if (!swipeRecognized || Math.abs(deltaY) < 35) return;
      setExpanded(deltaY < 0);
      suppressClick = true;
    }, { passive: true });

    target.addEventListener('touchcancel', function() {
      touchStartY = null;
      touchStartX = null;
      swipeRecognized = false;
    }, { passive: true });
  });

  handle.addEventListener('click', function(e) {
    if (!suppressClick) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    suppressClick = false;
  }, true);
}

function initMapUI() {
  initBottomSheet();
  canvas.addEventListener('mousedown', function(e) {
    if (isCurrentLocationHit(e.clientX, e.clientY)) {
      isDragging = false;
      dragMoved = true;
      return;
    }
    isDragging = true;
    dragMoved = false;
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;
  });

  window.addEventListener('mousemove', function(e) {
    if (!isDragging) return;
    var dx = e.clientX - lastMouseX;
    var dy = e.clientY - lastMouseY;
    if (Math.hypot(dx, dy) > 3) dragMoved = true;
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;
    panMapByScreenDelta(dx, dy);
    drawMap();
  });
  window.addEventListener('mouseup', function() { isDragging = false; });

  var previousTouchAngle = null;

  canvas.addEventListener('touchstart', function(e) {
    if (e.touches.length === 1) {
      if (isCurrentLocationHit(e.touches[0].clientX, e.touches[0].clientY)) {
        isDragging = false;
        dragMoved = true;
        initialPinchDist = null;
        previousTouchAngle = null;
        return;
      }
      isDragging = true;
      dragMoved = false;
      lastMouseX = e.touches[0].clientX;
      lastMouseY = e.touches[0].clientY;
      initialPinchDist = null;
      previousTouchAngle = null;
    } else if (e.touches.length === 2) {
      isDragging = false;
      var touchDx = e.touches[1].clientX - e.touches[0].clientX;
      var touchDy = e.touches[1].clientY - e.touches[0].clientY;
      initialPinchDist = Math.hypot(touchDx, touchDy);
      previousTouchAngle = Math.atan2(touchDy, touchDx) * 180 / Math.PI;
    }
  }, { passive: false });

  canvas.addEventListener('touchmove', function(e) {
    e.preventDefault();
    if (e.touches.length === 1 && isDragging) {
      var dx = e.touches[0].clientX - lastMouseX;
      var dy = e.touches[0].clientY - lastMouseY;
      if (Math.hypot(dx, dy) > 3) dragMoved = true;
      lastMouseX = e.touches[0].clientX;
      lastMouseY = e.touches[0].clientY;
      panMapByScreenDelta(dx, dy);
      drawMap();
    } else if (e.touches.length === 2 && initialPinchDist) {
      var touchDx = e.touches[1].clientX - e.touches[0].clientX;
      var touchDy = e.touches[1].clientY - e.touches[0].clientY;
      var currentDist = Math.hypot(touchDx, touchDy);
      var currentAngle = Math.atan2(touchDy, touchDx) * 180 / Math.PI;

      // 2本指のひねり操作で地図を回転する。
      if (previousTouchAngle !== null) {
        var angleDelta = ((currentAngle - previousTouchAngle + 540) % 360) - 180;
        if (Math.abs(angleDelta) > 0.15) {
          if (typeof mapBearingHeading !== 'number' || !isFinite(mapBearingHeading)) {
            mapBearingHeading = 0;
          }
          mapBearingHeading = (mapBearingHeading - angleDelta + 360) % 360;
          manualMapRotation = true;
          drawMap();
        }
      }
      previousTouchAngle = currentAngle;

      // Pinch zoom follows finger distance continuously. One doubling equals one zoom level.
      if (initialPinchDist > 0 && currentDist > 0) {
        var zoomDelta = Math.log(currentDist / initialPinchDist) / Math.LN2;
        if (isFinite(zoomDelta) && Math.abs(zoomDelta) > 0.003) {
          zoom = Math.max(11, Math.min(18, zoom + zoomDelta));
          drawMap();
        }
        initialPinchDist = currentDist;
      }
    }
  }, { passive: false });

  canvas.addEventListener('touchend', function(e) {
    if (e.touches.length < 2) {
      initialPinchDist = null;
      previousTouchAngle = null;
    }
    if (e.touches.length === 0) isDragging = false;
  });

  canvas.addEventListener('wheel', function(e) {
    e.preventDefault();
    var delta = -Number(e.deltaY || 0) / 180;
    if (!isFinite(delta) || Math.abs(delta) < 0.003) return;
    var nextZoom = Math.max(11, Math.min(18, zoom + delta));
    if (nextZoom === zoom) return;
    zoom = nextZoom;
    drawMap();
  }, { passive: false });

  canvas.addEventListener('click', function(e) {
    if (dragMoved) return;
    var rect = canvas.getBoundingClientRect();
    var sx = e.clientX - rect.left;
    var sy = e.clientY - rect.top;

    if (clickMode === 'start' || clickMode === 'goal') {
      setEndpoint(clickMode, screenToLatLng(sx, sy));
      return;
    }

    if (!graphEdges.length) return;
    var clickedEdge = null;
    var minEdgeDist = 12;
    for (var i = 0; i < graphEdges.length; i++) {
      var edge = graphEdges[i];
      var p1 = latLngToScreen(graphNodes[edge.from].lat, graphNodes[edge.from].lng);
      var p2 = latLngToScreen(graphNodes[edge.to].lat, graphNodes[edge.to].lng);
      var d = pointToSegmentDist(sx, sy, p1.x, p1.y, p2.x, p2.y);
      if (d < minEdgeDist) {
        minEdgeDist = d;
        clickedEdge = edge;
      }
    }
    if (clickedEdge) showRoadDetail(clickedEdge);
  });

  loadPlaceSearchPreferences();
  var searchInput=document.getElementById('placeInput'),searchPanel=document.getElementById('placeResults');
  document.getElementById('searchPlaceBtn').addEventListener('click',function(){searchPlace();});
  document.getElementById('locateMeBtn').addEventListener('click',refreshAllData);
  searchInput.addEventListener('focus',function(){ensurePlaceSearchLocation(function(){renderPlaceSearchPanel('');});});
  searchInput.addEventListener('click',function(){if(searchPanel.hidden)renderPlaceSearchPanel('');});
  searchInput.addEventListener('input',function(){placeSearchBusy=false;var btn=document.getElementById('searchPlaceBtn');btn.disabled=false;btn.textContent='検索';btn.setAttribute('aria-busy','false');requestPlaceSearchSuggestions(searchInput.value);});
  searchInput.addEventListener('keydown',function(e){
    if(e.key==='Enter'){e.preventDefault();var opts=searchPanel.querySelectorAll('[role="option"]');if(placeSearchActiveIndex>=0&&opts[placeSearchActiveIndex])opts[placeSearchActiveIndex].click();else searchPlace();}
    else if(e.key==='ArrowDown'){e.preventDefault();movePlaceResultFocus(1);}
    else if(e.key==='ArrowUp'){e.preventDefault();movePlaceResultFocus(-1);}
    else if(e.key==='Escape'){e.preventDefault();hidePlaceResults();searchInput.blur();}
  });
  document.addEventListener('pointerdown',function(e){var box=document.querySelector('.destination-search-control');if(box&&!box.contains(e.target))hidePlaceResults();});
  document.getElementById('zoomInBtn').addEventListener('click', function() {
    if (zoom < 18) { zoom++; drawMap(); }
  });
  document.getElementById('zoomOutBtn').addEventListener('click', function() {
    if (zoom > 11) { zoom--; drawMap(); }
  });
  document.getElementById('modeStart').addEventListener('click', function() {
    clickMode = 'start';
    updateEndpointUI();
    setStatus('地図上で出発地をクリックしてください。', '');
  });
  document.getElementById('modeGoal').addEventListener('click', function() {
    clickMode = 'goal';
    updateEndpointUI();
    setStatus('地図上で目的地をクリックしてください。', '');
  });
  document.getElementById('resetRouteBtn').addEventListener('click', resetEndpoints);
  var guidanceButton = document.getElementById('startGuidanceBtn');
  if (guidanceButton) guidanceButton.addEventListener('click', startRouteGuidance);

  document.getElementById('tileOsmBtn').addEventListener('click', function() {
    setBaseMapStyle('osm');
    document.getElementById('tileOsmBtn').classList.add('active');
    document.getElementById('tileGsiBtn').classList.remove('active');
    drawMap();
  });
  document.getElementById('tileGsiBtn').addEventListener('click', function() {
    setBaseMapStyle('gsi');
    document.getElementById('tileGsiBtn').classList.add('active');
    document.getElementById('tileOsmBtn').classList.remove('active');
    drawMap();
  });

  var sliderKeys = ['slope', 'traffic', 'width', 'bikelane', 'surface', 'signal'];
  for (var s = 0; s < sliderKeys.length; s++) {
    document.getElementById('w-' + sliderKeys[s]).addEventListener('input', updateSimulation);
  }
  document.getElementById('presetShortest').addEventListener('click', function() {
    for (var i = 0; i < sliderKeys.length; i++) {
      document.getElementById('w-' + sliderKeys[i]).value = 0;
    }
    updateSimulation();
  });
  document.getElementById('presetSafety').addEventListener('click', function() {
    document.getElementById('w-slope').value = 3.0;
    document.getElementById('w-traffic').value = 3.5;
    document.getElementById('w-width').value = 2.5;
    document.getElementById('w-bikelane').value = 4.0;
    document.getElementById('w-surface').value = 2.0;
    document.getElementById('w-signal').value = 0.5;
    updateSimulation();
  });
  document.getElementById('presetSpeed').addEventListener('click', function() {
    document.getElementById('w-slope').value = 1.5;
    document.getElementById('w-traffic').value = 1.0;
    document.getElementById('w-width').value = 0.5;
    document.getElementById('w-bikelane').value = 0.5;
    document.getElementById('w-surface').value = 1.0;
    document.getElementById('w-signal').value = 4.5;
    updateSimulation();
  });
  window.addEventListener('resize', drawMap);
}
