(function () {
  "use strict";

  const ARENA = { width: 4.9, height: 2.4 };
  const HOME = { x: 0.4, y: 0.4, theta: 0 };
  const CENTERLINE_Y = ARENA.height / 2;
  const CENTERLINE_SNAP_M = 0.08;
  const ACTIONS = ["DRIVE_ONLY", "COLLECT_WEIGHT", "RETURN_HOME", "UNLOAD", "WAIT"];
  const WEIGHT_RADIUS_M = 0.075;
  const WAYPOINT_SNAP_RADIUS_M = 0.16;
  const START_ZONE = { x: 0, y: 0, width: 0.6, height: 0.6 };

  const canvas = document.getElementById("arenaCanvas");
  const ctx = canvas.getContext("2d");

  const els = {
    modeBadge: document.getElementById("modeBadge"),
    editModeBtn: document.getElementById("editModeBtn"),
    waypointModeBtn: document.getElementById("waypointModeBtn"),
    editPanel: document.getElementById("editPanel"),
    waypointPanel: document.getElementById("waypointPanel"),
    safetyMarginInput: document.getElementById("safetyMarginInput"),
    addRedBtn: document.getElementById("addRedBtn"),
    addGreenBtn: document.getElementById("addGreenBtn"),
    addWallBtn: document.getElementById("addWallBtn"),
    deleteSelectedBtn: document.getElementById("deleteSelectedBtn"),
    clearWeightsBtn: document.getElementById("clearWeightsBtn"),
    clearWallsBtn: document.getElementById("clearWallsBtn"),
    confirmFieldBtn: document.getElementById("confirmFieldBtn"),
    selectedObjectEditor: document.getElementById("selectedObjectEditor"),
    addWaypointToolBtn: document.getElementById("addWaypointToolBtn"),
    snapWaypointBtn: document.getElementById("snapWaypointBtn"),
    generateWeightsBtn: document.getElementById("generateWeightsBtn"),
    deleteWaypointBtn: document.getElementById("deleteWaypointBtn"),
    clearWaypointsBtn: document.getElementById("clearWaypointsBtn"),
    returnEditBtn: document.getElementById("returnEditBtn"),
    segmentList: document.getElementById("segmentList"),
    waypointTableBody: document.getElementById("waypointTableBody"),
    warningsList: document.getElementById("warningsList"),
    exportText: document.getElementById("exportText"),
    exportWaypointBtn: document.getElementById("exportWaypointBtn"),
    exportLegacyBtn: document.getElementById("exportLegacyBtn"),
    copyExportBtn: document.getElementById("copyExportBtn")
  };

  const state = {
    mode: "edit",
    activeTool: "red",
    fieldFrozen: false,
    safetyMargin: 0.2,
    selected: null,
    drag: null,
    snapPreview: null,
    hoverPreview: null,
    addingWaypoints: false,
    addFromIndex: null,
    nextWeightId: 1,
    nextWallId: 1,
    nextWaypointId: 1,
    weights: [],
    walls: [],
    waypoints: []
  };

  function newId(prefix) {
    if (prefix === "weight") return `weight-${state.nextWeightId++}`;
    if (prefix === "wall") return `wall-${state.nextWallId++}`;
    return `waypoint-${state.nextWaypointId++}`;
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function snapCenterlineY(y) {
    return Math.abs(y - CENTERLINE_Y) <= CENTERLINE_SNAP_M ? CENTERLINE_Y : y;
  }

  function fmt(value) {
    return Number(value).toFixed(2);
  }

  function escapeCpp(value) {
    return String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function getScale() {
    const pad = 44;
    const usableW = canvas.width - pad * 2;
    const usableH = canvas.height - pad * 2;
    const scale = Math.min(usableW / ARENA.width, usableH / ARENA.height);
    const fieldW = ARENA.width * scale;
    const fieldH = ARENA.height * scale;
    return {
      scale,
      left: Math.round((canvas.width - fieldW) / 2),
      top: Math.round((canvas.height - fieldH) / 2),
      width: fieldW,
      height: fieldH
    };
  }

  function mToPx(point) {
    const s = getScale();
    return { x: s.left + point.x * s.scale, y: s.top + point.y * s.scale };
  }

  function pxToM(point) {
    const s = getScale();
    return { x: (point.x - s.left) / s.scale, y: (point.y - s.top) / s.scale };
  }

  function pointerPos(evt) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (evt.clientX - rect.left) * (canvas.width / rect.width),
      y: (evt.clientY - rect.top) * (canvas.height / rect.height)
    };
  }

  function setMode(mode) {
    state.mode = mode;
    state.selected = null;
    state.addingWaypoints = mode === "waypoint";
    state.addFromIndex = null;
    els.editModeBtn.classList.toggle("active", mode === "edit");
    els.waypointModeBtn.classList.toggle("active", mode === "waypoint");
    els.editPanel.classList.toggle("hidden", mode !== "edit");
    els.waypointPanel.classList.toggle("hidden", mode !== "waypoint");
    setTool(mode === "edit" ? "red" : "waypoint");
    updateModeBadge();
    sync();
  }

  function updateModeBadge() {
    if (state.mode === "edit") {
      els.modeBadge.textContent = "Edit Field Mode";
    } else {
      els.modeBadge.textContent = state.addingWaypoints ? "Waypoint: Add Next" : "Waypoint: Edit/Insert";
    }
  }

  function getAddSourceWaypoint() {
    if (state.addFromIndex !== null && state.waypoints[state.addFromIndex]) {
      return state.waypoints[state.addFromIndex];
    }
    return state.waypoints[state.waypoints.length - 1] || null;
  }

  function placeNextWaypoint(x, y, action, label) {
    let waypoint;
    if (state.addFromIndex !== null && state.waypoints[state.addFromIndex]) {
      const insertIndex = state.addFromIndex + 1;
      waypoint = addWaypointAt(insertIndex, x, y, action, label);
      state.addFromIndex = insertIndex;
    } else {
      waypoint = addWaypoint(x, y, action, label);
    }
    return waypoint;
  }

  function addWeight(type, x, y) {
    return createWeightPair(type, x, y);
  }

  function createSingleWeight(type, x, y, label, mirrorGroup) {
    const count = state.weights.filter((w) => w.type === type).length + 1;
    const colorName = type === "RED_WEIGHT" ? "Red" : "Green";
    const weight = {
      id: newId("weight"),
      x: clamp(x, 0, ARENA.width),
      y: clamp(y, 0, ARENA.height),
      type,
      label: label || `${colorName} ${count}`,
      mirrorGroup: mirrorGroup || ""
    };
    state.weights.push(weight);
    return weight;
  }

  function createWeightPair(type, x, y) {
    const mirrorGroup = `mirror-${Date.now()}-${state.nextWeightId}`;
    const first = createSingleWeight(type, x, snapCenterlineY(y), "", mirrorGroup);
    if (Math.abs(first.y - CENTERLINE_Y) > 0.01) {
      const second = createSingleWeight(type, first.x, ARENA.height - first.y, `${first.label} mirror`, mirrorGroup);
      second.type = first.type;
    }
    state.selected = { kind: "weight", id: first.id };
    return first;
  }

  function updateMirroredWeight(weight, changedKey) {
    if (!weight.mirrorGroup) return;
    const partners = state.weights.filter((w) => w.mirrorGroup === weight.mirrorGroup && w.id !== weight.id);
    weight.y = snapCenterlineY(weight.y);
    if (weight.y === CENTERLINE_Y) {
      weight.y = CENTERLINE_Y;
      state.weights = state.weights.filter((w) => w.id === weight.id || w.mirrorGroup !== weight.mirrorGroup);
      return;
    }
    if (!partners.length && (changedKey === "x" || changedKey === "y")) {
      createSingleWeight(weight.type, weight.x, ARENA.height - weight.y, `${weight.label} mirror`, weight.mirrorGroup);
      return;
    }
    partners.forEach((partner) => {
      if (changedKey === "x" || changedKey === "y") {
        partner.x = weight.x;
        partner.y = ARENA.height - weight.y;
      }
      if (changedKey === "type") partner.type = weight.type;
    });
  }

  function addWall(x, y) {
    const wall = {
      id: newId("wall"),
      x: clamp(x, 0, ARENA.width),
      y: clamp(y, 0, ARENA.height),
      width: 0.6,
      height: 0.15,
      rotationDeg: 0,
      label: `Wall ${state.walls.length + 1}`
    };
    state.walls.push(wall);
    state.selected = { kind: "wall", id: wall.id };
    return wall;
  }

  function addWaypoint(x, y, action, label) {
    ensureStartWaypoint();
    const waypoint = {
      id: newId("waypoint"),
      x,
      y,
      action: action || "DRIVE_ONLY",
      label: label || `Point ${state.waypoints.length + 1}`
    };
    state.waypoints.push(waypoint);
    state.selected = { kind: "waypoint", id: waypoint.id };
    return waypoint;
  }

  function addWaypointAt(index, x, y, action, label) {
    ensureStartWaypoint();
    const waypoint = {
      id: newId("waypoint"),
      x,
      y,
      action: action || "DRIVE_ONLY",
      label: label || `Point ${state.waypoints.length + 1}`
    };
    state.waypoints.splice(index, 0, waypoint);
    state.selected = { kind: "waypoint", id: waypoint.id };
    return waypoint;
  }

  function makeStartWaypoint() {
    return {
      id: newId("waypoint"),
      x: HOME.x,
      y: HOME.y,
      action: "DRIVE_ONLY",
      label: "Start zone"
    };
  }

  function ensureStartWaypoint() {
    if (!state.waypoints.length) {
      state.waypoints.push(makeStartWaypoint());
      return;
    }
    const start = state.waypoints[0];
    start.x = HOME.x;
    start.y = HOME.y;
    start.action = "DRIVE_ONLY";
    start.label = "Start zone";
  }

  function selectedObject() {
    if (!state.selected) return null;
    const list = state.selected.kind === "weight"
      ? state.weights
      : state.selected.kind === "wall"
        ? state.walls
        : state.waypoints;
    return list.find((item) => item.id === state.selected.id) || null;
  }

  function deleteSelected() {
    if (!state.selected) return;
    if (state.selected.kind === "waypoint" && state.waypoints[0] && state.selected.id === state.waypoints[0].id) return;
    if (state.selected.kind === "weight") {
      const weight = selectedObject();
      const mirrorGroup = weight ? weight.mirrorGroup : "";
      state.weights = state.weights.filter((w) => {
        if (mirrorGroup) return w.mirrorGroup !== mirrorGroup;
        return w.id !== state.selected.id;
      });
    } else if (state.selected.kind === "wall") {
      state.walls = state.walls.filter((w) => w.id !== state.selected.id);
    } else {
      state.waypoints = state.waypoints.filter((w) => w.id !== state.selected.id);
    }
    state.selected = null;
    sync();
  }

  function hitTest(pointM) {
    const wpHit = hitWaypoint(pointM);
    if (wpHit && state.mode === "waypoint") return { kind: "waypoint", id: wpHit.waypoint.id };
    if (state.mode === "waypoint") return null;

    const weightHit = hitWeight(pointM);
    if (weightHit) return { kind: "weight", id: weightHit.id };

    const wallHit = hitWall(pointM);
    if (wallHit) return { kind: "wall", id: wallHit.id };

    return null;
  }

  function hitWeight(pointM) {
    for (let i = state.weights.length - 1; i >= 0; i--) {
      const w = state.weights[i];
      const d = Math.hypot(pointM.x - w.x, pointM.y - w.y);
      if (d <= WEIGHT_RADIUS_M * 1.6) return w;
    }
    return null;
  }

  function hitWaypoint(pointM) {
    for (let i = state.waypoints.length - 1; i >= 0; i--) {
      const w = state.waypoints[i];
      const d = Math.hypot(pointM.x - w.x, pointM.y - w.y);
      if (d <= 0.11) return { waypoint: w, index: i };
    }
    return null;
  }

  function closestPointOnSegment(point, a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    if (len2 === 0) return { x: a.x, y: a.y, t: 0, distance: Math.hypot(point.x - a.x, point.y - a.y) };
    const t = clamp(((point.x - a.x) * dx + (point.y - a.y) * dy) / len2, 0, 1);
    const x = a.x + t * dx;
    const y = a.y + t * dy;
    return { x, y, t, distance: Math.hypot(point.x - x, point.y - y) };
  }

  function hitPathSegment(pointM) {
    let best = null;
    for (let i = 0; i < state.waypoints.length - 1; i++) {
      const closest = closestPointOnSegment(pointM, state.waypoints[i], state.waypoints[i + 1]);
      if (closest.distance <= 0.08 && (!best || closest.distance < best.distance)) {
        best = { index: i, x: closest.x, y: closest.y, distance: closest.distance };
      }
    }
    return best;
  }

  function hitWall(pointM) {
    for (let i = state.walls.length - 1; i >= 0; i--) {
      const wall = state.walls[i];
      const local = worldToWallLocal(pointM, wall);
      if (Math.abs(local.x) <= wall.width / 2 && Math.abs(local.y) <= wall.height / 2) {
        return wall;
      }
    }
    return null;
  }

  function hitResizeHandle(pointM) {
    if (!state.selected || state.selected.kind !== "wall") return null;
    const wall = selectedObject();
    if (!wall) return null;
    const handle = wallLocalToWorld({ x: wall.width / 2, y: wall.height / 2 }, wall);
    return Math.hypot(pointM.x - handle.x, pointM.y - handle.y) < 0.09 ? wall : null;
  }

  function findWaypointSnap(pointM, excludeWaypointId) {
    let best = null;
    let bestD = WAYPOINT_SNAP_RADIUS_M;

    state.weights.forEach((weight) => {
      if (weight.type !== "GREEN_WEIGHT") return;
      const d = Math.hypot(pointM.x - weight.x, pointM.y - weight.y);
      if (d < bestD) {
        bestD = d;
        best = { x: weight.x, y: weight.y, kind: "weight", label: weight.label };
      }
    });

    state.waypoints.forEach((waypoint, index) => {
      if (waypoint.id === excludeWaypointId) return;
      const d = Math.hypot(pointM.x - waypoint.x, pointM.y - waypoint.y);
      if (d < bestD) {
        bestD = d;
        best = { x: waypoint.x, y: waypoint.y, kind: "waypoint", label: `Waypoint ${index + 1}` };
      }
    });

    return best;
  }

  function worldToWallLocal(point, wall) {
    const a = -wall.rotationDeg * Math.PI / 180;
    const dx = point.x - wall.x;
    const dy = point.y - wall.y;
    return {
      x: dx * Math.cos(a) - dy * Math.sin(a),
      y: dx * Math.sin(a) + dy * Math.cos(a)
    };
  }

  function wallLocalToWorld(point, wall) {
    const a = wall.rotationDeg * Math.PI / 180;
    return {
      x: wall.x + point.x * Math.cos(a) - point.y * Math.sin(a),
      y: wall.y + point.x * Math.sin(a) + point.y * Math.cos(a)
    };
  }

  function wallCorners(wall, margin) {
    const hw = wall.width / 2 + margin;
    const hh = wall.height / 2 + margin;
    return [
      wallLocalToWorld({ x: -hw, y: -hh }, wall),
      wallLocalToWorld({ x: hw, y: -hh }, wall),
      wallLocalToWorld({ x: hw, y: hh }, wall),
      wallLocalToWorld({ x: -hw, y: hh }, wall)
    ];
  }

  function pointInsideWall(point, wall, margin) {
    const local = worldToWallLocal(point, wall);
    return Math.abs(local.x) <= wall.width / 2 + margin && Math.abs(local.y) <= wall.height / 2 + margin;
  }

  function wallExtendsOutside(wall) {
    return wallCorners(wall, 0).some((p) => p.x < 0 || p.x > ARENA.width || p.y < 0 || p.y > ARENA.height);
  }

  function segmentsIntersect(a, b, c, d) {
    function orient(p, q, r) {
      return (q.y - p.y) * (r.x - q.x) - (q.x - p.x) * (r.y - q.y);
    }
    function onSeg(p, q, r) {
      return q.x <= Math.max(p.x, r.x) + 1e-9 && q.x + 1e-9 >= Math.min(p.x, r.x) &&
        q.y <= Math.max(p.y, r.y) + 1e-9 && q.y + 1e-9 >= Math.min(p.y, r.y);
    }
    const o1 = orient(a, b, c);
    const o2 = orient(a, b, d);
    const o3 = orient(c, d, a);
    const o4 = orient(c, d, b);
    if ((o1 > 0) !== (o2 > 0) && (o3 > 0) !== (o4 > 0)) return true;
    if (Math.abs(o1) < 1e-9 && onSeg(a, c, b)) return true;
    if (Math.abs(o2) < 1e-9 && onSeg(a, d, b)) return true;
    if (Math.abs(o3) < 1e-9 && onSeg(c, a, d)) return true;
    if (Math.abs(o4) < 1e-9 && onSeg(c, b, d)) return true;
    return false;
  }

  function segmentIntersectsWall(a, b, wall, margin) {
    if (pointInsideWall(a, wall, margin) || pointInsideWall(b, wall, margin)) return true;
    const corners = wallCorners(wall, margin);
    for (let i = 0; i < corners.length; i++) {
      const c = corners[i];
      const d = corners[(i + 1) % corners.length];
      if (segmentsIntersect(a, b, c, d)) return true;
    }
    return false;
  }

  function boundaryTooClose(point) {
    const m = state.safetyMargin;
    return point.x < m || point.x > ARENA.width - m || point.y < m || point.y > ARENA.height - m;
  }

  function calculateWarnings() {
    const warnings = [];
    state.weights.forEach((w) => {
      if (w.x < 0 || w.x > ARENA.width || w.y < 0 || w.y > ARENA.height) {
        warnings.push(`${w.label} is outside the arena.`);
      }
    });
    state.walls.forEach((wall) => {
      if (wallExtendsOutside(wall)) warnings.push(`${wall.label} extends outside the arena.`);
    });
    state.waypoints.forEach((wp, index) => {
      const name = `Waypoint ${index + 1} (${wp.label})`;
      if (wp.x < 0 || wp.x > ARENA.width || wp.y < 0 || wp.y > ARENA.height) {
        warnings.push(`${name} is outside the arena.`);
      }
      if (boundaryTooClose(wp)) warnings.push(`${name} is too close to the arena boundary.`);
      state.walls.forEach((wall) => {
        if (pointInsideWall(wp, wall, 0)) warnings.push(`${name} is inside ${wall.label}.`);
        else if (pointInsideWall(wp, wall, state.safetyMargin)) warnings.push(`${name} is too close to ${wall.label}.`);
      });
    });
    for (let i = 1; i < state.waypoints.length; i++) {
      const a = state.waypoints[i - 1];
      const b = state.waypoints[i];
      state.walls.forEach((wall) => {
        if (segmentIntersectsWall(a, b, wall, 0)) {
          warnings.push(`Path segment ${i} crosses ${wall.label}.`);
        } else if (segmentIntersectsWall(a, b, wall, state.safetyMargin)) {
          warnings.push(`Path segment ${i} gets too close to ${wall.label}.`);
        }
      });
    }
    return warnings;
  }

  function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const s = getScale();
    drawArena(s);
    drawObjects();
    drawPath();
    drawSnapPreview();
    drawHoverPreview();
    drawStartRobot();
  }

  function drawArena(s) {
    ctx.save();
    ctx.fillStyle = "#fbfcfd";
    ctx.fillRect(s.left, s.top, s.width, s.height);
    ctx.strokeStyle = "#17212b";
    ctx.lineWidth = 2;
    ctx.strokeRect(s.left, s.top, s.width, s.height);

    ctx.fillStyle = "rgba(18, 109, 149, 0.12)";
    ctx.fillRect(s.left, s.top, START_ZONE.width * s.scale, START_ZONE.height * s.scale);
    ctx.strokeStyle = "rgba(18, 109, 149, 0.55)";
    ctx.strokeRect(s.left, s.top, START_ZONE.width * s.scale, START_ZONE.height * s.scale);
    ctx.fillStyle = "#0d4f6b";
    ctx.font = "12px Arial";
    ctx.fillText("home", s.left + 8, s.top + 18);

    ctx.lineWidth = 1;
    for (let x = 0; x <= ARENA.width + 1e-6; x += 0.1) {
      const px = s.left + x * s.scale;
      const major = Math.abs((x * 10) % 5) < 1e-6;
      ctx.strokeStyle = major ? "#c9d5de" : "#edf1f4";
      ctx.beginPath();
      ctx.moveTo(px, s.top);
      ctx.lineTo(px, s.top + s.height);
      ctx.stroke();
      if (major) {
        ctx.fillStyle = "#5d6b78";
        ctx.fillText(`${x.toFixed(1)}m`, px + 3, s.top + s.height + 18);
      }
    }
    for (let y = 0; y <= ARENA.height + 1e-6; y += 0.1) {
      const py = s.top + y * s.scale;
      const major = Math.abs((y * 10) % 5) < 1e-6;
      ctx.strokeStyle = major ? "#c9d5de" : "#edf1f4";
      ctx.beginPath();
      ctx.moveTo(s.left, py);
      ctx.lineTo(s.left + s.width, py);
      ctx.stroke();
      if (major) {
        ctx.fillStyle = "#5d6b78";
        ctx.fillText(`${y.toFixed(1)}m`, s.left - 38, py + 4);
      }
    }

    ctx.fillStyle = "#17212b";
    ctx.font = "13px Arial";
    ctx.fillText("x metres", s.left + s.width - 58, s.top + s.height + 34);
    ctx.save();
    ctx.translate(s.left - 34, s.top + 60);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText("y metres", 0, 0);
    ctx.restore();
    ctx.restore();
  }

  function drawObjects() {
    state.walls.forEach(drawWall);
    state.weights.forEach(drawWeight);
  }

  function drawWall(wall) {
    const p = mToPx(wall);
    const s = getScale();
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(wall.rotationDeg * Math.PI / 180);
    ctx.fillStyle = "#737b84";
    ctx.strokeStyle = isSelected("wall", wall.id) ? "#126d95" : "#3f464d";
    ctx.lineWidth = isSelected("wall", wall.id) ? 3 : 1.5;
    ctx.fillRect(-wall.width * s.scale / 2, -wall.height * s.scale / 2, wall.width * s.scale, wall.height * s.scale);
    ctx.strokeRect(-wall.width * s.scale / 2, -wall.height * s.scale / 2, wall.width * s.scale, wall.height * s.scale);
    ctx.fillStyle = "#fff";
    ctx.font = "12px Arial";
    ctx.fillText(wall.label, -wall.width * s.scale / 2 + 5, 4);
    if (isSelected("wall", wall.id)) {
      ctx.fillStyle = "#126d95";
      ctx.fillRect(wall.width * s.scale / 2 - 5, wall.height * s.scale / 2 - 5, 10, 10);
    }
    ctx.restore();
  }

  function drawWeight(weight) {
    const p = mToPx(weight);
    const r = WEIGHT_RADIUS_M * getScale().scale;
    ctx.save();
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fillStyle = weight.type === "RED_WEIGHT" ? "#c93434" : "#1b8f52";
    ctx.fill();
    ctx.strokeStyle = isSelected("weight", weight.id) ? "#126d95" : "#ffffff";
    ctx.lineWidth = isSelected("weight", weight.id) ? 4 : 2;
    ctx.stroke();
    ctx.fillStyle = "#17212b";
    ctx.font = "12px Arial";
    ctx.fillText(weight.label, p.x + r + 4, p.y + 4);
    ctx.restore();
  }

  function drawPath() {
    if (!state.waypoints.length) return;
    ctx.save();
    ctx.strokeStyle = "#126d95";
    ctx.lineWidth = 3;
    ctx.beginPath();
    state.waypoints.forEach((wp, i) => {
      const p = mToPx(wp);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.stroke();
    state.waypoints.forEach((wp, i) => drawWaypoint(wp, i));
    ctx.restore();
  }

  function drawWaypoint(wp, index) {
    const p = mToPx(wp);
    ctx.save();
    ctx.beginPath();
    ctx.arc(p.x, p.y, 13, 0, Math.PI * 2);
    ctx.fillStyle = isSelected("waypoint", wp.id) ? "#0d4f6b" : "#ffffff";
    ctx.fill();
    ctx.strokeStyle = "#126d95";
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = isSelected("waypoint", wp.id) ? "#ffffff" : "#126d95";
    ctx.font = "bold 12px Arial";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(index + 1), p.x, p.y);
    ctx.restore();
  }

  function drawSnapPreview() {
    if (!state.snapPreview || state.mode !== "waypoint") return;
    const p = mToPx(state.snapPreview);
    ctx.save();
    ctx.setLineDash([6, 5]);
    ctx.lineWidth = 3;
    ctx.strokeStyle = state.snapPreview.kind === "weight" ? "#1b8f52" : "#126d95";
    ctx.fillStyle = state.snapPreview.kind === "weight" ? "rgba(27, 143, 82, 0.14)" : "rgba(18, 109, 149, 0.14)";
    ctx.beginPath();
    ctx.arc(p.x, p.y, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(p.x, p.y, 6, 0, Math.PI * 2);
    ctx.fillStyle = state.snapPreview.kind === "weight" ? "#1b8f52" : "#126d95";
    ctx.fill();
    ctx.fillStyle = "#17212b";
    ctx.font = "12px Arial";
    ctx.fillText(`snap: ${state.snapPreview.label}`, p.x + 23, p.y + 4);
    ctx.restore();
  }

  function drawHoverPreview() {
    if (!state.hoverPreview || state.drag) return;
    const p = mToPx(state.hoverPreview);
    const s = getScale();
    ctx.save();
    ctx.setLineDash([5, 5]);
    if (state.hoverPreview.kind === "waypoint") {
      const source = getAddSourceWaypoint();
      if (source) {
        const sourcePoint = mToPx(source);
        const nextPoint = state.addFromIndex !== null && state.waypoints[state.addFromIndex + 1]
          ? mToPx(state.waypoints[state.addFromIndex + 1])
          : null;
        ctx.beginPath();
        ctx.moveTo(sourcePoint.x, sourcePoint.y);
        ctx.lineTo(p.x, p.y);
        if (nextPoint) {
          ctx.lineTo(nextPoint.x, nextPoint.y);
        }
        ctx.strokeStyle = "rgba(18, 109, 149, 0.55)";
        ctx.lineWidth = 3;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(p.x, p.y, 16, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(255, 255, 255, 0.7)";
      ctx.strokeStyle = "#126d95";
      ctx.lineWidth = 3;
      ctx.fill();
      ctx.stroke();
    } else if (state.hoverPreview.kind === "wall") {
      ctx.globalAlpha = 0.55;
      ctx.fillStyle = "rgba(115, 123, 132, 0.3)";
      ctx.strokeStyle = "#3f464d";
      ctx.lineWidth = 2;
      ctx.fillRect(p.x - 0.3 * s.scale, p.y - 0.075 * s.scale, 0.6 * s.scale, 0.15 * s.scale);
      ctx.strokeRect(p.x - 0.3 * s.scale, p.y - 0.075 * s.scale, 0.6 * s.scale, 0.15 * s.scale);
    } else {
      ctx.globalAlpha = 0.55;
      const r = WEIGHT_RADIUS_M * s.scale;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fillStyle = state.hoverPreview.kind === "red" ? "#c93434" : "#1b8f52";
      ctx.strokeStyle = "#17212b";
      ctx.lineWidth = 2;
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawStartRobot() {
    const p = mToPx(HOME);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.fillStyle = "#17212b";
    ctx.beginPath();
    ctx.moveTo(18, 0);
    ctx.lineTo(-12, -10);
    ctx.lineTo(-8, 0);
    ctx.lineTo(-12, 10);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.font = "10px Arial";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("R", -2, 0);
    ctx.restore();
  }

  function isSelected(kind, id) {
    return state.selected && state.selected.kind === kind && state.selected.id === id;
  }

  function renderSelectedEditor() {
    const obj = selectedObject();
    if (!obj || state.mode !== "edit") {
      els.selectedObjectEditor.className = "editor-block empty";
      els.selectedObjectEditor.textContent = "Select an object to edit its values.";
      return;
    }
    if (state.selected.kind === "waypoint") return;
    els.selectedObjectEditor.className = "editor-block";
      const kind = state.selected.kind;
    const typeControl = kind === "weight"
      ? `<label class="editor-row"><span>Type</span><select data-edit="type"><option value="RED_WEIGHT">RED_WEIGHT</option><option value="GREEN_WEIGHT">GREEN_WEIGHT</option></select></label>`
      : "";
    const wallControls = kind === "wall"
      ? `<label class="editor-row"><span>Width (m)</span><input data-edit="width" type="number" step="0.01" value="${fmt(obj.width)}"></label>
         <label class="editor-row"><span>Height (m)</span><input data-edit="height" type="number" step="0.01" value="${fmt(obj.height)}"></label>
         <label class="editor-row"><span>Rotation deg</span><input data-edit="rotationDeg" type="number" step="1" value="${fmt(obj.rotationDeg)}"></label>`
      : "";
    els.selectedObjectEditor.innerHTML = `
      <div class="small-title">${kind === "weight" ? "Selected weight" : "Selected wall"}</div>
      <label class="editor-row"><span>Label</span><input data-edit="label" type="text" value="${escapeHtml(obj.label)}"></label>
      ${typeControl}
      <label class="editor-row"><span>x (m)</span><input data-edit="x" type="number" step="0.01" value="${fmt(obj.x)}"></label>
      <label class="editor-row"><span>y (m)</span><input data-edit="y" type="number" step="0.01" value="${fmt(obj.y)}"></label>
      ${wallControls}
    `;
    if (kind === "weight") {
      els.selectedObjectEditor.querySelector('[data-edit="type"]').value = obj.type;
    }
  }

  function renderWaypointTable() {
    els.waypointTableBody.innerHTML = "";
    state.waypoints.forEach((wp, index) => {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td>${index + 1}</td>
        <td><input data-wp="${wp.id}" data-field="x" type="number" step="0.01" value="${fmt(wp.x)}" ${index === 0 ? "disabled" : ""}></td>
        <td><input data-wp="${wp.id}" data-field="y" type="number" step="0.01" value="${fmt(wp.y)}" ${index === 0 ? "disabled" : ""}></td>
        <td><select data-wp="${wp.id}" data-field="action" ${index === 0 ? "disabled" : ""}>${ACTIONS.map((a) => `<option value="${a}">${a}</option>`).join("")}</select></td>
        <td><input data-wp="${wp.id}" data-field="label" type="text" value="${escapeHtml(wp.label)}" ${index === 0 ? "disabled" : ""}></td>
        <td><div class="row-actions">
          <button data-act="up" data-id="${wp.id}" type="button" ${index === 0 ? "disabled" : ""}>Up</button>
          <button data-act="down" data-id="${wp.id}" type="button" ${index === 0 ? "disabled" : ""}>Dn</button>
          <button data-act="delete" data-id="${wp.id}" type="button" ${index === 0 ? "disabled" : ""}>Del</button>
        </div></td>
      `;
      tr.querySelector("select").value = wp.action;
      els.waypointTableBody.appendChild(tr);
    });
  }

  function renderSegments() {
    if (state.waypoints.length < 2) {
      els.segmentList.textContent = "Add at least two waypoints to see distance and heading.";
      return;
    }
    els.segmentList.innerHTML = "";
    for (let i = 1; i < state.waypoints.length; i++) {
      const a = state.waypoints[i - 1];
      const b = state.waypoints[i];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const heading = Math.atan2(dy, dx) * 180 / Math.PI;
      const dist = Math.hypot(dx, dy);
      const row = document.createElement("div");
      row.textContent = `${i}: ${fmt(dist)} m, heading ${heading.toFixed(1)} deg`;
      els.segmentList.appendChild(row);
    }
  }

  function renderWarnings() {
    const warnings = calculateWarnings();
    els.warningsList.innerHTML = "";
    if (!warnings.length) {
      const li = document.createElement("li");
      li.textContent = "No warnings.";
      els.warningsList.appendChild(li);
      return;
    }
    warnings.forEach((warning) => {
      const li = document.createElement("li");
      li.textContent = warning;
      els.warningsList.appendChild(li);
    });
  }

  function sync() {
    draw();
    renderSelectedEditor();
    renderWaypointTable();
    renderSegments();
    renderWarnings();
  }

  function onCanvasDown(evt) {
    const point = pxToM(pointerPos(evt));
    if (evt.button === 2) {
      evt.preventDefault();
      const waypointHit = state.mode === "waypoint" ? hitWaypoint(point) : null;
      const editHit = state.mode === "edit" ? hitTest(point) : null;
      if (waypointHit) {
        state.selected = { kind: "waypoint", id: waypointHit.waypoint.id };
        deleteSelected();
        return;
      }
      if (editHit) {
        state.selected = editHit;
        deleteSelected();
        return;
      }
      if (state.mode === "waypoint") {
        state.addingWaypoints = !state.addingWaypoints;
        if (state.addingWaypoints) state.addFromIndex = null;
        els.addWaypointToolBtn.classList.toggle("active", state.addingWaypoints);
        updateModeBadge();
        state.snapPreview = null;
        state.hoverPreview = null;
        draw();
      }
      return;
    }
    if (state.mode !== "waypoint") state.snapPreview = null;
    const resizeWall = hitResizeHandle(point);
    if (resizeWall && state.mode === "edit") {
      state.drag = { kind: "resize-wall", id: resizeWall.id };
      return;
    }

    if (state.mode === "waypoint" && state.addingWaypoints) {
      const snap = findWaypointSnap(point, "");
      const target = snap || point;
      state.snapPreview = snap;
      state.hoverPreview = { x: target.x, y: target.y, kind: "waypoint" };
      placeNextWaypoint(target.x, target.y, snap && snap.kind === "weight" ? "COLLECT_WEIGHT" : "DRIVE_ONLY", `Point ${state.waypoints.length + 1}`);
      sync();
      return;
    }

    const waypointHit = state.mode === "waypoint" ? hitWaypoint(point) : null;
    const segmentHit = state.mode === "waypoint" && !waypointHit ? hitPathSegment(point) : null;
    const hit = waypointHit ? { kind: "waypoint", id: waypointHit.waypoint.id, index: waypointHit.index } : hitTest(point);
    if (hit) {
      state.selected = hit;
      const obj = selectedObject();
      state.drag = {
        kind: "move",
        selected: hit,
        dx: point.x - obj.x,
        dy: point.y - obj.y,
        startX: point.x,
        startY: point.y,
        moved: false,
        insertAfter: hit.kind === "waypoint" ? hit.index : null
      };
      sync();
      return;
    }

    if (state.mode === "edit") {
      let created = null;
      let kind = null;
      if (state.activeTool === "red") {
        created = addWeight("RED_WEIGHT", point.x, point.y);
        kind = "weight";
      } else if (state.activeTool === "green") {
        created = addWeight("GREEN_WEIGHT", point.x, point.y);
        kind = "weight";
      } else if (state.activeTool === "wall") {
        created = addWall(point.x, point.y);
        kind = "wall";
      }
      if (created) {
        state.drag = {
          kind: "move",
          selected: { kind, id: created.id },
          dx: 0,
          dy: 0,
          startX: point.x,
          startY: point.y,
          moved: true
        };
      }
    } else if (segmentHit) {
      state.snapPreview = null;
      state.hoverPreview = null;
      addWaypointAt(segmentHit.index + 1, segmentHit.x, segmentHit.y, "DRIVE_ONLY", `Point ${state.waypoints.length + 1}`);
    }
    sync();
  }

  function onCanvasMove(evt) {
    const point = pxToM(pointerPos(evt));
    if (!state.drag) {
      if (point.x < 0 || point.x > ARENA.width || point.y < 0 || point.y > ARENA.height) {
        state.snapPreview = null;
        state.hoverPreview = null;
        draw();
        return;
      }
      if (state.mode === "waypoint" && state.addingWaypoints) {
        state.snapPreview = findWaypointSnap(point, "");
        const target = state.snapPreview || point;
        state.hoverPreview = { x: target.x, y: target.y, kind: "waypoint" };
      } else {
        state.snapPreview = null;
        const isWeightTool = state.activeTool === "red" || state.activeTool === "green";
        state.hoverPreview = state.mode === "waypoint" ? null : {
          x: point.x,
          y: isWeightTool ? snapCenterlineY(point.y) : point.y,
          kind: state.activeTool === "red" ? "red" : state.activeTool === "green" ? "green" : "wall"
        };
      }
      draw();
      return;
    }
    state.hoverPreview = null;
    if (state.drag.kind === "move") {
      state.selected = state.drag.selected;
      const obj = selectedObject();
      if (!obj) return;
      if (Math.hypot(point.x - state.drag.startX, point.y - state.drag.startY) > 0.03) {
        state.drag.moved = true;
      }
      const nextPoint = {
        x: point.x - state.drag.dx,
        y: point.y - state.drag.dy
      };
      if (state.selected.kind === "waypoint") {
        const snap = findWaypointSnap(nextPoint, obj.id);
        state.snapPreview = snap;
        obj.x = snap ? snap.x : nextPoint.x;
        obj.y = snap ? snap.y : nextPoint.y;
      } else {
        obj.x = nextPoint.x;
        obj.y = nextPoint.y;
      }
      if (state.selected.kind === "weight") updateMirroredWeight(obj, "x");
      if (state.selected.kind === "waypoint") ensureStartWaypoint();
    } else if (state.drag.kind === "resize-wall") {
      const wall = state.walls.find((w) => w.id === state.drag.id);
      if (!wall) return;
      const local = worldToWallLocal(point, wall);
      wall.width = Math.max(0.05, Math.abs(local.x) * 2);
      wall.height = Math.max(0.05, Math.abs(local.y) * 2);
    }
    sync();
  }

  function onCanvasPointerMove(evt) {
    if (evt.pointerType === "mouse") return;
    onCanvasMove(evt);
  }

  function onCanvasUp() {
    if (state.drag && state.drag.kind === "move" && state.drag.selected.kind === "waypoint" && !state.drag.moved) {
      const insertAfter = state.drag.insertAfter;
      if (insertAfter !== null && insertAfter >= 0 && state.waypoints[insertAfter]) {
        state.addFromIndex = insertAfter;
        state.addingWaypoints = true;
        els.addWaypointToolBtn.classList.add("active");
        updateModeBadge();
      }
      state.drag = null;
      state.snapPreview = null;
      state.hoverPreview = null;
      sync();
      return;
    }
    const droppedWaypoint = state.drag && state.drag.kind === "move" && state.drag.selected.kind === "waypoint";
    if (!droppedWaypoint) {
      state.snapPreview = null;
    }
    state.drag = null;
    draw();
  }

  function onCanvasLeave() {
    if (!state.drag) {
      state.snapPreview = null;
      state.hoverPreview = null;
      draw();
    }
  }

  function setTool(tool) {
    state.activeTool = tool;
    if (tool === "waypoint") {
      state.addingWaypoints = true;
      state.addFromIndex = null;
    }
    [els.addRedBtn, els.addGreenBtn, els.addWallBtn, els.addWaypointToolBtn].forEach((btn) => btn.classList.remove("active"));
    if (tool === "red") els.addRedBtn.classList.add("active");
    if (tool === "green") els.addGreenBtn.classList.add("active");
    if (tool === "wall") els.addWallBtn.classList.add("active");
    if (tool === "waypoint") els.addWaypointToolBtn.classList.add("active");
    updateModeBadge();
  }

  function generateFromWeights() {
    state.waypoints = [makeStartWaypoint()];
    state.addFromIndex = null;
    const greenWeights = state.weights.filter((weight) => weight.type === "GREEN_WEIGHT");
    greenWeights.forEach((weight) => {
      state.waypoints.push({
      id: newId("waypoint"),
      x: weight.x,
      y: weight.y,
      action: "COLLECT_WEIGHT",
        label: weight.label || `Green ${state.waypoints.length}`
      });
    });
    state.waypoints.push({
      id: newId("waypoint"),
      x: HOME.x,
      y: HOME.y,
      action: "RETURN_HOME",
      label: "Home"
    });
    state.selected = null;
    sync();
  }

  function snapSelectedWaypoint() {
    if (!state.selected || state.selected.kind !== "waypoint") return;
    if (state.waypoints[0] && state.selected.id === state.waypoints[0].id) return;
    const wp = selectedObject();
    if (!wp || !state.weights.length) return;
    let best = state.weights[0];
    let bestD = Infinity;
    state.weights.forEach((weight) => {
      const d = Math.hypot(wp.x - weight.x, wp.y - weight.y);
      if (d < bestD) {
        best = weight;
        bestD = d;
      }
    });
    wp.x = best.x;
    wp.y = best.y;
    wp.action = "COLLECT_WEIGHT";
    wp.label = best.label;
    sync();
  }

  function moveWaypoint(id, dir) {
    const index = state.waypoints.findIndex((wp) => wp.id === id);
    if (index === 0) return;
    const next = index + dir;
    if (index < 0 || next <= 0 || next >= state.waypoints.length) return;
    const [item] = state.waypoints.splice(index, 1);
    state.waypoints.splice(next, 0, item);
    sync();
  }

  function exportWaypoints() {
    ensureStartWaypoint();
    const rows = state.waypoints.map((wp) => `  {${fmt(wp.x)}, ${fmt(wp.y)}, ${wp.action}, "${escapeCpp(wp.label)}"}`).join(",\n");
    return `enum WaypointAction {
  DRIVE_ONLY,
  COLLECT_WEIGHT,
  RETURN_HOME,
  UNLOAD,
  WAIT
};

struct Waypoint {
  float x;
  float y;
  WaypointAction action;
  const char* label;
};

Waypoint path[] = {
${rows}
};

const int NUM_POINTS = sizeof(path) / sizeof(path[0]);
`;
  }

  function exportLegacy() {
    ensureStartWaypoint();
    const rows = state.waypoints.map((wp) => `  {${fmt(wp.x)}, ${fmt(wp.y)}}`).join(",\n");
    return `float path[][2] = {
${rows}
};

const int NUM_POINTS = sizeof(path) / sizeof(path[0]);
`;
  }

  function bindEvents() {
    canvas.addEventListener("mousedown", onCanvasDown);
    canvas.addEventListener("mousemove", onCanvasMove);
    canvas.addEventListener("pointermove", onCanvasPointerMove);
    canvas.addEventListener("mouseleave", onCanvasLeave);
    canvas.addEventListener("contextmenu", (evt) => evt.preventDefault());
    window.addEventListener("mouseup", onCanvasUp);

    els.editModeBtn.addEventListener("click", () => setMode("edit"));
    els.waypointModeBtn.addEventListener("click", () => setMode("waypoint"));
    els.confirmFieldBtn.addEventListener("click", () => {
      state.fieldFrozen = true;
      setMode("waypoint");
    });
    els.returnEditBtn.addEventListener("click", () => setMode("edit"));

    els.addRedBtn.addEventListener("click", () => setTool("red"));
    els.addGreenBtn.addEventListener("click", () => setTool("green"));
    els.addWallBtn.addEventListener("click", () => setTool("wall"));
    els.addWaypointToolBtn.addEventListener("click", () => setTool("waypoint"));

    els.deleteSelectedBtn.addEventListener("click", deleteSelected);
    els.deleteWaypointBtn.addEventListener("click", deleteSelected);
    els.clearWeightsBtn.addEventListener("click", () => {
      state.weights = [];
      state.selected = null;
      sync();
    });
    els.clearWallsBtn.addEventListener("click", () => {
      state.walls = [];
      state.selected = null;
      sync();
    });
    els.clearWaypointsBtn.addEventListener("click", () => {
      state.waypoints = [makeStartWaypoint()];
      state.selected = null;
      state.addFromIndex = null;
      sync();
    });

    els.safetyMarginInput.addEventListener("input", () => {
      state.safetyMargin = Math.max(0, Number(els.safetyMarginInput.value) || 0);
      sync();
    });

    els.selectedObjectEditor.addEventListener("change", (evt) => {
      const key = evt.target.dataset.edit;
      const obj = selectedObject();
      if (!key || !obj) return;
      if (key === "label" || key === "type") obj[key] = evt.target.value;
      else obj[key] = Number(evt.target.value) || 0;
      if (state.selected.kind === "weight") updateMirroredWeight(obj, key);
      sync();
    });

    els.waypointTableBody.addEventListener("change", (evt) => {
      const id = evt.target.dataset.wp;
      const field = evt.target.dataset.field;
      if (!id || !field) return;
      const wp = state.waypoints.find((item) => item.id === id);
      if (!wp) return;
      if (state.waypoints[0] && id === state.waypoints[0].id) {
        ensureStartWaypoint();
        sync();
        return;
      }
      wp[field] = field === "x" || field === "y" ? Number(evt.target.value) || 0 : evt.target.value;
      state.selected = { kind: "waypoint", id };
      sync();
    });

    els.waypointTableBody.addEventListener("click", (evt) => {
      const action = evt.target.dataset.act;
      const id = evt.target.dataset.id;
      if (!action || !id) return;
      if (action === "up") moveWaypoint(id, -1);
      if (action === "down") moveWaypoint(id, 1);
      if (action === "delete") {
        if (state.waypoints[0] && id === state.waypoints[0].id) return;
        state.waypoints = state.waypoints.filter((wp) => wp.id !== id);
        state.selected = null;
        sync();
      }
    });

    els.snapWaypointBtn.addEventListener("click", snapSelectedWaypoint);
    els.generateWeightsBtn.addEventListener("click", generateFromWeights);

    els.exportWaypointBtn.addEventListener("click", () => {
      els.exportText.value = exportWaypoints();
    });
    els.exportLegacyBtn.addEventListener("click", () => {
      els.exportText.value = exportLegacy();
    });
    els.copyExportBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(els.exportText.value);
      } catch (err) {
        els.exportText.focus();
        els.exportText.select();
      }
    });
  }

  bindEvents();
  setTool("red");
  ensureStartWaypoint();
  sync();
})();
