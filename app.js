
/* GRO Monitor Territorial Denise
   Limite municipal carregado de arquivo GeoJSON local.
   Município: Denise-MT
   Código IBGE: 5103452
*/
"use strict";

const DB_NAME = "GRO_Monitor_Denise";
const STORE = "dados";
const BOUNDARY_KEY = "limite_denise_intermat_2021";

const $ = (id) => document.getElementById(id);

let map = null;
let boundaryLayer = null;
let positionMarker = null;
let accuracyCircle = null;
let watchId = null;
let boundary = null;
let lastInside = null;
let lastPosition = null;
let alertLockUntil = 0;

/* CONEXÃO */
function setConnection() {
  $("connection").textContent = navigator.onLine ? "ONLINE" : "OFFLINE";
}

window.addEventListener("online", setConnection);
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

async function saveBoundary(data) {
  const db = await openDB();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(data, BOUNDARY_KEY);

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

async function readBoundary() {
  const db = await openDB();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).get(BOUNDARY_KEY);

    req.onsuccess = () => {
      const result = req.result || null;
      db.close();
      resolve(result);
    };

    req.onerror = () => {
      db.close();
      reject(req.error);
    };
  });
}

/* MAPA */
function initMap() {
  if (!window.L) {
    $("statusDetail").textContent =
      "Biblioteca do mapa não carregada. Verifique sua conexão com a internet.";
    return;
  }

  map = L.map("map", { zoomControl: true }).setView(
    [-14.73, -57.05],
    10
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

/* CARREGAR LIMITE DO ARQUIVO LOCAL */
async function fetchOfficialBoundary() {
  $("boundaryState").textContent = "CARREGANDO...";
  $("statusDetail").textContent =
    "Carregando limite municipal de Denise do arquivo local...";

  try {
    const response = await fetch("./denise_limite.geojson", {
      cache: "no-store"
    });

    if (!response.ok) {
      throw new Error(
        "Não foi possível abrir denise_limite.geojson. HTTP " +
        response.status
      );
    }

    const data = await response.json();

    let feature = null;

    if (
      data.type === "FeatureCollection" &&
      Array.isArray(data.features)
    ) {
      feature = data.features.find((item) => {
        const props = item.properties || {};

        return (
          String(props.mn_no || "").trim().toUpperCase() === "DENISE" ||
          String(props.mn_cod || "").trim() === "5103452" ||
          String(props.codigo_ibge || "").trim() === "5103452"
        );
      });
    } else if (data.type === "Feature") {
      feature = data;
    }

    if (!feature || !feature.geometry) {
      throw new Error(
        "O arquivo não contém a geometria de Denise-MT."
      );
    }

    if (
      !["Polygon", "MultiPolygon"].includes(feature.geometry.type)
    ) {
      throw new Error(
        "Tipo de geometria inválido: " + feature.geometry.type
      );
    }

    if (
      !feature.geometry.coordinates ||
      !feature.geometry.coordinates.length
    ) {
      throw new Error("O arquivo não possui coordenadas.");
    }

    const geojson = {
      type: "Feature",
      properties: {
        ...(feature.properties || {}),
        municipio: "DENISE",
        uf: "MT",
        codigo_ibge: "5103452",
        fonte: "INTERMAT-MT - Limite municipal incorporado ao aplicativo"
      },
      geometry: feature.geometry
    };

    drawBoundary(geojson);

    await saveBoundary(geojson).catch((error) => {
      console.warn(
        "Não foi possível salvar o limite para uso offline:",
        error
      );
    });

    $("boundaryState").textContent = "CARREGADO";

    $("statusDetail").textContent =
      "Limite municipal de Denise carregado do arquivo local.";

    recheckLastPosition();

  } catch (error) {
    console.error("Erro ao carregar limite municipal:", error);

    const cached = await readBoundary().catch(() => null);

    if (cached && cached.geometry) {
      drawBoundary(cached);

      $("statusDetail").textContent =
        "Arquivo local indisponível. Utilizando limite municipal salvo anteriormente neste aparelho.";

      recheckLastPosition();

    } else {
      $("boundaryState").textContent = "FALHA NO LIMITE";

      $("downloadKmlBtn").disabled = true;

      $("statusDetail").textContent =
        "Não foi possível carregar denise_limite.geojson. Confira se o arquivo está na mesma pasta do aplicativo. Erro: " +
        error.message;
    }
  }
}

/* VERIFICAÇÃO GEOGRÁFICA */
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

    if (intersect) {
      inside = !inside;
    }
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
  if (!boundary || !boundary.geometry) {
    return null;
  }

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

  card.classList.toggle("inside", inside);
  card.classList.toggle("outside", !inside);

  $("territoryStatus").textContent = inside
    ? "DENTRO"
    : "FORA DO MUNICÍPIO";

  $("statusDetail").textContent = inside
    ? "Sua posição está dentro dos limites territoriais de Denise-MT."
    : "ATENÇÃO: sua posição foi identificada fora dos limites territoriais de Denise-MT.";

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
      " m). Aguardando leitura melhor para classificar a área.";

    $("gpsBadge").textContent = "GPS IMPRECISO";
    $("gpsBadge").className = "pill neutral";

    return;
  }

  const inside = isInsideMunicipality(latitude, longitude);

  if (inside === null) {
    $("territoryStatus").textContent =
      "AGUARDANDO LIMITE MUNICIPAL";

    $("statusDetail").textContent =
      "GPS ATIVO. Sua localização foi obtida, mas o limite municipal ainda não foi carregado.";

    return;
  }

  updateStatus(inside, accuracy);

  if (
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

  $("statusDetail").textContent = boundary
    ? "Monitoramento iniciado. Aguardando posição GPS..."
    : "Monitoramento GPS iniciado. Aguardando posição. A classificação territorial depende do carregamento do limite municipal.";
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
  if (!boundary || !boundary.geometry) return;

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

  const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
<Document>
<name>Limite Municipal de Denise-MT</name>
<Placemark>
<name>DENISE - MT</name>
<description>Fonte: INTERMAT-MT. Código IBGE 5103452.</description>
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
  a.download = "limite_municipal_denise_mt.kml";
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

  await fetchOfficialBoundary();

  $("retryBoundaryBtn").disabled = false;
});

/* INICIALIZAÇÃO DO APLICATIVO */
(async function boot() {
  setConnection();
  initMap();

  if (
    "serviceWorker" in navigator &&
    location.protocol.startsWith("http")
  ) {
    navigator.serviceWorker.register("./sw.js")
      .catch((error) => {
        console.warn("Falha ao registrar Service Worker:", error);
      });
  }

  $("gpsBadge").textContent = "GPS NÃO INICIADO";

  $("territoryStatus").textContent =
    "AGUARDANDO LIMITE MUNICIPAL";

  $("startBtn").disabled = false;
  $("stopBtn").disabled = true;

  $("downloadKmlBtn").disabled = true;

  await fetchOfficialBoundary();
})();
