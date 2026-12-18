
/* =========================================================
   GRO MONITOR TERRITORIAL MT
   142 municípios de Mato Grosso
   Fonte: INTERMAT - Limite Político Administrativo
   Agrupamento pelo código IBGE (mn_cod)
   ========================================================= */

"use strict";

const DB_NAME = "GRO_Monitor_MT";
const STORE = "dados";
const BOUNDARIES_KEY = "limites_municipios_mt_v2";
const SELECTED_KEY = "gro_municipio_selecionado";
const DENISE_CODE = "5103452";

const INTERMAT_URL =
  "https://intergeo.intermat.mt.gov.br/server/rest/services/INTERMAT_CARTOGRAFIA/Base_Cartografica_Completa/FeatureServer/13/query";

const $ = (id) => document.getElementById(id);

let map = null;
let boundaryLayer = null;
let neighborLayer = null;
let neighborLabels = [];
let positionMarker = null;
let accuracyCircle = null;
let watchId = null;

let allMunicipalities = [];
let boundariesByCode = new Map();
let boundary = null;
let selectedMunicipality = null;

let lastInside = null;
let lastPosition = null;
let alertLockUntil = 0;
let suppressNextAlert = false;

/* =========================================================
   CONEXÃO
   ========================================================= */

function setConnection() {
  $("connection").textContent =
    navigator.onLine ? "ONLINE" : "OFFLINE";
}

window.addEventListener("online", () => {
  setConnection();

  if (!boundariesByCode.size) {
    fetchOfficialBoundaries();
  }
});

window.addEventListener("offline", setConnection);

/* =========================================================
   BANCO DE DADOS INDEXEDDB
   ========================================================= */

function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE);
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function saveBoundaries(data) {
  const db = await openDB();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");

    tx.objectStore(STORE).put(data, BOUNDARIES_KEY);

    tx.oncomplete = () => {
      db.close();
      resolve();
    };

    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

async function readBoundaries() {
  const db = await openDB();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const request = tx.objectStore(STORE).get(BOUNDARIES_KEY);

    request.onsuccess = () => {
      const result = request.result || null;
      db.close();
      resolve(result);
    };

    request.onerror = () => {
      db.close();
      reject(request.error);
    };
  });
}

/* =========================================================
   ORGANIZAÇÃO DA BASE TERRITORIAL
   ========================================================= */

function normalizeCode(value) {
  return String(value || "").trim().replace(/\D/g, "");
}

function isAreaIsolada(name) {
  return String(name || "")
    .trim()
    .toUpperCase()
    .startsWith("ÁREA ISOLADA");
}

function groupMunicipalities(geojson) {
  if (
    !geojson ||
    geojson.type !== "FeatureCollection" ||
    !Array.isArray(geojson.features)
  ) {
    throw new Error("GeoJSON do INTERMAT inválido.");
  }

  const groups = new Map();

  for (const feature of geojson.features) {
    if (!feature.geometry || !feature.geometry.coordinates) {
      continue;
    }

    const props = feature.properties || feature.attributes || {};
    const code = normalizeCode(props.mn_cod);
    const name = String(props.mn_no || "").trim();

    if (!code || !name) continue;

    let polygons = [];

    if (feature.geometry.type === "Polygon") {
      polygons = [feature.geometry.coordinates];
    } else if (feature.geometry.type === "MultiPolygon") {
      polygons = feature.geometry.coordinates;
    } else {
      continue;
    }

    if (!groups.has(code)) {
      groups.set(code, {
        code,
        name: "",
        polygons: []
      });
    }

    const group = groups.get(code);

    if (!isAreaIsolada(name)) {
      group.name = name;
    } else if (!group.name) {
      group.name = name.replace(/^ÁREA ISOLADA DE\s*/i, "");
    }

    for (const polygon of polygons) {
      if (Array.isArray(polygon) && polygon.length) {
        group.polygons.push(polygon);
      }
    }
  }

  const municipalities = [];

  for (const group of groups.values()) {
    if (!group.polygons.length || !group.name) continue;

    const feature = {
      type: "Feature",
      properties: {
        municipio: group.name,
        codigo_ibge: group.code,
        uf: "MT",
        fonte: "INTERMAT - Limite Político Administrativo"
      },
      geometry: {
        type: "MultiPolygon",
        coordinates: group.polygons
      }
    };

    municipalities.push({
      code: group.code,
      name: group.name,
      feature
    });
  }

  municipalities.sort((a, b) =>
    a.name.localeCompare(b.name, "pt-BR")
  );

  if (!municipalities.length) {
    throw new Error("Nenhum município válido encontrado.");
  }

  return municipalities;
}

