import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Environment, Lightformer, Sky } from "@react-three/drei";
import * as THREE from "three";
import { Collider, generateWorld, locate, hillHeightAt, CITY_HALF, BLOCK, GRID, CABLE_STATIONS } from "./world.js";
import { getParkRideLocations, getParkRidePose } from "./park-rides.js";
import { Human, poseHuman, BARBELL } from "./human.js";
import { Citizens } from "./citizens.js";
import { Helicopters } from "./helicopter.js";
import { makeHeli, stepHeli, canExitHeli } from "./heli-sim.js";
import { CityDetails } from "./CityDetails.js";
import { CityLandmarks } from "./CityLandmarks.js";
import { AnimatedWorld } from "./animated-world.js";
import { Cars } from "./cars.js";
import { makeCar, stepCar, resolveCarObstacles } from "./car-sim.js";
import { makeAirVehicle, stepAirVehicle, canExitAirVehicle, resolveAirVehicleObstacles } from "./air-vehicle-sim.js";
import { ElevatorModel } from "./elevator-system.js";
import { advanceElevatorTrip, floorHeight, makeElevatorTrip } from "./elevator-sim.js";
import { AmbientLife, QualityMonitor, StreetLights, WeatherEffects } from "./environment.js";
import { formatGameTime, getEnvironmentProfile, WEATHER_OPTIONS } from "./environment-sim.js";
import { createMarineWorld, createIslandCollisionBoxes, isMainlandLand, getIslandAt, getWaterHeight, mainlandCoastRadius, MarineWorld } from "./marine-world.js";
import { WildlifeReserve, WILDLIFE_MISSIONS } from "./wildlife-reserve.js";
import { AdventureMissions, createAdventureMissionColliders, getAdventureMissionLayout } from "./adventure-missions.js";
import { useGameMultiplayer, RemotePlayerAvatars, getPlayerIslandLocation } from "./multiplayer.js";
import { CAVE_ENTRANCES, CAVE_DISCOVERIES, CAVE_FLOOR_Y, CaveSystem } from "./cave-system.js";
import { UrbanRabbits } from "./urban-rabbits.js";
import { BOAT_RACE_COURSE } from "./boat-race.js";

const h = React.createElement;
const EMPTY_MARINE = { islands: [], boats: [], dolphins: [], sleds: [], jetSkis: [] };
const EMPTY_WORLD = {
  spawn: [0, .12, 0], boxes: [], buildings: [], trees: [], lamps: [],
  interactables: [], parkingVehicles: [], hills: [], landmarks: [],
  busRoutes: [], curvedRoads: [], alleyways: [], publicSpaces: [],
  homes: [], wildlifeReserve: null, elevators: []
};

const CITY_PREVIEW_KEY = "stairway-city-live-preview-v1";

function readLiveCityPreview() {
  try {
    const saved = window.localStorage.getItem(CITY_PREVIEW_KEY);
    return saved?.startsWith("data:image/jpeg;base64,") ? saved : "";
  } catch {
    return "";
  }
}

function captureLiveCityPreview(gl, scene) {
  const width = 1200;
  const height = 465;
  const target = new THREE.WebGLRenderTarget(width, height, {
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    depthBuffer: true,
    stencilBuffer: false
  });
  target.texture.colorSpace = THREE.SRGBColorSpace;
  target.texture.generateMipmaps = false;

  const previewCamera = new THREE.PerspectiveCamera(48, width / height, 0.1, 1600);
  previewCamera.position.set(0, 260, 430);
  previewCamera.lookAt(48, 0, 0);

  const previousTarget = gl.getRenderTarget();
  const previousViewport = gl.getViewport(new THREE.Vector4());
  const previousScissor = gl.getScissor(new THREE.Vector4());
  const previousScissorTest = gl.getScissorTest();

  try {
    gl.setRenderTarget(target);
    gl.setViewport(0, 0, width, height);
    gl.setScissorTest(false);
    gl.clear(true, true, true);
    gl.render(scene, previewCamera);

    const pixels = new Uint8Array(width * height * 4);
    gl.readRenderTargetPixels(target, 0, 0, width, height, pixels);
    const imageCanvas = document.createElement("canvas");
    imageCanvas.width = width;
    imageCanvas.height = height;
    const context = imageCanvas.getContext("2d");
    if (!context) return "";

    const imageData = context.createImageData(width, height);
    const rowBytes = width * 4;
    for (let row = 0; row < height; row++) {
      const sourceStart = (height - row - 1) * rowBytes;
      imageData.data.set(pixels.subarray(sourceStart, sourceStart + rowBytes), row * rowBytes);
    }
    context.putImageData(imageData, 0, 0);

    const preview = imageCanvas.toDataURL("image/jpeg", 0.76);
    try {
      window.localStorage.setItem(CITY_PREVIEW_KEY, preview);
    } catch {
      // Keep the current game playable even when local storage is full or disabled.
    }
    return preview;
  } finally {
    gl.setRenderTarget(previousTarget);
    gl.setViewport(previousViewport);
    gl.setScissor(previousScissor);
    gl.setScissorTest(previousScissorTest);
    target.dispose();
  }
}

function FirstSceneFrame({ onReady }) {
  const { gl, scene } = useThree();
  const reported = useRef(false);
  const renderedFrames = useRef(0);

  useFrame(() => {
    if (reported.current) return;
    renderedFrames.current += 1;
    if (renderedFrames.current < 5) return;
    reported.current = true;

    let preview = "";
    try {
      preview = captureLiveCityPreview(gl, scene);
    } catch (error) {
      console.warn("Could not capture the live city loading image:", error);
    }
    window.requestAnimationFrame(() => onReady(preview));
  });
  return null;
}


function PolicePursuitVisual({ wantedRef }) {
  const roots = useRef([]);
  const redLights = useRef([]);
  const blueLights = useRef([]);

  useFrame(({ clock }) => {
    const chase = wantedRef?.current;
    for (let index = 0; index < 2; index++) {
      const root = roots.current[index];
      const unit = chase?.active ? chase.units?.[index] : null;
      if (!root) continue;
      root.visible = !!unit;
      if (unit) {
        root.position.set(unit.x, unit.y, unit.z);
        root.rotation.y = unit.yaw;
      }
      const pulse = Math.sin(clock.elapsedTime * 12 + index * 1.35) > 0;
      if (redLights.current[index]) redLights.current[index].emissiveIntensity = pulse ? 2.4 : .06;
      if (blueLights.current[index]) blueLights.current[index].emissiveIntensity = pulse ? .06 : 2.4;
    }
  });

  return h(React.Fragment, null, ...[0, 1].map((index) => h("group", {
    key: "police-unit-" + index,
    ref: (node) => { roots.current[index] = node; },
    visible: false
  },
    h("mesh", { position: [0, .62, 0], castShadow: true },
      h("boxGeometry", { args: [2.08, .68, 4.55] }),
      h("meshStandardMaterial", { color: "#f0f0e9", roughness: .58, metalness: .2 })
    ),
    h("mesh", { position: [0, 1.09, -.08], castShadow: true },
      h("boxGeometry", { args: [1.62, .72, 2.25] }),
      h("meshStandardMaterial", { color: "#263c59", roughness: .34, metalness: .45 })
    ),
    h("mesh", { position: [0, .93, 1.33] },
      h("boxGeometry", { args: [2.01, .28, .82] }),
      h("meshStandardMaterial", { color: "#243a57", roughness: .5, metalness: .28 })
    ),
    h("mesh", { position: [0, 1.48, -.04] },
      h("boxGeometry", { args: [.94, .12, .34] }),
      h("meshStandardMaterial", { color: "#252b33", metalness: .4, roughness: .32 })
    ),
    h("mesh", { position: [-.29, 1.5, -.04] },
      h("sphereGeometry", { args: [.16, 12, 10] }),
      h("meshStandardMaterial", { ref: (node) => { redLights.current[index] = node; }, color: "#f33b43", emissive: "#ff1e2f", emissiveIntensity: .1 })
    ),
    h("mesh", { position: [.29, 1.5, -.04] },
      h("sphereGeometry", { args: [.16, 12, 10] }),
      h("meshStandardMaterial", { ref: (node) => { blueLights.current[index] = node; }, color: "#368cff", emissive: "#176dff", emissiveIntensity: .1 })
    ),
    ...[-1, 1].flatMap((side) => [-1.42, 1.42].map((z) => h("mesh", {
      key: "wheel-" + side + "-" + z,
      position: [side * 1.02, .37, z],
      rotation: [0, 0, Math.PI / 2]
    },
      h("cylinderGeometry", { args: [.36, .36, .2, 10] }),
      h("meshStandardMaterial", { color: "#202326", roughness: .95 })
    )))
  )));
}

function WorldMapPanel({ world, marine, playerPositionRef, completedIds = [] }) {
  const [player, setPlayer] = useState({ x: 0, z: 0 });
  useEffect(() => {
    const update = () => {
      const current = playerPositionRef?.current;
      if (current) setPlayer({ x: current.x || 0, z: current.z || 0 });
    };
    update();
    const timer = window.setInterval(update, 350);
    return () => window.clearInterval(timer);
  }, [playerPositionRef]);

  const size = 620, pad = 24, span = 1800, inner = size - pad * 2, unit = inner / span;
  const px = (x) => pad + ((x + span / 2) / span) * inner;
  const py = (z) => pad + ((z + span / 2) / span) * inner;
  const islands = marine?.islands || [];
  const reserve = world.wildlifeReserve || { x: 0, z: 0 };
  const adventureLayout = getAdventureMissionLayout(world, marine);
  const reserveScale = 2.05;
  const missions = WILDLIFE_MISSIONS.map((mission, index) => {
    let marker = {
      x: Number.isFinite(mission.x) ? mission.x : reserve.x + (mission.dx || 0) * reserveScale,
      z: Number.isFinite(mission.z) ? mission.z : reserve.z + (mission.dz || 0) * reserveScale
    };
    if (mission.type === "birdhouses") marker = { x: reserve.x - 11, z: reserve.z - 9 };
    else if (mission.type === "stream") marker = { x: reserve.x - 5, z: reserve.z + 12 };
    else if (mission.type === "lighthouse") marker = adventureLayout["secret-lighthouse"];
    else if (mission.type === "buoys") marker = adventureLayout.buoys[0] || marker;
    else if (mission.type === "observation") marker = adventureLayout["city-observation"];
    else if (mission.type === "cableTour") marker = CABLE_STATIONS[0];
    return { ...mission, ...marker, index };
  });
  const pathFromPoints = (points) => (points || []).map((point, index) =>
    (index ? "L " : "M ") + px(point.x) + " " + py(point.z)
  ).join(" ");
  const coastPoints = Array.from({ length: 180 }, (_, index) => {
    const angle = index / 180 * Math.PI * 2;
    const radius = mainlandCoastRadius(angle);
    return { x: Math.cos(angle) * radius, z: Math.sin(angle) * radius };
  });
  const coastPath = pathFromPoints(coastPoints) + " Z";
  const islandPath = (island, factor = 1) => {
    const outline = Array.isArray(island.outline) && island.outline.length >= 3
      ? island.outline
      : Array.from({ length: 32 }, (_, index) => {
        const angle = index / 32 * Math.PI * 2;
        return [Math.cos(angle), Math.sin(angle)];
      });
    return outline.map(([x, z], index) =>
      (index ? "L " : "M ") + px(island.x + x * island.rx * factor) + " " + py(island.z + z * island.rz * factor)
    ).join(" ") + " Z";
  };

  const gridRoads = Array.from({ length: GRID + 1 }, (_, index) => {
    const position = -CITY_HALF + index * BLOCK;
    return [
      h("path", { key: "road-x-" + index, d: "M " + px(position) + " " + py(-CITY_HALF) + " L " + px(position) + " " + py(CITY_HALF), fill: "none", stroke: "#d0c8a9", strokeWidth: 8 * unit, strokeLinecap: "round" }),
      h("path", { key: "road-x-inner-" + index, d: "M " + px(position) + " " + py(-CITY_HALF) + " L " + px(position) + " " + py(CITY_HALF), fill: "none", stroke: "#58636a", strokeWidth: 5.7 * unit, strokeLinecap: "round" }),
      h("path", { key: "road-z-" + index, d: "M " + px(-CITY_HALF) + " " + py(position) + " L " + px(CITY_HALF) + " " + py(position), fill: "none", stroke: "#d0c8a9", strokeWidth: 8 * unit, strokeLinecap: "round" }),
      h("path", { key: "road-z-inner-" + index, d: "M " + px(-CITY_HALF) + " " + py(position) + " L " + px(CITY_HALF) + " " + py(position), fill: "none", stroke: "#58636a", strokeWidth: 5.7 * unit, strokeLinecap: "round" })
    ];
  }).flat();

  const districtColors = {
    innovation: "#8da7b0",
    luxury: "#d4bd83",
    heritage: "#c7a77d",
    garden: "#91ad8a",
    creative: "#b49bc0",
    mixed: "#b7b6a7"
  };
  const districtNames = {
    innovation: "רובע החדשנות",
    luxury: "רובע היוקרה",
    heritage: "הרובע ההיסטורי",
    garden: "רובע הגנים",
    creative: "הרובע היצירתי",
    mixed: "שכונת מגורים"
  };
  const buildingGroups = {};
  (world.buildings || []).forEach((building) => {
    const key = building.district || "mixed";
    if (!buildingGroups[key]) buildingGroups[key] = { x: 0, z: 0, count: 0 };
    buildingGroups[key].x += (building.x0 + building.x1) / 2;
    buildingGroups[key].z += (building.z0 + building.z1) / 2;
    buildingGroups[key].count += 1;
  });
  const districtLabels = Object.entries(buildingGroups).map(([district, group]) =>
    h("text", {
      key: "district-" + district,
      x: px(group.x / group.count),
      y: py(group.z / group.count),
      textAnchor: "middle",
      className: "map-district-label"
    }, districtNames[district] || district)
  );

  const buildings = (world.buildings || []).map((building) => h("rect", {
    key: "building-" + building.id,
    x: px(building.x0), y: py(building.z0),
    width: Math.max(1, (building.x1 - building.x0) * unit),
    height: Math.max(1, (building.z1 - building.z0) * unit),
    rx: 1.3, fill: districtColors[building.district] || districtColors.mixed,
    stroke: "#34484a", strokeWidth: .8, opacity: .9
  }));
  const homes = (world.homes || []).map((home, index) => h("rect", {
    key: "home-" + (home.id ?? index),
    x: px(home.cx - home.width / 2), y: py(home.cz - home.depth / 2),
    width: Math.max(1, home.width * unit), height: Math.max(1, home.depth * unit),
    rx: 1.1, fill: "#d8c69c", stroke: "#5f6d58", strokeWidth: .7
  }));
  const treeMarkers = (world.trees || []).map((tree, index) => h("circle", {
    key: "city-tree-" + index, cx: px(tree.x), cy: py(tree.z),
    r: Math.max(.8, Math.min(2.1, 1.1 + (tree.s || 1) * .45) * unit * 2.2),
    fill: "#397b54", stroke: "#d4e4b2", strokeWidth: .45, opacity: .96
  }));
  const curvedRoads = (world.curvedRoads || []).map((road) => h("path", {
    key: "curved-road-" + road.id,
    d: pathFromPoints(road.path), fill: "none",
    stroke: "#485a62", strokeWidth: 5.8 * unit,
    strokeLinecap: "round", strokeLinejoin: "round"
  }));
  const alleyways = (world.alleyways || []).map((alley) => h("path", {
    key: alley.id, d: pathFromPoints(alley.points), fill: "none",
    stroke: "#8e927f", strokeWidth: Math.max(.8, (alley.width || 1.8) * unit),
    strokeDasharray: "2 1", strokeLinecap: "round"
  }));
  const crosswalks = (world.crosswalks || []).map((crossing) => {
    const stripes = Array.from({ length: 5 }, (_, index) => {
      const offset = (index - 2) * 1.15;
      return crossing.axis === "x"
        ? "M " + px(crossing.x + offset) + " " + py(crossing.z - 2.3) + " L " + px(crossing.x + offset) + " " + py(crossing.z + 2.3)
        : "M " + px(crossing.x - 2.3) + " " + py(crossing.z + offset) + " L " + px(crossing.x + 2.3) + " " + py(crossing.z + offset);
    }).join(" ");
    return h("path", { key: "crossing-" + crossing.id, d: stripes, fill: "none", stroke: "#f4f0dc", strokeWidth: 1.2, opacity: .88 });
  });

  const busRoutes = (world.busRoutes || []).map((route) => {
    const step = Math.max(1, Math.ceil((route.path || []).length / 180));
    const points = (route.path || []).filter((point, index) => index % step === 0 || index === route.path.length - 1);
    return h("path", {
      key: "bus-route-" + route.id, d: pathFromPoints(points), fill: "none",
      stroke: "#54cbd1", strokeWidth: 2.8, strokeDasharray: "5 3",
      strokeLinecap: "round", opacity: .95
    });
  });
  const busStops = (world.busStops || []).map((stop) => h("g", { key: "bus-" + stop.id },
    h("circle", { cx: px(stop.x), cy: py(stop.z), r: 4.2, fill: "#177fa6", stroke: "#e8f5ff", strokeWidth: 1.4 }),
    h("text", { x: px(stop.x), y: py(stop.z) + 2.5, textAnchor: "middle", className: "map-pin-number" }, "ב"),
    h("title", null, stop.name)
  ));
  const cableStations = CABLE_STATIONS.map((station) => h("g", { key: "cable-" + station.id },
    h("rect", { x: px(station.x) - 3.2, y: py(station.z) - 3.2, width: 6.4, height: 6.4, rx: 1.2, fill: "#7953bd", stroke: "#f0e5ff", strokeWidth: 1 }),
    h("text", { x: px(station.x), y: py(station.z) + 2.3, textAnchor: "middle", className: "map-pin-number" }, "ר"),
    h("title", null, station.name)
  ));
  const transitSpaces = (world.publicSpaces || []).filter((place) => place.style === "transit" && Number.isFinite(place.x) && Number.isFinite(place.z));
  const publicMarkers = transitSpaces.map((place) => h("circle", {
    key: "public-" + place.id, cx: px(place.x), cy: py(place.z), r: 3.2,
    fill: "#e8ad4a", stroke: "#fff0c6", strokeWidth: 1
  }));
  const landmarks = (world.landmarks || []).filter((place) => Number.isFinite(place.x) && Number.isFinite(place.z));
  const landmarkMarkers = landmarks.map((place, index) => h("g", { key: "landmark-" + index },
    h("path", { d: "M " + px(place.x) + " " + (py(place.z) - 4.2) + " l 4.2 4.2 -4.2 4.2 -4.2 -4.2 Z", fill: "#e9b75c", stroke: "#fff0c6", strokeWidth: .9 }),
    h("title", null, place.name)
  ));
  const islandLayers = islands.map((island) => h("g", { key: island.id },
    h("path", { d: islandPath(island, 1.12), fill: "#203d43", opacity: .36, transform: "translate(1.4 2)" }),
    h("path", { d: islandPath(island, 1.015), fill: island.sand || "#dfc58e", stroke: "#f4e4ba", strokeWidth: 1.2 }),
    h("path", { d: islandPath(island, .86), fill: island.color || "#568c62", stroke: "#344d40", strokeWidth: .9 }),
    h("path", { d: islandPath(island, .72), fill: "none", stroke: "rgba(255,255,255,.25)", strokeWidth: .8, strokeDasharray: "2 3" }),
    ...(island.trees || []).map((tree, index) => h("circle", {
      key: "tree-" + index, cx: px(tree.x), cy: py(tree.z),
      r: Math.max(1.1, Math.min(2.7, (tree.scale || 1) * 1.8)),
      fill: tree.type === "cactus" ? "#75934e" : tree.type === "crystal" ? "#9ce3ed" : "#28694a",
      stroke: "#e5e0b6", strokeWidth: .5
    })),
    ...(island.rocks || []).map((rock, index) => h("circle", {
      key: "rock-" + index, cx: px(rock.x), cy: py(rock.z),
      r: Math.max(.7, (rock.scale || 1) * .75), fill: "#8d9089", stroke: "#d5d0bd", strokeWidth: .4
    })),
    island.isPlayerIsland && h("path", {
      d: "M " + px(island.x) + " " + (py(island.z) - 16) + " l 0 13",
      stroke: "#fff7df", strokeWidth: 1.8
    }),
    island.isPlayerIsland && h("path", {
      d: "M " + px(island.x) + " " + (py(island.z) - 16) + " l 10 3 -10 3 Z",
      fill: island.flagColor || "#d84b45", stroke: "#fff7df", strokeWidth: .7
    }),
    h("text", {
      x: px(island.x), y: py(island.z) + 3,
      textAnchor: "middle", className: "map-island-label"
    }, island.isPlayerIsland ? "האי שלך" : island.name),
    h("title", null, island.name + " · " + island.biome)
  ));

  const completedCount = missions.filter((mission) => completedIds.includes(mission.id)).length;
  const missionMarkers = missions.map((mission) => {
    const done = completedIds.includes(mission.id);
    return h("g", { key: mission.id },
      h("circle", { cx: px(mission.x), cy: py(mission.z), r: 6.4, fill: done ? "#438a67" : "#d69c36", stroke: done ? "#c8f1d4" : "#fff0bb", strokeWidth: 1.6 }),
      h("text", { x: px(mission.x), y: py(mission.z) + 2.5, textAnchor: "middle", className: "map-pin-number" }, String(mission.index + 1)),
      h("title", null, mission.title + (done ? " · הושלמה" : " · משימה"))
    );
  });

  return h("div", { className: "tool-panel-scroll map-panel-body" },
    h("div", { className: "map-status-line" },
      h("span", null, "🔵 המיקום שלך · X " + Math.round(player.x) + " · Z " + Math.round(player.z)),
      h("span", null, completedCount + "/" + missions.length + " משימות הושלמו")
    ),
    h("svg", { className: "world-map-svg", viewBox: "0 0 620 620", role: "img", "aria-label": "מפת עולם מפורטת עם כבישים, שכונות, איים, תחנות, אתרים ומיקום השחקן" },
      h("defs", null,
        h("pattern", { id: "map-water-grid", width: "36", height: "36", patternUnits: "userSpaceOnUse" },
          h("path", { d: "M 36 0 L 0 0 0 36", fill: "none", stroke: "#8eb8ba", strokeWidth: ".65", opacity: ".22" })
        ),
        h("pattern", { id: "map-water-ripples", width: "74", height: "58", patternUnits: "userSpaceOnUse" },
          h("path", { d: "M 8 18 q 9 -5 18 0 M 43 43 q 11 -5 22 0", fill: "none", stroke: "#9bd1d0", strokeWidth: ".8", opacity: ".17" })
        ),
        h("clipPath", { id: "world-map-city-clip" }, h("path", { d: coastPath }))
      ),
      h("rect", { x: 0, y: 0, width: size, height: size, rx: 18, fill: "#123b49" }),
      h("rect", { x: 0, y: 0, width: size, height: size, rx: 18, fill: "url(#map-water-grid)" }),
      h("rect", { x: 0, y: 0, width: size, height: size, rx: 18, fill: "url(#map-water-ripples)" }),
      h("path", { d: coastPath, fill: "#6e876e", stroke: "#e6d3a5", strokeWidth: 2.2 }),
      h("g", { clipPath: "url(#world-map-city-clip)" },
        h("path", { d: coastPath, fill: "#71886f" }),
        ...gridRoads,
        ...curvedRoads,
        ...alleyways,
        ...buildings,
        ...homes,
        ...treeMarkers,
        ...crosswalks,
        ...busRoutes,
        ...districtLabels,
        h("text", { x: px(0), y: py(0) + 4, textAnchor: "middle", className: "map-city-label" }, "מרכז העיר")
      ),
      ...islandLayers,
      ...publicMarkers,
      ...busStops,
      ...cableStations,
      ...landmarkMarkers,
      ...missionMarkers,
      h("circle", { cx: px(player.x), cy: py(player.z), r: 7.5, fill: "none", stroke: "#8edcff", strokeWidth: 2.4, opacity: .9 }),
      h("circle", { cx: px(player.x), cy: py(player.z), r: 4.3, fill: "#1678ee", stroke: "#ffffff", strokeWidth: 1.8 }),
      h("g", { transform: "translate(570 58)" },
        h("path", { d: "M 0 -16 L -6 5 L 0 1 L 6 5 Z", fill: "#f7f0d7", stroke: "#233e48", strokeWidth: 1 }),
        h("text", { x: 0, y: 19, textAnchor: "middle", className: "map-compass-label" }, "צפון")
      ),
      h("g", { transform: "translate(28 586)" },
        h("path", { d: "M 0 0 H " + (200 * unit), stroke: "#fff3d1", strokeWidth: 3 }),
        h("path", { d: "M 0 -4 V 4 M " + (200 * unit) + " " + -4 + " V 4", stroke: "#fff3d1", strokeWidth: 1.5 }),
        h("text", { x: 100 * unit, y: -7, textAnchor: "middle", className: "map-scale-label" }, "200 מ׳")
      )
    ),
    h("div", { className: "map-legend" },
      h("span", null, "🔵 אתה כאן"),
      h("span", null, "🟡 משימה פעילה"),
      h("span", null, "🟢 משימה שהושלמה"),
      h("span", null, "🚌 תחנת אוטובוס"),
      h("span", null, "🟣 תחנת רכבל"),
      h("span", null, "◆ מקום מרכזי")
    ),
    h("div", { className: "map-mission-list" },
      h("strong", null, "מיקומי המשימות"),
      ...missions.map((mission) => h("div", { key: mission.id, className: "map-mission-row" },
        h("span", { className: "map-mission-index" }, String(mission.index + 1)),
        h("span", { className: completedIds.includes(mission.id) ? "is-done" : "" }, mission.title),
        h("small", null, mission.location)
      ))
    ),
    h("div", { className: "map-landmark-list" },
      h("strong", null, "מקומות מרכזיים ותחנות"),
      ...landmarks.map((place, index) => h("span", { key: "l-" + index }, "◆ " + place.name)),
      ...busStops.map((stop) => h("span", { key: "s-" + stop.id }, "🚌 " + stop.name)),
      ...CABLE_STATIONS.map((station) => h("span", { key: "c-" + station.id }, "🚠 " + station.name))
    )
  );
}
function BusArrivalBoard({ busInfoRef, embedded = false }) {
  const [expanded, setExpanded] = useState(embedded);
  const [, refresh] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => refresh((value) => value + 1), 900);
    return () => window.clearInterval(timer);
  }, []);
  const info = busInfoRef.current || { activeBuses: 0, stops: [] };
  return h("section", { className: "bus-board hud-panel" + (embedded ? " bus-board-embedded" : ""), dir: "rtl" },
    h("button", {
      type: "button", className: "bus-board-toggle", onClick: () => setExpanded((value) => !value),
      "aria-expanded": expanded
    },
      h("span", { className: "bus-board-title" }, "🚌 מידע על האוטובוסים"),
      h("span", { className: "bus-board-count" }, (info.activeBuses || 0) + " פעילים"),
      h("span", { className: "bus-board-chevron", "aria-hidden": true }, expanded ? "−" : "+")
    ),
    expanded && h("div", { className: "bus-board-content" },
      h("div", { className: "bus-board-route" }, "קו 1 · הטבעת העירונית"),
      ...(info.stops || []).map((stop) => h("article", { className: "bus-board-stop", key: stop.id },
        h("div", { className: "bus-board-stop-heading" },
          h("strong", null, stop.name),
          h("span", null, stop.waiting + " ממתינים")
        ),
        stop.arrivals?.length
          ? h("div", { className: "bus-board-arrivals" }, stop.arrivals.map((arrival) => h("div", { className: "bus-board-arrival", key: arrival.busId },
              h("span", { className: "bus-board-bus" }, arrival.label),
              h("strong", { className: arrival.atStop ? "is-at-stop" : "" }, arrival.atStop ? "בתחנה עכשיו" : "כ־" + Math.max(1, Math.ceil(arrival.seconds / 60)) + " דק׳")
            )))
          : h("div", { className: "bus-board-empty" }, "אין הגעה מחושבת כרגע")
      )),
      h("div", { className: "bus-board-footnote" }, "זמני ההגעה מחושבים ממיקום האוטובוסים בסימולציה")
    )
  );
}

const MOVEMENT_KEY_CODES = new Set([
  "KeyW", "KeyA", "KeyS", "KeyD",
  "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight",
  "Numpad8", "Numpad4", "Numpad5", "Numpad6"
]);

function getKeyboardInputCode(event) {
  const code = String(event.code || "");
  if (code && code !== "Unidentified") return code;
  const key = String(event.key || "").toLowerCase();
  const fallbackCodes = {
    w: "KeyW", a: "KeyA", s: "KeyS", d: "KeyD",
    ש: "KeyA", ד: "KeyS", ג: "KeyD", "'": "KeyW", "׳": "KeyW",
    arrowup: "ArrowUp", arrowdown: "ArrowDown",
    arrowleft: "ArrowLeft", arrowright: "ArrowRight",
    " ": "Space", shift: "ShiftLeft",
    f: "KeyF", g: "KeyG", h: "KeyH", c: "KeyC",
    q: "KeyQ", e: "KeyE", escape: "Escape",
    "8": "Numpad8", "4": "Numpad4", "5": "Numpad5", "6": "Numpad6"
  };
  return fallbackCodes[key] || "";
}

function readMoveAxes(keys, joystick = { x: 0, y: 0 }) {
  const right = keys.has("KeyD") || keys.has("ArrowRight") || keys.has("Numpad6");
  const left = keys.has("KeyA") || keys.has("ArrowLeft") || keys.has("Numpad4");
  const forwardKey = keys.has("KeyW") || keys.has("ArrowUp") || keys.has("Numpad8");
  const backKey = keys.has("KeyS") || keys.has("ArrowDown") || keys.has("Numpad5");
  const horizontal = Number(right) - Number(left) + (Number(joystick.x) || 0);
  const forward = Number(forwardKey) - Number(backKey) + (Number(joystick.y) || 0);
  const length = Math.hypot(horizontal, forward);
  const scale = length > 1 ? 1 / length : 1;
  return { x: horizontal * scale, z: forward * scale };
}
function cameraRelativeMove(x, forward, yaw) {
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  return { x: sin * forward - cos * x, z: cos * forward + sin * x };
}
function vehicleExitPoint(x, z, yaw, distance, islands, side = -1) {
  let exitX = x + side * distance * Math.cos(yaw);
  let exitZ = z - side * distance * Math.sin(yaw);
  const island = getIslandAt(x, z, islands);
  if (island && !getIslandAt(exitX, exitZ, islands)) {
    exitX = x + (island.x - x) * .34;
    exitZ = z + (island.z - z) * .34;
    if (!getIslandAt(exitX, exitZ, islands)) { exitX = island.x; exitZ = island.z; }
  }
  return { x: exitX, z: exitZ, island };
}
function nearestIslandShore(x, z, islands, maxRadius = 1.14) {
  let nearest = null, nearestDistance = maxRadius;
  for (const island of islands || []) {
    const dx = (x - island.x) / Math.max(1, island.rx * .96);
    const dz = (z - island.z) / Math.max(1, island.rz * .96);
    const distance = Math.hypot(dx, dz);
    if (distance < nearestDistance) {
      nearest = island;
      nearestDistance = distance;
    }
  }
  return nearest;
}
function islandBeachLandingPoint(island, fromX, fromZ, islands) {
  let dx = (fromX - island.x) / Math.max(1, island.rx);
  let dz = (fromZ - island.z) / Math.max(1, island.rz);
  const length = Math.hypot(dx, dz);
  if (length < .001) { dx = 0; dz = 1; }
  else { dx /= length; dz /= length; }
  for (let radius = 1; radius >= .78; radius -= .01) {
    const x = island.x + dx * island.rx * radius;
    const z = island.z + dz * island.rz * radius;
    if (getIslandAt(x, z, islands) === island) {
      return { x, z, face: Math.atan2(island.x - x, island.z - z) };
    }
  }
  return { x: island.x, z: island.z, face: Math.atan2(island.x - fromX, island.z - fromZ) };
}

function mainlandBeachLandingPoint(fromX, fromZ) {
  const angle = Math.atan2(fromZ, fromX);
  const distance = Math.hypot(fromX, fromZ);
  const coastRadius = mainlandCoastRadius(angle);
  let radius = Math.max(0, Math.min(coastRadius - 3.6, distance - 1.3));
  for (let attempt = 0; attempt < 14; attempt += 1) {
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    if (isMainlandLand(x, z)) {
      return {
        x, z,
        face: Math.atan2(-Math.cos(angle), -Math.sin(angle))
      };
    }
    radius -= .55;
  }
  const safeRadius = Math.max(0, coastRadius - 12);
  return {
    x: Math.cos(angle) * safeRadius,
    z: Math.sin(angle) * safeRadius,
    face: Math.atan2(-Math.cos(angle), -Math.sin(angle))
  };
}

