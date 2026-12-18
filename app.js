/* GRO Monitor Territorial MT
   Monitoramento dos 142 municípios de Mato Grosso.
   Fonte cartográfica: INTERMAT - Limite Político Administrativo.
   Agrupamento das geometrias pelo código IBGE (mn_cod).
*/
"use strict";

const DB_NAME = "GRO_Monitor_MT";
const STORE = "dados";
const BOUNDARIES_KEY = "limites_municipios_mt_v1";
const SELECTED_KEY = "gro_municipio_selecionado";

const INTERMAT_URL =
  "https://intergeo.intermat.mt.gov.br/server/rest/services/INTERMAT_CARTOGRAFIA/Base_Cartografica_Completa/FeatureServer/13/query";

const DENISE_CODE = "5103452";

const $ = (id) => document.getElementById(id);

let map = null;
let boundaryLayer = null;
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

/* CONEXÃO */
function setConnection() {
  $("connection").textContent = navigator.onLine ? "ONLINE" : "OFFLINE";
}

window.addEventListener("online", () => {
  setConnection();
  if (!boundariesByCode.size) fetchOfficialBoundaries();
});

window.addEventListener("offline", setConnection);

/* BANCO DE DADOS OFFLINE */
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

/* NORMALIZAÇÃO DOS DADOS */
function normalizeCode(value) {
  return String(value || "").trim().replace(/\D/g, "");
}

function getFeatureProperties(feature) {
  return feature.properties || feature.attributes || {};
}

function isAreaIsolada(name) {
  return String(name || "")
    .trim()
    .toUpperCase()
    .startsWith("ÁREA ISOLADA");
}

/* AGRUPAR AS FEIÇÕES PELO CÓDIGO IBGE */
function groupMunicipalities(geojson) {
  if (
    !geojson ||
    geojson.type !== "FeatureCollection" ||
    !Array.isArray(geojson.features)
  ) {
    throw new Error("O INTERMAT não retornou uma coleção GeoJSON válida.");
  }

  const groups = new Map();

  for (const feature of geojson.features) {
    if (!feature.geometry || !feature.geometry.coordinates) continue;

    const properties = getFeatureProperties(feature);
    const code = normalizeCode(properties.mn_cod);
    const name = String(properties.mn_no || "").trim();

    if (!code || !name) continue;

    const geometry = feature.geometry;
    let polygons = [];

    if (geometry.type === "Polygon") {
      polygons = [geometry.coordinates];
    } else if (geometry.type === "MultiPolygon") {
      polygons = geometry.coordinates;
    } else {
      continue;
    }

    if (!polygons.length) continue;

    if (!groups.has(code)) {
      groups.set(code, {
        code,
        name: "",
        polygons: []
      });
    }

    const group = groups.get(code);

    // O nome principal prevalece sobre "ÁREA ISOLADA DE...".
    if (!isAreaIsolada(name)) {
      group.name = name;
    } else if (!group.name) {
      group.name = name.replace(/^ÁREA ISOLADA DE\s*/i, "");
    }

    // Preserva todas as partes territoriais do mesmo município.
    for (const polygon of polygons) {
      if (Array.isArray(polygon) && polygon.length) {
        group.polygons.push(polygon);
      }
    }
  }

  const municipalities = [];

  for (const group of groups.values()) {
    if (!group.polygons.length) continue;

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
    throw new Error("Nenhum limite municipal válido foi encontrado.");
  }

  return municipalities;
}

/* CARREGAR LISTA NO SELETOR */
function populateMunicipalitySelect() {
  const select = $("municipalitySelect");
  const search = $("municipalitySearch");

  if (!select) return;

  const previousValue =
    selectedMunicipality?.code ||
    localStorage.getItem(SELECTED_KEY) ||
    DENISE_CODE;

  const term = search
    ? search.value.trim().toLocaleUpperCase("pt-BR")
    : "";

  const filtered = allMunicipalities.filter((municipality) =>
    municipality.name.toLocaleUpperCase("pt-BR").includes(term)
  );

  select.innerHTML = "";

  for (const municipality of filtered) {
    const option = document.createElement("option");
    option.value = municipality.code;
    option.textContent = municipality.name;
    select.appendChild(option);
  }

  const matching = filtered.find((item) => item.code === previousValue);

  if (matching) {
    select.value = matching.code;
  } else if (filtered.length) {
    select.value = filtered[0].code;
  }

  if (!filtered.length) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "Nenhum município encontrado";
    select.appendChild(option);
  }

  if ($("municipalityInfo")) {
    $("municipalityInfo").textContent =
      allMunicipalities.length +
      " municípios carregados. " +
      boundariesByCode.size +
      " limites disponíveis neste aparelho.";
  }
}