/* =========================================================
   SELETOR DE MUNICÍPIOS
   ========================================================= */

function populateMunicipalitySelect() {
  const select = $("municipalitySelect");
  const search = $("municipalitySearch");

  if (!select) return;

  const selectedCode =
    selectedMunicipality?.code ||
    localStorage.getItem(SELECTED_KEY) ||
    DENISE_CODE;

  const term = search
    ? search.value.trim().toLocaleUpperCase("pt-BR")
    : "";

  const filtered = allMunicipalities.filter((municipality) =>
    municipality.name
      .toLocaleUpperCase("pt-BR")
      .includes(term)
  );

  select.innerHTML = "";

  for (const municipality of filtered) {
    const option = document.createElement("option");

    option.value = municipality.code;
    option.textContent = municipality.name;

    select.appendChild(option);
  }

  if (filtered.some((item) => item.code === selectedCode)) {
    select.value = selectedCode;
  } else if (filtered.length) {
    select.value = filtered[0].code;
  } else {
    const option = document.createElement("option");

    option.value = "";
    option.textContent = "Nenhum município encontrado";

    select.appendChild(option);
  }

  if ($("municipalityInfo")) {
    $("municipalityInfo").textContent =
      allMunicipalities.length +
      " municípios disponíveis neste aparelho.";
  }
}

/* =========================================================
   MAPA
   ========================================================= */

function initMap() {
  if (!window.L) {
    $("statusDetail").textContent =
      "Biblioteca do mapa não carregada. Verifique a internet.";
    return;
  }

  map = L.map("map", {
    zoomControl: true
  }).setView([-14.73, -57.05], 7);

  L.tileLayer(
    "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
    {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    }
  ).addTo(map);
}

/* =========================================================
   APOIO GEOGRÁFICO
   ========================================================= */

function getPolygons(feature) {
  if (!feature || !feature.geometry) return [];

  const geometry = feature.geometry;

  if (geometry.type === "Polygon") {
    return [geometry.coordinates];
  }

  if (geometry.type === "MultiPolygon") {
    return geometry.coordinates;
  }

  return [];
}

function getOuterRings(feature) {
  return getPolygons(feature)
    .map((polygon) => polygon[0])
    .filter((ring) => Array.isArray(ring) && ring.length);
}

function getFeatureBounds(feature) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const ring of getOuterRings(feature)) {
    for (const point of ring) {
      minX = Math.min(minX, point[0]);
      minY = Math.min(minY, point[1]);
      maxX = Math.max(maxX, point[0]);
      maxY = Math.max(maxY, point[1]);
    }
  }

  return { minX, minY, maxX, maxY };
}

function boundsOverlap(a, b) {
  return !(
    a.maxX < b.minX ||
    b.maxX < a.minX ||
    a.maxY < b.minY ||
    b.maxY < a.minY
  );
}

/* =========================================================
   IDENTIFICAR MUNICÍPIOS VIZINHOS
   ========================================================= */

function vertexKey(point) {
  return (
    Number(point[0]).toFixed(5) +
    "|" +
    Number(point[1]).toFixed(5)
  );
}

function buildVertexIndex() {
  const index = new Map();

  for (const municipality of allMunicipalities) {
    const code = municipality.code;

    for (const ring of getOuterRings(municipality.feature)) {
      for (const point of ring) {
        const key = vertexKey(point);

        if (!index.has(key)) {
          index.set(key, new Set());
        }

        index.get(key).add(code);
      }
    }
  }

  return index;
}

let vertexIndex = null;

function findNeighborMunicipalities(selected) {
  if (!selected || !allMunicipalities.length) return [];

  if (!vertexIndex) {
    vertexIndex = buildVertexIndex();
  }

  const selectedBounds = getFeatureBounds(selected.feature);
  const selectedKeys = new Set();

  for (const ring of getOuterRings(selected.feature)) {
    for (const point of ring) {
      selectedKeys.add(vertexKey(point));
    }
  }

  const neighbors = [];

  for (const municipality of allMunicipalities) {
    if (municipality.code === selected.code) continue;

    const candidateBounds = getFeatureBounds(municipality.feature);

    if (!boundsOverlap(selectedBounds, candidateBounds)) {
      continue;
    }

    let sharedVertices = 0;

    for (const ring of getOuterRings(municipality.feature)) {
      for (const point of ring) {
        if (selectedKeys.has(vertexKey(point))) {
          sharedVertices++;

          if (sharedVertices >= 2) break;
        }
      }

      if (sharedVertices >= 2) break;
    }

    if (sharedVertices >= 2) {
      neighbors.push(municipality);
    }
  }

  return neighbors;
}

