import { hydrateIcons, icon } from "./icons.js";
import { SHAPES, canvasBuilder, shapeIcon } from "./shapes.js";
import * as im from "./imaging.js";
import { saveDoc, loadDoc, pref, setPref } from "./storage.js";

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/* ======================================================================
   Estado
   ====================================================================== */
const canvas = $("#canvas");
const ctx = im.ctx2d(canvas);
const overlay = $("#overlay");
const octx = overlay.getContext("2d");
const viewport = $("#viewport");
const stage = $("#stage");
const gridEl = $("#grid");
const scratch = document.createElement("canvas"); // camada temporária no tamanho da imagem
const sctx = im.ctx2d(scratch);

// Paleta padrão do Paint (a mesma do JS Paint clássico)
const PALETTE = [
	"#000000", "#7f7f7f", "#880015", "#ed1c24", "#ff7f27", "#fff200", "#22b14c", "#00a2e8", "#3f48cc", "#a349a4", "#1b1b1b", "#4d4d4d", "#6b3f1d", "#2d6a4f",
	"#ffffff", "#c3c3c3", "#b97a57", "#ffaec9", "#ffc90e", "#efe4b0", "#b5e61d", "#99d9ea", "#7092be", "#c8bfe7", "#f4a261", "#e9c46a", "#90e0ef", "#ffd6e0",
];

const SIZE_CFG = {
	pencil: { min: 1, max: 30, presets: [1, 2, 3, 5] },
	brush: { min: 1, max: 120, presets: [2, 4, 8, 16, 32] },
	airbrush: { min: 4, max: 150, presets: [10, 20, 40, 80] },
	eraser: { min: 2, max: 150, presets: [4, 8, 16, 32, 64] },
	shape: { min: 1, max: 60, presets: [1, 3, 5, 8, 12] },
};

const state = {
	tool: "pencil",
	prevTool: "pencil",
	primary: "#000000",
	secondary: "#ffffff",
	activeSlot: "primary",
	brushType: pref("brushType", "round"),
	shape: "rect",
	outline: pref("outline", "solid"),
	fill: pref("fill", "none"),
	sizes: Object.assign({ pencil: 1, brush: 8, airbrush: 30, eraser: 16, shape: 3 }, pref("sizes", {})),
	zoom: 1,
	grid: pref("grid", false),
	theme: pref("theme", "auto"),
	transparentSel: false,
	font: Object.assign({ family: "Segoe UI", size: 24, bold: false, italic: false, underline: false, textBg: false }, pref("font", {})),
	customColors: pref("customColors", []),
	fileName: "Sem título",
	fileHandle: null,
	dirty: false,
	sel: null, // seleção { x, y, w, h, canvas?, path?, w0?, h0? }
	curve: null, // curva em andamento
	poly: null, // polígono em andamento
	textBox: null,
	hover: null,
	dragRect: null,
	lassoPts: null,
	resizePreview: null,
	scratchVisible: false,
	scratchAlpha: 1,
	clipboard: null,
};

/* ======================================================================
   Desfazer / refazer
   ====================================================================== */
const undoStack = [];
const redoStack = [];
const MAX_UNDO = 40;

function snapshot() {
	return { w: canvas.width, h: canvas.height, data: ctx.getImageData(0, 0, canvas.width, canvas.height) };
}
function restore(s) {
	if (s.w !== canvas.width || s.h !== canvas.height) setCanvasSize(s.w, s.h, false);
	ctx.putImageData(s.data, 0, 0);
}
function pushUndo() {
	undoStack.push(snapshot());
	if (undoStack.length > MAX_UNDO) undoStack.shift();
	redoStack.length = 0;
	markDirty();
	updateUndoButtons();
}
function undo() {
	finishText();
	cancelOp();
	finishPending();
	commitSelection();
	if (!undoStack.length) return;
	redoStack.push(snapshot());
	restore(undoStack.pop());
	markDirty();
	updateUndoButtons();
	render();
}
function redo() {
	finishText();
	cancelOp();
	finishPending();
	commitSelection();
	if (!redoStack.length) return;
	undoStack.push(snapshot());
	restore(redoStack.pop());
	markDirty();
	updateUndoButtons();
	render();
}
function updateUndoButtons() {
	$("#btn-undo").disabled = !undoStack.length;
	$("#btn-redo").disabled = !redoStack.length;
}

/* ======================================================================
   Canvas, zoom e renderização da camada de sobreposição
   ====================================================================== */
function setCanvasSize(w, h, keep = true, bg = null) {
	w = clamp(Math.round(w), 1, 10000);
	h = clamp(Math.round(h), 1, 10000);
	const old = keep ? im.cloneCanvas(canvas) : null;
	canvas.width = w;
	canvas.height = h;
	if (bg) { ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h); }
	if (old) ctx.drawImage(old, 0, 0);
	scratch.width = w;
	scratch.height = h;
	layout();
}

function layout() {
	const z = state.zoom;
	canvas.style.width = canvas.width * z + "px";
	canvas.style.height = canvas.height * z + "px";
	canvas.classList.toggle("pixelated", z >= 2);
	const showGrid = state.grid && z >= 4;
	gridEl.classList.toggle("on", showGrid);
	if (showGrid) {
		const line = "rgba(128,128,128,.45)";
		gridEl.style.backgroundImage = `linear-gradient(to right, ${line} 1px, transparent 1px), linear-gradient(to bottom, ${line} 1px, transparent 1px)`;
		gridEl.style.backgroundSize = `${z}px ${z}px`;
	}
	positionTextBox();
	updateStatus();
	render();
}

function resizeOverlay() {
	const dpr = window.devicePixelRatio || 1;
	const w = viewport.clientWidth, h = viewport.clientHeight;
	overlay.width = Math.round(w * dpr);
	overlay.height = Math.round(h * dpr);
	overlay.style.width = w + "px";
	overlay.style.height = h + "px";
	render();
}

let renderQueued = false;
function render() {
	if (renderQueued) return;
	renderQueued = true;
	requestAnimationFrame(draw);
}

function draw() {
	renderQueued = false;
	const dpr = window.devicePixelRatio || 1;
	const z = state.zoom;
	octx.setTransform(1, 0, 0, 1, 0, 0);
	octx.clearRect(0, 0, overlay.width, overlay.height);
	const vr = viewport.getBoundingClientRect();
	const cr = canvas.getBoundingClientRect();
	const ox = cr.left - vr.left, oy = cr.top - vr.top;

	// Conteúdo em coordenadas da imagem
	octx.setTransform(dpr * z, 0, 0, dpr * z, dpr * ox, dpr * oy);
	octx.imageSmoothingEnabled = z < 2;
	if (state.scratchVisible) {
		octx.globalAlpha = state.scratchAlpha;
		octx.drawImage(scratch, 0, 0);
		octx.globalAlpha = 1;
	}
	const sel = state.sel;
	if (sel && sel.canvas) octx.drawImage(sel.canvas, sel.x, sel.y, sel.w, sel.h);

	// Interface em coordenadas da tela
	octx.setTransform(dpr, 0, 0, dpr, dpr * ox, dpr * oy);
	const S = (v) => v * z;
	if (sel) {
		octx.beginPath();
		if (sel.path) {
			const sx = sel.w / sel.w0, sy = sel.h / sel.h0;
			sel.path.forEach(([px, py], i) => (i ? octx.lineTo : octx.moveTo).call(octx, S(sel.x + px * sx), S(sel.y + py * sy)));
			octx.closePath();
		} else {
			octx.rect(Math.round(S(sel.x)) + 0.5, Math.round(S(sel.y)) + 0.5, Math.round(S(sel.w)), Math.round(S(sel.h)));
		}
		ants();
		if (!op || op.mode !== "move") {
			for (const h of handles(sel)) {
				octx.fillStyle = "#fff";
				octx.strokeStyle = "#005fb8";
				octx.lineWidth = 1;
				octx.setLineDash([]);
				octx.fillRect(Math.round(S(h.x)) - 3.5, Math.round(S(h.y)) - 3.5, 7, 7);
				octx.strokeRect(Math.round(S(h.x)) - 3.5, Math.round(S(h.y)) - 3.5, 7, 7);
			}
		}
	}
	if (state.dragRect) {
		const r = state.dragRect;
		octx.beginPath();
		octx.rect(Math.round(S(r.x)) + 0.5, Math.round(S(r.y)) + 0.5, Math.round(S(r.w)), Math.round(S(r.h)));
		ants();
	}
	if (state.lassoPts && state.lassoPts.length > 1) {
		octx.beginPath();
		state.lassoPts.forEach((p, i) => (i ? octx.lineTo : octx.moveTo).call(octx, S(p.x), S(p.y)));
		ants();
	}
	if (state.resizePreview) {
		const { w, h } = state.resizePreview;
		octx.beginPath();
		octx.rect(0.5, 0.5, Math.round(S(w)), Math.round(S(h)));
		ants();
	}
	// Contorno do pincel/borracha sob o cursor
	const hv = state.hover;
	if (hv && !state.sel && ["brush", "eraser"].includes(state.tool) && !(op && op.pan)) {
		const size = currentSize();
		if (size * z >= 6) {
			octx.setLineDash([]);
			octx.lineWidth = 1;
			octx.beginPath();
			if (state.tool === "eraser") {
				const x = Math.floor(hv.x - size / 2), y = Math.floor(hv.y - size / 2);
				octx.rect(S(x) + 0.5, S(y) + 0.5, S(size), S(size));
			} else {
				octx.arc(S(hv.x), S(hv.y), S(size / 2), 0, Math.PI * 2);
			}
			octx.strokeStyle = "rgba(255,255,255,.9)";
			octx.stroke();
			octx.setLineDash([3, 3]);
			octx.strokeStyle = "rgba(0,0,0,.8)";
			octx.stroke();
			octx.setLineDash([]);
		}
	}
}

function ants() {
	octx.lineWidth = 1;
	octx.setLineDash([]);
	octx.strokeStyle = "#fff";
	octx.stroke();
	octx.setLineDash([4, 4]);
	octx.strokeStyle = "#1b1b1b";
	octx.stroke();
	octx.setLineDash([]);
}

