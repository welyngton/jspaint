// Geometria das formas. Cada forma é descrita com comandos M/L/C/Z sobre uma
// caixa (x, y, w, h), o que permite desenhá-la tanto no canvas quanto em SVG.

const K = 0.5522847498; // constante para aproximar arcos com Bézier

function polygon(pts) {
	return (b, x, y, w, h) => {
		pts.forEach(([px, py], i) => (i ? b.L : b.M)(x + px * w, y + py * h));
		b.Z();
	};
}

function regular(n, rotation = -Math.PI / 2, inner = 0) {
	const pts = [];
	const count = inner ? n * 2 : n;
	for (let i = 0; i < count; i++) {
		const r = inner && i % 2 ? inner : 1;
		const a = rotation + (i * Math.PI * 2) / count;
		pts.push([0.5 + 0.5 * r * Math.cos(a), 0.5 + 0.5 * r * Math.sin(a)]);
	}
	// normaliza para ocupar a caixa inteira
	const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
	const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
	return pts.map(([px, py]) => [(px - minX) / (maxX - minX), (py - minY) / (maxY - minY)]);
}

function ellipse(b, x, y, w, h) {
	const rx = w / 2, ry = h / 2, cx = x + rx, cy = y + ry;
	const ox = rx * K, oy = ry * K;
	b.M(cx - rx, cy);
	b.C(cx - rx, cy - oy, cx - ox, cy - ry, cx, cy - ry);
	b.C(cx + ox, cy - ry, cx + rx, cy - oy, cx + rx, cy);
	b.C(cx + rx, cy + oy, cx + ox, cy + ry, cx, cy + ry);
	b.C(cx - ox, cy + ry, cx - rx, cy + oy, cx - rx, cy);
	b.Z();
}

function roundRect(b, x, y, w, h) {
	const r = Math.min(Math.abs(w), Math.abs(h)) * 0.2 * Math.sign(w || 1);
	const ry = Math.abs(r) * Math.sign(h || 1);
	const k = 1 - K;
	b.M(x + r, y);
	b.L(x + w - r, y);
	b.C(x + w - r * k, y, x + w, y + ry * k, x + w, y + ry);
	b.L(x + w, y + h - ry);
	b.C(x + w, y + h - ry * k, x + w - r * k, y + h, x + w - r, y + h);
	b.L(x + r, y + h);
	b.C(x + r * k, y + h, x, y + h - ry * k, x, y + h - ry);
	b.L(x, y + ry);
	b.C(x, y + ry * k, x + r * k, y, x + r, y);
	b.Z();
}

function heart(b, x, y, w, h) {
	const X = (v) => x + v * w, Y = (v) => y + v * h;
	b.M(X(0.5), Y(0.25));
	b.C(X(0.5), Y(0.1), X(0.35), Y(0), X(0.22), Y(0));
	b.C(X(0.05), Y(0), X(0), Y(0.17), X(0), Y(0.3));
	b.C(X(0), Y(0.55), X(0.3), Y(0.72), X(0.5), Y(1));
	b.C(X(0.7), Y(0.72), X(1), Y(0.55), X(1), Y(0.3));
	b.C(X(1), Y(0.17), X(0.95), Y(0), X(0.78), Y(0));
	b.C(X(0.65), Y(0), X(0.5), Y(0.1), X(0.5), Y(0.25));
	b.Z();
}

function speech(b, x, y, w, h) {
	const X = (v) => x + v * w, Y = (v) => y + v * h;
	b.M(X(0), Y(0)); b.L(X(1), Y(0)); b.L(X(1), Y(0.75)); b.L(X(0.45), Y(0.75));
	b.L(X(0.2), Y(1)); b.L(X(0.25), Y(0.75)); b.L(X(0), Y(0.75)); b.Z();
}

export const SHAPES = [
	{ id: "line", name: "Linha" },
	{ id: "curve", name: "Curva" },
	{ id: "rect", name: "Retângulo", draw: polygon([[0, 0], [1, 0], [1, 1], [0, 1]]) },
	{ id: "roundrect", name: "Retângulo arredondado", draw: roundRect },
	{ id: "ellipse", name: "Elipse", draw: ellipse },
	{ id: "polygon", name: "Polígono" },
	{ id: "triangle", name: "Triângulo", draw: polygon([[0.5, 0], [1, 1], [0, 1]]) },
	{ id: "rtriangle", name: "Triângulo retângulo", draw: polygon([[0, 0], [1, 1], [0, 1]]) },
	{ id: "diamond", name: "Losango", draw: polygon([[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]]) },
	{ id: "pentagon", name: "Pentágono", draw: polygon(regular(5)) },
	{ id: "hexagon", name: "Hexágono", draw: polygon(regular(6, 0)) },
	{ id: "arrowR", name: "Seta para a direita", draw: polygon([[0, 0.3], [0.6, 0.3], [0.6, 0], [1, 0.5], [0.6, 1], [0.6, 0.7], [0, 0.7]]) },
	{ id: "arrowU", name: "Seta para cima", draw: polygon([[0.3, 1], [0.3, 0.4], [0, 0.4], [0.5, 0], [1, 0.4], [0.7, 0.4], [0.7, 1]]) },
	{ id: "star4", name: "Estrela de 4 pontas", draw: polygon(regular(4, -Math.PI / 2, 0.4)) },
	{ id: "star5", name: "Estrela de 5 pontas", draw: polygon(regular(5, -Math.PI / 2, 0.45)) },
	{ id: "heart", name: "Coração", draw: heart },
	{ id: "speech", name: "Balão de fala", draw: speech },
	{ id: "lightning", name: "Raio", draw: polygon([[0.55, 0], [0.15, 0.55], [0.45, 0.55], [0.3, 1], [0.85, 0.4], [0.55, 0.4], [0.75, 0]]) },
];

export function canvasBuilder(ctx) {
	return { M: (x, y) => ctx.moveTo(x, y), L: (x, y) => ctx.lineTo(x, y), C: (...a) => ctx.bezierCurveTo(...a), Z: () => ctx.closePath() };
}

export function svgPath(shape, x, y, w, h) {
	let d = "";
	const f = (n) => +n.toFixed(2);
	const b = {
		M: (a, c) => (d += `M${f(a)} ${f(c)}`),
		L: (a, c) => (d += `L${f(a)} ${f(c)}`),
		C: (...a) => (d += "C" + a.map(f).join(" ")),
		Z: () => (d += "Z"),
	};
	shape.draw(b, x, y, w, h);
	return d;
}

export function shapeIcon(shape) {
	let inner;
	if (shape.id === "line") inner = '<path d="M4 20 20 4"/>';
	else if (shape.id === "curve") inner = '<path d="M3 19C7 3 13 21 21 5"/>';
	else if (shape.id === "polygon") inner = '<path d="M4 8 11 3l9 5-3 12H7Z"/>';
	else inner = `<path d="${svgPath(shape, 3.5, 3.5, 17, 17)}"/>`;
	return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${inner}</svg>`;
}