/* =========================================================
   RÓTULOS DOS MUNICÍPIOS NO MAPA
   ========================================================= */

function getLabelPosition(feature) {
  const rings = getOuterRings(feature);

  if (!rings.length) return null;

  let largestRing = rings[0];
  let largestLength = 0;

  for (const ring of rings) {
    if (ring.length > largestLength) {
      largestLength = ring.length;
      largestRing = ring;
    }
  }

  let sumX = 0;
  let sumY = 0;
  let count = 0;

  for (const point of largestRing) {
    sumX += point[0];
    sumY += point[1];
    count++;
  }

  if (!count) return null;

  return [sumY / count, sumX / count];
}

function addMunicipalityLabel(municipality, className) {
  const position = getLabelPosition(municipality.feature);

  if (!position || !map) return;

  const icon = L.divIcon({
    className: "gro-map-label " + className,
    html: `<span>${municipality.name}</span>`,
    iconSize: null
  });

  const marker = L.marker(position, {
    icon,
    interactive: true,
    keyboard: false
  }).addTo(map);

  marker.bindPopup(
    "<strong>" + municipality.name + "-MT</strong><br>" +
    "Código IBGE: " + municipality.code
  );

  neighborLabels.push(marker);
}

function clearNeighborLayers() {
  if (neighborLayer && map) {
    map.removeLayer(neighborLayer);
  }

  neighborLayer = null;

  for (const marker of neighborLabels) {
    if (map) map.removeLayer(marker);
  }

  neighborLabels = [];
}

/* =========================================================
   DESENHAR MUNICÍPIO SELECIONADO E VIZINHOS
   ========================================================= */

function drawBoundary(data) {
  boundary = data;

  if (map && window.L) {
    if (boundaryLayer) {
      map.removeLayer(boundaryLayer);
    }

    clearNeighborLayers();

    const neighbors =
      findNeighborMunicipalities(selectedMunicipality);

    const neighborFeatures = neighbors.map((item) => item.feature);

    if (neighborFeatures.length) {
      neighborLayer = L.geoJSON(
        {
          type: "FeatureCollection",
          features: neighborFeatures
        },
        {
          style: {
            color: "#1976d2",
            weight: 2,
            opacity: 1,
            fillColor: "#64b5f6",
            fillOpacity: 0.16
          },
          onEachFeature: (feature, layer) => {
            const name = feature.properties.municipio;
            const code = feature.properties.codigo_ibge;

            layer.bindPopup(
              "<strong>" + name + "-MT</strong><br>" +
              "Município vizinho<br>" +
              "Código IBGE: " + code
            );
          }
        }
      ).addTo(map);

      for (const municipality of neighbors) {
        addMunicipalityLabel(municipality, "neighbor-label");
      }
    }

    boundaryLayer = L.geoJSON(data, {
      style: {
        color: "#e3a400",
        weight: 4,
        opacity: 1,
        fillColor: "#f6ca52",
        fillOpacity: 0.25
      },
      onEachFeature: (feature, layer) => {
        layer.bindPopup(
          "<strong>" +
          selectedMunicipality.name +
          "-MT</strong><br>Município selecionado"
        );
      }
    }).addTo(map);

    addMunicipalityLabel(
      selectedMunicipality,
      "selected-label"
    );

    const bounds = boundaryLayer.getBounds();

    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [25, 25] });
    }

    updateMapLegend(neighbors.length);
  }

  $("boundaryState").textContent = "CARREGADO";
  $("downloadKmlBtn").disabled = false;
}

/* =========================================================
   LEGENDA DO MAPA
   ========================================================= */

function updateMapLegend(neighborCount) {
  const legend = document.querySelector(".map-legend");

  if (!legend) return;

  legend.innerHTML = `
    <span>
      <i class="legend-boundary"></i>
      Município selecionado
    </span>
    <span>
      <i style="display:inline-block;width:17px;height:4px;background:#1976d2"></i>
      Municípios vizinhos (${neighborCount})
    </span>
    <span>
      <i class="legend-location"></i>
      Sua localização
    </span>
  `;
}