const ZMIN = 0.1, ZMAX = 32;
const ZOOM_STEPS = [0.1, 0.125, 0.25, 0.33, 0.5, 0.67, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32];

function setZoom(z, ax, ay) {
	z = clamp(z, ZMIN, ZMAX);
	if (Math.abs(z - 1) < 0.02) z = 1;
	const vr = viewport.getBoundingClientRect();
	if (ax === undefined) { ax = vr.left + vr.width / 2; ay = vr.top + vr.height / 2; }
	const cr = canvas.getBoundingClientRect();
	const ix = (ax - cr.left) / state.zoom, iy = (ay - cr.top) / state.zoom;
	state.zoom = z;
	layout();
	const cr2 = canvas.getBoundingClientRect();
	viewport.scrollLeft += cr2.left + ix * z - ax;
	viewport.scrollTop += cr2.top + iy * z - ay;
	updateZoomUI();
	render();
}
function zoomStep(dir, ax, ay) {
	const z = state.zoom;
	const next = dir > 0 ? ZOOM_STEPS.find((s) => s > z + 0.001) : [...ZOOM_STEPS].reverse().find((s) => s < z - 0.001);
	setZoom(next ?? z, ax, ay);
}
function zoomFit() {
	const w = viewport.clientWidth - 80, h = viewport.clientHeight - 80;
	setZoom(clamp(Math.min(w / canvas.width, h / canvas.height), ZMIN, 8));
	viewport.scrollLeft = (viewport.scrollWidth - viewport.clientWidth) / 2;
	viewport.scrollTop = (viewport.scrollHeight - viewport.clientHeight) / 2;
}
function updateZoomUI() {
	$("#zoom-label").textContent = Math.round(state.zoom * 100) + "%";
	$("#zoom-range").value = (Math.log(state.zoom / ZMIN) / Math.log(ZMAX / ZMIN)) * 100;
}

/* ======================================================================
   Cores
   ====================================================================== */
function setColor(slot, color) {
	state[slot] = color;
	updateColorUI();
}
function updateColorUI() {
	$("#slot-primary span").style.setProperty("--c", state.primary);
	$("#slot-secondary span").style.setProperty("--c", state.secondary);
	$("#slot-primary").classList.toggle("active", state.activeSlot === "primary");
	$("#slot-secondary").classList.toggle("active", state.activeSlot === "secondary");
	$("#color-input").value = toHex(state[state.activeSlot]);
	if (state.textBox) styleTextBox();
}
function toHex(c) {
	const [r, g, b] = im.toRGBA(c);
	return im.rgbToHex(r, g, b);
}
function buildPalette() {
	const pal = $("#palette");
	pal.innerHTML = "";
	for (const c of PALETTE) pal.append(swatch(c));
	renderCustomColors();
}
function swatch(c) {
	const b = document.createElement("button");
	b.className = "swatch";
	if (c) {
		b.style.setProperty("--c", c);
		b.title = c.toUpperCase();
		b.dataset.color = c;
	} else {
		b.classList.add("empty");
		b.disabled = true;
		b.tabIndex = -1;
	}
	return b;
}
function renderCustomColors() {
	const el = $("#custom-palette");
	el.innerHTML = "";
	for (let i = 0; i < 14; i++) el.append(swatch(state.customColors[i]));
}
function addCustomColor(c) {
	c = c.toLowerCase();
	state.customColors = [c, ...state.customColors.filter((x) => x !== c)].slice(0, 14);
	setPref("customColors", state.customColors);
	renderCustomColors();
}

/* ======================================================================
   Ferramentas
   ====================================================================== */
function sizeKey(tool = state.tool) {
	if (tool === "pencil") return "pencil";
	if (tool === "brush") return state.brushType === "airbrush" ? "airbrush" : "brush";
	if (tool === "eraser") return "eraser";
	if (tool === "shape") return "shape";
	return null;
}
function currentSize() {
	const k = sizeKey();
	return k ? state.sizes[k] : 1;
}
function setSize(v) {
	const k = sizeKey();
	if (!k) return;
	const cfg = SIZE_CFG[k];
	state.sizes[k] = clamp(Math.round(v), cfg.min, cfg.max);
	setPref("sizes", state.sizes);
	updateToolUI();
	refreshPending();
	render();
}

function beginEdit(o) {
	if (o.pushed) return;
	pushUndo();
	o.pushed = true;
}

function strokeSetup(c, color, size, dashed = false, round = true) {
	c.strokeStyle = color;
	c.fillStyle = color;
	c.lineWidth = size;
	c.lineCap = round ? "round" : "butt";
	c.lineJoin = round ? "round" : "miter";
	c.miterLimit = 4;
	c.setLineDash(dashed ? [size * 2.5 + 2, size * 2 + 2] : []);
}

function eachStep(a, b, step, fn) {
	const dx = b.x - a.x, dy = b.y - a.y;
	const n = Math.max(1, Math.ceil(Math.hypot(dx, dy) / step));
	for (let i = 1; i <= n; i++) fn(a.x + (dx * i) / n, a.y + (dy * i) / n);
}

function bresenham(x0, y0, x1, y1, fn) {
	x0 = Math.floor(x0); y0 = Math.floor(y0); x1 = Math.floor(x1); y1 = Math.floor(y1);
	const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
	const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
	let err = dx + dy;
	for (;;) {
		fn(x0, y0);
		if (x0 === x1 && y0 === y1) break;
		const e2 = 2 * err;
		if (e2 >= dy) { err += dy; x0 += sx; }
		if (e2 <= dx) { err += dx; y0 += sy; }
	}
}

function snap45(a, b) {
	const dx = b.x - a.x, dy = b.y - a.y;
	const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
	const len = Math.hypot(dx, dy);
	return { x: a.x + Math.cos(ang) * len, y: a.y + Math.sin(ang) * len };
}

function brushSegment(c, o, a, b) {
	const size = o.size;
	switch (o.type) {
		case "calligraphy": {
			const nx = (Math.cos(Math.PI / 4) * size) / 2, ny = (-Math.sin(Math.PI / 4) * size) / 2;
			c.fillStyle = o.color;
			eachStep(a, b, 1, (x, y) => {
				c.beginPath();
				c.moveTo(o.cx - nx, o.cy - ny);
				c.lineTo(o.cx + nx, o.cy + ny);
				c.lineTo(x + nx, y + ny);
				c.lineTo(x - nx, y - ny);
				c.closePath();
				c.fill();
				o.cx = x; o.cy = y;
			});
			break;
		}
		case "crayon": {
			c.fillStyle = o.color;
			eachStep(a, b, Math.max(1, size / 4), (x, y) => {
				const n = Math.ceil(size * size * 0.18);
				for (let i = 0; i < n; i++) {
					const r = (size / 2) * Math.sqrt(Math.random()), t = Math.random() * Math.PI * 2;
					c.globalAlpha = 0.25 + Math.random() * 0.5;
					c.fillRect(Math.floor(x + r * Math.cos(t)), Math.floor(y + r * Math.sin(t)), 1, 1);
				}
			});
			c.globalAlpha = 1;
			break;
		}
		default: {
			strokeSetup(c, o.color, size);
			if (a.x === b.x && a.y === b.y) {
				c.beginPath();
				c.arc(a.x, a.y, size / 2, 0, Math.PI * 2);
				c.fill();
			} else {
				c.beginPath();
				c.moveTo(a.x, a.y);
				c.lineTo(b.x, b.y);
				c.stroke();
			}
		}
	}
}

function spray(o) {
	const r = o.size / 2;
	const n = Math.ceil(o.size * 0.9);
	ctx.fillStyle = o.color;
	for (let i = 0; i < n; i++) {
		const rr = r * Math.sqrt(Math.random()), t = Math.random() * Math.PI * 2;
		ctx.fillRect(Math.floor(o.cur.x + rr * Math.cos(t)), Math.floor(o.cur.y + rr * Math.sin(t)), 1, 1);
	}
	render();
}

function boxFromPoints(a, b, square) {
	let w = b.x - a.x, h = b.y - a.y;
	if (square) {
		const m = Math.max(Math.abs(w), Math.abs(h));
		w = Math.sign(w || 1) * m;
		h = Math.sign(h || 1) * m;
	}
	return { x: Math.min(a.x, a.x + w), y: Math.min(a.y, a.y + h), w: Math.abs(w), h: Math.abs(h) };
}

function paintShape(c, shape, box, o) {
	const size = state.sizes.shape;
	const off = size % 2 ? 0.5 : 0;
	const x = Math.round(box.x) + off, y = Math.round(box.y) + off;
	const w = Math.round(box.w), h = Math.round(box.h);
	c.beginPath();
	shape.draw(canvasBuilder(c), x, y, w, h);
	if (state.fill !== "none") {
		c.fillStyle = state.fill === "primary" ? o.color : o.alt;
		c.fill();
	}
	if (state.outline !== "none") {
		strokeSetup(c, o.color, size, state.outline === "dashed", false);
		if (["ellipse", "heart", "roundrect"].includes(shape.id)) c.lineJoin = "round";
		c.stroke();
	}
	c.setLineDash([]);
}

function clearScratch() {
	sctx.setTransform(1, 0, 0, 1, 0, 0);
	sctx.globalAlpha = 1;
	sctx.clearRect(0, 0, scratch.width, scratch.height);
}
function commitScratch(alpha = 1) {
	pushUndo();
	ctx.globalAlpha = alpha;
	ctx.drawImage(scratch, 0, 0);
	ctx.globalAlpha = 1;
	clearScratch();
	state.scratchVisible = false;
	state.scratchAlpha = 1;
	render();
}

function drawCurvePreview() {
	const cv = state.curve;
	clearScratch();
	state.scratchVisible = true;
	strokeSetup(sctx, cv.color, state.sizes.shape, state.outline === "dashed");
	sctx.beginPath();
	sctx.moveTo(cv.p0.x, cv.p0.y);
	sctx.bezierCurveTo(cv.c1.x, cv.c1.y, cv.c2.x, cv.c2.y, cv.p3.x, cv.p3.y);
	sctx.stroke();
	sctx.setLineDash([]);
}

