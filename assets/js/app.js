import { Socket } from "phoenix";
import { LiveSocket } from "phoenix_live_view";
import topbar from "../vendor/topbar";

let csrfToken = document.querySelector("meta[name='csrf-token']")?.getAttribute("content");

// All hooks must be defined BEFORE LiveSocket is created
let Hooks = {};

// Infinite scroll hook for groups list
Hooks.InfiniteScroll = {
  mounted() {
    this.observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) {
          this.pushEvent("load_more", {});
        }
      },
      { rootMargin: "200px" }
    );
    // Observe the sentinel element at the bottom
    this.sentinel = document.getElementById("scroll-sentinel");
    if (this.sentinel) {
      this.observer.observe(this.sentinel);
    }
  },
  updated() {
    // Re-observe after new content is loaded
    if (this.sentinel) {
      this.observer.unobserve(this.sentinel);
    }
    this.sentinel = document.getElementById("scroll-sentinel");
    if (this.sentinel) {
      this.observer.observe(this.sentinel);
    }
  },
  destroyed() {
    if (this.observer) {
      this.observer.disconnect();
    }
  },
};

Hooks.ImageSlider = {
  mounted() {
    const images = JSON.parse(this.el.dataset.images);
    if (images.length === 0) return;

    this.currentIndex = 0;
    this.imgEl = document.getElementById("slider-img");
    this.dots = document.querySelectorAll("#slider-dots button");

    this.updateDots = () => {
      if (!this.dots) return;
      this.dots.forEach((dot, i) => {
        if (i === this.currentIndex) {
          dot.className = "w-2 h-2 rounded-full bg-white shadow";
        } else {
          dot.className = "w-2 h-2 rounded-full bg-white/60";
        }
      });
    };

    this.goTo = (index) => {
      this.currentIndex = index;
      this.imgEl.src = images[index];
      this.updateDots();
    };

    window.slideTo = (index) => this.goTo(index);

    window.slideNext = () => {
      this.goTo((this.currentIndex + 1) % images.length);
    };

    window.slidePrev = () => {
      this.goTo((this.currentIndex - 1 + images.length) % images.length);
    };

    this.updateDots();
  },
  updated() {
    this.imgEl = document.getElementById("slider-img");
    this.dots = document.querySelectorAll("#slider-dots button");
  },
};