/* =========================================================
   CARREGAR BASE DO INTERMAT
   ========================================================= */

async function fetchOfficialBoundaries() {
  $("boundaryState").textContent = "CARREGANDO...";
  $("statusDetail").textContent =
    "Consultando os limites territoriais oficiais do INTERMAT...";

  try {
    const params = new URLSearchParams({
      where: "1=1",
      outFields: "mn_no,mn_cod,objectid_1",
      returnGeometry: "true",
      outSR: "4326",
      f: "geojson",
      resultRecordCount: "1000"
    });

    const response = await fetch(
      INTERMAT_URL + "?" + params.toString(),
      { cache: "no-store" }
    );

    if (!response.ok) {
      throw new Error("Erro HTTP " + response.status);
    }

    const data = await response.json();

    if (data.error) {
      throw new Error(
        data.error.message || "Erro retornado pelo INTERMAT."
      );
    }

    if (!Array.isArray(data.features)) {
      throw new Error("O INTERMAT não retornou as feições.");
    }

    const municipalities = groupMunicipalities(data);

    console.info(
      "INTERMAT:",
      data.features.length,
      "feições recebidas;",
      municipalities.length,
      "municípios agrupados."
    );

    if (municipalities.length < 140) {
      throw new Error(
        "A quantidade de municípios recebida parece incompleta: " +
        municipalities.length
      );
    }

    const stored = {
      version: 2,
      savedAt: new Date().toISOString(),
      municipalities
    };

    await saveBoundaries(stored);

    applyMunicipalityData(municipalities);

    $("statusDetail").textContent =
      municipalities.length +
      " municípios carregados e armazenados para uso offline.";

  } catch (error) {
    console.error("Erro ao consultar INTERMAT:", error);

    const cached = await readBoundaries().catch(() => null);

    if (
      cached &&
      Array.isArray(cached.municipalities) &&
      cached.municipalities.length
    ) {
      applyMunicipalityData(cached.municipalities);

      $("statusDetail").textContent =
        "Sem acesso ao INTERMAT. Utilizando a base municipal armazenada neste aparelho.";

    } else {
      $("boundaryState").textContent = "FALHA NO LIMITE";
      $("downloadKmlBtn").disabled = true;

      $("statusDetail").textContent =
        "Não foi possível obter os limites municipais. Verifique a conexão e tente novamente. " +
        error.message;
    }
  }
}

/* =========================================================
   APLICAR BASE MUNICIPAL
   ========================================================= */

function applyMunicipalityData(municipalities) {
  allMunicipalities = municipalities;

  boundariesByCode = new Map();

  for (const municipality of municipalities) {
    boundariesByCode.set(
      municipality.code,
      municipality.feature
    );
  }

  vertexIndex = null;

  populateMunicipalitySelect();

  const savedCode =
    localStorage.getItem(SELECTED_KEY) || DENISE_CODE;

  let initial = municipalities.find(
    (item) => item.code === savedCode
  );

  if (!initial) {
    initial = municipalities.find(
      (item) => item.code === DENISE_CODE
    );
  }

  if (!initial) initial = municipalities[0];

  if (initial) {
    loadMunicipality(initial.code, false);
  }

  $("municipalityInfo").textContent =
    municipalities.length +
    " municípios disponíveis. Base armazenada para uso offline.";
}

/* =========================================================
   SELECIONAR MUNICÍPIO
   ========================================================= */

function loadMunicipality(code, saveSelection = true) {
  const municipality = allMunicipalities.find(
    (item) => item.code === String(code)
  );

  if (!municipality) {
    $("statusDetail").textContent =
      "Selecione um município válido.";
    return;
  }

  selectedMunicipality = municipality;

  if (saveSelection) {
    localStorage.setItem(SELECTED_KEY, municipality.code);
  }

  lastInside = null;
  suppressNextAlert = true;

  drawBoundary(municipality.feature);

  $("municipalityInfo").textContent =
    municipality.name +
    "-MT | Código IBGE: " +
    municipality.code;

  $("territoryStatus").textContent = "AGUARDANDO GPS";
  $("statusCard").classList.remove("inside", "outside");

  $("statusDetail").textContent =
    "Limite de " +
    municipality.name +
    "-MT carregado. Inicie o monitoramento GPS.";

  recheckLastPosition();
}