function drawPolyPreview(closed) {
	const pl = state.poly;
	clearScratch();
	state.scratchVisible = true;
	sctx.beginPath();
	pl.points.forEach((p, i) => (i ? sctx.lineTo(p.x, p.y) : sctx.moveTo(p.x, p.y)));
	if (closed) {
		sctx.closePath();
		if (state.fill !== "none") {
			sctx.fillStyle = state.fill === "primary" ? pl.color : pl.alt;
			sctx.fill();
		}
		if (state.outline !== "none") {
			strokeSetup(sctx, pl.color, state.sizes.shape, state.outline === "dashed");
			sctx.stroke();
		}
	} else {
		strokeSetup(sctx, pl.color, state.sizes.shape, state.outline === "dashed");
		sctx.stroke();
	}
	sctx.setLineDash([]);
}

function finishCurve() {
	if (!state.curve) return;
	drawCurvePreview();
	state.curve = null;
	commitScratch();
	updateHint();
}
function finishPoly() {
	const pl = state.poly;
	if (!pl) return;
	// remove pontos duplicados do final
	while (pl.points.length > 1) {
		const a = pl.points[pl.points.length - 1], b = pl.points[pl.points.length - 2];
		if (Math.hypot(a.x - b.x, a.y - b.y) < 0.5) pl.points.pop(); else break;
	}
	if (pl.points.length >= 2) {
		drawPolyPreview(pl.points.length >= 3);
		state.poly = null;
		commitScratch();
	} else {
		state.poly = null;
		clearScratch();
		state.scratchVisible = false;
	}
	updateHint();
	render();
}
function finishPending() {
	finishCurve();
	finishPoly();
}
function cancelPending() {
	state.curve = null;
	state.poly = null;
	clearScratch();
	state.scratchVisible = false;
	updateHint();
	render();
}
function refreshPending() {
	if (state.curve) drawCurvePreview();
	if (state.poly) drawPolyPreview(false);
}

let lastPolyUp = { t: 0, x: 0, y: 0 };

const TOOLS = {
	pencil: {
		down(p, e, o) {
			beginEdit(o);
			o.size = state.sizes.pencil;
			this.move(p, e, o);
		},
		move(p, e, o) {
			const s = o.size, half = Math.floor((s - 1) / 2);
			ctx.fillStyle = o.color;
			bresenham(o.last.x, o.last.y, p.x, p.y, (x, y) => ctx.fillRect(x - half, y - half, s, s));
		},
	},
	brush: {
		down(p, e, o) {
			o.type = state.brushType;
			o.size = currentSize();
			o.cx = p.x; o.cy = p.y; o.cur = p;
			if (o.type === "marker") {
				clearScratch();
				state.scratchVisible = true;
				state.scratchAlpha = 0.45;
				brushSegment(sctx, o, p, p);
			} else if (o.type === "airbrush") {
				beginEdit(o);
				spray(o);
				o.timer = setInterval(() => spray(o), 30);
			} else {
				beginEdit(o);
				brushSegment(ctx, o, p, p);
			}
		},
		move(p, e, o) {
			o.cur = p;
			if (o.type === "airbrush") return;
			brushSegment(o.type === "marker" ? sctx : ctx, o, o.last, p);
		},
		up(p, e, o) {
			clearInterval(o.timer);
			if (o.type === "marker") commitScratch(0.45);
		},
	},
	eraser: {
		down(p, e, o) {
			beginEdit(o);
			o.size = state.sizes.eraser;
			this.move(p, e, o);
		},
		move(p, e, o) {
			const s = o.size;
			ctx.fillStyle = state.secondary;
			const stamp = (x, y) => ctx.fillRect(Math.floor(x - s / 2), Math.floor(y - s / 2), s, s);
			stamp(o.last.x, o.last.y);
			eachStep(o.last, p, Math.max(1, s / 3), stamp);
		},
	},
	fill: {
		down(p, e, o) {
			const x = Math.floor(p.x), y = Math.floor(p.y);
			if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) return;
			const before = snapshot();
			if (im.floodFill(ctx, x, y, o.color, 24)) {
				undoStack.push(before);
				if (undoStack.length > MAX_UNDO) undoStack.shift();
				redoStack.length = 0;
				markDirty();
				updateUndoButtons();
			}
		},
	},
	picker: {
		down(p, e, o) { this.move(p, e, o); },
		move(p, e, o) {
			const x = Math.floor(p.x), y = Math.floor(p.y);
			if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) return;
			const [r, g, b] = ctx.getImageData(x, y, 1, 1).data;
			setColor(o.button === 2 ? "secondary" : "primary", im.rgbToHex(r, g, b));
		},
		up() { setTool(state.prevTool === "picker" ? "pencil" : state.prevTool); },
	},
	magnifier: {
		down(p, e, o) {
			zoomStep(o.button === 2 || e.altKey ? -1 : 1, e.clientX, e.clientY);
			zoomStep(o.button === 2 || e.altKey ? -1 : 1, e.clientX, e.clientY);
		},
	},
	hand: {
		down(p, e, o) { startPan(e, o); },
		move(p, e, o) { doPan(e, o); },
	},
	shape: {
		down(p, e, o) {
			const id = state.shape;
			if (id === "curve") return curveDown(p, o);
			if (id === "polygon") return polyDown(p, o);
			clearScratch();
			state.scratchVisible = true;
		},
		move(p, e, o) {
			const id = state.shape;
			if (id === "curve") return curveMove(p);
			if (id === "polygon") return polyMove(p, e);
			clearScratch();
			if (id === "line") {
				const b = e.shiftKey ? snap45(o.start, p) : p;
				strokeSetup(sctx, o.color, state.sizes.shape, state.outline === "dashed");
				const off = state.sizes.shape % 2 ? 0.5 : 0;
				sctx.beginPath();
				sctx.moveTo(Math.floor(o.start.x) + off, Math.floor(o.start.y) + off);
				sctx.lineTo(Math.floor(b.x) + off, Math.floor(b.y) + off);
				sctx.stroke();
				sctx.setLineDash([]);
			} else {
				const box = boxFromPoints(o.start, p, e.shiftKey);
				state.dragBox = box;
				if (box.w >= 1 || box.h >= 1) paintShape(sctx, SHAPES.find((s) => s.id === id), box, o);
			}
			updateStatus();
		},
		up(p, e, o) {
			const id = state.shape;
			if (id === "curve") return curveUp(p);
			if (id === "polygon") return polyUp(p, e);
			state.dragBox = null;
			if (o.start.x === p.x && o.start.y === p.y) {
				clearScratch();
				state.scratchVisible = false;
				return;
			}
			commitScratch();
		},
		cancel() {
			if (state.shape !== "curve" && state.shape !== "polygon") {
				clearScratch();
				state.scratchVisible = false;
			}
		},
	},
	select: makeSelectTool(false),
	lasso: makeSelectTool(true),
	text: {
		down(p, e, o) {
			if (state.textBox) { finishText(); o.skip = true; return; }
			state.dragRect = { x: p.x, y: p.y, w: 0, h: 0 };
		},
		move(p, e, o) {
			if (o.skip) return;
			state.dragRect = boxFromPoints(o.start, p, false);
		},
		up(p, e, o) {
			if (o.skip) return;
			const r = state.dragRect;
			state.dragRect = null;
			const minW = Math.max(40, state.font.size * 4);
			const minH = state.font.size * 1.25;
			createTextBox(Math.round(r.x), Math.round(r.y), Math.max(r.w, r.w < 8 ? 240 / Math.max(state.zoom, 0.5) : minW / 2, minW / 2), Math.max(r.h, minH));
		},
		cancel() { state.dragRect = null; },
	},
};

function curveDown(p, o) {
	if (!state.curve) state.curve = { phase: 0, p0: p, p3: p, c1: p, c2: p, color: o.color };
	const cv = state.curve;
	if (cv.phase === 1) { cv.c1 = p; cv.c2 = p; }
	if (cv.phase === 2) cv.c2 = p;
	drawCurvePreview();
}
function curveMove(p) {
	const cv = state.curve;
	if (!cv) return;
	if (cv.phase === 0) { cv.p3 = p; cv.c1 = cv.p0; cv.c2 = p; }
	else if (cv.phase === 1) { cv.c1 = p; cv.c2 = p; }
	else cv.c2 = p;
	drawCurvePreview();
}
function curveUp() {
	const cv = state.curve;
	if (!cv) return;
	if (cv.phase === 0 && Math.hypot(cv.p3.x - cv.p0.x, cv.p3.y - cv.p0.y) < 1) { cancelPending(); return; }
	cv.phase++;
	if (cv.phase >= 3) finishCurve();
	updateHint();
}
function polyDown(p, o) {
	if (!state.poly) state.poly = { points: [p, p], color: o.color, alt: o.alt };
	else state.poly.points.push(p);
	drawPolyPreview(false);
}
function polyMove(p, e) {
	const pl = state.poly;
	if (!pl) return;
	const prev = pl.points[pl.points.length - 2];
	pl.points[pl.points.length - 1] = e.shiftKey ? snap45(prev, p) : p;
	drawPolyPreview(false);
}
function polyUp(p, e) {
	const pl = state.poly;
	if (!pl) return;
	const first = pl.points[0];
	const now = performance.now();
	const dbl = now - lastPolyUp.t < 400 && Math.hypot(e.clientX - lastPolyUp.x, e.clientY - lastPolyUp.y) < 8;
	lastPolyUp = { t: now, x: e.clientX, y: e.clientY };
	const nearStart = pl.points.length > 3 && Math.hypot(p.x - first.x, p.y - first.y) * state.zoom < 8;
	if (nearStart) { pl.points.pop(); finishPoly(); }
	else if (dbl && pl.points.length > 2) finishPoly();
	updateHint();
}