/* MAPA */
function initMap() {
  if (!window.L) {
    $("statusDetail").textContent =
      "Biblioteca do mapa não carregada. Verifique sua conexão.";
    return;
  }

  map = L.map("map", { zoomControl: true }).setView(
    [-14.73, -57.05],
    7
  );

  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).addTo(map);
}

/* DESENHAR LIMITE MUNICIPAL */
function drawBoundary(data) {
  boundary = data;

  if (map && window.L) {
    if (boundaryLayer) {
      map.removeLayer(boundaryLayer);
    }

    boundaryLayer = L.geoJSON(data, {
      style: {
        color: "#e3a400",
        weight: 3,
        opacity: 1,
        fillColor: "#f6ca52",
        fillOpacity: 0.13
      }
    }).addTo(map);

    const bounds = boundaryLayer.getBounds();

    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [15, 15] });
    }
  }

  $("boundaryState").textContent = "CARREGADO";
  $("downloadKmlBtn").disabled = false;
}

/* CARREGAR MUNICÍPIOS DO INTERMAT */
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
      throw new Error("Erro HTTP " + response.status + " ao consultar o INTERMAT.");
    }

    const data = await response.json();

    if (data.error) {
      throw new Error(
        data.error.message || "O serviço do INTERMAT retornou um erro."
      );
    }

    const municipalities = groupMunicipalities(data);

    // A consulta esperada contém 149 feições agrupadas em 142 códigos.
    console.info(
      "INTERMAT:",
      data.features.length,
      "feições recebidas;",
      municipalities.length,
      "municípios agrupados."
    );

    const stored = {
      version: 1,
      savedAt: new Date().toISOString(),
      municipalities
    };

    await saveBoundaries(stored);

    applyMunicipalityData(municipalities);

    $("statusDetail").textContent =
      municipalities.length +
      " municípios carregados e armazenados neste aparelho.";

  } catch (error) {
    console.error("Erro ao consultar INTERMAT:", error);

    const cached = await readBoundaries().catch(() => null);

    if (cached && Array.isArray(cached.municipalities)) {
      applyMunicipalityData(cached.municipalities);

      $("statusDetail").textContent =
        "Sem conexão com o INTERMAT. Utilizando os limites municipais armazenados neste aparelho.";

    } else {
      $("boundaryState").textContent = "FALHA NO LIMITE";
      $("downloadKmlBtn").disabled = true;

      $("statusDetail").textContent =
        "Não foi possível obter os limites do INTERMAT e não há base offline salva. Verifique a conexão e tente novamente. Detalhe: " +
        error.message;
    }
  }
}

/* APLICAR BASE MUNICIPAL */
function applyMunicipalityData(municipalities) {
  allMunicipalities = municipalities;
  boundariesByCode = new Map();

  for (const municipality of municipalities) {
    boundariesByCode.set(municipality.code, municipality.feature);
  }

  populateMunicipalitySelect();

  const savedCode = localStorage.getItem(SELECTED_KEY) || DENISE_CODE;

  let initial = municipalities.find((item) => item.code === savedCode);

  if (!initial) {
    initial = municipalities.find((item) => item.code === DENISE_CODE);
  }

  if (!initial) initial = municipalities[0];

  if (initial) {
    loadMunicipality(initial.code, false);
  }

  $("municipalityInfo").textContent =
    municipalities.length +
    " municípios disponíveis. Limites armazenados para uso offline.";
}

/* SELECIONAR E CARREGAR MUNICÍPIO */
function loadMunicipality(code, saveSelection = true) {
  const municipality = allMunicipalities.find(
    (item) => item.code === String(code)
  );

  if (!municipality) {
    $("statusDetail").textContent =
      "Selecione um município válido na lista.";
    return;
  }

  selectedMunicipality = municipality;

  if (saveSelection) {
    localStorage.setItem(SELECTED_KEY, municipality.code);
  }

  // Evita disparar um alerta falso ao trocar de município.
  lastInside = null;
  suppressNextAlert = true;

  drawBoundary(municipality.feature);

  $("municipalityInfo").textContent =
    municipality.name +
    " - MT | Código IBGE: " +
    municipality.code;

  $("territoryStatus").textContent = "AGUARDANDO GPS";
  $("statusCard").classList.remove("inside", "outside");

  $("statusDetail").textContent =
    "Limite de " +
    municipality.name +
    "-MT carregado. Inicie o monitoramento GPS.";

  recheckLastPosition();
}

/* REPROCESSAR ÚLTIMA POSIÇÃO */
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