/* =========================================================
   REPROCESSAR ÚLTIMA POSIÇÃO
   ========================================================= */

function recheckLastPosition() {
  if (!lastPosition) return;

  onPosition({
    coords: {
      latitude: lastPosition.latitude,
      longitude: lastPosition.longitude,
      accuracy: lastPosition.accuracy
    },
    timestamp: Date.now()
  });
}

/* =========================================================
   VERIFICAÇÃO GEOGRÁFICA
   ========================================================= */

function pointInRing(point, ring) {
  const x = point[0];
  const y = point[1];

  let inside = false;

  for (
    let i = 0, j = ring.length - 1;
    i < ring.length;
    j = i++
  ) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];

    const intersect =
      ((yi > y) !== (yj > y)) &&
      (
        x <
        ((xj - xi) * (y - yi)) /
        ((yj - yi) || Number.EPSILON) +
        xi
      );

    if (intersect) inside = !inside;
  }

  return inside;
}

function pointInPolygon(point, rings) {
  if (!rings || !rings.length) return false;

  let inside = false;

  for (const ring of rings) {
    if (pointInRing(point, ring)) {
      inside = !inside;
    }
  }

  return inside;
}

function isInsideMunicipality(lat, lng) {
  if (!boundary || !boundary.geometry) return null;

  const point = [lng, lat];
  const geometry = boundary.geometry;

  if (geometry.type === "Polygon") {
    return pointInPolygon(point, geometry.coordinates);
  }

  if (geometry.type === "MultiPolygon") {
    return geometry.coordinates.some((polygon) =>
      pointInPolygon(point, polygon)
    );
  }

  return null;
}

/* =========================================================
   SITUAÇÃO TERRITORIAL NA TELA
   ========================================================= */

function updateStatus(inside, accuracy) {
  const card = $("statusCard");
  const name =
    selectedMunicipality?.name || "município selecionado";

  card.classList.toggle("inside", inside);
  card.classList.toggle("outside", !inside);

  $("territoryStatus").textContent = inside
    ? "DENTRO DO MUNICÍPIO"
    : "FORA DO MUNICÍPIO";

  $("statusDetail").textContent = inside
    ? "Sua localização está DENTRO dos limites territoriais de " +
      name +
      "-MT. Precisão GPS: ±" +
      Math.round(accuracy) +
      " metros."
    : "ATENÇÃO! Sua localização está FORA dos limites territoriais de " +
      name +
      "-MT. Precisão GPS: ±" +
      Math.round(accuracy) +
      " metros.";

  $("gpsBadge").textContent =
    "GPS ATIVO · ±" + Math.round(accuracy) + " m";

  $("gpsBadge").className =
    "pill " + (inside ? "good" : "bad");
}

/* =========================================================
   ALERTA SONORO, VIBRAÇÃO E AVISO FALADO
   ========================================================= */

function triggerAlert(inside) {
  const now = Date.now();

  if (now < alertLockUntil) return;

  alertLockUntil = now + 8000;

  // Vibração original
  if (navigator.vibrate) {
    navigator.vibrate([500, 180, 500, 180, 800]);
  }

  // Alerta sonoro original
  try {
    const AudioContext =
      window.AudioContext || window.webkitAudioContext;

    if (AudioContext) {
      const ctx = new AudioContext();

      const playSound = () => {
        [0, 0.35, 0.7].forEach((delay) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();

          osc.type = "square";
          osc.frequency.value = 880;
          gain.gain.value = 0.16;

          osc.connect(gain);
          gain.connect(ctx.destination);

          osc.start(ctx.currentTime + delay);
          osc.stop(ctx.currentTime + delay + 0.2);
        });

        setTimeout(() => ctx.close(), 1500);
      };

      if (ctx.state === "suspended") {
        ctx.resume().then(playSound).catch((error) => {
          console.warn("Não foi possível ativar o áudio:", error);
        });
      } else {
        playSound();
      }
    }
  } catch (error) {
    console.warn("Áudio indisponível:", error);
  }

  // Aviso falado em português brasileiro
  try {
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();

      const mensagem = inside
        ? "Atenção! Você retornou ao limite do município."
        : "Atenção! Você está fora do limite do município selecionado.";

      const fala = new SpeechSynthesisUtterance(mensagem);

      fala.lang = "pt-BR";
      fala.rate = 0.95;
      fala.pitch = 1;
      fala.volume = 1;

      window.speechSynthesis.speak(fala);
    } else {
      console.warn("Este navegador não oferece síntese de voz.");
    }
  } catch (error) {
    console.warn("Aviso falado indisponível:", error);
  }
}