/* ---------- Seleção ---------- */
function handles(sel) {
	const { x, y, w, h } = sel;
	return [
		{ id: "nw", x, y }, { id: "n", x: x + w / 2, y }, { id: "ne", x: x + w, y },
		{ id: "e", x: x + w, y: y + h / 2 }, { id: "se", x: x + w, y: y + h },
		{ id: "s", x: x + w / 2, y: y + h }, { id: "sw", x, y: y + h }, { id: "w", x, y: y + h / 2 },
	];
}
function hitHandle(sel, p) {
	const tol = (window.matchMedia("(pointer: coarse)").matches ? 14 : 7) / state.zoom;
	return handles(sel).find((h) => Math.abs(h.x - p.x) <= tol && Math.abs(h.y - p.y) <= tol);
}
function insideSel(sel, p) {
	return p.x >= sel.x && p.y >= sel.y && p.x <= sel.x + sel.w && p.y <= sel.y + sel.h;
}

function makeSelectTool(free) {
	return {
		down(p, e, o) {
			const sel = state.sel;
			const h = sel && hitHandle(sel, p);
			if (h) {
				liftSelection();
				o.mode = "resize";
				o.handle = h.id;
				o.orig = { x: sel.x, y: sel.y, w: sel.w, h: sel.h };
				return;
			}
			if (sel && insideSel(sel, p)) {
				liftSelection();
				if (e.ctrlKey || e.metaKey) {
					// Ctrl+arrastar deixa uma cópia (carimbo)
					pushUndo();
					ctx.drawImage(sel.canvas, sel.x, sel.y, sel.w, sel.h);
				}
				o.mode = "move";
				o.dx = p.x - sel.x;
				o.dy = p.y - sel.y;
				return;
			}
			commitSelection();
			o.mode = "create";
			if (free) state.lassoPts = o.points = [p];
			else state.dragRect = { x: p.x, y: p.y, w: 0, h: 0 };
		},
		move(p, e, o) {
			const sel = state.sel;
			if (o.mode === "move") {
				sel.x = Math.round(p.x - o.dx);
				sel.y = Math.round(p.y - o.dy);
				if (e.shiftKey) {
					// ao segurar Shift, deixa um rastro (como no Paint clássico)
					ctx.drawImage(sel.canvas, sel.x, sel.y, sel.w, sel.h);
				}
			} else if (o.mode === "resize") {
				const r = { ...o.orig };
				const dx = p.x - o.start.x, dy = p.y - o.start.y;
				if (o.handle.includes("e")) r.w = o.orig.w + dx;
				if (o.handle.includes("s")) r.h = o.orig.h + dy;
				if (o.handle.includes("w")) { r.x = o.orig.x + dx; r.w = o.orig.w - dx; }
				if (o.handle.includes("n")) { r.y = o.orig.y + dy; r.h = o.orig.h - dy; }
				if (e.shiftKey && o.handle.length === 2) {
					const k = Math.max(r.w / o.orig.w, r.h / o.orig.h);
					const nw = o.orig.w * k, nh = o.orig.h * k;
					if (o.handle.includes("w")) r.x = o.orig.x + o.orig.w - nw;
					if (o.handle.includes("n")) r.y = o.orig.y + o.orig.h - nh;
					r.w = nw; r.h = nh;
				}
				sel.x = Math.round(Math.min(r.x, r.x + r.w));
				sel.y = Math.round(Math.min(r.y, r.y + r.h));
				sel.w = Math.max(1, Math.round(Math.abs(r.w)));
				sel.h = Math.max(1, Math.round(Math.abs(r.h)));
			} else if (o.mode === "create") {
				if (free) {
					o.points.push({ x: clamp(p.x, 0, canvas.width), y: clamp(p.y, 0, canvas.height) });
				} else {
					const a = { x: clamp(Math.round(o.start.x), 0, canvas.width), y: clamp(Math.round(o.start.y), 0, canvas.height) };
					const b = { x: clamp(Math.round(p.x), 0, canvas.width), y: clamp(Math.round(p.y), 0, canvas.height) };
					state.dragRect = boxFromPoints(a, b, e.shiftKey);
				}
			}
			updateStatus();
		},
		up(p, e, o) {
			if (o.mode !== "create") return;
			if (free) {
				const pts = o.points;
				state.lassoPts = null;
				if (pts.length < 3) return;
				const xs = pts.map((q) => q.x), ys = pts.map((q) => q.y);
				const x = Math.floor(Math.min(...xs)), y = Math.floor(Math.min(...ys));
				const w = Math.ceil(Math.max(...xs)) - x, h = Math.ceil(Math.max(...ys)) - y;
				if (w < 1 || h < 1) return;
				state.sel = { x, y, w, h, path: pts.map((q) => [q.x - x, q.y - y]), w0: w, h0: h };
			} else {
				const r = state.dragRect;
				state.dragRect = null;
				if (!r || r.w < 1 || r.h < 1) return;
				state.sel = { x: r.x, y: r.y, w: r.w, h: r.h, w0: r.w, h0: r.h };
			}
			updateSelectionUI();
		},
		cancel() {
			state.dragRect = null;
			state.lassoPts = null;
		},
	};
}

function liftSelection() {
	const sel = state.sel;
	if (!sel || sel.canvas) return;
	pushUndo();
	const c = im.makeCanvas(sel.w, sel.h);
	const cx = im.ctx2d(c);
	const tracePath = (g, ox, oy) => {
		g.beginPath();
		sel.path.forEach(([px, py], i) => (i ? g.lineTo(px + ox, py + oy) : g.moveTo(px + ox, py + oy)));
		g.closePath();
	};
	if (sel.path) { tracePath(cx, 0, 0); cx.clip(); }
	cx.drawImage(canvas, -sel.x, -sel.y);
	ctx.fillStyle = state.secondary;
	if (sel.path) { tracePath(ctx, sel.x, sel.y); ctx.fill(); }
	else ctx.fillRect(sel.x, sel.y, sel.w, sel.h);
	if (state.transparentSel) im.keyOut(c, state.secondary);
	sel.canvas = c;
	sel.w0 = sel.w;
	sel.h0 = sel.h;
	render();
}

function bakeSelection() {
	const sel = state.sel;
	if (!sel || !sel.canvas) return;
	if (sel.canvas.width !== sel.w || sel.canvas.height !== sel.h) {
		sel.canvas = im.resample(sel.canvas, sel.w, sel.h);
	}
	if (sel.path) {
		sel.path = sel.path.map(([x, y]) => [(x * sel.w) / sel.w0, (y * sel.h) / sel.h0]);
	}
	sel.w0 = sel.w;
	sel.h0 = sel.h;
}

function commitSelection() {
	const sel = state.sel;
	if (!sel) return;
	if (sel.canvas) {
		ctx.drawImage(sel.canvas, sel.x, sel.y, sel.w, sel.h);
		markDirty();
	}
	state.sel = null;
	updateSelectionUI();
	render();
}

function selectionContent() {
	const sel = state.sel;
	if (!sel) return null;
	if (sel.canvas) { bakeSelection(); return im.cloneCanvas(sel.canvas); }
	const c = im.makeCanvas(sel.w, sel.h);
	const cx = im.ctx2d(c);
	if (sel.path) {
		cx.beginPath();
		sel.path.forEach(([px, py], i) => (i ? cx.lineTo(px, py) : cx.moveTo(px, py)));
		cx.closePath();
		cx.clip();
	}
	cx.drawImage(canvas, -sel.x, -sel.y);
	return c;
}

function updateSelectionUI() {
	for (const el of $$("[data-needs-selection]")) el.disabled = !state.sel;
	updateStatus();
	render();
}

/* ---------- Texto ---------- */
const FONTS = ["Segoe UI", "Arial", "Verdana", "Tahoma", "Trebuchet MS", "Georgia", "Times New Roman", "Courier New", "Comic Sans MS", "Impact", "Brush Script MT", "system-ui", "serif", "sans-serif", "monospace", "cursive"];

function fontString(size = state.font.size) {
	const f = state.font;
	const fam = /\s/.test(f.family) ? `"${f.family}"` : f.family;
	return `${f.italic ? "italic " : ""}${f.bold ? "bold " : ""}${size}px ${fam}, sans-serif`;
}

function createTextBox(x, y, w, h) {
	const el = document.createElement("textarea");
	el.className = "text-box";
	el.spellcheck = false;
	el.setAttribute("aria-label", "Texto");
	stage.append(el);
	state.textBox = { x, y, w, h, el };
	styleTextBox();
	el.addEventListener("input", growTextBox);
	el.addEventListener("keydown", (e) => {
		if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); removeTextBox(); }
		const k = e.key.toLowerCase();
		if ((e.ctrlKey || e.metaKey) && ["b", "i", "u"].includes(k)) {
			e.preventDefault();
			toggleFont({ b: "bold", i: "italic", u: "underline" }[k]);
		}
		e.stopPropagation();
	});
	el.focus({ preventScroll: true });
	setTimeout(() => el.focus({ preventScroll: true }), 0);
	updateHint();
}
function styleTextBox() {
	const tb = state.textBox;
	if (!tb) return;
	const el = tb.el, z = state.zoom, f = state.font;
	el.style.font = fontString(f.size * z);
	el.style.lineHeight = "1.25";
	el.style.textDecoration = f.underline ? "underline" : "none";
	el.style.color = state.primary;
	el.style.background = f.textBg ? state.secondary : "transparent";
	positionTextBox();
	growTextBox();
}
function positionTextBox() {
	const tb = state.textBox;
	if (!tb) return;
	const z = state.zoom;
	Object.assign(tb.el.style, { left: tb.x * z + "px", top: tb.y * z + "px", width: tb.w * z + "px", height: tb.h * z + "px" });
	tb.el.style.font = fontString(state.font.size * z);
	tb.el.style.lineHeight = "1.25";
}
function growTextBox() {
	const tb = state.textBox;
	if (!tb) return;
	const z = state.zoom;
	tb.el.style.height = "auto";
	const needed = tb.el.scrollHeight / z;
	tb.h = Math.max(tb.h, needed);
	tb.el.style.height = tb.h * z + "px";
}
function wrapText(c, text, maxW) {
	const lines = [];
	for (const para of text.split("\n")) {
		const words = para.split(/(\s+)/);
		let line = "";
		for (const word of words) {
			const test = line + word;
			if (c.measureText(test).width <= maxW || !line) {
				if (c.measureText(test).width > maxW && !line) {
					// palavra maior que a caixa: quebra por caractere
					let chunk = "";
					for (const ch of word) {
						if (c.measureText(chunk + ch).width > maxW && chunk) { lines.push(chunk); chunk = ""; }
						chunk += ch;
					}
					line = chunk;
				} else line = test;
			} else {
				lines.push(line.trimEnd());
				line = word.trimStart();
			}
		}
		lines.push(line);
	}
	return lines;
}
function finishText() {
	const tb = state.textBox;
	if (!tb) return;
	const text = tb.el.value;
	if (text.trim()) {
		pushUndo();
		const f = state.font;
		ctx.save();
		ctx.font = fontString();
		ctx.textBaseline = "top";
		const lh = f.size * 1.25;
		if (f.textBg) { ctx.fillStyle = state.secondary; ctx.fillRect(tb.x, tb.y, tb.w, tb.h); }
		ctx.fillStyle = state.primary;
		const lines = wrapText(ctx, text, tb.w);
		lines.forEach((line, i) => {
			const y = tb.y + i * lh + (lh - f.size) / 2;
			ctx.fillText(line, tb.x, y);
			if (f.underline && line) {
				const t = Math.max(1, Math.round(f.size / 15));
				ctx.fillRect(tb.x, y + f.size * 0.98, ctx.measureText(line).width, t);
			}
		});
		ctx.restore();
	}
	removeTextBox();
}
function removeTextBox() {
	if (!state.textBox) return;
	state.textBox.el.remove();
	state.textBox = null;
	updateHint();
	render();
}
function toggleFont(key) {
	state.font[key] = !state.font[key];
	setPref("font", state.font);
	updateTextUI();
	styleTextBox();
}
function updateTextUI() {
	for (const b of $$("[data-toggle]")) b.classList.toggle("active", !!state.font[b.dataset.toggle]);
	$("#opt-font").value = state.font.family;
	$("#opt-font-size").value = state.font.size;
}