function isNearMainlandShore(x, z) {
  const angle = Math.atan2(z, x);
  return Math.abs(Math.hypot(x, z) - mainlandCoastRadius(angle)) <= 64;
}
const WALK = 6.2, RUN = 10.5, ACCEL = 16, GRAVITY = 24, JUMP = 8, STEP = .35, RAD = .35, HEIGHT = 1.75;
const PROMPTS = { sofa: "לשבת", swing: "להתנדנד", slide: "לגלוש במגלשה", weights: "להרים משקולות", treadmill: "להפעיל הליכון", heli: "להיכנס למסוק ולטוס", airVehicle: "להיכנס למטוס או לטסלה המעופפת", door: "לפתוח דלת", elevator: "להזמין מעלית", car: "להיכנס לרכב", boat: "לשוט בסירה", jetSki: "לרכוב באופנוע ים", sled: "לרכוב במזחלת השלג", cable: "לטפס לרציף הרכבל", basement: "לרדת למחסן (קומה -1)", basementExit: "לחזור לקומת הקרקע", caveEntrance: "להיכנס למערה סודית" };
const SHOP_STORAGE_KEY = "stairway-city-explorer-shop-v1";
const SHOP_ITEMS = [
  { id: "scout-boots", icon: "🥾", title: "נעלי סייר", price: 600, effect: "מהירות הליכה וריצה +15%", description: "חוצים את העיר והאיים קצת יותר מהר." },
  { id: "camouflage", icon: "🧥", title: "חליפת הסוואה", price: 750, effect: "חיות מבחינות בכם מטווח קצר יותר", description: "מתקרבים לחיות הבר בלי להבריח אותן כל כך מהר." },
  { id: "spring-boots", icon: "🦘", title: "מגפי קפיצה", price: 900, effect: "עוצמת הקפיצה +22%", description: "קופצים גבוה יותר ומגיעים למקומות חדשים." }
];
const ISLAND_STYLE_OPTIONS = [
  { id: "tropical", title: "טרופי", biome: "tropical", color: "#39864e", sand: "#ead29a" },
  { id: "forest", title: "יער ירוק", biome: "forest", color: "#477b42", sand: "#c7b27d" },
  { id: "winter", title: "אי מושלג", biome: "winter", color: "#d9edf1", sand: "#dce8ed" },
  { id: "desert", title: "מדברי", biome: "desert", color: "#c7a25e", sand: "#e4c78e" },
  { id: "volcanic", title: "אי לבה", biome: "volcanic", color: "#765044", sand: "#a87959" }
];
const ISLAND_BUILD_ITEMS = [
  { id: "gazelle", type: "animal", animalType: "gazelle", icon: "🦌", title: "צבי", price: 100, description: "צבי שמסתובב באי" },
  { id: "deer", type: "animal", animalType: "deer", icon: "🫎", title: "אייל", price: 100, description: "אייל שמסתובב באי" },
  { id: "squirrel", type: "animal", animalType: "squirrel", icon: "🐿️", title: "סנאי", price: 100, description: "סנאי חמוד באי" },
  { id: "horse", type: "animal", animalType: "horse", icon: "🐎", title: "סוס", price: 100, description: "סוס שמסתובב באי" },
  { id: "field", type: "field", icon: "🌾", title: "שדה", price: 50, description: "חלקת גידולים קטנה" },
  { id: "house", type: "structure", icon: "🏠", title: "בית", price: 30, description: "בית קטן לתושבי האי" },
  { id: "building", type: "structure", icon: "🏢", title: "בניין", price: 200, description: "מבנה גדול באי" },
  { id: "signal-tower", type: "structure", icon: "📡", title: "מגדל איתות", price: 90, description: "מגדל סימון והגנה לאי" },
  { id: "guard-camp", type: "structure", icon: "🛡️", title: "מחנה שומרים", price: 150, description: "מוסיף 5 שומרים לדירוג ההגנה" },
  { id: "shield-kit", type: "shield", icon: "🛡️", title: "ציוד מגן לשומרים", price: 50, description: "מעלה את דירוג השמירה" },
  { id: "display-tank", type: "structure", icon: "🚜", title: "טנק תצוגה", price: 900, description: "רכב זחלי משוריין לקישוט האי, ללא ירי" },
  { id: "shield-generator", type: "structure", icon: "🫧", title: "מחולל מגן לאי", price: 420, description: "מוסיף 20 לעוצמת המגן ומציג כיפת אנרגיה סביב האי, עד 100" },
  { id: "fountain", type: "structure", icon: "⛲", title: "מזרקה", price: 85, description: "מזרקה קטנה עם מים זורמים לאי" },
  { id: "bench", type: "structure", icon: "🪑", title: "ספסל גן", price: 45, description: "ספסל עץ בשבילי האי" },
  { id: "pool", type: "structure", icon: "🏊", title: "בריכה", price: 180, description: "בריכה כחולה לצד הבית" },
  { id: "playground", type: "structure", icon: "🛝", title: "מתקן משחקים", price: 150, description: "מגלשה ונדנדה קטנה" },
  { id: "ice-cream-stand", type: "structure", icon: "🍦", title: "דוכן גלידה", price: 95, description: "דוכן צבעוני לאורחים" },
  { id: "clock-tower", type: "structure", icon: "🕰️", title: "מגדל שעון", price: 260, description: "מגדל שעון קטן ומיוחד" },
  { id: "garden-lantern", type: "structure", icon: "🏮", title: "פנס גן", price: 60, description: "תאורה נעימה לשעות הערב" },
  { id: "greenhouse", type: "structure", icon: "🏡", title: "חממה", price: 230, description: "חממת זכוכית לגידול צמחים" },
  { id: "dock", type: "structure", icon: "🛟", title: "רציף עץ", price: 160, description: "רציף קטן על שפת האי" },
  { id: "mini-boat", type: "structure", icon: "⛵", title: "סירת נוי", price: 125, description: "סירת נוי קטנה ליד הרציף" },
  { id: "crystal", type: "structure", icon: "💎", title: "גביש זוהר", price: 420, description: "גביש נדיר שמאיר בלילה" },
  { id: "mini-island", type: "structure", icon: "🏝️", title: "אי צף קטן", price: 850, description: "אי זעיר עם עץ דקל" },
  { id: "golden-fountain", type: "structure", icon: "🌟", title: "מזרקת זהב", price: 720, description: "מזרקה מיוחדת ונדירה" }
];
function makeOwnedIsland(name, styleId, flagColor) {
  const style = ISLAND_STYLE_OPTIONS.find((item) => item.id === styleId) || ISLAND_STYLE_OPTIONS[0];
  const outline = Array.from({ length: 20 }, (_, index) => {
    const angle = index / 20 * Math.PI * 2;
    const wobble = .94 + Math.sin(angle * 3 + 1.4) * .035 + Math.cos(angle * 5 - .6) * .025;
    return [Math.cos(angle) * wobble, Math.sin(angle) * wobble];
  });
  return {
    id: "player-island-self", name, ownerName: name, isPlayerIsland: true,
    x: 760, z: 760, rx: 58, rz: 46, biome: style.biome, color: style.color, sand: style.sand,
    flagColor, outline, trees: [], rocks: [], animals: [], fields: [], structures: [],
    guardCount: 0, guardShields: 0, shieldStrength: 0, expansionCount: 0
  };
}
function normalizeOwnedIsland(raw) {
  if (!raw || typeof raw !== "object") return null;
  const style = ISLAND_STYLE_OPTIONS.find((item) => item.biome === raw.biome) || ISLAND_STYLE_OPTIONS[0];
  const made = makeOwnedIsland(
    String(raw.name || raw.ownerName || "האי שלי").slice(0, 24),
    style.id,
    /^#[0-9a-f]{6}$/i.test(raw.flagColor || "") ? raw.flagColor : "#d84b45"
  );
  const numberOr = (value, fallback, min, max) => Math.min(max, Math.max(min, Number.isFinite(Number(value)) ? Number(value) : fallback));
  return {
    ...made, x: 760, z: 760,
    rx: numberOr(raw.rx, 58, 58, 118), rz: numberOr(raw.rz, 46, 46, 96),
    trees: Array.isArray(raw.trees) ? raw.trees.slice(0, 50) : [],
    rocks: Array.isArray(raw.rocks) ? raw.rocks.slice(0, 50) : [],
    animals: Array.isArray(raw.animals) ? raw.animals.slice(0, 60) : [],
    fields: Array.isArray(raw.fields) ? raw.fields.slice(0, 40) : [],
    structures: Array.isArray(raw.structures) ? raw.structures.filter((structure) => structure?.type !== "sculpture").slice(0, 60).map((structure) => ({
      ...structure,
      health: numberOr(structure.health, 100, 0, 100)
    })) : [],
    guardCount: numberOr(raw.guardCount, 0, 0, 100),
    guardShields: numberOr(raw.guardShields, 0, 0, 100),
    shieldStrength: numberOr(raw.shieldStrength, 0, 0, 100),
    expansionCount: numberOr(raw.expansionCount, 0, 0, 5)
  };
}
function readShopSave() {
  const empty = { points: 0, ownedItems: [], visitedIslandIds: [], completedMissionIds: [], caveFindIds: [], customIsland: null };
  try {
    const saved = JSON.parse(window.localStorage.getItem(SHOP_STORAGE_KEY) || "null");
    if (!saved || typeof saved !== "object") return empty;
    const knownIds = new Set(SHOP_ITEMS.map((item) => item.id));
    const legacyPoints = Math.max(0, Math.floor(Number(saved.points) || 0));
    const legacyCoins = Math.max(0, Math.floor(Number(saved.coins) || 0));
    return {
      points: legacyPoints + legacyCoins * 10,
      ownedItems: Array.isArray(saved.ownedItems) ? [...new Set(saved.ownedItems.filter((id) => knownIds.has(id)))] : [],
      visitedIslandIds: Array.isArray(saved.visitedIslandIds) ? [...new Set(saved.visitedIslandIds.filter((id) => typeof id === "string"))] : [],
      completedMissionIds: Array.isArray(saved.completedMissionIds) ? [...new Set(saved.completedMissionIds.filter((id) => WILDLIFE_MISSIONS.some((mission) => mission.id === id)))] : [],
      caveFindIds: Array.isArray(saved.caveFindIds) ? [...new Set(saved.caveFindIds.filter((id) => CAVE_DISCOVERIES.some((item) => item.id === id)))] : [],
      customIsland: normalizeOwnedIsland(saved.customIsland)
    };
  } catch { return empty; }
}
function IslandCreationForm({ points, onCreate }) {
  const [name, setName] = useState("");
  const [style, setStyle] = useState("tropical");
  const [flagColor, setFlagColor] = useState("#d84b45");
  return h("div", { className: "island-create-form" },
    h("div", { className: "island-form-heading" }, h("span", null, "🏝️"), h("div", null, h("strong", null, "האי הפרטי שלך"), h("small", null, "אי בינוני שמתחיל ריק ומחכה לעיצוב שלך"))),
    h("label", { className: "island-form-field" }, "שם האי",
      h("input", { value: name, maxLength: 24, onChange: (event) => setName(event.target.value), placeholder: "לדוגמה: אי התקווה" })
    ),
    h("label", { className: "island-form-field" }, "סגנון האי",
      h("select", { value: style, onChange: (event) => setStyle(event.target.value) },
        ...ISLAND_STYLE_OPTIONS.map((option) => h("option", { key: option.id, value: option.id }, option.title))
      )
    ),
    h("label", { className: "island-form-field island-flag-picker" }, "צבע מסגרת השלט",
      h("input", { type: "color", value: flagColor, onChange: (event) => setFlagColor(event.target.value), "aria-label": "בחירת צבע הדגל" }),
      h("span", { className: "island-flag-preview", style: { background: flagColor } }, "🪧")
    ),
    h("div", { className: "island-purchase-row" },
      h("strong", null, "1,000 נקודות"),
      h("button", { type: "button", disabled: points < 1000 || !name.trim(), onClick: () => onCreate({ name: name.trim(), style, flagColor }) },
        points >= 1000 ? "רכישה ויצירת האי" : "חסרות " + (1000 - points) + " נקודות"
      )
    )
  );
}
function ShopPanel({ points, ownedItems, island, notice, onBuy, onCreateIsland, onExpandIsland, onBuildIslandItem, onStormIsland, onRepairIslandStructure, onRechargeIslandShield, onClose }) {
  const guardPower = island ? island.guardCount + island.guardShields * 2 + island.structures.filter((item) => item.type === "signal-tower").length * 4 + (island.shieldStrength || 0) : 0;
  return h("div", { className: "shop-overlay", role: "dialog", "aria-modal": true, "aria-label": "חנות האיים והשדרוגים", dir: "rtl" },
    h("section", { className: "shop-card shop-card-islands" },
      h("header", { className: "shop-header" },
        h("div", null,
          h("div", { className: "shop-kicker" }, "STAIRWAY CITY · ISLANDS"),
          h("h2", null, "🛒 חנות ההרפתקנים"),
          h("p", { className: "shop-return-note" }, "העיר נשארת פתוחה ברקע — חוזרים בדיוק לאותו מקום.")
        ),
        h("button", { type: "button", className: "shop-close shop-return-button", onClick: onClose, "aria-label": "חזרה למשחק בלי לאפס את העיר" }, "↩ חזרה למשחק")
      ),
      h("div", { className: "shop-wallet shop-wallet-dual" },
        h("span", null, "★ " + points.toLocaleString("he-IL") + " נקודות")
      ),
      !island
        ? h(IslandCreationForm, { points, onCreate: onCreateIsland })
        : h("section", { className: "owned-island-shop" },
          h("div", { className: "owned-island-heading" },
            h("span", { className: "owned-island-flag", style: { background: island.flagColor } }, "🪧"),
            h("div", null, h("strong", null, island.name), h("small", null, ISLAND_STYLE_OPTIONS.find((style) => style.biome === island.biome)?.title || "אי אישי"))
          ),
          h("div", { className: "owned-island-stats" },
            h("span", null, "גודל: " + island.rx + " × " + island.rz),
            h("span", null, "הרחבות: " + island.expansionCount),
            h("span", null, "כוח שמירה: " + guardPower),
            h("span", null, "עוצמת מגן: " + (island.shieldStrength || 0) + "/100")
          ),
          h("section", { className: "island-weather-panel" },
            h("strong", null, "🌩️ אירועי טבע באי"),
            h("p", null, "סערת רוחות עלולה לפגוע במבנים ולהחליש את המגן. מחולל מגן פעיל מצמצם את הנזק."),
            h("div", { className: "island-weather-actions" },
              h("button", { type: "button", disabled: !island.structures.length && !(island.shieldStrength || 0), onClick: onStormIsland }, "הפעל סערת רוחות"),
              island.structures.some((item) => item.type === "shield-generator") && (island.shieldStrength || 0) < 100
                ? h("button", { type: "button", disabled: points < 60, onClick: onRechargeIslandShield }, "טעינת מגן · 60 נקודות")
                : null
            )
          ),
          island.structures.some((item) => Number(item.health ?? 100) < 100) && h("section", { className: "island-repair-panel" },
            h("strong", null, "🔧 תיקון מבנים"),
            ...island.structures.filter((item) => Number(item.health ?? 100) < 100).map((item) => {
              const definition = ISLAND_BUILD_ITEMS.find((entry) => entry.id === item.type);
              const health = Math.max(0, Math.min(100, Number(item.health ?? 100)));
              return h("div", { className: "island-repair-row", key: item.id },
                h("div", null,
                  h("b", null, definition?.title || item.type),
                  h("small", null, "מצב המבנה: " + health + "%")
                ),
                h("button", { type: "button", disabled: points < 35 || health >= 100, onClick: () => onRepairIslandStructure(item.id) }, points >= 35 ? "תיקון · 35 נק׳" : "חסרות נקודות")
              );
            })
          ),
          h("div", { className: "island-purchase-row" },
            h("strong", null, "הרחבת האי · 80 נקודות"),
            h("button", { type: "button", disabled: points < 80 || island.expansionCount >= 5, onClick: onExpandIsland },
              island.expansionCount >= 5 ? "האי בגודל המרבי" : points >= 80 ? "הרחבה" : "חסרות נקודות"
            )
          ),
          h("div", { className: "island-build-heading" }, "בנייה וקניית דברים לאי"),
          h("div", { className: "island-build-grid" }, ...ISLAND_BUILD_ITEMS
            .filter((item) => item.id !== "shield-kit" || island.guardCount > 0)
            .map((item) => h("article", { className: "island-build-item", key: item.id },
              h("span", { className: "island-build-icon" }, item.icon),
              h("strong", null, item.title),
              h("small", null, item.description),
              h("div", { className: "island-build-buy" },
                h("b", null, item.price + " נק׳"),
                h("button", { type: "button", disabled: points < item.price || (item.id === "shield-generator" && (island.shieldStrength || 0) >= 100), onClick: () => onBuildIslandItem(item) }, (item.id === "shield-generator" && (island.shieldStrength || 0) >= 100) ? "המגן מלא" : points >= item.price ? "הוספה" : "חסרות נקודות")
              )
            ))
          ),
          h("p", { className: "island-online-note" }, "האי והבנייה נשמרים בדפדפן הזה. תחרויות מול איים של שחקנים אחרים ידרשו שרת משותף.")
        ),
      h("div", { className: "shop-island-safety-note" }, "במקום מערכות טילים וכלי נשק, אפשר לבנות מגדל איתות ומחנה שומרים עם ציוד מגן. דירוג השמירה הוא ניקוד משחקי בלבד."),
      h("div", { className: "shop-divider-title" }, "שדרוגים לדמות · נקודות"),
      h("p", { className: "shop-howto" }, "כל המשימות, הביקורים והשדרוגים משתמשים באותו ארנק נקודות."),
      h("div", { className: "shop-grid" }, ...SHOP_ITEMS.map((item) => {
        const owned = ownedItems.includes(item.id);
        const enough = points >= item.price;
        return h("article", { key: item.id, className: "shop-item" + (owned ? " is-owned" : "") },
          h("div", { className: "shop-item-icon", "aria-hidden": true }, item.icon),
          h("h3", null, item.title),
          h("p", null, item.description),
          h("div", { className: "shop-item-effect" }, item.effect),
          h("div", { className: "shop-item-buyrow" },
            h("strong", null, "★ " + item.price + " נק׳"),
            h("button", { type: "button", disabled: owned || !enough, onClick: () => onBuy(item) }, owned ? "✓ נרכש" : enough ? "קנייה" : "חסרות " + (item.price - points) + " נקודות")
          )
        );
      })),
      notice && h("div", { className: "shop-notice", role: "status" }, notice),
      h("button", { type: "button", className: "shop-back", onClick: onClose }, "חזרה למסך הפתיחה")
    )
  );
}
function getNpcTopic(message, previousTopic = "") {
  const text = String(message || "").toLocaleLowerCase("he");
  const topics = [
    ["sea", /(בים|במים|חוף|חופים|אי(?:ים)?(?:\s|$|[.,!?])|לאי|לאיים|דגים|דג|צלילה|שחייה|סירה|אלמוג|דולפין|גלים)/],
    ["caves", /(מערה|מערות|עטלפים|אוצר|גביש|מאובן|פנס|מחתרת)/],
    ["racing", /(תחרות שיט|מרוץ שיט|מירוץ שיט|תחרות|מצופים|מרוץ|מירוץ)/],
    ["vehicles", /(רכב|מכונית|אוטובוס|ג'יפ|חניון|מכוניות|נהיגה|מירוץ)/],
    ["flight", /(מטוס|מסוק|טס|טיסה|מעופפת|רכבל)/],
    ["buildings", /(בניין|קומה|דלת|מדרגות|גג|לובי|חדר|מעלית)/],
    ["weather", /(מזג אוויר|גשם|שמש|סערה|עננים|רוח|שלג)/],
    ["nature", /(עץ|עצים|פרחים|חיות|בעלי חיים|פארק|גינה|ציפורים|טבע)/],
    ["residents", /(תושב|אנשים|דמויות|חברים|בוטים|בינה מלאכותית|ai)/],
    ["activities", /(מה לעשות|אטרקציות|משחק|לשחק|לטייל|לחקור|מעניין)/]
  ];
  for (const [topic, pattern] of topics) if (pattern.test(text)) return topic;
  return previousTopic;
}

function makeNpcReply(name, message, turnCount = 0, previousTopic = "", personality = "סקרן ואוהב לגלות מקומות חדשים", history = []) {
  const text = String(message || "").trim().toLocaleLowerCase("he");
  const pick = (choices) => choices[(Math.abs(turnCount) + String(name || "").length) % choices.length];
  const topic = getNpcTopic(text, previousTopic);
  const question = /[?]|מה|איך|למה|איפה|מתי|כמה|האם|מי|איזה|איזו|אפשר|תוכל|תוכלי/.test(text);
  const followUp = /ספר עוד|תמשיך|תסביר|למה|איך|ואז|ומה עם זה|ומה עוד|באמת/.test(text);
  const trait = String(personality || "סקרן ואוהב לגלות מקומות חדשים").split(",")[0].trim();

  if (!text) return "לא שמעתי אותך טוב. מה רצית לומר?";
  if (/בוא איתי|בוא אחריי|תעקוב אחרי|תעקוב אחריי|תצטרף אלי|תצטרף אליי/.test(text))
    return pick(["בשמחה. אלך איתך, רק תגיד לאן מתחילים.", "בטח! אני מצטרף אליך. נתקדם בקצב נוח.", "רעיון טוב. לאן נלך קודם?"]);
  if (/תפסיק לעקוב|אל תעקוב|תישאר כאן|תחזור לסיור|תפסיק לבוא/.test(text))
    return pick(["בסדר, אחזור למסלול הסיור שלי. נתראה בהמשך.", "אין בעיה. אתן לך להמשיך לבד ואמשיך לטייל באזור.", "כמובן. אשאר כאן ואמשיך בסיור העצמאי שלי."]);
  if (/שלום|היי|אהלן|בוקר טוב|ערב טוב|מה נשמע/.test(text))
    return pick(["היי! טוב לראות אותך שוב. איך הולך?", "שלום! בדיוק יצאתי לסיבוב בעיר. מה התוכניות שלך?", "אהלן! נחמד שנפגשנו. כבר גילית משהו מעניין?"]);
  if (/איך קוראים לך|מה השם שלך|מי אתה/.test(text))
    return "אני " + name + ". " + trait + " — זה בדרך כלל מה שמוציא אותי לסיבוב בעיר.";
  if (/אתה אמיתי|אתה בן אדם|אתה רובוט|אתה ai|בינה מלאכותית/.test(text))
    return "אני תושב וירטואלי במשחק. יש לי מסלול, אופי והעדפות, ואני מנסה להגיב למה שאתה מספר לי ולא רק לחזור על אותה תשובה.";
  if (/מה אתה עושה|מה מעשיך|מה קורה|מה התוכניות שלך/.test(text))
    return "כרגע אני " + trait + ". חשבתי לבדוק מה קורה ברחובות ואולי להיכנס לאחד המקומות בדרך.";
  if (/אתה אוהב|מה אתה חושב|מה דעתך|מה אתה מעדיף/.test(text))
    return pick(["אני נוטה ליהנות מדברים שמתאימים לאופי שלי — " + trait + ". אבל מעניין אותי גם מה אתה מעדיף.", "לדעתי הכי כיף לגלות מקום שלא שמים לב אליו בפעם הראשונה. מה דעתך?", "יש לי העדפות, אבל אני אוהב לשמוע גם רעיונות של אחרים. מה אתה היית בוחר?"]);
  if (/לא הבנת|לא לזה התכוונתי|טעית|זה לא נכון/.test(text))
    return "צודק, כנראה לא הבנתי אותך כמו שצריך. נסח לי את זה קצת אחרת ואנסה לענות לעניין.";
  if (/תודה|מעולה|יופי|נהדר|כל הכבוד/.test(text))
    return pick(["בשמחה! טוב שהצלחתי לעזור.", "בכיף. תמיד אפשר להמשיך לגלות דברים בעיר.", "אין בעד מה. שמח שדיברנו."]);
  if (/להתראות|ביי|אני הולך|נדבר אחר כך/.test(text))
    return pick(["להתראות! אולי ניפגש בסיבוב הבא.", "שיהיה לך טיול מוצלח. נתראה!", "ביי, אני חוזר בינתיים למסלול שלי."]);

  if (topic === "buildings") {
    if (followUp) return pick(["כדאי להתחיל בלובי: משם אפשר למצוא מדרגות או מעלית ולגלות מה יש בקומות.", "אני אוהב לבדוק קודם את הכניסה, ואז לעלות קומה אחת בכל פעם. לפעמים מגלים חדרים מעניינים.", "נסה להיכנס לבניין קרוב ולחקור אותו בלי למהר."]);
    return pick(["יש בעיר הרבה מבנים, וכל אחד מרגיש קצת אחרת. אפשר לפתוח דלתות, להסתובב בלובי ולעלות לקומות.", "אני ממליץ להיכנס לבניין שעדיין לא ביקרת בו. לפעמים דווקא הקומות העליונות מעניינות.", "אם אתה מחפש משהו חדש, בדוק בניין סמוך ונסה למצוא את המדרגות או המעלית."]);
  }
  if (topic === "vehicles") {
    if (followUp) return "מתקרבים לכלי רכב ולוחצים F כדי להיכנס. אחר כך W ו-S שולטים בתנועה ו-A ו-D בהיגוי.";
    return pick(["יש כמה סוגי כלי רכב בעיר. אני אוהב לבחור אחד ולראות לאן אפשר להגיע בלי למהר.", "בחניון אפשר למצוא כלי רכב שונים. מתקרבים ולוחצים F כדי להיכנס.", "נסיעה ברחובות נותנת זווית אחרת על העיר. רק כדאי לשים לב לפניות ולמכשולים."]);
  }
  if (topic === "flight")
    return pick(["אפשר להיכנס למסוק או למטוס ולראות את העיר מלמעלה. הנוף משם ממש שונה.", "הרכבל מחבר בין תחנות גבוהות, והמסוק נותן מבט רחב על כל האזור.", "אם עוד לא ניסית לטוס, חפש את המסוק או המטוס באזור החניה שלהם."]);
  if (topic === "sea")
    return pick(["באזור הים אפשר לשוט לאיים, להיכנס למים ולגלות עולם תת־ימי עם דגים ואלמוגים. לפעמים גם רואים דולפינים קופצים ליד הסירות.", "אני אוהב את ההבדל בין האיים — יש אזורים טרופיים, מושלגים, מדבריים ואפילו אי לבה. כדאי לשים לב גם לגלים.", "אפשר להגיע לחוף, לקחת כלי שיט, לחפש את להקות הדגים ולצאת למסע בין האיים."]);
  if (topic === "caves")
    return pick(["שמעתי שיש פתחים למערות סודיות בכמה מהגנים בעיר. יורדים דרך הפתח, מדליקים את הפנס ומחפשים גבישים ומאובנים.", "במערות יש עטלפים ותגליות קטנות. כדאי לבדוק גם את הפינות המוארות בכחול ובסגול.", "אם אתה מחפש הרפתקה, חפש פתח עגול באחד הגנים. אפשר להיכנס ולצאת מכמה פתחים שונים."]);
  if (topic === "racing")
    return pick(["ליד הנמל יש שער זינוק לתחרות שיט. עוצרים לידו ולוחצים F, ואז עוברים דרך המצופים לפי הסדר.", "בתחרות השיט צריך להקיף את המסלול ולעבור בכל המצופים. שווה לשמור על פנייה רחבה ולא לחתוך.", "אני אוהב לצפות בסירות כשהן עוברות סביב החוף. אפשר להתחיל את המרוץ ליד שער הזינוק."]);
  if (topic === "weather")
    return "אפשר לשנות את מזג האוויר ואת השעה בלוח הסביבה. כדאי לראות איך אותה שכונה נראית באור אחר או בגשם.";
  if (topic === "nature")
    return pick(["אני אוהב לעצור ליד הגינות ולשים לב לפרטים הקטנים. לפעמים יש שם יותר ממה שנראה במבט ראשון.", "אפשר לחפש את הפארקים, העצים ובעלי החיים. זה מסלול נחמד כשמתחשק להתרחק קצת מהרחובות.", "יש בעיר ובאיים אזורי טבע שונים. כל אזור מרגיש קצת אחרת."]);
  if (topic === "residents")
    return pick(["לכל תושב יש אופי ומסלול משלו. לפעמים אנחנו נפגשים, משוחחים וממשיכים כל אחד בדרכו.", "אפשר לבקש מתושב להצטרף אליך, ואז לטייל יחד. כשתרצה להמשיך לבד, בקש ממנו להפסיק לעקוב.", "אני משתדל להכיר את התושבים האחרים ולא להישאר כל הזמן באותו מסלול."]);
  if (topic === "activities")
    return pick(["אפשר לבחור בניין שלא ביקרת בו, לחקור את הפארק, לנסות כלי רכב או לצאת לשיט בין האיים. מה נשמע לך הכי מעניין?", "יש כאן הרבה מה לעשות: טיול בעיר, ביקור בחדרים, רכבל, טיסה, שיט וצלילה.", "אני הייתי בוחר מטרה קטנה לסיבוב — למשל להגיע לאי חדש או למצוא מקום שלא ראית."]);

  if (followUp && previousTopic === "buildings") return "כמו שאמרתי, כדאי להתחיל מהכניסה ולחקור את הלובי, המדרגות והקומות בהדרגה.";
  if (followUp && previousTopic === "vehicles") return "אפשר להתקרב לכלי הרכב, להיכנס בעזרת F, ואז לנהוג עם W/A/S/D.";
  if (followUp && previousTopic === "caves") return "במערה חפש פריטים זוהרים. מתקרבים ולוחצים G כדי להרים אותם, ואפשר לקחת אותם דרך אחד הפתחים בחזרה לגנים.";
  if (followUp && previousTopic === "racing") return "המסלול עובר דרך המצופים ממזרח לדרום, אחר כך מערבה, ולבסוף חוזרים לשער הזינוק.";
  if (followUp && previousTopic) return pick(["מעניין אותי להמשיך לגלות את זה יחד. מה בדיוק תרצה לדעת?", "יש בזה עוד כמה פרטים. על איזה חלק אתה רוצה שאספר?", "אני לא רוצה לנחש סתם — איזה פרט מסקרן אותך?"]);

  const previousPlayerLine = [...history].reverse().find((entry) => entry.from === "player")?.text;
  if (previousPlayerLine && question)
    return pick(["אני מבין למה אתה שואל. תן לי עוד פרט אחד ואוכל לכוון אותך טוב יותר.", "זאת שאלה טובה. אני רוצה לוודא שהבנתי: אתה שואל על מה שקורה בעיר או על הדרך לעשות את זה?", "אפשר לבדוק את זה יחד. לאיזה חלק של העיר אתה מתכוון?"]);
  if (/משעמם|אין לי מה לעשות|מה עכשיו/.test(text))
    return "אולי נצא למשימה קטנה: לבחור בניין שעדיין לא ביקרת בו, להגיע לאחד האיים, או למצוא נקודת תצפית חדשה.";
  if (text.length > 18)
    return pick(["קלטתי את מה שאמרת. מה החלק שהכי חשוב לך שאעזור בו?", "מעניין, לא חשבתי על זה כך. תוכל לספר עוד קצת?", "אני רוצה לענות לך בצורה מדויקת — מה היית רוצה שיקרה עכשיו?"]);
  return pick(["מעניין, ספר לי עוד קצת.", "אני מקשיב. מה גרם לך לחשוב על זה?", "הבנתי. ומה היית רוצה לעשות בהמשך?"]);
}

const BIRD_WING_GEOMETRY = (() => {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(-0.34, 0.075);
  shape.lineTo(-0.61, 0.02);
  shape.lineTo(-0.46, -0.025);
  shape.lineTo(-0.37, -0.105);
  shape.lineTo(-0.28, -0.06);
  shape.lineTo(-0.2, -0.12);
  shape.lineTo(-0.1, -0.045);
  shape.closePath();
  const geometry = new THREE.ShapeGeometry(shape, 1);
  geometry.rotateX(Math.PI / 2);
  return geometry;
})();
const BIRD_WING_RIGHT_GEOMETRY = (() => {
  const geometry = BIRD_WING_GEOMETRY.clone();
  geometry.scale(-1, 1, 1);
  return geometry;
})();
const BIRD_BODY_GEOMETRY = new THREE.SphereGeometry(1, 16, 12);
const BIRD_HEAD_GEOMETRY = new THREE.SphereGeometry(1, 14, 10);
const BIRD_BEAK_GEOMETRY = new THREE.ConeGeometry(0.014, 0.05, 5);
BIRD_BEAK_GEOMETRY.rotateX(Math.PI / 2);
const BIRD_TAIL_GEOMETRY = new THREE.SphereGeometry(1, 10, 8);
const BIRD_MATERIAL = new THREE.MeshStandardMaterial({ color: "#263640", roughness: 0.92, side: THREE.DoubleSide });

function BirdFlocks() {
  const flockRefs = useRef([]);
  const wingRefs = useRef([]);
  const formation = useMemo(() => {
    const points = [[0, 0, 0]];
    for (let row = 1; row <= 4; row++) {
      for (const side of [-1, 1]) points.push([side * row * 1.72, Math.sin(row * 1.4 + side) * 0.16, -row * 1.82]);
    }
    return points;
  }, []);
  const setWingRef = (flockIndex, birdIndex, side) => (node) => {
    if (!wingRefs.current[flockIndex]) wingRefs.current[flockIndex] = [];
    if (!wingRefs.current[flockIndex][birdIndex]) wingRefs.current[flockIndex][birdIndex] = [];
    wingRefs.current[flockIndex][birdIndex][side] = node;
  };

  useFrame(({ clock }) => {
    const time = clock.elapsedTime;
    for (let index = 0; index < 3; index++) {
      const group = flockRefs.current[index];
      if (!group) continue;
      const cycle = (time + index * 30) % 90;
      const active = cycle >= 8 && cycle < 30;
      group.visible = active;
      if (!active) continue;
      const progress = (cycle - 8) / 22;
      const bob = Math.sin(progress * Math.PI * 2) * 2.2;
      if (index === 0) {
        group.position.set(-165 + progress * 330, 31 + bob, -68 + Math.sin(progress * Math.PI) * 12);
        group.rotation.y = Math.PI / 2;
      } else if (index === 1) {
        group.position.set(68 + Math.sin(progress * Math.PI) * 11, 35 + bob, 165 - progress * 330);
        group.rotation.y = Math.PI;
      } else {
        group.position.set(165 - progress * 330, 29 + bob, 76 - Math.sin(progress * Math.PI) * 12);
        group.rotation.y = -Math.PI / 2;
      }
      group.rotation.z = Math.sin(progress * Math.PI * 2) * 0.025;
      for (let bird = 0; bird < formation.length; bird++) {
        const wings = wingRefs.current[index]?.[bird];
        if (!wings) continue;
        const flap = Math.sin(time * 7.2 + bird * 0.74 + index * 0.9) * 0.55;
        if (wings[0]) wings[0].rotation.z = -flap;
        if (wings[1]) wings[1].rotation.z = flap;
      }
    }
  });

  return h(React.Fragment, null, [0, 1, 2].map((flockIndex) =>
    h("group", { key: `bird-flock-${flockIndex}`, ref: (node) => { flockRefs.current[flockIndex] = node; }, visible: false },
      ...formation.map((position, birdIndex) =>
        h("group", { key: `bird-${birdIndex}`, position, scale: 1.08 },
          h("mesh", { geometry: BIRD_BODY_GEOMETRY, material: BIRD_MATERIAL, scale: [0.075, 0.052, 0.19] }),
          h("mesh", { geometry: BIRD_HEAD_GEOMETRY, material: BIRD_MATERIAL, position: [0, 0.018, 0.15], scale: [0.052, 0.05, 0.062] }),
          h("mesh", { geometry: BIRD_BEAK_GEOMETRY, material: BIRD_MATERIAL, position: [0, 0.01, 0.205] }),
          h("mesh", { geometry: BIRD_TAIL_GEOMETRY, material: BIRD_MATERIAL, position: [0, -0.006, -0.17], scale: [0.034, 0.022, 0.11] }),
          h("group", { ref: setWingRef(flockIndex, birdIndex, 0), position: [-0.035, 0.018, 0] },
            h("mesh", { geometry: BIRD_WING_GEOMETRY, material: BIRD_MATERIAL })
          ),
          h("group", { ref: setWingRef(flockIndex, birdIndex, 1), position: [0.035, 0.018, 0] },
            h("mesh", { geometry: BIRD_WING_RIGHT_GEOMETRY, material: BIRD_MATERIAL })
          )
        )
      )
    )
  ));
}

function cableLoopRoute(from) {
  const count = CABLE_STATIONS.length, route = [from];
  for (let i = 1; i <= count; i++) route.push((from + i) % count);
  return route;
}
const CABLE_BENDS = [
  [{ x: -120, y: 54, z: -160 }, { x: -62, y: 51, z: -112 }],
  [{ x: 62, y: 51, z: -112 }, { x: 120, y: 54, z: -160 }],
  [{ x: 160, y: 56, z: -120 }, { x: 112, y: 53, z: -62 }],
  [{ x: 112, y: 53, z: 62 }, { x: 160, y: 56, z: 120 }],
  [{ x: 120, y: 54, z: 160 }, { x: 62, y: 52, z: 112 }],
  [{ x: -62, y: 52, z: 112 }, { x: -120, y: 54, z: 160 }],
  [{ x: -160, y: 56, z: 120 }, { x: -112, y: 53, z: 62 }],
  [{ x: -112, y: 53, z: -62 }, { x: -160, y: 56, z: -120 }]
];

function makeCableCurve() {
  const points = [];
  CABLE_STATIONS.forEach((station, i) => {
    points.push(new THREE.Vector3(station.x, station.y, station.z));
    for (const bend of CABLE_BENDS[i]) points.push(new THREE.Vector3(bend.x, bend.y, bend.z));
  });
  return new THREE.CatmullRomCurve3(points, true, "centripetal", .5);
}

function sampleCableRoute(route, progress, curve) {
  const count = Math.max(1, route.length - 1), scaled = THREE.MathUtils.clamp(progress, 0, 1) * count;
  const segment = Math.min(Math.floor(scaled), count - 1), local = THREE.MathUtils.clamp(scaled - segment, 0, 1);
  const from = route[segment], to = route[segment + 1], stationCount = CABLE_STATIONS.length;
  const direction = (to - from + stationCount) % stationCount === 1 ? 1 : -1;
  const u = (((from * 3 + direction * 3 * local) / (stationCount * 3)) % 1 + 1) % 1;
  const point = curve.getPoint(u), tangent = curve.getTangent(u).multiplyScalar(direction);
  return { x: point.x, y: point.y, z: point.z, yaw: Math.atan2(tangent.x, tangent.z) };
}

function CableBeam({ a, b, radius = .22, color = "#62747a" }) {
  const start = new THREE.Vector3(a[0], a[1], a[2]), end = new THREE.Vector3(b[0], b[1], b[2]);
  const delta = end.clone().sub(start), length = delta.length(), mid = start.clone().add(end).multiplyScalar(.5);
  const rotation = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize());
  return h("mesh", { position: [mid.x, mid.y, mid.z], quaternion: rotation, castShadow: true, receiveShadow: true },
    h("cylinderGeometry", { args: [radius * .82, radius, length, 9] }),
    h("meshStandardMaterial", { color, metalness: .82, roughness: .3 })
  );
}

function CablePylon({ point, id }) {
  const top = point.y + 6.55, x = point.x, z = point.z;
  return h("group", { key: "route-pylon-" + id },
    h(CableBeam, { a: [x - 3.1, .2, z], b: [x - .72, top, z], radius: .3 }),
    h(CableBeam, { a: [x + 3.1, .2, z], b: [x + .72, top, z], radius: .3 }),
    h(CableBeam, { a: [x - 1.45, top - 2.3, z], b: [x + 1.45, top - 2.3, z], radius: .18, color: "#b79a66" }),
    h(CableBeam, { a: [x - 1.35, top - 4.8, z], b: [x + 1.35, top - 4.8, z], radius: .14 }),
    h("mesh", { position: [x, top, z], castShadow: true }, h("boxGeometry", { args: [4.3, .26, .55] }), h("meshStandardMaterial", { color: "#44545a", metalness: .84, roughness: .27 })),
    ...[-1.15, 0, 1.15].map((offset) => h("mesh", { key: "wheel-" + offset, position: [x + offset, top + .23, z], rotation: [Math.PI / 2, 0, 0] },
      h("torusGeometry", { args: [.48, .09, 9, 22] }),
      h("meshStandardMaterial", { color: "#c5a66c", metalness: .86, roughness: .24 })
    )),
    h("mesh", { position: [x, top - 1.0, z] }, h("boxGeometry", { args: [.18, 1.6, .18] }), h("meshStandardMaterial", { color: "#c5a66c", metalness: .78, roughness: .3 }))
  );
}

function CableCabin({ doorsRef = null }) {
  const wheels = useRef([]), doors = useRef([]);
  useFrame((_, dt) => {
    wheels.current.forEach((wheel) => { if (wheel) wheel.rotation.z += dt * 2.1; });
    const gap = doorsRef?.current?.doorsOpen ? .82 : .36;
    if (doors.current[0]) doors.current[0].position.x = THREE.MathUtils.damp(doors.current[0].position.x, -gap, 9, dt);
    if (doors.current[1]) doors.current[1].position.x = THREE.MathUtils.damp(doors.current[1].position.x, gap, 9, dt);
  });
  const glass = h("meshPhysicalMaterial", { color: "#a9d9df", transparent: true, opacity: .22, roughness: .1, metalness: .16, clearcoat: 1, clearcoatRoughness: .06, depthWrite: false });
  const gold = h("meshPhysicalMaterial", { color: "#d6b477", roughness: .22, metalness: .88, clearcoat: .6 });
  const dark = h("meshStandardMaterial", { color: "#263940", roughness: .3, metalness: .62 });
  return h(React.Fragment, null,
    // Suspension arm and animated sheave wheels above the cabin.
    h("mesh", { position: [0, 6.55, 0], castShadow: true }, h("boxGeometry", { args: [2.5, .3, .72] }), dark),
    h("mesh", { position: [0, 6.82, 0] }, h("cylinderGeometry", { args: [.28, .28, .26, 18] }), gold),
    ...[-.9, -.3, .3, .9].map((x, i) => h("group", { key: "sheave-" + i, position: [x, 6.52, 0], rotation: [Math.PI / 2, 0, 0], ref: (node) => { wheels.current[i] = node; } },
      h("mesh", null, h("torusGeometry", { args: [.38, .085, 9, 20] }), gold),
      h("mesh", null, h("cylinderGeometry", { args: [.12, .12, .17, 12] }), dark)
    )),
    ...[-.78, .78].map((x) => h("mesh", { key: "hanger-" + x, position: [x, 4.45, 0] }, h("boxGeometry", { args: [.13, 4.1, .13] }), dark)),
    h("mesh", { position: [0, .12, 0], castShadow: true }, h("boxGeometry", { args: [3.05, .28, 2.55] }), gold),
    h("mesh", { position: [0, .48, 0] }, h("boxGeometry", { args: [2.9, .5, 2.35] }), dark),
    // Rounded, translucent cabin shell makes the gondola read as a 3D capsule.
    h("mesh", { position: [0, 1.45, 0], scale: [1.46, 1.05, 1.22], castShadow: true }, h("sphereGeometry", { args: [1, 28, 20] }), glass),
    h("mesh", { position: [0, 2.32, 0], scale: [1.36, .2, 1.12] }, h("sphereGeometry", { args: [1, 20, 12] }), dark),
    // Gold corner frames, front windshield trim and roof detailing.
    ...[-1.28, 1.28].flatMap((x) => [-1.02, 1.02].map((z) => h("mesh", { key: "frame-" + x + "-" + z, position: [x, 1.42, z] }, h("cylinderGeometry", { args: [.055, .075, 2.08, 10] }), gold))),
    ...[-1.26, 1.26].map((x) => h("mesh", { key: "crossbar-" + x, position: [x, 1.44, 0] }, h("boxGeometry", { args: [.08, 2.0, 2.05] }), gold)),
    h("mesh", { position: [0, .83, 0] }, h("boxGeometry", { args: [2.45, .12, 1.8] }), h("meshStandardMaterial", { color: "#a9b4b0", roughness: .52, metalness: .25 })),
    // Two compact passenger benches and contrasting cushions.
    ...[-.62, .62].map((z) => h("group", { key: "seat-" + z, position: [0, 0, z] },
      h("mesh", { position: [0, 1.04, 0] }, h("boxGeometry", { args: [1.7, .16, .48] }), h("meshStandardMaterial", { color: "#344d55", roughness: .78 })),
      h("mesh", { position: [0, 1.35, -.18] }, h("boxGeometry", { args: [1.7, .48, .14] }), h("meshStandardMaterial", { color: "#344d55", roughness: .8 })),
      h("mesh", { position: [0, 1.15, .18] }, h("boxGeometry", { args: [1.5, .045, .025] }), gold)
    )),
    ...[-1, 1].map((x) => h("mesh", { key: "lamp-" + x, position: [x * 1.25, 1.03, 1.12] }, h("sphereGeometry", { args: [.12, 12, 10] }), h("meshBasicMaterial", { color: "#ffe4a8" }))),
    ...[-1, 1].map((side) => h("mesh", { key: "sliding-door-" + side, ref: (node) => { doors.current[side === -1 ? 0 : 1] = node; }, position: [side * .36, 1.45, 1.18] },
      h("boxGeometry", { args: [.72, 1.42, .065] }),
      h("meshPhysicalMaterial", { color: "#a9d9df", transparent: true, opacity: .5, roughness: .14, metalness: .22, clearcoat: 1, depthWrite: false })
    )),
    h("mesh", { position: [0, .58, 1.19] }, h("boxGeometry", { args: [.74, .1, .04] }), gold)
  );
}

function CableStationLadder({ station }) {
  const rungs = useRef(null);
  const ladderX = station.x - 5.2;
  const rungCount = Math.max(1, Math.ceil(station.y / .38));

  useEffect(() => {
    const mesh = rungs.current;
    if (!mesh) return;
    const dummy = new THREE.Object3D();
    for (let i = 0; i < rungCount; i++) {
      dummy.position.set(ladderX, station.y * (i + 1) / (rungCount + 1), station.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [ladderX, rungCount, station]);

  return h("group", null,
    ...[-.58, .58].map((dz) => h("mesh", {
      key: "ladder-rail-" + dz,
      position: [ladderX, (station.y + 1.15) / 2, station.z + dz],
      castShadow: true
    },
      h("boxGeometry", { args: [.16, station.y + 1.15, .16] }),
      h("meshStandardMaterial", { color: "#d0ae70", metalness: .78, roughness: .28 })
    )),
    h("instancedMesh", { ref: rungs, args: [undefined, undefined, rungCount], castShadow: true },
      h("boxGeometry", { args: [.17, .11, 1.22] }),
      h("meshStandardMaterial", { color: "#d8bd84", metalness: .72, roughness: .3 })
    ),
    h("mesh", { position: [ladderX, station.y + .18, station.z], castShadow: true },
      h("boxGeometry", { args: [.18, .12, 1.3] }),
      h("meshStandardMaterial", { color: "#f0d49b", metalness: .72, roughness: .28 })
    )
  );
}

function Cableway({ ride, curve }) {
  const autonomous = useRef([]), passengerCabin = useRef(null);
  const loop = [...CABLE_STATIONS.map((station) => station.id), CABLE_STATIONS[0].id];
  const cables = useMemo(() => {
    const result = [];
    for (const offset of [-.82, .82, 0]) {
      const pathPoints = curve.getSpacedPoints(420).map((point, index, points) => {
        const tangent = curve.getTangent(index / 420);
        const side = new THREE.Vector3(tangent.z, 0, -tangent.x).normalize();
        return point.clone().addScaledVector(side, offset).add(new THREE.Vector3(0, 6.65, 0));
      });
      const cableCurve = new THREE.CatmullRomCurve3(pathPoints, true, "centripetal", .5);
      result.push(new THREE.TubeGeometry(cableCurve, 520, offset === 0 ? .065 : .11, 8, true));
    }
    return result;
  }, [curve]);
  useEffect(() => () => cables.forEach((geometry) => geometry.dispose()), [cables]);

  useFrame(({ clock }, dt) => {
    for (let i = 0; i < 3; i++) {
      const node = autonomous.current[i];
      if (!node) continue;
      const progress = (clock.elapsedTime * .018 + i / 3) % 1, point = sampleCableRoute(loop, progress, curve);
      node.position.set(point.x, point.y, point.z); node.rotation.y = point.yaw;
    }
    const node = passengerCabin.current, current = ride.current;
    if (!node) return;
    if (current?.approaching && current.route?.length > 1) {
      current.progress = Math.min(1, (current.progress ?? .91) + dt * .04);
      const point = sampleCableRoute(current.route, current.progress, curve);
      node.visible = true;
      node.position.set(point.x, point.y, point.z); node.rotation.y = point.yaw;
      if (current.progress >= 1) { current.approaching = false; current.docked = true; current.doorsOpen = true; }
    } else if (current?.active && current.route?.length > 1) {
      const point = sampleCableRoute(current.route, current.progress, curve);
      node.visible = true;
      node.position.set(point.x, point.y, point.z); node.rotation.y = point.yaw;
    } else if (current?.docked && Number.isInteger(current.station)) {
      const station = CABLE_STATIONS[current.station];
      const previous = (current.station + CABLE_STATIONS.length - 1) % CABLE_STATIONS.length;
      const point = sampleCableRoute([previous, current.station], 1, curve);
      node.visible = true;
      node.position.set(station.x, station.y, station.z); node.rotation.y = point.yaw;
    } else node.visible = false;
  });

  const stationVisuals = CABLE_STATIONS.map((station) => {
    const support = [];
    for (const dx of [-3.45, 3.45]) for (const dz of [-3.0, 3.0]) {
      support.push(h("mesh", { key: "leg-" + dx + "-" + dz, position: [station.x + dx, station.y / 2, station.z + dz], castShadow: true },
        h("boxGeometry", { args: [.38, station.y, .38] }),
        h("meshStandardMaterial", { color: "#526168", metalness: .82, roughness: .34 })
      ));
    }
    const mast = [];
    for (const dx of [-.78, .78]) for (const dz of [-.78, .78]) {
      mast.push(h("mesh", { key: "mast-" + dx + "-" + dz, position: [station.x + dx, station.y + 3.35, station.z + dz] },
        h("boxGeometry", { args: [.2, 6.7, .2] }),
        h("meshStandardMaterial", { color: "#596a70", metalness: .86, roughness: .28 })
      ));
    }
    const ladder = h(CableStationLadder, { station });
    const top = station.y + 6.65;
    const stationPulleys = [-1.15, 0, 1.15].map((offset) =>
      h("mesh", { key: "station-pulley-" + offset, position: [station.x + offset, top, station.z], rotation: [Math.PI / 2, 0, 0] },
        h("torusGeometry", { args: [.48, .09, 9, 22] }),
        h("meshStandardMaterial", { color: "#c5a66c", metalness: .86, roughness: .24 })
      )
    );
    return h("group", { key: station.id },
      ...support, ...mast, ...stationPulleys,
      h("mesh", { position: [station.x, station.y + 6.55, station.z] }, h("boxGeometry", { args: [2.5, .2, .2] }), h("meshStandardMaterial", { color: "#596a70", metalness: .86, roughness: .28 })),
      h("mesh", { position: [station.x, station.y + 6.55, station.z] }, h("boxGeometry", { args: [.2, .2, 2.5] }), h("meshStandardMaterial", { color: "#596a70", metalness: .86, roughness: .28 })),
      h("mesh", { position: [station.x, station.y + .035, station.z] }, h("boxGeometry", { args: [13.8, .06, 8.4] }), h("meshStandardMaterial", { color: "#4b5a5e", metalness: .78, roughness: .3 })),
      ladder
    );
  });

  const pylonPoints = CABLE_BENDS.flat();
  return h(React.Fragment, null,
    cables.map((geometry, i) => h("mesh", { key: "cable-" + i, geometry, castShadow: false }, h("meshStandardMaterial", { color: i === 2 ? "#8c999a" : "#343f43", metalness: .9, roughness: .23 }))),
    ...pylonPoints.map((point, i) => h(CablePylon, { key: "bend-pylon-" + i, point, id: i })),
    ...stationVisuals,
    ...[0, 1, 2].map((i) => h("group", { key: "gondola-" + i, ref: (node) => { autonomous.current[i] = node; } }, h(CableCabin))),
    h("group", { ref: passengerCabin, visible: false }, h(CableCabin, { doorsRef: ride }))
  );
}

function Boxes({ world, kind }) {
  const ref = useRef(null);
  const list = useMemo(() => world.boxes.filter((b) => b.kind === kind), [world, kind]);
  const surfaceTexture = useMemo(() => {
    if (kind !== "solid") return null;
    const size = 96, canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const context = canvas.getContext("2d");
    if (!context) return null;
    const image = context.createImageData(size, size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const index = (y * size + x) * 4;
      let hash = (Math.imul(x + 9, 1597334677) ^ Math.imul(y + 3, 3812015801)) >>> 0;
      hash = Math.imul(hash ^ (hash >>> 15), 2246822519) >>> 0;
      const grain = 188 + (hash & 63);
      image.data[index] = grain; image.data[index + 1] = grain; image.data[index + 2] = grain; image.data[index + 3] = 255;
    }
    context.putImageData(image, 0, 0);
    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(2, 2);
    texture.colorSpace = THREE.NoColorSpace;
    texture.anisotropy = 4;
    texture.needsUpdate = true;
    return texture;
  }, [kind]);
  useEffect(() => () => surfaceTexture?.dispose(), [surfaceTexture]);
  useEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const obj = new THREE.Object3D(), color = new THREE.Color();
    list.forEach((box, i) => {
      obj.position.set((box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2, (box.z0 + box.z1) / 2);
      obj.scale.set(box.x1 - box.x0, box.y1 - box.y0, box.z1 - box.z0);
      obj.updateMatrix(); mesh.setMatrixAt(i, obj.matrix); mesh.setColorAt(i, color.set(box.color));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [list]);
  const material = kind === "solid"
    ? h("meshStandardMaterial", { roughness: .84, metalness: .025, roughnessMap: surfaceTexture, bumpMap: surfaceTexture, bumpScale: .016 })
    : kind === "glass"
      ? h("meshPhysicalMaterial", { transparent: true, opacity: .32, roughness: .05, metalness: .3, envMapIntensity: 1.5, depthWrite: false })
      : kind === "roadMarking"
        ? h("meshStandardMaterial", { roughness: .94, metalness: 0, side: THREE.DoubleSide })
        : kind === "tactile"
          ? h("meshStandardMaterial", { roughness: .9, metalness: 0, side: THREE.DoubleSide })
          : h("meshBasicMaterial", { toneMapped: false });
  return h("instancedMesh", { ref, args: [undefined, undefined, list.length], castShadow: kind === "solid", receiveShadow: kind === "solid" }, h("boxGeometry"), material);
}


function PedestrianCrossingModels({ world }) {
  const postMaterial = useMemo(() => new THREE.MeshStandardMaterial({ color: "#465158", metalness: .58, roughness: .44 }), []);
  const signMaterial = useMemo(() => new THREE.MeshStandardMaterial({ color: "#176b9a", metalness: .12, roughness: .5 }), []);
  const figureMaterial = useMemo(() => new THREE.MeshStandardMaterial({ color: "#f5f2e8", roughness: .84 }), []);
  useEffect(() => () => {
    postMaterial.dispose(); signMaterial.dispose(); figureMaterial.dispose();
  }, [postMaterial, signMaterial, figureMaterial]);
  const crossings = (world.crosswalks || []).filter((crossing) => crossing.signal);
  return h(React.Fragment, null, crossings.map((crossing) => {
    const x = crossing.axis === "x" ? crossing.x - 4.08 : crossing.x + 2.15;
    const z = crossing.axis === "x" ? crossing.z + 2.15 : crossing.z - 4.08;
    const yaw = crossing.axis === "x" ? Math.PI / 2 : 0;
    return h("group", { key: "crossing-sign-" + crossing.id, position: [x, 0, z], rotation: [0, yaw, 0] },
      h("mesh", { position: [0, 1.08, 0], castShadow: true }, h("cylinderGeometry", { args: [.045, .065, 2.16, 10] }), h("primitive", { object: postMaterial, attach: "material" })),
      h("mesh", { position: [0, 2.02, 0], castShadow: true }, h("boxGeometry", { args: [.48, .66, .16] }), h("primitive", { object: signMaterial, attach: "material" })),
      h("mesh", { position: [0, 2.22, .094] }, h("sphereGeometry", { args: [.061, 12, 10] }), h("primitive", { object: figureMaterial, attach: "material" })),
      h("mesh", { position: [0, 2.04, .094] }, h("cylinderGeometry", { args: [.033, .039, .16, 8] }), h("primitive", { object: figureMaterial, attach: "material" })),
      ...[-1, 1].map((side) => h("mesh", { key: "arm-" + side, position: [side * .075, 2.06, .094], rotation: [0, 0, side * -.34] }, h("cylinderGeometry", { args: [.014, .014, .15, 7] }), h("primitive", { object: figureMaterial, attach: "material" }))),
      ...[-1, 1].map((side) => h("mesh", { key: "leg-" + side, position: [side * .035, 1.88, .094], rotation: [0, 0, side * .24] }, h("cylinderGeometry", { args: [.016, .016, .17, 7] }), h("primitive", { object: figureMaterial, attach: "material" })))
    );
  }));
}

function TrafficSignal({ crossing }) {
  const lights = useMemo(() => [
    new THREE.MeshStandardMaterial({ color: "#9b302d", emissive: "#f04438", emissiveIntensity: .08, roughness: .3 }),
    new THREE.MeshStandardMaterial({ color: "#9b762f", emissive: "#ffc247", emissiveIntensity: .08, roughness: .3 }),
    new THREE.MeshStandardMaterial({ color: "#327448", emissive: "#45d477", emissiveIntensity: .08, roughness: .3 })
  ], []);
  useEffect(() => () => lights.forEach((material) => material.dispose()), [lights]);
  useFrame(({ clock }) => {
    const phase = clock.elapsedTime % 36;
    const active = crossing.axis === "x"
      ? (phase < 14 ? 2 : phase < 17 ? 1 : 0)
      : (phase < 17 ? 0 : phase < 31 ? 2 : phase < 34 ? 1 : 0);
    lights.forEach((material, index) => {
      material.emissiveIntensity = index === active ? 2.25 : .06;
      material.color.set(index === active ? ["#f04438", "#ffc247", "#45d477"][index] : ["#54201e", "#57421c", "#1c492b"][index]);
    });
  });
  const x = crossing.axis === "x" ? crossing.x + 4.22 : crossing.x + 2.18;
  const z = crossing.axis === "x" ? crossing.z + 2.18 : crossing.z + 4.22;
  const yaw = crossing.axis === "x" ? 0 : Math.PI / 2;
  return h("group", { position: [x, 0, z], rotation: [0, yaw, 0] },
    h("mesh", { position: [0, 1.7, 0], castShadow: true }, h("cylinderGeometry", { args: [.065, .09, 3.4, 10] }), h("meshStandardMaterial", { color: "#45545a", metalness: .62, roughness: .38 })),
    h("mesh", { position: [0, 3.4, 0], castShadow: true }, h("boxGeometry", { args: [.55, 1.12, .38] }), h("meshStandardMaterial", { color: "#252d31", metalness: .32, roughness: .48 })),
    ...lights.map((material, index) => h("mesh", { key: "signal-lamp-" + index, position: [0, 3.78 - index * .36, .205], material }, h("sphereGeometry", { args: [.135, 14, 12] }))),
    h("mesh", { position: [0, 2.88, 0], castShadow: true }, h("boxGeometry", { args: [.82, .1, .62] }), h("meshStandardMaterial", { color: "#3b474b", metalness: .55, roughness: .42 }))
  );
}

function TrafficSignals({ world }) {
  const signals = world.trafficSignals || (world.crosswalks || []).filter((crossing) => crossing.signal);
  return h(React.Fragment, null, signals.map((crossing) => h(TrafficSignal, { key: "traffic-signal-" + crossing.id, crossing })));
}

function UnderwaterAtmosphere({enabled,fogColor,fogNear,fogFar}){
 const {scene}=useThree();
 const blue=useMemo(()=>new THREE.Color("#0b6482"),[]);
 const normal=useMemo(()=>new THREE.Color(),[]);
 useFrame((_,dt)=>{
  if(!scene.fog)return;
  normal.set(fogColor);
  scene.fog.color.lerp(enabled?blue:normal,1-Math.exp(-dt*3));
  scene.fog.near=THREE.MathUtils.damp(scene.fog.near,enabled?4.5:fogNear,3,dt);
  scene.fog.far=THREE.MathUtils.damp(scene.fog.far,enabled?82:fogFar,3,dt);
 });
 return null;
}

function drawRoadSurfaceWear(ctx, to, pixelScale) {
  let seed = 0x5a31cd17;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  ctx.save();
  for (let axis = 0; axis < 2; axis++) for (let route = 0; route <= GRID; route++) {
    const center = -CITY_HALF + route * BLOCK;
    for (let segment = 0; segment < 17; segment++) {
      const along = -CITY_HALF + 10 + segment * 23.1 + random() * 2.2;
      const offset = (random() > .5 ? 1 : -1) * (1.05 + random() * 1.95);
      const x = axis ? along : center + offset;
      const z = axis ? center + offset : along;
      if (Math.hypot(x, z) > mainlandCoastRadius(Math.atan2(z, x)) - 8) continue;
      const px = to(x), pz = to(z);
      if (segment % 3 === 0) {
        ctx.fillStyle = "rgba(24,30,34,.19)";
        ctx.beginPath();
        ctx.ellipse(px, pz, (.42 + random() * .34) * pixelScale, (.2 + random() * .14) * pixelScale, random() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "rgba(149,151,143,.14)";
        ctx.lineWidth = .7;
        ctx.beginPath();
        ctx.ellipse(px, pz, .48 * pixelScale, .25 * pixelScale, .3, 0, Math.PI * 2);
        ctx.stroke();
      } else if (segment % 5 === 0) {
        ctx.fillStyle = "rgba(66,72,75,.25)";
        ctx.fillRect(px - .7 * pixelScale, pz - .34 * pixelScale, 1.4 * pixelScale, .68 * pixelScale);
      }
      if (segment % 2 === 0) {
        ctx.strokeStyle = "rgba(23,27,29,.23)";
        ctx.lineWidth = .6 + random() * .35;
        ctx.beginPath();
        ctx.moveTo(px, pz);
        ctx.lineTo(px + (random() - .5) * .7 * pixelScale, pz + (random() - .5) * 1.1 * pixelScale);
        ctx.lineTo(px + (random() - .5) * 1.1 * pixelScale, pz + (random() - .5) * 1.6 * pixelScale);
        ctx.stroke();
      }
      for (let grit = 0; grit < 4; grit++) {
        const dx = (random() - .5) * 2.6, dz = (random() - .5) * 3.1;
        ctx.fillStyle = random() < .7 ? "rgba(174,174,160,.11)" : "rgba(24,28,32,.17)";
        ctx.fillRect(px + dx * pixelScale, pz + dz * pixelScale, .16 * pixelScale, .1 * pixelScale);
      }
    }
  }
  ctx.restore();
}

function RollingHills({ hills = [] }) {
  const geometries = useMemo(() => hills.map((hill) => {
    const rings = 14, segments = 48, positions = [], colors = [], indices = [];
    const color = new THREE.Color();
    for (let ring = 0; ring <= rings; ring++) {
      const radiusRatio = ring / rings;
      for (let segment = 0; segment <= segments; segment++) {
        const angle = (segment / segments) * Math.PI * 2;
        const x = Math.cos(angle) * hill.radius * radiusRatio;
        const z = Math.sin(angle) * hill.radius * radiusRatio;
        const height = hillHeightAt(hill, hill.x + x, hill.z + z);
        positions.push(x, height, z);
        const moisture = Math.max(0, Math.min(1, height / Math.max(.1, hill.height)));
        color.setHSL(.255 + moisture * .035, .34 + moisture * .11, .34 + moisture * .07);
        colors.push(color.r, color.g, color.b);
      }
    }
    for (let ring = 0; ring < rings; ring++) for (let segment = 0; segment < segments; segment++) {
      const a = ring * (segments + 1) + segment;
      const b = (ring + 1) * (segments + 1) + segment;
      indices.push(a, a + 1, b, b, a + 1, b + 1);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    return { id: hill.id, x: hill.x, z: hill.z, geometry };
  }), [hills]);
  useEffect(() => () => geometries.forEach((item) => item.geometry.dispose()), [geometries]);
  const material = useMemo(() => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .96 }), []);
  useEffect(() => () => material.dispose(), [material]);
  return h(React.Fragment, null, ...geometries.map((item) => h("mesh", {
    key: item.id, geometry: item.geometry, material, position: [item.x, .012, item.z],
    receiveShadow: true, castShadow: true
  })));
}

function Ground({ wet, buildings, busRoutes = [], curvedRoads = [], alleyways = [], publicSpaces = [] }) {
  const data = useMemo(() => {
    const size = 1536;
    const surfaceCanvas = document.createElement("canvas");
    surfaceCanvas.width = surfaceCanvas.height = 512;
    const surfaceContext = surfaceCanvas.getContext("2d");
    if (surfaceContext) {
      const pixels = surfaceContext.createImageData(512, 512);
      for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) {
        const index = (y * 512 + x) * 4;
        let hash = (Math.imul(x + 31, 1597334677) ^ Math.imul(y + 17, 3812015801)) >>> 0;
        hash = Math.imul(hash ^ (hash >>> 15), 2246822519) >>> 0;
        const grain = 112 + (hash & 127);
        pixels.data[index] = grain; pixels.data[index + 1] = grain; pixels.data[index + 2] = grain; pixels.data[index + 3] = 255;
      }
      surfaceContext.putImageData(pixels, 0, 0);
      surfaceContext.strokeStyle = "rgba(60,60,60,.26)";
      surfaceContext.lineWidth = 1.2;
      for (let i = 0; i < 18; i++) {
        const x = (i * 83) % 512, y = (i * 137) % 512;
        surfaceContext.beginPath(); surfaceContext.moveTo(x, y); surfaceContext.lineTo(x + 5 + (i % 9), y + 2 + (i % 5)); surfaceContext.stroke();
      }
    }
    const surfaceTexture = new THREE.CanvasTexture(surfaceCanvas);
    surfaceTexture.wrapS = surfaceTexture.wrapT = THREE.RepeatWrapping;
    surfaceTexture.repeat.set(54, 54);
    surfaceTexture.colorSpace = THREE.NoColorSpace;
    surfaceTexture.anisotropy = 4;
    surfaceTexture.needsUpdate = true;
    const canvas = document.createElement("canvas"); canvas.width = canvas.height = size;
    const ctx = canvas.getContext("2d"), total = GRID * BLOCK + 120, p = size / total, to = (v) => (v + total / 2) * p;
    const traceCoast = (offset = 0) => {
      ctx.beginPath();
      for (let step = 0; step <= 192; step++) {
        const angle = step / 192 * Math.PI * 2;
        const radius = mainlandCoastRadius(angle) + offset;
        const x = Math.cos(angle) * radius, z = Math.sin(angle) * radius;
        if (step === 0) ctx.moveTo(to(x), to(z)); else ctx.lineTo(to(x), to(z));
      }
      ctx.closePath();
    };
    // The beach now follows a rounded, gently uneven shoreline instead of a square border.
    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = "#c7b58d"; traceCoast(8); ctx.fill();
    ctx.fillStyle = "#f0dfb4"; traceCoast(0); ctx.fill();
    ctx.fillStyle = "#738590"; traceCoast(-9); ctx.fill();
    ctx.save(); traceCoast(-9); ctx.clip();
    for (let i = 0; i < GRID; i++) for (let k = 0; k < GRID; k++) {
      const x = -CITY_HALF + i * BLOCK + 4, z = -CITY_HALF + k * BLOCK + 4;
      const parkLot = (i === 1 && k === 1) || (i === GRID - 2 && k === GRID - 2) || (i === 2 && k === 9);
      const recreationLot = (i === 8 && k === 2) || (i === 7 && k === 8);
      const residentialLot = (i === 0 || i === GRID - 1 || k === 0 || k === GRID - 1) && (i + k) % 2 === 0;
      const civicLot = (i === 4 && k === 3) || (i === 7 && k === 6);
      const heritageLot = i >= 2 && i <= 4 && k >= 5 && k <= 8;
      const gardenQuarterLot = i >= 7 && i <= 9 && k >= 3 && k <= 5;
      const creativeLot = i >= 2 && i <= 4 && k >= 2 && k <= 4;
      const innovationLot = i >= 5 && i <= 8 && k >= 7 && k <= 9;
      const coreLot = Math.abs(i - Math.floor(GRID / 2)) + Math.abs(k - Math.floor(GRID / 2)) <= 3;
      const lotColor = parkLot ? "#a5cf8c" : recreationLot ? "#a0cb8b" : residentialLot ? "#c3cdae" : innovationLot ? "#b5d0d8" : gardenQuarterLot ? "#b5d3a6" : heritageLot ? "#e9cfb3" : creativeLot ? "#d8c9e7" : civicLot ? "#ded8c3" : coreLot ? "#c8d7d2" : ((i + k) % 2 ? "#d9ddce" : "#e4decf");
      ctx.fillStyle = lotColor;
      ctx.fillRect(to(x), to(z), (BLOCK - 8) * p, (BLOCK - 8) * p);
      ctx.strokeStyle = parkLot || recreationLot ? "#91a37a" : "#a49f91";
      ctx.lineWidth = .8;
      if (parkLot || recreationLot || civicLot || gardenQuarterLot) {
        ctx.save();
        const left = x + 1.1, top = z + 1.1, right = x + BLOCK - 9.1, bottom = z + BLOCK - 9.1;
        ctx.beginPath();
        ctx.moveTo(to(left + 2.4), to(top + 5.4));
        ctx.bezierCurveTo(to(left + 8.2), to(top + .2), to(right - 3.4), to(top + 1.1), to(right - .5), to(top + 7.1));
        ctx.bezierCurveTo(to(right + 1.3), to(top + 14.4), to(right - 1.2), to(bottom - 4.2), to(right - 7.4), to(bottom - .6));
        ctx.bezierCurveTo(to(right - 14.8), to(bottom + 1.4), to(left + 8.0), to(bottom - .1), to(left + 2.4), to(bottom - 6.1));
        ctx.bezierCurveTo(to(left - .7), to(bottom - 12.6), to(left - 1.1), to(top + 12.0), to(left + 2.4), to(top + 5.4));
        ctx.closePath();
        ctx.fillStyle = parkLot ? "#86b874" : recreationLot ? "#83b77b" : gardenQuarterLot ? "#8fbd7c" : "#a8bd8d";
        ctx.fill();
        ctx.strokeStyle = parkLot || recreationLot ? "#90a37a" : "#b0a88f";
        ctx.lineWidth = Math.max(.8, p * .22);
        ctx.stroke();

        const beds = parkLot
          ? [[7.2, 7.8, 4.8, 2.5], [23.5, 8.2, 5.1, 2.4], [8.8, 26.0, 5.8, 2.7], [25.2, 25.0, 4.3, 2.2]]
          : recreationLot
            ? [[6.5, 8.2, 4.8, 2.6], [25.3, 8.8, 4.2, 2.4], [7.5, 26.2, 5.0, 2.5], [25.2, 25.0, 4.6, 2.4]]
            : gardenQuarterLot
              ? [[5.4, 8.2, 5.1, 2.6], [23.0, 8.6, 4.8, 2.5], [7.0, 24.5, 5.4, 2.4], [24.5, 24.0, 4.2, 2.2]]
              : [[6.2, 7.0, 4.8, 2.2], [25.0, 8.5, 4.5, 2.3], [7.4, 26.0, 4.4, 2.4], [25.0, 25.2, 4.9, 2.1]];
        for (const [dx, dz, rx, rz] of beds) {
          ctx.beginPath();
          ctx.ellipse(to(x + dx), to(z + dz), rx * p, rz * p, .12, 0, Math.PI * 2);
          ctx.fillStyle = parkLot ? "#82966a" : recreationLot ? "#879c70" : "#a5a987";
          ctx.fill();
        }

        ctx.strokeStyle = "#d7cbb0";
        ctx.lineWidth = Math.max(2.4, p * 1.25);
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.beginPath();
        if (parkLot) {
          ctx.moveTo(to(x + 5), to(z + 25));
          ctx.bezierCurveTo(to(x + 10), to(z + 14), to(x + 17), to(z + 26), to(x + 23), to(z + 17));
          ctx.bezierCurveTo(to(x + 27), to(z + 12), to(x + 23), to(z + 8), to(x + 30), to(z + 6));
          ctx.bezierCurveTo(to(x + 26), to(z + 13), to(x + 32), to(z + 21), to(x + 25), to(z + 29));
        } else if (recreationLot) {
          ctx.moveTo(to(x + 5), to(z + 8));
          ctx.bezierCurveTo(to(x + 13), to(z + 15), to(x + 7), to(z + 23), to(x + 17), to(z + 28));
          ctx.bezierCurveTo(to(x + 24), to(z + 31), to(x + 27), to(z + 21), to(x + 23), to(z + 17));
        } else if (gardenQuarterLot) {
          ctx.moveTo(to(x + 3), to(z + 20));
          ctx.bezierCurveTo(to(x + 9), to(z + 10), to(x + 19), to(z + 12), to(x + 23), to(z + 4));
          ctx.bezierCurveTo(to(x + 28), to(z + 12), to(x + 20), to(z + 22), to(x + 29), to(z + 29));
        } else {
          ctx.moveTo(to(x + 4), to(z + 18));
          ctx.bezierCurveTo(to(x + 10), to(z + 5), to(x + 25), to(z + 5), to(x + 29), to(z + 15));
          ctx.bezierCurveTo(to(x + 33), to(z + 25), to(x + 20), to(z + 31), to(x + 12), to(z + 25));
        }
        ctx.stroke();
        ctx.restore();
      } else if (innovationLot) {
        ctx.fillStyle = "#9aa9ab";
        ctx.fillRect(to(x), to(z), (BLOCK - 8) * p, (BLOCK - 8) * p);
        ctx.strokeStyle = "#697e83";
        ctx.lineWidth = Math.max(.7, p * .22);
        for (let stripe = 0; stripe < 6; stripe++) {
          const xx = x + 2.0 + stripe * 4.3;
          ctx.beginPath(); ctx.moveTo(to(xx), to(z + 1.1)); ctx.lineTo(to(xx), to(z + BLOCK - 9.1)); ctx.stroke();
        }
        ctx.strokeStyle = "#64aeb8";
        ctx.lineWidth = Math.max(1.2, p * .4);
        ctx.beginPath(); ctx.moveTo(to(x + 3), to(z + 4)); ctx.lineTo(to(x + 10), to(z + 4)); ctx.lineTo(to(x + 10), to(z + 10)); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(to(x + BLOCK - 14), to(z + BLOCK - 13)); ctx.lineTo(to(x + BLOCK - 7), to(z + BLOCK - 13)); ctx.lineTo(to(x + BLOCK - 7), to(z + BLOCK - 7)); ctx.stroke();
        ctx.strokeStyle = "#d0d9d4"; ctx.lineWidth = Math.max(1, 1.2 * p);
        ctx.strokeRect(to(x + .45), to(z + .45), (BLOCK - 8 - .9) * p, (BLOCK - 8 - .9) * p);
      } else if (heritageLot) {
        ctx.strokeStyle = "#9d8974";
        ctx.lineWidth = Math.max(.8, .42 * p);
        const brickW = 3.25, brickH = 1.55;
        for (let row = 0; row < 18; row++) {
          const zz = z + row * brickH;
          ctx.beginPath();
          ctx.moveTo(to(x), to(zz)); ctx.lineTo(to(x + BLOCK - 8), to(zz));
          ctx.stroke();
          const offset = row % 2 ? brickW / 2 : 0;
          for (let col = -1; col < 9; col++) {
            const xx = x + col * brickW + offset;
            ctx.beginPath(); ctx.moveTo(to(xx), to(zz)); ctx.lineTo(to(xx), to(zz + brickH)); ctx.stroke();
          }
        }
        ctx.strokeStyle = "#d5c1a6"; ctx.lineWidth = Math.max(1, 1.35 * p);
        ctx.strokeRect(to(x + .45), to(z + .45), (BLOCK - 8 - .9) * p, (BLOCK - 8 - .9) * p);
      } else {
        const tileSize = 2.05 + ((i * 3 + k * 5) % 3) * .45;
        for (let t = 0; t < BLOCK - 8; t += tileSize) {
          ctx.beginPath(); ctx.moveTo(to(x + t), to(z)); ctx.lineTo(to(x + t), to(z + BLOCK - 8)); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(to(x), to(z + t)); ctx.lineTo(to(x + BLOCK - 8), to(z + t)); ctx.stroke();
        }
        ctx.strokeStyle = "#d0bd91"; ctx.lineWidth = Math.max(1, 1.35 * p);
        ctx.strokeRect(to(x + .45), to(z + .45), (BLOCK - 8 - .9) * p, (BLOCK - 8 - .9) * p);
      }
      if (residentialLot) {
        ctx.fillStyle = "#9cbc82";
        ctx.fillRect(to(x + 1.1), to(z + 2.4), 5.2 * p, 3.4 * p);
        ctx.fillRect(to(x + BLOCK - 14), to(z + BLOCK - 13), 5.5 * p, 3.6 * p);
      }
    }
    for (const plaza of publicSpaces) {
      const px = to(plaza.x), pz = to(plaza.z), rx = plaza.radiusX * p, rz = plaza.radiusZ * p;
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(px, pz, rx, rz, -.12, 0, Math.PI * 2);
      ctx.fillStyle = plaza.style === "garden" ? "#9aa98b" : plaza.style === "transit" ? "#a3aaa7" : "#b7a58c";
      ctx.fill();
      ctx.strokeStyle = plaza.style === "garden" ? "#d5c8a6" : plaza.style === "transit" ? "#d8e1dc" : "#8c775f";
      ctx.lineWidth = Math.max(1.4, p * .34);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(px, pz, rx * .82, rz * .78, -.12, 0, Math.PI * 2);
      ctx.strokeStyle = plaza.style === "garden" ? "#d7d0b4" : "#d6c5a8";
      ctx.lineWidth = Math.max(1.5, p * .42);
      ctx.setLineDash([p * 1.8, p * .9]);
      ctx.stroke();
      ctx.setLineDash([]);
      if (plaza.style === "heritage") {
        ctx.strokeStyle = "#a48e74";
        ctx.lineWidth = Math.max(.7, p * .2);
        for (let spoke = 0; spoke < 12; spoke++) {
          const angle = spoke / 12 * Math.PI * 2;
          ctx.beginPath();
          ctx.moveTo(px + Math.cos(angle) * rx * .42, pz + Math.sin(angle) * rz * .42);
          ctx.lineTo(px + Math.cos(angle) * rx * .74, pz + Math.sin(angle) * rz * .7);
          ctx.stroke();
        }
      } else if (plaza.style === "transit") {
        ctx.strokeStyle = "#e5dfcf";
        ctx.lineWidth = Math.max(2, p * .72);
        ctx.lineCap = "round";
        for (const offset of [-.24, .24]) {
          ctx.beginPath();
          ctx.moveTo(to(plaza.x - 11.5), to(plaza.z + offset * 4));
          ctx.lineTo(to(plaza.x - 4.4), to(plaza.z + offset * 4));
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(px, pz, Math.min(rx, rz) * .22, 0, Math.PI * 2);
        ctx.strokeStyle = "#d2ba85";
        ctx.lineWidth = Math.max(1.5, p * .42);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.moveTo(to(plaza.x - 7.5), to(plaza.z + 6.8));
        ctx.bezierCurveTo(to(plaza.x - 3), to(plaza.z + 1.5), to(plaza.x + 4), to(plaza.z + 7), to(plaza.x + 8.0), to(plaza.z + 2.8));
        ctx.strokeStyle = "#e3d6b8";
        ctx.lineWidth = Math.max(2.2, p * 1.0);
        ctx.lineCap = "round";
        ctx.stroke();
      }
      ctx.restore();
    }
    ctx.fillStyle = "#f2e9c9";
    for (let i = 0; i <= GRID; i++) {
      const r = -CITY_HALF + i * BLOCK;
      for (let t = -CITY_HALF; t < CITY_HALF; t += 4) { ctx.fillRect(to(r) - 2, to(t), 4, 2 * p); ctx.fillRect(to(t), to(r) - 2, 2 * p, 4); }
    }
    ctx.save();
    ctx.lineCap = "butt";
    ctx.strokeStyle = "#ffe27a";
    ctx.lineWidth = Math.max(2.6, p * .48);
    ctx.setLineDash([p * 2.65, p * 1.45]);
    for (let i = 0; i <= GRID; i++) {
      const road = -CITY_HALF + i * BLOCK;
      for (const offset of [-.13, .13]) {
        ctx.beginPath(); ctx.moveTo(to(road + offset), to(-CITY_HALF + 1)); ctx.lineTo(to(road + offset), to(CITY_HALF - 1)); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(to(-CITY_HALF + 1), to(road + offset)); ctx.lineTo(to(CITY_HALF - 1), to(road + offset)); ctx.stroke();
      }
      ctx.strokeStyle = "#fbfbf5";
      ctx.lineWidth = Math.max(2.1, p * .34);
      ctx.setLineDash([]);
      for (const edge of [-3.72, 3.72]) {
        ctx.beginPath(); ctx.moveTo(to(road + edge), to(-CITY_HALF)); ctx.lineTo(to(road + edge), to(CITY_HALF)); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(to(-CITY_HALF), to(road + edge)); ctx.lineTo(to(CITY_HALF), to(road + edge)); ctx.stroke();
      }
      ctx.strokeStyle = "#ffe27a";
      ctx.lineWidth = Math.max(2.6, p * .48);
      ctx.setLineDash([p * 2.65, p * 1.45]);
    }
    // Replace the straight lane paint on the selected blocks with gently curved markings.
    // The wide asphalt stroke clears the old straight stripes without changing the road footprint.
    for (const road of curvedRoads) {
      const points = road.path || [];
      if (points.length < 2) continue;
      const strokeOffsetPath = (offset) => {
        ctx.beginPath();
        points.forEach((point, index) => {
          const x = to(point.x), z = to(point.z + offset);
          if (index === 0) ctx.moveTo(x, z); else ctx.lineTo(x, z);
        });
      };
      ctx.save();
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = "#738590";
      ctx.lineWidth = Math.max(8.2, p * 7.65);
      strokeOffsetPath(0);
      ctx.stroke();

      ctx.strokeStyle = "#fbfbf5";
      ctx.lineWidth = Math.max(2.1, p * .34);
      ctx.setLineDash([]);
      for (const edge of [-3.72, 3.72]) {
        strokeOffsetPath(edge);
        ctx.stroke();
      }

      ctx.strokeStyle = "#ffe27a";
      ctx.lineWidth = Math.max(2.6, p * .48);
      ctx.setLineDash([p * 2.65, p * 1.45]);
      for (const offset of [-.13, .13]) {
        strokeOffsetPath(offset);
        ctx.stroke();
      }
      ctx.restore();
    }
    for (const alley of alleyways) {
      const points = alley.points || [];
      if (points.length < 2) continue;
      const trace = () => {
        ctx.beginPath();
        points.forEach((point, index) => {
          if (index === 0) ctx.moveTo(to(point.x), to(point.z));
          else ctx.lineTo(to(point.x), to(point.z));
        });
      };
      ctx.save();
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = "#8d8475";
      ctx.lineWidth = Math.max(4, p * (alley.width || 1.8) * 1.18);
      trace(); ctx.stroke();
      ctx.strokeStyle = alley.district === "garden" ? "#d4c9a8" : alley.district === "heritage" ? "#c9b28f" : "#bcb5a5";
      ctx.lineWidth = Math.max(3, p * (alley.width || 1.8) * .88);
      trace(); ctx.stroke();
      ctx.strokeStyle = "rgba(91,82,69,.46)";
      ctx.lineWidth = Math.max(.8, p * .12);
      ctx.setLineDash([p * .7, p * .65]);
      trace(); ctx.stroke();
      ctx.restore();
    }
    // The central boulevard's planted median is painted into the ground texture too.
    const boulevardX = -CITY_HALF + Math.floor(GRID / 2) * BLOCK;
    ctx.fillStyle = "#91b878";
    for (let segment = 0; segment < GRID; segment++) {
      const middleZ = -CITY_HALF + segment * BLOCK + BLOCK / 2;
      ctx.fillRect(to(boulevardX - .68), to(middleZ - 5.25), 1.36 * p, 10.5 * p);
    }
    if (busRoutes.length) {
      ctx.save();
      ctx.strokeStyle = "#3c91ad";
      ctx.lineWidth = Math.max(2.2, p * .62);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.setLineDash([p * 4.8, p * 3.1]);
      for (const route of busRoutes) {
        const routePoints = route.path || [];
        if (routePoints.length < 2) continue;
        ctx.beginPath();
        ctx.moveTo(to(routePoints[0].x), to(routePoints[0].z));
        for (let index = 1; index < routePoints.length; index++) ctx.lineTo(to(routePoints[index].x), to(routePoints[index].z));
        ctx.stroke();
      }
      ctx.restore();
    }
    ctx.fillStyle = "#f3f0e7";
    for (let gx = 0; gx <= GRID; gx++) for (let gz = 0; gz <= GRID; gz++) {
      const rx = -CITY_HALF + gx * BLOCK, rz = -CITY_HALF + gz * BLOCK;
      for (const sign of [-1, 1]) for (let stripe = 0; stripe < 5; stripe++) {
        const z = rz + sign * (2.35 + stripe * .34);
        const x = rx + sign * (2.35 + stripe * .34);
        ctx.fillRect(to(rx - 3.35), to(z), 6.7 * p, Math.max(2, .22 * p));
        ctx.fillRect(to(x), to(rz - 3.35), Math.max(2, .22 * p), 6.7 * p);
      }
    }
    ctx.restore();
    ctx.restore();
    drawRoadSurfaceWear(ctx, to, p);
    const image = ctx.getImageData(0, 0, size, size);
    for (let i = 0; i < image.data.length; i += 4) {
      const pixel = i / 4, hash = (Math.imul(pixel + 1, 1664525) + 1013904223) >>> 0;
      const n = (hash / 4294967296 - .5) * 6;
      image.data[i] += n; image.data[i + 1] += n; image.data[i + 2] += n;
    }
    ctx.putImageData(image, 0, 0);
    for (const building of buildings) {
      const opening = building.basementStairwell;
      if (!opening) continue;
      ctx.clearRect(to(opening.x0 + .025), to(opening.z0 + .025), (opening.x1 - opening.x0 - .05) * p, (opening.z1 - opening.z0 - .05) * p);
    }
    const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace; texture.anisotropy = 4; texture.minFilter = THREE.LinearMipmapLinearFilter; texture.magFilter = THREE.LinearFilter; texture.generateMipmaps = true;
    return { texture, surfaceTexture, total };
  }, [buildings, busRoutes, curvedRoads, alleyways, publicSpaces]);
  useEffect(() => () => { data.texture.dispose(); data.surfaceTexture.dispose(); }, [data]);
  return h(React.Fragment, null,
    h("mesh", { rotation: [-Math.PI / 2, 0, 0], receiveShadow: true }, h("planeGeometry", { args: [data.total, data.total] }), h("meshStandardMaterial", { map: data.texture, roughnessMap: data.surfaceTexture, bumpMap: data.surfaceTexture, bumpScale: wet ? .045 : .027, transparent: true, alphaTest: .025, depthWrite: true, roughness: wet ? .24 : .9, metalness: wet ? .24 : .015, envMapIntensity: wet ? 1.3 : .55 })),

  );
}

function Trees({ world, nightFactor }) {
  const trunk = useRef(null), crown = useRef(null), crown2 = useRef(null), crown3 = useRef(null), crown4 = useRef(null), crown5 = useRef(null), lampPole = useRef(null), lampHead = useRef(null);
  const glow = useMemo(() => new THREE.MeshStandardMaterial({ color: "#fff1c8", emissive: "#ffc86b", emissiveIntensity: 0, roughness: .25 }), []);
  useFrame(() => { glow.emissiveIntensity = nightFactor * 2.6; });
  useEffect(() => {
    const obj = new THREE.Object3D(), color = new THREE.Color();
    world.trees.forEach((tree, i) => {
      const baseY = tree.y ?? 0;
      obj.position.set(tree.x, baseY + 1.1 * tree.s, tree.z); obj.scale.setScalar(tree.s); obj.rotation.set(0, i * 1.71 + (tree.turn || 0), 0); obj.updateMatrix(); trunk.current.setMatrixAt(i, obj.matrix);
      obj.position.set(tree.x, baseY + 3 * tree.s, tree.z); obj.updateMatrix(); crown.current.setMatrixAt(i, obj.matrix); crown.current.setColorAt(i, color.setHSL(.29 + (i % 5) * .018, .58, .42 + (i % 3) * .035));
      obj.position.set(tree.x + Math.sin(i * 1.71) * .6 * tree.s, baseY + 3.9 * tree.s, tree.z + Math.cos(i * 1.71) * .6 * tree.s); obj.scale.setScalar(tree.s * .65); obj.updateMatrix(); crown2.current.setMatrixAt(i, obj.matrix); crown2.current.setColorAt(i, color.setHSL(.34 + (i % 4) * .018, .62, .48));
      const clusters = [
        { ref: crown3, x: -.72, y: 3.12, z: .12, scale: .58, hue: .255 },
        { ref: crown4, x: .7, y: 3.2, z: .18, scale: .61, hue: .285 },
        { ref: crown5, x: .05, y: 3.05, z: -.72, scale: .56, hue: .235 }
      ];
      clusters.forEach((cluster) => {
        obj.position.set(tree.x + cluster.x * tree.s, baseY + cluster.y * tree.s, tree.z + cluster.z * tree.s);
        obj.scale.setScalar(cluster.scale * tree.s);
        obj.rotation.set(.05 * Math.sin(i), i * .83 + cluster.hue * 8, .04 * Math.cos(i));
        obj.updateMatrix();
        cluster.ref.current.setMatrixAt(i, obj.matrix);
        cluster.ref.current.setColorAt(i, color.setHSL(cluster.hue + (i % 3) * .012, .6, .42 + (i % 4) * .025));
      });
    });
    world.lamps.forEach((lamp, i) => { obj.position.set(lamp.x, 2.5, lamp.z); obj.scale.set(1, 1, 1); obj.rotation.set(0, 0, 0); obj.updateMatrix(); lampPole.current.setMatrixAt(i, obj.matrix); obj.position.y = 5.1; obj.updateMatrix(); lampHead.current.setMatrixAt(i, obj.matrix); });
    [trunk, crown, crown2, crown3, crown4, crown5, lampPole, lampHead].forEach((r) => { if (r.current) { r.current.instanceMatrix.needsUpdate = true; if (r.current.instanceColor) r.current.instanceColor.needsUpdate = true; r.current.computeBoundingSphere(); } });
  }, [world]);
  return h(React.Fragment, null,
    h("instancedMesh", { ref: trunk, args: [undefined, undefined, world.trees.length], castShadow: true }, h("cylinderGeometry", { args: [.15, .22, 2.2, 6] }), h("meshStandardMaterial", { color: "#9a704f", roughness: 1, flatShading: true })),
    h("instancedMesh", { ref: crown, args: [undefined, undefined, world.trees.length], castShadow: true }, h("icosahedronGeometry", { args: [1.42, 0] }), h("meshStandardMaterial", { roughness: 1, flatShading: true })),
    h("instancedMesh", { ref: crown2, args: [undefined, undefined, world.trees.length], castShadow: true }, h("icosahedronGeometry", { args: [1.02, 0] }), h("meshStandardMaterial", { roughness: 1, flatShading: true })),
    h("instancedMesh", { ref: crown3, args: [undefined, undefined, world.trees.length], castShadow: true }, h("icosahedronGeometry", { args: [1, 0] }), h("meshStandardMaterial", { roughness: .96 })),
    h("instancedMesh", { ref: crown4, args: [undefined, undefined, world.trees.length], castShadow: true }, h("icosahedronGeometry", { args: [1, 0] }), h("meshStandardMaterial", { roughness: .96 })),
    h("instancedMesh", { ref: crown5, args: [undefined, undefined, world.trees.length], castShadow: true }, h("icosahedronGeometry", { args: [1, 0] }), h("meshStandardMaterial", { roughness: .96 })),
    h("instancedMesh", { ref: lampPole, args: [undefined, undefined, world.lamps.length], castShadow: true }, h("cylinderGeometry", { args: [.07, .1, 5, 6] }), h("meshStandardMaterial", { color: "#2f3a40", metalness: .6, roughness: .4 })),
    h("instancedMesh", { ref: lampHead, args: [undefined, glow, world.lamps.length] }, h("sphereGeometry", { args: [.25, 10, 8] }))
  );
}

function DoorLeaf({ item, open }) {
  const pivot = useRef(null);
  useFrame((_, dt) => { if (pivot.current) pivot.current.rotation.y = THREE.MathUtils.damp(pivot.current.rotation.y, open ? -Math.PI / 2 : 0, 8, dt); });
  return h("group", { ref: pivot, position: [item.x - 1.15, item.y, item.z] },
    h("mesh", { position: [1.15, 1.5, 0], castShadow: true, receiveShadow: true }, h("boxGeometry", { args: [2.3, 3, .14] }), h("meshStandardMaterial", { color: "#795b43", roughness: .58, metalness: .08 })),
    h("mesh", { position: [2.12, 1.5, .09] }, h("sphereGeometry", { args: [.07, 12, 10] }), h("meshStandardMaterial", { color: "#d7b56d", metalness: .8, roughness: .25 }))
  );
}
function DoorSet({ world, doorStates }) {
  return h(React.Fragment, null, world.interactables.map((item, index) => item.type === "door" ? h(DoorLeaf, { key: index, item, open: !!doorStates[index] }) : null));
}

function resolveClosedDoors(point, yLo, yHi, radius, world, doorStates) {
  world.interactables.forEach((item, index) => {
    if (item.type !== "door" || doorStates[index]) return;
    if (item.y + 3 <= yLo || item.y >= yHi) return;
    const halfWidth = 1.15 + radius, halfDepth = .08 + radius;
    if (point.x < item.x - halfWidth || point.x > item.x + halfWidth || Math.abs(point.z - item.z) > halfDepth) return;
    point.z = item.z + (point.z >= item.z ? 1 : -1) * halfDepth;
  });
}
function resolveHelicopterObstacles(point, yLo, yHi, radius, helis) {
  for (const heli of helis) {
    const size = heli.scale || 1;
    if (heli.y + 1.95 * size <= yLo || heli.y >= yHi) continue;
    const dx = point.x - heli.x, dz = point.z - heli.z, c = Math.cos(heli.yaw), s = Math.sin(heli.yaw);
    let lx = dx * c - dz * s, lz = dx * s + dz * c;
    const halfW = 1.2 * size + radius, halfL = 4.0 * size + radius;
    if (Math.abs(lx) >= halfW || Math.abs(lz) >= halfL) continue;
    const px = halfW - Math.abs(lx), pz = halfL - Math.abs(lz);
    if (px < pz) lx = (lx < 0 ? -1 : 1) * halfW;
    else lz = (lz < 0 ? -1 : 1) * halfL;
    point.x = heli.x + lx * c + lz * s; point.z = heli.z - lx * s + lz * c;
  }
}
function ParkingModels({ airVehicles }) {
  const planeRef = useRef(null), teslaRef = useRef(null), smokeRefs = useRef([]);
  const plane = airVehicles.find((vehicle) => vehicle.id === "plane");
  const floatCar = airVehicles.find((vehicle) => vehicle.id === "tesla");
  useFrame(({ clock }) => {
    const time = clock.elapsedTime;
    if (planeRef.current && plane) {
      planeRef.current.position.set(plane.x, plane.y, plane.z);
      planeRef.current.rotation.set(plane.pitch || 0, plane.yaw, plane.roll || 0, "YXZ");
    }
    if (teslaRef.current && floatCar) {
      teslaRef.current.position.set(floatCar.x, floatCar.y, floatCar.z);
      teslaRef.current.rotation.set(floatCar.pitch || 0, floatCar.yaw, floatCar.roll || 0, "YXZ");
    }
    const smokeActive = !!floatCar && (Math.abs(floatCar.speed) > .9 || !floatCar.grounded);
    smokeRefs.current.forEach((particle, index) => {
      if (!particle) return;
      particle.visible = smokeActive;
      if (!smokeActive) return;
      const phase = (time * 1.65 + index * .16) % 1;
      particle.position.set(Math.sin(time * 1.1 + index) * .08, .48 + phase * .58, -2.24 - phase * .72);
      particle.scale.setScalar(.45 + phase * .45);
      if (particle.material) particle.material.opacity = (1 - phase) * .34;
    });
  });
  return h(React.Fragment, null,
    plane && h("group", { ref: planeRef },
      h("mesh", { position: [0, .86, 0], castShadow: true }, h("boxGeometry", { args: [.92, .72, 7.6] }), h("meshStandardMaterial", { color: "#d9e1e4", metalness: .48, roughness: .34 })),
      h("mesh", { position: [0, .9, 0], castShadow: true }, h("boxGeometry", { args: [9.8, .17, 1.35] }), h("meshStandardMaterial", { color: "#e8edf0", metalness: .4, roughness: .32 })),
      h("mesh", { position: [0, 1.2, 1.35], scale: [.46, .48, .92] }, h("sphereGeometry", { args: [1, 20, 14] }), h("meshPhysicalMaterial", { color: "#6ca6c8", roughness: .16, metalness: .18, transparent: true, opacity: .82 })),
      h("mesh", { position: [0, .94, -3.1] }, h("boxGeometry", { args: [3.9, .14, .72] }), h("meshStandardMaterial", { color: "#e8edf0", metalness: .4, roughness: .34 })),
      h("mesh", { position: [0, 1.48, -3.22] }, h("boxGeometry", { args: [.18, 1.12, .86] }), h("meshStandardMaterial", { color: "#2e647f", metalness: .32, roughness: .4 })),
      ...[-2.45, 2.45].map((x) => h("mesh", { key: x, position: [x, .58, .1] }, h("boxGeometry", { args: [.72, .42, 1.35] }), h("meshStandardMaterial", { color: "#7d8f99", metalness: .72, roughness: .3 }))),
      ...[-1, 1].map((x) => h("mesh", { key: "light" + x, position: [x * .24, .68, 3.78] }, h("boxGeometry", { args: [.22, .1, .06] }), h("meshBasicMaterial", { color: "#fff0ba" }))),
      h("group", { position: [0, .22, 0] },
        ...[-1, 1].map((side) => h("mesh", { key: "wing-wheel-" + side, position: [side * 2.1, 0, .1], rotation: [0, 0, Math.PI / 2] }, h("cylinderGeometry", { args: [.24, .24, .13, 14] }), h("meshStandardMaterial", { color: "#20262c", roughness: .9 }))),
        h("mesh", { position: [0, 0, 2.0], rotation: [0, 0, Math.PI / 2] }, h("cylinderGeometry", { args: [.2, .2, .15, 14] }), h("meshStandardMaterial", { color: "#20262c", roughness: .9 }))
      )
    ),
    floatCar && h("group", { ref: teslaRef },
      h("mesh", { position: [0, .08, 0], rotation: [-Math.PI / 2, 0, 0] }, h("torusGeometry", { args: [2.25, .055, 8, 48] }), h("meshBasicMaterial", { color: "#49d5f2" })),
      h("mesh", { position: [0, .76, 0], castShadow: true }, h("boxGeometry", { args: [1.95, .52, 4.35] }), h("meshStandardMaterial", { color: "#b8c7d0", metalness: .82, roughness: .2 })),
      h("mesh", { position: [0, 1.12, -.15] }, h("boxGeometry", { args: [1.55, .55, 2.15] }), h("meshPhysicalMaterial", { color: "#82b7ce", transparent: true, opacity: .68, metalness: .22, roughness: .12 })),
      h("mesh", { position: [0, .45, 0] }, h("boxGeometry", { args: [1.72, .1, 3.8] }), h("meshBasicMaterial", { color: "#7de6f5" })),
      ...[-1, 1].flatMap((side) => [-1, 1].map((axle) => h("mesh", { key: side + ":" + axle, position: [side * .98, .5, axle * 1.35], rotation: [0, 0, Math.PI / 2] }, h("cylinderGeometry", { args: [.34, .34, .22, 16] }), h("meshStandardMaterial", { color: "#171c21", roughness: .9 })))),
      ...Array.from({ length: 6 }, (_, index) => h("mesh", {
        key: "tesla-smoke-" + index,
        ref: (node) => { smokeRefs.current[index] = node; },
        position: [0, .5, -2.1],
        visible: false
      }, h("sphereGeometry", { args: [.22, 10, 8] }), h("meshBasicMaterial", { color: "#89949b", transparent: true, opacity: .28, depthWrite: false })))
    )
  );
}
function DiverSuit({ rig }) {
  return h("group", { ref: node => { rig.diverSuit = node; }, visible: false, scale: .95 },
    h("mesh", { position: [0, 1.22, 0], scale: [.34, .5, .25] }, h("sphereGeometry", { args: [1, 16, 12] }), h("meshStandardMaterial", { color: "#123e55", roughness: .52, metalness: .12 })),
    ...[-1, 1].map(side => h("mesh", { key: "sleeve-" + side, position: [side * .28, 1.18, 0], rotation: [0, 0, side * -.22] }, h("cylinderGeometry", { args: [.105, .14, .62, 10] }), h("meshStandardMaterial", { color: "#15516a", roughness: .6 }))),
    ...[-1, 1].map(side => h("mesh", { key: "leg-" + side, position: [side * .1, .48, 0] }, h("cylinderGeometry", { args: [.105, .115, .78, 10] }), h("meshStandardMaterial", { color: "#102f47", roughness: .58 }))),
    h("mesh", { position: [0, 1.28, -.245], rotation: [Math.PI / 2, 0, 0] }, h("cylinderGeometry", { args: [.16, .16, .48, 14] }), h("meshStandardMaterial", { color: "#c1cbd0", metalness: .74, roughness: .3 })),
    h("mesh", { position: [0, 1.92, .08], scale: [.19, .11, .12] }, h("sphereGeometry", { args: [1, 16, 10] }), h("meshPhysicalMaterial", { color: "#71c4d8", transparent: true, opacity: .78, roughness: .12, metalness: .1 })),
    h("mesh", { position: [0, 1.92, .18] }, h("boxGeometry", { args: [.4, .045, .06] }), h("meshStandardMaterial", { color: "#d7a948", metalness: .7, roughness: .28 })),
    ...[-1, 1].map(side => h("mesh", { key: "fin-" + side, position: [side * .1, .08, .24] }, h("boxGeometry", { args: [.18, .08, .46] }), h("meshStandardMaterial", { color: "#e3b34d", roughness: .52 })))
  );
}

function PickupProps({ items, heldItemRef, playerPositionRef, collectedIds = [] }) {
  const nodes = useRef({});
  const impactNodes = useRef({});
  const impactSeen = useRef({});
  const particleBursts = useRef({});
  useFrame(({ clock }) => {
    const player = playerPositionRef.current || { x: 0, y: 0, z: 0, yaw: 0 };
    const held = heldItemRef.current;
    for (const item of items) {
      const node = nodes.current[item.id];
      if (!node) continue;
      if (item.impactAt && impactSeen.current[item.id] !== item.impactAt) {
        impactSeen.current[item.id] = item.impactAt;
        const strength = item.impactStrength || .65;
        const size = item.size || { width: .72, height: .58, depth: .64 };
        particleBursts.current[item.id] = Array.from({ length: 8 }, () => {
          const angle = Math.random() * Math.PI * 2;
          const speed = (.55 + Math.random() * 1.15) * strength;
          return {
            start: clock.elapsedTime,
            life: .32 + Math.random() * .24,
            x: (Math.random() - .5) * size.width * .45,
            y: size.height * (.35 + Math.random() * .35),
            z: (Math.random() - .5) * size.depth * .45,
            vx: Math.cos(angle) * speed,
            vy: (.7 + Math.random() * 1.1) * strength,
            vz: Math.sin(angle) * speed
          };
        });
      }
      const burst = particleBursts.current[item.id] || [];
      const particleMeshes = impactNodes.current[item.id] || [];
      burst.forEach((particle, index) => {
        const mesh = particleMeshes[index];
        if (!mesh) return;
        const age = clock.elapsedTime - particle.start;
        if (age >= particle.life) { mesh.visible = false; return; }
        mesh.visible = true;
        mesh.position.set(
          particle.x + particle.vx * age,
          particle.y + particle.vy * age - 3.2 * age * age,
          particle.z + particle.vz * age
        );
        const fade = 1 - age / particle.life;
        mesh.scale.setScalar(.45 + fade * .65);
        if (mesh.material) mesh.material.opacity = fade * .86;
      });
      if (held === item || item.carried) {
        const yaw = player.yaw || 0;
        const bob = Math.sin(clock.elapsedTime * 3.1) * .012;
        node.position.set(player.x + Math.sin(yaw) * .64, player.y + .68 + bob, player.z + Math.cos(yaw) * .64);
        node.rotation.y = yaw;
        node.visible = true;
      } else {
        node.position.set(item.x, item.y, item.z);
        node.rotation.y = item.face || 0;
        node.visible = true;
      }
    }
  });
  return h(React.Fragment, null, items.map((item) => {
    const size = item.size || { width: .72, height: .58, depth: .64 };
    const width = size.width, height = size.height, depth = size.depth;
    if (item.caveDiscoveryId && collectedIds.includes(item.caveDiscoveryId) && !item.carried) return null;
    const visual = item.caveDiscoveryId
      ? item.discoveryKind === "crystal"
        ? h("mesh", { position: [0, height * .58, 0], scale: [.68, .9, .68], castShadow: true }, h("octahedronGeometry", { args: [.72, 1] }), h("meshStandardMaterial", { color: item.color, emissive: item.color, emissiveIntensity: .8, roughness: .24, metalness: .12 }))
        : item.discoveryKind === "fossil"
          ? h("group", { position: [0, height * .45, 0] }, h("mesh", { material: new THREE.MeshStandardMaterial({ color: item.color, roughness: .8 }), scale: [1, .24, .7] }, h("torusGeometry", { args: [.48, .12, 7, 16] })), h("mesh", { position: [0, .08, 0], material: new THREE.MeshStandardMaterial({ color: item.color }), scale: [.12, .12, 1] }, h("cylinderGeometry", { args: [.12, .12, 1.35, 8] })))
          : item.discoveryKind === "compass"
            ? h("group", { position: [0, height * .52, 0] }, h("mesh", { material: new THREE.MeshStandardMaterial({ color: "#c89a44", metalness: .65, roughness: .3 }) }, h("cylinderGeometry", { args: [.36, .36, .12, 20] })), h("mesh", { position: [0, .12, 0], material: new THREE.MeshStandardMaterial({ color: "#f4e7b8" }) }, h("coneGeometry", { args: [.13, .42, 4] })))
            : item.discoveryKind === "map"
              ? h("group", { position: [0, height * .48, 0] }, h("mesh", { material: new THREE.MeshStandardMaterial({ color: "#e8d7b3" }), rotation: [-.12, 0, .04] }, h("boxGeometry", { args: [.78, .07, .62] })), h("mesh", { position: [0, .06, 0], material: new THREE.MeshStandardMaterial({ color: "#9d7d54" }) }, h("boxGeometry", { args: [.5, .025, .035] })))
              : h("group", { position: [0, height * .45, 0] }, h("mesh", { position: [0, .2, 0], material: new THREE.MeshStandardMaterial({ color: item.color, emissive: item.color, emissiveIntensity: .6 }) }, h("sphereGeometry", { args: [.34, 12, 10] })), h("mesh", { position: [0, -.03, 0], material: new THREE.MeshStandardMaterial({ color: "#b4a17e" }) }, h("cylinderGeometry", { args: [.2, .25, .25, 9] })))
      : h("group", null,
          h("mesh", { position: [0, height * .5, 0], castShadow: true, receiveShadow: true }, h("boxGeometry", { args: [width, height, depth] }), h("meshStandardMaterial", { color: item.color || "#9b7750", roughness: .82 })),
          h("mesh", { position: [0, height * .78, 0], castShadow: true }, h("boxGeometry", { args: [width + .025, .055, depth + .025] }), h("meshStandardMaterial", { color: "#c4a16e", roughness: .78 })),
          ...[-1, 1].map((side) => h("mesh", { key: "crate-band-" + side, position: [side * (width * .31), height * .48, depth * .5 + .006], castShadow: true }, h("boxGeometry", { args: [.045, height * .78, .018] }), h("meshStandardMaterial", { color: "#dfc18a", roughness: .8 })))
        );
    return h("group", {
      key: item.id,
      ref: (node) => { nodes.current[item.id] = node; }
    },
      visual,
      ...Array.from({ length: 8 }, (_, index) => h("mesh", {
        key: "impact-particle-" + index,
        ref: (node) => {
          if (!impactNodes.current[item.id]) impactNodes.current[item.id] = [];
          impactNodes.current[item.id][index] = node;
        },
        visible: false,
        position: [0, 0, 0]
      },
        h("boxGeometry", { args: [.055, .055, .055] }),
        h("meshStandardMaterial", { color: "#d0ad70", roughness: .9, transparent: true, opacity: 0, depthWrite: false })
      ))
    );
  }));
}

function resolvePickupObstacles(point, yLo, yHi, radius, items, heldItem, pushInput = null) {
  for (let pass = 0; pass < 2; pass++) for (const item of items) {
    if (item === heldItem || item.carried) continue;
    const size = item.size || { width: .72, height: .58, depth: .64 };
    if (item.y + size.height <= yLo || item.y >= yHi) continue;
    const x0 = item.x - size.width * .5, x1 = item.x + size.width * .5;
    const z0 = item.z - size.depth * .5, z1 = item.z + size.depth * .5;
    const cx = THREE.MathUtils.clamp(point.x, x0, x1), cz = THREE.MathUtils.clamp(point.z, z0, z1);
    const dx = point.x - cx, dz = point.z - cz, d2 = dx * dx + dz * dz;
    if (d2 >= radius * radius) continue;
    if (pushInput && !item.thrown) {
      const moveLength = Math.hypot(pushInput.dx, pushInput.dz);
      const speed = pushInput.dt > 0 ? moveLength / pushInput.dt : 0;
      if (speed > .45) {
        const impulse = Math.min(.78, speed * .13) * (1 - Math.min(.55, Math.sqrt(d2) / Math.max(.01, radius) * .25));
        const currentX = item.vx || 0, currentZ = item.vz || 0;
        const dirX = pushInput.dx / moveLength, dirZ = pushInput.dz / moveLength;
        const nextVX = currentX + dirX * impulse, nextVZ = currentZ + dirZ * impulse;
        const nextSpeed = Math.hypot(nextVX, nextVZ), maxSpeed = 3.6;
        const scale = nextSpeed > maxSpeed ? maxSpeed / nextSpeed : 1;
        item.vx = nextVX * scale; item.vz = nextVZ * scale;
        item.vy = Math.max(item.vy || 0, .12);
        item.thrown = true;
      }
    }
    if (d2 > 1e-8) {
      const d = Math.sqrt(d2), push = radius - d;
      point.x += dx / d * push; point.z += dz / d * push;
    } else {
      const options = [point.x - x0, x1 - point.x, point.z - z0, z1 - point.z];
      const side = options.indexOf(Math.min(...options));
      if (side === 0) point.x = x0 - radius;
      else if (side === 1) point.x = x1 + radius;
      else if (side === 2) point.z = z0 - radius;
      else point.z = z1 + radius;
    }
  }
}

function pickupSupportHeight(x, z, movingItem, items, groundY, maxHeight, currentBottom) {
  const movingSize = movingItem.size || { width: .72, height: .58, depth: .64 };
  let supportY = groundY;
  for (const other of items) {
    if (other === movingItem || other.carried || other.thrown) continue;
    const size = other.size || { width: .72, height: .58, depth: .64 };
    const overlapX = Math.min(x + movingSize.width * .5, other.x + size.width * .5)
      - Math.max(x - movingSize.width * .5, other.x - size.width * .5);
    const overlapZ = Math.min(z + movingSize.depth * .5, other.z + size.depth * .5)
      - Math.max(z - movingSize.depth * .5, other.z - size.depth * .5);
    if (overlapX < Math.min(movingSize.width, size.width) * .42
      || overlapZ < Math.min(movingSize.depth, size.depth) * .42) continue;
    const top = other.y + size.height;
    if (top < groundY - .08 || top > maxHeight || top > currentBottom) continue;
    supportY = Math.max(supportY, top);
  }
  return supportY;
}

function resolveCitizenObstacles(point, yLo, yHi, radius, citizens) {
  for (const person of citizens || []) {
    if (person.hidden || person.onBus || Math.abs(person.y - yLo) > 2.2) continue;
    if (person.y + 1.68 <= yLo || person.y >= yHi) continue;
    const dx = point.x - person.x, dz = point.z - person.z;
    const minDistance = radius + .29, distanceSquared = dx * dx + dz * dz;
    if (distanceSquared >= minDistance * minDistance) continue;
    if (distanceSquared > 1e-8) {
      const distance = Math.sqrt(distanceSquared), push = minDistance - distance;
      point.x += dx / distance * push; point.z += dz / distance * push;
    } else {
      point.x += minDistance;
    }
  }
}

function isPortablePickup(item) {
  const size = item?.size || {};
  return Math.max(size.width || 0, size.height || 0, size.depth || 0) <= 1.25
    && (item.mass || 0) <= 2.5;
}

function Player({ world, collider: sharedCollider, helis, cars, boats, marine, divingRef, airVehicles, elevatorCars, activeVehicleRef, wantedRef, input, onLoc, onPrompt, onMode, onHud, onPoliceStatus, onNpcSpeak, doorStatesRef, toggleDoor, onElevatorMenu, cableRide, cableCurve, elevatorMenuRef, quality, environment, citizensRef, conversationRef, playerPositionRef, heldItemRef, wildlifeRef, onWildlifeEvent, onIslandVisit, onTalk, boatRaceRef, onBoatRaceFinish, onCaveCollect, collectedCaveIds = [], shopOwned = [], onSpeedChange }) {
  const col = useMemo(() => sharedCollider || new Collider(world.boxes), [sharedCollider, world]);
  const pickupItems = useMemo(() => world.interactables.filter((item) => item.type === "pickup"), [world]);
  const rig = useMemo(() => ({}), []);
  const { camera } = useThree();
  const st = useRef({ p: new THREE.Vector3(...world.spawn), v: new THREE.Vector3(), yaw: Math.PI * .78, face: Math.PI * .78, pitch: .48, dist: 8.5, heliDist: 14, carDist: 9, airDist: 14, onGround: true, phase: 0, mode: "walk", target: -1, near: -1, nearPerson: -1, nearParkRide: null, parkRide: null, parkRideStart: 0, talkTarget: null, timer: 0, t: 0, lastLoc: "", liftElapsed: 0, actionCooldown: 0, sitY: 0, heldItem: null, nearPickup: -1, nearWildlife: null, nearIslandClaim: false, deerRide: null, deerRideTime: 0, elevatorTrip: null, elevatorFloor: 0, cableStation: -1, cableTrip: null, cableDescending: false, climbPhase: 0, climbVelocity: 0, elevatorId: -1, hudTimer: 0, cameraReady: false, lastPrompt: "", lastIslandVisit: "" });
  const terrainGround = (x, z, y, step = .6, radius = .6) => getIslandAt(x, z, marine.islands) ? .28 : col.groundAt(x, z, y, step, Math.max(.2, radius));
  const heliEnv = useMemo(() => ({ ground: (x, z, y, radius = 1) => getIslandAt(x, z, marine.islands) ? .28 : col.groundAt(x, z, y, .6, Math.max(.2, radius)), resolve: (p, a, b, radius) => { col.resolve(p, a, b, radius); resolveClosedDoors(p, a, b, radius, world, doorStatesRef.current); resolveCarObstacles(p, a, b, radius, cars); resolveAirVehicleObstacles(p, a, b, radius, airVehicles); col.resolve(p, a, b, radius); } }), [col, cars, world, doorStatesRef, airVehicles, marine]);
  const carEnv = useMemo(() => ({ ground: heliEnv.ground, resolve: (p, a, b, radius, ignore) => { col.resolve(p, a, b, radius); resolveClosedDoors(p, a, b, radius, world, doorStatesRef.current); resolveCarObstacles(p, a, b, radius, cars, ignore); resolveHelicopterObstacles(p, a, b, radius, helis); resolveAirVehicleObstacles(p, a, b, radius, airVehicles); col.resolve(p, a, b, radius); } }), [col, heliEnv, cars, world, doorStatesRef, helis, airVehicles]);
  const airEnv = useMemo(() => ({ ground: heliEnv.ground, resolve: (p, a, b, radius, ignoreVehicle) => { col.resolve(p, a, b, radius); resolveClosedDoors(p, a, b, radius, world, doorStatesRef.current); resolveCarObstacles(p, a, b, radius, cars); resolveHelicopterObstacles(p, a, b, radius, helis); resolveAirVehicleObstacles(p, a, b, radius, airVehicles, ignoreVehicle); col.resolve(p, a, b, radius); } }), [col, heliEnv, cars, world, doorStatesRef, helis, airVehicles]);
  const temp = useMemo(() => ({ e: new THREE.Euler(), q: new THREE.Quaternion(), v: new THREE.Vector3() }), []);
  const weightList = useMemo(() => world.interactables.filter((x) => x.type === "weights"), [world]);
  const heliList = useMemo(() => world.interactables.filter((x) => x.type === "heli"), [world]);
  const carList = useMemo(() => world.interactables.filter((x) => x.type === "car"), [world]);
  const weightIndices = useMemo(() => { let n = 0; const map = new Map(); world.interactables.forEach((x, i) => { if (x.type === "weights") map.set(i, n++); }); return map; }, [world]);
  const heliIndices = useMemo(() => { let n = 0; const map = new Map(); world.interactables.forEach((x, i) => { if (x.type === "heli") map.set(i, n++); }); return map; }, [world]);
  const carIndices = useMemo(() => { let n = 0; const map = new Map(); world.interactables.forEach((x, i) => { if (x.type === "car") map.set(i, n++); }); return map; }, [world]);
  const airVehicleIndices = useMemo(() => new Map(airVehicles.map((vehicle, index) => [vehicle.id, index])), [airVehicles]);
  const boatIndices = useMemo(() => { let n = 0; const map = new Map(); world.interactables.forEach((item, index) => { if (item.type === "boat") map.set(index, n++); }); return map; }, [world]);
  const sledIndices = useMemo(() => { let n = 0; const map = new Map(); world.interactables.forEach((item, index) => { if (item.type === "sled") map.set(index, n++); }); return map; }, [world]);
  const jetSkiIndices = useMemo(() => { let n = 0; const map = new Map(); world.interactables.forEach((item, index) => { if (item.type === "jetSki") map.set(index, n++); }); return map; }, [world]);
  const parkRides = useMemo(() => getParkRideLocations((world.landmarks || []).find((place) => place.type === "amusement")), [world]);
  const bar = useRef(-1);
  useFrame(({ clock }, rawDt) => {
    const dt = Math.min(rawDt, .05), s = st.current, inp = input.current, keys = inp.keys;
    activeVehicleRef.current.mode = s.mode; activeVehicleRef.current.target = s.target;
    s.t += dt; s.actionCooldown = Math.max(0, s.actionCooldown - dt);
    const act = inp.action && s.actionCooldown <= 0; if (act) s.actionCooldown = .28; inp.action = false;
    const pickupAction = !!inp.pickup; inp.pickup = false;
    const throwAction = !!inp.throw; inp.throw = false;
    if (heldItemRef) heldItemRef.current = s.heldItem;
    if (inp.closeTalk) {
      inp.closeTalk = false;
      if (s.mode === "talk") { s.mode = "walk"; s.talkTarget = null; s.nearPerson = -1; s.v.set(0, 0, 0); onMode("walk"); onPrompt(""); }
    }
    const p = s.p, root = rig.root;
    divingRef.current = s.mode === "swim" || s.mode === "dolphin";
    if (rig.diverSuit) { rig.diverSuit.visible = s.mode === "swim" || s.mode === "dolphin"; rig.diverSuit.position.copy(p); rig.diverSuit.rotation.set(s.mode === "swim" ? (s.waterSwimBlend || 0) * Math.PI / 2 : 0, s.face, 0); }
    if (playerPositionRef) playerPositionRef.current = { x: p.x, y: p.y, z: p.z, yaw: s.face, mode: s.mode, sneaking: !!inp.sneak || keys.has("KeyC") || keys.has("ControlLeft") || keys.has("ControlRight"), camouflage: shopOwned.includes("camouflage") };
    const islandAtFeet = s.mode === "walk" && p.y <= 1.35 ? getIslandAt(p.x, p.z, marine.islands) : null;
    if (islandAtFeet) {
      if (s.lastIslandVisit !== islandAtFeet.id) {
        s.lastIslandVisit = islandAtFeet.id;
        onIslandVisit?.(islandAtFeet);
      }
    } else s.lastIslandVisit = "";
    if (s.mode === "elevator" && inp.elevatorFloor !== null) {
      const chosen = inp.elevatorFloor; inp.elevatorFloor = null; onElevatorMenu(null);
      const elevatorCar = elevatorCars[s.elevatorId];
      if (!elevatorCar) {
        s.mode = "walk"; s.elevatorId = -1; onMode("walk"); onPrompt("המעלית לא זמינה כרגע");
      } else if (chosen === -2) {
        elevatorCar.occupant = null; elevatorCar.moving.current = false;
        s.mode = "walk"; p.set(elevatorCar.layout.approachX - .35, s.elevatorFloor * 4, elevatorCar.layout.z);
        s.elevatorId = -1; onMode("walk"); onPrompt("");
      } else {
        const from = elevatorCar.y.current, to = floorHeight(chosen, elevatorCar.layout.floors);
        s.elevatorFloor = chosen;
        if (Math.abs(from - to) < .08) onPrompt("F / פעולה — לצאת מהמעלית");
        else { s.elevatorTrip = makeElevatorTrip(from, to, "ride"); elevatorCar.moving.current = true; onPrompt(""); }
      }
    }
    s.yaw -= inp.drag.dx * .005; s.pitch = THREE.MathUtils.clamp(s.pitch + inp.drag.dy * .004, -.35, 1.25); inp.drag.dx = inp.drag.dy = 0;
    if (s.mode === "heli") s.heliDist = THREE.MathUtils.clamp(s.heliDist + inp.zoom * 2, 7, 30);
    else if (s.mode === "car") s.carDist = THREE.MathUtils.clamp(s.carDist + inp.zoom * 1.4, 5, 20);
    else if (s.mode === "airVehicle") s.airDist = THREE.MathUtils.clamp(s.airDist + inp.zoom * 1.6, 7, 26);
    else s.dist = THREE.MathUtils.clamp(s.dist + inp.zoom, 2.5, 14);
    inp.zoom = 0;
    const axes = readMoveAxes(keys, inp.joy);
    const moveX = axes.x, moveZ = axes.z, steerX = -moveX;
    const shift = keys.has("ShiftLeft") || keys.has("ShiftRight"), sneaking = !!inp.sneak || keys.has("KeyC") || keys.has("ControlLeft") || keys.has("ControlRight"), jump = keys.has("Space") || inp.up;
    let camTarget = new THREE.Vector3(p.x, p.y + 1.5, p.z), camDist = s.dist, followYaw = null;
    if (s.mode === "cave") {
      const move = cameraRelativeMove(moveX, moveZ, s.yaw);
      const caveSpeed = shift ? WALK * .9 : WALK * .68;
      s.v.x += (move.x * caveSpeed - s.v.x) * (1 - Math.exp(-9 * dt));
      s.v.z += (move.z * caveSpeed - s.v.z) * (1 - Math.exp(-9 * dt));
      p.x = THREE.MathUtils.clamp(p.x + s.v.x * dt, -33.2, 33.2);
      p.z = THREE.MathUtils.clamp(p.z + s.v.z * dt, -25.2, 25.2);
      p.y = CAVE_FLOOR_Y + .04;
      if (Math.hypot(move.x, move.z) > .1) {
        const target = Math.atan2(move.x, move.z);
        let delta = target - s.face; delta = Math.atan2(Math.sin(delta), Math.cos(delta));
        s.face += delta * (1 - Math.exp(-9 * dt)); followYaw = s.face;
      }
      let closestDiscovery = null, closestDiscoveryDistance = 2.45;
      CAVE_DISCOVERIES.forEach((item) => {
        if (collectedCaveIds.includes(item.id)) return;
        const distance = Math.hypot(p.x - item.x, p.z - item.z);
        if (distance < closestDiscoveryDistance) { closestDiscovery = item; closestDiscoveryDistance = distance; }
      });
      let closestPortal = null, closestPortalDistance = 2.9;
      CAVE_ENTRANCES.forEach((entrance) => {
        const distance = Math.hypot(p.x - entrance.insideX, p.z - entrance.insideZ);
        if (distance < closestPortalDistance) { closestPortal = entrance; closestPortalDistance = distance; }
      });
      if (act && closestPortal) {
        p.set(closestPortal.x, terrainGround(closestPortal.x, closestPortal.z, 0, .7, RAD), closestPortal.z);
        col.resolve(p, p.y + STEP, p.y + HEIGHT, RAD);
        s.mode = "walk"; s.v.set(0, 0, 0); s.onGround = true; s.lastPrompt = "";
        onMode("walk"); onHud(""); onPrompt("יצאתם מהמערה דרך " + closestPortal.name);
      }
      if (root) { root.position.copy(p); root.rotation.set(0, s.face, 0); }
      s.phase += Math.hypot(s.v.x, s.v.z) * dt * 1.35;
      poseHuman(rig, { mode: "walk", phase: s.phase, speed: Math.hypot(s.v.x, s.v.z), air: false, t: s.t, dt });
      camTarget.set(p.x, p.y + 1.42, p.z); camDist = 4.8;
      s.hudTimer -= dt;
      if (s.hudTimer <= 0) { s.hudTimer = .35; onHud("מערה סודית · W/A/S/D לתנועה · G להרים תגלית · F לצאת · הפנס פועל"); }
      onPrompt(closestDiscovery ? "G — להרים " + closestDiscovery.name + " ולקחת אותו החוצה" : closestPortal ? "F / פעולה — לצאת למעלה דרך " + closestPortal.name : "חפשו גבישים, מאובנים ומעברים מוארים");
    } else if (s.mode === "elevator") {
      const elevatorCar = elevatorCars[s.elevatorId];
      if (!elevatorCar) {
        s.mode = "walk"; s.elevatorId = -1; onMode("walk"); onPrompt("יצאתם מהמעלית");
      } else {
        const layout = elevatorCar.layout;
        if (s.elevatorTrip) {
          const travel = advanceElevatorTrip(s.elevatorTrip, dt);
          elevatorCar.y.current = travel.y; elevatorCar.moving.current = !travel.done;
          p.set(layout.x, travel.y + .22, layout.z);
          if (travel.done) { s.elevatorTrip = null; s.elevatorFloor = Math.round(travel.y / 4); elevatorCar.moving.current = false; onPrompt("F / פעולה — לצאת מהמעלית"); }
        }
        if (act && !s.elevatorTrip) {
          elevatorCar.occupant = null; elevatorCar.moving.current = false;
          p.set(layout.approachX - .35, s.elevatorFloor * 4, layout.z);
          s.elevatorId = -1; s.mode = "walk"; onMode("walk"); onPrompt("");
        }
      }
      if (root) { root.position.copy(p); root.rotation.set(0, s.face, 0); }
      poseHuman(rig, { mode: "walk", phase: 0, speed: 0, air: false, t: s.t, dt });
      camTarget.set(p.x, p.y + 1.35, p.z);
    } else if (s.mode === "cable-ladder") {
      const station = CABLE_STATIONS[s.cableStation] || CABLE_STATIONS[0];
      const climbingInput = (keys.has("ArrowUp") || keys.has("KeyW") ? 1 : 0) - (keys.has("ArrowDown") || keys.has("KeyS") ? 1 : 0) + inp.joy.y;
      const climbTargetSpeed = (s.cableDescending ? Math.max(0, -climbingInput) : Math.max(0, climbingInput)) * 2.35;
      s.climbVelocity = THREE.MathUtils.damp(s.climbVelocity || 0, climbTargetSpeed, 8.5, dt);
      const climbSpeed = s.climbVelocity;
      const climbDirection = s.cableDescending ? -1 : 1;
      if (climbSpeed > .015) {
        p.y = THREE.MathUtils.clamp(p.y + climbSpeed * climbDirection * dt, 0, station.y);
        s.climbPhase += climbSpeed * dt * (Math.PI / .38);
      }
      if (s.cableDescending && p.y <= .025) {
        p.set(station.x - 5.55, .02, station.z);
        s.cableDescending = false; s.cableStation = -1; s.climbPhase = 0; s.climbVelocity = 0;
        s.mode = "walk"; s.v.set(0, 0, 0); s.face = -Math.PI / 2; onMode("walk"); onPrompt("");
      } else if (!s.cableDescending && p.y >= station.y - .025) {
        p.set(station.x - 3.7, station.y, station.z);
        s.climbPhase = 0; s.climbVelocity = 0; s.face = Math.PI / 2;
        s.mode = "cable-platform"; onMode("cable-platform");
        const previous = (s.cableStation + CABLE_STATIONS.length - 1) % CABLE_STATIONS.length;
        cableRide.current = { active: false, approaching: true, docked: false, station: s.cableStation, route: [previous, s.cableStation], progress: .91, doorsOpen: false };
        s.lastPrompt = ""; onPrompt("הגעתם לרציף — הקרונית מתקרבת");
      }
      if (root) { root.position.copy(p); root.rotation.set(-.025, s.face, Math.sin(s.climbPhase) * .035); }
      poseHuman(rig, { mode: "climb", phase: s.climbPhase, speed: climbSpeed, direction: climbDirection, air: false, t: s.t, dt });
      camTarget.set(p.x + .4, p.y + 1.25, p.z); camDist = 4.1;
    } else if (s.mode === "cable-platform") {
      const station = CABLE_STATIONS[s.cableStation] || CABLE_STATIONS[0];
      const worldMove = cameraRelativeMove(moveX, moveZ, s.yaw), wx = worldMove.x, wz = worldMove.z;
      const blend = 1 - Math.exp(-ACCEL * dt);
      s.v.x += (wx * WALK - s.v.x) * blend; s.v.z += (wz * WALK - s.v.z) * blend;
      if (Math.hypot(wx, wz) > .1) { const target = Math.atan2(wx, wz); let d = target - s.face; d = Math.atan2(Math.sin(d), Math.cos(d)); s.face += d * (1 - Math.exp(-12 * dt)); }
      // Use real platform physics: rails stop ordinary walking, while a jump can clear them and lead to a fall.
      if (jump && s.onGround) { s.v.y = JUMP; s.onGround = false; }
      s.v.y -= GRAVITY * dt;
      const next = { x: p.x + s.v.x * dt, z: p.z + s.v.z * dt };
      col.resolve(next, p.y + STEP, p.y + HEIGHT, RAD);
      p.x = next.x; p.z = next.z;
      let ny = p.y + s.v.y * dt;
      const ground = col.groundAt(p.x, p.z, p.y, STEP, RAD);
      if (ny <= ground || (s.onGround && s.v.y <= 0 && ny - ground < STEP)) {
        ny = ground; s.v.y = 0; s.onGround = true;
      } else s.onGround = false;
      p.y = ny;
      const currentRide = cableRide.current, doorDistance = Math.hypot(p.x - station.x, p.z - station.z);
      const atDoor = !!currentRide?.docked && currentRide.station === station.id && doorDistance < 2.8;
      const atLadder = Math.hypot(p.x - (station.x - 5.2), p.z - station.z) < 1.7 && Math.abs(p.y - station.y) < .8;
      const platformPrompt = atDoor ? "F — להיכנס לקרונית" : currentRide?.approaching ? "הקרונית בדרך — התקרבו לדלת" : atLadder ? "F — לרדת בסולם" : currentRide?.docked ? "גשו לקרונית או לסולם" : "הרכבל מתקרב לרציף";
      if (platformPrompt !== s.lastPrompt) { s.lastPrompt = platformPrompt; onPrompt(platformPrompt); }
      if (act) {
        if (atDoor) {
          const route = cableLoopRoute(station.id);
          s.cableTrip = { route, progress: 0 };
          cableRide.current = { active: true, route, progress: 0, doorsOpen: true };
          s.v.set(0, 0, 0); s.mode = "cable"; s.lastPrompt = ""; s.hudTimer = 0;
          onMode("cable"); onPrompt("↑ / W — קדימה · ↓ / S — אחורה · F — יציאה ליד תחנה");
          onHud("רכבל · ↑ קדימה · ↓ אחורה · F יציאה בתחנה");
        } else if (atLadder) {
          s.cableDescending = true; s.climbPhase = 0; s.climbVelocity = 0; p.x = station.x - 5.55; p.z = station.z; s.face = Math.PI / 2;
          s.mode = "cable-ladder"; s.v.set(0, 0, 0); s.lastPrompt = "";
          onMode("cable-ladder"); onPrompt("החזיקו ↓ / S כדי לרדת בסולם");
        } else if (currentRide?.approaching) onPrompt("הקרונית עדיין מתקרבת — המתינו ליד הרציף");
        else onPrompt("התקרבו לדלת הקרונית או לסולם");
      }
      if (s.onGround && p.y < station.y - .25) {
        s.cableStation = -1; s.mode = "walk"; s.v.set(0, 0, 0);
        cableRide.current = { active: false, route: [], progress: 0 };
        s.lastPrompt = ""; onMode("walk"); onPrompt("ירדתם מהתחנה"); onHud("");
      }
      if (root) { root.position.copy(p); root.rotation.set(0, s.face, 0); }
      s.phase += Math.hypot(s.v.x, s.v.z) * dt * 1.9;
      poseHuman(rig, { mode: "walk", phase: s.phase, speed: Math.hypot(s.v.x, s.v.z), air: !s.onGround, t: s.t, dt });
      camTarget.set(p.x, p.y + 1.55, p.z); camDist = 7;
    } else if (s.mode === "cable") {
      const trip = s.cableTrip;
      if (trip) {
        const drive = (keys.has("ArrowUp") || keys.has("KeyW") ? 1 : 0) - (keys.has("ArrowDown") || keys.has("KeyS") ? 1 : 0) + inp.joy.y;
        if (Math.abs(drive) > .05) trip.progress = ((trip.progress + drive * dt * .018) % 1 + 1) % 1;
        const point = sampleCableRoute(trip.route, trip.progress, cableCurve);
        let nearestStation = -1, nearestDistance = Infinity;
        CABLE_STATIONS.forEach((station, index) => {
          const distance = Math.hypot(point.x - station.x, point.y - station.y, point.z - station.z);
          if (distance < nearestDistance) { nearestDistance = distance; nearestStation = index; }
        });
        const atStation = nearestDistance < 6.2;
        // The player stays attached to the cabin; the cabin follows the exact same point on the cable.
        p.set(point.x, point.y + .2, point.z); s.face = point.yaw;
        cableRide.current = { active: true, route: trip.route, progress: trip.progress, doorsOpen: atStation, nearStation: atStation ? nearestStation : -1 };
        if (act) {
          if (atStation) {
            const station = CABLE_STATIONS[nearestStation], previous = (nearestStation + CABLE_STATIONS.length - 1) % CABLE_STATIONS.length;
            s.cableStation = nearestStation; s.cableTrip = null; s.v.set(0, 0, 0);
            cableRide.current = { active: false, docked: true, station: nearestStation, route: [previous, nearestStation], progress: 1, doorsOpen: true };
            p.set(station.x - 2.6, station.y, station.z); s.mode = "cable-platform"; s.lastPrompt = "";
            onMode("cable-platform"); onPrompt("הגעתם לתחנה — אפשר להיכנס שוב או לרדת בסולם"); onHud("");
          } else onPrompt("אפשר לצאת רק כשמתקרבים לרציף של תחנה");
        }
        s.hudTimer -= dt;
        if (s.hudTimer <= 0) { s.hudTimer = .4; onHud("רכבל · ↑ קדימה · ↓ אחורה · F יציאה בתחנה"); }
      }
      if (root) { root.position.copy(p); root.rotation.set(0, s.face, 0); }
      poseHuman(rig, { mode: "walk", phase: 0, speed: 0, air: false, t: s.t, dt });
      camTarget.set(p.x, p.y + 2.2, p.z); camDist = 6.4; followYaw = s.face;
    } else if (s.mode === "walk") {
      const worldMove = cameraRelativeMove(moveX, moveZ, s.yaw), wx = worldMove.x, wz = worldMove.z;
      const speed = (s.heldItem ? 4.25 : sneaking ? 1.55 : shift ? RUN : WALK) * (shopOwned.includes("scout-boots") && !sneaking ? 1.15 : 1), blend = 1 - Math.exp((sneaking ? 9 : ACCEL) * -dt);
      s.v.x += (wx * speed - s.v.x) * blend; s.v.z += (wz * speed - s.v.z) * blend;
      if (Math.hypot(wx, wz) > .1) { const target = Math.atan2(wx, wz); let d = target - s.face; d = Math.atan2(Math.sin(d), Math.cos(d)); s.face += d * (1 - Math.exp(-12 * dt)); if (moveZ >= -.1) followYaw = s.face; }
      if (jump && s.onGround && !s.heldItem) { s.v.y = JUMP * (shopOwned.includes("spring-boots") ? 1.22 : 1); s.onGround = false; }
      s.v.y -= GRAVITY * dt;
      const next = { x: p.x + s.v.x * dt, z: p.z + s.v.z * dt };
      const stairwell = world.buildings.some((building) => {
        const stair = building.basementStairwell;
        return stair && p.x >= stair.x0 - .55 && p.x <= stair.x1 + .55 && p.z >= stair.z0 - .55 && p.z <= stair.z1 + .55;
      });
      const stepHeight = stairwell ? .82 : STEP;
      col.resolve(next, p.y + stepHeight, p.y + HEIGHT, RAD);
      resolveCarObstacles(next, p.y + stepHeight, p.y + HEIGHT, RAD, cars);
      resolveHelicopterObstacles(next, p.y + stepHeight, p.y + HEIGHT, RAD, helis);
      resolveAirVehicleObstacles(next, p.y + stepHeight, p.y + HEIGHT, RAD, airVehicles);
      resolveClosedDoors(next, p.y + stepHeight, p.y + HEIGHT, RAD, world, doorStatesRef.current);
      const pushInput = !s.heldItem && s.mode === "walk"
        ? { dx: next.x - p.x, dz: next.z - p.z, dt }
        : null;
      resolvePickupObstacles(next, p.y + stepHeight, p.y + HEIGHT, RAD, pickupItems, s.heldItem, pushInput);
      resolveCitizenObstacles(next, p.y + stepHeight, p.y + HEIGHT, RAD, citizensRef?.current || []);
      p.x = next.x; p.z = next.z;
      let ny = p.y + s.v.y * dt, ceiling = col.ceilingAt(p.x, p.z, p.y + HEIGHT - .05);
      if (ny + HEIGHT > ceiling && s.v.y > 0) { ny = ceiling - HEIGHT; s.v.y = 0; }
      const ground = col.groundAt(p.x, p.z, p.y, stepHeight, stairwell ? .22 : RAD);
      if (ny <= ground || (s.onGround && s.v.y <= 0 && ny - ground < stepHeight)) { ny = ground; s.v.y = 0; s.onGround = true; } else s.onGround = false;
      p.y = ny;
      if (p.y < -20) { p.set(...world.spawn); s.v.set(0, 0, 0); }
      if (!isMainlandLand(p.x, p.z) && !getIslandAt(p.x, p.z, marine.islands)) {
        p.y = -2.7; s.v.set(0, 0, 0); s.waterSwimBlend = 0; s.mode = "swim"; s.onGround = false;
        s.lastPrompt = ""; onMode("swim"); onPrompt("נכנסתם למים · חליפת צלילה הופעלה"); onHud("");
      }
      for (const item of pickupItems) {
        if (!item.thrown || item.carried) continue;
        const size = item.size || { width: .72, height: .58, depth: .64 };
        item.vy = (item.vy || 0) - 17 * dt;
        const next = { x: item.x + (item.vx || 0) * dt, z: item.z + (item.vz || 0) * dt };
        const proposed = { x: next.x, z: next.z };
        const radius = Math.max(size.width, size.depth) * .5;
        const ground = col.groundAt(next.x, next.z, item.y, STEP, radius) + .025;
        col.resolve(next, item.y, item.y + size.height, radius);
        resolvePickupObstacles(next, item.y, item.y + size.height, radius, pickupItems, item);
        const sideImpact = Math.hypot(next.x - proposed.x, next.z - proposed.z) > .035;
        const floor = pickupSupportHeight(next.x, next.z, item, pickupItems, ground, ground + 2.35, item.y + .12);
        item.x = next.x; item.z = next.z; item.y += item.vy * dt;
        const groundImpact = item.y <= floor && item.vy < -0.45;
        if (sideImpact && clock.elapsedTime - (item.lastImpactAt ?? -10) > .2) {
          item.impactAt = clock.elapsedTime + .0001;
          item.impactStrength = Math.min(1, .45 + Math.hypot(item.vx || 0, item.vz || 0) * .075);
          item.lastImpactAt = clock.elapsedTime;
          const struckPickup = pickupItems.find((other) => {
            if (other === item || other.carried || other.thrown) return false;
            const otherSize = other.size || { width: .72, height: .58, depth: .64 };
            const verticalOverlap = item.y < other.y + otherSize.height && item.y + size.height > other.y;
            return verticalOverlap
              && Math.abs(proposed.x - other.x) < (size.width + otherSize.width) * .5
              && Math.abs(proposed.z - other.z) < (size.depth + otherSize.depth) * .5;
          });
          if (struckPickup) {
            const speed = Math.hypot(item.vx || 0, item.vz || 0);
            const directionX = speed > .15 ? item.vx / speed : Math.sign(struckPickup.x - item.x);
            const directionZ = speed > .15 ? item.vz / speed : Math.sign(struckPickup.z - item.z);
            struckPickup.vx = directionX * Math.max(.8, speed * .2);
            struckPickup.vz = directionZ * Math.max(.8, speed * .2);
            struckPickup.vy = .72;
            struckPickup.thrown = true;
            struckPickup.impactAt = clock.elapsedTime + .0002;
            struckPickup.impactStrength = .48;
            struckPickup.lastImpactAt = clock.elapsedTime;
          }
          item.vx *= -.18; item.vz *= -.18;
        }
        if (item.y <= floor) {
          item.y = floor;
          if (groundImpact && clock.elapsedTime - (item.lastImpactAt ?? -10) > .2) {
            item.impactAt = clock.elapsedTime + .0001;
            item.impactStrength = Math.min(1, .4 + Math.abs(item.vy) * .12);
            item.lastImpactAt = clock.elapsedTime;
          }
          if (Math.abs(item.vy) > 1.25) item.vy = Math.abs(item.vy) * .22;
          else item.vy = 0;
          item.vx = (item.vx || 0) * .78; item.vz = (item.vz || 0) * .78;
          if (Math.hypot(item.vx, item.vz) < .18) { item.vx = 0; item.vz = 0; item.thrown = false; }
        } else {
          item.vx *= Math.pow(.985, dt * 60); item.vz *= Math.pow(.985, dt * 60);
        }
        item.face = Math.atan2(item.vx || 0, item.vz || 1);
      }
      if (throwAction && s.mode === "walk" && s.heldItem) {
        const item = s.heldItem;
        item.x = p.x + Math.sin(s.face) * 1.05;
        item.z = p.z + Math.cos(s.face) * 1.05;
        item.y = p.y + .18;
        item.vx = Math.sin(s.face) * 5.2 + s.v.x * .28;
        item.vz = Math.cos(s.face) * 5.2 + s.v.z * .28;
        item.vy = 3.1; item.thrown = true; item.carried = false; item.face = s.face;
        s.heldItem = null;
        if (heldItemRef) heldItemRef.current = null;
        onPrompt("זרקת את " + item.label + " · אפשר להרים שוב עם G");
        s.lastPrompt = "";
      }
      if (pickupAction && (s.mode === "walk" || s.mode === "cave") && (s.mode === "cave" || s.onGround)) {
        if (s.heldItem) {
          const item = s.heldItem, size = item.size || { width: .72, height: .58, depth: .64 };
          const drop = {
            x: p.x + Math.sin(s.face) * (.86 + size.depth * .5),
            z: p.z + Math.cos(s.face) * (.86 + size.depth * .5)
          };
          const radius = Math.max(size.width, size.depth) * .5;
          const ground = s.mode === "cave" ? CAVE_FLOOR_Y : col.groundAt(drop.x, drop.z, p.y, STEP, radius);
          col.resolve(drop, ground + .03, ground + size.height + .03, radius);
          const support = pickupSupportHeight(drop.x, drop.z, item, pickupItems, ground, ground + 2.35, p.y + .95);
          col.resolve(drop, support + .03, support + size.height + .03, radius);
          resolvePickupObstacles(drop, support + .03, support + size.height + .03, radius, pickupItems, item);
          resolveCitizenObstacles(drop, support + .03, support + size.height + .03, radius, citizensRef?.current || []);
          item.x = drop.x; item.z = drop.z; item.y = support + .025; item.face = s.face; item.carried = false;
          s.heldItem = null;
          if (heldItemRef) heldItemRef.current = null;
          onPrompt("הנחת את " + item.label);
        } else {
          let nearest = null, nearestDistance = 1.75;
          for (const item of pickupItems) {
            if (item.carried || item.thrown || (item.caveDiscoveryId && collectedCaveIds.includes(item.caveDiscoveryId)) || !isPortablePickup(item) || Math.abs(p.y - item.y) > .9) continue;
            const distance = Math.hypot(p.x - item.x, p.z - item.z);
            if (distance < nearestDistance) { nearest = item; nearestDistance = distance; }
          }
          if (nearest) {
            nearest.carried = true;
            s.heldItem = nearest;
            s.v.x = 0; s.v.z = 0;
            if (heldItemRef) heldItemRef.current = nearest;
            if (nearest.caveDiscoveryId) {
              const discovery = CAVE_DISCOVERIES.find((entry) => entry.id === nearest.caveDiscoveryId);
              if (discovery) onCaveCollect?.(discovery);
            }
            onPrompt("הרמת " + nearest.label + " · G להנחה");
          }
        }
        s.lastPrompt = "";
      }
      s.timer -= dt;
      if (s.mode === "walk" && (s.timer <= 0 || act || pickupAction)) {
        s.timer = .14; let best = -1, bestD = Infinity;
        world.interactables.forEach((it, i) => {
          if (it.type === "pickup") return;
          let x = it.x, y = it.y, z = it.z, radius = it.type === "heli" ? 4 : it.type === "boat" ? 5.5 : it.type === "jetSki" ? 7.4 : it.type === "sled" ? 3.8 : it.type === "car" ? 3.5 : it.type === "airVehicle" ? (it.id === "plane" ? 5.2 : 3.8) : it.type === "cable" ? 2.8 : it.type === "caveEntrance" ? 3.6 : (it.type === "basement" || it.type === "basementExit") ? 2.15 : it.type === "door" ? 2.7 : 1.8;
          if (it.type === "heli") { const item = helis[heliIndices.get(i)]; x = item.x; y = item.y; z = item.z; if (!item.grounded) return; }
          if (it.type === "car") { const item = cars[carIndices.get(i)]; x = item.x; y = item.y; z = item.z; }
          if (it.type === "airVehicle") { const item = airVehicles[airVehicleIndices.get(it.id)]; if (!item) return; x = item.x; y = item.y; z = item.z; }
          if (it.type === "sled") { const item = marine.sleds[sledIndices.get(i)]; if (!item) return; x = item.x; y = item.y; z = item.z; }
          if (it.type === "jetSki") { const item = marine.jetSkis[jetSkiIndices.get(i)]; if (!item) return; x = item.x; y = item.y; z = item.z; }
          if (Math.abs(p.y - y) > (it.type === "car" || it.type === "airVehicle" ? 1.8 : 1.2)) return;
          const d = Math.hypot(p.x - x, p.z - z); if (d < radius && d < bestD) { best = i; bestD = d; }
        });
        let nearestPickup = -1, nearestPickupD = 1.82;
        if (!s.heldItem) pickupItems.forEach((item, index) => {
          if (item.carried || (item.caveDiscoveryId && collectedCaveIds.includes(item.caveDiscoveryId)) || !isPortablePickup(item) || Math.abs(p.y - item.y) > .9) return;
          const distance = Math.hypot(p.x - item.x, p.z - item.z);
          if (distance < nearestPickupD) { nearestPickup = index; nearestPickupD = distance; }
        });
        s.nearPickup = nearestPickup;
        let nearestPerson = -1, nearestPersonD = 3.35;
        if (s.mode === "walk") {
          (citizensRef?.current || []).forEach((person, index) => {
            if (person.hidden || Math.abs(p.y - person.y) > 2.0) return;
            const d = Math.hypot(p.x - person.x, p.z - person.z);
            if (d < nearestPersonD) { nearestPerson = index; nearestPersonD = d; }
          });
        }
        let nearestWildlife = null, nearestWildlifeD = Infinity;
        const sneakingNow = !!inp.sneak || keys.has("KeyC") || keys.has("ControlLeft") || keys.has("ControlRight");
        if (s.mode === "walk") {
          (wildlifeRef?.current?.animals || []).forEach((animal) => {
            if (!animal || animal.caught || animal.fleeing || animal.mounted || (animal.type !== "deer" && animal.type !== "squirrel")) return;
            if (animal.type === "squirrel" && !sneakingNow) return;
            const d = Math.hypot(p.x - animal.x, p.z - animal.z);
            const vertical = Math.abs((p.y + 1.35) - (animal.y || 0));
            const reach = animal.type === "deer" ? 2.55 : 1.8;
            if (d < reach && vertical < 3.05 && d < nearestWildlifeD) {
              nearestWildlife = animal;
              nearestWildlifeD = d;
            }
          });
        }
        const palmIsland = marine.islands.find((island) => island.id === "palm");
        const nearIslandClaim = s.mode === "walk" && !!palmIsland && !wildlifeRef?.current?.islandClaimed
          && getIslandAt(p.x, p.z, marine.islands)?.id === "palm"
          && Math.hypot(p.x - palmIsland.x, p.z - palmIsland.z) < 7.5;
        // Give an entrance door priority over a nearby pedestrian or animal.
        let nearestDoor = -1, nearestDoorD = 2.7;
        world.interactables.forEach((item, index) => {
          if (item.type !== "door" || Math.abs(p.y - item.y) > 2.2) return;
          const distance = Math.hypot(p.x - item.x, p.z - item.z);
          if (distance < nearestDoorD) { nearestDoor = index; nearestDoorD = distance; }
        });
        let nearestParkRide = null, nearestParkRideD = Infinity;
        if (nearestDoor < 0) parkRides.forEach((ride) => {
          const distance = Math.hypot(p.x - ride.x, p.z - ride.z);
          if (Math.abs(p.y) < 1.4 && distance < ride.radius && distance < nearestParkRideD) {
            nearestParkRide = ride;
            nearestParkRideD = distance;
          }
        });
        if (nearestDoor >= 0) { best = nearestDoor; bestD = nearestDoorD; nearestPerson = -1; nearestParkRide = null; nearestWildlife = null; }
        else if (nearestWildlife && nearestWildlifeD < bestD && nearestWildlifeD < nearestPersonD) {
          best = -1; nearestPerson = -1; nearestParkRide = null;
        } else if (nearestParkRide && nearestParkRideD < bestD && nearestParkRideD < nearestPersonD) {
          best = -1; nearestPerson = -1;
        } else {
          nearestParkRide = null;
          if (nearestPerson >= 0 && nearestPersonD < bestD) best = -1;
        }
        s.nearParkRide = nearestParkRide;
        s.nearPerson = nearestPerson;
        s.nearWildlife = nearestWildlife;
        s.nearIslandClaim = nearIslandClaim;
        s.near = best;
        const person = nearestPerson >= 0 && best < 0 ? citizensRef.current[nearestPerson] : null;
        const it = best >= 0 ? world.interactables[best] : null, actionText = it ? (it.type === "door" && doorStatesRef.current[best] ? "לסגור דלת" : PROMPTS[it.type]) : "";
        const actionHint = nearestWildlife
          ? nearestWildlife.type === "deer" ? "F / פעולה — לעלות על האייל (התקרבו בשקט עם C)" : "C — להתכופף ולהתקרב · F — לתפוס את הסנאי בעדינות"
          : nearIslandClaim ? "F / פעולה — לכבוש את אי הדקלים"
            : person ? `F / פעולה — לדבר עם ${person.name}`
              : nearestParkRide ? `F / פעולה — לעלות על ${nearestParkRide.label}`
                : it && actionText ? `F / פעולה — ${actionText}` : "";
        const pickupHint = s.heldItem
          ? "G — להניח " + s.heldItem.label
          : nearestPickup >= 0 ? "G — להרים " + pickupItems[nearestPickup].label : "";
        const text = [actionHint, pickupHint].filter(Boolean).join(" · ");
        if (text !== s.lastPrompt) { s.lastPrompt = text; onPrompt(text); }
      }
      if (act && s.nearWildlife && s.mode === "walk" && s.onGround) {
        const animal = s.nearWildlife;
        if (animal.type === "deer") {
          animal.mounted = true;
          animal.fleeing = false;
          animal.fleeTimer = 0;
          s.deerRide = animal;
          s.deerRideTime = 0;
          s.mode = "deer-ride";
          s.v.set(0, 0, 0);
          p.set(animal.x, (animal.y || .02) + 1.18, animal.z);
          s.face = animal.yaw || 0;
          s.nearWildlife = null;
          s.lastPrompt = "";
          onMode("deer-ride");
          onHud("רכיבה על אייל · W/S לתנועה · A/D להיגוי · F לירידה");
          onPrompt("עליתם על האייל! החזיקו מעמד 8 שניות להשלמת המשימה");
        } else if (animal.type === "squirrel") {
          animal.caught = true;
          animal.fleeing = false;
          s.nearWildlife = null;
          onWildlifeEvent?.("squirrel-catch");
          onPrompt("תפסתם את הסנאי בעדינות! המשימה הושלמה");
          s.lastPrompt = "";
        }
      }
      if (act && s.nearIslandClaim && s.mode === "walk" && s.onGround) {
        wildlifeRef.current.islandClaimed = true;
        onWildlifeEvent?.("island");
        s.nearIslandClaim = false;
        onPrompt("האי נכבש! הדגל שלכם הונף באי הדקלים");
        s.lastPrompt = "";
      }
      if (act && s.nearParkRide && s.mode === "walk" && s.onGround) {
        const ride = s.nearParkRide;
        const pose = getParkRidePose(ride.type, ride.parkX, ride.parkZ, s.t, 0);
        s.parkRide = ride; s.parkRideStart = s.t; s.mode = "park-ride";
        s.v.set(0, 0, 0); p.set(pose.x, pose.y, pose.z); s.face = pose.yaw;
        s.nearParkRide = null; s.near = -1; s.lastPrompt = "";
        onMode("park-ride"); onPrompt("עליתם על " + ride.label + " · F לירידה");
        onHud(ride.label + " · F לירידה בטוחה");
      }
      if (act && s.nearPerson >= 0 && s.mode === "walk" && s.onGround) {
        const person = citizensRef?.current?.[s.nearPerson];
        if (person) {
          s.talkTarget = person.id; s.mode = "talk"; s.v.set(0, 0, 0); s.near = -1; s.nearPerson = -1;
          inp.keys.clear(); inp.joy = { x: 0, y: 0 };
          onPrompt(""); onHud(""); onMode("talk"); onTalk?.(person);
        }
      }
      if (act && s.near >= 0 && s.onGround && s.mode === "walk") {
        const it = world.interactables[s.near]; s.target = s.near; s.v.set(0, 0, 0); s.lastPrompt = ""; onPrompt("");
        if (it.type === "caveEntrance") {
          const entrance = CAVE_ENTRANCES.find((entry) => entry.id === it.entranceId);
          if (entrance) {
            p.set(entrance.insideX, CAVE_FLOOR_Y + .04, entrance.insideZ);
            s.v.set(0, 0, 0); s.mode = "cave"; s.onGround = true; s.lastPrompt = ""; s.hudTimer = 0;
            onMode("cave"); onHud("מערה סודית · הפנס נדלק · F לאיסוף תגלית או יציאה");
            onPrompt("נכנסתם למערה שמתחת לעיר. חפשו פריטים זוהרים.");
          }
        }
        else if (it.type === "sofa" || it.type === "swing") {
          p.set(it.x, it.y, it.z); s.sitY = it.y; s.face = it.face ?? 0; s.mode = "sit"; onMode("sit");
          onPrompt(it.type === "swing" ? "F — לרדת מהנדנדה" : "F — לקום");
        }
        else if (it.type === "slide") {
          s.activity = it; s.slideElapsed = 0; p.set(it.x, it.y + .7, it.z); s.face = 0;
          s.mode = "slide"; onMode("slide"); onPrompt("הגלישה התחילה!");
        }
        else if (it.type === "treadmill") {
          p.set(it.x, it.y, it.z); s.face = it.face ?? Math.PI; s.phase = 0; s.liftElapsed = 0;
          s.mode = "treadmill"; s.hudTimer = 0; onMode("treadmill"); onHud("הליכון פעיל · F לסיום");
          onPrompt("ריצה על ההליכון · F לעצירה");
        }
        else if (it.type === "weights") {
          p.set(it.x, it.y, it.z - .75); s.face = 0; s.liftElapsed = 0; bar.current = weightIndices.get(s.near);
          s.mode = "lift"; s.hudTimer = 0; onMode("lift"); onHud("אימון משקולות · F לסיום");
          onPrompt("האימון התחיל · F לסיום");
        }
        else if (it.type === "heli") { s.target = heliIndices.get(s.near); s.mode = "heli"; onSpeedChange?.(0); onMode("heli"); }
        else if (it.type === "car") {
          const vehicleIndex = carIndices.get(s.near);
          const vehicle = cars[vehicleIndex];
          if (vehicle?.isPolice && vehicle.officerPresent) {
            onPrompt("🚔 השוטר עדיין בניידת. אפשר להיכנס רק אחרי שהוא יוצא.");
          } else {
          s.target = vehicleIndex; s.mode = "car"; onSpeedChange?.(0); onMode("car");
          if (vehicle && !vehicle.isPolice && vehicle.kind !== "bus" && vehicle.kind !== "tank" && !vehicle.stolen && !wantedRef?.current?.active) {
            let witness = null, witnessDistance = 27;
            for (const person of citizensRef?.current || []) {
              if (person.hidden || Math.abs((person.y || 0) - (vehicle.y || 0)) > 3.2) continue;
              const distance = Math.hypot(person.x - vehicle.x, person.z - vehicle.z);
              if (distance < witnessDistance) { witness = person; witnessDistance = distance; }
            }
            const ownerName = witness?.name || vehicle.ownerName || "תושב העיר";
            const alertLine = "היי! זה הרכב שלי! עצור! אני מזעיק משטרה!";
            vehicle.ownerName = ownerName;
            vehicle.stolen = true;
            if (witness) {
              witness.wait = Math.max(witness.wait || 0, 1.4);
              witness.yaw = Math.atan2(vehicle.x - witness.x, vehicle.z - witness.z);
              witness.bubbleText = alertLine;
              witness.bubbleUntil = s.t + 4.1;
            }
            onNpcSpeak?.(witness || { id: "walker-7" }, alertLine);
            const forwardX = Math.sin(vehicle.yaw), forwardZ = Math.cos(vehicle.yaw);
            const policeUnits = [-1, 1].map((side, index) => {
              const policeX = vehicle.x - forwardX * 34 + Math.cos(vehicle.yaw) * side * 5.2;
              const policeZ = vehicle.z - forwardZ * 34 - Math.sin(vehicle.yaw) * side * 5.2;
              const police = makeCar(policeX, vehicle.y, policeZ, vehicle.yaw, "#f0f0e9", "suv");
              police.isPolice = true;
              police.health = 100; police.maxHealth = 100; police.lives = 3;
              police.sirenIndex = index;
              return police;
            });
            wantedRef.current = {
              active: true, elapsed: 0, farTimer: 0, caughtTimer: 0,
              units: policeUnits, victimCar: vehicle, ownerName
            };
            onPoliceStatus?.("🚨 " + ownerName + " צעק: " + alertLine + " המשטרה בדרך!");
            onPrompt(alertLine);
          } else {
            onPrompt(wantedRef?.current?.active
              ? "🚨 המשטרה עדיין בעקבותיך · התרחק מהניידות"
              : "F — לצאת מהרכב (רק בעצירה)");
          }
          }
        }
        else if (it.type === "boat") { s.target = boatIndices.get(s.near); s.mode = "boat"; s.v.set(0, 0, 0); onSpeedChange?.(0); onMode("boat"); onPrompt("הסירה מוכנה · W קדימה · S אחורה · A ימינה · D שמאלה"); }
        else if (it.type === "jetSki") { s.target = jetSkiIndices.get(s.near); s.mode = "jetSki"; s.v.set(0, 0, 0); onSpeedChange?.(0); onMode("jetSki"); onPrompt("אופנוע הים מוכן · W קדימה · S אחורה · A ימינה · D שמאלה"); }
        else if (it.type === "sled") { s.target = sledIndices.get(s.near); s.mode = "sled"; s.v.set(0, 0, 0); onSpeedChange?.(0); onMode("sled"); onHud("מזחלת שלג · W קדימה · S אחורה · A ימינה · D שמאלה · F ירידה בעצירה"); onPrompt("עליתם על המזחלת · סעו בזהירות בשלג"); }
        else if (it.type === "airVehicle") { s.target = airVehicleIndices.get(it.id); s.mode = "airVehicle"; onSpeedChange?.(0); onMode("airVehicle"); onPrompt(it.id === "plane" ? "מטוס · W/S תנועה · רווח להמראה · Shift להנמכה" : "טסלה מעופפת · W/S נסיעה · רווח לעלייה נמוכה · Shift לירידה"); }
        else if (it.type === "door") {
          const wasOpen = !!doorStatesRef.current[s.near];
          toggleDoor(s.near);
          s.lastPrompt = "";
          onPrompt(wasOpen ? "הדלת נסגרת" : "הדלת נפתחת");
        }
        else if (it.type === "basement" || it.type === "basementExit") {
          // Guaranteed F-key access complements the visible switchback staircase.
          p.set(it.toX, it.toY, it.toZ);
          s.v.set(0, 0, 0); s.onGround = true; s.near = -1; s.target = -1;
          s.mode = "walk"; onMode("walk");
          const entering = it.type === "basement";
          onPrompt(entering ? "נכנסתם למחסן · F ליד המדרגות לחזרה" : "חזרתם לקומת הקרקע");
          s.lastPrompt = entering ? "נכנסתם למחסן" : "";
        }
        else if (it.type === "elevator") {
          const elevatorId = Number(it.elevatorId), elevatorCar = elevatorCars[elevatorId];
          if (!elevatorCar) onPrompt("המעלית לא זמינה כרגע");
          else if (elevatorCar.occupant && elevatorCar.occupant !== "player") onPrompt("המעלית בשימוש — נסו שוב בעוד רגע");
          else {
            const layout = elevatorCar.layout;
            s.elevatorId = elevatorId;
            s.elevatorFloor = Math.max(-1, Math.min(layout.floors - 1, Math.floor(it.floor ?? 0)));
            elevatorCar.occupant = "player"; elevatorCar.y.current = s.elevatorFloor * 4; elevatorCar.moving.current = false;
            p.set(layout.x, s.elevatorFloor * 4 + .22, layout.z);
            s.mode = "elevator"; onMode("elevator");
            onElevatorMenu({ elevatorId, buildingName: layout.buildingName, floors: layout.floors, current: s.elevatorFloor });
          }
        }
        else if (it.type === "cable") {
          s.cableStation = Math.max(0, Math.min(CABLE_STATIONS.length - 1, it.stationId || 0));
          s.cableDescending = false; s.climbPhase = 0; s.climbVelocity = 0;
          p.set(it.x - .35, 0, it.z); s.face = Math.PI / 2;
          s.mode = "cable-ladder"; s.v.set(0, 0, 0);
          onMode("cable-ladder"); onPrompt("החזיקו ↑ / W כדי לטפס — הידיים והרגליים נעות יחד עם הסולם");
        }
      }
      if (root) { root.position.copy(p); root.rotation.set(0, s.face, 0); }
      s.phase += Math.hypot(s.v.x, s.v.z) * dt * 1.9;
      poseHuman(rig, { mode: s.heldItem ? "carry" : "walk", phase: s.phase, speed: Math.hypot(s.v.x, s.v.z), air: !s.onGround && !s.heldItem, t: s.t, dt });
      camTarget.set(p.x, p.y + 1.55, p.z);
    } else if (s.mode === "deer-ride") {
      const animal = s.deerRide;
      if (!animal) {
        s.mode = "walk"; onMode("walk"); onHud(""); onPrompt("");
      } else if (act) {
        animal.mounted = false;
        animal.fleeing = true;
        animal.fleeTimer = 2.6;
        p.set(animal.x + Math.cos(animal.yaw || 0) * .9, 0, animal.z - Math.sin(animal.yaw || 0) * .9);
        p.y = col.groundAt(p.x, p.z, .1, STEP, RAD);
        s.face = animal.yaw || 0;
        s.v.set(0, 0, 0);
        s.deerRide = null;
        s.mode = "walk";
        onMode("walk"); onHud(""); onPrompt("ירדתם מהאייל");
      } else {
        const riderSteer = -moveX;
        const forward = moveZ;
        animal.yaw = (animal.yaw || 0) + riderSteer * 1.25 * dt;
        const gallop = shift ? 7.2 : 4.15;
        const next = { x: animal.x + Math.sin(animal.yaw) * forward * gallop * dt, z: animal.z + Math.cos(animal.yaw) * forward * gallop * dt };
        const center = wildlifeRef?.current?.reserveCenter || { x: animal.homeX, z: animal.homeZ };
        const fromCenter = Math.hypot(next.x - center.x, next.z - center.z);
        if (fromCenter > 21.5) {
          const dx = next.x - center.x, dz = next.z - center.z;
          next.x = center.x + dx / fromCenter * 21.5;
          next.z = center.z + dz / fromCenter * 21.5;
        }
        col.resolve(next, animal.y || .02, (animal.y || .02) + 1.8, .46);
        animal.x = next.x; animal.z = next.z;
        animal.fleeing = false; animal.fleeTimer = 0;
        p.set(animal.x, (animal.y || .02) + 1.18, animal.z);
        s.face = animal.yaw;
        s.deerRideTime += dt;
        if (s.deerRideTime >= 8 && !animal.rideMissionAwarded) {
          animal.rideMissionAwarded = true;
          onWildlifeEvent?.("deer-ride");
          onPrompt("השלמתם את משימת רכיבה על אייל!");
          s.lastPrompt = "";
        }
        if (root) { root.position.copy(p); root.rotation.set(0, s.face, 0); }
        poseHuman(rig, { mode: "sit", phase: 0, speed: Math.abs(forward) * gallop, air: false, t: s.t, dt });
        camTarget.set(p.x, p.y + 1.45, p.z);
        camDist = 5.6; followYaw = s.face;
        s.hudTimer -= dt;
        if (s.hudTimer <= 0) { s.hudTimer = .35; onHud("רכיבה על אייל · W/S לתנועה · A/D להיגוי · F לירידה"); }
        onPrompt("רכיבה על אייל · " + Math.max(0, 8 - s.deerRideTime).toFixed(1) + " שניות להשלמה · F לירידה");
      }
    } else if (s.mode === "park-ride") {
      const ride = s.parkRide;
      if (!ride) {
        s.mode = "walk"; onMode("walk"); onHud(""); onPrompt("");
      } else if (act) {
        p.set(ride.exitX, 0, ride.exitZ);
        p.y = col.groundAt(p.x, p.z, .1, STEP, RAD);
        s.face = Math.PI; s.v.set(0, 0, 0); s.parkRide = null; s.nearParkRide = null;
        s.mode = "walk"; s.hudTimer = 0; onMode("walk"); onHud(""); onPrompt("ירדתם מהמתקן");
      } else {
        const pose = getParkRidePose(ride.type, ride.parkX, ride.parkZ, s.t, 0);
        p.set(pose.x, pose.y, pose.z); s.face = pose.yaw;
        if (root) { root.position.copy(p); root.rotation.set(pose.pitch || 0, pose.yaw, pose.roll || 0); }
        poseHuman(rig, { mode: "sit", phase: 0, speed: 0, air: false, t: s.t, dt });
        camTarget.set(p.x, p.y + 1.28, p.z);
        camDist = ride.type === "ferris" ? 7.2 : ride.type === "coaster" ? 6.4 : 4.8;
        followYaw = pose.yaw;
        s.hudTimer -= dt;
        if (s.hudTimer <= 0) { s.hudTimer = .25; onHud(ride.label + " · F לירידה"); }
        onPrompt("F / פעולה — לרדת מ" + ride.label);
      }
    } else if (s.mode === "talk") {
      const person = (citizensRef?.current || []).find((item) => item.id === s.talkTarget);
      s.v.set(0, 0, 0);
      if (!person) {
        s.mode = "walk"; s.talkTarget = null; onMode("walk");
      } else {
        s.face = Math.atan2(person.x - p.x, person.z - p.z);
        if (root) { root.position.copy(p); root.rotation.set(0, s.face, 0); }
        poseHuman(rig, { mode: "walk", phase: s.phase, speed: 0, air: false, t: s.t, dt });
        camTarget.set(p.x, p.y + 1.55, p.z); camDist = 4.8;
      }
    } else if (s.mode === "slide") {
      const activity = s.activity;
      s.slideElapsed += dt;
      const progress = THREE.MathUtils.clamp(s.slideElapsed / 1.55, 0, 1);
      if (activity) {
        p.x = activity.x;
        p.z = THREE.MathUtils.lerp(activity.z, activity.endZ, progress);
        p.y = THREE.MathUtils.lerp(activity.y + .7, 0, progress);
      }
      if (root) { root.position.copy(p); root.rotation.set(0, s.face, 0); }
      poseHuman(rig, { mode: "sit", phase: 0, speed: 0, air: false, t: s.t, dt });
      camTarget.set(p.x, p.y + 1.25, p.z);
      if (progress >= 1) {
        p.y = 0; s.activity = null; s.mode = "walk"; s.onGround = true; s.near = -1;
        onMode("walk"); onPrompt("");
      }
    } else if (s.mode === "treadmill") {
      if (act) {
        s.mode = "walk"; s.target = -1; s.near = -1; onMode("walk"); onPrompt(""); onHud("");
      } else {
        s.phase += dt * 7.2;
        if (root) { root.position.copy(p); root.rotation.set(0, s.face, 0); }
        poseHuman(rig, { mode: "walk", phase: s.phase, speed: 5.8, air: false, t: s.t, dt });
        camTarget.set(p.x, p.y + 1.55, p.z);
        s.hudTimer -= dt;
        if (s.hudTimer <= 0) { s.hudTimer = .5; onHud("הליכון פעיל · ריצה במקום · F לעצירה"); }
      }
    } else if (s.mode === "sit" || s.mode === "lift") {
      if (s.mode === "lift") {
        s.liftElapsed += dt;
        s.hudTimer -= dt;
        if (s.hudTimer <= 0) { s.hudTimer = .5; onHud(`אימון משקולות · ${Math.floor(s.liftElapsed / 2.6)} חזרות · F לסיום`); }
      }
      if (act || (s.mode === "sit" && (Math.hypot(moveX, moveZ) > .3 || jump))) {
        if (s.mode === "sit") { p.x += Math.sin(s.face) * .8; p.z += Math.cos(s.face) * .8; p.y = s.sitY; }
        bar.current = -1; s.mode = "walk"; s.target = -1; onMode("walk"); onPrompt(""); onHud("");
      }
      if (root) { root.position.copy(p); root.rotation.set(0, s.face, 0); }
      poseHuman(rig, { mode: s.mode, phase: 0, speed: 0, air: false, t: s.t, dt });
      camTarget.set(p.x, p.y + (s.mode === "sit" ? 1.1 : 1.55), p.z);
    } else if (s.mode === "car") {
      const car = cars[s.target];
      if (!car) { s.mode = "walk"; onMode("walk"); }
      else {
        stepCar(car, { throttle: moveZ, steer: steerX, brake: shift || jump }, dt, carEnv);
        onSpeedChange?.(car.speed);
        if (act && Math.abs(car.speed) < 1.35) {
          const exit = vehicleExitPoint(car.x, car.z, car.yaw, 1.65, marine.islands, -1);
          p.set(exit.x, 0, exit.z); p.y = terrainGround(p.x, p.z, car.y + .4, .7, RAD); col.resolve(p, p.y + STEP, p.y + HEIGHT, RAD);
          s.face = car.yaw; s.mode = "walk"; onMode("walk"); s.target = -1; onSpeedChange?.(0); onPrompt(""); onHud("");
        } else {
          temp.e.set(0, car.yaw, 0, "YXZ"); temp.q.setFromEuler(temp.e);
          if (root) { root.position.copy(temp.v.set(-.34, .52, .22).applyQuaternion(temp.q).add(new THREE.Vector3(car.x, car.y, car.z))); root.rotation.set(0, car.yaw, 0); }
          poseHuman(rig, { mode: "car", phase: 0, speed: 0, air: false, t: s.t, dt });
          p.set(car.x, car.y, car.z); camTarget.set(car.x, car.y + 1.65, car.z); camDist = s.carDist; followYaw = car.yaw;
          s.hudTimer -= dt; if (s.hudTimer <= 0) { s.hudTimer = .2; onHud("רכב · W קדימה · S אחורה · A ימינה · D שמאלה · Shift בלימה"); }
        }
      }
    } else if (s.mode === "boat") {
      const boat = boats[s.target];
      if (!boat) { s.mode = "walk"; s.target = -1; onMode("walk"); }
      else {
        const throttle = Math.max(-1, Math.min(1, moveZ));
        if (jump) boat.speed *= Math.exp(-6 * dt);
        else if (Math.abs(throttle) > .025) boat.speed += throttle * 6.2 * dt;
        else boat.speed *= Math.exp(-.72 * dt);
        boat.speed = THREE.MathUtils.clamp(boat.speed, -4.5, 19.5);
        onSpeedChange?.(boat.speed);
        boat.steering += (steerX - boat.steering) * (1 - Math.exp(-3.8 * dt));
        boat.yaw += boat.steering * .82 * Math.min(1, Math.abs(boat.speed) / 3.5) * dt * Math.sign(boat.speed || 1);
        const nx = boat.x + Math.sin(boat.yaw) * boat.speed * dt, nz = boat.z + Math.cos(boat.yaw) * boat.speed * dt;
        const coastNow = Math.max(Math.abs(boat.x), Math.abs(boat.z));
        const coastNext = Math.max(Math.abs(nx), Math.abs(nz));
        const islandAtNext = getIslandAt(nx, nz, marine.islands);
        const rememberedDock = boat.dockIsland && boat.speed >= 0
          ? marine.islands.find((item) => item.id === boat.dockIsland &&
            Math.hypot((boat.x - item.x) / (item.rx * .96), (boat.z - item.z) / (item.rz * .96)) <= 1.18)
          : null;
        const shoreDock = boat.speed >= 0 ? nearestIslandShore(nx, nz, marine.islands, 1.14) : null;
        const dockIsland = islandAtNext || rememberedDock || shoreDock;
        // Keep the boat from pushing inland, but let it travel along the shoreline.
        if (isMainlandLand(nx, nz) && coastNext < coastNow) { boat.dockIsland = null; boat.speed *= .2; }
        else if (dockIsland) { boat.dockIsland = dockIsland.id; boat.speed *= .18; }
        else { boat.dockIsland = null; boat.x = THREE.MathUtils.clamp(nx, -1050, 1050); boat.z = THREE.MathUtils.clamp(nz, -1050, 1050); }
        boat.y = getWaterHeight(boat.x, boat.z, s.t);
        p.set(boat.x, boat.y + .36, boat.z);
        const race = boatRaceRef?.current;
        const startPoint = BOAT_RACE_COURSE[0];
        const nearRaceStart = Math.hypot(boat.x - startPoint.x, boat.z - startPoint.z) < 30;
        let raceJustStarted = false;
        if (act && race && !race.active && Math.abs(boat.speed) < 1.2 && nearRaceStart) {
          race.active = true; race.checkpoint = 1; race.elapsed = 0; raceJustStarted = true;
          onPrompt("התחלתם תחרות שיט! עברו דרך המצופים לפי הסדר.");
        }
        if (race?.active) {
          race.elapsed += dt;
          const checkpoint = BOAT_RACE_COURSE[race.checkpoint];
          if (checkpoint && Math.hypot(boat.x - checkpoint.x, boat.z - checkpoint.z) < 18) {
            if (race.checkpoint >= BOAT_RACE_COURSE.length - 1) {
              const finishedTime = race.elapsed;
              race.active = false; race.checkpoint = 1; race.elapsed = 0;
              onBoatRaceFinish?.(finishedTime);
              onPrompt("סיימתם את תחרות השיט! קיבלתם 60 נקודות.");
            } else {
              race.checkpoint += 1;
              onPrompt("מעולה! עברתם מצוף. המשיכו אל המצוף הבא.");
            }
          }
        }
        if (act && !raceJustStarted && !race?.active && Math.abs(boat.speed) < 1.2) {
          const island = marine.islands.find((item) => item.id === boat.dockIsland)
            || getIslandAt(boat.x, boat.z, marine.islands)
            || nearestIslandShore(boat.x, boat.z, marine.islands, 1.18);
          if (island) {
            const landing = islandBeachLandingPoint(island, boat.x, boat.z, marine.islands);
            p.set(landing.x, .28, landing.z);
            col.resolve(p, p.y + STEP, p.y + HEIGHT, RAD);
            s.face = landing.face; s.onGround = true; s.near = -1;
            s.mode = "walk"; onMode("walk"); onPrompt("ירדתם לחוף של " + island.name);
          }
          else if (isNearMainlandShore(boat.x, boat.z)) {
            const landing = mainlandBeachLandingPoint(boat.x, boat.z);
            p.set(landing.x, terrainGround(landing.x, landing.z, 0, .7, RAD), landing.z);
            col.resolve(p, p.y + STEP, p.y + HEIGHT, RAD);
            s.face = landing.face; s.onGround = true; s.near = -1;
            s.mode = "walk"; onMode("walk"); onPrompt("ירדתם לחוף העיר בצד שבו עצרתם");
          }
          else { p.y = -2.7; s.mode = "swim"; onMode("swim"); onPrompt("נכנסתם למים · מצב צלילה הופעל"); }
          boat.dockIsland = null; boat.speed = 0; s.target = -1; s.v.set(0, 0, 0); onSpeedChange?.(0); onHud("");
        } else {
          temp.e.set(0, boat.yaw, 0, "YXZ"); temp.q.setFromEuler(temp.e);
          if (root) { root.position.copy(temp.v.set(0, .55, -.25).applyQuaternion(temp.q).add(new THREE.Vector3(boat.x, boat.y, boat.z))); root.rotation.set(0, boat.yaw, 0); }
          poseHuman(rig, { mode: "car", phase: 0, speed: 0, air: false, t: s.t, dt });
          camTarget.set(boat.x, boat.y + 2.1, boat.z); camDist = 8; followYaw = boat.yaw;
          s.hudTimer -= dt;
          if (s.hudTimer <= 0) {
            s.hudTimer = .2;
            if (race?.active) onHud("תחרות שיט · מצוף " + race.checkpoint + "/" + (BOAT_RACE_COURSE.length - 1) + " · " + Math.floor(race.elapsed) + " שניות · W/A/S/D להיגוי");
            else onHud("סירה · W/S קדימה ואחורה · A ימינה · D שמאלה · F ירידה בעצירה");
          }
          if (race?.active) onPrompt("תחרות שיט פעילה · עברו דרך מצוף " + race.checkpoint);
          else if (Math.abs(boat.speed) < 1.2 && nearRaceStart) onPrompt("F / פעולה — להתחיל תחרות שיט · או להתרחק כדי לרדת");
          else onPrompt(Math.abs(boat.speed) < 1.2 ? "F / פעולה — לרדת מהסירה" : "עצרו את הסירה כדי לרדת");
        }
      }
    } else if (s.mode === "jetSki") {
      const jetSki = marine.jetSkis[s.target];
      if (!jetSki) { s.mode = "walk"; s.target = -1; onMode("walk"); onHud(""); }
      else {
        const throttle = Math.max(-1, Math.min(1, moveZ));
        if (jump) jetSki.speed *= Math.exp(-7.5 * dt);
        else if (Math.abs(throttle) > .025) jetSki.speed += throttle * 8.4 * dt;
        else jetSki.speed *= Math.exp(-.68 * dt);
        jetSki.speed = THREE.MathUtils.clamp(jetSki.speed, -3.8, 25);
        onSpeedChange?.(jetSki.speed);
        jetSki.steering += (steerX - jetSki.steering) * (1 - Math.exp(-5.2 * dt));
        jetSki.yaw += jetSki.steering * 1.12 * Math.min(1, Math.abs(jetSki.speed) / 3.2) * dt * Math.sign(jetSki.speed || 1);
        const nx = THREE.MathUtils.clamp(jetSki.x + Math.sin(jetSki.yaw) * jetSki.speed * dt, -1050, 1050);
        const nz = THREE.MathUtils.clamp(jetSki.z + Math.cos(jetSki.yaw) * jetSki.speed * dt, -1050, 1050);
        const islandAtNext = getIslandAt(nx, nz, marine.islands);
        const islandShore = islandAtNext || nearestIslandShore(nx, nz, marine.islands, 1.12);
        if (islandAtNext) {
          jetSki.dockIsland = islandAtNext.id;
          jetSki.speed *= .2;
        } else if (islandShore && !isMainlandLand(nx, nz)) {
          jetSki.x = nx; jetSki.z = nz;
          jetSki.dockIsland = islandShore.id;
          jetSki.speed *= .35;
        } else if (!isMainlandLand(nx, nz)) {
          jetSki.x = nx; jetSki.z = nz;
          jetSki.dockIsland = null;
        } else {
          jetSki.dockIsland = null;
          jetSki.speed *= .2;
        }
        jetSki.y = getWaterHeight(jetSki.x, jetSki.z, s.t);
        p.set(jetSki.x, jetSki.y + .47, jetSki.z);
        if (act && Math.abs(jetSki.speed) < 1.15) {
          const island = marine.islands.find((item) => item.id === jetSki.dockIsland)
            || getIslandAt(jetSki.x, jetSki.z, marine.islands)
            || nearestIslandShore(jetSki.x, jetSki.z, marine.islands, 1.18);
          if (island) {
            const landing = islandBeachLandingPoint(island, jetSki.x, jetSki.z, marine.islands);
            p.set(landing.x, .28, landing.z);
            s.face = landing.face;
            onPrompt("ירדתם לחוף של " + island.name);
          } else {
            p.set(jetSki.landX, .2, jetSki.landZ);
            s.face = jetSki.yaw;
            onPrompt("ירדתם מאופנוע הים אל החוף");
          }
          col.resolve(p, p.y + STEP, p.y + HEIGHT, RAD);
          s.onGround = true; s.near = -1;
          s.mode = "walk"; s.target = -1; s.v.set(0, 0, 0); onSpeedChange?.(0);
          onMode("walk"); onHud("");
        } else {
          temp.e.set(0, jetSki.yaw, 0, "YXZ"); temp.q.setFromEuler(temp.e);
          if (root) { root.position.copy(temp.v.set(0, .57, -.36).applyQuaternion(temp.q).add(new THREE.Vector3(jetSki.x, jetSki.y, jetSki.z))); root.rotation.set(0, jetSki.yaw, 0); }
          poseHuman(rig, { mode: "car", phase: 0, speed: 0, air: false, t: s.t, dt });
          camTarget.set(jetSki.x, jetSki.y + 1.7, jetSki.z); camDist = 6.2; followYaw = jetSki.yaw;
          s.hudTimer -= dt;
          if (s.hudTimer <= 0) { s.hudTimer = .2; onHud("אופנוע ים · W קדימה · S אחורה · A ימינה · D שמאלה · רווח בלימה"); }
          onPrompt(Math.abs(jetSki.speed) < 1.15 ? "F / פעולה — לרדת מאופנוע הים" : "האטו כדי לרדת מאופנוע הים");
        }
      }
    } else if (s.mode === "sled") {
      const sled = marine.sleds[s.target];
      if (!sled) { s.mode = "walk"; s.target = -1; onMode("walk"); onHud(""); }
      else {
        const throttle = Math.max(-1, Math.min(1, moveZ));
        if (jump) sled.speed *= Math.exp(-5.5 * dt);
        else if (Math.abs(throttle) > .025) sled.speed += throttle * 5.2 * dt;
        else sled.speed *= Math.exp(-1.05 * dt);
        sled.speed = THREE.MathUtils.clamp(sled.speed, -2.8, 13.5);
        onSpeedChange?.(sled.speed);
        sled.steering += (steerX - sled.steering) * (1 - Math.exp(-4.2 * dt));
        sled.yaw += sled.steering * 1.18 * Math.min(1, Math.abs(sled.speed) / 2.6) * dt * Math.sign(sled.speed || 1);
        const nx = sled.x + Math.sin(sled.yaw) * sled.speed * dt;
        const nz = sled.z + Math.cos(sled.yaw) * sled.speed * dt;
        if (getIslandAt(nx, nz, marine.islands)?.id === sled.islandId) { sled.x = nx; sled.z = nz; }
        else sled.speed *= .18;
        p.set(sled.x, .28, sled.z);
        if (act && Math.abs(sled.speed) < 1.1) {
          const exit = vehicleExitPoint(sled.x, sled.z, sled.yaw, 1.35, marine.islands, -1);
          p.set(exit.x, .28, exit.z); s.mode = "walk"; s.target = -1; s.v.set(0, 0, 0); onSpeedChange?.(0); s.onGround = true;
          onMode("walk"); onHud(""); onPrompt("ירדתם מהמזחלת באי השלג");
        } else {
          temp.e.set(0, sled.yaw, 0, "YXZ"); temp.q.setFromEuler(temp.e);
          if (root) { root.position.copy(temp.v.set(0, .62, -.35).applyQuaternion(temp.q).add(new THREE.Vector3(sled.x, .28, sled.z))); root.rotation.set(0, sled.yaw, 0); }
          poseHuman(rig, { mode: "car", phase: 0, speed: 0, air: false, t: s.t, dt });
          camTarget.set(sled.x, 2.05, sled.z); camDist = 7.2; followYaw = sled.yaw;
          s.hudTimer -= dt;
          if (s.hudTimer <= 0) { s.hudTimer = .22; onHud("מזחלת שלג · W קדימה · S אחורה · A ימינה · D שמאלה · רווח בלימה"); }
          onPrompt(Math.abs(sled.speed) < 1.1 ? "F / פעולה — לרדת מהמזחלת" : "האטו כדי לרדת מהמזחלת");
        }
      }
    } else if (s.mode === "swim") {
      // Underwater movement defaults to upright walking. Holding Shift blends into a surface-swim stroke.
      s.waterSwimBlend = THREE.MathUtils.damp(s.waterSwimBlend || 0, shift ? 1 : 0, 5.5, dt);
      const swimBlend = s.waterSwimBlend;
      const worldMove = cameraRelativeMove(moveX, moveZ, s.yaw);
      const speed = THREE.MathUtils.lerp(3.35, 5.35, swimBlend);
      s.v.x += (worldMove.x * speed - s.v.x) * (1 - Math.exp(-4.5 * dt));
      s.v.z += (worldMove.z * speed - s.v.z) * (1 - Math.exp(-4.5 * dt));
      p.x += s.v.x * dt; p.z += s.v.z * dt;
      const surfaceHeight = getWaterHeight(p.x, p.z, s.t);
      const targetHeight = THREE.MathUtils.lerp(-2.7, surfaceHeight + .12, swimBlend);
      const vertical = (jump ? 1 : 0) - (inp.down ? 1 : 0);
      if (vertical) p.y = THREE.MathUtils.clamp(p.y + vertical * 3.2 * dt, -22, surfaceHeight + .16);
      else p.y += (targetHeight - p.y) * (1 - Math.exp(-2.7 * dt));
      if (Math.hypot(worldMove.x, worldMove.z) > .1) {
        const target = Math.atan2(worldMove.x, worldMove.z); let delta = target - s.face;
        delta = Math.atan2(Math.sin(delta), Math.cos(delta)); s.face += delta * (1 - Math.exp(-4 * dt)); followYaw = s.face;
      }
      let nearestDolphin=-1,nearestDolphinDistance=4.2;
      marine.dolphins.forEach((d,index)=>{
        if(!d.active||d.ridden)return;
        const distance=Math.hypot(p.x-d.x,p.z-d.z);
        if(distance<nearestDolphinDistance&&Math.abs(p.y-d.y)<3.2){nearestDolphin=index;nearestDolphinDistance=distance;}
      });
      if(nearestDolphin>=0){
        const dolphin=marine.dolphins[nearestDolphin];
        onPrompt("F / פעולה — לעלות על הדולפין");
        if(act){
          dolphin.ridden=true; dolphin.active=true;
          s.target=nearestDolphin; s.mode="dolphin"; s.face=dolphin.yaw;
          p.set(dolphin.x,dolphin.y+(dolphin.leapHeight || 0)+1.05,dolphin.z); s.v.set(0,0,0);
          onMode("dolphin"); onHud("רכיבה על דולפין · W קדימה · S אחורה · A ימינה · D שמאלה · F לרדת");
          onPrompt("עליתם על הדולפין! אפשר לכוון אותו עם W A S D");
        }
      } else onPrompt("");
      if(s.mode==="swim"){
      const island = getIslandAt(p.x, p.z, marine.islands);
      if (island) { p.y = .28; s.v.set(0, 0, 0); s.mode = "walk"; s.onGround = true; s.lastPrompt = ""; onMode("walk"); onHud(""); onPrompt("הגעתם אל " + island.name); }
      else if (isMainlandLand(p.x, p.z)) { p.y = .2; s.v.set(0, 0, 0); s.mode = "walk"; s.onGround = true; s.lastPrompt = ""; onMode("walk"); onHud(""); onPrompt("חזרתם לחוף העיר"); }
      else {
        if (root) { root.position.copy(p); root.rotation.set(0, s.face, 0); }
        s.phase += Math.hypot(s.v.x, s.v.z) * dt * THREE.MathUtils.lerp(1.35, 1.05, swimBlend);
        poseHuman(rig, { mode: "water", phase: s.phase, speed: Math.hypot(s.v.x, s.v.z), swimBlend, air: false, t: s.t, dt });
        camTarget.set(p.x, p.y + THREE.MathUtils.lerp(1.45, .45, swimBlend), p.z);
        camDist = THREE.MathUtils.lerp(6.2, 4.9, swimBlend); followYaw = s.face;
        s.hudTimer -= dt;
        if (s.hudTimer <= 0) { s.hudTimer = .35; onHud("הליכה במים · Shift לשחייה על פני המים · רווח לעלייה · כפתור ירידה לצלילה עמוקה"); }
      }
      }
    } else if (s.mode === "dolphin") {
      const dolphin=marine.dolphins[s.target];
      if(!dolphin){
        s.mode="swim"; s.target=-1; onMode("swim");
      } else if(act){
        dolphin.ridden=false; dolphin.active=true;
        p.set(dolphin.x-Math.sin(dolphin.yaw)*1.4,dolphin.y,dolphin.z-Math.cos(dolphin.yaw)*1.4);
        s.mode="swim"; s.target=-1; s.v.set(0,0,0);
        onMode("swim"); onHud("צלילה · W/A/S/D לשחייה · רווח לעלייה · Shift להעמקה");
        onPrompt("ירדתם מהדולפין");
      } else {
        if(jump)dolphin.speed*=Math.exp(-5*dt);
        else if(Math.abs(moveZ)>.025)dolphin.speed+=moveZ*5.8*dt;
        else dolphin.speed*=Math.exp(-.9*dt);
        dolphin.speed=THREE.MathUtils.clamp(dolphin.speed,-3.2,12);
        dolphin.yaw+=steerX*1.35*Math.min(1,Math.abs(dolphin.speed)/2.8)*dt*Math.sign(dolphin.speed||1);
        const nx=dolphin.x+Math.sin(dolphin.yaw)*dolphin.speed*dt;
        const nz=dolphin.z+Math.cos(dolphin.yaw)*dolphin.speed*dt;
        if(!getIslandAt(nx,nz,marine.islands)&&!isMainlandLand(nx,nz)){
          dolphin.x=THREE.MathUtils.clamp(nx,-1050,1050);
          dolphin.z=THREE.MathUtils.clamp(nz,-1050,1050);
        } else dolphin.speed*=.2;
        dolphin.y=getWaterHeight(dolphin.x,dolphin.z,s.t)-.38+(jump?Math.sin(s.t*8)*.18:0);
        p.set(dolphin.x,dolphin.y+(dolphin.leapHeight || 0)+1.05,dolphin.z); s.face=dolphin.yaw;
        if(root){root.position.set(dolphin.x,dolphin.y+.48,dolphin.z);root.rotation.set(0,dolphin.yaw,0);}
        poseHuman(rig,{mode:"car",phase:0,speed:0,air:false,t:s.t,dt});
        camTarget.set(p.x,p.y+.25,p.z); camDist=6.3; followYaw=dolphin.yaw;
        s.hudTimer-=dt;
        if(s.hudTimer<=0){s.hudTimer=.25;onHud("רכיבה על דולפין · W קדימה · S אחורה · A ימינה · D שמאלה · רווח לבלימה");}
        onPrompt("F / פעולה — לרדת מהדולפין");
      }
    } else if (s.mode === "airVehicle") {
      const vehicle = airVehicles[s.target];
      if (!vehicle) { s.mode = "walk"; onMode("walk"); }
      else {
        const lift = (jump ? 1 : 0) - (shift || inp.down ? 1 : 0);
        stepAirVehicle(vehicle, { throttle: moveZ, steer: steerX, lift, piloted: true }, dt, airEnv);
        onSpeedChange?.(vehicle.speed);
        const canExit = canExitAirVehicle(vehicle, airEnv.ground);
        if (act && canExit) {
          const exit = vehicleExitPoint(vehicle.x, vehicle.z, vehicle.yaw, 2.8, marine.islands, -1);
          p.set(exit.x, 0, exit.z);
          p.y = terrainGround(p.x, p.z, vehicle.y, .8, .55);
          col.resolve(p, p.y + STEP, p.y + HEIGHT, RAD);
          resolveCarObstacles(p, p.y + STEP, p.y + HEIGHT, RAD, cars);
          resolveHelicopterObstacles(p, p.y + STEP, p.y + HEIGHT, RAD, helis);
          resolveAirVehicleObstacles(p, p.y + STEP, p.y + HEIGHT, RAD, airVehicles, vehicle);
          s.face = vehicle.yaw; s.mode = "walk"; s.target = -1; s.v.set(0, 0, 0); onSpeedChange?.(0);
          onMode("walk"); onPrompt(""); onHud("");
        } else {
          temp.e.set(vehicle.pitch || 0, vehicle.yaw, vehicle.roll || 0, "YXZ"); temp.q.setFromEuler(temp.e);
          if (root) { root.position.copy(temp.v.set(0, .7, .18).applyQuaternion(temp.q).add(new THREE.Vector3(vehicle.x, vehicle.y, vehicle.z))); root.quaternion.copy(temp.q); }
          poseHuman(rig, { mode: "car", phase: 0, speed: 0, air: false, t: s.t, dt });
          p.set(vehicle.x, vehicle.y, vehicle.z);
          camTarget.set(vehicle.x, vehicle.y + 2.35, vehicle.z); camDist = s.airDist; followYaw = vehicle.yaw;
          s.hudTimer -= dt;
          if (s.hudTimer <= 0) {
            s.hudTimer = .2;
            const label = vehicle.id === "plane" ? "מטוס" : "טסלה מעופפת";
            onHud(label + " · W/S קדימה ואחורה · A ימינה · D שמאלה · רווח עלייה · Shift הנמכה");
          }
          onPrompt(canExit ? "F / פעולה — לצאת מכלי הטיס" : "כדי לצאת: להנמיך ולעצור");
        }
      }
    } else if (s.mode === "heli") {
      const heli = helis[s.target];
      if (!heli) { s.mode = "walk"; onMode("walk"); }
      else {
        const lift = (jump ? 1 : 0) - (shift || inp.down ? 1 : 0);
        stepHeli(heli, { fwd: moveZ, turn: steerX, lift, piloted: true }, dt, heliEnv);
        onSpeedChange?.(Math.hypot(heli.vx || 0, heli.vz || 0));
        if (act && canExitHeli(heli)) {
          const exitDistance = 2.6 * (heli.scale || 1);
          const exit = vehicleExitPoint(heli.x, heli.z, heli.yaw, exitDistance, marine.islands, 1);
          p.set(exit.x, 0, exit.z);
          p.y = terrainGround(p.x, p.z, heli.y + .5, .6, Math.max(.2, (heli.radius || 1) * .6));
          s.face = heli.yaw; s.mode = "walk"; onMode("walk"); s.target = -1; onSpeedChange?.(0); onPrompt("");
        }
        else {
          temp.e.set(heli.pitch, heli.yaw, heli.roll, "YXZ"); temp.q.setFromEuler(temp.e);
          if (root) { root.position.copy(new THREE.Vector3(0, .69, .5).applyQuaternion(temp.q).add(temp.v.set(heli.x, heli.y, heli.z))); root.quaternion.copy(temp.q); }
          poseHuman(rig, { mode: "heli", phase: 0, speed: 0, air: false, t: s.t, dt });
          p.set(heli.x, heli.y, heli.z); camTarget.set(heli.x, heli.y + 2, heli.z); camDist = s.heliDist; followYaw = heli.yaw;
          s.hudTimer -= dt; if (s.hudTimer <= 0) { s.hudTimer = .2; onHud("מסוק · W/S קדימה ואחורה · A ימינה · D שמאלה · רווח לעלייה · Shift לירידה"); }
          onPrompt(canExitHeli(heli) ? "F / פעולה — לצאת מהמסוק" : "");
        }
      }
    }
    const chase = wantedRef?.current;
    if (chase?.active) {
      chase.elapsed += dt;
      for (const police of chase.units || []) {
        const dx = p.x - police.x, dz = p.z - police.z;
        const distance = Math.hypot(dx, dz);
        const desiredYaw = Math.atan2(dx, dz);
        const yawDifference = Math.atan2(Math.sin(desiredYaw - police.yaw), Math.cos(desiredYaw - police.yaw));
        const steering = Math.max(-1, Math.min(1, yawDifference * 1.75));
        stepCar(police, { throttle: distance > 5 ? .94 : .28, steer: steering, brake: false }, dt, carEnv);
      }
      let nearestPolice = Infinity, nearestHeight = Infinity;
      for (const police of chase.units || []) {
        const distance = Math.hypot(p.x - police.x, p.z - police.z);
        if (distance < nearestPolice) {
          nearestPolice = distance;
          nearestHeight = Math.abs(p.y - police.y);
        }
      }
      const captureRange = s.mode === "car" ? 6.1 : 3.8;
      if (nearestPolice < captureRange && nearestHeight < 4.2) chase.caughtTimer += dt;
      else chase.caughtTimer = Math.max(0, chase.caughtTimer - dt * 1.5);

      if (chase.caughtTimer > 1.05) {
        const pursuedCar = cars[s.target];
        if (s.mode === "car" && pursuedCar) {
          const exit = vehicleExitPoint(pursuedCar.x, pursuedCar.z, pursuedCar.yaw, 1.65, marine.islands, -1);
          p.set(exit.x, 0, exit.z);
          p.y = terrainGround(p.x, p.z, pursuedCar.y + .4, .7, RAD);
          pursuedCar.speed = 0;
          pursuedCar.stolen = false;
        }
        s.mode = "walk"; s.target = -1; s.near = -1; s.v.set(0, 0, 0); s.onGround = true;
        chase.active = false; chase.units = []; chase.victimCar = null;
        onMode("walk"); onHud("");
        onPrompt("🚔 המשטרה תפסה אותך! הרכב הוחזר לבעליו.");
        onPoliceStatus?.("🚔 תפסו אותך! הרכב הוחזר לבעליו.");
      } else {
        chase.farTimer = nearestPolice > 72 ? chase.farTimer + dt : Math.max(0, chase.farTimer - dt * .7);
        if (chase.farTimer > 5.2 || chase.elapsed > 65) {
          chase.active = false; chase.units = [];
          onHud("");
          onPrompt("המרדף הסתיים — הצלחת להתרחק מהמשטרה!");
          onPoliceStatus?.("✅ הצלחת להתחמק מהמשטרה!");
        }
      }
    }

    helis.forEach((heli, i) => { if (!(s.mode === "heli" && i === s.target) && heli.rotor > 0) stepHeli(heli, { fwd: 0, turn: 0, lift: 0, piloted: false }, dt, heliEnv); });
    airVehicles.forEach((vehicle, i) => { if (!(s.mode === "airVehicle" && i === s.target)) stepAirVehicle(vehicle, { throttle: 0, steer: 0, lift: 0, piloted: false }, dt, airEnv); });
    if (followYaw !== null && performance.now() / 1000 - inp.lastDrag > 1.2) { let d = followYaw - s.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); s.yaw += d * (1 - Math.exp(-2.5 * dt)); }
    const mall = (world.landmarks || []).find((place) => place.type === "mall");
    const insideMall = !!mall && s.mode === "walk" && Math.abs(p.x - mall.x) < 10.0 && Math.abs(p.z - mall.z) < 9.8 && p.y > -.1 && p.y < 7.0;
    if (insideMall) {
      camTarget.y = p.y + 1.42;
      camDist = Math.min(camDist, 4.1);
    }
    const underwaterView=s.mode==="swim"||s.mode==="dolphin";
    const cameraPitch=underwaterView?-0.1:s.pitch;
    const back = new THREE.Vector3(-Math.sin(s.yaw) * Math.cos(cameraPitch), Math.sin(cameraPitch), -Math.cos(s.yaw) * Math.cos(cameraPitch));
    let distance = camDist;
    const underground = p.y < -.5;
    for (let t = .3; t <= camDist; t += .3) { const test = camTarget.clone().addScaledVector(back, t); if (col.pointInside(test.x, test.y, test.z, .2) || (!underground && test.y < .2)) { distance = Math.max(.3, t - .25); break; } }
    const desired = camTarget.clone().addScaledVector(back, distance);
    if(underwaterView)desired.y=Math.min(desired.y,-.72);
    if(insideMall) desired.y=Math.min(desired.y,p.y+2.9);
    if (!s.cameraReady) { camera.position.copy(desired); s.cameraReady = true; }
    camera.position.lerp(desired, 1 - Math.exp(-6 * dt));
    if(underwaterView)camera.position.y=Math.min(camera.position.y,-.58);
    camera.lookAt(camTarget);
    const islandHere = getIslandAt(p.x, p.z, marine.islands);
    const wildlifeHere = world.wildlifeReserve && Math.abs(p.x - world.wildlifeReserve.x) < 15.5 && Math.abs(p.z - world.wildlifeReserve.z) < 15.5;
    const place = s.mode === "cave" ? "במערות שמתחת לעיר" : s.mode === "heli" ? "בטיסה מעל העיר" : s.mode === "airVehicle" ? (airVehicles[s.target]?.id === "plane" ? "בטיסה במטוס" : "בטסלה המעופפת") : s.mode === "cable" ? "ברכבל גבוה מעל העיר" : s.mode === "boat" ? "בדרך לאיים בסירה" : s.mode === "jetSki" ? "רוכבים באופנוע ים" : s.mode === "swim" ? "מתחת למים" : s.mode === "dolphin" ? "רכיבה על דולפין" : islandHere ? islandHere.name : wildlifeHere ? "שמורת הטבע העירונית" : locate(world, p.x, p.y, p.z);
    const label = s.mode === "cave" || s.mode === "heli" || s.mode === "airVehicle" || s.mode === "cable" || s.mode === "boat" || s.mode === "swim" || s.mode === "dolphin" || islandHere || wildlifeHere ? place : place ? `${place.building} · קומה ${place.floor} · ${place.room}` : "ברחובות העיר";
    if (label !== s.lastLoc) { s.lastLoc = label; onLoc(label); }
  });
  return h(React.Fragment, null,
    h("directionalLight", { position: environment.sunPosition, intensity: environment.sunIntensity, color: environment.sunColor, castShadow: true, "shadow-mapSize": [quality === "high" ? 2048 : quality === "balanced" ? 1536 : 1024, quality === "high" ? 2048 : quality === "balanced" ? 1536 : 1024], "shadow-camera-left": -185, "shadow-camera-right": 185, "shadow-camera-top": 185, "shadow-camera-bottom": -185, "shadow-camera-near": 1, "shadow-camera-far": 420, "shadow-bias": -0.00018, "shadow-normalBias": 0.025, "shadow-radius": quality === "high" ? 4 : 2 }),
    h(Human, { rig }),
    h(DiverSuit, { rig })
  );
}

export default function Game({ initialProgress = 78 } = {}) {
  const playerPositionRef = useRef({ x: 0, y: 0, z: 0 });
  const wantedRef = useRef({ active: false, units: [] });
  const [shopSave, setShopSave] = useState(readShopSave);
  const shopSaveRef = useRef(shopSave);
  const multiplayer = useGameMultiplayer({ playerPositionRef, island: shopSave.customIsland });
  const [playersPanelOpen, setPlayersPanelOpen] = useState(false);
  const started = true;
  const [sceneReady, setSceneReady] = useState(false);
  const [sceneProgress, setSceneProgress] = useState(() => Math.min(99, Math.max(1, Number(initialProgress) || 78)));
  const [sceneStatus, setSceneStatus] = useState("מכינים את העולם התלת־ממדי...");
  const [worldBuildError, setWorldBuildError] = useState("");
  const [generatedCity, setGeneratedCity] = useState(null);
  const [cityPreview, setCityPreview] = useState(readLiveCityPreview);

  useEffect(() => {
    let active = true;
    let worker = null;
    let fallbackTimer = 0;
    let workerTimeout = 0;
    let generationFinished = false;

    const generateOnMainThread = (reason) => {
      if (!active || generationFinished) return;
      generationFinished = true;
      window.clearTimeout(workerTimeout);
      workerTimeout = 0;
      worker?.terminate();
      worker = null;
      setSceneStatus(reason || "מכינים את מפת העיר...");
      fallbackTimer = window.setTimeout(() => {
        if (!active) return;
        try {
          setGeneratedCity(generateWorld(7));
          setSceneStatus("המפה מוכנה. מחברים את האיים...");
        } catch (error) {
          if (active) setWorldBuildError(String(error?.message || error || "לא הצלחנו ליצור את מפת העיר"));
        }
      }, 0);
    };

    setSceneProgress((current) => Math.max(current, 80));
    setSceneStatus("בודקים אם מפת העיר כבר שמורה במכשיר...");

    if (typeof Worker === "undefined") {
      generateOnMainThread("מכינים את מפת העיר במכשיר הזה...");
    } else {
      try {
        worker = new Worker(new URL("./world-generation.worker.js", import.meta.url), { type: "module" });
        worker.onmessage = (event) => {
          if (!active || generationFinished) return;
          const message = event.data || {};
          if (message.type === "progress") {
            setSceneProgress((current) => Math.max(current, Math.min(87, Number(message.progress) || 80)));
            if (message.message) setSceneStatus(message.message);
            return;
          }
          if (message.type === "ready" && message.world) {
            generationFinished = true;
            window.clearTimeout(workerTimeout);
            workerTimeout = 0;
            setGeneratedCity(message.world);
            setSceneStatus(message.cached ? "טוענים את העיר השמורה שלך..." : "העיר נבנתה. מחברים את השכונות והאיים...");
            return;
          }
          if (message.type === "error") {
            generateOnMainThread("משלימים את בניית העיר...");
          }
        };
        worker.onerror = (event) => {
          event.preventDefault?.();
          generateOnMainThread("ממשיכים להכין את העיר...");
        };
        worker.postMessage({ seed: 7 });
        // A failed or stalled worker must not leave the player on the loading
        // screen forever. Fall back to the same deterministic world generator.
        workerTimeout = window.setTimeout(() => {
          generateOnMainThread("יצירת המפה התעכבה. משלימים את בניית העיר...");
        }, 45000);
      } catch {
        generateOnMainThread("מכינים את מפת העיר במכשיר הזה...");
      }
    }

    return () => {
      active = false;
      window.clearTimeout(fallbackTimer);
      window.clearTimeout(workerTimeout);
      worker?.terminate();
    };
  }, []);

  const baseMarine = useMemo(() => started ? createMarineWorld() : EMPTY_MARINE, [started]);
  const localIsland = useMemo(() => {
    if (!started || !shopSave.customIsland) return null;
    const position = getPlayerIslandLocation(multiplayer.userId || "guest");
    return {
      ...shopSave.customIsland,
      id: "player-island-" + (multiplayer.userId || "guest"),
      ownerId: multiplayer.userId || null,
      ownerName: multiplayer.nickname || shopSave.customIsland.name,
      isPlayerIsland: true,
      x: position.x,
      z: position.z
    };
  }, [started, shopSave.customIsland, multiplayer.userId, multiplayer.nickname]);
  const marine = useMemo(() => {
    if (!started) return EMPTY_MARINE;
    const islands = [...baseMarine.islands, ...multiplayer.remoteIslands];
    if (localIsland) islands.push(localIsland);
    return { ...baseMarine, islands };
  }, [started, baseMarine, multiplayer.remoteIslands, localIsland]);
  const world = useMemo(() => {
    if (!started || !generatedCity) return EMPTY_WORLD;
    const city = {
      ...generatedCity,
      boxes: [...generatedCity.boxes],
      interactables: [...generatedCity.interactables]
    };
    city.islands = marine.islands;
    city.boxes.push(...createIslandCollisionBoxes(marine.islands));
    city.boxes.push(...createAdventureMissionColliders(city, marine));
    city.boxes.push(...city.trees.map((tree) => {
      const radius = .18 * (tree.s || 1);
      return { x0: tree.x - radius, x1: tree.x + radius, y0: 0, y1: 2.5 * (tree.s || 1), z0: tree.z - radius, z1: tree.z + radius, kind: "collisionOnly", collide: true, noGround: true };
    }));
    city.boxes.push(...city.lamps.map((lamp) => ({
      x0: lamp.x - .12, x1: lamp.x + .12, y0: 0, y1: 4.1,
      z0: lamp.z - .12, z1: lamp.z + .12, kind: "collisionOnly", collide: true, noGround: true
    })));
    city.interactables.push(...CAVE_ENTRANCES.map((entrance) => ({ type: "caveEntrance", x: entrance.x, y: .12, z: entrance.z, entranceId: entrance.id, label: entrance.name })));
    city.interactables.push(...CAVE_DISCOVERIES.map((item) => ({ type: "pickup", id: "cave-find-" + item.id, caveDiscoveryId: item.id, discoveryKind: item.kind, x: item.x, y: CAVE_FLOOR_Y + .03, z: item.z, label: item.name, color: item.color, mass: .65, size: { width: .72, height: .78, depth: .72 }, carried: false, thrown: false })));
    const patrolPosts = [
      { x: -90, z: -78, face: 0 }, { x: -30, z: -90, face: Math.PI / 2 },
      { x: 36, z: -30, face: Math.PI }, { x: 90, z: 36, face: -Math.PI / 2 },
      { x: 0, z: 90, face: 0 }, { x: -78, z: 36, face: Math.PI / 2 }
    ];
    city.interactables.push(...patrolPosts.map((post, index) => ({
      type: "car", x: post.x, y: .12, z: post.z, face: post.face,
      color: "#f2f1e9", kind: "suv", npcControlled: true, parking: false,
      isPolice: true, officerPresent: true, ownerName: "משטרת העיר", patrolIndex: index
    })));
    city.interactables.push(...marine.boats.filter(boat => !boat.decorative).map(boat => ({ ...boat, type: "boat" })));
    city.interactables.push(...(marine.sleds||[]).map(sled => ({ ...sled, type: "sled" })));
    city.interactables.push(...(marine.jetSkis||[]).map(jetSki => ({ ...jetSki, type: "jetSki" })));
    return city;
  }, [started, generatedCity, marine]);
  useEffect(() => {
    if (generatedCity) {
      setSceneProgress((current) => Math.max(current, 88));
      setSceneStatus("מסדרים את העיר, האיים והמבנים...");
    }
  }, [world, generatedCity]);

  const worldCollider = useMemo(() => world === EMPTY_WORLD ? null : new Collider(world.boxes), [world]);
  const boats = marine.boats;
  const cableCurve = useMemo(() => makeCableCurve(), []);
  const input = useRef({ keys: new Set(), drag: { dx: 0, dy: 0 }, lastDrag: -10, zoom: 0, joy: { x: 0, y: 0 }, action: false, up: false, down: false, closeTalk: false, elevatorFloor: null, pickup: false, throw: false, sneak: false });
  const movePointerKeys = useRef(new Map());
  const moveTouchKeys = useRef(new Map());
  const keyboardMoveKeys = useRef(new Set());
  const [loc, setLoc] = useState("ברחובות העיר");
  const [dockOpen, setDockOpen] = useState(false), [activeDockPanel, setActiveDockPanel] = useState(null), [mapExpanded, setMapExpanded] = useState(false);
  const [prompt, setPrompt] = useState(""), [hud, setHud] = useState(""), [mode, setMode] = useState("walk");
  const [policeStatus, setPoliceStatus] = useState("");
  const [speedKmh, setSpeedKmh] = useState(0);
  const reportSpeed = useCallback((metersPerSecond) => {
    const next = Math.round(Math.abs(Number(metersPerSecond) || 0) * 3.6);
    setSpeedKmh((current) => current === next ? current : next);
  }, []);
  const [weather, setWeather] = useState("clear"), [hour, setHour] = useState(14), [clockRunning, setClockRunning] = useState(true), [quality, setQuality] = useState("balanced");
  const [elevatorMenu, setElevatorMenu] = useState(null), [doorStates, setDoorStates] = useState({});
  const [conversation, setConversation] = useState(null), [chatDraft, setChatDraft] = useState("");
  const [wildlifeMission, setWildlifeMission] = useState(() => ({
    completedIds: shopSave.completedMissionIds,
    points: shopSave.points
  }));
  const [shopOpen, setShopOpen] = useState(false);
  const [shopNotice, setShopNotice] = useState("");
  const openShop = useCallback(() => {
    input.current.keys.clear();
    input.current.joy = { x: 0, y: 0 };
    input.current.down = false;
    input.current.up = false;
    input.current.action = false;
    input.current.sneak = false;
    setShopNotice("");
    setShopOpen(true);
    setDockOpen(false);
    setActiveDockPanel(null);
    setMapExpanded(false);
  }, []);
  const wildlifeRef = useRef({ animals: [], completedIds: shopSave.completedMissionIds, islandClaimed: shopSave.completedMissionIds.includes("island"), reserveCenter: null });
  const doorRef = useRef({}), cableRide = useRef({ active: false, route: [], progress: 0 }), divingRef = useRef(false);
  const boatRaceRef = useRef({ active: false, checkpoint: 1, elapsed: 0 });
  const elevatorCars = useMemo(() => (world.elevators || []).map((layout) => ({ layout, y: { current: 0 }, moving: { current: false }, occupant: null })), [world]);
  const citizensRef = useRef([]), conversationRef = useRef(null);
  const busInfoRef = useRef({ activeBuses: 0, stops: [] });
  useEffect(() => {
    setSceneProgress((current) => Math.max(current, 72));
  }, []);
  useEffect(() => {
    shopSaveRef.current = shopSave;
    try { window.localStorage.setItem(SHOP_STORAGE_KEY, JSON.stringify(shopSave)); } catch { /* Storage may be unavailable. */ }
  }, [shopSave]);
  const buyShopItem = useCallback((item) => {
    const current = shopSaveRef.current;
    if (current.ownedItems.includes(item.id)) return;
    if (current.points < item.price) {
      setShopNotice("חסרות לך " + (item.price - current.points) + " נקודות.");
      return;
    }
    const next = { ...current, points: current.points - item.price, ownedItems: [...current.ownedItems, item.id] };
    shopSaveRef.current = next;
    setShopSave(next);
    setShopNotice("רכשת את " + item.title + "! השדרוג פעיל במשחק.");
  }, []);
  const completeWildlifeMission = useCallback((missionId) => {
    const mission = WILDLIFE_MISSIONS.find((item) => item.id === missionId);
    if (!mission || wildlifeRef.current.completedIds.includes(missionId)) return;
    const completedMissionIds = [...wildlifeRef.current.completedIds, missionId];
    wildlifeRef.current.completedIds = completedMissionIds;
    if (missionId === "island") wildlifeRef.current.islandClaimed = true;
    const saved = shopSaveRef.current;
    const nextSave = {
      ...saved,
      points: saved.points + mission.points,
      completedMissionIds
    };
    shopSaveRef.current = nextSave;
    setShopSave(nextSave);
    setWildlifeMission((current) => current.completedIds.includes(missionId) ? current : {
      completedIds: completedMissionIds, points: current.points + mission.points
    });
  }, []);
  const awardCaveDiscovery = useCallback((discovery) => {
    if (!discovery?.id) return;
    const current = shopSaveRef.current;
    if ((current.caveFindIds || []).includes(discovery.id)) return;
    const points = Math.max(0, Number(discovery.points) || 0);
    const next = { ...current, points: current.points + points, caveFindIds: [...(current.caveFindIds || []), discovery.id] };
    shopSaveRef.current = next; setShopSave(next);
    setWildlifeMission((score) => ({ ...score, points: score.points + points }));
    setShopNotice("נמצאה תגלית: " + discovery.name + " · +" + points + " נקודות");
  }, []);
  const awardBoatRace = useCallback(() => {
    const reward = 60, current = shopSaveRef.current;
    const next = { ...current, points: current.points + reward };
    shopSaveRef.current = next; setShopSave(next);
    setWildlifeMission((score) => ({ ...score, points: score.points + reward }));
  }, []);
  const awardIslandVisit = useCallback((island) => {
    const islandId = island?.id;
    const current = shopSaveRef.current;
    if (!islandId || current.visitedIslandIds.includes(islandId)) return false;
    const next = {
      ...current, points: current.points + 25,
      visitedIslandIds: [...current.visitedIslandIds, islandId]
    };
    shopSaveRef.current = next;
    setShopSave(next);
    setWildlifeMission((score) => ({ ...score, points: score.points + 25 }));
    return true;
  }, []);
  const restartWildlifeMission = useCallback(() => {
    wildlifeRef.current.completedIds = [];
    wildlifeRef.current.islandClaimed = false;
    wildlifeRef.current.animals.forEach((animal) => {
      animal.caught = false; animal.mounted = false; animal.fleeing = false; animal.fleeTimer = 0; animal.rideMissionAwarded = false;
    });
    const next = { ...shopSaveRef.current, points: 0, completedMissionIds: [] };
    shopSaveRef.current = next;
    setShopSave(next);
    setWildlifeMission({ completedIds: [], points: 0 });
  }, []);
  const createPlayerIsland = useCallback((draft) => {
    const current = shopSaveRef.current;
    if (current.customIsland) { setShopNotice("כבר יש לך אי אישי."); return; }
    if (current.points < 1000) { setShopNotice("צריך 1,000 נקודות כדי לקנות אי."); return; }
    const name = String(draft?.name || "").trim().slice(0, 24);
    if (!name) { setShopNotice("צריך לבחור שם לאי."); return; }
    const island = makeOwnedIsland(name, draft.style, draft.flagColor);
    const next = { ...current, points: current.points - 1000, customIsland: island };
    shopSaveRef.current = next;
    setShopSave(next);
    setWildlifeMission((score) => ({ ...score, points: next.points }));
    setShopNotice("האי " + name + " נוצר! הוא מופיע עכשיו בעולם ובמפה.");
  }, []);
  const expandPlayerIsland = useCallback(() => {
    const current = shopSaveRef.current, island = current.customIsland;
    if (!island || current.points < 80 || island.expansionCount >= 5) return;
    const expanded = { ...island, rx: Math.min(118, island.rx + 12), rz: Math.min(96, island.rz + 10), expansionCount: island.expansionCount + 1 };
    const next = { ...current, points: current.points - 80, customIsland: expanded };
    shopSaveRef.current = next;
    setShopSave(next);
    setWildlifeMission((score) => ({ ...score, points: next.points }));
    setShopNotice("האי הורחב! השטח החדש כבר מופיע בעולם.");
  }, []);
  const stormPlayerIsland = useCallback(() => {
    const current = shopSaveRef.current, island = current.customIsland;
    if (!island || (!island.structures.length && !(island.shieldStrength || 0))) return;
    const shieldBefore = Math.max(0, Math.min(100, Number(island.shieldStrength) || 0));
    const protection = shieldBefore / 100;
    const damage = Math.max(5, Math.round(30 * (1 - protection * .82)));
    const structures = island.structures.map((structure) => ({
      ...structure,
      health: Math.max(0, Math.min(100, Number(structure.health ?? 100) - damage))
    }));
    const shieldAfter = Math.max(0, shieldBefore - 18);
    const damaged = structures.filter((structure) => structure.health < 100).length;
    const next = { ...current, customIsland: { ...island, structures, shieldStrength: shieldAfter } };
    shopSaveRef.current = next;
    setShopSave(next);
    setShopNotice("סערת רוחות עברה באי: " + damaged + " מבנים נפגעו עד " + damage + "% והמגן ירד ל־" + shieldAfter + "/100.");
  }, []);
  const repairPlayerIslandStructure = useCallback((structureId) => {
    const current = shopSaveRef.current, island = current.customIsland;
    const price = 35;
    if (!island || current.points < price) return;
    const target = island.structures.find((structure) => structure.id === structureId);
    if (!target || Number(target.health ?? 100) >= 100) return;
    const structures = island.structures.map((structure) => structure.id === structureId
      ? { ...structure, health: Math.min(100, Number(structure.health ?? 100) + 25) }
      : structure);
    const next = { ...current, points: current.points - price, customIsland: { ...island, structures } };
    shopSaveRef.current = next;
    setShopSave(next);
    setWildlifeMission((score) => ({ ...score, points: next.points }));
    setShopNotice("המבנה תוקן ב־25%. אפשר להמשיך לתקן עד 100%.");
  }, []);
  const rechargePlayerIslandShield = useCallback(() => {
    const current = shopSaveRef.current, island = current.customIsland;
    const price = 60;
    if (!island || current.points < price || !island.structures.some((item) => item.type === "shield-generator")) return;
    const shieldStrength = Math.min(100, (island.shieldStrength || 0) + 25);
    if (shieldStrength === (island.shieldStrength || 0)) return;
    const next = { ...current, points: current.points - price, customIsland: { ...island, shieldStrength } };
    shopSaveRef.current = next;
    setShopSave(next);
    setWildlifeMission((score) => ({ ...score, points: next.points }));
    setShopNotice("המגן נטען ל־" + shieldStrength + "/100.");
  }, []);
  const buildOnPlayerIsland = useCallback((item) => {
    if (!item || item.id === "sculpture") { setShopNotice("פסל אינו זמין לבנייה באי."); return; }
    const current = shopSaveRef.current, island = current.customIsland;
    if (!island || current.points < item.price || (item.id === "shield-generator" && (island.shieldStrength || 0) >= 100)) return;
    const count = island.animals.length + island.fields.length + island.structures.length;
    const col = count % 4, row = Math.floor(count / 4) % 4;
    const x = island.x + (col - 1.5) * Math.min(13, island.rx * .22);
    const z = island.z + (row - 1.5) * Math.min(10, island.rz * .28);
    let updated = { ...island };
    if (item.type === "animal") {
      updated.animals = [...island.animals, { type: item.animalType, x, z, phase: count * .83, scale: .9 }];
    } else if (item.type === "field") {
      updated.fields = [...island.fields, { id: "field-" + count, x, z }];
    } else if (item.type === "shield") {
      updated.guardShields = (island.guardShields || 0) + 5;
      updated.structures = [...island.structures, { id: "shield-" + count, type: "shield-kit", x, z, health: 100 }];
    } else if (item.id === "shield-generator") {
      updated.shieldStrength = Math.min(100, (island.shieldStrength || 0) + 20);
      updated.structures = [...island.structures, { id: item.id + "-" + count, type: item.id, x, z, health: 100 }];
    } else {
      updated.structures = [...island.structures, { id: item.id + "-" + count, type: item.id, x, z, health: 100 }];
      if (item.id === "guard-camp") updated.guardCount = (island.guardCount || 0) + 5;
    }
    const next = { ...current, points: current.points - item.price, customIsland: updated };
    shopSaveRef.current = next;
    setShopSave(next);
    setWildlifeMission((score) => ({ ...score, points: next.points }));
    setShopNotice("נוסף לאי: " + item.title + " · " + item.price + " נקודות");
  }, []);
  useEffect(() => { if (!shopOpen) setShopNotice(""); }, [shopOpen]);
  const heldItemRef = useRef(null);
  const joyRef = useRef(null), [knob, setKnob] = useState({ x: 0, y: 0 });
  const [cameraDrag, setCameraDrag] = useState(null);
  const environment = useMemo(() => getEnvironmentProfile(weather, hour, quality), [weather, hour, quality]);
  const helis = useMemo(() => world.interactables.filter((item) => item.type === "heli").map((item) => Object.assign(makeHeli(item.x, item.y, item.z, item.face, item.scale || 1, item.padSize || 6), { npcControlled: !!item.npcControlled })), [world]);
  const cars = useMemo(() => world.interactables.filter((item) => item.type === "car").map((item) => Object.assign(makeCar(item.x, item.y, item.z, item.face, item.color, item.kind), { npcControlled: !!item.npcControlled, parking: !!item.parking, busRouteId: item.busRouteId, passengerCount: item.passengerCount || 0, doorOpen: false, stolen: false, isPolice: !!item.isPolice, officerPresent: !!item.isPolice, health: 100, maxHealth: 100, lives: 3, ownerName: item.ownerName || "" })), [world]);
  const airVehicles = useMemo(() => (world.parkingVehicles || []).map(makeAirVehicle), [world]);
  const activeVehicleRef = useRef({ mode: "walk", target: -1 });
  const weightList = useMemo(() => world.interactables.filter((item) => item.type === "weights"), [world]);
  const toggleDoor = useCallback((index) => { const next = { ...doorRef.current, [index]: !doorRef.current[index] }; doorRef.current = next; setDoorStates(next); }, []);
  const ambientVoiceClockRef = useRef(0);
  const speakNpc = useCallback((person, message) => {
    if (typeof window === "undefined" || !window.speechSynthesis || typeof window.SpeechSynthesisUtterance !== "function") return;
    const synthesis = window.speechSynthesis;
    const utterance = new window.SpeechSynthesisUtterance(String(message || "").slice(0, 260));
    const residentNumber = Number.parseInt(String(person?.id || "").replace("walker-", ""), 10) || 0;
    utterance.lang = "he-IL";
    // Small per-resident differences make each character sound less alike.
    utterance.rate = .88 + (residentNumber % 6) * .035;
    utterance.pitch = .84 + (residentNumber % 8) * .045;
    utterance.volume = .82;
    const hebrewVoice = synthesis.getVoices().find((voice) => String(voice.lang || "").toLowerCase().startsWith("he"));
    if (hebrewVoice) utterance.voice = hebrewVoice;
    synthesis.cancel();
    synthesis.speak(utterance);
  }, []);
  const speakAmbientNpc = useCallback((person, message) => {
    const now = Date.now();
    if (now - ambientVoiceClockRef.current < 8500) return;
    ambientVoiceClockRef.current = now;
    speakNpc(person, message);
  }, [speakNpc]);
  const beginConversation = useCallback((person) => {
    const greeting = "שלום, אני " + person.name + ". " + String(person.personality || "אוהב לגלות מקומות חדשים").split(",")[0] + ". נחמד שנפגשנו — מה מעניין אותך היום?";
    person.bubbleText = "שלום! מה שלומך?";
    person.bubbleUntil = Number.POSITIVE_INFINITY;
    conversationRef.current = { personId: person.id, bubbleText: person.bubbleText };
    setConversation({ personId: person.id, npcName: person.name, personality: person.personality, topic: "", messages: [{ from: "npc", text: greeting }] });
    setChatDraft("");
    speakNpc(person, greeting);
  }, [speakNpc]);
  const closeConversation = useCallback(() => {
    const person = citizensRef.current.find((item) => item.id === conversationRef.current?.personId);
    if (person) { person.bubbleText = ""; person.bubbleUntil = 0; }
    window.speechSynthesis?.cancel?.();
    conversationRef.current = null;
    input.current.closeTalk = true;
    setConversation(null);
    setChatDraft("");
  }, []);
  const sendChatMessage = (event) => {
    event.preventDefault();
    const message = chatDraft.trim().slice(0, 220);
    if (!message || !conversation) return;
    const currentPerson = citizensRef.current.find((item) => item.id === conversation.personId);
    const followCommand = /(בוא איתי|בוא אחריי|תעקוב אחרי|תעקוב אחריי|תצטרף אלי|תצטרף אליי)/.test(message);
    const stopFollowCommand = /(תפסיק לעקוב|אל תעקוב|תישאר כאן|תחזור לסיור|תפסיק לבוא)/.test(message);
    if (currentPerson && followCommand) {
      currentPerson.followPlayer = true;
      currentPerson.visiting = false;
      currentPerson.visitTarget = null;
      currentPerson.wait = 0;
      currentPerson.stuck = 0;
    } else if (currentPerson && stopFollowCommand) {
      currentPerson.followPlayer = false;
      currentPerson.visiting = false;
      currentPerson.visitTarget = null;
      currentPerson.route = currentPerson.sidewalkRoute;
      currentPerson.waypoint = 0;
      currentPerson.visitCountdown = 3;
      currentPerson.wait = .25;
    }
    const topic = getNpcTopic(message, conversation.topic);
    const reply = makeNpcReply(conversation.npcName, message, conversation.messages.length, topic, currentPerson?.personality || conversation.personality, conversation.messages);
    speakNpc(currentPerson || { id: conversation.personId }, reply);
    if (conversationRef.current) conversationRef.current = { ...conversationRef.current, bubbleText: reply };
    setConversation((current) => current ? ({
      ...current, topic,
      messages: [...current.messages, { from: "player", text: message }, { from: "npc", text: reply }].slice(-12)
    }) : current);
    setChatDraft("");
  };
  const syncMoveKey = (code) => {
    const heldByPointer = Array.from(movePointerKeys.current.values()).includes(code);
    const heldByTouch = Array.from(moveTouchKeys.current.values()).includes(code);
    const heldByKeyboard = keyboardMoveKeys.current.has(code);
    if (!heldByPointer && !heldByTouch && !heldByKeyboard) input.current.keys.delete(code);
  };
  useEffect(() => {
    const down = (event) => {
      if (!started) return;
      const code = getKeyboardInputCode(event);
      const target = event.target;
      const isChat = target instanceof HTMLElement && target.closest(".npc-chat-panel");
      if (shopOpen) {
        input.current.keys.clear();
        keyboardMoveKeys.current.clear();
        if (code === "Escape") {
          setShopOpen(false);
          event.preventDefault();
        }
        return;
      }
      if (isChat) {
        if (code === "Escape") { closeConversation(); event.preventDefault(); }
        return;
      }
      const isEditable = target instanceof HTMLElement
        && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
      if (isEditable) return;
      if (target instanceof HTMLElement && target.closest(".game-tool-panel, .elevator-dialog")) return;
      if (code) input.current.keys.add(code);
      if (MOVEMENT_KEY_CODES.has(code)) keyboardMoveKeys.current.add(code);
      if (code === "KeyF" && !event.repeat) input.current.action = true;
      if (code === "KeyG" && !event.repeat) { input.current.pickup = true; event.preventDefault(); }
      if (code === "KeyH" && !event.repeat) { input.current.throw = true; event.preventDefault(); }
      if (code === "Space" || code.startsWith("Arrow") || code.startsWith("Numpad")) event.preventDefault();
    };
    const up = (event) => {
      const code = getKeyboardInputCode(event);
      if (!code) return;
      if (MOVEMENT_KEY_CODES.has(code)) {
        keyboardMoveKeys.current.delete(code);
        syncMoveKey(code);
      } else input.current.keys.delete(code);
    };
    const releasePointer = (event) => {
      const code = movePointerKeys.current.get(event.pointerId);
      if (!code) return;
      movePointerKeys.current.delete(event.pointerId);
      syncMoveKey(code);
    };
    const clearHeldInput = () => {
      input.current.keys.clear();
      input.current.joy = { x: 0, y: 0 };
      input.current.up = false;
      input.current.down = false;
      input.current.sneak = false;
      movePointerKeys.current.clear();
      moveTouchKeys.current.clear();
      keyboardMoveKeys.current.clear();
    };
    document.addEventListener("keydown", down, true);
    document.addEventListener("keyup", up, true);
    window.addEventListener("pointerup", releasePointer, true);
    window.addEventListener("pointercancel", releasePointer, true);
    window.addEventListener("blur", clearHeldInput);
    document.addEventListener("visibilitychange", clearHeldInput);
    return () => {
      document.removeEventListener("keydown", down, true);
      document.removeEventListener("keyup", up, true);
      window.removeEventListener("pointerup", releasePointer, true);
      window.removeEventListener("pointercancel", releasePointer, true);
      window.removeEventListener("blur", clearHeldInput);
      document.removeEventListener("visibilitychange", clearHeldInput);
    };
  }, [started, closeConversation, shopOpen]);
  useEffect(() => { if (!clockRunning) return; const timer = window.setInterval(() => setHour((v) => (v + .25) % 24), 8000); return () => window.clearInterval(timer); }, [clockRunning]);
  const pointer = useRef(null), lastPointer = useRef({ x: 0, y: 0 });
  const onPointerDown = (event) => { pointer.current = event.pointerId; lastPointer.current = { x: event.clientX, y: event.clientY }; event.currentTarget.setPointerCapture(event.pointerId); };
  const onPointerMove = (event) => { if (pointer.current !== event.pointerId) return; input.current.drag.dx += event.clientX - lastPointer.current.x; input.current.drag.dy += event.clientY - lastPointer.current.y; input.current.lastDrag = performance.now() / 1000; lastPointer.current = { x: event.clientX, y: event.clientY }; };
  const onPointerUp = (event) => { if (pointer.current === event.pointerId) pointer.current = null; };
  const handleSceneReady = useCallback((preview) => {
    if (preview) setCityPreview(preview);
    setSceneProgress(100);
    setSceneStatus("העיר מוכנה!");
    setSceneReady(true);
  }, []);
  const joyMove = (event) => { const el = joyRef.current; if (!el || !(event.buttons || event.pointerType === "touch")) return; const r = el.getBoundingClientRect(); let x = (event.clientX - r.left - r.width / 2) / (r.width / 2), y = (event.clientY - r.top - r.height / 2) / (r.height / 2), l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; } input.current.joy = { x, y: -y }; setKnob({ x, y }); };
  const joyEnd = () => { input.current.joy = { x: 0, y: 0 }; setKnob({ x: 0, y: 0 }); };
  const pressMoveKey = (event, code) => {
    event.preventDefault();
    event.stopPropagation();
    if (Number.isFinite(event.pointerId)) {
      movePointerKeys.current.set(event.pointerId, code);
      try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* The global pointer handlers provide a fallback. */ }
    }
    input.current.keys.add(code);
  };
  const releaseMoveKey = (event, code) => {
    event.preventDefault();
    event.stopPropagation();
    if (Number.isFinite(event.pointerId)) movePointerKeys.current.delete(event.pointerId);
    syncMoveKey(code);
  };
  const pressTouchMoveKey = (event, code) => {
    event.preventDefault();
    event.stopPropagation();
    for (const touch of Array.from(event.changedTouches || [])) moveTouchKeys.current.set(touch.identifier, code);
    input.current.keys.add(code);
  };
  const releaseTouchMoveKey = (event, code) => {
    event.preventDefault();
    event.stopPropagation();
    for (const touch of Array.from(event.changedTouches || [])) moveTouchKeys.current.delete(touch.identifier);
    syncMoveKey(code);
  };
  const tapMoveKey = (code) => {
    input.current.keys.add(code);
    window.setTimeout(() => syncMoveKey(code), 180);
  };
  return h("div", { id: "scene-root", className: "game-root", dir: "rtl" },
    h("div", { className: "game-canvas", onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp, onWheel: (e) => { input.current.zoom += e.deltaY * .005; } },
      started && generatedCity && h(Canvas, { shadows: quality === "high", dpr: quality === "high" ? Math.min(window.devicePixelRatio || 1, 1.4) : quality === "balanced" ? Math.min(window.devicePixelRatio || 1, 1.15) : Math.min(window.devicePixelRatio || 1, 1), camera: { fov: 60, near: .1, far: 600 }, gl: { antialias: true, powerPreference: "high-performance" }, onCreated: ({ gl }) => { gl.toneMapping = THREE.ACESFilmicToneMapping; gl.toneMappingExposure = 1.12; gl.setClearColor(environment.skyColor); setSceneProgress((current) => Math.max(current, 96)); setSceneStatus("מפעילים את מנוע התלת־ממד..."); } },
        h(FirstSceneFrame, { onReady: handleSceneReady }),
        h("color", { attach: "background", args: [environment.skyColor] }), h("fog", { attach: "fog", args: [environment.fogColor, environment.fogNear, environment.fogFar] }),
         h(UnderwaterAtmosphere, { enabled: mode === "swim" || mode === "dolphin", fogColor: environment.fogColor, fogNear: environment.fogNear, fogFar: environment.fogFar }),
        h(Sky, { sunPosition: environment.sunPosition, turbidity: environment.turbidity, rayleigh: 1.2 + environment.daylight * .5, mieCoefficient: weather === "fog" ? .012 : .004 }),
        h("hemisphereLight", { args: [environment.hemisphereSky, environment.hemisphereGround, environment.hemisphereIntensity] }), h("ambientLight", { intensity: environment.ambientIntensity }),
        h(Environment, { resolution: quality === "high" ? 128 : quality === "balanced" ? 80 : 48 }, h(Lightformer, { intensity: 1.35 + environment.daylight, position: [0, 10, 0], rotation: [Math.PI / 2, 0, 0], scale: [24, 22, 1] }), h(Lightformer, { intensity: .72, color: "#ffd9a8", position: [-10, 3, -5], rotation: [0, Math.PI / 2, 0], scale: [22, 5, 1] }), h(Lightformer, { intensity: .62, color: "#b9d9ed", position: [12, 5, -9], rotation: [0, -Math.PI / 3, 0], scale: [14, 6, 1] }), h(Lightformer, { intensity: .42, color: "#f0e0c3", position: [-4, 8, 13], rotation: [0, Math.PI / 2.8, 0], scale: [12, 8, 1] })),
        h(WeatherEffects, { weather, profile: environment }), h(AmbientLife, { quality }), h(BirdFlocks), h(StreetLights, { lamps: world.lamps, nightFactor: environment.nightFactor, quality }), h(QualityMonitor, { onLevel: setQuality }),
        h(Ground, { wet: weather === "rain" || weather === "storm", buildings: world.buildings, busRoutes: world.busRoutes, curvedRoads: world.curvedRoads, alleyways: world.alleyways, publicSpaces: world.publicSpaces }),
        h(RollingHills, { hills: world.hills }),
        h(MarineWorld, { marine, boats, divingRef, quality, boatRaceRef, hour }),
        h(CaveSystem, { playerPositionRef }),
        h(UrbanRabbits, { playerPositionRef }),
        h(RemotePlayerAvatars, { players: multiplayer.remotePlayers }),
         h(WildlifeReserve, { reserve: world.wildlifeReserve, playerPositionRef, wildlifeRef, completedIds: wildlifeMission.completedIds, onMissionComplete: completeWildlifeMission }),
         h(AdventureMissions, { world, marine, playerPositionRef, completedIds: wildlifeMission.completedIds, onMissionComplete: completeWildlifeMission }),
        h(Cableway, { ride: cableRide, curve: cableCurve }),
        h(Boxes, { world, kind: "solid" }), h(Boxes, { world, kind: "glow" }), h(Boxes, { world, kind: "glass" }),
        h(Boxes, { world, kind: "roadMarking" }), h(Boxes, { world, kind: "tactile" }),
        h(PedestrianCrossingModels, { world }),
        h(TrafficSignals, { world }),
        h(Trees, { world, nightFactor: environment.nightFactor }), h(CityDetails, { buildings: world.buildings, trees: world.trees, homes: world.homes, windStrength: environment.windStrength, nightFactor: environment.nightFactor }), h(CityLandmarks, { world, helis }),
        h(AnimatedWorld, { world, windStrength: environment.windStrength }),
        h(DoorSet, { world, doorStates }), ...elevatorCars.map((car) => h(ElevatorModel, { key: car.layout.id, layout: car.layout, y: car.y, moving: car.moving })),
        h(Helicopters, { helis }), h(Cars, { cars }), h(PolicePursuitVisual, { wantedRef }), h(ParkingModels, { airVehicles }),
        h(PickupProps, { items: world.interactables.filter((item) => item.type === "pickup"), heldItemRef, playerPositionRef, collectedIds: shopSave.caveFindIds }),
        h(Citizens, { world, collider: worldCollider, cars, helis, airVehicles, elevatorCars, activeVehicleRef, citizensRef, conversationRef, playerPositionRef, doorStatesRef: doorRef, onDoorToggle: toggleDoor, onAmbientSpeak: speakAmbientNpc, hour, weather, busInfoRef, islandHomes: marine.islands.find(island => island.isResidential)?.homes || [] }),
        h(Player, { world, collider: worldCollider, helis, cars, boats, marine, divingRef, airVehicles, elevatorCars, activeVehicleRef, wantedRef, input, onLoc: setLoc, onPrompt: setPrompt, onMode: setMode, onHud: setHud, onPoliceStatus: setPoliceStatus, onNpcSpeak: speakNpc, onSpeedChange: reportSpeed, doorStatesRef: doorRef, toggleDoor, onElevatorMenu: setElevatorMenu, cableRide, cableCurve, quality, environment, citizensRef, conversationRef, playerPositionRef, heldItemRef, wildlifeRef, onWildlifeEvent: completeWildlifeMission, onIslandVisit: awardIslandVisit, onTalk: beginConversation, boatRaceRef, onBoatRaceFinish: awardBoatRace, onCaveCollect: awardCaveDiscovery, collectedCaveIds: shopSave.caveFindIds, shopOwned: shopSave.ownedItems })
      )
    ),
    h("div", { className: "hud-panel hud-loc" }, h("span", { className: "hud-dot" }), loc),
    started && h("section", { className: "multiplayer-hud hud-panel", dir: "rtl" },
      h("button", { type: "button", className: "multiplayer-toggle", onClick: () => setPlayersPanelOpen((open) => !open) },
        h("span", { className: "multiplayer-live-dot" }),
        multiplayer.status === "connected" ? multiplayer.remoteIslands.length + " איים משותפים" : multiplayer.status === "offline" ? "משחק במצב מקומי" : "חיבור לעולם המשותף"
      ),
      multiplayer.status !== "connected" && h("button", { type: "button", className: "multiplayer-retry", onClick: multiplayer.retry }, multiplayer.status === "connecting" ? "↻ מנסה להתחבר (לחץ לניסיון חדש)" : "↻ נסה להתחבר שוב"),
      multiplayer.status !== "connected" && h("p", { className: "multiplayer-status-message", role: "status" }, multiplayer.statusMessage),
      playersPanelOpen && h("div", { className: "multiplayer-player-list" },
        h("strong", null, "איים ששחקנים אחרים בנו"),
        multiplayer.status !== "connected"
          ? h("p", null, multiplayer.statusMessage)
          : multiplayer.onlinePlayers.map((player) => h("div", { className: "multiplayer-player-row", key: player.id },
            h("span", { className: "multiplayer-live-dot" }),
            h("span", null, (player.avatarIcon || "⭐") + " " + player.nickname),
            player.id === multiplayer.userId ? h("small", null, "אתה") : null
          )),
        multiplayer.status === "connected" && !multiplayer.databaseReady
          ? h("p", { className: "multiplayer-warning" }, "אין כרגע גישה לטבלת האיים המשותפת. פרטי התקלה מופיעים בהודעת החיבור.")
          : null
      )
    ),
    started && h(React.Fragment, null,
      h("button", {
        type: "button",
        className: "game-shop-shortcut",
        onClick: openShop,
        "aria-label": "פתיחת חנות ההרפתקנים, הנקודות והאי האישי"
      },
        h("span", { className: "game-shop-shortcut-icon", "aria-hidden": true }, "🛍️"),
        h("span", { className: "game-shop-shortcut-label" }, "חנות"),
        h("span", { className: "game-shop-shortcut-points" }, "★ " + shopSave.points.toLocaleString("he-IL"))
      ),
      activeDockPanel && h("section", { className: "game-tool-panel hud-panel" + (activeDockPanel === "map" && mapExpanded ? " is-expanded" : ""), dir: "rtl", role: "region", "aria-label": "לוח מידע" },
        h("header", { className: "game-tool-panel-header" },
          h("strong", null, ({ map: "🗺️ מפה", weather: "🌦️ מזג אוויר", help: "❔ עזרה", buses: "🚌 מידע על אוטובוסים", missions: "🧭 משימות" })[activeDockPanel]),
          activeDockPanel === "map" && h("button", { type: "button", className: "map-expand-toggle", onClick: () => setMapExpanded((value) => !value), "aria-label": mapExpanded ? "הקטנת המפה" : "הגדלת המפה", title: mapExpanded ? "הקטנת המפה" : "הגדלת המפה" }, mapExpanded ? "↙" : "⤢"),
          h("button", { type: "button", onClick: () => { setActiveDockPanel(null); setMapExpanded(false); }, "aria-label": "סגירה" }, "×")
        ),
        activeDockPanel === "map" && h(WorldMapPanel, { world, marine, playerPositionRef, completedIds: wildlifeMission.completedIds }),
        activeDockPanel === "weather" && h("div", { className: "tool-panel-scroll tool-weather" },
          h("div", { className: "climate-heading" }, h("span", null, "סביבת העיר"), h("span", { className: "climate-status" }, quality === "high" ? "איכות גבוהה" : quality === "balanced" ? "מאוזן" : "חיסכון")),
          h("label", { className: "climate-field" }, "מזג אוויר", h("select", { value: weather, onChange: (e) => setWeather(e.target.value) }, WEATHER_OPTIONS.map((option) => h("option", { key: option.value, value: option.value }, option.label)))),
          h("div", { className: "climate-time-row" }, h("label", { htmlFor: "tool-game-time" }, "שעה במשחק"), h("strong", null, formatGameTime(hour))),
          h("input", { id: "tool-game-time", className: "climate-range", type: "range", min: "0", max: "23.75", step: ".25", value: hour, onChange: (e) => setHour(Number(e.target.value)) }),
          h("button", { className: "climate-cycle", type: "button", onClick: () => setClockRunning((v) => !v) }, clockRunning ? "השהה מחזור יום/לילה" : "הפעל מחזור יום/לילה")
        ),
        activeDockPanel === "buses" && h(BusArrivalBoard, { busInfoRef, embedded: true }),
        activeDockPanel === "missions" && h("div", { className: "tool-panel-scroll wildlife-quest-list" },
          h("div", { className: "wildlife-quest-points" }, "★ " + wildlifeMission.points + " נקודות"),
          h("small", { className: "wildlife-quest-island-bonus" }, "🏝️ על גילוי כל אי חדש מקבלים ‎+25 נקודות (פעם אחת לכל אי)"),
          ...WILDLIFE_MISSIONS.map((mission) => {
            const done = wildlifeMission.completedIds.includes(mission.id);
            return h("article", { key: mission.id, className: "wildlife-quest-item" + (done ? " is-complete" : "") },
              h("div", { className: "wildlife-quest-item-top" },
                h("strong", null, (done ? "✓ " : "◈ ") + mission.title),
                h("span", null, mission.points + " נקודות")
              ),
              h("p", null, mission.description),
              h("small", null, "📍 " + mission.location)
            );
          }),
          wildlifeMission.completedIds.length === WILDLIFE_MISSIONS.length
            ? h("button", { type: "button", className: "wildlife-quest-reset", onClick: restartWildlifeMission }, "איפוס המשימות והתחלה מחדש")
            : null
        ),
        activeDockPanel === "help" && h("div", { className: "tool-panel-scroll tool-help" },
          h("ul", null,
            h("li", null, h("b", null, "W A S D"), " / חיצים — הליכה"),
            h("li", null, h("b", null, "Shift"), " — ריצה · ", h("b", null, "רווח"), " — קפיצה"),
            h("li", null, h("b", null, "גרירת עכבר"), " — סיבוב מצלמה · ", h("b", null, "גלגלת"), " — זום"),
            h("li", null, h("b", null, "Q / E"), " — סיבוב מצלמה"),
            h("li", null, h("b", null, "F"), " — פעולה, פתיחת דלתות, עלייה לכלי רכב ודיבור עם תושבים."),
            h("li", null, h("b", null, "G"), " — להרים ארגז קטן או להניח חפץ שמחזיקים."),
            h("li", null, h("b", null, "H"), " — לזרוק ארגז קדימה."),
            h("li", null, "רכבל: F ליד הסולם ואז מחזיקים ↑ / W לטיפוס. עולים לקרונית בלחיצה על F."),
            h("li", null, "כלי רכב: F כדי להיכנס. לקיחת רכב של תושב תפעיל מרדף משטרתי; התרחק מהניידות כדי לסיים אותו."),
             h("li", null, "בזמן מרדף, ניידות ינסו להתקרב אליך. אם הן תופסות אותך, הרכב מוחזר לבעליו."),
            h("li", null, "סירות: F ליד הסירה, W/S לשוט, A/D להיגוי ו־F לרדת בעצירה."),
            h("li", null, "צלילה: W/A/S/D לשחות, רווח לעלות ו־Shift להעמיק. F ליד דולפין כדי לעלות עליו."),
            h("li", null, "חיות: התגנבו עם C והתקרבו לאיילים ולסנאים בזהירות."),
            h("li", null, "המשימות מסומנות במפה. מגיעים לסמן הזהוב כדי להשלים משימות ביקור.")
          )
        )
      ),
      h("div", { className: "game-tool-dock", dir: "rtl" },
        dockOpen && h("div", { className: "game-tool-dock-actions" },
          ...[
            ["map", "🗺️", "מפה"],
            ["weather", "🌦️", "מזג אוויר"],
            ["help", "❔", "עזרה"],
            ["buses", "🚌", "אוטובוסים"],
            ["missions", "🧭", "משימות"],
            ["shop", "🛍️", "חנות"]
          ].map(([key, icon, label]) => h("button", {
            key, type: "button", title: label, "aria-label": label,
            className: "game-tool-icon" + (activeDockPanel === key ? " is-active" : ""),
            onClick: () => { if (key === "shop") openShop(); else setActiveDockPanel((current) => current === key ? null : key); }
          }, icon))
        ),
        h("button", {
          type: "button", className: "game-tool-main",
          "aria-label": dockOpen ? "סגירת תפריט כלים" : "פתיחת תפריט כלים",
          "aria-expanded": dockOpen,
          onClick: () => {
            if (dockOpen) { setDockOpen(false); setActiveDockPanel(null); setMapExpanded(false); }
            else setDockOpen(true);
          }
        }, dockOpen ? "×" : "☰")
      )
    ),
    prompt && !elevatorMenu && h("button", { className: "hud-panel interaction-prompt", onClick: () => { input.current.action = true; } }, prompt),
    policeStatus && started && h("div", { className: "hud-panel", role: "status", style: { position: "absolute", top: "76px", right: "16px", zIndex: 40, maxWidth: "min(460px, calc(100% - 32px))", padding: "10px 14px", border: "1px solid rgba(255,255,255,.22)", borderRadius: "12px", background: "rgba(24,32,42,.9)", color: "#fff", direction: "rtl", textAlign: "right", fontWeight: 700 } }, policeStatus),
     hud && (mode === "cave" || mode === "heli" || mode === "car" || mode === "boat" || mode === "swim" || mode === "dolphin" || mode === "airVehicle" || mode === "lift" || mode === "treadmill" || mode === "cable" || mode === "park-ride") && h("div", { className: "hud-panel vehicle-hud" }, hud),
     started && ["car", "boat", "jetSki", "sled", "airVehicle", "heli"].includes(mode) && h("div", { className: "hud-panel speedometer", role: "status", "aria-label": "מד מהירות: " + speedKmh + " קילומטר לשעה", dir: "rtl" },
       h("div", { className: "speedometer-label" }, "מהירות"),
       h("div", { className: "speedometer-readout" }, h("strong", { className: "speedometer-value" }, speedKmh), h("span", { className: "speedometer-unit" }, "קמ״ש")),
       h("div", { className: "speedometer-track" }, h("div", { className: "speedometer-fill", style: { width: Math.min(100, speedKmh / 1.8) + "%" } }))
     ),
    conversation && h("section", { className: "npc-chat-panel hud-panel", role: "dialog", "aria-label": "שיחה עם תושב" },
      h("div", { className: "npc-chat-header" },
        h("div", null, h("strong", null, "שיחה עם " + conversation.npcName), h("span", null, "התושב עוצר ומקשיב לך")),
        h("button", { type: "button", className: "npc-chat-close", onClick: closeConversation }, "סיום")
      ),
      h("div", { className: "npc-chat-messages", "aria-live": "polite" },
        conversation.messages.map((message, index) => h("div", { key: index, className: "npc-chat-bubble " + (message.from === "player" ? "player" : "npc") },
          h("small", null, message.from === "player" ? "אתה" : conversation.npcName),
          h("p", null, message.text)
        ))
      ),
      h("form", { className: "npc-chat-form", onSubmit: sendChatMessage },
        h("input", { type: "text", value: chatDraft, onChange: (event) => setChatDraft(event.target.value), placeholder: "כתוב הודעה לתושב...", maxLength: 220, autoComplete: "off", autoFocus: true }),
        h("button", { type: "submit", disabled: !chatDraft.trim() }, "שליחה")
      )
    ),
    elevatorMenu && h("div", { className: "elevator-dialog", role: "dialog", "aria-label": "בחירת קומה במעלית" },
      h("h3", null, elevatorMenu.buildingName ? "מעלית · " + elevatorMenu.buildingName : "מעלית · בחירת קומה"),
      h("div", { className: "elevator-floor-grid" }, [h("button", { key: -1, className: elevatorMenu.current === -1 ? "selected" : "", onClick: () => { input.current.elevatorFloor = -1; } }, "מחסן ‎-1"), ...Array.from({ length: elevatorMenu.floors }, (_, index) => { const floor = index; return h("button", { key: floor, className: floor === elevatorMenu.current ? "selected" : "", onClick: () => { input.current.elevatorFloor = floor; } }, floor === 0 ? "קרקע" : floor === elevatorMenu.floors - 1 ? "גג" : `קומה ${floor}`); })]),
      h("button", { className: "elevator-cancel", onClick: () => { input.current.action = true; } }, "יציאה מהמעלית")
    ),
    h("div", { ref: joyRef, className: "joy", "aria-label": "שליטה בכיוון: למעלה קדימה, למטה אחורה, שמאלה שמאלה, ימינה ימינה", onPointerDown: (e) => { e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); joyMove(e); }, onPointerMove: joyMove, onPointerUp: joyEnd, onPointerCancel: joyEnd },
      h("span", { className: "joy-direction up", "aria-hidden": true }, "↑"),
      h("span", { className: "joy-direction right", "aria-hidden": true }, "→"),
      h("span", { className: "joy-direction down", "aria-hidden": true }, "↓"),
      h("span", { className: "joy-direction left", "aria-hidden": true }, "←"),
      h("div", { className: "joy-knob", style: { transform: `translate(${knob.x * 34}px, ${knob.y * 34}px)` } })),
    !shopOpen && h("div", { className: "move-pad", dir: "ltr", "aria-label": "כפתורי תנועה" },
      ...[
        ["KeyW", "↑", "move-pad-up", "קדימה"],
        ["KeyA", "←", "move-pad-left", "שמאלה"],
        ["KeyS", "↓", "move-pad-down", "אחורה"],
        ["KeyD", "→", "move-pad-right", "ימינה"]
      ].map(([code, label, className, description]) => h("button", {
        key: code, type: "button", className, "aria-label": description,
        onPointerDown: (event) => pressMoveKey(event, code),
        onPointerUp: (event) => releaseMoveKey(event, code),
        onPointerCancel: (event) => releaseMoveKey(event, code),
        onLostPointerCapture: (event) => releaseMoveKey(event, code),
        onTouchStart: (event) => pressTouchMoveKey(event, code),
        onTouchEnd: (event) => releaseTouchMoveKey(event, code),
        onTouchCancel: (event) => releaseTouchMoveKey(event, code),
        onClick: () => tapMoveKey(code)
      }, label)),
    h("button", { className: "jump-btn", onPointerDown: (e) => { e.stopPropagation(); input.current.keys.add(mode === "cable-ladder" || mode === "cable" ? "ArrowUp" : "Space"); }, onPointerUp: () => { input.current.keys.delete(mode === "cable-ladder" || mode === "cable" ? "ArrowUp" : "Space"); }, onPointerCancel: () => { input.current.keys.delete(mode === "cable-ladder" || mode === "cable" ? "ArrowUp" : "Space"); } }, mode === "heli" || mode === "airVehicle" || mode === "swim" ? "עלייה" : mode === "car" || mode === "boat" || mode === "dolphin" ? "בלימה" : mode === "cable-ladder" ? "טיפוס ↑" : mode === "cable" ? "קדימה ↑" : "קפיצה"),
    h("button", { type: "button", className: "item-action-btn pickup-touch-btn", onPointerDown: (e) => e.stopPropagation(), onClick: () => { input.current.pickup = true; }, "aria-label": "הרמה או הנחה של ארגז" }, "G · הרמה"),
    h("button", { type: "button", className: "item-action-btn throw-touch-btn", onPointerDown: (e) => e.stopPropagation(), onClick: () => { input.current.throw = true; }, "aria-label": "זריקת הארגז שמוחזק" }, "H · זריקה"),
    h("button", { type: "button", className: "sneak-touch-btn", onPointerDown: (e) => { e.stopPropagation(); input.current.sneak = true; }, onPointerUp: () => { input.current.sneak = false; }, onPointerLeave: () => { input.current.sneak = false; }, onPointerCancel: () => { input.current.sneak = false; }, "aria-label": "להתגנב בשקט" }, "🤫 התגנבות"),
    (mode === "heli" || mode === "airVehicle" || mode === "swim" || mode === "cable-ladder" || mode === "cable") && h("button", { className: "vehicle-down-btn", onPointerDown: (e) => { e.stopPropagation(); if (mode === "cable-ladder" || mode === "cable") input.current.keys.add("ArrowDown"); else input.current.down = true; }, onPointerUp: () => { input.current.keys.delete("ArrowDown"); input.current.down = false; }, onPointerCancel: () => { input.current.keys.delete("ArrowDown"); input.current.down = false; } }, mode === "cable" ? "אחורה ↓" : "ירידה"),
    ),
    !sceneReady && h("main", { className:"city-loading-screen game-city-loading", dir:"rtl", role:"status", "aria-live":"polite" },
      h("div", { className:"city-loading-shell" },
        h("header", { className:"city-loading-header" },
          h("div", { className:"city-loading-logo" }, "🏙️"),
          h("div", { className:"city-loading-title" },
            h("span", null, "ברוכים הבאים אל"),
            h("h1", null, "STAIRWAY CITY"),
            h("p", null, "עיר שלמה של הרפתקאות")
          )
        ),
        worldBuildError ? h("div", { className:"city-loading-error", role:"alert" },
          h("p", null, "לא הצלחנו להכין את העיר."),
          h("button", { type:"button", onClick:() => window.location.reload() }, "נסה לטעון מחדש")
        ) : null,
        h("div", { className:"city-loading-art-frame" },
          h("img", { src:cityPreview || "./city-loading-panorama.svg", alt:cityPreview ? "צילום פנורמי אמיתי מתוך העיר התלת־ממדית" : "תצוגת טעינה של העיר", draggable:false }),
          h("span", { className:"city-loading-art-label" }, cityPreview ? "צילום מתוך העיר האמיתית במשחק" : "תצוגה מקדימה של העיר")
        ),
        h("footer", { className:"city-loading-footer" },
          h("div", { className:"city-loading-progress-line" },
            h("span", null, sceneStatus || (sceneProgress < 88 ? "בונים את הרחובות, האיים והתושבים..." : sceneProgress < 96 ? "מפעילים את מנוע התלת־ממד..." : "מציגים את התמונה הראשונה של העיר...")),
            h("strong", null, sceneProgress + "%")
          ),
          h("div", { className:"city-loading-progress-track" }, h("span", { style:{ width:sceneProgress + "%" } })),
          h("div", { className:"city-loading-footnote" },
            h("span", null, "🌳 מכינים את הרחובות והגנים"),
            h("span", null, "🏝️ טוענים את האיים")
          )
        )
      )
    ),
    shopOpen && h(ShopPanel, {
      points:shopSave.points, ownedItems:shopSave.ownedItems, island:shopSave.customIsland,
      notice:shopNotice, onBuy:buyShopItem, onCreateIsland:createPlayerIsland,
      onExpandIsland:expandPlayerIsland, onBuildIslandItem:buildOnPlayerIsland,
      onStormIsland:stormPlayerIsland, onRepairIslandStructure:repairPlayerIslandStructure,
      onRechargeIslandShield:rechargePlayerIslandShield, onClose:() => setShopOpen(false)
    })
  );
}