/* =========================================================
   RECEBER POSIÇÃO GPS
   ========================================================= */

function onPosition(position) {
  const {
    latitude,
    longitude,
    accuracy
  } = position.coords;

  lastPosition = {
    latitude,
    longitude,
    accuracy
  };

  $("accuracy").textContent =
    "± " + Math.round(accuracy) + " m";

  $("coords").textContent =
    latitude.toFixed(6) +
    ", " +
    longitude.toFixed(6);

  $("lastUpdate").textContent =
    new Date(position.timestamp).toLocaleTimeString("pt-BR");

  if (map && window.L) {
    const latlng = [latitude, longitude];

    if (!positionMarker) {
      positionMarker = L.circleMarker(latlng, {
        radius: 8,
        color: "#fff",
        weight: 3,
        fillColor: "#1976d2",
        fillOpacity: 1
      }).addTo(map).bindPopup("Sua localização");

      accuracyCircle = L.circle(latlng, {
        radius: accuracy,
        color: "#1976d2",
        weight: 1,
        fillOpacity: 0.08
      }).addTo(map);

    } else {
      positionMarker.setLatLng(latlng);
      accuracyCircle.setLatLng(latlng).setRadius(accuracy);
    }
  }

  if (accuracy > 100) {
    $("gpsBadge").textContent = "GPS IMPRECISO";
    $("gpsBadge").className = "pill neutral";

    $("territoryStatus").textContent =
      "AGUARDANDO PRECISÃO DO GPS";

    $("statusDetail").textContent =
      "GPS ativo, mas com precisão de ±" +
      Math.round(accuracy) +
      " metros. Aguardando uma leitura melhor para confirmar se está dentro ou fora do município.";

    return;
  }

  const inside = isInsideMunicipality(latitude, longitude);

  if (inside === null) {
    $("territoryStatus").textContent =
      "AGUARDANDO LIMITE MUNICIPAL";

    $("statusDetail").textContent =
      "GPS ativo. Aguardando o carregamento do limite municipal.";

    return;
  }

  updateStatus(inside, accuracy);

  if (suppressNextAlert) {
    suppressNextAlert = false;
  } else if (
    (lastInside === null && !inside) ||
    (lastInside !== null && lastInside !== inside)
  ) {
    triggerAlert(inside);
  }

  lastInside = inside;
}

/* =========================================================
   ERROS GPS
   ========================================================= */

function onGpsError(error) {
  const messages = {
    1: "Permissão de localização negada. Autorize o GPS nas configurações do navegador.",
    2: "Localização indisponível. Verifique o GPS do aparelho.",
    3: "Tempo esgotado ao obter localização. Tente novamente."
  };

  $("statusDetail").textContent =
    messages[error.code] || "Erro ao obter localização.";

  $("gpsBadge").textContent = "ERRO GPS";
  $("gpsBadge").className = "pill neutral";
}

/* =========================================================
   INICIAR MONITORAMENTO
   ========================================================= */

function startMonitoring() {
  if (!boundary) {
    $("statusDetail").textContent =
      "Carregue um município antes de iniciar o monitoramento.";
    return;
  }

  if (!navigator.geolocation) {
    $("statusDetail").textContent =
      "Este navegador não oferece suporte à geolocalização.";
    return;
  }

  if (watchId !== null) return;

  lastInside = null;

  watchId = navigator.geolocation.watchPosition(
    onPosition,
    onGpsError,
    {
      enableHighAccuracy: true,
      maximumAge: 2000,
      timeout: 20000
    }
  );

  $("startBtn").disabled = true;
  $("stopBtn").disabled = false;

  $("gpsBadge").textContent = "BUSCANDO GPS";
  $("gpsBadge").className = "pill neutral";

  $("territoryStatus").textContent = "AGUARDANDO GPS";

  $("statusDetail").textContent =
    "Monitoramento iniciado para " +
    selectedMunicipality.name +
    "-MT. Aguardando posição GPS...";
}

/* =========================================================
   ENCERRAR MONITORAMENTO
   ========================================================= */