/* ---------- Troca de ferramenta ---------- */
function setTool(name) {
	if (name === state.tool && name !== "shape") return;
	finishText();
	finishPending();
	if (!["select", "lasso"].includes(name)) commitSelection();
	if (name === "picker" && state.tool !== "picker") state.prevTool = state.tool;
	state.tool = name;
	updateToolUI();
	render();
}

const BRUSH_ICON = { round: "brush", calligraphy: "calligraphy", airbrush: "airbrush", marker: "marker", crayon: "pencil" };
const BRUSH_NAME = { round: "Pincel", calligraphy: "Caligrafia", airbrush: "Spray", marker: "Marca-texto", crayon: "Giz de cera" };

function updateToolUI() {
	for (const b of $$(".tool")) b.classList.toggle("active", b.dataset.tool === state.tool);
	for (const b of $$(".shape-btn")) b.classList.toggle("active", state.tool === "shape" && b.dataset.shape === state.shape);
	const bb = $("#brush-btn");
	bb.innerHTML = icon(BRUSH_ICON[state.brushType] || "brush");
	bb.title = `${BRUSH_NAME[state.brushType]} (B)`;
	$("#group-text").hidden = state.tool !== "text";
	const k = sizeKey();
	$("#size-badge").textContent = k ? state.sizes[k] : "";
	$("#size-badge").hidden = !k;
	const cursors = { text: "text", hand: "grab", magnifier: "zoom-in" };
	viewport.style.cursor = cursors[state.tool] || "crosshair";
	updateHint();
	updateStatus();
}

function updateHint() {
	let h = "";
	if (state.tool === "shape" && state.shape === "curve") {
		const ph = state.curve ? state.curve.phase : 0;
		h = ["Arraste para desenhar a linha da curva", "Clique ou arraste para curvar (1ª dobra)", "Clique ou arraste para a 2ª dobra"][ph] || "";
	} else if (state.tool === "shape" && state.shape === "polygon") {
		h = state.poly ? "Clique para adicionar pontos. Enter ou duplo clique para concluir" : "Arraste para traçar o primeiro lado";
	} else if (state.tool === "text") {
		h = state.textBox ? "Digite o texto. Clique fora da caixa para aplicar" : "Clique ou arraste para criar uma caixa de texto";
	} else if (state.tool === "select" || state.tool === "lasso") {
		h = state.sel ? "Arraste para mover. Ctrl+arrastar copia. Alças redimensionam" : "";
	} else if (state.tool === "shape") {
		h = "Segure Shift para manter a proporção";
	}
	$("#stat-hint").textContent = h;
}

/* ======================================================================
   Ponteiro (mouse, caneta e toque)
   ====================================================================== */
let op = null;
let spaceDown = false;
const touches = new Map();
let gesture = null;

function pt(e) {
	const r = canvas.getBoundingClientRect();
	return { x: (e.clientX - r.left) / state.zoom, y: (e.clientY - r.top) / state.zoom };
}

function startPan(e, o) {
	o.pan = true;
	o.sx = e.clientX; o.sy = e.clientY;
	o.sl = viewport.scrollLeft; o.st = viewport.scrollTop;
	viewport.style.cursor = "grabbing";
}
function doPan(e, o) {
	viewport.scrollLeft = o.sl - (e.clientX - o.sx);
	viewport.scrollTop = o.st - (e.clientY - o.sy);
}

function cancelOp() {
	if (!op) return;
	const o = op;
	op = null;
	clearInterval(o.timer);
	o.tool?.cancel?.(o);
	if (o.pushed) {
		restore(undoStack.pop());
		updateUndoButtons();
	}
	if (state.tool !== "shape" || (state.shape !== "curve" && state.shape !== "polygon")) {
		clearScratch();
		state.scratchVisible = false;
		state.scratchAlpha = 1;
	}
	updateToolUI();
	render();
}

function startGesture() {
	const [a, b] = [...touches.values()];
	gesture = { dist: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
}
function updateGesture() {
	const [a, b] = [...touches.values()];
	const dist = Math.hypot(a.x - b.x, a.y - b.y);
	const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
	if (gesture.dist > 0) setZoom(state.zoom * (dist / gesture.dist), mid.x, mid.y);
	viewport.scrollLeft -= mid.x - gesture.mid.x;
	viewport.scrollTop -= mid.y - gesture.mid.y;
	gesture.dist = dist;
	gesture.mid = mid;
}

viewport.addEventListener("pointerdown", (e) => {
	if (e.target.closest(".resize-handle, .text-box")) return;
	if (e.target === viewport && (e.offsetX >= viewport.clientWidth || e.offsetY >= viewport.clientHeight)) return;
	closeMenus();
	if (e.pointerType === "touch") {
		touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (touches.size === 2) {
			cancelOp();
			startGesture();
			return;
		}
		if (touches.size > 2 || gesture) return;
	}
	if (op) return;
	if (e.button > 2) return;
	e.preventDefault();
	viewport.focus({ preventScroll: true });
	try { viewport.setPointerCapture(e.pointerId); } catch { /* ignore */ }
	const p = pt(e);
	const right = e.button === 2;
	op = {
		pointerId: e.pointerId,
		button: e.button,
		color: right ? state.secondary : state.primary,
		alt: right ? state.primary : state.secondary,
		start: p,
		last: p,
	};
	if (e.button === 1 || spaceDown) {
		op.tool = { move: (q, ev, o) => doPan(ev, o) };
		startPan(e, op);
		return;
	}
	op.tool = TOOLS[state.tool];
	op.tool.down?.(p, e, op);
	render();
});

viewport.addEventListener("pointermove", (e) => {
	if (touches.has(e.pointerId)) {
		touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (gesture) { if (touches.size >= 2) updateGesture(); return; }
	}
	const p = pt(e);
	state.hover = e.pointerType === "touch" ? null : p;
	if (op && e.pointerId === op.pointerId) {
		const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
		for (const ev of events.length ? events : [e]) {
			const q = pt(ev);
			op.tool.move?.(q, ev, op);
			op.last = q;
		}
	} else if (!op) {
		hoverCursor(p);
	}
	updateStatusPos(p);
	render();
});

function endPointer(e) {
	if (touches.has(e.pointerId)) {
		touches.delete(e.pointerId);
		if (gesture) { if (touches.size === 0) gesture = null; return; }
	}
	if (!op || e.pointerId !== op.pointerId) return;
	const o = op;
	op = null;
	if (e.type === "pointercancel") { op = o; cancelOp(); return; }
	o.tool.up?.(pt(e), e, o);
	if (o.pan) updateToolUI();
	render();
}
viewport.addEventListener("pointerup", endPointer);
viewport.addEventListener("pointercancel", endPointer);
viewport.addEventListener("pointerleave", () => { state.hover = null; $("#stat-pos").textContent = ""; render(); });
viewport.addEventListener("contextmenu", (e) => e.preventDefault());
viewport.addEventListener("scroll", render, { passive: true });
viewport.addEventListener("wheel", (e) => {
	if (!(e.ctrlKey || e.metaKey)) return;
	e.preventDefault();
	setZoom(state.zoom * Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0025)), e.clientX, e.clientY);
}, { passive: false });