// Shadow geography v2 map (v0): one centroid + radius68 circle per member
// listing. Plain OSM raster tiles + SVG overlay, no map library dependency.
// The centroid is the centre of the painted uncertainty area, not a building.
Hooks.ShadowGeographyMap = {
  mounted() {
    this.pins = JSON.parse(this.el.dataset.pins || "[]").filter(
      (p) => Number.isFinite(p.lat) && Number.isFinite(p.lon)
    );
    this.draw();
    this.resizeObserver = new ResizeObserver(() => this.draw());
    this.resizeObserver.observe(this.el);
  },
  updated() {
    this.pins = JSON.parse(this.el.dataset.pins || "[]").filter(
      (p) => Number.isFinite(p.lat) && Number.isFinite(p.lon)
    );
    this.draw();
  },
  destroyed() {
    if (this.resizeObserver) this.resizeObserver.disconnect();
  },
  draw() {
    const el = this.el;
    const width = el.clientWidth;
    const height = el.clientHeight;
    if (!width || !height || this.pins.length === 0) return;

    // Bounds include each circle, not just its centroid.
    let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
    for (const p of this.pins) {
      const r = Math.max(p.radius68_km || 0.3, 0.05);
      const dLat = r / 111.32;
      const dLon = r / (111.32 * Math.max(Math.cos((p.lat * Math.PI) / 180), 0.2));
      minLat = Math.min(minLat, p.lat - dLat);
      maxLat = Math.max(maxLat, p.lat + dLat);
      minLon = Math.min(minLon, p.lon - dLon);
      maxLon = Math.max(maxLon, p.lon + dLon);
    }

    const project = (lat, lon, zoom) => {
      const world = 256 * Math.pow(2, zoom);
      const x = ((lon + 180) / 360) * world;
      const sin = Math.sin((lat * Math.PI) / 180);
      const y = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * world;
      return [x, y];
    };

    // Largest zoom whose bounds still fit, with padding.
    let zoom = 10;
    for (let z = 16; z >= 10; z--) {
      const [x1, y1] = project(maxLat, minLon, z);
      const [x2, y2] = project(minLat, maxLon, z);
      if (x2 - x1 <= width - 48 && y2 - y1 <= height - 48) {
        zoom = z;
        break;
      }
      zoom = z;
    }

    const [bx1, by1] = project(maxLat, minLon, zoom);
    const [bx2, by2] = project(minLat, maxLon, zoom);
    const originX = (bx1 + bx2) / 2 - width / 2;
    const originY = (by1 + by2) / 2 - height / 2;
    const toPx = (lat, lon) => {
      const [x, y] = project(lat, lon, zoom);
      return [x - originX, y - originY];
    };

    el.innerHTML = "";

    const tileMinX = Math.floor(originX / 256);
    const tileMaxX = Math.floor((originX + width) / 256);
    const tileMinY = Math.floor(originY / 256);
    const tileMaxY = Math.floor((originY + height) / 256);
    const maxTile = Math.pow(2, zoom) - 1;
    for (let tx = tileMinX; tx <= tileMaxX; tx++) {
      for (let ty = tileMinY; ty <= tileMaxY; ty++) {
        if (ty < 0 || ty > maxTile) continue;
        const wrappedX = ((tx % (maxTile + 1)) + maxTile + 1) % (maxTile + 1);
        const img = document.createElement("img");
        img.src = `https://tile.openstreetmap.org/${zoom}/${wrappedX}/${ty}.png`;
        img.alt = "";
        img.loading = "lazy";
        img.style.cssText =
          `position:absolute;left:${tx * 256 - originX}px;top:${ty * 256 - originY}px;` +
          "width:256px;height:256px;max-width:none;pointer-events:none;";
        el.appendChild(img);
      }
    }

    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    svg.style.cssText = "position:absolute;inset:0;width:100%;height:100%;";
    for (const p of this.pins) {
      const [cx, cy] = toPx(p.lat, p.lon);
      const metersPerPixel =
        (156543.03392 * Math.cos((p.lat * Math.PI) / 180)) / Math.pow(2, zoom);
      const rPx = Math.max(((p.radius68_km || 0.3) * 1000) / metersPerPixel, 4);
      const color = p.delisted ? "#94a3b8" : "#4f46e5";

      const circle = document.createElementNS(svgNS, "circle");
      circle.setAttribute("cx", cx);
      circle.setAttribute("cy", cy);
      circle.setAttribute("r", rPx);
      circle.setAttribute("fill", color);
      circle.setAttribute("fill-opacity", p.delisted ? "0.08" : "0.15");
      circle.setAttribute("stroke", color);
      circle.setAttribute("stroke-width", "1.5");
      const label =
        `${p.source || "listing"}${p.display ? " · " + p.display : ""}` +
        `${p.radius68_km ? " · radius68 " + p.radius68_km + " km" : ""}` +
        `${p.delisted ? " · delisted" : ""}`;
      const title = document.createElementNS(svgNS, "title");
      title.textContent = label;
      circle.appendChild(title);
      svg.appendChild(circle);

      const dot = document.createElementNS(svgNS, "circle");
      dot.setAttribute("cx", cx);
      dot.setAttribute("cy", cy);
      dot.setAttribute("r", 3.5);
      dot.setAttribute("fill", color);
      dot.setAttribute("stroke", "#ffffff");
      dot.setAttribute("stroke-width", "1.5");
      svg.appendChild(dot);
    }
    el.appendChild(svg);

    const attribution = document.createElement("a");
    attribution.href = "https://www.openstreetmap.org/copyright";
    attribution.target = "_blank";
    attribution.rel = "noopener noreferrer";
    attribution.textContent = "© OpenStreetMap contributors";
    attribution.style.cssText =
      "position:absolute;right:4px;bottom:4px;background:rgba(255,255,255,0.85);" +
      "padding:1px 5px;border-radius:4px;font-size:10px;color:#475569;";
    el.appendChild(attribution);
  },
};

let liveSocket = new LiveSocket("/live", Socket, {
  longPollFallbackMs: 25000,
  params: { _csrf_token: csrfToken },
  hooks: Hooks,
});

// Intercept listing card clicks to set cursor in URL before navigating to detail.
// Also encodes the full listing URL as a return_to param on the detail link so the
// detail page back button can restore filters correctly.
document.addEventListener("click", (e) => {
  const card = e.target.closest("[data-listing-card]");
  if (!card) return;

  const groupId = card.dataset.groupId;
  if (!groupId) return;

  const params = new URLSearchParams(window.location.search);
  params.set("cursor", groupId);
  const listingUrl = "/listari?" + params.toString();
  history.replaceState(null, "", listingUrl);

  // Update the card's href to include return_to so the detail page knows the filters
  const separator = card.href.includes("?") ? "&" : "?";
  card.href = card.href + separator + "return_to=" + encodeURIComponent(listingUrl);
});

liveSocket.connect();
window.liveSocket = liveSocket;
