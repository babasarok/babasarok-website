<script lang="ts">
  import { onMount } from "svelte";
  import "maplibre-gl/dist/maplibre-gl.css";
  import type * as MapLibre from "maplibre-gl";
  import {
    boundsOf,
    DEFAULT_MAP_CENTER,
    DEFAULT_MAP_ZOOM,
    fliesToUserPosition,
    pointsToGeoJson,
  } from "@/lib/basket/pickupMap";
  import { isRoundTheClock, streetLine, type GeoPosition } from "@/lib/basket/pickupPoints";
  import type { GlsDeliveryPoint, PickupPoint } from "@/lib/basket/schemas";

  interface Props {
    points: readonly GlsDeliveryPoint[];
    activeId: string | undefined;
    position: GeoPosition | null;
    filtered: boolean;
    labels: {
      open24: string;
      types: Record<PickupPoint["type"], string>;
      mapLabel: string;
    };
    onSelect: (point: GlsDeliveryPoint) => void;
  }

  let { points, activeId, position, filtered, labels, onSelect }: Props = $props();

  const STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";
  const SOURCE_ID = "pickup-points";
  const CLUSTER_LAYER_ID = "clusters";
  const CLUSTER_COUNT_LAYER_ID = "cluster-count";
  const POINT_LAYER_ID = "unclustered-point";

  let containerEl = $state<HTMLDivElement | null>(null);
  let loaded = $state(false);

  let maplibregl: typeof MapLibre | null = null;
  let map: MapLibre.Map | null = null;
  let popup: MapLibre.Popup | null = null;
  let userMarker: MapLibre.Marker | null = null;
  let seenPosition: GeoPosition | null = null;
  let cameraSet = false;
  let wasFiltered = false;
  let lastActiveId: string | undefined;

  function applySelectedPaint(instance: MapLibre.Map, id = ""): void {
    instance.setPaintProperty(POINT_LAYER_ID, "circle-color", [
      "case",
      ["==", ["get", "id"], id],
      "#b45309",
      "#6f5447",
    ]);
    instance.setPaintProperty(POINT_LAYER_ID, "circle-radius", [
      "case",
      ["==", ["get", "id"], id],
      9,
      7,
    ]);
  }

  function buildPopupContent(point: GlsDeliveryPoint): HTMLDivElement {
    const wrapper = document.createElement("div");

    wrapper.className = "flex flex-col gap-1.5 text-sm text-body";

    const header = document.createElement("div");

    header.className = "flex items-start justify-between gap-2";

    const title = document.createElement("p");

    title.className = "font-medium text-dark";
    title.textContent = point.name;

    const badge = document.createElement("span");

    badge.className = "shrink-0 rounded-full bg-brown-100 px-2 py-0.5 text-xs text-brown-700";
    badge.textContent = isRoundTheClock(point) ? labels.open24 : labels.types[point.type];

    header.append(title, badge);

    const address = document.createElement("div");

    address.className = "flex flex-col text-xs text-body";

    const street = document.createElement("span");

    street.textContent = streetLine(point);

    const city = document.createElement("span");

    city.textContent = `${point.zipCode} ${point.city}`;

    address.append(street, city);
    wrapper.append(header, address);

    return wrapper;
  }

  function openPopup(point: GlsDeliveryPoint, coordinates: [number, number]): void {
    if (map === null || maplibregl === null) {
      return;
    }

    popup?.remove();
    popup = new maplibregl.Popup({ closeButton: true, maxWidth: "260px" })
      .setLngLat(coordinates)
      .setDOMContent(buildPopupContent(point))
      .addTo(map);
  }

  onMount(() => {
    let destroyed = false;
    let resizeObserver: ResizeObserver | null = null;

    if (containerEl !== null && typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => {
        map?.resize();
      });
      resizeObserver.observe(containerEl);
    }

    async function init(): Promise<void> {
      const container = containerEl;

      if (container === null) {
        return;
      }

      try {
        const [mod, { default: workerUrl }] = await Promise.all([
          import("maplibre-gl"),
          import("maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url"),
        ]);

        if (destroyed) {
          return;
        }

        mod.setWorkerUrl(workerUrl);
        maplibregl = mod;

        const instance = new mod.Map({
          container,
          style: STYLE_URL,
          center: DEFAULT_MAP_CENTER,
          zoom: DEFAULT_MAP_ZOOM,
          attributionControl: { compact: true },
        });

        map = instance;
        instance.addControl(new mod.NavigationControl({ showCompass: false }));
        globalThis.requestAnimationFrame(() => {
          if (!destroyed) {
            instance.resize();
          }
        });

        instance.on("load", () => {
          if (destroyed) {
            return;
          }

          instance.addSource(SOURCE_ID, {
            type: "geojson",
            data: pointsToGeoJson(points),
            cluster: true,
            clusterMaxZoom: 13,
            clusterRadius: 50,
          });

          instance.addLayer({
            id: CLUSTER_LAYER_ID,
            type: "circle",
            source: SOURCE_ID,
            filter: ["has", "point_count"],
            paint: {
              "circle-color": ["step", ["get", "point_count"], "#8f6d5c", 20, "#6f5447"],
              "circle-radius": ["step", ["get", "point_count"], 18, 20, 22, 100, 26],
              "circle-stroke-width": 2,
              "circle-stroke-color": "#ffffff",
            },
          });

          instance.addLayer({
            id: CLUSTER_COUNT_LAYER_ID,
            type: "symbol",
            source: SOURCE_ID,
            filter: ["has", "point_count"],
            layout: {
              "text-field": "{point_count_abbreviated}",
              "text-size": 12,
            },
            paint: {
              "text-color": "#ffffff",
            },
          });

          instance.addLayer({
            id: POINT_LAYER_ID,
            type: "circle",
            source: SOURCE_ID,
            filter: ["!", ["has", "point_count"]],
            paint: {
              "circle-color": "#6f5447",
              "circle-radius": 7,
              "circle-stroke-width": 2,
              "circle-stroke-color": "#ffffff",
            },
          });

          applySelectedPaint(instance, activeId);

          for (const layerId of [CLUSTER_LAYER_ID, POINT_LAYER_ID]) {
            instance.on("mouseenter", layerId, () => {
              instance.getCanvas().style.cursor = "pointer";
            });
            instance.on("mouseleave", layerId, () => {
              instance.getCanvas().style.cursor = "";
            });
          }

          instance.on("click", CLUSTER_LAYER_ID, (event) => {
            const feature = event.features?.at(0);

            if (feature === undefined || feature.geometry.type !== "Point") {
              return;
            }

            const clusterId = feature.properties["cluster_id"];

            if (typeof clusterId !== "number") {
              return;
            }

            const source = instance.getSource(SOURCE_ID);

            if (!(source instanceof mod.GeoJSONSource)) {
              return;
            }

            const [lng, lat] = feature.geometry.coordinates;

            if (typeof lng !== "number" || typeof lat !== "number") {
              return;
            }

            void source.getClusterExpansionZoom(clusterId).then((zoom) => {
              if (!destroyed) {
                instance.easeTo({ center: [lng, lat], zoom });
              }
            });
          });

          instance.on("click", POINT_LAYER_ID, (event) => {
            const feature = event.features?.at(0);

            if (feature === undefined) {
              return;
            }

            const pointId = feature.properties["id"];

            if (typeof pointId !== "string") {
              return;
            }

            const point = points.find((candidate) => candidate.id === pointId);

            if (point === undefined || point.latitude === null || point.longitude === null) {
              return;
            }

            lastActiveId = point.id;
            applySelectedPaint(instance, point.id);
            openPopup(point, [point.longitude, point.latitude]);
            onSelect(point);
          });

          loaded = true;
        });
      } catch {
        // WebGL may be unavailable in headless/jsdom or older environments.
      }
    }

    void init();

    return () => {
      destroyed = true;
      resizeObserver?.disconnect();
      popup?.remove();
      popup = null;
      userMarker?.remove();
      userMarker = null;
      map?.remove();
      map = null;
      loaded = false;
      lastActiveId = undefined;
    };
  });

  $effect(() => {
    const currentPoints = points;
    const isFiltered = filtered;
    const hasPosition = position !== null;

    if (!loaded || map === null || maplibregl === null) {
      return;
    }

    const source = map.getSource(SOURCE_ID);

    if (source instanceof maplibregl.GeoJSONSource) {
      void source.setData(pointsToGeoJson(currentPoints));
    }

    if (isFiltered) {
      wasFiltered = true;

      const bounds = boundsOf(currentPoints);

      if (bounds !== null) {
        map.fitBounds(bounds, { padding: 48, maxZoom: 14, duration: 300 });
      }

      return;
    }

    if (wasFiltered && !hasPosition) {
      map.easeTo({ center: DEFAULT_MAP_CENTER, zoom: DEFAULT_MAP_ZOOM, duration: 300 });
    }

    wasFiltered = false;
  });

  $effect(() => {
    const id = activeId;
    const currentPoints = points;

    if (!loaded || map === null) {
      return;
    }

    applySelectedPaint(map, id);

    if (id === lastActiveId) {
      return;
    }

    if (id === undefined) {
      lastActiveId = undefined;
      popup?.remove();
      popup = null;
      return;
    }

    const point = currentPoints.find((candidate) => candidate.id === id);

    if (point === undefined || point.latitude === null || point.longitude === null) {
      return;
    }

    lastActiveId = id;

    const coordinates: [number, number] = [point.longitude, point.latitude];

    map.easeTo({
      center: coordinates,
      zoom: Math.max(map.getZoom(), 14),
      duration: 300,
    });
    openPopup(point, coordinates);
  });

  $effect(() => {
    const pos = position;
    const initialCamera = !cameraSet;

    if (!loaded || map === null || maplibregl === null) {
      return;
    }

    if (pos === null) {
      cameraSet = true;
      seenPosition = null;
      userMarker?.remove();
      userMarker = null;
      return;
    }

    const coords: [number, number] = [pos.longitude, pos.latitude];

    if (userMarker === null) {
      const markerEl = document.createElement("div");

      markerEl.className = "h-3.5 w-3.5 rounded-full border-2 border-white bg-blue-600 shadow";
      userMarker = new maplibregl.Marker({ element: markerEl }).setLngLat(coords).addTo(map);
    } else {
      userMarker.setLngLat(coords);
    }

    if (
      fliesToUserPosition({
        initialCamera,
        position: pos,
        seenPosition,
        hasDraftPoint: activeId !== undefined,
      })
    ) {
      map.flyTo({ center: coords, zoom: 13, duration: 400 });
    }

    cameraSet = true;
    seenPosition = pos;
  });
</script>

<div
  bind:this={containerEl}
  data-testid="pickup-map"
  role="region"
  aria-label={labels.mapLabel}
  class="relative h-full w-full min-h-96 overflow-hidden rounded-xl border border-brown-200 bg-brown-50/40"
></div>