function hoverCursor(p) {
	if (spaceDown) { viewport.style.cursor = "grab"; return; }
	if ((state.tool === "select" || state.tool === "lasso") && state.sel) {
		const h = hitHandle(state.sel, p);
		if (h) {
			viewport.style.cursor = { n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize", nw: "nwse-resize", se: "nwse-resize", ne: "nesw-resize", sw: "nesw-resize" }[h.id];
			return;
		}
		if (insideSel(state.sel, p)) { viewport.style.cursor = "move"; return; }
	}
	const cursors = { text: "text", hand: "grab", magnifier: "zoom-in" };
	viewport.style.cursor = cursors[state.tool] || "crosshair";
}

// Alças para redimensionar a imagem
for (const h of $$(".resize-handle")) {
	h.addEventListener("pointerdown", (e) => {
		e.preventDefault();
		e.stopPropagation();
		h.setPointerCapture(e.pointerId);
		const dir = h.dataset.dir;
		const start = { x: e.clientX, y: e.clientY, w: canvas.width, h: canvas.height };
		const move = (ev) => {
			const w = dir.includes("e") ? Math.max(1, Math.round(start.w + (ev.clientX - start.x) / state.zoom)) : start.w;
			const hh = dir.includes("s") ? Math.max(1, Math.round(start.h + (ev.clientY - start.y) / state.zoom)) : start.h;
			state.resizePreview = { w, h: hh };
			updateStatus();
			render();
		};
		const up = () => {
			h.removeEventListener("pointermove", move);
			h.removeEventListener("pointerup", up);
			h.removeEventListener("pointercancel", up);
			const r = state.resizePreview;
			state.resizePreview = null;
			if (r && (r.w !== canvas.width || r.h !== canvas.height)) resizeCanvas(r.w, r.h);
			updateStatus();
			render();
		};
		h.addEventListener("pointermove", move);
		h.addEventListener("pointerup", up);
		h.addEventListener("pointercancel", up);
	});
}

function resizeCanvas(w, h) {
	finishText();
	finishPending();
	commitSelection();
	pushUndo();
	setCanvasSize(w, h, true, state.secondary);
}

/* ======================================================================
   Status
   ====================================================================== */
function updateStatusPos(p) {
	const x = Math.floor(p.x), y = Math.floor(p.y);
	$("#stat-pos").textContent = x >= 0 && y >= 0 && x < canvas.width && y < canvas.height ? `${x}, ${y} px` : "";
}
function updateStatus() {
	const r = state.dragRect || state.dragBox || state.sel;
	$("#stat-sel").textContent = r && (r.w || r.h) ? `${Math.round(r.w)} × ${Math.round(r.h)} px` : "";
	const s = state.resizePreview || { w: canvas.width, h: canvas.height };
	$("#stat-size").textContent = `${s.w} × ${s.h} px`;
}
function updateTitle() {
	const t = `${state.dirty ? "• " : ""}${state.fileName}`;
	$("#doc-title").textContent = t;
	document.title = `${state.fileName}${state.dirty ? " •" : ""} – Paint`;
}
function markDirty() {
	if (!state.dirty) { state.dirty = true; updateTitle(); }
	scheduleAutosave();
}

let toastTimer;
function toast(msg) {
	const t = $("#toast");
	t.textContent = msg;
	t.classList.add("show");
	clearTimeout(toastTimer);
	toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
}

/* ======================================================================
   Arquivos, área de transferência e salvamento automático
   ====================================================================== */
function compositeCanvas() {
	const c = im.cloneCanvas(canvas);
	const sel = state.sel;
	if (sel && sel.canvas) im.ctx2d(c).drawImage(sel.canvas, sel.x, sel.y, sel.w, sel.h);
	return c;
}

let autosaveTimer;
function scheduleAutosave() {
	clearTimeout(autosaveTimer);
	autosaveTimer = setTimeout(autosave, 1200);
}
async function autosave() {
	clearTimeout(autosaveTimer);
	const blob = await im.canvasToBlob(compositeCanvas());
	if (blob) await saveDoc({ blob, name: state.fileName, dirty: state.dirty, time: Date.now() });
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") autosave(); });

function confirmDialog(title, text, ok = "OK") {
	const d = $("#dlg-confirm");
	$("#confirm-title").textContent = title;
	$("#confirm-text").textContent = text;
	$("#confirm-ok").textContent = ok;
	d.returnValue = "";
	d.showModal();
	return new Promise((resolve) => d.addEventListener("close", () => resolve(d.returnValue === "ok"), { once: true }));
}

function defaultSize() {
	const w = clamp(Math.round((viewport.clientWidth - 90) / 10) * 10, 320, 1280);
	const h = clamp(Math.round((viewport.clientHeight - 90) / 10) * 10, 240, 800);
	return { w, h };
}

function resetDocument(w, h) {
	removeTextBox();
	cancelPending();
	state.sel = null;
	setCanvasSize(w, h, false, "#ffffff");
	undoStack.length = 0;
	redoStack.length = 0;
	updateUndoButtons();
	updateSelectionUI();
}

async function newDocument() {
	if (state.dirty && !(await confirmDialog("Criar uma imagem nova?", "As alterações que não foram salvas em arquivo serão perdidas.", "Criar nova"))) return;
	const { w, h } = defaultSize();
	resetDocument(w, h);
	state.fileName = "Sem título";
	state.fileHandle = null;
	state.dirty = false;
	updateTitle();
	setZoom(1);
	autosave();
}

async function openFile(file) {
	if (!file || !file.type.startsWith("image/")) { toast("Esse arquivo não é uma imagem."); return; }
	if (state.dirty && !(await confirmDialog("Abrir outra imagem?", "As alterações que não foram salvas em arquivo serão perdidas.", "Abrir"))) return;
	try {
		const c = await im.blobToCanvas(file);
		resetDocument(c.width, c.height);
		ctx.clearRect(0, 0, c.width, c.height);
		ctx.drawImage(c, 0, 0);
		state.fileName = file.name;
		state.fileHandle = null;
		state.dirty = false;
		updateTitle();
		zoomFit();
		if (state.zoom > 1) setZoom(1);
		autosave();
	} catch (err) {
		toast(err.message);
	}
}

const FORMATS = {
	png: { mime: "image/png", ext: "png", desc: "Imagem PNG" },
	jpeg: { mime: "image/jpeg", ext: "jpg", desc: "Imagem JPEG" },
	webp: { mime: "image/webp", ext: "webp", desc: "Imagem WebP" },
};
function formatFromName(name) {
	const ext = (name.split(".").pop() || "").toLowerCase();
	if (ext === "jpg" || ext === "jpeg") return "jpeg";
	if (ext === "webp") return "webp";
	if (ext === "png") return "png";
	return null;
}

async function save(format) {
	finishText();
	finishPending();
	let fmtKey = format || formatFromName(state.fileName) || "png";
	const fmt = FORMATS[fmtKey];
	let out = compositeCanvas();
	if (fmtKey === "jpeg") {
		const flat = im.makeCanvas(out.width, out.height);
		const fx = im.ctx2d(flat);
		fx.fillStyle = "#fff";
		fx.fillRect(0, 0, flat.width, flat.height);
		fx.drawImage(out, 0, 0);
		out = flat;
	}
	const blob = await im.canvasToBlob(out, fmt.mime, 0.92);
	const base = state.fileName.replace(/\.[^.]+$/, "") || "Sem título";
	const name = `${base}.${fmt.ext}`;

	// Salvar de novo no mesmo arquivo (quando o navegador permite)
	if (!format && state.fileHandle) {
		try {
			const w = await state.fileHandle.createWritable();
			await w.write(blob);
			await w.close();
			saved(state.fileHandle.name);
			return;
		} catch { /* cai para "salvar como" */ }
	}
	if ("showSaveFilePicker" in window) {
		try {
			const handle = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: fmt.desc, accept: { [fmt.mime]: ["." + fmt.ext] } }] });
			const w = await handle.createWritable();
			await w.write(blob);
			await w.close();
			state.fileHandle = handle;
			saved(handle.name);
			return;
		} catch (err) {
			if (err.name === "AbortError") return;
		}
	}
	const a = document.createElement("a");
	a.href = URL.createObjectURL(blob);
	a.download = name;
	document.body.append(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(a.href), 4000);
	saved(name);
}
function saved(name) {
	state.fileName = name;
	state.dirty = false;
	updateTitle();
	autosave();
	toast(`Salvo como ${name}`);
}

async function copySelection() {
	const c = selectionContent();
	if (!c) return false;
	state.clipboard = c;
	try {
		if (navigator.clipboard && window.ClipboardItem) {
			await navigator.clipboard.write([new ClipboardItem({ "image/png": im.canvasToBlob(c) })]);
		}
	} catch { /* fica só na área de transferência interna */ }
	return true;
}

function pasteCanvas(c) {
	finishText();
	finishPending();
	commitSelection();
	setTool("select");
	if (c.width > canvas.width || c.height > canvas.height) {
		pushUndo();
		setCanvasSize(Math.max(c.width, canvas.width), Math.max(c.height, canvas.height), true, state.secondary);
	}
	pushUndo();
	// posiciona no canto superior esquerdo da área visível
	const vr = viewport.getBoundingClientRect(), cr = canvas.getBoundingClientRect();
	const x = clamp(Math.floor((vr.left - cr.left) / state.zoom), 0, Math.max(0, canvas.width - c.width));
	const y = clamp(Math.floor((vr.top - cr.top) / state.zoom), 0, Math.max(0, canvas.height - c.height));
	const pc = im.cloneCanvas(c);
	if (state.transparentSel) im.keyOut(pc, state.secondary);
	state.sel = { x, y, w: c.width, h: c.height, canvas: pc, w0: c.width, h0: c.height };
	updateSelectionUI();
}

document.addEventListener("paste", async (e) => {
	if (e.target.closest && e.target.closest("textarea, input")) return;
	const items = [...(e.clipboardData?.items || [])];
	const item = items.find((i) => i.type.startsWith("image/"));
	e.preventDefault();
	if (item) {
		try { pasteCanvas(await im.blobToCanvas(item.getAsFile())); } catch { toast("Não foi possível colar a imagem."); }
	} else if (state.clipboard) {
		pasteCanvas(state.clipboard);
	}
});

async function pasteFromMenu() {
	try {
		if (navigator.clipboard?.read) {
			for (const item of await navigator.clipboard.read()) {
				const type = item.types.find((t) => t.startsWith("image/"));
				if (type) { pasteCanvas(await im.blobToCanvas(await item.getType(type))); return; }
			}
		}
	} catch { /* sem permissão */ }
	if (state.clipboard) pasteCanvas(state.clipboard);
	else toast("Nada para colar. Dica: use Ctrl+V para colar imagens.");
}

// arrastar e soltar
let dragDepth = 0;
window.addEventListener("dragenter", (e) => {
	if (![...(e.dataTransfer?.types || [])].includes("Files")) return;
	dragDepth++;
	$("#drop-hint").hidden = false;
});
window.addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; $("#drop-hint").hidden = true; } });
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => {
	e.preventDefault();
	dragDepth = 0;
	$("#drop-hint").hidden = true;
	const file = [...(e.dataTransfer?.files || [])].find((f) => f.type.startsWith("image/"));
	if (file) openFile(file);
});