function stopMonitoring() {
  if (watchId !== null) {
    navigator.geolocation.clearWatch(watchId);
  }

  watchId = null;

  $("startBtn").disabled = false;
  $("stopBtn").disabled = true;

  $("gpsBadge").textContent = "GPS PARADO";
  $("gpsBadge").className = "pill neutral";

  $("statusDetail").textContent =
    "Monitoramento encerrado pelo usuário.";
}

/* =========================================================
   EXPORTAR KML DO MUNICÍPIO SELECIONADO
   ========================================================= */

function escapeXML(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function downloadKML() {
  if (!boundary || !boundary.geometry || !selectedMunicipality) {
    return;
  }

  const polygons = getPolygons(boundary);

  const polygonKml = polygons.map((rings) => {
    if (!rings.length) return "";

    const outer = rings[0]
      .map((p) => `${p[0]},${p[1]},0`)
      .join(" ");

    const holes = rings.slice(1).map((ring) =>
      `<innerBoundaryIs><LinearRing><coordinates>${
        ring.map((p) => `${p[0]},${p[1]},0`).join(" ")
      }</coordinates></LinearRing></innerBoundaryIs>`
    ).join("");

    return `
      <Polygon>
        <tessellate>1</tessellate>
        <outerBoundaryIs>
          <LinearRing><coordinates>${outer}</coordinates></LinearRing>
        </outerBoundaryIs>
        ${holes}
      </Polygon>
    `;
  }).join("");

  const name = escapeXML(selectedMunicipality.name);
  const code = escapeXML(selectedMunicipality.code);

  const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
<Document>
<name>Limite Municipal de ${name}-MT</name>
<Placemark>
<name>${name} - MT</name>
<description>Fonte: INTERMAT-MT. Código IBGE ${code}.</description>
<MultiGeometry>${polygonKml}</MultiGeometry>
</Placemark>
</Document>
</kml>`;

  const blob = new Blob([kml], {
    type: "application/vnd.google-earth.kml+xml;charset=utf-8"
  });

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");

  a.href = url;

  a.download =
    "limite_municipal_" +
    selectedMunicipality.name
      .toLocaleLowerCase("pt-BR")
      .replace(/\s+/g, "_") +
    "_mt.kml";

  a.click();

  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* =========================================================
   BOTÕES E CAMPOS
   ========================================================= */

$("startBtn").addEventListener("click", startMonitoring);
$("stopBtn").addEventListener("click", stopMonitoring);

$("locateBtn").addEventListener("click", () => {
  if (lastPosition && map) {
    map.setView(
      [lastPosition.latitude, lastPosition.longitude],
      15
    );
  } else if (navigator.geolocation) {
    navigator.geolocation.getCurrentPosition(
      onPosition,
      onGpsError,
      { enableHighAccuracy: true }
    );
  }
});

$("downloadKmlBtn").addEventListener("click", downloadKML);

$("retryBoundaryBtn").addEventListener("click", async () => {
  $("retryBoundaryBtn").disabled = true;

  await fetchOfficialBoundaries();

  $("retryBoundaryBtn").disabled = false;
});

$("loadMunicipalityBtn").addEventListener("click", () => {
  const code = $("municipalitySelect").value;
  loadMunicipality(code);
});

$("municipalitySearch").addEventListener("input", () => {
  populateMunicipalitySelect();
});

/* =========================================================
   INICIALIZAÇÃO
   ========================================================= */

(async function boot() {
  setConnection();
  initMap();

  $("gpsBadge").textContent = "GPS NÃO INICIADO";
  $("territoryStatus").textContent = "AGUARDANDO LIMITE MUNICIPAL";

  $("startBtn").disabled = false;
  $("stopBtn").disabled = true;
  $("downloadKmlBtn").disabled = true;

  if (
    "serviceWorker" in navigator &&
    location.protocol.startsWith("http")
  ) {
    navigator.serviceWorker.register("./sw.js?v=6")
      .catch((error) => {
        console.warn("Falha ao registrar Service Worker:", error);
      });
  }

  const cached = await readBoundaries().catch(() => null);

  if (
    cached &&
    Array.isArray(cached.municipalities) &&
    cached.municipalities.length
  ) {
    applyMunicipalityData(cached.municipalities);

    $("statusDetail").textContent =
      "Limites municipais carregados do armazenamento offline.";

    if (navigator.onLine) {
      fetchOfficialBoundaries();
    }

  } else {
    await fetchOfficialBoundaries();
  }
})();
