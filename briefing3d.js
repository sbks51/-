/* Three.js route briefing prototype.
 * Buildings are intentionally schematic placeholders in this first phase;
 * they are not real PLATEAU/OSM building data.
 */
(function () {
  'use strict';

  var overlay = null;
  var renderer = null;
  var scene = null;
  var camera = null;
  var animationFrame = 0;
  var routePoints = [];
  var cameraPath = [];
  var cameraCurve = null;
  var routeTracer = null;
  var routeTracerHalo = null;
  var playing = false;
  var elapsed = 0;
  var lastFrame = 0;
  var speed = 4.5;
  var duration = 22;
  var disposed = false;
  var briefingStyle = null;
  var routeCenter = { x: 0, z: 0 };
  var routeExtent = 100;
  var resizeHandler = resize;

  function element(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // Local equirectangular projection in metres. The fixed origin latitude
  // keeps the scale consistent across the route corridor.
  function project(lat, lng, originLat, originLng) {
    var radius = 6378137;
    var rad = Math.PI / 180;
    var originPhi = originLat * rad;
    return {
      x: radius * Math.cos(originPhi) * (lng - originLng) * rad,
      z: -radius * (lat - originLat) * rad
    };
  }

  function addLine(points, color, width) {
    var geometry = new THREE.BufferGeometry().setFromPoints(points);
    var material = new THREE.LineBasicMaterial({ color: color, linewidth: width || 1 });
    var line = new THREE.Line(geometry, material);
    scene.add(line);
    return line;
  }

  function makeRoad(a, b, width, color, y) {
    var dx = b.x - a.x;
    var dz = b.z - a.z;
    var len = Math.sqrt(dx * dx + dz * dz);
    if (len < 0.1) return;
    var nx = -dz / len * width / 2;
    var nz = dx / len * width / 2;
    var vertices = [
      a.x + nx, y, a.z + nz, a.x - nx, y, a.z - nz,
      b.x + nx, y, b.z + nz, b.x - nx, y, b.z - nz
    ];
    var geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geometry.setIndex([0, 1, 2, 2, 1, 3]);
    geometry.computeVertexNormals();
    var mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
      color: color, roughness: 0.95, side: THREE.DoubleSide
    }));
    scene.add(mesh);
  }

  function addContextRoadNetwork(originLat, originLng) {
    var positions = [];
    graphEdges.forEach(function (edge) {
      var a = graphNodes[edge.from];
      var b = graphNodes[edge.to];
      if (!a || !b) return;
      var pointA = project(a.lat, a.lng, originLat, originLng);
      var pointB = project(b.lat, b.lng, originLat, originLng);
      positions.push(
        pointA.x, 0.12, pointA.z,
        pointB.x, 0.12, pointB.z
      );
    });
    if (!positions.length) return;
    var geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    var material = new THREE.LineBasicMaterial({ color: 0xb7c1c9, transparent: true, opacity: 0.9 });
    scene.add(new THREE.LineSegments(geometry, material));
  }

  function disposeScene() {
    if (!scene) return;
    scene.traverse(function (obj) {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        if (Array.isArray(obj.material)) obj.material.forEach(function (m) { m.dispose(); });
        else obj.material.dispose();
      }
    });
    scene = null;
    routeTracer = null;
    routeTracerHalo = null;
  }

  function closeBriefing() {
    playing = false;
    disposed = true;
    if (animationFrame) cancelAnimationFrame(animationFrame);
    if (renderer) {
      renderer.dispose();
      if (renderer.domElement && renderer.domElement.parentNode) {
        renderer.domElement.parentNode.removeChild(renderer.domElement);
      }
    }
    disposeScene();
    renderer = null;
    camera = null;
    if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
    overlay = null;
    if (briefingStyle && briefingStyle.parentNode) briefingStyle.parentNode.removeChild(briefingStyle);
    briefingStyle = null;
    window.removeEventListener('resize', resizeHandler);
  }

  // Interpolate by cumulative travelled distance, not by node index.
  // This keeps camera motion spatially uniform when OSM segments vary in length.
  function interpolatePath(path, t) {
    if (!path.length) return new THREE.Vector3();
    if (path.length === 1) return new THREE.Vector3(path[0].x, path[0].y, path[0].z);
    var target = Math.max(0, Math.min(1, t));
    var low = 0;
    var high = path.length - 1;
    while (low < high - 1) {
      var mid = Math.floor((low + high) / 2);
      if (path[mid].distance < target) low = mid;
      else high = mid;
    }
    var a = path[low];
    var b = path[high];
    var span = b.distance - a.distance;
    var f = span > 0 ? (target - a.distance) / span : 0;
    return new THREE.Vector3(
      a.x + (b.x - a.x) * f,
      a.y + (b.y - a.y) * f,
      a.z + (b.z - a.z) * f
    );
  }

  function getCameraPoint(t) {
    if (cameraCurve) return cameraCurve.getPointAt(Math.max(0, Math.min(1, t)));
    return interpolatePath(cameraPath, t);
  }

  function setOverviewCamera() {
    var height = Math.max(100, routeExtent * 0.72);
    var offset = Math.max(130, routeExtent * 0.95);
    camera.position.set(routeCenter.x, height, routeCenter.z + offset);
    camera.lookAt(routeCenter.x, 0, routeCenter.z);
  }

  function easeProgress(progress) {
    var t = Math.max(0, Math.min(1, progress));
    return t * t * t * (t * (t * 6 - 15) + 10);
  }

  function updateCamera(progress) {
    if (!cameraPath.length) return;
    // Quintic smootherstep: cinematic ease-in/ease-out instead of constant-speed motion.
    var t = easeProgress(progress);
    var pos;
    var look;
    if (t < 0.12) {
      var p = t / 0.12;
      var openingHeight = Math.max(140, routeExtent * 0.85);
      var openingOffset = Math.max(180, routeExtent * 1.05);
      pos = new THREE.Vector3(
        routeCenter.x,
        openingHeight - p * openingHeight * 0.42,
        routeCenter.z + openingOffset - p * openingOffset * 0.42
      );
      look = getCameraPoint(0.12);
    } else if (t > 0.90) {
      var q = (t - 0.90) / 0.10;
      var end = getCameraPoint(1);
      var overviewHeight = Math.max(160, routeExtent * 0.9);
      var overviewOffset = Math.max(190, routeExtent * 1.1);
      pos = new THREE.Vector3(
        end.x * (1 - q) + routeCenter.x * q,
        95 * (1 - q) + overviewHeight * q,
        end.z * (1 - q) + (routeCenter.z + overviewOffset) * q
      );
      look = getCameraPoint(0.72 + q * 0.28);
    } else {
      var follow = (t - 0.12) / 0.78;
      var center = getCameraPoint(follow);
      var ahead = getCameraPoint(Math.min(1, follow + 0.025));
      var dx = ahead.x - center.x;
      var dz = ahead.z - center.z;
      var length = Math.max(1, Math.sqrt(dx * dx + dz * dz));
      pos = new THREE.Vector3(center.x - dx / length * 38, center.y + 24, center.z - dz / length * 38);
      look = new THREE.Vector3(center.x + dx / length * 24, center.y + 3, center.z + dz / length * 24);
    }
    camera.position.copy(pos);
    camera.lookAt(look);
  }

  function frame(now) {
    if (disposed || !renderer) return;
    if (!lastFrame) lastFrame = now;
    var delta = Math.min(0.15, (now - lastFrame) / 1000);
    lastFrame = now;

    var shouldUpdateCamera = playing;
    if (playing) {
      elapsed += delta * speed;
      if (elapsed >= duration) {
        elapsed = duration;
        playing = false;
        if (overlay) {
          var playBtn = overlay.querySelector('[data-action="play"]');
          if (playBtn) playBtn.textContent = '再生';
        }
      }
    }
    var progress = duration > 0 ? Math.max(0, Math.min(1, elapsed / duration)) : 0;
    if (shouldUpdateCamera) updateCamera(progress);
    if (routeTracer && cameraPath.length) {
      var easedProgress = easeProgress(progress);
      var traceProgress = easedProgress <= 0.12 ? 0 : easedProgress >= 0.90 ? 1 : (easedProgress - 0.12) / 0.78;
      var tracePoint = getCameraPoint(traceProgress);
      routeTracer.position.set(tracePoint.x, tracePoint.y + 2.4, tracePoint.z);
      if (routeTracerHalo) {
        routeTracerHalo.position.set(tracePoint.x, tracePoint.y + 0.8, tracePoint.z);
        var pulse = 1 + 0.14 * (0.5 + 0.5 * Math.sin(now * 0.006));
        routeTracerHalo.scale.set(pulse, pulse, pulse);
      }
    }
    var seek = overlay.querySelector('[data-action="seek"]');
    if (seek && shouldUpdateCamera) seek.value = String(Math.round(progress * 1000));
    renderer.render(scene, camera);
    animationFrame = requestAnimationFrame(frame);
  }

  function addSchematicBlocks(points) {
    // Procedural streetscape: varied building massing, roof caps, facade windows, and trees.
    var maxBuildings = Math.min(180, Math.max(48, points.length * 4));
    var bodyGeo = new THREE.BoxGeometry(1, 1, 1);
    var roofGeo = new THREE.BoxGeometry(1, 1, 1);
    var windowGeo = new THREE.BoxGeometry(1, 1, 1);
    var podiums = new THREE.InstancedMesh(bodyGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.76 }), maxBuildings);
    var bodyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.86 });
    var roofMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
    var windowMat = new THREE.MeshStandardMaterial({
      color: 0xb8d5de, emissive: 0x243b45, emissiveIntensity: 0.12, roughness: 0.28, metalness: 0.12
    });
    var balconyMat = new THREE.MeshStandardMaterial({ color: 0x6c7776, roughness: 0.7 });
    var bodies = new THREE.InstancedMesh(bodyGeo, bodyMat, maxBuildings);
    var roofs = new THREE.InstancedMesh(roofGeo, roofMat, maxBuildings);
    var penthouses = new THREE.InstancedMesh(bodyGeo, bodyMat, maxBuildings);
    var balconies = new THREE.InstancedMesh(roofGeo, balconyMat, maxBuildings * 4);
    var windows = new THREE.InstancedMesh(windowGeo, windowMat, maxBuildings * 36);
    var matrix = new THREE.Matrix4();
    var position = new THREE.Vector3();
    var rotation = new THREE.Quaternion();
    var scale = new THREE.Vector3();
    var up = new THREE.Vector3(0, 1, 0);
    var bodyColors = [0xe2d5c4, 0xc9d6d8, 0xd5c8b7, 0xbac8c5, 0xd9d6ca, 0xc7c1b8, 0xc4d0d9, 0xe0d8cc];
    var roofColors = [0x59666b, 0x766657, 0x597069, 0x696b74, 0x8a7562];
    var windowIndex = 0;
    var balconyIndex = 0;

    function setInstance(mesh, index, x, y, z, sx, sy, sz, yaw) {
      position.set(x, y, z);
      rotation.setFromAxisAngle(up, yaw);
      scale.set(sx, sy, sz);
      matrix.compose(position, rotation, scale);
      mesh.setMatrixAt(index, matrix);
    }

    function localToWorld(x, z, lx, lz, yaw) {
      return {
        x: x + lx * Math.cos(yaw) + lz * Math.sin(yaw),
        z: z - lx * Math.sin(yaw) + lz * Math.cos(yaw)
      };
    }

    for (var i = 0; i < maxBuildings; i++) {
      var t = (i + 0.5) / maxBuildings;
      var p = interpolatePath(points, t);
      var ahead = interpolatePath(points, Math.min(1, t + 0.02));
      var dx = ahead.x - p.x;
      var dz = ahead.z - p.z;
      var len = Math.max(1, Math.hypot(dx, dz));
      var side = i % 2 === 0 ? 1 : -1;
      var offset = 11 + (i % 5) * 6.5;
      var x = p.x + (-dz / len) * offset * side;
      var z = p.z + (dx / len) * offset * side;
      var yaw = Math.atan2(dx, dz);
      var width = 9 + (i * 7 % 10);
      var depth = 10 + (i * 11 % 14);
      var height = 8 + (i * 13 % 25);
      var floors = Math.max(1, Math.floor(height / 3.2));

      setInstance(podiums, i, x, 0.55, z, width + 2.4, 1.1, depth + 2.4, yaw);
      podiums.setColorAt(i, new THREE.Color([0x9b978d, 0x858e8b, 0xa69a89, 0x828985][i % 4]));
      setInstance(bodies, i, x, height / 2, z, width, height, depth, yaw);
      bodies.setColorAt(i, new THREE.Color(bodyColors[i % bodyColors.length]));
      setInstance(roofs, i, x, height + 0.35, z, width + 1.2, 0.7, depth + 1.2, yaw);
      roofs.setColorAt(i, new THREE.Color(roofColors[i % roofColors.length]));
      var penthouseHeight = height > 16 ? 2.8 + (i % 3) : 0.2;
      setInstance(penthouses, i, x, height + 0.7 + penthouseHeight / 2, z, width * 0.48, penthouseHeight, depth * 0.52, yaw);
      penthouses.setColorAt(i, new THREE.Color(roofColors[(i + 2) % roofColors.length]));

      // Put a small grid of windows on the facade facing the route.
      var localX = side * (width / 2 + 0.07);
      var columns = Math.max(2, Math.min(4, Math.floor(depth / 4)));
      for (var floor = 0; floor < floors; floor++) {
        if (floor > 0 && floor % 2 === 0 && balconyIndex < balconies.count) {
          var balconyFace = localToWorld(x, z, localX + side * 0.45, 0, yaw);
          setInstance(balconies, balconyIndex++, balconyFace.x, 1.8 + floor * 3.1, balconyFace.z, 1.1, 0.18, depth * 0.8, yaw);
        }
        for (var col = 0; col < columns; col++) {
          if (windowIndex >= windows.count) break;
          var localZ = (col - (columns - 1) / 2) * (depth / (columns + 0.4));
          var facade = localToWorld(x, z, localX, localZ, yaw);
          setInstance(windows, windowIndex, facade.x, 1.6 + floor * 3.1, facade.z, 0.12, 1.15, 1.35, yaw);
          windowIndex++;
        }
      }
    }
    windows.count = windowIndex;
    balconies.count = balconyIndex;
    podiums.instanceMatrix.needsUpdate = true;
    bodies.instanceMatrix.needsUpdate = true;
    roofs.instanceMatrix.needsUpdate = true;
    penthouses.instanceMatrix.needsUpdate = true;
    balconies.instanceMatrix.needsUpdate = true;
    windows.instanceMatrix.needsUpdate = true;
    if (podiums.instanceColor) podiums.instanceColor.needsUpdate = true;
    if (bodies.instanceColor) bodies.instanceColor.needsUpdate = true;
    if (roofs.instanceColor) roofs.instanceColor.needsUpdate = true;
    if (penthouses.instanceColor) penthouses.instanceColor.needsUpdate = true;
    scene.add(podiums, bodies, roofs, penthouses, balconies, windows);

    // Low polygon trees add scale and color without a large draw-call cost.
    var treeCount = Math.min(42, Math.max(16, Math.floor(points.length * 1.5)));
    var trunk = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.45, 0.7, 5, 6),
      new THREE.MeshStandardMaterial({ color: 0x806b59, roughness: 1 }),
      treeCount
    );
    var canopy = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(1, 1),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 }),
      treeCount
    );
    for (var ti = 0; ti < treeCount; ti++) {
      var treeT = (ti + 0.35) / treeCount;
      var treePoint = interpolatePath(points, treeT);
      var treeAhead = interpolatePath(points, Math.min(1, treeT + 0.02));
      var tdx = treeAhead.x - treePoint.x;
      var tdz = treeAhead.z - treePoint.z;
      var tlen = Math.max(1, Math.hypot(tdx, tdz));
      var treeSide = ti % 2 === 0 ? 1 : -1;
      var treeOffset = 13 + (ti % 3) * 5;
      var tx = treePoint.x + (-tdz / tlen) * treeOffset * treeSide;
      var tz = treePoint.z + (tdx / tlen) * treeOffset * treeSide;
      var treeSize = 3.2 + (ti % 4) * 0.65;
      setInstance(trunk, ti, tx, 2.5, tz, 1, 1, 1, 0);
      setInstance(canopy, ti, tx, 6.2 + treeSize * 0.25, tz, treeSize, treeSize * 1.15, treeSize, 0);
      canopy.setColorAt(ti, new THREE.Color([0x648a70, 0x78966d, 0x557e69, 0x8a9b6e][ti % 4]));
    }
    trunk.instanceMatrix.needsUpdate = true;
    canopy.instanceMatrix.needsUpdate = true;
    if (canopy.instanceColor) canopy.instanceColor.needsUpdate = true;
    scene.add(trunk, canopy);
  }

  function addEndpointMarker(point, kind) {
    var isStart = kind === 'start';
    var color = isStart ? 0x35e6c0 : 0xff6687;
    var group = new THREE.Group();
    group.position.set(point.x, point.y, point.z);

    var base = new THREE.Mesh(
      new THREE.CylinderGeometry(2.5, 3.8, 0.7, 32),
      new THREE.MeshStandardMaterial({ color: 0x172633, metalness: 0.72, roughness: 0.28 })
    );
    base.position.y = 0.35;
    group.add(base);

    var outerRing = new THREE.Mesh(
      new THREE.TorusGeometry(5.2, 0.24, 8, 48),
      new THREE.MeshBasicMaterial({ color: color, transparent: true, opacity: 0.95 })
    );
    outerRing.rotation.x = -Math.PI / 2;
    outerRing.position.y = 0.78;
    group.add(outerRing);

    var innerRing = new THREE.Mesh(
      new THREE.TorusGeometry(3.2, 0.1, 6, 40),
      new THREE.MeshBasicMaterial({ color: color, transparent: true, opacity: 0.55 })
    );
    innerRing.rotation.x = -Math.PI / 2;
    innerRing.position.y = 0.82;
    group.add(innerRing);

    var beacon = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.42, 6.5, 12),
      new THREE.MeshBasicMaterial({ color: color, transparent: true, opacity: 0.78 })
    );
    beacon.position.y = 4.1;
    group.add(beacon);

    var core = new THREE.Mesh(
      new THREE.OctahedronGeometry(1.35, 0),
      new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: color, emissiveIntensity: 1.35, metalness: 0.35, roughness: 0.18 })
    );
    core.position.y = 7.7;
    group.add(core);

    var glow = new THREE.Mesh(
      new THREE.SphereGeometry(2.1, 16, 12),
      new THREE.MeshBasicMaterial({ color: color, transparent: true, opacity: 0.16, depthWrite: false })
    );
    glow.position.y = 7.7;
    group.add(glow);

    var labelCanvas = document.createElement('canvas');
    labelCanvas.width = 512;
    labelCanvas.height = 128;
    var ctx = labelCanvas.getContext('2d');
    ctx.clearRect(0, 0, 512, 128);
    ctx.fillStyle = 'rgba(8, 19, 31, 0.88)';
    ctx.beginPath();
    ctx.roundRect(8, 8, 496, 112, 30);
    ctx.fill();
    ctx.strokeStyle = isStart ? 'rgba(53,230,192,.9)' : 'rgba(255,102,135,.9)';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.fillStyle = isStart ? '#65f5d5' : '#ff8da5';
    ctx.font = '700 46px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(isStart ? 'START' : 'FINISH', 256, 65);
    var labelTexture = new THREE.CanvasTexture(labelCanvas);
    labelTexture.colorSpace = THREE.SRGBColorSpace;
    var label = new THREE.Sprite(new THREE.SpriteMaterial({ map: labelTexture, transparent: true, depthTest: false, depthWrite: false }));
    label.scale.set(24, 6, 1);
    label.position.y = 13;
    group.add(label);

    scene.add(group);
    return group;
  }

  function formatRouteDistance(meters) {
    return meters >= 1000 ? (meters / 1000).toFixed(1) + ' km' : Math.round(meters) + ' m';
  }

  function updateBriefingMetrics(nodes, distanceMeters) {
    if (!overlay) return;
    var distanceEl = overlay.querySelector('[data-metric="distance"]');
    var etaEl = overlay.querySelector('[data-metric="eta"]');
    var ascentEl = overlay.querySelector('[data-metric="ascent"]');
    if (distanceEl) distanceEl.textContent = formatRouteDistance(distanceMeters);
    var estimatedMinutes = typeof window.estimateRideTimeMinutes === 'function'
      ? window.estimateRideTimeMinutes(distanceMeters)
      : Math.max(1, Math.round(distanceMeters / 250));
    if (etaEl) etaEl.textContent = estimatedMinutes + ' min';
    if (ascentEl) {
      var ascent = 0;
      var knownSegments = 0;
      for (var i = 1; i < nodes.length; i++) {
        if (nodes[i - 1].ele == null || nodes[i].ele == null) continue;
        ascent += Math.max(0, nodes[i].ele - nodes[i - 1].ele);
        knownSegments++;
      }
      ascentEl.textContent = knownSegments >= Math.max(1, Math.ceil((nodes.length - 1) * 0.6))
        ? '+' + Math.round(ascent) + ' m'
        : '—';
    }
  }

  function buildScene() {
    if (typeof THREE === 'undefined') throw new Error('Three.jsを読み込めませんでした。');
    if (!Array.isArray(optPathNodes) || optPathNodes.length < 2) {
      throw new Error('表示できる経路がありません。');
    }
    var nodes = optPathNodes.map(function (id) { return graphNodes[id]; }).filter(Boolean);
    if (nodes.length < 2) throw new Error('経路ノードを取得できませんでした。');

    var originLat = nodes[0].lat;
    var originLng = nodes[0].lng;
    routePoints = nodes.map(function (node) {
      var p = project(node.lat, node.lng, originLat, originLng);
      return { x: p.x, y: node.ele == null ? 0 : Math.max(0, node.ele - (nodes[0].ele || 0)), z: p.z };
    });
    var minY = Math.min.apply(null, routePoints.map(function (p) { return p.y; }));
    routePoints.forEach(function (p) { p.y -= minY; });

    // addSchematicBlocks() also interpolates this path. Assign cumulative normalized
    // distance first; without it, interpolation produces NaN transforms and every
    // procedural building/tree silently disappears from the scene.
    var routeLength = 0;
    routePoints[0].distance = 0;
    for (var pathIndex = 1; pathIndex < routePoints.length; pathIndex++) {
      routeLength += Math.hypot(
        routePoints[pathIndex].x - routePoints[pathIndex - 1].x,
        routePoints[pathIndex].z - routePoints[pathIndex - 1].z
      );
      routePoints[pathIndex].distance = routeLength;
    }
    if (routeLength > 0) routePoints.forEach(function (p) { p.distance /= routeLength; });

    var minX = Math.min.apply(null, routePoints.map(function (p) { return p.x; }));
    var maxX = Math.max.apply(null, routePoints.map(function (p) { return p.x; }));
    var minZ = Math.min.apply(null, routePoints.map(function (p) { return p.z; }));
    var maxZ = Math.max.apply(null, routePoints.map(function (p) { return p.z; }));
    routeCenter = { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2 };
    routeExtent = Math.max(100, Math.hypot(maxX - minX, maxZ - minZ));
    var sceneScale = Math.max(1200, routeExtent * 3);

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x172633);
    scene.fog = new THREE.Fog(0x172633, sceneScale * 0.32, sceneScale * 1.05);
    camera = new THREE.PerspectiveCamera(52, 1, 0.1, Math.max(1800, routeExtent * 4));
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.7));
    renderer.shadowMap.enabled = false;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    overlay.querySelector('.briefing-stage').appendChild(renderer.domElement);

    scene.add(new THREE.HemisphereLight(0xdceeff, 0x465047, 2.0));
    var sun = new THREE.DirectionalLight(0xffd3a1, 2.7);
    sun.position.set(-100, 220, 120);
    scene.add(sun);
    var grid = new THREE.GridHelper(sceneScale, 72, 0x247da0, 0x143c57);
    grid.position.set(routeCenter.x, 0.015, routeCenter.z);
    grid.material.transparent = true;
    grid.material.opacity = 0.22;
    scene.add(grid);

    var ground = new THREE.Mesh(
      new THREE.PlaneGeometry(sceneScale, sceneScale),
      new THREE.MeshStandardMaterial({ color: 0x263640, roughness: 1 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -1;
    scene.add(ground);

    // Draw the acquired OSM road network without mutating shared graph nodes.
    addContextRoadNetwork(originLat, originLng);

    var routeVectors = routePoints.map(function (p) { return new THREE.Vector3(p.x, p.y + 0.9, p.z); });
    addLine(routeVectors, 0x54e8ff, 5);
    for (var i = 1; i < routePoints.length; i++) {
      makeRoad(routePoints[i - 1], routePoints[i], 5.5, 0x245d78, routePoints[i].y + 0.25);
    }
    addSchematicBlocks(routePoints);

    addEndpointMarker(routePoints[0], 'start');
    var end = routePoints[routePoints.length - 1];
    addEndpointMarker(end, 'goal');

    cameraPath = [];
    var total = 0;
    var cumulative = [0];
    for (var j = 1; j < routePoints.length; j++) {
      var dx = routePoints[j].x - routePoints[j - 1].x;
      var dz = routePoints[j].z - routePoints[j - 1].z;
      total += Math.sqrt(dx * dx + dz * dz);
      cumulative.push(total);
    }
    cameraPath = routePoints.map(function (p, index) {
      return { x: p.x, y: p.y, z: p.z, distance: total ? cumulative[index] / total : index / (routePoints.length - 1) };
    });
    cameraCurve = new THREE.CatmullRomCurve3(
      cameraPath.map(function (p) { return new THREE.Vector3(p.x, p.y, p.z); }),
      false,
      'centripetal',
      0.5
    );
    cameraCurve.arcLengthDivisions = Math.max(200, cameraPath.length * 8);
    cameraCurve.updateArcLengths();
    routeTracer = new THREE.Mesh(
      new THREE.SphereGeometry(2.0, 12, 10),
      new THREE.MeshBasicMaterial({ color: 0xa8fbff, toneMapped: false })
    );
    routeTracerHalo = new THREE.Mesh(
      new THREE.TorusGeometry(4.5, 0.18, 6, 28),
      new THREE.MeshBasicMaterial({ color: 0x52e8ff, transparent: true, opacity: 0.72, toneMapped: false })
    );
    routeTracerHalo.rotation.x = Math.PI / 2;
    scene.add(routeTracerHalo, routeTracer);
    duration = Math.max(12, Math.min(24, total / 18));
    updateBriefingMetrics(nodes, total);
    resize();
    updateCamera(0);
  }

  function resize() {
    if (!renderer || !overlay) return;
    var stage = overlay.querySelector('.briefing-stage');
    var width = Math.max(1, stage.clientWidth);
    var height = Math.max(1, stage.clientHeight);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }

  function createOverlay() {
    briefingStyle = element('style');
    briefingStyle.textContent = `
      #routeBriefing { position:fixed; inset:0; z-index:99999; background:#101923; color:#f4f7fa; font-family:Arial,"Noto Sans JP",sans-serif; }
      #routeBriefing .briefing-stage { position:absolute; inset:0; overflow:hidden; }
      #routeBriefing canvas { display:block; width:100%; height:100%; }
      #routeBriefing .briefing-top { position:absolute; top:18px; left:20px; right:20px; display:flex; justify-content:space-between; gap:12px; pointer-events:none; }
      #routeBriefing .briefing-title { font-size:14px; letter-spacing:.12em; color:#c8d5e1; }
      #routeBriefing .briefing-note { font-size:12px; color:#c0cbd5; text-align:right; }
      #routeBriefing .briefing-hud { position:absolute; top:58px; left:20px; width:min(420px,calc(100% - 40px)); padding:13px 15px; border:1px solid rgba(103,213,255,.3); border-radius:14px; background:rgba(7,19,32,.68); box-shadow:0 10px 32px rgba(0,0,0,.18),inset 0 1px 0 rgba(255,255,255,.08); backdrop-filter:blur(12px); box-sizing:border-box; }
      #routeBriefing .briefing-hud-label { margin-bottom:9px; color:#7ddfff; font-size:10px; letter-spacing:.16em; }
      #routeBriefing .briefing-metrics { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:8px; }
      #routeBriefing .briefing-metric { min-width:0; padding-right:8px; border-right:1px solid rgba(255,255,255,.12); }
      #routeBriefing .briefing-metric:last-child { border-right:0; }
      #routeBriefing .briefing-metric-label { color:#a9bac9; font-size:9px; letter-spacing:.08em; }
      #routeBriefing .briefing-metric-value { margin-top:3px; color:#f2f8ff; font-size:17px; font-weight:700; font-variant-numeric:tabular-nums; }

      #routeBriefing .briefing-controls { position:absolute; left:50%; bottom:22px; transform:translateX(-50%); width:min(760px,calc(100% - 28px)); padding:14px 16px; border:1px solid rgba(255,255,255,.2); border-radius:16px; background:rgba(13,24,35,.78); backdrop-filter:blur(14px); box-sizing:border-box; }
      #routeBriefing .briefing-buttons { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
      #routeBriefing button, #routeBriefing select { border:1px solid rgba(255,255,255,.22); border-radius:9px; padding:9px 13px; color:#f4f7fa; background:#263747; cursor:pointer; }
      #routeBriefing button.primary { background:#1769d2; }
      #routeBriefing input[type=range] { width:100%; margin:12px 0 7px; accent-color:#70b5ff; }
      #routeBriefing .briefing-footer { display:flex; justify-content:space-between; gap:10px; color:#c0cbd5; font-size:11px; }
      @media(max-width:600px) { #routeBriefing .briefing-top { top:12px; left:12px; right:12px; } #routeBriefing .briefing-note { max-width:48%; } #routeBriefing .briefing-hud { top:52px; left:12px; width:min(370px,calc(100% - 24px)); padding:11px 12px; } #routeBriefing .briefing-metric-value { font-size:15px; } #routeBriefing .briefing-controls { bottom:12px; padding:11px; } #routeBriefing button { padding:9px 10px; } }
    `;
    document.head.appendChild(briefingStyle);
    overlay = element('div');
    overlay.id = 'routeBriefing';
    var stage = element('div', 'briefing-stage');
    var top = element('div', 'briefing-top');
    top.appendChild(element('div', 'briefing-title', 'ROUTE BRIEFING / 3D PREVIEW'));
    top.appendChild(element('div', 'briefing-note', '自動生成の街並みモデル — 実際の建物形状ではありません'));
    var hud = element('div', 'briefing-hud');
    hud.appendChild(element('div', 'briefing-hud-label', 'MISSION DATA / ROUTE OVERVIEW'));
    var metrics = element('div', 'briefing-metrics');
    [['DISTANCE', 'distance'], ['EST. RIDE', 'eta'], ['CLIMB', 'ascent']].forEach(function(item) {
      var metric = element('div', 'briefing-metric');
      metric.appendChild(element('div', 'briefing-metric-label', item[0]));
      var value = element('div', 'briefing-metric-value', '—');
      value.dataset.metric = item[1];
      metric.appendChild(value);
      metrics.appendChild(metric);
    });
    hud.appendChild(metrics);
    var controls = element('div', 'briefing-controls');
    var buttons = element('div', 'briefing-buttons');
    var play = element('button', 'primary', '一時停止');
    play.dataset.action = 'play';
    var replay = element('button', '', '最初から');
    replay.dataset.action = 'replay';
    var overview = element('button', '', '俯瞰');
    overview.dataset.action = 'overview';
    var speedSelect = element('select');
    speedSelect.innerHTML = '<option value="2.4">2.4×</option><option value="4.5" selected>4.5×</option><option value="6">6.0×</option><option value="8">8.0×</option>';
    speedSelect.setAttribute('aria-label', 'カメラ速度');
    var exit = element('button', '', '2D地図へ戻る');
    exit.dataset.action = 'exit';
    buttons.appendChild(play); buttons.appendChild(replay); buttons.appendChild(overview);
    buttons.appendChild(speedSelect); buttons.appendChild(exit);
    var seek = element('input');
    seek.type = 'range'; seek.min = '0'; seek.max = '1000'; seek.value = '0';
    seek.dataset.action = 'seek';
    var footer = element('div', 'briefing-footer');
    footer.appendChild(element('span', '', '出発地 → 目的地'));
    footer.appendChild(element('span', '', 'カメラ移動速度'));
    controls.appendChild(buttons); controls.appendChild(seek); controls.appendChild(footer);
    overlay.appendChild(stage); overlay.appendChild(top); overlay.appendChild(hud); overlay.appendChild(controls);
    document.body.appendChild(overlay);

    play.addEventListener('click', function () {
      playing = !playing;
      play.textContent = playing ? '一時停止' : '再生';
      if (elapsed >= duration && playing) elapsed = 0;
    });
    replay.addEventListener('click', function () {
      elapsed = 0; playing = true; play.textContent = '一時停止'; updateCamera(0);
    });
    overview.addEventListener('click', function () {
      playing = false; play.textContent = '再生'; elapsed = duration;
      setOverviewCamera();
    });
    exit.addEventListener('click', closeBriefing);
    speedSelect.addEventListener('change', function () { speed = Number(speedSelect.value) || 4.5; });
    seek.addEventListener('input', function () {
      elapsed = Number(seek.value) / 1000 * duration;
      playing = false; play.textContent = '再生'; updateCamera(elapsed / duration);
    });
  }

  window.stop3DBriefing = closeBriefing;

  window.start3DBriefing = function () {
    closeBriefing();
    disposed = false;
    playing = false;
    elapsed = 0;
    lastFrame = 0;
    speed = 4.5;
    try {
      createOverlay();
      buildScene();
      window.addEventListener('resize', resizeHandler);
      playing = true;
      var playBtn = overlay.querySelector('[data-action="play"]');
      if (playBtn) playBtn.textContent = '一時停止';
      animationFrame = requestAnimationFrame(frame);
    } catch (error) {
      closeBriefing();
      if (typeof setStatus === 'function') {
        setStatus('3Dブリーフィングを開始できませんでした: ' + error.message, 'error');
      }
    }
  };

})();