$("#file-input").addEventListener("change", (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) openFile(f); });
$("#paste-input").addEventListener("change", async (e) => {
	const f = e.target.files[0];
	e.target.value = "";
	if (f) { try { pasteCanvas(await im.blobToCanvas(f)); } catch (err) { toast(err.message); } }
});

/* ======================================================================
   Transformações
   ====================================================================== */
function transformTarget(fn) {
	finishText();
	finishPending();
	const sel = state.sel;
	if (sel) {
		liftSelection();
		bakeSelection();
		const c = fn(sel.canvas, true);
		sel.canvas = c;
		sel.w = sel.w0 = c.width;
		sel.h = sel.h0 = c.height;
		sel.path = null;
		updateSelectionUI();
		return;
	}
	pushUndo();
	const c = fn(im.cloneCanvas(canvas), false);
	setCanvasSize(c.width, c.height, false);
	ctx.clearRect(0, 0, c.width, c.height);
	ctx.drawImage(c, 0, 0);
	render();
}

function crop() {
	const sel = state.sel;
	if (!sel) return;
	finishText();
	const lifted = !!sel.canvas;
	const c = selectionContent();
	if (!lifted) pushUndo();
	state.sel = null;
	setCanvasSize(c.width, c.height, false);
	ctx.clearRect(0, 0, c.width, c.height);
	if (sel.path) { ctx.fillStyle = state.secondary; ctx.fillRect(0, 0, c.width, c.height); }
	ctx.drawImage(c, 0, 0);
	updateSelectionUI();
	markDirty();
}

function deleteSelection() {
	if (!state.sel) return;
	liftSelection();
	state.sel = null;
	updateSelectionUI();
	markDirty();
}

function openResizeDialog() {
	finishText();
	finishPending();
	const d = $("#dlg-resize");
	const f = d.querySelector("form");
	const target = state.sel ? { w: state.sel.w, h: state.sel.h } : { w: canvas.width, h: canvas.height };
	$("#resize-target").textContent = state.sel ? `Aplicado à seleção (${target.w} × ${target.h} px)` : `Aplicado à imagem inteira (${target.w} × ${target.h} px)`;
	f.unit.value = "percent";
	f.rw.value = 100; f.rh.value = 100; f.sx.value = 0; f.sy.value = 0;
	const sync = (src) => {
		if (!f.keep.checked) return;
		const pct = f.unit.value === "percent";
		if (src === "rw") f.rh.value = pct ? f.rw.value : Math.round((f.rw.value * target.h) / target.w);
		else f.rw.value = pct ? f.rh.value : Math.round((f.rh.value * target.w) / target.h);
	};
	f.rw.oninput = () => sync("rw");
	f.rh.oninput = () => sync("rh");
	for (const r of f.unit) r.onchange = () => {
		const pct = f.unit.value === "percent";
		f.rw.value = pct ? 100 : target.w;
		f.rh.value = pct ? 100 : target.h;
	};
	d.returnValue = "";
	d.showModal();
	d.addEventListener("close", () => {
		if (d.returnValue !== "ok") return;
		const pct = f.unit.value === "percent";
		const w = Math.max(1, Math.round(pct ? (target.w * f.rw.value) / 100 : +f.rw.value));
		const h = Math.max(1, Math.round(pct ? (target.h * f.rh.value) / 100 : +f.rh.value));
		const sx = clamp(+f.sx.value || 0, -89, 89), sy = clamp(+f.sy.value || 0, -89, 89);
		if (w === target.w && h === target.h && !sx && !sy) return;
		if (w * h > 10000 * 10000) { toast("Tamanho grande demais."); return; }
		transformTarget((src, isSel) => {
			let c = w === src.width && h === src.height ? src : im.resample(src, w, h);
			if (sx || sy) c = im.skew(c, sx, sy, isSel ? null : state.secondary);
			return c;
		});
	}, { once: true });
}

function openPropertiesDialog() {
	finishText();
	finishPending();
	const d = $("#dlg-props");
	const f = d.querySelector("form");
	f.w.value = canvas.width;
	f.h.value = canvas.height;
	const ratio = canvas.width / canvas.height;
	f.w.oninput = () => { if (f.keep.checked) f.h.value = Math.round(f.w.value / ratio); };
	f.h.oninput = () => { if (f.keep.checked) f.w.value = Math.round(f.h.value * ratio); };
	d.returnValue = "";
	d.showModal();
	d.addEventListener("close", () => {
		if (d.returnValue !== "ok") return;
		const w = clamp(+f.w.value || 1, 1, 10000), h = clamp(+f.h.value || 1, 1, 10000);
		if (w !== canvas.width || h !== canvas.height) resizeCanvas(w, h);
	}, { once: true });
}

/* ======================================================================
   Tema
   ====================================================================== */
function applyTheme(t) {
	state.theme = t;
	setPref("theme", t);
	if (t === "auto") delete document.documentElement.dataset.theme;
	else document.documentElement.dataset.theme = t;
	$("#btn-theme").innerHTML = icon({ auto: "auto", light: "sun", dark: "moon" }[t]);
	$("#btn-theme").title = { auto: "Tema: sistema", light: "Tema: claro", dark: "Tema: escuro" }[t];
}

/* ======================================================================
   Ações (menus, botões e atalhos)
   ====================================================================== */
const actions = {
	new: newDocument,
	open: () => $("#file-input").click(),
	save: () => save(),
	saveAs: (el) => save(el?.dataset.format || "png"),
	print: () => { finishText(); commitSelection(); window.print(); },
	properties: openPropertiesDialog,
	about: () => $("#dlg-about").showModal(),
	shortcuts: () => $("#dlg-shortcuts").showModal(),
	undo,
	redo,
	cut: async () => { if (await copySelection()) deleteSelection(); },
	copy: async () => { if (await copySelection()) toast("Seleção copiada"); },
	paste: pasteFromMenu,
	pasteFrom: () => $("#paste-input").click(),
	deleteSelection,
	selectAll: () => {
		finishText();
		finishPending();
		commitSelection();
		setTool("select");
		state.sel = { x: 0, y: 0, w: canvas.width, h: canvas.height, w0: canvas.width, h0: canvas.height };
		updateSelectionUI();
	},
	crop,
	resizeDialog: openResizeDialog,
	rotate: (el) => transformTarget((c) => im.rotate(c, +el.dataset.deg)),
	flip: (el) => transformTarget((c) => im.flip(c, el.dataset.dir === "h")),
	invertColors: () => transformTarget(im.invert),
	grayscale: () => transformTarget(im.grayscale),
	clearImage: () => {
		finishText();
		finishPending();
		state.sel = null;
		pushUndo();
		ctx.fillStyle = state.secondary;
		ctx.fillRect(0, 0, canvas.width, canvas.height);
		updateSelectionUI();
	},
	zoomIn: () => zoomStep(1),
	zoomOut: () => zoomStep(-1),
	zoom100: () => setZoom(1),
	zoomFit,
	toggleGrid: () => {
		state.grid = !state.grid;
		setPref("grid", state.grid);
		layout();
		if (state.grid && state.zoom < 4) toast("A grade aparece com zoom de 400% ou mais");
	},
	fullscreen: () => {
		if (document.fullscreenElement) document.exitFullscreen();
		else document.documentElement.requestFullscreen?.().catch(() => {});
	},
	toggleTheme: () => applyTheme({ auto: "light", light: "dark", dark: "auto" }[state.theme]),
	setTheme: (el) => applyTheme(el.dataset.theme),
	toggleTransparent: () => {
		state.transparentSel = !state.transparentSel;
		toast(state.transparentSel ? "Seleção transparente ativada (a Cor 2 fica transparente)" : "Seleção transparente desativada");
	},
	tool: (el) => setTool(el.dataset.tool),
	brushType: (el) => {
		state.brushType = el.dataset.brush;
		setPref("brushType", state.brushType);
		state.tool = "";
		setTool("brush");
	},
	swapColors: () => {
		[state.primary, state.secondary] = [state.secondary, state.primary];
		updateColorUI();
	},
};

function runAction(name, el) {
	const fn = actions[name];
	if (fn) fn(el);
}

document.addEventListener("click", (e) => {
	const el = e.target.closest("[data-action]");
	if (el && !el.disabled) {
		closeMenus();
		runAction(el.dataset.action, el);
		return;
	}
	const t = e.target.closest(".tool[data-tool]");
	if (t) setTool(t.dataset.tool);
});

/* ---------- Menus suspensos ---------- */
let openMenuBtn = null;
function closeMenus() {
	for (const m of $$(".menu.open")) m.classList.remove("open");
	for (const b of $$("[data-menu].open")) b.classList.remove("open");
	openMenuBtn = null;
}
function openMenu(btn) {
	const menu = document.getElementById(btn.dataset.menu);
	closeMenus();
	prepareMenu(menu);
	menu.classList.add("open");
	btn.classList.add("open");
	openMenuBtn = btn;
	const r = btn.closest(".split")?.getBoundingClientRect() || btn.getBoundingClientRect();
	const mw = menu.offsetWidth, mh = menu.offsetHeight;
	menu.style.left = clamp(r.left, 8, window.innerWidth - mw - 8) + "px";
	menu.style.top = (r.bottom + 4 + mh > window.innerHeight ? Math.max(8, r.top - mh - 4) : r.bottom + 4) + "px";
}
function prepareMenu(menu) {
	const checks = {
		grid: state.grid,
		transparentSel: state.transparentSel,
		[`theme-${state.theme}`]: true,
		[`brush-${state.brushType}`]: true,
	};
	for (const el of menu.querySelectorAll("[data-check]")) el.classList.toggle("checked", !!checks[el.dataset.check]);
	for (const el of menu.querySelectorAll("[data-needs-selection]")) el.disabled = !state.sel;
	if (menu.id === "menu-size") buildSizeMenu();
}
document.addEventListener("pointerdown", (e) => {
	const btn = e.target.closest("[data-menu]");
	if (btn) {
		e.preventDefault();
		if (openMenuBtn === btn) closeMenus();
		else openMenu(btn);
		return;
	}
	if (!e.target.closest(".menu")) closeMenus();
});
for (const b of $$(".menu-btn")) {
	b.addEventListener("pointerenter", () => { if (openMenuBtn && openMenuBtn !== b && openMenuBtn.classList.contains("menu-btn")) openMenu(b); });
	b.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " " || e.key === "ArrowDown") { e.preventDefault(); openMenu(b); menuFocus(0); } });
}
for (const b of $$(".split-arrow, .has-arrow[data-menu]")) {
	b.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openMenu(b); menuFocus(0); } });
}
function menuFocus(dir) {
	const menu = $(".menu.open");
	if (!menu) return;
	const items = [...menu.querySelectorAll("button:not(:disabled), a, input")];
	const i = items.indexOf(document.activeElement);
	const next = dir === 0 ? 0 : (i + dir + items.length) % items.length;
	items[next]?.focus();
}