/* VERIFICAÇÃO GEOGRÁFICA */
function pointInRing(point, ring) {
  const x = point[0];
  const y = point[1];
  let inside = false;

  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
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

  const geometry = boundary.geometry;
  const point = [lng, lat];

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

/* ATUALIZAÇÃO DA SITUAÇÃO TERRITORIAL */
function updateStatus(inside, accuracy) {
  const card = $("statusCard");
  const name = selectedMunicipality?.name || "município selecionado";

  card.classList.toggle("inside", inside);
  card.classList.toggle("outside", !inside);

  $("territoryStatus").textContent = inside
    ? "DENTRO"
    : "FORA DO MUNICÍPIO";

  $("statusDetail").textContent = inside
    ? "Sua posição está dentro dos limites territoriais de " + name + "-MT."
    : "ATENÇÃO: sua posição foi identificada fora dos limites territoriais de " + name + "-MT.";

  $("gpsBadge").textContent =
    "GPS ATIVO · ±" + Math.round(accuracy) + " m";

  $("gpsBadge").className =
    "pill " + (inside ? "good" : "bad");
}

/* ALERTA SONORO E VIBRAÇÃO */
function triggerAlert() {
  const now = Date.now();

  if (now < alertLockUntil) return;

  alertLockUntil = now + 8000;

  if (navigator.vibrate) {
    navigator.vibrate([500, 180, 500, 180, 800]);
  }

  try {
    const AudioContext =
      window.AudioContext || window.webkitAudioContext;

    if (AudioContext) {
      const ctx = new AudioContext();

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
    }
  } catch (error) {
    console.warn("Áudio indisponível:", error);
  }
}

/* RECEBER POSIÇÃO GPS */
function onPosition(position) {
  const { latitude, longitude, accuracy } = position.coords;

  lastPosition = { latitude, longitude, accuracy };

  $("accuracy").textContent = "± " + Math.round(accuracy) + " m";
  $("coords").textContent =
    latitude.toFixed(6) + ", " + longitude.toFixed(6);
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

  $("gpsBadge").textContent =
    "GPS ATIVO · ±" + Math.round(accuracy) + " m";
  $("gpsBadge").className = "pill good";

  if (accuracy > 100) {
    $("statusDetail").textContent =
      "GPS ativo, mas com baixa precisão (±" +
      Math.round(accuracy) +
      " m). Aguardando leitura melhor.";

    $("gpsBadge").textContent = "GPS IMPRECISO";
    $("gpsBadge").className = "pill neutral";
    return;
  }

  const inside = isInsideMunicipality(latitude, longitude);

  if (inside === null) {
    $("territoryStatus").textContent = "AGUARDANDO LIMITE MUNICIPAL";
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
    triggerAlert();
  }

  lastInside = inside;
}

/* ERROS DO GPS */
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

/* INICIAR MONITORAMENTO */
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

  $("statusDetail").textContent =
    "Monitoramento iniciado para " +
    selectedMunicipality.name +
    ". Aguardando posição GPS...";
}

/* PARAR MONITORAMENTO */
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

/* EXPORTAR LIMITE MUNICIPAL EM KML */
function downloadKML() {
  if (!boundary || !boundary.geometry || !selectedMunicipality) return;

  const geometry = boundary.geometry;

  const polygons =
    geometry.type === "MultiPolygon"
      ? geometry.coordinates
      : [geometry.coordinates];

  const polygonKml = polygons.map((rings) => {
    const outer = rings[0]
      .map((p) => `${p[0]},${p[1]},0`)
      .join(" ");

    const holes = rings.slice(1).map((ring) =>
      `<innerBoundaryIs><LinearRing><coordinates>${
        ring.map((p) => `${p[0]},${p[1]},0`).join(" ")
      }</coordinates></LinearRing></innerBoundaryIs>`
    ).join("");

    return `<Polygon><tessellate>1</tessellate><outerBoundaryIs><LinearRing><coordinates>${outer}</coordinates></LinearRing></outerBoundaryIs>${holes}</Polygon>`;
  }).join("");

  const name = selectedMunicipality.name;
  const code = selectedMunicipality.code;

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
    name.toLocaleLowerCase("pt-BR").replace(/\s+/g, "_") +
    "_mt.kml";

  a.click();

  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* BOTÕES */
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

/* INICIALIZAÇÃO */
(async function boot() {
  setConnection();
  initMap();

  $("gpsBadge").textContent = "GPS NÃO INICIADO";
  $("territoryStatus").textContent = "AGUARDANDO LIMITE MUNICIPAL";

  $("startBtn").disabled = false;
  $("stopBtn").disabled = true;
  $("downloadKmlBtn").disabled = true;

  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("./sw.js?v=5")
      .catch((error) => {
        console.warn("Falha ao registrar Service Worker:", error);
      });
  }

  // Primeiro tenta a base já armazenada no aparelho.
  const cached = await readBoundaries().catch(() => null);

  if (cached && Array.isArray(cached.municipalities)) {
    applyMunicipalityData(cached.municipalities);

    $("statusDetail").textContent =
      "Limites municipais carregados do armazenamento offline.";

    // Se houver internet, consulta a base oficial novamente.
    if (navigator.onLine) {
      fetchOfficialBoundaries();
    }
  } else {
    await fetchOfficialBoundaries();
  }
})();