function buildSizeMenu() {
	const k = sizeKey();
	const box = $("#size-presets");
	const range = $("#size-range");
	if (!k) {
		box.innerHTML = '<p class="dlg-note" style="padding:6px 10px;margin:0">Escolha o lápis, um pincel, a borracha ou uma forma para ajustar o tamanho.</p>';
		range.parentElement.hidden = true;
		return;
	}
	range.parentElement.hidden = false;
	const cfg = SIZE_CFG[k];
	box.innerHTML = "";
	for (const s of cfg.presets) {
		const b = document.createElement("button");
		b.innerHTML = `<i style="height:${Math.min(s, 16)}px"></i><small>${s} px</small>`;
		b.classList.toggle("checked", state.sizes[k] === s);
		b.addEventListener("click", () => { setSize(s); closeMenus(); });
		box.append(b);
	}
	range.min = cfg.min;
	range.max = cfg.max;
	range.value = state.sizes[k];
	$("#size-out").textContent = state.sizes[k] + " px";
}
$("#size-range").addEventListener("input", (e) => {
	setSize(+e.target.value);
	$("#size-out").textContent = e.target.value + " px";
	for (const b of $$("#size-presets button")) b.classList.toggle("checked", parseInt(b.textContent) === +e.target.value);
});

/* ---------- Teclado ---------- */
const TOOL_KEYS = { p: "pencil", b: "brush", e: "eraser", f: "fill", i: "picker", t: "text", s: "select", l: "lasso", z: "magnifier", h: "hand" };
const SHAPE_KEYS = { r: "rect", o: "ellipse", n: "line" };

window.addEventListener("keydown", (e) => {
	const tag = e.target.tagName;
	const typing = tag === "TEXTAREA" || (tag === "INPUT" && !["range", "checkbox", "radio", "color"].includes(e.target.type)) || tag === "SELECT";
	if ($("dialog[open]")) return;
	const k = e.key.toLowerCase();
	const mod = e.ctrlKey || e.metaKey;

	if ($(".menu.open")) {
		if (e.key === "Escape") { closeMenus(); e.preventDefault(); return; }
		if (e.key === "ArrowDown") { menuFocus(1); e.preventDefault(); return; }
		if (e.key === "ArrowUp") { menuFocus(-1); e.preventDefault(); return; }
	}
	if (typing) return;

	if (mod) {
		const map = {
			z: e.shiftKey ? redo : undo,
			y: redo,
			s: () => save(e.shiftKey ? "png" : undefined),
			o: actions.open,
			n: e.shiftKey ? actions.clearImage : newDocument,
			a: actions.selectAll,
			c: actions.copy,
			x: e.shiftKey ? crop : actions.cut,
			e: openPropertiesDialog,
			w: openResizeDialog,
			g: actions.toggleGrid,
			p: actions.print,
			i: e.shiftKey ? actions.invertColors : null,
			"=": actions.zoomIn,
			"+": actions.zoomIn,
			"-": actions.zoomOut,
			"0": actions.zoom100,
		};
		const fn = map[k];
		if (fn) { e.preventDefault(); fn(); }
		return;
	}
	if (e.altKey) return;

	if (e.key === " " && !spaceDown) {
		spaceDown = true;
		if (!op) viewport.style.cursor = "grab";
		e.preventDefault();
		return;
	}
	if (e.key === "Escape") {
		if (op) cancelOp();
		else if (state.curve || state.poly) cancelPending();
		else if (state.sel) commitSelection();
		closeMenus();
		return;
	}
	if (e.key === "Enter") { if (state.poly) finishPoly(); else if (state.curve) finishCurve(); return; }
	if (e.key === "Delete" || e.key === "Backspace") { if (state.sel) { e.preventDefault(); deleteSelection(); } return; }
	if (e.key.startsWith("Arrow") && state.sel) {
		e.preventDefault();
		liftSelection();
		const d = e.shiftKey ? 10 : 1;
		if (e.key === "ArrowLeft") state.sel.x -= d;
		if (e.key === "ArrowRight") state.sel.x += d;
		if (e.key === "ArrowUp") state.sel.y -= d;
		if (e.key === "ArrowDown") state.sel.y += d;
		render();
		return;
	}
	if (e.key === "[" || e.key === "]") {
		const s = currentSize();
		const step = Math.max(1, Math.round(s * 0.15));
		setSize(s + (e.key === "]" ? step : -step));
		return;
	}
	if (e.key === "?") { actions.shortcuts(); return; }
	if (e.key === "F11") { e.preventDefault(); actions.fullscreen(); return; }
	if (k === "x") { actions.swapColors(); return; }
	if (TOOL_KEYS[k]) { setTool(TOOL_KEYS[k]); return; }
	if (SHAPE_KEYS[k]) { selectShape(SHAPE_KEYS[k]); }
});
window.addEventListener("keyup", (e) => {
	if (e.key === " ") {
		spaceDown = false;
		if (!op) hoverCursor(state.hover || { x: -1, y: -1 });
	}
});
window.addEventListener("blur", () => { spaceDown = false; });

/* ======================================================================
   Montagem da interface
   ====================================================================== */
function selectShape(id) {
	finishPending();
	state.shape = id;
	state.tool = "";
	setTool("shape");
}

function buildShapes() {
	const g = $("#shape-gallery");
	for (const s of SHAPES) {
		const b = document.createElement("button");
		b.className = "shape-btn";
		b.dataset.shape = s.id;
		b.title = s.name;
		b.innerHTML = shapeIcon(s);
		b.addEventListener("click", () => selectShape(s.id));
		g.append(b);
	}
	const out = $("#opt-outline"), fill = $("#opt-fill");
	out.value = state.outline;
	fill.value = state.fill;
	out.addEventListener("change", () => { state.outline = out.value; setPref("outline", out.value); refreshPending(); render(); });
	fill.addEventListener("change", () => { state.fill = fill.value; setPref("fill", fill.value); refreshPending(); render(); });
}

function buildColors() {
	buildPalette();
	const pickFrom = (e) => {
		const b = e.target.closest(".swatch[data-color]");
		if (!b) return;
		e.preventDefault();
		const slot = e.button === 2 ? "secondary" : state.activeSlot;
		setColor(slot, b.dataset.color);
	};
	for (const id of ["#palette", "#custom-palette"]) {
		$(id).addEventListener("pointerdown", pickFrom);
		$(id).addEventListener("contextmenu", (e) => e.preventDefault());
	}
	for (const s of $$(".slot")) {
		s.addEventListener("click", () => {
			if (state.activeSlot === s.dataset.slot) $("#color-input").click();
			state.activeSlot = s.dataset.slot;
			updateColorUI();
		});
	}
	const input = $("#color-input");
	input.addEventListener("input", () => setColor(state.activeSlot, input.value));
	input.addEventListener("change", () => addCustomColor(input.value));
	updateColorUI();
}

function buildText() {
	const sel = $("#opt-font");
	for (const f of FONTS) {
		const o = document.createElement("option");
		o.value = f;
		o.textContent = f;
		o.style.fontFamily = f;
		sel.append(o);
	}
	sel.addEventListener("change", () => { state.font.family = sel.value; setPref("font", state.font); styleTextBox(); state.textBox?.el.focus(); });
	const size = $("#opt-font-size");
	size.addEventListener("input", () => {
		state.font.size = clamp(+size.value || 24, 6, 400);
		setPref("font", state.font);
		styleTextBox();
	});
	for (const b of $$("[data-toggle]")) {
		b.addEventListener("pointerdown", (e) => e.preventDefault()); // mantém o foco na caixa de texto
		b.addEventListener("click", () => toggleFont(b.dataset.toggle));
	}
	updateTextUI();
}

$("#zoom-range").addEventListener("input", (e) => setZoom(ZMIN * Math.pow(ZMAX / ZMIN, e.target.value / 100)));

new ResizeObserver(resizeOverlay).observe(viewport);
window.addEventListener("resize", render);

async function init() {
	hydrateIcons();
	buildShapes();
	buildColors();
	buildText();
	applyTheme(state.theme);

	let restored = false;
	const doc = await loadDoc();
	if (doc && doc.blob) {
		try {
			const c = await im.blobToCanvas(doc.blob);
			setCanvasSize(c.width, c.height, false);
			ctx.drawImage(c, 0, 0);
			state.fileName = doc.name || "Sem título";
			state.dirty = !!doc.dirty;
			restored = true;
		} catch { /* ignora documento corrompido */ }
	}
	if (!restored) {
		const { w, h } = defaultSize();
		setCanvasSize(w, h, false, "#ffffff");
	}
	updateTitle();
	updateUndoButtons();
	updateToolUI();
	updateSelectionUI();
	resizeOverlay();
	if (canvas.width > viewport.clientWidth - 60 || canvas.height > viewport.clientHeight - 60) zoomFit();
	else setZoom(1);
	updateZoomUI();

	if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
		navigator.serviceWorker.register("sw.js").catch(() => {});
	}
}

init();

// exposto para depuração no console
window.paint = { state, actions, setTool, canvas };
